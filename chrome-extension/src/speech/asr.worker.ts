import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { HOST, installed } from './store';
import { serve } from './work';

/** Whisper, through Transformers.js. One piece of speech at a time; no sound is kept after its text. */
const out = (m: object) => (self as unknown as Worker).postMessage(m);
/** Whisper is always told the language: its own detection took Hindi with English words for something else in the tests, and then it translates. Hinglish is Hindi: it writes the English words as they are. */
const WHISPER = new Set(['hi', 'en', 'mr', 'gu', 'ta', 'te', 'kn', 'ml', 'bn', 'pa', 'ur', 'ne', 'as', 'sa', 'sd']);
let asr: AutomaticSpeechRecognitionPipeline | null = null, onlyHindi = false;
serve({
  // the Hinglish engines were trained with one language token
  testLanguage: p => (p.languages.includes('mr') || p.id === 'small' ? 'en' : 'hi'),
  async load(p, base, again) {
    env.allowLocalModels = false; env.useBrowserCache = true; env.useWasmCache = false; env.remoteHost = `${HOST}/`; onlyHindi = p.id === 'swift' || p.id === 'apex';
    const wasm = env.backends.onnx.wasm!;
    // only the runtime inside the extension, never one from the internet
    wasm.wasmPaths = { mjs: `${base}ort/ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${base}ort/ort-wasm-simd-threaded.asyncify.wasm` } as never;
    wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency - 2)) : 1;
    if (again && !(await installed(p))) throw new Error('This language is not on this computer yet.');
    const sizes = new Map<string, [number, number]>(); let said = 0;
    asr = await pipeline('automatic-speech-recognition', p.repo, { device: p.device, dtype: p.dtype as never, progress_callback: (x: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (x.status !== 'progress' || !x.file || !x.total) return;
      sizes.set(x.file, [x.loaded ?? 0, x.total]);
      if (Date.now() - said < 250) return; said = Date.now();
      const all = [...sizes.values()]; out({ type: 'PROGRESS', loaded: all.reduce((n, s) => n + s[0], 0), total: Math.max(all.reduce((n, s) => n + s[1], 0), p.megabytes * 1e6) });
    } } as never) as AutomaticSpeechRecognitionPipeline;
  },
  async text(audio, language) {
    const r = await asr!(audio, { language: onlyHindi || !WHISPER.has(language) ? 'hi' : language, task: 'transcribe', max_new_tokens: 400, do_sample: false } as never);
    return { text: (Array.isArray(r) ? r.map(x => x.text).join(' ') : r.text) ?? '', confidence: null };
  }
});
