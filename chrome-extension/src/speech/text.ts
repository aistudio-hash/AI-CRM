/** What the recogniser wrote, before it is believed. A line is dropped or kept whole; a word, a price or a number is never changed here. */
const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}₹%]+/gu, '');
/** Whisper learned from subtitles: over noise it writes their last lines. Only when it is all there is. */
const SUBTITLES = /^(?:(?:thank you|thanks)(?: so much| very much)? for watching.*|(?:please )?(?:like,? )?(?:share,? )?(?:and )?subscribe.*|subtitles? by.*|amara\.org.*|(?:please )?see you in the next video.*|\[.*\]|\(.*\)|♪.*|सब्सक्राइब.*|.*(?:वीडियो देखने के लिए|देखने के लिए) धन्यवाद.*)$/iu;

export function believable(text: string, speechMs: number): string | null {
  const t = text.replace(/<\|[^|]*\|>/g, ' ').replace(/\s+/g, ' ').trim(), w = tokens(t).map(norm).filter(Boolean);
  if (!w.length || t.includes('\uFFFD') || SUBTITLES.test(t)) return null;
  // nobody says more than about seven words a second
  if (w.length > 4 && w.length / (speechMs / 1000) > 8) return null;
  // the same few words over and over: the recogniser is caught in a loop
  for (let n = 1; n <= 4; n++) for (let i = 0; i + n * 5 <= w.length; i++) { const part = w.slice(i, i + n).join(' '); let k = 1; while (w.slice(i + k * n, i + (k + 1) * n).join(' ') === part) k++; if (k >= 5) return null; }
  return t;
}
/** The next piece begins with the last words of a piece that was cut: they are written once. */
export function withoutOverlap(previous: string, text: string): string {
  const a = tokens(previous), b = tokens(text);
  for (let n = Math.min(6, a.length, b.length); n >= 1; n--) for (const drop of [0, 1]) {
    // the word at the cut may have been heard halfway
    const end = a.length - drop;
    if (end >= n && (n > 1 || norm(b[0]).length > 3) && a.slice(end - n, end).every((x, i) => norm(x) === norm(b[i]))) return b.slice(n).join(' ');
  }
  return text;
}
export interface Heard { self: boolean; text: string; startedAt: number; endedAt: number }
/** The client's voice from the loudspeaker, heard again by the microphone. */
export function isEcho(mine: Heard, theirs: Heard[]): boolean {
  const m = tokens(mine.text).map(norm).filter(Boolean);
  if (m.length < 3) return theirs.some(t => m.length > 0 && t.startedAt <= mine.endedAt && mine.startedAt <= t.endedAt + 400 && tokens(t.text).map(norm).join(' ') === m.join(' '));
  return theirs.some(t => {
    if (t.startedAt > mine.endedAt + 500 || mine.startedAt > t.endedAt + 1500) return false;
    const s = new Set(tokens(t.text).map(norm)); return m.filter(x => s.has(x)).length / m.length >= 0.7;
  });
}
