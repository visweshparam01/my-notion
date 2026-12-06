import * as Y from 'yjs';
import { db } from './db';
import { allPages, getPage, loadPageDoc, onDocChange, sortedProps, subscribe, type Page } from './store';

export interface Extracted {
  text: string;
  links: string[];
  tasks: { taskId: string; text: string; checked: boolean; due: string | null }[];
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'taskItem', 'codeBlock', 'blockquote', 'tableCell', 'tableHeader']);

export function extract(frag: Y.XmlFragment): Extracted {
  const links = new Set<string>();
  const tasks: Extracted['tasks'] = [];
  const textOf = (n: Y.XmlElement | Y.XmlFragment | Y.XmlText): string => {
    if (n instanceof Y.XmlText) {
      return (n.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('');
    }
    let s = '';
    for (const c of n.toArray()) {
      if (c instanceof Y.XmlElement && c.nodeName === 'pageLink') {
        const id = c.getAttribute('id') as unknown as string;
        if (id) links.add(id);
        const p = id ? getPage(id) : undefined;
        s += p ? p.title : '';
        continue;
      }
      if (c instanceof Y.XmlElement && c.nodeName === 'taskItem') {
        const t = textOf(c).trim();
        const taskId = c.getAttribute('taskId') as unknown as string;
        const checked = c.getAttribute('checked') as unknown;
        if (taskId) tasks.push({ taskId, text: t, checked: checked === true || checked === 'true', due: (c.getAttribute('due') as unknown as string) || null });
        s += t + '\n';
        continue;
      }
      const inner = textOf(c as any);
      s += c instanceof Y.XmlElement && BLOCKS.has(c.nodeName) ? inner + '\n' : inner;
    }
    return s;
  };
  const text = textOf(frag).replace(/\n{3,}/g, '\n\n').trim();
  return { text, links: [...links], tasks };
}

function propsText(p: Page): string {
  const db = p.dbId ? getPage(p.dbId) : undefined;
  if (!db) return '';
  const parts: string[] = [];
  for (const def of sortedProps(db)) {
    const v = p.props[def.id];
    if (v == null || v === '') continue;
    if (def.type === 'select') parts.push(def.options?.find((o) => o.id === v)?.name ?? '');
    else if (def.type === 'tags') parts.push(...(v as string[]).map((id) => '#' + (def.options?.find((o) => o.id === id)?.name ?? '')));
    else if (def.type === 'checkbox') continue;
    else parts.push(String(v));
  }
  return parts.join(' ');
}

const contentText = new Map<string, string>();
const signatures = new Map<string, string>();

async function writeFts(ids: string[]) {
  const stmts: { sql: string; params: unknown[] }[] = [];
  for (const id of ids) {
    const p = getPage(id);
    stmts.push({ sql: 'DELETE FROM fts WHERE page_id=?', params: [id] });
    if (p) stmts.push({ sql: 'INSERT INTO fts(page_id,title,body) VALUES(?,?,?)', params: [id, p.title, propsText(p) + '\n' + (contentText.get(id) ?? '')] });
  }
  if (stmts.length) await db.batch(stmts);
}

export async function indexPageContent(pageId: string) {
  const doc = await loadPageDoc(pageId);
  const ex = extract(doc.getXmlFragment('content'));
  contentText.set(pageId, ex.text);
  const stmts: { sql: string; params: unknown[] }[] = [
    { sql: 'INSERT OR REPLACE INTO content_text(page_id,text) VALUES(?,?)', params: [pageId, ex.text] },
    { sql: 'DELETE FROM links WHERE src=?', params: [pageId] },
    { sql: 'DELETE FROM tasks WHERE page_id=?', params: [pageId] },
  ];
  for (const dst of ex.links) stmts.push({ sql: 'INSERT OR IGNORE INTO links(src,dst) VALUES(?,?)', params: [pageId, dst] });
  for (const t of ex.tasks)
    stmts.push({ sql: 'INSERT OR REPLACE INTO tasks(task_id,page_id,text,checked,due) VALUES(?,?,?,?,?)', params: [t.taskId, pageId, t.text, t.checked ? 1 : 0, t.due] });
  await db.batch(stmts);
  await writeFts([pageId]);
  indexListeners.forEach((l) => l());
}

const indexListeners = new Set<() => void>();
export function onIndexChange(l: () => void) {
  indexListeners.add(l);
  return () => {
    indexListeners.delete(l);
  };
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
function scheduleContent(pageId: string) {
  clearTimeout(timers.get(pageId));
  timers.set(
    pageId,
    setTimeout(() => {
      timers.delete(pageId);
      indexPageContent(pageId).catch(console.error);
    }, 700),
  );
}

let wsTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleWorkspace() {
  clearTimeout(wsTimer);
  wsTimer = setTimeout(async () => {
    const changed: string[] = [];
    const seen = new Set<string>();
    for (const p of allPages()) {
      seen.add(p.id);
      const sig = p.title + '|' + JSON.stringify(p.props) + '|' + (p.dbId ?? '');
      if (signatures.get(p.id) !== sig) {
        signatures.set(p.id, sig);
        changed.push(p.id);
      }
    }
    for (const id of [...signatures.keys()]) if (!seen.has(id)) signatures.delete(id);
    if (changed.length) {
      await writeFts(changed);
      indexListeners.forEach((l) => l());
    }
  }, 400);
}

export async function initIndexer() {
  const rows = await db.query<{ page_id: string; text: string }>('SELECT page_id,text FROM content_text');
  rows.forEach((r) => contentText.set(r.page_id, r.text));
  onDocChange((docId) => {
    if (docId.startsWith('p:')) scheduleContent(docId.slice(2));
  });
  subscribe(scheduleWorkspace);
  scheduleWorkspace();
}

/* -------------------------------------------------------------- queries */

export interface SearchHit { id: string; title: string; snippet: string }
export async function search(q: string, limit = 30): Promise<SearchHit[]> {
  const terms = q
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["*^():]/g, ''))
    .filter(Boolean);
  if (!terms.length) return [];
  const match = terms.map((t) => `"${t}"*`).join(' ');
  try {
    const rows = await db.query<{ page_id: string; title: string; snip: string }>(
      `SELECT page_id, title, snippet(fts, 2, '[[', ']]', '…', 12) snip FROM fts WHERE fts MATCH ? ORDER BY bm25(fts, 0, 8, 1) LIMIT ?`,
      [match, limit * 2],
    );
    return rows
      .filter((r) => {
        const p = getPage(r.page_id);
        return p && !p.deletedAt;
      })
      .slice(0, limit)
      .map((r) => ({ id: r.page_id, title: r.title, snippet: r.snip }));
  } catch {
    return [];
  }
}

export async function linkRows() {
  return db.query<{ src: string; dst: string }>('SELECT src,dst FROM links');
}
export async function backlinks(id: string) {
  const r = await db.query<{ src: string }>('SELECT src FROM links WHERE dst=?', [id]);
  return r.map((x) => x.src).filter((s) => {
    const p = getPage(s);
    return p && !p.deletedAt;
  });
}
export interface TaskRow { task_id: string; page_id: string; text: string; checked: number; due: string | null }
export async function allTasks() {
  return db.query<TaskRow>('SELECT * FROM tasks');
}

/** Toggle a task from outside the editor (Tasks view). */
export async function setTaskChecked(pageId: string, taskId: string, checked: boolean) {
  const doc = await loadPageDoc(pageId);
  const walk = (n: Y.XmlFragment | Y.XmlElement): boolean => {
    for (const c of n.toArray()) {
      if (c instanceof Y.XmlElement) {
        if (c.nodeName === 'taskItem' && (c.getAttribute('taskId') as unknown) === taskId) {
          doc.transact(() => c.setAttribute('checked', checked as any));
          return true;
        }
        if (walk(c)) return true;
      }
    }
    return false;
  };
  walk(doc.getXmlFragment('content'));
}
