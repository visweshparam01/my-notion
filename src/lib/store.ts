import * as Y from 'yjs';
import { useSyncExternalStore } from 'react';
import { db } from './db';
import { uid } from './util';

/* ------------------------------------------------------------------ types */

export type PropType = 'text' | 'number' | 'select' | 'tags' | 'date' | 'checkbox' | 'url';
export interface PropOption { id: string; name: string; color: string }
export interface PropDef { id: string; name: string; type: PropType; options?: PropOption[]; order: number }
export type ViewType = 'table' | 'board' | 'calendar';
export interface ViewDef {
  id: string;
  name: string;
  type: ViewType;
  order: number;
  groupBy?: string | null;
  dateProp?: string | null;
  sort?: { prop: string; dir: 'asc' | 'desc' } | null;
  filter?: { prop: string; value: string } | null;
}
export type PageKind = 'page' | 'database';
export interface Page {
  id: string;
  title: string;
  icon: string;
  parentId: string | null;
  order: number;
  kind: PageKind;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  isTemplate: boolean;
  dbId: string | null;
  props: Record<string, any>;
  schema: Record<string, PropDef>;
  views: Record<string, ViewDef>;
}

export const OPTION_COLORS = ['blue', 'green', 'amber', 'red', 'violet', 'teal', 'pink', 'grey'];

/* ------------------------------------------------------------ workspace */

export const ws = new Y.Doc();
const pagesMap = ws.getMap<Y.Map<any>>('pages');
export const WS_DOC = 'ws';
export const pageDocId = (id: string) => 'p:' + id;

let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  cache = null;
  listeners.forEach((l) => l());
};
export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function useStoreVersion() {
  return useSyncExternalStore(subscribe, () => version);
}

let cache: Map<string, Page> | null = null;
function toPage(m: Y.Map<any>): Page {
  const j = m.toJSON();
  return {
    id: j.id,
    title: j.title ?? '',
    icon: j.icon ?? '',
    parentId: j.parentId ?? null,
    order: j.order ?? 0,
    kind: j.kind ?? 'page',
    createdAt: j.createdAt ?? 0,
    updatedAt: j.updatedAt ?? 0,
    deletedAt: j.deletedAt ?? null,
    isTemplate: !!j.isTemplate,
    dbId: j.dbId ?? null,
    props: j.props ?? {},
    schema: j.schema ?? {},
    views: j.views ?? {},
  };
}
export function pagesById(): Map<string, Page> {
  if (!cache) {
    cache = new Map();
    pagesMap.forEach((m, id) => {
      if (m instanceof Y.Map && m.get('id')) cache!.set(id, toPage(m));
    });
  }
  return cache;
}
export const allPages = () => [...pagesById().values()];
export const getPage = (id: string | null | undefined) => (id ? pagesById().get(id) : undefined);
export const livePages = () => allPages().filter((p) => !p.deletedAt);
export const childrenOf = (parentId: string | null, includeTemplates = false) =>
  livePages()
    .filter((p) => p.parentId === parentId && !p.dbId && (includeTemplates || !p.isTemplate))
    .sort((a, b) => a.order - b.order);
export const rowsOf = (dbId: string) => livePages().filter((p) => p.dbId === dbId).sort((a, b) => a.order - b.order);
export const titleOf = (id: string) => {
  const p = getPage(id);
  return p ? p.title || 'Untitled' : 'Missing page';
};
export function sortedProps(db: Page): PropDef[] {
  return Object.values(db.schema).sort((a, b) => a.order - b.order);
}
export function sortedViews(db: Page): ViewDef[] {
  return Object.values(db.views).sort((a, b) => a.order - b.order);
}
export function breadcrumbs(id: string): Page[] {
  const out: Page[] = [];
  let p = getPage(id);
  const seen = new Set<string>();
  while (p && !seen.has(p.id)) {
    seen.add(p.id);
    out.unshift(p);
    p = getPage(p.parentId ?? p.dbId);
  }
  return out;
}

/* -------------------------------------------------------- page mutations */

function ymap(id: string) {
  return pagesMap.get(id);
}
function nextOrder(parentId: string | null, dbId: string | null) {
  let max = 0;
  pagesMap.forEach((m) => {
    if ((m.get('parentId') ?? null) === parentId && (m.get('dbId') ?? null) === dbId) max = Math.max(max, m.get('order') ?? 0);
  });
  return max + 1;
}

