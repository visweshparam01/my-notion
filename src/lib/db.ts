// Thin promise RPC over the SQLite worker.
const worker = new Worker(new URL('../workers/sqlite.worker.ts', import.meta.url), { type: 'module' });
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
worker.onmessage = (ev) => {
  const { id, result, error } = ev.data;
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  error ? p.reject(new Error(error)) : p.resolve(result);
};
function call<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...msg });
  });
}

export type Row = Record<string, any>;
export const db = {
  init: () => call<{ persistent: boolean }>({ op: 'init' }),
  query: <T = Row>(sql: string, params: unknown[] = []) => call<T[]>({ op: 'query', sql, params }),
  batch: (stmts: { sql: string; params?: unknown[] }[]) => call<Row[][]>({ op: 'batch', stmts }),
  exportFile: () => call<Uint8Array | null>({ op: 'export' }),
  async get(k: string): Promise<string | null> {
    const r = await this.query<{ v: string }>('SELECT v FROM kv WHERE k=?', [k]);
    return r[0]?.v ?? null;
  },
  set: (k: string, v: string) => call({ op: 'query', sql: 'INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)', params: [k, v] }),
};
