import { SCRIPT_RANGE, type Script } from '../../meetAssistant/languages.js';

/**
 * How the summary engine reads a language it has no rules of its own for: its words are first replaced by the words the rules know ("வேண்டும்" by "chahiye"), then the same rules work for all.
 * A language is one file beside this one: numbers, and lines "known words = the same in the language". What stands in no line stays an unknown word: it proves nothing and is never guessed.
 *
 *   A line may hold phrases of several words, the longest one wins; "word*" is the beginning of a word (for endings). To teach the engine a word, add it there and a sentence to
 *   supabase/tests/meeting_summary_languages.test.ts.
 */
export interface LanguageWords {
  code: string; script: Script;
  /** value = words; also 1.5 and 2.5, and whole forms such as 25000 = இருபத்தைந்தாயிரம் */ numbers: string;
  /** 100, 1000, 1 lakh, 1 crore */ times: Record<100 | 1000 | 100000 | 10000000, string>;
  words: string;
}
/** Spelling habits of the scripts folded away, on both sides: dots below, joiners, and the Arabic letters that look alike. */
export const plain = (w: string) => w.normalize('NFD').replace(/[\u09BC\u0A3C\u0B3C\u200C\u200D\u064B-\u0652\u0670\u0A70\u0A71]/g, m => (m === '\u0A70' ? '\u0A02' : '')).normalize('NFC').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[هة]/g, 'ہ').replace(/ۓ/g, 'ے');
/** 1 to 99 in order, separated by spaces, "a/b" for two spellings: the languages of the north have a word of its own for each. */
export const toNinetyNine = (list: string) => list.trim().split(/\s+/).map((w, i) => `${i + 1}=${w.replace(/\//g, ',')}`).join('\n');
/**
 * The southern languages build "twenty five" and "twenty five thousand" into one word, and the vowel the second part begins with melts into the first (இருபத்து + ஐந்து = இருபத்தைந்து).
 * `tens`: 20 to 90 without their ending; `units`: value = word; `links`: how a part that begins with a consonant is joined; `glide`: joined before a vowel instead of melting.
 */
export function joined(tens: string, units: string, links: string[], glide = ''): string {
  const out: string[] = [], VOWELS = 'அஆஇஈஉஊஎஏஐஒஓஔ|அாிீுூெேைொோௌ;അആഇഈഉഊഎഏഐഒഓഔ|അാിീുൂെേൈൊോൌ;ಅಆಇಈಉಊಎಏಐಒಓಔ|ಅಾಿೀುೂೆೇೈೊೋೌ'.split(';').map(x => x.split('|'));
  tens.trim().split(/\s+/).forEach((all, i) => {
    for (const ten of all.split('/')) for (const line of units.trim().split('\n')) {
      const [v, words] = line.split('='), n = Number(v) >= 1000 ? (i + 2) * 10000 + Number(v) : (i + 2) * 10 + Number(v);
      for (const w of words.split(',')) {
        const set = VOWELS.find(([full]) => full.includes(w[0]));
        const forms = links.map(l => `${ten}${l}${w}`).concat(links.map(l => `${ten}${l} ${w}`));
        if (set) { const sign = [...set[1]][[...set[0]].indexOf(w[0])]; forms.push(`${ten}${sign === set[1][0] ? '' : sign}${w.slice(1)}`); if (glide) forms.push(`${ten}${links[0]}${glide}${sign === set[1][0] ? '' : sign}${w.slice(1)}`); }
        out.push(`${n}=${forms.join(',')}`);
      }
    }
  });
  return out.join('\n');
}
/**
 * A speech engine writes a long word with one letter wrong more often than right. The names of things below are therefore also known when nearly right, and the reader is told what was read as what.
 * Never a number, a "not", or what somebody will do: there one letter makes another meaning.
 */