export interface CreateOpts {
  title?: string;
  icon?: string;
  parentId?: string | null;
  kind?: PageKind;
  dbId?: string | null;
  props?: Record<string, any>;
  isTemplate?: boolean;
  schema?: PropDef[];
  views?: ViewDef[];
  order?: number;
}
export function createPage(o: CreateOpts = {}): string {
  const id = uid();
  const now = Date.now();
  ws.transact(() => {
    const m = new Y.Map<any>();
    pagesMap.set(id, m);
    m.set('id', id);
    m.set('title', o.title ?? '');
    m.set('icon', o.icon ?? '');
    m.set('parentId', o.parentId ?? null);
    m.set('dbId', o.dbId ?? null);
    m.set('order', o.order ?? nextOrder(o.parentId ?? null, o.dbId ?? null));
    m.set('kind', o.kind ?? 'page');
    m.set('createdAt', now);
    m.set('updatedAt', now);
    m.set('deletedAt', null);
    m.set('isTemplate', !!o.isTemplate);
    const props = new Y.Map<any>();
    m.set('props', props);
    for (const [k, v] of Object.entries(o.props ?? {})) props.set(k, v);
    if ((o.kind ?? 'page') === 'database') {
      const schema = new Y.Map<any>();
      const views = new Y.Map<any>();
      m.set('schema', schema);
      m.set('views', views);
      (o.schema ?? [{ id: uid(6), name: 'Tags', type: 'tags', options: [], order: 1 }]).forEach((d) => schema.set(d.id, d));
      (o.views ?? [{ id: uid(6), name: 'Table', type: 'table', order: 1 }]).forEach((v) => views.set(v.id, v));
    }
  });
  return id;
}

export function updatePage(id: string, patch: Partial<Pick<Page, 'title' | 'icon' | 'parentId' | 'order' | 'isTemplate'>>) {
  const m = ymap(id);
  if (!m) return;
  ws.transact(() => {
    for (const [k, v] of Object.entries(patch)) m.set(k, v);
    m.set('updatedAt', Date.now());
  });
}
export function touchPage(id: string) {
  const m = ymap(id);
  if (m) m.set('updatedAt', Date.now());
}
export function setProp(id: string, propId: string, value: any) {
  const m = ymap(id);
  if (!m) return;
  ws.transact(() => {
    let props = m.get('props');
    if (!(props instanceof Y.Map)) {
      props = new Y.Map();
      m.set('props', props);
    }
    if (value === null || value === undefined || value === '') props.delete(propId);
    else props.set(propId, value);
    m.set('updatedAt', Date.now());
  });
}
export function upsertPropDef(dbId: string, def: PropDef) {
  const s = ymap(dbId)?.get('schema');
  if (s instanceof Y.Map) s.set(def.id, def);
}
export function deletePropDef(dbId: string, propId: string) {
  const s = ymap(dbId)?.get('schema');
  if (s instanceof Y.Map) s.delete(propId);
}
export function upsertView(dbId: string, v: ViewDef) {
  const s = ymap(dbId)?.get('views');
  if (s instanceof Y.Map) s.set(v.id, v);
}
export function deleteView(dbId: string, viewId: string) {
  const s = ymap(dbId)?.get('views');
  if (s instanceof Y.Map) s.delete(viewId);
}

