/// <reference lib="webworker" />
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

type Stmt = { sql: string; params?: unknown[] };
type Req =
  | { id: number; op: 'init' }
  | { id: number; op: 'query'; sql: string; params?: unknown[] }
  | { id: number; op: 'batch'; stmts: Stmt[] }
  | { id: number; op: 'export' };

let db: any = null;
let poolUtil: any = null;
let persistent = false;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS updates(id INTEGER PRIMARY KEY, doc_id TEXT NOT NULL, data BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS updates_doc ON updates(doc_id);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, doc_id TEXT NOT NULL, data BLOB NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(page_id UNINDEXED, title, body, tokenize='porter unicode61');
CREATE TABLE IF NOT EXISTS content_text(page_id TEXT PRIMARY KEY, text TEXT);
CREATE TABLE IF NOT EXISTS links(src TEXT NOT NULL, dst TEXT NOT NULL, PRIMARY KEY(src, dst));
CREATE TABLE IF NOT EXISTS tasks(task_id TEXT PRIMARY KEY, page_id TEXT NOT NULL, text TEXT, checked INTEGER, due TEXT);
CREATE INDEX IF NOT EXISTS tasks_page ON tasks(page_id);
CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY, mime TEXT, data BLOB, size INTEGER, uploaded INTEGER DEFAULT 0, accessed INTEGER);
CREATE TABLE IF NOT EXISTS sync_applied(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
`;

async function init() {
  const sqlite3 = await sqlite3InitModule();
  try {
    poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'commonplace-pool', initialCapacity: 8 });
    db = new poolUtil.OpfsSAHPoolDb('/commonplace.sqlite3');
    persistent = true;
  } catch (e) {
    console.warn('OPFS unavailable, using in-memory SQLite', e);
    db = new sqlite3.oo1.DB(':memory:', 'c');
    persistent = false;
  }
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL;');
  db.exec(SCHEMA);
  return { persistent };
}

function query(sql: string, params?: unknown[]) {
  const rows: Record<string, unknown>[] = [];
  db.exec({ sql, bind: params && params.length ? params : undefined, rowMode: 'object', resultRows: rows });
  return rows;
}

self.onmessage = async (ev: MessageEvent<Req>) => {
  const msg = ev.data;
  try {
    let result: unknown;
    if (msg.op === 'init') result = await init();
    else if (msg.op === 'query') result = query(msg.sql, msg.params);
    else if (msg.op === 'batch') {
      db.exec('BEGIN');
      try {
        result = msg.stmts.map((s) => query(s.sql, s.params));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } else if (msg.op === 'export') {
      result = persistent ? await poolUtil.exportFile('/commonplace.sqlite3') : null;
    }
    (self as any).postMessage({ id: msg.id, result });
  } catch (e: any) {
    (self as any).postMessage({ id: msg.id, error: String(e?.message ?? e) });
  }
};