const NEAR = new Set(['whatsapp', 'automation', 'quotation', 'enquiries', 'enquiry', 'website', 'business', 'budget', 'digital marketing', 'calling', 'grahak', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
export type Heard = (from: string, to: string) => void;
/** How many letters differ, up to `max`. */
export function apart(a: string, b: string, max: number): number {
  const x = [...a], y = [...b]; if (Math.abs(x.length - y.length) > max) return max + 1;
  let d = y.map((_, i) => i + 1); d.unshift(0);
  for (let i = 1; i <= x.length; i++) { const p = d; d = [i]; for (let j = 1; j <= y.length; j++) d[j] = Math.min(p[j] + 1, d[j - 1] + 1, p[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)); if (Math.min(...d) > max) return max + 1; }
  return d[y.length];
}
/** The one name of `list` that is nearly this word; null when none is, or two that mean different things. */
export function nearly(word: string, list: Iterable<readonly [string, string]>): string | null {
  const n = [...word].length, max = n >= 9 ? 2 : n >= 6 ? 1 : 0; let best: string | null = null, at = max + 1;
  if (max) for (const [k, to] of list) { if ([...k].length < 6) continue; const d = apart(word, k, max); if (d < at) { at = d; best = to; } else if (d === at && best !== to) best = null; }
  return at <= max ? best : null;
}
type Entry = { kind: 'word'; text: string } | { kind: 'number'; value: number } | { kind: 'times'; value: number };
interface Table { near: [string, string][]; exact: Map<string, Entry>; begins: [string, Entry][]; longest: number }

/** An unknown word keeps its identity (repetitions are found by comparing words), in letters only: a digit would be read as an amount. */
const unknown = (w: string) => `xx${[...plain(w)].map(c => [...c.codePointAt(0)!.toString(16)].map(d => 'bdgklmnprtfjwuoi'[parseInt(d, 16)]).join('a')).join('a')}`;
export const isUnknown = (folded: string | undefined) => !!folded && /^x+[a-z]*a/.test(folded);
const SMALL = ['zero', 'ek', 'two', 'teen', 'chaar', 'paanch', 'chhah', 'saat', 'aath', 'nau', 'das'];
function build(all: LanguageWords[]): Table {
  const t: Table = { near: [], exact: new Map(), begins: [], longest: 1 };
  const add = (native: string, e: Entry) => {
    const k = plain(native.trim()); if (!k) return;
    if (k.endsWith('*')) t.begins.push([k.slice(0, -1), e]); else if (!t.exact.has(k)) { t.exact.set(k, e); if (e.kind === 'word' && NEAR.has(e.text)) t.near.push([k, e.text]); }
    t.longest = Math.max(t.longest, k.split(' ').length);
  };
  const lines = (s: string) => s.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).split(',')] as const; });
  for (const l of all) {
    for (const [v, words] of lines(l.numbers)) for (const w of words) add(w, { kind: 'number', value: Number(v) });
    for (const [v, words] of Object.entries(l.times)) for (const w of words.split(',')) add(w, { kind: 'times', value: Number(v) });
    for (const [known, words] of lines(l.words)) for (const w of words) add(w, { kind: 'word', text: known });
  }
  t.begins.sort((a, b) => b[0].length - a[0].length);
  return t;
}
export class Dictionary {
  private readonly tables = new Map<Script, Table>();
  /** Assamese and Bengali share their letters but not every word ("তিনি" is three in one and he in the other): the numbers of Assamese are read only where a letter of its own shows it. */
  private readonly assamese: Table | null;
  private readonly pattern: RegExp;
  readonly codes: string[];
  constructor(languages: LanguageWords[]) {
    this.codes = languages.map(l => l.code);
    const scripts = [...new Set(languages.map(l => l.script))];
    for (const s of scripts) this.tables.set(s, build(languages.filter(l => l.script === s).map(l => (l.code === 'as' ? { ...l, numbers: '', times: { 100: '', 1000: '', 100000: '', 10000000: '' } } : l))));
    const as = languages.find(l => l.code === 'as'); this.assamese = as ? build([as, ...languages.filter(l => l.code === 'bn')]) : null;
    const cls = scripts.flatMap(s => SCRIPT_RANGE[s]).map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join('');
    // runs of the language's words with the spaces between them; its digits and full stops are not words
    this.pattern = new RegExp(`[${cls}\\u200c\\u200d]+(?:[ \\u00a0]+[${cls}\\u200c\\u200d]+)*`, 'gu');
  }
  private scriptOf(w: string): Script | null { const p = w.codePointAt(0)!; for (const s of this.tables.keys()) if (SCRIPT_RANGE[s].some(([a, b]) => p >= a && p <= b)) return s; return null; }
  has(text: string): boolean { this.pattern.lastIndex = 0; return this.pattern.test(text); }
  /** The text with every word of these languages replaced by what the rules know; an unknown word becomes "xx…", which no rule matches. */
  read(text: string, heard?: Heard): string { return text.replace(/[۔؟،]/g, m => (m === '؟' ? '?' : m === '،' ? ',' : '.')).replace(/[٠-٩۰-۹\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g, d => digit(d)).replace(this.pattern, run => ` ${this.run(run, heard)} `).replace(/ {2,}/g, ' ').replace(/ ([.,?!])/g, '$1').trim(); }
  private run(run: string, heard?: Heard): string {
    const words = run.split(/[ \u00a0]+/).filter(Boolean), out: string[] = [], own = /[\u09F0\u09F1]/.test(run);
    let numbers: Entry[] = [];
    const flush = () => { if (numbers.length) out.push(compose(numbers)); numbers = []; };
    for (let i = 0; i < words.length;) {
      const script = this.scriptOf(words[i]), t = script === 'BENGALI' && own ? this.assamese : this.tables.get(script ?? 'LATIN');
      let hit: Entry | undefined, n = 1;
      if (t) for (n = Math.min(t.longest, words.length - i); n >= 1; n--) {
        const k = plain(words.slice(i, i + n).join(' '));
        hit = t.exact.get(k) ?? t.begins.find(([b]) => k.startsWith(b) && b.split(' ').length === n)?.[1];
        if (hit) break;
      }
      if (!hit && t) { const near = nearly(plain(words[i]), t.near); if (near) { hit = { kind: 'word', text: near }; n = 1; heard?.(words[i], near); } }
      if (hit && hit.kind !== 'word') numbers.push(hit);
      else { flush(); out.push(hit ? (hit as { text: string }).text : unknown(words[i])); }
      i += Math.max(1, hit ? n : 1);
    }
    flush();
    return out.join(' ');
  }
}
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66];
const digit = (d: string) => { const p = d.codePointAt(0)!; return String(p - ZEROS.find(z => p >= z && p <= z + 9)!); };
/** "one lakh twenty five thousand" as 125000. Numbers that do not fit together stay apart: nothing is added up that was not one number. */
function compose(list: Entry[]): string {
  const out: string[] = []; let total = 0, now: number | null = null, many = false;
  const end = () => { if (now === null && !total) return; const v = total + (now ?? 0); out.push(!many && Number.isInteger(v) && v <= 10 ? SMALL[v] : String(Math.round(v * 100) / 100)); total = 0; now = null; many = false; };
  for (const e of list) {
    if (e.kind === 'times') {
      // a thousand without its number: the number was not understood, so it is not taken for one thousand
      if (now === null && !total) { out.push({ 100: 'sau', 1000: 'hazaar', 100000: 'lakh', 10000000: 'crore' }[e.value]!); continue; }
      if (e.value === 100) { now = (now ?? 1) * 100; many = true; } else { if (total && total % 1e5 !== 0) end(); total += (now ?? 1) * e.value; now = null; many = true; }
    } else {
      const v = (e as { value: number }).value;
      if (now === null) { if (total && v >= total) end(); now = v; }
      else if ((now >= 100 && now % 100 === 0 && v < 100) || (now >= 1000 && now % 1000 === 0 && v < 1000) || (now >= 20 && now % 10 === 0 && now < 100 && v < 10)) { now += v; many = true; }
      else { end(); now = v; }
    }
  }
  end();
  return out.join(' ');
}
