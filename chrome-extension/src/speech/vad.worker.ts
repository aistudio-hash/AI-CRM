import * as ort from 'onnxruntime-web/wasm';
import { FRAME, RATE, Segmenter } from './segmenter';

/** The speech detector (Silero VAD, MIT), for both channels. It gets every 32 ms of sound and gives back pieces of speech. */
type In = { type: 'INIT'; base: string } | { type: 'FRAME'; channel: 'mic' | 'tab'; audio: Float32Array; at: number } | { type: 'FLUSH'; channel: 'mic' | 'tab'; at: number; keep: boolean; id?: number };
const CONTEXT = 64;
let session: ort.InferenceSession;
const make = () => ({ seg: new Segmenter(), state: new Float32Array(2 * 128), context: new Float32Array(CONTEXT) });
const channels = { mic: make(), tab: make() };
let chain: Promise<void> = Promise.resolve();
const out = (m: object, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
self.onmessage = (e: MessageEvent<In>) => { const m = e.data; chain = chain.then(() => handle(m)).catch(err => out({ type: 'ERROR', message: String((err as Error)?.message ?? err) })); };
async function handle(m: In): Promise<void> {
  if (m.type === 'INIT') {
    ort.env.wasm.wasmPaths = { mjs: `${m.base}ort/ort-wasm-simd-threaded.mjs`, wasm: `${m.base}ort/ort-wasm-simd-threaded.wasm` }; ort.env.wasm.numThreads = 1;
    session = await ort.InferenceSession.create(`${m.base}assets/silero_vad.onnx`, { executionProviders: ['wasm'] });
    return out({ type: 'READY' });
  }
  const c = channels[m.channel];
  if (m.type === 'FLUSH') {
    const p = m.keep ? c.seg.flush(m.at) : (c.seg.clear(), null);
    Object.assign(c, make());
    if (p) out({ type: 'PIECE', channel: m.channel, piece: p }, [p.audio.buffer]);
    if (m.id !== undefined) out({ type: 'FLUSHED', id: m.id });
    return;
  }
  const x = new Float32Array(CONTEXT + FRAME); x.set(c.context); x.set(m.audio, CONTEXT); c.context = m.audio.slice(-CONTEXT);
  const r = await session.run({ input: new ort.Tensor('float32', x, [1, x.length]), state: new ort.Tensor('float32', c.state, [2, 1, 128]), sr: new ort.Tensor('int64', BigInt64Array.of(BigInt(RATE)), []) });
  const [p, state] = [r.output ?? r[session.outputNames[0]], r.stateN ?? r[session.outputNames[1]]];
  c.state = state.data as Float32Array<ArrayBuffer>;
  const probability = Number(p.data[0]), piece = c.seg.push(m.audio, probability, m.at);
  if (probability >= 0.5) out({ type: 'SPEECH', channel: m.channel });
  if (piece) out({ type: 'PIECE', channel: m.channel, piece }, [piece.audio.buffer]);
}
