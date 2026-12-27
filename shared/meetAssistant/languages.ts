/**
 * The languages of a demo. Appointo stores a two-letter code; "hinglish" is chosen in the extension. Which engine recognises a language stands in packs.ts, and what the CRM can summarise in
 * shared/meetingSummary/languages. `script`: the letters the language is written in, for engines that must be told.
 */
export type Script = 'LATIN' | 'DEVANAGARI' | 'GUJARATI' | 'GURMUKHI' | 'BENGALI' | 'ODIA' | 'TAMIL' | 'TELUGU' | 'KANNADA' | 'MALAYALAM' | 'ARABIC' | 'MEETEI' | 'OL_CHIKI';
export interface MeetingLanguage { code: string; label: string; script: Script; /** on the short list; the others stand under "More languages" */ main: boolean }
const L = (code: string, label: string, script: Script, main = true): MeetingLanguage => ({ code, label, script, main });
export const MEETING_LANGUAGES: MeetingLanguage[] = [
  L('hinglish', 'Hinglish', 'DEVANAGARI'), L('hi', 'Hindi', 'DEVANAGARI'), L('en', 'English', 'LATIN'), L('mr', 'Marathi', 'DEVANAGARI'), L('gu', 'Gujarati', 'GUJARATI'), L('pa', 'Punjabi', 'GURMUKHI'),
  L('te', 'Telugu', 'TELUGU'), L('ta', 'Tamil', 'TAMIL'), L('kn', 'Kannada', 'KANNADA'), L('ml', 'Malayalam', 'MALAYALAM'), L('bn', 'Bengali', 'BENGALI'), L('ur', 'Urdu', 'ARABIC'), L('or', 'Odia', 'ODIA'), L('as', 'Assamese', 'BENGALI'),
  L('ne', 'Nepali', 'DEVANAGARI', false), L('sa', 'Sanskrit', 'DEVANAGARI', false), L('kok', 'Konkani', 'DEVANAGARI', false), L('mai', 'Maithili', 'DEVANAGARI', false), L('doi', 'Dogri', 'DEVANAGARI', false), L('brx', 'Bodo', 'DEVANAGARI', false),
  L('mni', 'Manipuri', 'MEETEI', false), L('sat', 'Santali', 'OL_CHIKI', false), L('ks', 'Kashmiri', 'ARABIC', false), L('sd', 'Sindhi', 'DEVANAGARI', false)
];
export const meetingLanguage = (code: string | null | undefined): MeetingLanguage | null => MEETING_LANGUAGES.find(l => l.code === (code ?? '').toLowerCase()) ?? null;
export const languageLabel = (code: string | null | undefined): string => meetingLanguage(code)?.label ?? (code ? code.toUpperCase() : 'Not set');

export const SCRIPT_RANGE: Record<Script, [number, number][]> = {
  LATIN: [[0x20, 0x7e]], DEVANAGARI: [[0x900, 0x97f]], GUJARATI: [[0xa80, 0xaff]], GURMUKHI: [[0xa00, 0xa7f]], BENGALI: [[0x980, 0x9ff]], ODIA: [[0xb00, 0xb7f]], TAMIL: [[0xb80, 0xbff]], TELUGU: [[0xc00, 0xc7f]],
  KANNADA: [[0xc80, 0xcff]], MALAYALAM: [[0xd00, 0xd7f]], ARABIC: [[0x600, 0x6ff], [0x750, 0x77f]], MEETEI: [[0xabc0, 0xabff], [0xaae0, 0xaaff]], OL_CHIKI: [[0x1c50, 0x1c7f]]
};
/** The script most letters of a text are written in; null when there are too few to say. */
export function scriptOf(text: string, least = 6): Script | null {
  const n = new Map<Script, number>();
  for (const c of text) { const p = c.codePointAt(0)!; if (p < 0x7f && !/[a-z]/i.test(c)) continue; for (const [s, r] of Object.entries(SCRIPT_RANGE) as [Script, [number, number][]][]) if (r.some(([a, b]) => p >= a && p <= b)) n.set(s, (n.get(s) ?? 0) + 1); }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= least ? best[0] : null;
}
