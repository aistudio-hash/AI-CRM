import { meetingLanguage, scriptOf, SCRIPT_RANGE, type Script } from '../../../shared/meetAssistant/languages';
import type { Recognised } from './work';

/** The last step of the engine for all languages: from the likelihood of every letter at every moment to a text. No data, no engine: tested on its own. */
export interface Tokens { text: string[]; allowed: Map<Script, Uint8Array> }
const BLANK = 0, SPECIAL = 4; // <s> is the pause between letters; <pad>, </s> and <unk> are never written
export function readTokens(file: string): Tokens {
  const text: string[] = [];
  for (const line of file.split('\n')) { const i = line.lastIndexOf(' '); if (i < 0) continue; text[Number(line.slice(i + 1))] = line.slice(0, i); }
  text[SPECIAL] = ' ';
  return { text, allowed: new Map() };
}
/**
 * Only the letters of the language. Measured on 27 December 2026: without this, Hindi sentences came out half in Urdu letters; with English letters allowed, Gujarati and Urdu ones ended in English
 * letters; with digits allowed, "pachvees" became "52ees", an amount nobody said. English words are therefore written as they sound, in the letters of the language.
 */
function letters(t: Tokens, script: Script): Uint8Array {
  const had = t.allowed.get(script); if (had) return had;
  const ranges = [...(script === 'LATIN' ? [[0x41, 0x5a], [0x61, 0x7a], [0x27, 0x27]] : SCRIPT_RANGE[script]), [0x200c, 0x200d], [0x964, 0x965]], ok = new Uint8Array(t.text.length);
  for (let i = 0; i < ok.length; i++) ok[i] = i === BLANK || i === SPECIAL || (i > SPECIAL && !!t.text[i] && [...t.text[i]].every(c => { const p = c.codePointAt(0)!; return ranges.some(([a, b]) => p >= a && p <= b); })) ? 1 : 0;
  t.allowed.set(script, ok); return ok;
}
export function decode(scores: Float32Array, frames: number, size: number, t: Tokens, language: string): Recognised {
  const ok = letters(t, meetingLanguage(language)?.script ?? 'DEVANAGARI');
  const out: string[] = [], free: string[] = []; let last = -1, lastFree = -1, sure = 0, n = 0;
  for (let f = 0; f < frames; f++) {
    const at = f * size; let best = -1, top = -Infinity, any = 0, anyTop = -Infinity;
    for (let i = 0; i < size; i++) { const v = scores[at + i]; if (v > anyTop) { anyTop = v; any = i; } if (ok[i] && v > top) { top = v; best = i; } }
    if (best !== last && best !== BLANK) {
      out.push(t.text[best]);
      let sum = 0; for (let i = 0; i < size; i++) sum += Math.exp(scores[at + i] - top); sure += 1 / sum; n++;
    }
    if (any !== lastFree && any > SPECIAL) free.push(t.text[any]);
    last = best; lastFree = any;
  }
  return { text: out.join('').replace(/\s+/g, ' ').trim(), confidence: n ? sure / n : null, heardScript: scriptOf(free.join('')) };
}
