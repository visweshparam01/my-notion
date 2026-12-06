import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as Y from 'yjs';
import { useSyncExternalStore } from 'react';
import { db } from './db';
import { allDocIds, applyRemote, flush, mergedUpdate, onLocalChangesSaved } from './store';
import { markUploaded, onBlobAdded, pendingUploads, setRemoteBlobFetcher } from './blobs';
import { debounce, uid } from './util';

/*
 * Sync through the hidden "app data" folder of the user's Google Drive.
 *  - Each device uploads its own batches of Yjs updates:   u_<device>_<time>.bin
 *  - Any device can fold everything it has seen into a snapshot: s_<time>_<device>.bin
 *    and then delete the batch files that the snapshot covers.
 *  - Images are stored as img_<id>.
 * Yjs updates are idempotent and commutative, so applying files twice or in any order is safe,
 * and edits made offline on different devices merge instead of overwriting each other.
 */

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export const getClientId = () => localStorage.getItem('gClientId') || (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || '';
export const setClientId = (v: string) => localStorage.setItem('gClientId', v.trim());

export function deviceId() {
  let d = localStorage.getItem('deviceId');
  if (!d) {
    d = uid(8);
    localStorage.setItem('deviceId', d);
  }
  return d;
}

/* ---------------------------------------------------------------- state */

export type SyncPhase = 'off' | 'signed-out' | 'idle' | 'syncing' | 'offline' | 'needs-auth' | 'error';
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

/* ----------------------------------------------------------------- auth */

let token: { value: string; exp: number } | null = null;
/** The current Google access token, if still valid (re-read from storage so other tabs' sign-ins count). */
function validToken() {
  if (!token || token.exp < Date.now()) {
    try {
      const t = JSON.parse(localStorage.getItem('gToken') || 'null');
      token = t && t.exp > Date.now() + 60_000 ? t : null;
    } catch {
      token = null;
    }
  }
  return token;
}
let gisLoaded: Promise<void> | null = null;
function loadGis() {
  return (gisLoaded ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoaded = null;
      reject(new Error('Could not reach Google sign-in. Check the internet connection.'));
    };
    document.head.appendChild(s);
  }));
}

/** Must be called from a click (the browser blocks the Google popup otherwise). */
export async function connectDrive(): Promise<void> {
  const clientId = getClientId();
  if (!clientId) throw new Error('Add your Google OAuth client ID first (see the setup guide).');
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    const client = (window as any).google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      prompt: localStorage.getItem('gConnected') ? '' : 'consent',
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        token = { value: resp.access_token, exp: Date.now() + (resp.expires_in - 60) * 1000 };
        localStorage.setItem('gToken', JSON.stringify(token));
        localStorage.setItem('gConnected', '1');
        resolve();
      },
      error_callback: (e: any) => reject(new Error(e?.message || 'Google sign-in was closed.')),
    });
    client.requestAccessToken();
  });
  set({ phase: 'idle', message: '' });
  syncNow();
}
export function disconnectDrive() {
  if (token && (window as any).google?.accounts?.oauth2) (window as any).google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
  localStorage.removeItem('gToken');
  localStorage.removeItem('gConnected');
  set({ phase: 'signed-out' });
}
export const isConnected = () => !!localStorage.getItem('gConnected');

/* ------------------------------------------------------------ drive api */

class AuthError extends Error {}
async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const t = validToken();
  if (!t) throw new AuthError('Google session expired');
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + t.value } });
  if (res.status === 401) {
    token = null;
    localStorage.removeItem('gToken');
    throw new AuthError('Google session expired');
  }
  if (!res.ok && res.status !== 404) throw new Error(`Google Drive error ${res.status}`);
  return res;
}
interface DFile { id: string; name: string }
async function listFiles(prefix?: string): Promise<DFile[]> {
  const out: DFile[] = [];
  let pageToken = '';
  do {
    const q = prefix ? `&q=${encodeURIComponent(`name contains '${prefix}'`)}` : '';
    const r = await api(`${API}/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name)${q}${pageToken ? '&pageToken=' + pageToken : ''}`);
    const j = await r.json();
    out.push(...(j.files ?? []));
    pageToken = j.nextPageToken ?? '';
  } while (pageToken);
  return out;
}
async function upload(name: string, data: Uint8Array, mime = 'application/octet-stream') {
  const boundary = 'b' + uid(12);
  const meta = JSON.stringify({ name, parents: ['appDataFolder'], mimeType: mime });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    data as BlobPart,
    `\r\n--${boundary}--`,
  ]);
  await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}
async function downloadFile(id: string): Promise<Uint8Array | null> {
  const r = await api(`${API}/files/${id}?alt=media`);
  if (r.status === 404) return null;
  return new Uint8Array(await r.arrayBuffer());
}
async function deleteFile(id: string) {
  await api(`${API}/files/${id}`, { method: 'DELETE' });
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
  const d = decoding.createDecoder(buf);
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
  if (!getClientId() || !isConnected()) {
    set({ phase: getClientId() ? 'signed-out' : 'off' });
    return;
  }
  if (!navigator.onLine) {
    set({ phase: 'offline' });
    return;
  }
  if (!validToken()) {
    set({ phase: 'needs-auth', message: 'Reconnect Google Drive to keep syncing.' });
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
    if (e instanceof AuthError) set({ phase: 'needs-auth', message: 'Reconnect Google Drive to keep syncing.' });
    else set({ phase: navigator.onLine ? 'error' : 'offline', message: String(e?.message ?? e) });
  } finally {
    running = false;
    if (again) {
      again = false;
      setTimeout(syncNow, 500);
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
  await upload(name, encodeBatch(items));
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
    const buf = await downloadFile(s.id);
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
    const buf = await downloadFile(u.id);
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
  if (ups.length > 40) await compact(files, applied);
}

async function compact(files: DFile[], applied: Set<string>) {
  const covered = files.filter((f) => f.name.startsWith('u_') && applied.has(f.name));
  const oldSnaps = files.filter((f) => f.name.startsWith('s_'));
  const name = `s_${Date.now()}_${deviceId()}.bin`;
  await upload(name, await encodeAllDocs(covered.map((f) => f.name)));
  await db.query('INSERT OR IGNORE INTO sync_applied(name) VALUES(?)', [name]);
  for (const f of [...covered, ...oldSnaps]) await deleteFile(f.id).catch(() => {});
}

async function uploadImages() {
  for (const b of await pendingUploads()) {
    await upload(`img_${b.id}`, b.data, b.mime || 'application/octet-stream');
    await markUploaded(b.id);
  }
}

setRemoteBlobFetcher(async (id) => {
  if (!validToken() || !navigator.onLine) return null;
  try {
    const [f] = await listFiles(`img_${id}`);
    if (!f) return null;
    const r = await api(`${API}/files/${f.id}?alt=media`);
    if (!r.ok) return null;
    return { data: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get('content-type') || 'image/png' };
  } catch {
    return null;
  }
});

/* -------------------------------------------------------------- startup */

export function initSync() {
  set({ phase: !getClientId() ? 'off' : !isConnected() ? 'signed-out' : validToken() ? 'idle' : 'needs-auth' });
  const soon = debounce(syncNow, 4000);
  onLocalChangesSaved(soon);
  onBlobAdded(soon);
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ phase: 'offline' }));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 60_000);
  syncNow();
}
