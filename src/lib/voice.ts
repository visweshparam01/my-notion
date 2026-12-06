import { useSyncExternalStore } from 'react';

export const VOICE_MODELS = [
  { id: 'onnx-community/whisper-tiny.en', label: 'Fast (tiny, ~45 MB)' },
  { id: 'onnx-community/whisper-base.en', label: 'Accurate (base, ~90 MB)' },
];
export const voiceModel = () => localStorage.getItem('voiceModel') || VOICE_MODELS[0].id;
export const setVoiceModel = (m: string) => localStorage.setItem('voiceModel', m);

type Phase = 'idle' | 'recording' | 'loading-model' | 'transcribing' | 'error';
interface VoiceState { phase: Phase; progress: number; error: string; seconds: number }
let st: VoiceState = { phase: 'idle', progress: 0, error: '', seconds: 0 };
const ls = new Set<() => void>();
const set = (p: Partial<VoiceState>) => {
  st = { ...st, ...p };
  ls.forEach((l) => l());
};
export const useVoiceState = () =>
  useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => st,
  );

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();
const fileProgress = new Map<string, [number, number]>();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') {
        fileProgress.set(m.file, [m.loaded, m.total]);
        let a = 0,
          b = 0;
        fileProgress.forEach(([l, t]) => ((a += l), (b += t)));
        set({ phase: 'loading-model', progress: b ? a / b : 0 });
        return;
      }
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.type === 'error') w.reject(new Error(m.error));
      else w.resolve(m.text ?? '');
    };
  }
  return worker;
}

let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let stream: MediaStream | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

export async function startRecording() {
  if (st.phase === 'recording') return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    set({ phase: 'error', error: 'Microphone access was blocked. Allow the microphone for this site in the browser settings, then try again.' });
    throw new Error('mic');
  }
  chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
  const started = Date.now();
  set({ phase: 'recording', seconds: 0, error: '' });
  timer = setInterval(() => set({ seconds: Math.floor((Date.now() - started) / 1000) }), 500);
  // Warm up the model in parallel so transcription starts sooner.
  const id = ++seq;
  getWorker().postMessage({ id, type: 'load', model: voiceModel() });
  waiting.set(id, { resolve: () => {}, reject: () => {} });
}

export function cancelRecording() {
  clearInterval(timer);
  recorder?.stop();
  stream?.getTracks().forEach((t) => t.stop());
  recorder = null;
  set({ phase: 'idle' });
}

export async function stopAndTranscribe(): Promise<string> {
  clearInterval(timer);
  const rec = recorder;
  if (!rec) return '';
  await new Promise<void>((r) => {
    rec.onstop = () => r();
    rec.stop();
  });
  stream?.getTracks().forEach((t) => t.stop());
  recorder = null;
  set({ phase: 'transcribing' });
  try {
    const blob = new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' });
    const ctx = new AudioContext({ sampleRate: 16000 });
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const audio = decoded.getChannelData(0).slice();
    ctx.close();
    const id = ++seq;
    const text = await new Promise<string>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      getWorker().postMessage({ id, type: 'transcribe', model: voiceModel(), audio }, [audio.buffer]);
    });
    set({ phase: 'idle' });
    return text.replace(/\[(BLANK_AUDIO|MUSIC|NOISE)\]/gi, '').trim();
  } catch (e: any) {
    set({
      phase: 'error',
      error: navigator.onLine
        ? 'Transcription failed: ' + (e?.message ?? e)
        : 'The voice model has not been downloaded yet. Connect to the internet once and record again; after that it works offline.',
    });
    throw e;
  }
}
export const clearVoiceError = () => set({ phase: 'idle', error: '' });
