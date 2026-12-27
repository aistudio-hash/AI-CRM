import { read } from './store';
import { serve } from './work';

/**
 * Shruti (Udgam Labs): one small file per language, each made for that language mixed with English. It runs in the Cactus engine, whose code and WebAssembly are inside the extension
 * (vendor/needle, Apache-2.0); a pack is only data. The engine finds out by itself whether a sentence is in the pack's language or in English.
 */
interface Needle { HEAPU8: Uint8Array; UTF8ToString(p: number): string; _malloc(n: number): number; _free(p: number): void; _needle_load(p: number, n: bigint): number; _needle_models(): number; _needle_last_error(): number; _needle_transcribe(pcm: number, n: number, language: number, keywords: number, words: number, out: number, size: number): number }
declare function importScripts(...urls: string[]): void;
declare const createNeedle: (o: object) => Promise<Needle>;
let M: Needle | null = null, tags: string[] = [];
const copy = (b: Uint8Array) => { const p = M!._malloc(Math.max(4, b.length)); if (!p) throw new Error('This computer has not enough free memory.'); M!.HEAPU8.set(b, p); return p; };
const wrong = () => new Error(M!.UTF8ToString(M!._needle_last_error()) || 'The speech engine reported an error.');
serve({
  async load(p, base) {
    if (typeof (self as { createNeedle?: unknown }).createNeedle === 'undefined') importScripts(`${base}needle/needle.js`);
    M = await createNeedle({ wasmBinary: await (await fetch(`${base}needle/needle.wasm`)).arrayBuffer(), print: () => undefined, printErr: () => undefined });
    const file = new Uint8Array(await read(p, p.files[0].name)), at = copy(file), r = M._needle_load(at, BigInt(file.length));
    M._free(at); // the engine keeps a copy of its own
    if (r < 0) throw wrong();
    if (!(M._needle_models() & 2)) throw new Error('This file holds no speech engine.');
    tags = [...p.languages.filter(l => l !== 'en' && l !== 'hinglish'), 'en'];
  },
  async text(audio, language) {
    // told only when a meeting is all in English: for the pack's own language and for mixed speech its own detection is as good (the publisher's figures)
    const tag = language === 'en' && tags.includes('en') ? copy(new TextEncoder().encode('en\0')) : 0, pcm = copy(new Uint8Array(audio.buffer, audio.byteOffset, audio.length * 4)), size = Math.max(1 << 16, Math.ceil(audio.length / 16_000) * 8192 + (1 << 14)), out = M!._malloc(size);
    try {
      if (M!._needle_transcribe(pcm, audio.length, tag, 0, 1, out, size) < 0) throw wrong();
      const r = JSON.parse(M!.UTF8ToString(out)) as { text?: string; words?: { probability?: number }[] }, p = (r.words ?? []).map(w => w.probability).filter((x): x is number => typeof x === 'number');
      return { text: r.text ?? '', confidence: p.length ? p.reduce((a, b) => a + b, 0) / p.length : null };
    } finally { M!._free(out); M!._free(pcm); if (tag) M!._free(tag); }
  }
});
