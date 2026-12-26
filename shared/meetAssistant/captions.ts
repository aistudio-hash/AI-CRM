/**
 * Google Meet writes a caption while the person is still speaking: the words grow, are corrected, and the beginning of a long turn is taken away. These rules
 * make one text of all that. They only choose between texts that Meet showed; they never write, correct or translate a word.
 */
const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}₹%]+/gu, '');
const same = (a: string, b: string) => norm(a) === norm(b);

/** The text after Meet changed it from `prev` to `next`; null when `next` has nothing to do with `prev` (something new was said). */
export function mergeCaption(prev: string, next: string): string | null {
  const a = tokens(prev), b = tokens(next);
  if (!b.length) return prev;
  if (!a.length) return b.join(' ');
  // where in the old text the new one begins: 0 for a text that grew or was corrected, later when its beginning was taken away
  let best = -1, score = 0;
  const need = Math.min(3, b.length, a.length);
  for (let i = 0; i < a.length; i++) {
    let first = 0;
    while (first < need && i + first < a.length && same(a[i + first], b[first])) first++;
    if (first < need && !(i === 0 && first > 0) && !(first > 0 && i + first === a.length && first >= 2)) continue;
    let hits = 0;
    for (let k = 0; k < b.length && i + k < a.length; k++) if (same(a[i + k], b[k])) hits++;
    if (hits > score || (hits === score && best < 0)) { best = i; score = hits; }
  }
  if (best >= 0) return [...a.slice(0, best), ...b].join(' ');
  // a few first words heard again as other words
  return a.length <= 5 && b.length >= a.length ? b.join(' ') : null;
}

export interface CaptionRow { /** the row on the page: the same object as long as Meet keeps the row */ row: object; speaker: string | null; speakerId?: string | null; self?: boolean; text: string }
export interface CaptionLine { id: string; seq: number; version: number; speaker: string | null; speakerId: string | null; self: boolean; text: string; language: string | null; startedAt: string; endedAt: string }
interface Track { full: string; /** words that stood there before collecting began (or went on) */ skip: number; line: CaptionLine | null; speaker: string | null }

/** Turns what the caption area shows, looked at again and again, into lines. `take` returns the lines that are new or changed. */
export class CaptionTracker {
  private rows = new Map<object, Track>();
  constructor(private seq: number, private language: string | null, private readonly newId: () => string) {}
  get nextSeq() { return this.seq; }

  /** What stands in the caption area now was said without permission, during a pause or in the language before: it is not collected (again). */
  baseline(rows: CaptionRow[]): void {
    this.rows = new Map(rows.map(r => [r.row, { full: tokens(r.text).join(' '), skip: tokens(r.text).length, line: null, speaker: r.speaker }]));
  }
  setLanguage(language: string | null, rows: CaptionRow[]): void { this.language = language; this.baseline(rows); }

  take(rows: CaptionRow[], now: Date): CaptionLine[] {
    const at = now.toISOString(), changed: CaptionLine[] = [], here = new Set(rows.map(r => r.row));
    const gone = [...this.rows].filter(([k]) => !here.has(k));
    for (const r of rows) {
      let t = this.rows.get(r.row);
      if (!t) {
        // Meet drew its caption area again: the row that vanished in the same moment, of the same speaker and with the same words, goes on here
        const old = gone.find(([, g]) => g.speaker === r.speaker && tokens(r.text).length >= 3 && mergeCaption(g.full, r.text) !== null && tokens(g.full).length >= 3);
        t = old ? old[1] : { full: '', skip: 0, line: null, speaker: r.speaker };
        if (old) { this.rows.delete(old[0]); gone.splice(gone.indexOf(old), 1); }
        this.rows.set(r.row, t);
      }
      if (t.speaker === null) t.speaker = r.speaker;
      const merged = mergeCaption(t.full, r.text);
      if (merged === null) { t.full = tokens(r.text).join(' '); t.skip = 0; t.line = null; } else if (merged === t.full && t.line) continue; else t.full = merged;
      const text = tokens(t.full).slice(t.skip).join(' ');
      if (!text || text === t.line?.text) continue;
      t.line = t.line
        ? { ...t.line, text, version: t.line.version + 1, endedAt: at, speaker: t.line.speaker ?? r.speaker }
        : { id: this.newId(), seq: this.seq++, version: 1, speaker: r.speaker, speakerId: r.speakerId ?? null, self: !!r.self, text, language: this.language, startedAt: at, endedAt: at };
      changed.push(t.line);
    }
    for (const [k] of gone) this.rows.delete(k);
    return changed;
  }
}

