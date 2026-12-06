/// <reference lib="webworker" />
import { pipeline, env } from '@huggingface/transformers';

// Model files are downloaded once from Hugging Face, then served from the browser cache (offline).
env.allowLocalModels = false;
env.useBrowserCache = true;
try {
  (env as any).useWasmCache = true;
} catch {}

let asr: any = null;
let loadedModel = '';

async function getPipeline(model: string) {
  if (asr && loadedModel === model) return asr;
  asr = await pipeline('automatic-speech-recognition', model, {
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } as any,
    device: 'wasm',
    progress_callback: (p: any) => {
      if (p.status === 'progress' && p.total) {
        (self as any).postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total });
      }
    },
  } as any);
  loadedModel = model;
  return asr;
}

self.onmessage = async (ev: MessageEvent) => {
  const { id, type, model, audio } = ev.data;
  try {
    if (type === 'load') {
      await getPipeline(model);
      (self as any).postMessage({ id, type: 'ready' });
    } else if (type === 'transcribe') {
      const p = await getPipeline(model);
      const out = await p(audio, { chunk_length_s: 30, stride_length_s: 5 });
      const text = Array.isArray(out) ? out.map((o: any) => o.text).join(' ') : out.text;
      (self as any).postMessage({ id, type: 'result', text: String(text ?? '').trim() });
    }
  } catch (e: any) {
    (self as any).postMessage({ id, type: 'error', error: String(e?.message ?? e) });
  }
};
