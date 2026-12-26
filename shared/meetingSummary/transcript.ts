import { fold, romanise, UNSUPPORTED_SCRIPT } from './script.js';
import type { SummaryInput, Utterance } from './types.js';

/**
 * A pasted Google Meet transcript or caption text, as utterances in their order: "Name: words", a name on its own line, time stamps, WebVTT cues,
 * or bare lines. Captions that grow ("we need", "we need a website") or overlap are joined; what is said once is kept once.
 */
const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?(?:\s?[ap]m)?`;
const TIME_LINE = new RegExp(String.raw`^[\[(]?${TIME}[\])]?(?:\s*(?:-->|-|–|to)\s*[\[(]?${TIME}[\])]?.*)?$`, 'i');
const LEADING_TIME = new RegExp(String.raw`^[\[(]?${TIME}[\])]?\s*[-–]?\s*`, 'i');
const TRAILING_TIME = new RegExp(String.raw`\s*[\[(]?${TIME}[\])]?\s*$`, 'i');
const FURNITURE = /^(?:webvtt|kind:.*|language:.*|note\b.*|\d{1,5}|attendees|transcript|transcription .*|meeting (?:started|ended).*|this (?:editable )?transcript .*|people may also .*|.* - transcript|captions? .*(?:on|off)|you left the meeting.*|.* (?:has )?(?:joined|left)(?: the (?:meeting|call))?)$/i;
const NOT_A_NAME = /\b(?:budget|price|cost|total|note|time|date|amount|address|number|email|phone|website|requirement|subject|question|answer|point|example|https?|first|second|and|the|is|we|i)\b/i;
const NAME = /^[\p{L}\p{M}][\p{L}\p{M}.'’()& -]{0,58}$/u;
const nameLike = (s: string) => NAME.test(s) && s.trim().split(/\s+/).length <= 5 && !NOT_A_NAME.test(s.replace(/[(].*/, ''));

interface Line { speaker: string | null; text: string }
const KNOWN_ROLE = /^(?:you|client|customer|business associate|ba|associate|sales|salesperson|agent|host|speaker ?\d+|person ?\d+)$/i;

function readLines(transcript: string, known: string[]): Line[] {
  const raw = transcript.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/<\/?[a-z][^>]*>/gi, '').trim());
  const count = new Map<string, number>();
  const label = (l: string): [string, string] | null => {
    const m = /^([^:：]{1,60})[:：]\s*(.*)$/s.exec(l.replace(LEADING_TIME, ''));
    if (!m) return null;
    const name = m[1].replace(TRAILING_TIME, '').trim();
    return nameLike(name) ? [name, m[2]] : null;
  };
  const isKnown = (n: string) => KNOWN_ROLE.test(n) || known.some(k => sameName(k, n));
  for (const l of raw) { const n = label(l)?.[0] ?? (nameLike(l) ? l : null); if (n) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1); }
  // "Budget: 25,000" is no speaker: a name is known, stands more than once, or every line of the text has one
  const labelled = raw.filter(l => l && !TIME_LINE.test(l) && !FURNITURE.test(l));
  const allLabelled = labelled.length > 1 && labelled.every(l => label(l));
  const isSpeaker = (n: string) => isKnown(n) || allLabelled || (count.get(n.toLowerCase()) ?? 0) > 1;
  const out: Line[] = [];
  let speaker: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    if (!l || TIME_LINE.test(l) || FURNITURE.test(l)) continue;
    const m = label(l);
    if (m && isSpeaker(m[0])) { speaker = m[0]; if (m[1].trim()) out.push({ speaker, text: m[1].trim() }); continue; }
    // the caption panel's layout: the name alone, the words below
    const alone = l.replace(TRAILING_TIME, '').trim();
    if (nameLike(alone) && alone.split(/\s+/).length <= 4 && (isKnown(alone) || ((count.get(alone.toLowerCase()) ?? 0) > 1 && /^\p{Lu}/u.test(alone) && raw[i + 1])) && !/[.?!।,]$/.test(alone)) { speaker = alone; continue; }
    out.push({ speaker, text: l.replace(LEADING_TIME, '').trim() || l });
  }
  return out.filter(l => l.text);
}

const nameWords = (s: string) => fold(romanise(s.replace(/[(].*?[)]/g, ''))).trim().split(' ').filter(w => w.length > 1 && !/^(?:mr|mrs|ms|dr|shri|smt|sir|madam|ji|bhai|ben)\.?$/.test(w));
export function sameName(a: string, b: string): boolean {
  const x = nameWords(a), y = nameWords(b);
  return x.length > 0 && y.length > 0 && (x.every(w => y.includes(w)) || y.every(w => x.includes(w)));
}

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);
const key = (s: string) => fold(romanise(s)).trim();
const HAS_NUMBER = /[\d०-९૦-૯]/;
/** "we need we need a website" -> "we need a website"; numbers are never touched ("20 20"). */
export function dropRepeats(text: string): string {
  let w = wordsOf(text);
  for (let n = Math.min(8, Math.floor(w.length / 2)); n >= 1; n--) {
    for (let i = 0; i + 2 * n <= w.length;) {
      const a = w.slice(i, i + n).join(' '), b = w.slice(i + n, i + 2 * n).join(' ');
      if (key(a) && key(a) === key(b) && !(n === 1 && HAS_NUMBER.test(a)) && !(/[.?!।]$/.test(a) && n === 1)) w = [...w.slice(0, i), ...w.slice(i + n)];
      else i++;
    }
  }
  return w.join(' ');
}
/** The two captions as one when the second goes on from, repeats or corrects the end of the first; null when it is something new. */
export function joinCaptions(a: string, b: string): string | null {
  // words of a script without a Roman form here have no key; they are kept, to be reported
  if (UNSUPPORTED_SCRIPT.test(a) || UNSUPPORTED_SCRIPT.test(b)) return a === b ? a : null;
  const ka = key(a), kb = key(b);
  if (!kb) return a;
  if (ka === kb || ` ${ka} `.includes(` ${kb} `) && wordsOf(b).length >= 2) return a;
  if (kb.startsWith(`${ka} `) && wordsOf(a).length >= 2) return b;
  const x = wordsOf(a), y = wordsOf(b);
  for (let n = Math.min(x.length, y.length, 40); n >= 3; n--) if (key(x.slice(-n).join(' ')) === key(y.slice(0, n).join(' '))) return [...x, ...y.slice(n)].join(' ');
  return null;
}
function similar(a: string, b: string): boolean {
  const x = key(a).split(' '), y = key(b).split(' ');
  if (Math.min(x.length, y.length) < 5) return false;
  // two statements that differ in a number are two statements
  const numbers = (l: string[]) => l.filter(w => /\d/.test(w)).join(' ');
  if (numbers(x) !== numbers(y)) return false;
  const s = new Set(x), common = new Set(y.filter(w => s.has(w))).size;
  return common / new Set([...x, ...y]).size >= 0.85;
}

export interface ReadTranscript { utterances: Utterance[]; captions: number; duplicates: number; speakers: string[] }
const JOINED_MAX = 900;
export function readTranscript(input: SummaryInput): ReadTranscript {
  const known = [input.clientName, input.businessName, input.associateName].filter((x): x is string => !!x?.trim());
  const lines = readLines(input.transcript, known);
  const said: Line[] = [];
  let duplicates = 0;
  for (const l of lines) {
    const text = dropRepeats(l.text);
    if (text.length < l.text.length) duplicates++;
    const prev = said[said.length - 1];
    if (prev && prev.speaker === l.speaker) {
      const joined = joinCaptions(prev.text, text);
      if (joined !== null) { prev.text = joined; duplicates++; continue; }
    }
    if (said.slice(-6).some(p => p.speaker === l.speaker && (key(text) !== '' && key(p.text) === key(text) && wordsOf(text).length > 3 || similar(p.text, text)))) { duplicates++; continue; }
    // a line that breaks off in the middle of a sentence goes on in the speaker's next line
    if (prev && prev.speaker !== null && prev.speaker === l.speaker && !UNSUPPORTED_SCRIPT.test(prev.text + text) && !/[.?!।]$/.test(prev.text) && prev.text.length < JOINED_MAX) { prev.text += ` ${text}`; continue; }
    said.push({ speaker: l.speaker, text });
  }
  const speakers = [...new Set(said.map(s => s.speaker).filter((s): s is string => !!s))];
  return { utterances: withRoles(said, speakers, input), captions: lines.length, duplicates, speakers };
}

const ASSOCIATE_LABEL = /^(?:you|business associate|ba|associate|sales|salesperson|agent|host)$/i, CLIENT_LABEL = /^(?:client|customer|klaint|klayant|kastamar|grahak|vyapari|vepari|buyer|prospect)$/i;
const ASSOCIATE_WORDS = /\b(?:we (?:provide|offer|are from)|our (?:company|service|services|product|plan|plans|package|packages|system|team will)|amuwa|i will (?:share|send|explain)|let me explain|aap(?:ka|ki|ke) (?:business|budget)|your (?:budget|business|requirement|requirements)|hamar[ie] (?:company|service|taraf)|aamchi (?:company|service))\b/g;
const CLIENT_WORDS = /\b(?:my (?:shop|business|budget|store|customers)|our (?:shop|customers|budget|staff|store|clinic|restaurant)|we (?:need|want|are looking|have a (?:shop|store))|i (?:need|want)|mujhe|hamein|humein|hume|mera|meri|hamari dukaan|amhala|mala|mane|amne|amare|expensive|mehenga|how much|kitna|kiti|ketla)\b/g;
/** Who is the client and who the Business Associate: by the names given, by the labels, and only then by how each of them speaks. */
function withRoles(said: Line[], speakers: string[], input: SummaryInput): Utterance[] {
  const role = new Map<string, Utterance['role']>();
  for (const s of speakers) {
    if (ASSOCIATE_LABEL.test(s) || ASSOCIATE_LABEL.test(romanise(s).trim()) || (input.associateName && sameName(s, input.associateName))) role.set(s, 'ASSOCIATE');
    else if (CLIENT_LABEL.test(s) || CLIENT_LABEL.test(romanise(s).trim()) || [input.clientName, input.businessName].some(n => n && sameName(s, n))) role.set(s, 'CLIENT');
  }
  // the extension's name for words Google Meet gave no speaker for: nobody's role
  const open = speakers.filter(s => !role.has(s) && !/^unknown speaker$/i.test(s));
  if (open.length && !(open.length > 1 && role.size)) {
    const score = (s: string) => {
      const t = romanise(said.filter(x => x.speaker === s).map(x => x.text).join(' '));
      return (t.match(ASSOCIATE_WORDS)?.length ?? 0) - (t.match(CLIENT_WORDS)?.length ?? 0);
    };
    if (speakers.length === 2 && open.length === 1) role.set(open[0], [...role.values()][0] === 'CLIENT' ? 'ASSOCIATE' : 'CLIENT');
    else if (speakers.length === 2) {
      const [a, b] = speakers, d = score(a) - score(b);
      if (d !== 0) { role.set(d > 0 ? a : b, 'ASSOCIATE'); role.set(d > 0 ? b : a, 'CLIENT'); }
    }
  } else if (open.length && [...role.values()].includes('ASSOCIATE')) for (const s of open) role.set(s, 'CLIENT'); // several people on the client's side
  return said.map(x => ({ speaker: x.speaker, role: (x.speaker && role.get(x.speaker)) || 'UNKNOWN', text: x.text }));
}
