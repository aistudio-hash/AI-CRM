import { foldWord } from './script.js';

/**
 * A small phrase language for the word lists. Words are folded like the transcript, so a list needs no spelling variants of the same sound.
 *   "a b"  the words in a row        "a|b c"  either, then c        "enquir*"  begins with        "a .. b"  up to five words between
 *   "a|b_c"  a, or b c in a row (alternatives of more than one word)
 */
export interface Phrase { re: RegExp; first: string[] | null }
const one = (x: string) => (x.endsWith('*') ? `${foldWord(x.slice(0, -1))}\\S*` : foldWord(x));
const token = (t: string) => t.split('|').map(x => x.split('_').map(one).join(' ')).join('|');
export function phrase(p: string): Phrase {
  const parts = p.split(' ');
  let re = '';
  parts.forEach((t, i) => { re += t === '..' ? '(?:\\S+ ){0,5}?' : `(?:${token(t)})${i < parts.length ? ' ' : ''}`; });
  const alts = parts[0].split('|');
  return { re: new RegExp(` ${re}`), first: alts.some(a => /\*/.test(a.split('_')[0])) ? null : alts.map(a => foldWord(a.split('_')[0])) };
}
export type Phrases = Phrase[];
/** Phrases parted by commas. */
export const phrases = (list: string): Phrases => list.split(',').map(s => s.trim()).filter(Boolean).map(phrase);

/** A folded text with its words, so that most phrases are ruled out without running their expression. */
export interface Folded { text: string; words: Set<string> }
export const folded = (text: string): Folded => ({ text, words: new Set(text.trim().split(' ')) });
export function find(f: Folded, list: Phrases): RegExpExecArray | null {
  for (const p of list) {
    if (p.first && !p.first.some(w => f.words.has(w))) continue;
    const m = p.re.exec(f.text);
    if (m) return m;
  }
  return null;
}
export const has = (f: Folded, list: Phrases): boolean => find(f, list) !== null;
