import { db } from './db';
import { uid } from './util';

// Images live in SQLite on the device that added them and in the sync repository.
// Other devices download an image the first time it is shown and keep it cached.

const urls = new Map<string, string>();
let remoteFetch: ((id: string) => Promise<{ data: Uint8Array; mime: string } | null>) | null = null;
export function setRemoteBlobFetcher(fn: typeof remoteFetch) {
  remoteFetch = fn;
}
const uploadHooks = new Set<() => void>();
export function onBlobAdded(fn: () => void) {
  uploadHooks.add(fn);
}

async function shrink(file: File): Promise<{ data: Uint8Array; mime: string }> {
  // Downscale very large photos (phone cameras) to keep storage small.
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return { data: new Uint8Array(await file.arrayBuffer()), mime: file.type };
  }
  try {
    const bmp = await createImageBitmap(file);
    const max = 2000;
    if (bmp.width <= max && bmp.height <= max && file.size < 1_500_000) {
      return { data: new Uint8Array(await file.arrayBuffer()), mime: file.type };
    }
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await c.convertToBlob({ type: 'image/webp', quality: 0.85 });
    return { data: new Uint8Array(await blob.arrayBuffer()), mime: 'image/webp' };
  } catch {
    return { data: new Uint8Array(await file.arrayBuffer()), mime: file.type };
  }
}

export async function saveBlob(file: File): Promise<string> {
  const id = uid(16);
  const { data, mime } = await shrink(file);
  await db.query('INSERT INTO blobs(id,mime,data,size,uploaded,accessed) VALUES(?,?,?,?,0,?)', [id, mime, data, data.length, Date.now()]);
  urls.set(id, URL.createObjectURL(new Blob([data as BlobPart], { type: mime })));
  uploadHooks.forEach((h) => h());
  return id;
}

export async function getBlob(id: string): Promise<{ data: Uint8Array; mime: string } | null> {
  const rows = await db.query<{ data: Uint8Array; mime: string }>('SELECT data,mime FROM blobs WHERE id=? AND data IS NOT NULL', [id]);
  if (rows[0]) return rows[0];
  if (!remoteFetch) return null;
  const r = await remoteFetch(id);
  if (r) await db.query('INSERT OR REPLACE INTO blobs(id,mime,data,size,uploaded,accessed) VALUES(?,?,?,?,1,?)', [id, r.mime, r.data, r.data.length, Date.now()]);
  return r;
}

export async function getBlobUrl(id: string): Promise<string | null> {
  const cached = urls.get(id);
  if (cached) return cached;
  const b = await getBlob(id);
  if (!b) return null;
  const url = URL.createObjectURL(new Blob([b.data as BlobPart], { type: b.mime }));
  urls.set(id, url);
  db.query('UPDATE blobs SET accessed=? WHERE id=?', [Date.now(), id]);
  return url;
}

export async function pendingUploads() {
  return db.query<{ id: string; mime: string; data: Uint8Array }>('SELECT id,mime,data FROM blobs WHERE uploaded=0 AND data IS NOT NULL');
}
export async function markUploaded(id: string) {
  await db.query('UPDATE blobs SET uploaded=1 WHERE id=?', [id]);
}
export async function cacheSize(): Promise<{ count: number; bytes: number; notUploaded: number }> {
  const [r] = await db.query<{ c: number; b: number; n: number }>(
    'SELECT count(*) c, coalesce(sum(size),0) b, coalesce(sum(uploaded=0),0) n FROM blobs WHERE data IS NOT NULL',
  );
  return { count: r.c, bytes: r.b, notUploaded: r.n };
}
/** Remove local copies of images that are safely stored in the sync repository. */
export async function clearUploadedCache() {
  await db.query('DELETE FROM blobs WHERE uploaded=1');
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
}
