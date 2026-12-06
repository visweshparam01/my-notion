import { strToU8, unzipSync, zipSync, strFromU8 } from 'fflate';
import { db } from './db';
import { applyBatchFile, encodeAllDocs } from './sync';
import { pageToMarkdown, importMarkdownFiles } from './content';
import { allPages, getPage, livePages, rowsOf, sortedProps, type Page } from './store';
import { download, safeFileName, todayISO } from './util';
import { flush } from './store';

const extFor = (mime: string) => (mime.split('/')[1] || 'bin').replace('jpeg', 'jpg').replace('svg+xml', 'svg');

function pathFor(p: Page, seen = new Set<string>()): string {
  const parent = getPage(p.parentId ?? p.dbId);
  const name = safeFileName(p.title);
  if (!parent || seen.has(parent.id)) return name;
  seen.add(p.id);
  return pathFor(parent, seen) + '/' + name;
}

async function imageMap() {
  const rows = await db.query<{ id: string; mime: string }>('SELECT id,mime FROM blobs WHERE data IS NOT NULL');
  return new Map(rows.map((r) => [r.id, `${r.id}.${extFor(r.mime)}`]));
}

function dbTableMarkdown(dbPage: Page) {
  const props = sortedProps(dbPage);
  const rows = rowsOf(dbPage.id);
  const cell = (r: Page, id: string) => {
    const def = dbPage.schema[id];
    const v = r.props[id];
    if (v == null) return '';
    if (def.type === 'select') return def.options?.find((o) => o.id === v)?.name ?? '';
    if (def.type === 'tags') return (v as string[]).map((t) => '#' + (def.options?.find((o) => o.id === t)?.name ?? '').replace(/\s+/g, '-')).join(' ');
    if (def.type === 'checkbox') return v ? '✓' : '';
    return String(v).replace(/\|/g, '\\|');
  };
  const head = ['Name', ...props.map((p) => p.name)];
  const lines = [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`];
  for (const r of rows) lines.push(`| [[${r.title || 'Untitled'}]] | ${props.map((p) => cell(r, p.id)).join(' | ')} |`);
  return lines.join('\n');
}

/** Export every page as Markdown (Obsidian-compatible [[links]]) in a zip. */
export async function exportAllMarkdown() {
  await flush();
  const imgs = await imageMap();
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const p of livePages()) {
    let path = pathFor(p);
    while (used.has(path)) path += '-' + p.id.slice(0, 4);
    used.add(path);
    const depth = path.split('/').length - 1;
    const rel = '../'.repeat(depth) + 'images/';
    let md = await pageToMarkdown(p.id, (id) => rel + (imgs.get(id) ?? id));
    if (p.kind === 'database') md += '\n' + dbTableMarkdown(p) + '\n';
    files[`${path}.md`] = strToU8(md);
  }
  const blobs = await db.query<{ id: string; mime: string; data: Uint8Array }>('SELECT id,mime,data FROM blobs WHERE data IS NOT NULL');
  for (const b of blobs) files[`images/${b.id}.${extFor(b.mime)}`] = b.data;
  download(`commonplace-markdown-${todayISO()}.zip`, zipSync(files, { level: 6 }), 'application/zip');
}

export async function exportPageMarkdown(pageId: string) {
  const p = getPage(pageId);
  let md = await pageToMarkdown(pageId);
  if (p?.kind === 'database') md += '\n' + dbTableMarkdown(p) + '\n';
  download(`${safeFileName(p?.title ?? 'page')}.md`, md, 'text/markdown');
}

/** Import .md files, or a .zip of them. */
export async function importMarkdown(files: File[], parentId: string | null = null) {
  const items: { name: string; text: string }[] = [];
  for (const f of files) {
    if (f.name.toLowerCase().endsWith('.zip')) {
      const z = unzipSync(new Uint8Array(await f.arrayBuffer()));
      for (const [name, data] of Object.entries(z)) if (/\.(md|markdown|txt)$/i.test(name)) items.push({ name, text: strFromU8(data) });
    } else items.push({ name: f.name, text: await f.text() });
  }
  return importMarkdownFiles(items, parentId);
}

/** Full backup: every page, database and image, restorable into this app. */
export async function createBackup() {
  await flush();
  const data = await encodeAllDocs();
  const blobs = await db.query<{ id: string; mime: string; data: Uint8Array }>('SELECT id,mime,data FROM blobs WHERE data IS NOT NULL');
  const files: Record<string, Uint8Array> = {
    'workspace.bin': data,
    'manifest.json': strToU8(JSON.stringify({ app: 'commonplace', version: 1, created: new Date().toISOString(), pages: allPages().length, images: blobs.map((b) => ({ id: b.id, mime: b.mime })) })),
  };
  for (const b of blobs) files[`images/${b.id}`] = b.data;
  download(`commonplace-backup-${todayISO()}.zip`, zipSync(files, { level: 6 }), 'application/zip');
  localStorage.setItem('lastBackup', String(Date.now()));
}

/** Restore merges the backup into the current workspace; nothing current is deleted. */
export async function restoreBackup(file: File) {
  const z = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!z['workspace.bin']) throw new Error('This file is not a Commonplace backup.');
  await applyBatchFile(z['workspace.bin']);
  const manifest = JSON.parse(strFromU8(z['manifest.json'] ?? strToU8('{}')));
  const mimes = new Map<string, string>((manifest.images ?? []).map((i: any) => [i.id, i.mime]));
  for (const [name, data] of Object.entries(z)) {
    if (!name.startsWith('images/')) continue;
    const id = name.slice(7);
    await db.query('INSERT OR IGNORE INTO blobs(id,mime,data,size,uploaded,accessed) VALUES(?,?,?,?,0,?)', [id, mimes.get(id) ?? 'image/png', data, data.length, Date.now()]);
  }
  await flush();
}
