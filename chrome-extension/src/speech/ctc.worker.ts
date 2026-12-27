import * as ort from 'onnxruntime-web/wasm';
import { read } from './store';
import { decode, readTokens, type Tokens } from './ctc';
import { serve } from './work';

/** Omnilingual ASR (Meta): every language in one file. It is told which letters may be written (ctc.ts), or it drifts into another script in the middle of a sentence. */
let session: ort.InferenceSession | null = null, tokens: Tokens | null = null;
serve({
  async load(p, base) {
    ort.env.wasm.wasmPaths = { mjs: `${base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${base}ort/ort-wasm-simd-threaded.wasm` } as never;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency - 2)) : 1;
    tokens = readTokens(new TextDecoder().decode(await read(p, 'tokens.txt')));
    session = await ort.InferenceSession.create(new Uint8Array(await read(p, 'model.int8.onnx')), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false });
  },
  async text(audio, language) {
    let mean = 0; for (const v of audio) mean += v; mean /= audio.length;
    let power = 0; for (const v of audio) power += (v - mean) ** 2;
    const scale = 1 / Math.sqrt(power / audio.length + 1e-5), x = audio.map(v => (v - mean) * scale);
    const r = await session!.run({ x: new ort.Tensor('float32', x, [1, x.length]) }), l = r.logits, d = decode(l.data as Float32Array, l.dims[1], l.dims[2], tokens!, language);
    l.dispose?.(); return d;
  }
});
