import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as Y from 'yjs';
import { gunzipSync, gzipSync } from 'fflate';
import { useSyncExternalStore } from 'react';
import { db } from './db';
import { allDocIds, applyRemote, flush, mergedUpdate, onLocalChangesSaved } from './store';
import { markUploaded, onBlobAdded, pendingUploads, setRemoteBlobFetcher } from './blobs';
import { debounce, uid } from './util';

/*
 * Sync through a private GitHub repository that only the owner can see.
 *  - Each device uploads its own batches of Yjs updates:   sync/u_<device>_<time>_<rand>.bin
 *  - Any device can fold everything it has seen into a snapshot: sync/s_<time>_<device>.bin
 *    and then delete the batch files that the snapshot covers.
 *  - Images are stored as images/<id>.
 * Yjs updates are idempotent and commutative, so applying files twice or in any order is safe,
 * and edits made offline on different devices merge instead of overwriting each other.
 * Sync files are gzip-compressed because every write becomes part of the repository's history.
 */

const API = 'https://api.github.com';
const COMPACT_AFTER = 200; // batch files before they are folded into one snapshot

/** Suggested data repository: "<owner>/my-notion-data" when the app is served from <owner>.github.io. */
export function defaultRepo() {
  const h = location.hostname;
  return h.endsWith('.github.io') ? `${h.split('.')[0]}/my-notion-data` : '';
}
export const getRepo = () => localStorage.getItem('ghRepo') || '';
const getToken = () => localStorage.getItem('ghToken') || '';
export const isConnected = () => !!(getRepo() && getToken());

/** Link that opens GitHub's token form with the name, expiry and permission filled in. */
export function tokenUrl() {
  const owner = (getRepo() || defaultRepo()).split('/')[0];
  const p = new URLSearchParams({
    name: 'Commonplace sync ' + new Date().toISOString().slice(0, 10),
    description: 'Lets the Commonplace app read and write notes in the private data repository.',
    expires_in: '366',
    contents: 'write',
  });
  if (owner) p.set('target_name', owner);
  return 'https://github.com/settings/personal-access-tokens/new?' + p.toString();
}

export function deviceId() {
  let d = localStorage.getItem('deviceId');
  if (!d) {
    d = uid(8);
    localStorage.setItem('deviceId', d);
  }
  return d;
}

/* ---------------------------------------------------------------- state */

export type SyncPhase = 'off' | 'idle' | 'syncing' | 'offline' | 'needs-auth' | 'error';
interface SyncState { phase: SyncPhase; lastSync: number; message: string }
let st: SyncState = { phase: 'off', lastSync: Number(localStorage.getItem('lastSync') || 0), message: '' };
const ls = new Set<() => void>();
const set = (p: Partial<SyncState>) => {
  st = { ...st, ...p };
  ls.forEach((l) => l());
};
export const useSyncState = () =>
  useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => st,
  );

/* ------------------------------------------------------------ github api */

class AuthError extends Error {}

