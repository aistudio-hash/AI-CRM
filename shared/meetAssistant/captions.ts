/**
 * From the sentences the extension recognised to one readable transcript. (They are still called captions in the database: up to version 1.0.0 they were Google Meet's.) These rules never write,
 * correct or translate a word.
 */
const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}₹%]+/gu, '');

/** A sentence as the extension keeps and sends it. A higher version replaces an earlier one. */
export interface CaptionLine { id: string; seq: number; version: number; speaker: string | null; speakerId: string | null; self: boolean; text: string; language: string | null; startedAt: string; endedAt: string }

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
 * "Yes." said twice stays twice: only words that overlap in time are the same words. What was recognised is not changed.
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
 * The transcript as one text, which the summary engine reads. Recognised speech often has no full stop: when the same person begins a new line, the one before it is closed, or
 * the engine would read two statements as one. Only this mark is added, never a word; what was recognised stays as it was.
 */
export const transcriptText = (lines: TranscriptLine[]) => lines.map((l, i) => `${l.speaker}: ${l.text}${lines[i + 1]?.speaker === l.speaker && /[\p{L}\p{M}\p{N}]$/u.test(l.text) ? '.' : ''}`).join('\n');
