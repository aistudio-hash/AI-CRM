import { languageLabel } from '../../meetAssistant/languages.js';
import { as } from './as.js';
import { bn } from './bn.js';
import { kn } from './kn.js';
import { ml } from './ml.js';
import { or } from './or.js';
import { pa } from './pa.js';
import { ta } from './ta.js';
import { te } from './te.js';
import { ur } from './ur.js';
import { Dictionary } from './words.js';

/** The languages read through a dictionary. Hindi, Hinglish, Marathi, Gujarati and English have word lists of their own in the rules (lexicon.ts). A new language: one file, and its name here. */
const LANGUAGES = [pa, bn, as, or, ta, te, kn, ml, ur];
export const DICTIONARY = new Dictionary(LANGUAGES);
/** Can a transcript in this language be summarised? */
export const summarises = (code: string): boolean => ['hi', 'hinglish', 'en', 'mr', 'gu'].includes(code) || DICTIONARY.codes.includes(code);
export const OF_ASSAMESE = /[\u09F0\u09F1]/;
/** The name of the language a text is written in; Bengali and Assamese share their letters and are told apart by the two that only Assamese has, in the text or, `assamese`, elsewhere in the meeting. */
export function dictionaryLanguage(text: string, assamese = OF_ASSAMESE.test(text)): string | null {
  const n = LANGUAGES.map(l => [l, (text.match(LETTERS[l.script]!) ?? []).length] as const).sort((a, b) => b[1] - a[1])[0];
  return !n[1] ? null : languageLabel(n[0].script === 'BENGALI' ? (assamese ? 'as' : 'bn') : n[0].code);
}
const LETTERS: Partial<Record<string, RegExp>> = { GURMUKHI: /[\u0A00-\u0A7F]/g, BENGALI: /[\u0980-\u09FF]/g, ODIA: /[\u0B00-\u0B7F]/g, TAMIL: /[\u0B80-\u0BFF]/g, TELUGU: /[\u0C00-\u0C7F]/g, KANNADA: /[\u0C80-\u0CFF]/g, MALAYALAM: /[\u0D00-\u0D7F]/g, ARABIC: /[\u0600-\u06FF]/g };