async function gh(path: string, init: RequestInit = {}, repo = getRepo(), token = getToken()): Promise<Response> {
  const res = await fetch(`${API}/repos/${repo}${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: 'Bearer ' + token,
      ...((init.headers as Record<string, string>) || {}),
    },
  });
  if (res.status === 401) throw new AuthError('GitHub did not accept the access token. It may have expired: create a new one and connect again.');
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset') || 0) * 1000;
    if (res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429) {
      throw new Error(`GitHub asked the app to slow down. Sync resumes ${reset ? 'after ' + new Date(reset).toLocaleTimeString() : 'shortly'}.`);
    }
    throw new AuthError('The access token cannot write to this repository. Give it "Contents: Read and write" on the data repository.');
  }
  if (!res.ok && res.status !== 404 && res.status !== 409 && res.status !== 422) throw new Error(`GitHub error ${res.status}`);
  return res;
}

function toBase64(data: Uint8Array) {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
const pack = (d: Uint8Array) => gzipSync(d, { level: 6 });
const unpack = (d: Uint8Array) => (d[0] === 0x1f && d[1] === 0x8b ? gunzipSync(d) : d);

interface RFile { name: string; path: string; sha: string }
async function listFiles(): Promise<RFile[]> {
  const r = await gh('/contents/sync');
  if (r.status === 404) return [];
  const j = await r.json();
  return Array.isArray(j) ? j.filter((f: any) => f.type === 'file').map((f: any) => ({ name: f.name, path: f.path, sha: f.sha })) : [];
}
async function upload(path: string, data: Uint8Array) {
  for (let attempt = 0; ; attempt++) {
    const r = await gh('/contents/' + path, {
      method: 'PUT',
      body: JSON.stringify({ message: 'sync ' + path.split('/').pop(), content: toBase64(data) }),
    });
    if (r.ok) return;
    // 409/422: another device committed at the same moment. Wait and try again.
    if (attempt >= 4) throw new Error(`GitHub error ${r.status} while saving`);
    await new Promise((res) => setTimeout(res, 800 * (attempt + 1) + Math.random() * 600));
  }
}
async function download(path: string): Promise<Uint8Array | null> {
  const r = await gh('/contents/' + path, { headers: { Accept: 'application/vnd.github.raw' } });
  if (r.status === 404) return null;
  return new Uint8Array(await r.arrayBuffer());
}
async function deleteFile(f: RFile) {
  await gh('/contents/' + f.path, { method: 'DELETE', body: JSON.stringify({ message: 'compact ' + f.name, sha: f.sha }) });
}

/* --------------------------------------------------- connect/disconnect */

/** Checks the repository is private and the token can write to it, then saves both. */
export async function connectGitHub(repoInput: string, tokenInput: string): Promise<void> {
  const repo = repoInput
    .trim()
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/$/, '');
  const token = tokenInput.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Enter the repository as owner/name, for example visweshparam01/my-notion-data.');
  if (!token) throw new Error('Paste the access token from GitHub.');
  if (!navigator.onLine) throw new Error('Connect to the internet first.');
  let r: Response;
  try {
    r = await gh('', {}, repo, token);
  } catch (e) {
    if (e instanceof AuthError) throw new Error('GitHub did not accept this token. Check you copied all of it, and that it has access to ' + repo + '.');
    throw e;
  }
  if (r.status === 404) throw new Error(`GitHub can’t find ${repo} with this token. Check the name, and that the token was given access to this repository.`);
  const info = await r.json();
  if (!info.private) throw new Error(`${repo} is public, so anyone could read your notes. Use a private repository.`);
  if (info.permissions && !info.permissions.push) throw new Error('This token can only read the repository. Give it "Contents: Read and write".');
  localStorage.setItem('ghRepo', repo);
  localStorage.setItem('ghToken', token);
  set({ phase: 'idle', message: '' });
  await syncNow();
}
export function disconnectGitHub() {
  localStorage.removeItem('ghToken');
  set({ phase: 'off', message: '' });
}

/* --------------------------------------------------------- file formats */

export function encodeBatch(items: { docId: string; data: Uint8Array }[], covered: string[] = []) {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 1); // format version
  encoding.writeVarUint(e, covered.length);
  covered.forEach((c) => encoding.writeVarString(e, c));
  encoding.writeVarUint(e, items.length);
  for (const it of items) {
    encoding.writeVarString(e, it.docId);
    encoding.writeVarUint8Array(e, it.data);
  }
  return encoding.toUint8Array(e);
}
function decodeBatch(buf: Uint8Array) {
  const d = decoding.createDecoder(unpack(buf));
  decoding.readVarUint(d);
  const nc = decoding.readVarUint(d);
  const covered: string[] = [];
  for (let i = 0; i < nc; i++) covered.push(decoding.readVarString(d));
  const n = decoding.readVarUint(d);
  const items: { docId: string; data: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) items.push({ docId: decoding.readVarString(d), data: decoding.readVarUint8Array(d) });
  return { covered, items };
}

/** Everything in this device's database, as one merged update per document. */
export async function encodeAllDocs(covered: string[] = []) {
  const items: { docId: string; data: Uint8Array }[] = [];
  for (const docId of await allDocIds()) {
    const u = await mergedUpdate(docId);
    if (u) items.push({ docId, data: u });
  }
  return encodeBatch(items, covered);
}
export async function applyBatchFile(buf: Uint8Array) {
  const { covered, items } = decodeBatch(buf);
  // Workspace first so pages exist before their content arrives.
  items.sort((a, b) => (a.docId === 'ws' ? -1 : b.docId === 'ws' ? 1 : 0));
  for (const it of items) await applyRemote(it.docId, it.data);
  return covered;
}

/* ---------------------------------------------------------------- sync */

let running = false;
let again = false;

export async function syncNow(): Promise<void> {
  if (!isConnected()) {
    set({ phase: 'off' });
    return;
  }
  if (!navigator.onLine) {
    set({ phase: 'offline' });
    return;
  }
  if (running) {
    again = true;
    return;
  }
  running = true;
  set({ phase: 'syncing' });
  try {
    await flush();
    await push();
    await pull();
    await uploadImages();
    const now = Date.now();
    localStorage.setItem('lastSync', String(now));
    set({ phase: 'idle', lastSync: now, message: '' });
  } catch (e: any) {
    if (e instanceof AuthError) set({ phase: 'needs-auth', message: e.message });
    else set({ phase: navigator.onLine ? 'error' : 'offline', message: String(e?.message ?? e) });
  } finally {
    running = false;
    if (again) {
      again = false;
      setTimeout(syncNow, 1500);
    }
  }
}

async function push() {
  const rows = await db.query<{ id: number; doc_id: string; data: Uint8Array }>('SELECT id,doc_id,data FROM outbox ORDER BY id LIMIT 2000');
  if (!rows.length) return;
  const byDoc = new Map<string, Uint8Array[]>();
  rows.forEach((r) => byDoc.set(r.doc_id, [...(byDoc.get(r.doc_id) ?? []), r.data]));
  const items = [...byDoc].map(([docId, us]) => ({ docId, data: Y.mergeUpdates(us) }));
  const name = `u_${deviceId()}_${Date.now()}_${uid(4)}.bin`;
  await upload('sync/' + name, pack(encodeBatch(items)));
  await db.batch([
    { sql: 'DELETE FROM outbox WHERE id<=?', params: [rows[rows.length - 1].id] },
    { sql: 'INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', params: [name] },
  ]);
  if (rows.length === 2000) await push();
}

async function pull() {
  const files = (await listFiles()).filter((f) => f.name.startsWith('u_') || f.name.startsWith('s_'));
  const applied = new Set((await db.query<{ name: string }>('SELECT name FROM sync_applied')).map((r) => r.name));
  const snaps = files.filter((f) => f.name.startsWith('s_')).sort((a, b) => a.name.localeCompare(b.name));
  const ups = files.filter((f) => f.name.startsWith('u_')).sort((a, b) => a.name.split('_')[2].localeCompare(b.name.split('_')[2]));
  const covered = new Set<string>();
  for (const s of snaps) {
    if (applied.has(s.name)) continue;
    const buf = await download(s.path);
    if (!buf) continue;
    (await applyBatchFile(buf)).forEach((c) => covered.add(c));
    await db.query('INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', [s.name]);
    applied.add(s.name);
  }
  for (const c of covered) {
    if (!applied.has(c)) {
      await db.query('INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', [c]);
      applied.add(c);
    }
  }
  for (const u of ups) {
    if (applied.has(u.name)) continue;
    const buf = await download(u.path);
    if (!buf) continue; // deleted by a compaction; its content arrives in the next snapshot
    await applyBatchFile(buf);
    await db.query('INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', [u.name]);
    applied.add(u.name);
  }
  await flush();
  // Forget bookkeeping for files that no longer exist.
  const present = new Set(files.map((f) => f.name));
  const stale = [...applied].filter((n) => !present.has(n));
  if (stale.length > 200) await db.batch(stale.map((n) => ({ sql: 'DELETE FROM sync_applied WHERE name=?', params: [n] })));
  // Compact when many small batch files have piled up.
  if (ups.length > COMPACT_AFTER) await compact(files, applied);
}

async function compact(files: RFile[], applied: Set<string>) {
  const covered = files.filter((f) => f.name.startsWith('u_') && applied.has(f.name));
  const oldSnaps = files.filter((f) => f.name.startsWith('s_'));
  const name = `s_${Date.now()}_${deviceId()}.bin`;
  await upload('sync/' + name, pack(await encodeAllDocs(covered.map((f) => f.name))));
  await db.query('INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', [name]);
  for (const f of [...covered, ...oldSnaps]) await deleteFile(f).catch(() => {});
}

async function uploadImages() {
  for (const b of await pendingUploads()) {
    await upload('images/' + b.id, b.data);
    await markUploaded(b.id);
  }
}

function sniffMime(d: Uint8Array) {
  if (d[0] === 0x89 && d[1] === 0x50) return 'image/png';
  if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
  if (d[0] === 0x47 && d[1] === 0x49) return 'image/gif';
  if (d[8] === 0x57 && d[9] === 0x45 && d[10] === 0x42 && d[11] === 0x50) return 'image/webp';
  if (d[0] === 0x3c) return 'image/svg+xml';
  return 'application/octet-stream';
}

setRemoteBlobFetcher(async (id) => {
  if (!isConnected() || !navigator.onLine) return null;
  try {
    const data = await download('images/' + id);
    return data ? { data, mime: sniffMime(data) } : null;
  } catch {
    return null;
  }
});

/* -------------------------------------------------------------- startup */

export function initSync() {
  set({ phase: isConnected() ? 'idle' : 'off' });
  // Each upload is a commit, so wait for a pause in typing (the minute timer covers long sessions).
  const soon = debounce(syncNow, 15_000);
  onLocalChangesSaved(soon);
  onBlobAdded(soon);
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ phase: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    // Push right away when the app is put in the background (e.g. switching apps on the phone).
    if (document.visibilityState === 'hidden' || document.visibilityState === 'visible') syncNow();
  });
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 60_000);
  syncNow();
}
