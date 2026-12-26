import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { HOST, model } from './models';

/** The recogniser: Whisper, on this computer. One piece of speech at a time; no sound is kept after its text. */
declare const __MODEL_HOST__: string;
type In = { type: 'LOAD'; model: string; base: string; onlyCached: boolean } | { type: 'TEXT'; id: number; audio: Float32Array; language: string };
const out = (m: object) => (self as unknown as Worker).postMessage(m);
let asr: AutomaticSpeechRecognitionPipeline | null = null;
let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<In>) => { const m = e.data; chain = chain.then(() => handle(m)); };
const sizes = new Map<string, [number, number]>();
async function text(audio: Float32Array, language: string): Promise<string> {
  const r = await asr!(audio, { language, task: 'transcribe', max_new_tokens: 400, do_sample: false } as never);
  return (Array.isArray(r) ? r.map(x => x.text).join(' ') : r.text) ?? '';
}
async function handle(m: In): Promise<void> {
  if (m.type === 'LOAD') {
    const s = model(m.model)!;
    try {
      env.allowLocalModels = false; env.useBrowserCache = true; env.useWasmCache = false; env.remoteHost = `${__MODEL_HOST__ || HOST}/`;
      const wasm = env.backends.onnx.wasm!;
      // only the runtime inside the extension, never one from the internet
      wasm.wasmPaths = { mjs: `${m.base}ort/ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${m.base}ort/ort-wasm-simd-threaded.asyncify.wasm` } as never;
      wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency - 2)) : 1;
      if (m.onlyCached) { const c = await caches.open('transformers-cache'); if (!(await c.keys()).some(k => k.url.includes(s.repo) && k.url.endsWith('.onnx'))) throw new Error('The speech engine is not on this computer yet.'); }
      let said = 0;
      asr = await pipeline('automatic-speech-recognition', s.repo, { device: s.device, dtype: s.dtype as never, progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== 'progress' || !p.file || !p.total) return;
        sizes.set(p.file, [p.loaded ?? 0, p.total]);
        if (Date.now() - said < 250) return; said = Date.now();
        const all = [...sizes.values()]; out({ type: 'PROGRESS', loaded: all.reduce((n, x) => n + x[0], 0), total: Math.max(all.reduce((n, x) => n + x[1], 0), s.megabytes * 1e6) });
      } } as never) as AutomaticSpeechRecognitionPipeline;
      out({ type: 'PREPARING' });
      // the files are whole and this computer calculates correctly only if a known sentence comes out right ("The price is twenty five thousand rupees.")
      const pcm = new Int16Array(await (await fetch(`${m.base}assets/check.pcm`)).arrayBuffer()), known = Float32Array.from(pcm, v => v / 32768);
      await text(known, 'en'); // the first run also prepares the graphics chip
      if (m.onlyCached) { out({ type: 'READY', testMs: 0 }); return; } // it passed when it was set up
      const t = performance.now(), heard = await text(known, s.only ? 'hi' : 'en'), took = performance.now() - t;
      if (!(s.only ? /25|twenty|pach|price|prais|rup/i : /25[, ]?000|twenty.?five thousand/i).test(heard)) throw new Error('The speech engine did not pass its own test on this computer. Download it again.');
      out({ type: 'READY', testMs: Math.round(took) });
    } catch (e) { asr = null; out({ type: 'FAILED', message: String((e as Error)?.message ?? e).slice(0, 300) }); }
    return;
  }
  const t = performance.now();
  try { if (!asr) throw new Error('The speech engine is not ready.'); out({ type: 'TEXT', id: m.id, text: await text(m.audio, m.language), ms: Math.round(performance.now() - t) }); }
  catch (e) { out({ type: 'TEXT', id: m.id, error: String((e as Error)?.message ?? e).slice(0, 300), ms: Math.round(performance.now() - t) }); }
}