export interface StoredCaption { id: string; seq: number; speaker: string | null; self: boolean; text: string; language: string | null; startedAt: string; endedAt: string }
// the browser and the database write the same moment differently: never compared as text
const ms = (iso: string) => Date.parse(iso);
const SELF = /^(?:you|आप|तुम्ही|તમે|તમે\.?)$/i;
/** A name the summary engine can read before a colon. Two people never get one name. */
function labels(captions: StoredCaption[], associate: string | null): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  const usable = (s: string) => s.replace(/\(.*?\)/g, ' ').replace(/[^\p{L}\p{M}.'’ -]+/gu, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ').slice(0, 50);
  let guest = 0;
  for (const c of captions) {
    const k = keyOf(c);
    if (out.has(k)) continue;
    let l = k === SELF_KEY ? usable(associate ?? '') || 'Business Associate' : k === '' ? 'Unknown speaker' : usable(c.speaker!);
    if (k !== '' && (!l || used.has(l.toLowerCase()) || /\b(?:budget|price|cost|total|note|time|date|amount|address|number|email|phone|website|the|and|is|we|i|you)\b/i.test(l))) l = `Guest ${String.fromCharCode(65 + (guest++ % 26))}`;
    used.add(l.toLowerCase()); out.set(k, l);
  }
  return out;
}
const SELF_KEY = '\u0000self';
const keyOf = (c: StoredCaption) => (c.self || (c.speaker && SELF.test(c.speaker.trim())) ? SELF_KEY : c.speaker?.trim() ?? '');
export interface TranscriptLine { id: string; speaker: string; self: boolean; text: string; at: string; language: string | null }

/**
 * The cleaned transcript: in the order of the conversation, the person's own "You" by name, and a line that two copies of the page collected at the same time once.
 * "Yes." said twice stays twice: only words that overlap in time are the same words. The captured captions are not changed.
 */
export function cleanTranscript(captions: StoredCaption[], associateName: string | null): TranscriptLine[] {
  const sorted = [...captions].sort((x, y) => ms(x.startedAt) - ms(y.startedAt) || x.seq - y.seq), names = labels(sorted, associateName);
  const kept: StoredCaption[] = [];
  for (const c of sorted) {
    const words = tokens(c.text).map(norm).filter(Boolean).join(' ');
    if (!words) continue;
    const twin = words.split(' ').length < 3 ? -1 : kept.findIndex(k => keyOf(k) === keyOf(c) && ms(k.startedAt) <= ms(c.endedAt) && ms(c.startedAt) <= ms(k.endedAt)
      && (` ${tokens(k.text).map(norm).filter(Boolean).join(' ')} `.includes(` ${words} `) || ` ${words} `.includes(` ${tokens(k.text).map(norm).filter(Boolean).join(' ')} `)));
    if (twin >= 0) { if (c.text.length > kept[twin].text.length) kept[twin] = { ...c, startedAt: kept[twin].startedAt }; continue; }
    kept.push(c);
  }
  return kept.map(c => ({ id: c.id, speaker: names.get(keyOf(c))!, self: keyOf(c) === SELF_KEY, text: c.text.replace(/\s+/g, ' ').trim(), at: c.startedAt, language: c.language }));
}
/**
 * The transcript as one text, which the summary engine reads. Captions often have no full stop: when the same person begins a new line, the one before it is closed, or
 * the engine would read two statements as one. Only this mark is added, never a word; the captured captions stay as they were.
 */
export const transcriptText = (lines: TranscriptLine[]) => lines.map((l, i) => `${l.speaker}: ${l.text}${lines[i + 1]?.speaker === l.speaker && /[\p{L}\p{M}\p{N}]$/u.test(l.text) ? '.' : ''}`).join('\n');
