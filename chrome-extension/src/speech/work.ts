import type { SpeechPack } from '../../../shared/meetAssistant/packs';

/** What the engine page and an engine's worker say to each other. The same for all three kinds of engine. */
export type EngineIn = { type: 'LOAD'; pack: SpeechPack; base: string; /** false: the first time, with its own test */ again: boolean } | { type: 'TEXT'; id: number; audio: Float32Array; language: string };
export interface Recognised { text: string; /** 0 to 1 where the engine gives one; only good for comparing two answers of the same kind of engine */ confidence: number | null; /** the letters it would have written without being told the language */ heardScript?: string | null }
export type EngineOut = { type: 'PROGRESS'; loaded: number; total: number } | { type: 'PREPARING' } | { type: 'READY'; testMs: number } | { type: 'FAILED'; message: string } | ({ type: 'TEXT'; id: number; ms: number; error?: string } & Partial<Recognised>);

/** The files are whole and this computer calculates correctly only if a known sentence comes out right: "The price is twenty five thousand rupees." */
export const KNOWN = /25|twenty|thousand|pach|price|prais|rup/i;
export const known = async (base: string): Promise<Float32Array> => Float32Array.from(new Int16Array(await (await fetch(`${base}assets/check.pcm`)).arrayBuffer()), v => v / 32768);

/** The common part of the workers: one thing after the other, a load with the engine's own test, and never an answer left out. */
export function serve(engine: { load(pack: SpeechPack, base: string, again: boolean): Promise<void>; text(audio: Float32Array, language: string): Promise<Recognised>; testLanguage?(pack: SpeechPack): string }): void {
  const out = (m: EngineOut) => (self as unknown as Worker).postMessage(m), why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300);
  let chain = Promise.resolve(), ready = false;
  const handle = async (m: EngineIn) => {
    if (m.type === 'LOAD') {
      try {
        await engine.load(m.pack, m.base, m.again); out({ type: 'PREPARING' });
        const sound = await known(m.base), lang = engine.testLanguage?.(m.pack) ?? 'en';
        await engine.text(sound, lang); ready = true; // the first run also prepares the engine
        if (m.again) return out({ type: 'READY', testMs: 0 });
        const t = performance.now(), heard = await engine.text(sound, lang), took = performance.now() - t;
        if (!KNOWN.test(heard.text)) { ready = false; throw new Error('This engine did not pass its own test on this computer.'); }
        out({ type: 'READY', testMs: Math.round(took) });
      } catch (e) { ready = false; out({ type: 'FAILED', message: why(e) }); }
      return;
    }
    const t = performance.now(), ms = () => Math.round(performance.now() - t);
    try { if (!ready) throw new Error('The speech engine is not ready.'); const r = await engine.text(m.audio, m.language); out({ type: 'TEXT', id: m.id, ms: ms(), ...r }); } catch (e) { out({ type: 'TEXT', id: m.id, error: why(e), ms: ms() }); }
  };
  self.onmessage = (e: MessageEvent<EngineIn>) => { const m = e.data; chain = chain.then(() => handle(m)); };
}