function descendants(id: string): string[] {
  const out: string[] = [];
  const walk = (pid: string) => {
    pagesMap.forEach((m, cid) => {
      if (m.get('parentId') === pid || m.get('dbId') === pid) {
        out.push(cid);
        walk(cid);
      }
    });
  };
  walk(id);
  return out;
}
export function trashPage(id: string) {
  const ts = Date.now();
  ws.transact(() => {
    for (const pid of [id, ...descendants(id)]) {
      const m = ymap(pid);
      if (m && !m.get('deletedAt')) m.set('deletedAt', ts);
    }
  });
}
export function restorePage(id: string) {
  const ts = ymap(id)?.get('deletedAt');
  ws.transact(() => {
    for (const pid of [id, ...descendants(id)]) {
      const m = ymap(pid);
      if (m && m.get('deletedAt') === ts) m.set('deletedAt', null);
    }
    // If the parent is still in the trash, restore to the top level.
    const m = ymap(id);
    const parent = m?.get('parentId');
    if (parent && (!ymap(parent) || ymap(parent)!.get('deletedAt'))) m!.set('parentId', null);
    const dbParent = m?.get('dbId');
    if (dbParent && (!ymap(dbParent) || ymap(dbParent)!.get('deletedAt'))) {
      m!.set('dbId', null);
    }
  });
}
export function purgePage(id: string) {
  const ids = [id, ...descendants(id)];
  ws.transact(() => ids.forEach((pid) => pagesMap.delete(pid)));
  ids.forEach(dropLocalPageData);
}
export function movePage(id: string, parentId: string | null, order?: number) {
  if (parentId === id || (parentId && descendants(id).includes(parentId))) return;
  updatePage(id, { parentId, order: order ?? nextOrder(parentId, null) });
}
export function trashedRoots(): Page[] {
  return allPages()
    .filter((p) => p.deletedAt)
    .filter((p) => {
      const parent = getPage(p.parentId ?? p.dbId);
      return !parent || parent.deletedAt !== p.deletedAt;
    })
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

/* ------------------------------------------------------ doc persistence */

const docs = new Map<string, Y.Doc>();
const loading = new Map<string, Promise<Y.Doc>>();
type Pending = { docId: string; data: Uint8Array; local: boolean };
let queue: Pending[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export type SaveState = 'saved' | 'saving' | 'error';
let saveState: SaveState = 'saved';
const saveListeners = new Set<() => void>();
function setSaveState(s: SaveState) {
  saveState = s;
  saveListeners.forEach((l) => l());
}
export function useSaveState() {
  return useSyncExternalStore(
    (l) => {
      saveListeners.add(l);
      return () => saveListeners.delete(l);
    },
    () => saveState,
  );
}

const changeHooks = new Set<(docId: string, local: boolean) => void>();
export function onDocChange(fn: (docId: string, local: boolean) => void) {
  changeHooks.add(fn);
  return () => changeHooks.delete(fn);
}

function attach(docId: string, doc: Y.Doc) {
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'load') return;
    const local = origin !== 'remote';
    queue.push({ docId, data: update, local });
    setSaveState('saving');
    if (!flushTimer) flushTimer = setTimeout(flush, 350);
    changeHooks.forEach((h) => h(docId, local));
  });
}

export async function flush() {
  flushTimer = null;
  if (!queue.length) return;
  const items = queue;
  queue = [];
  const stmts: { sql: string; params: unknown[] }[] = [];
  for (const it of items) {
    stmts.push({ sql: 'INSERT INTO updates(doc_id,data) VALUES(?,?)', params: [it.docId, it.data] });
    if (it.local) stmts.push({ sql: 'INSERT INTO outbox(doc_id,data) VALUES(?,?)', params: [it.docId, it.data] });
  }
  try {
    await db.batch(stmts);
    setSaveState(queue.length ? 'saving' : 'saved');
    localOutboxHooks.forEach((h) => items.some((i) => i.local) && h());
    const touched = [...new Set(items.map((i) => i.docId))];
    for (const d of touched) await maybeCompact(d);
  } catch (e) {
    console.error('save failed', e);
    queue = items.concat(queue);
    setSaveState('error');
    flushTimer = setTimeout(flush, 2000);
  }
}
const localOutboxHooks = new Set<() => void>();
export function onLocalChangesSaved(fn: () => void) {
  localOutboxHooks.add(fn);
}

async function maybeCompact(docId: string) {
  const [{ n }] = await db.query<{ n: number }>('SELECT count(*) n FROM updates WHERE doc_id=?', [docId]);
  if (n < 80) return;
  const rows = await db.query<{ id: number; data: Uint8Array }>('SELECT id,data FROM updates WHERE doc_id=? ORDER BY id', [docId]);
  const merged = Y.mergeUpdates(rows.map((r) => r.data));
  const maxId = rows[rows.length - 1].id;
  await db.batch([
    { sql: 'DELETE FROM updates WHERE doc_id=? AND id<=?', params: [docId, maxId] },
    { sql: 'INSERT INTO updates(doc_id,data) VALUES(?,?)', params: [docId, merged] },
  ]);
}

