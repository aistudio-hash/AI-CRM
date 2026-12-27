/** Languages offered for clients and staff (ISO 639-1). More can be added here; the database accepts any two-letter code. */
export const LANGUAGES: [string, string][] = [
  ['en', 'English'], ['hi', 'Hindi'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'],
  ['bn', 'Bengali'], ['pa', 'Punjabi'], ['ur', 'Urdu'], ['or', 'Odia'], ['as', 'Assamese'], ['ar', 'Arabic'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
  ['pt', 'Portuguese'], ['ru', 'Russian'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['id', 'Indonesian'], ['ms', 'Malay'], ['sw', 'Swahili'], ['tr', 'Turkish']
];
export const languageName = (code: string | null | undefined) => LANGUAGES.find(([c]) => c === code)?.[1] ?? (code ? code.toUpperCase() : '-');

/** Every IANA time zone the browser knows (falls back to a short list). */
export function timeZones(): string[] {
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
    if (all && all.length) return all.includes('Asia/Kolkata') ? all : ['Asia/Kolkata', ...all];
  } catch { /* older browser */ }
  return ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'Africa/Nairobi'];
}

/** A first guess of the client's time zone from the phone number's country code (editable; countries with several zones are asked). */
const BY_CODE: [string, string][] = [
  ['+971', 'Asia/Dubai'], ['+966', 'Asia/Riyadh'], ['+974', 'Asia/Qatar'], ['+965', 'Asia/Kuwait'], ['+968', 'Asia/Muscat'], ['+973', 'Asia/Bahrain'],
  ['+977', 'Asia/Kathmandu'], ['+880', 'Asia/Dhaka'], ['+94', 'Asia/Colombo'], ['+92', 'Asia/Karachi'], ['+65', 'Asia/Singapore'], ['+60', 'Asia/Kuala_Lumpur'],
  ['+44', 'Europe/London'], ['+49', 'Europe/Berlin'], ['+33', 'Europe/Paris'], ['+254', 'Africa/Nairobi'], ['+27', 'Africa/Johannesburg'], ['+234', 'Africa/Lagos'],
  ['+91', 'Asia/Kolkata']
];
export function guessTimeZone(phone: string | null | undefined): string | null {
  const p = (phone || '').replace(/[\s()-]/g, '');
  if (!p.startsWith('+')) return p ? 'Asia/Kolkata' : null;
  return BY_CODE.find(([c]) => p.startsWith(c))?.[1] ?? null; // +1, +61, +7 ...: several zones, the telecaller asks
}
