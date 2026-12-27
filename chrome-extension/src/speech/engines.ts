import type { SpeechPack } from '../../../shared/meetAssistant/packs';
import type { EngineIn, EngineOut, Recognised } from './work';

/**
 * The engines in memory, one worker each. Only what the meeting needs is loaded: at most one large engine and two small ones; the one used longest ago makes room. An engine that stops is started
 * again when it is next asked.
 */
const FILES = { whisper: ['asr.js', true], whistle: ['whistle.js', false], ctc: ['ctc.js', true] } as const, LARGE = 100, SMALL_ONES = 2, ANSWER_MS = 180_000;
export type Answer = Recognised & { ms: number };
interface Loaded { pack: SpeechPack; worker: Worker; ready: Promise<number>; used: number; busy: number; waiting: Map<number, { ok(a: Answer): void; no(e: Error): void }>; say?: (m: EngineOut) => void }

export class Engines {
  private readonly on = new Map<string, Loaded>();
  private id = 0;
  constructor(private readonly base: string) {}
  stop(id?: string): void { for (const [k, l] of this.on) if (!id || k === id) this.drop(k, l, 'The speech engine was stopped.'); }
  get busy(): boolean { return [...this.on.values()].some(l => l.busy > 0); }
  /** Loads it, or waits for the load that is under way. The answer is how long its own test took (0 when it was tested before). */
  load(pack: SpeechPack, again = true, say?: (m: EngineOut) => void): Promise<number> {
    const had = this.on.get(pack.id);
    if (had && again) { had.used = Date.now(); return had.ready; }
    if (had) this.drop(pack.id, had, 'The speech engine is tested again.');
    const [file, module] = FILES[pack.kind], worker = new Worker(`${this.base}${file}`, module ? { type: 'module' } : undefined);
    const l: Loaded = { pack, worker, ready: Promise.resolve(0), used: Date.now(), busy: 0, waiting: new Map(), say };
    l.ready = new Promise<number>((ok, no) => {
      worker.onmessage = (e: MessageEvent<EngineOut>) => {
        const m = e.data;
        if (m.type === 'READY') ok(m.testMs);
        else if (m.type === 'FAILED') { no(new Error(m.message)); this.drop(pack.id, l, m.message); }
        else if (m.type === 'TEXT') { const w = l.waiting.get(m.id); l.waiting.delete(m.id); if (m.error) w?.no(new Error(m.error)); else w?.ok({ text: m.text ?? '', confidence: m.confidence ?? null, heardScript: m.heardScript ?? null, ms: m.ms }); }
        else l.say?.(m);
      };
      worker.onerror = e => { e.preventDefault?.(); no(new Error('The speech engine stopped.')); this.drop(pack.id, l, 'The speech engine stopped.'); };
    });
    l.ready.catch(() => undefined);
    this.on.set(pack.id, l); this.makeRoom(pack);
    worker.postMessage({ type: 'LOAD', pack, base: this.base, again } satisfies EngineIn);
    return l.ready;
  }
  async text(pack: SpeechPack, audio: Float32Array, language: string): Promise<Answer> {
    await this.load(pack);
    const l = this.on.get(pack.id);
    if (!l) throw new Error('The speech engine stopped.');
    l.used = Date.now(); l.busy++;
    const id = ++this.id, copy = audio.slice();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<Answer>((ok, no) => {
        l.waiting.set(id, { ok, no });
        timer = setTimeout(() => { no(new Error('The speech engine did not answer.')); this.drop(pack.id, l, 'The speech engine did not answer.'); }, ANSWER_MS);
        l.worker.postMessage({ type: 'TEXT', id, audio: copy, language } satisfies EngineIn, [copy.buffer]);
      });
    } finally { clearTimeout(timer); l.busy--; l.used = Date.now(); }
  }
  private drop(id: string, l: Loaded, why: string): void {
    if (this.on.get(id) === l) this.on.delete(id);
    l.worker.terminate();
    for (const w of l.waiting.values()) w.no(new Error(why));
    l.waiting.clear();
  }
  private makeRoom(wanted: SpeechPack): void {
    const large = wanted.megabytes >= LARGE, same = [...this.on].filter(([k, l]) => k !== wanted.id && (l.pack.megabytes >= LARGE) === large && !l.busy).sort((a, b) => a[1].used - b[1].used);
    for (const [k, l] of same.slice(0, Math.max(0, same.length + 1 - (large ? 1 : SMALL_ONES)))) this.drop(k, l, 'The speech engine made room for another language.');
  }
}