export async function mergedUpdate(docId: string): Promise<Uint8Array | null> {
  const rows = await db.query<{ data: Uint8Array }>('SELECT data FROM updates WHERE doc_id=? ORDER BY id', [docId]);
  if (!rows.length) return null;
  return Y.mergeUpdates(rows.map((r) => r.data));
}

export function loadDoc(docId: string): Promise<Y.Doc> {
  if (docId === WS_DOC) return Promise.resolve(ws);
  const d = docs.get(docId);
  if (d) return Promise.resolve(d);
  let p = loading.get(docId);
  if (!p) {
    p = (async () => {
      const doc = new Y.Doc({ gc: true });
      const rows = await db.query<{ data: Uint8Array }>('SELECT data FROM updates WHERE doc_id=? ORDER BY id', [docId]);
      if (rows.length) Y.applyUpdate(doc, Y.mergeUpdates(rows.map((r) => r.data)), 'load');
      attach(docId, doc);
      docs.set(docId, doc);
      loading.delete(docId);
      return doc;
    })();
    loading.set(docId, p);
  }
  return p;
}
export const loadPageDoc = (pageId: string) => loadDoc(pageDocId(pageId));
export const isDocLoaded = (docId: string) => docId === WS_DOC || docs.has(docId);

/** Apply an update that came from another device. */
export async function applyRemote(docId: string, update: Uint8Array) {
  if (docId === WS_DOC) {
    Y.applyUpdate(ws, update, 'remote');
    return;
  }
  if (!pagesMap.has(docId.slice(2)) && docId.startsWith('p:')) {
    // Content for a page we don't know (yet). Store it; the workspace entry usually follows.
  }
  const doc = await loadDoc(docId);
  Y.applyUpdate(doc, update, 'remote');
}

async function dropLocalPageData(id: string) {
  const docId = pageDocId(id);
  docs.get(docId)?.destroy();
  docs.delete(docId);
  await db.batch([
    { sql: 'DELETE FROM updates WHERE doc_id=?', params: [docId] },
    { sql: 'DELETE FROM fts WHERE page_id=?', params: [id] },
    { sql: 'DELETE FROM content_text WHERE page_id=?', params: [id] },
    { sql: 'DELETE FROM links WHERE src=?', params: [id] },
    { sql: 'DELETE FROM tasks WHERE page_id=?', params: [id] },
  ]);
}

/* ------------------------------------------------------------- startup */

export let persistent = true;
export async function initStore() {
  const r = await db.init();
  persistent = r.persistent;
  const rows = await db.query<{ data: Uint8Array }>('SELECT data FROM updates WHERE doc_id=? ORDER BY id', [WS_DOC]);
  if (rows.length) Y.applyUpdate(ws, Y.mergeUpdates(rows.map((r) => r.data)), 'load');
  attach(WS_DOC, ws);
  pagesMap.observeDeep((events) => {
    // Clean up local data of pages that were permanently deleted on another device.
    for (const ev of events) {
      if (ev.target === pagesMap) {
        ev.changes.keys.forEach((c, key) => {
          if (c.action === 'delete') dropLocalPageData(key);
        });
      }
    }
    emit();
  });
  emit();
  window.addEventListener('pagehide', () => flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
}

/** Every doc id that has stored data (used for snapshots and backups). */
export async function allDocIds(): Promise<string[]> {
  const r = await db.query<{ doc_id: string }>('SELECT DISTINCT doc_id FROM updates');
  return r.map((x) => x.doc_id);
}

/** Turn an (empty) page into a database with the given properties and views. */
export function convertToDatabase(id: string, schema: PropDef[], views: ViewDef[]) {
  const m = ymap(id);
  if (!m) return;
  ws.transact(() => {
    m.set('kind', 'database');
    const s = new Y.Map<any>();
    const v = new Y.Map<any>();
    m.set('schema', s);
    m.set('views', v);
    schema.forEach((d) => s.set(d.id, d));
    views.forEach((d) => v.set(d.id, d));
    m.set('updatedAt', Date.now());
  });
}
