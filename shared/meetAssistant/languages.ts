/**
 * The language of a demo (Appointo stores a two-letter code) and the language chosen for Google Meet's free live captions. Change a line here to change what a
 * language is captioned in. `option` finds the entry in Meet's own list, which is written in the language of the person's Google account: English,
 * or the language's own name. `listed: false`: Google's list does not have it (December 2026), so the person chooses the nearest themselves.
 */
export interface CaptionLanguage { code: string; label: string; meet: string; option: RegExp; summary: 'AUTO' | 'ENGLISH' | 'HINDI' | 'HINGLISH' | 'MARATHI' | 'GUJARATI'; listed?: false }
const EN_IN = /english\s*\(india\)|^en-IN$/i;
export const CAPTION_LANGUAGES: CaptionLanguage[] = [
  { code: 'hi', label: 'Hindi', meet: 'Hindi', option: /^(?:hindi|हिन्दी|हिंदी)(?:\b|\s|\(|$)/i, summary: 'AUTO' },
  { code: 'en', label: 'English', meet: 'English (India)', option: EN_IN, summary: 'AUTO' },
  // people who mix Hindi and English: English (India) writes their words in Roman letters, which the summary engine reads too
  { code: 'hinglish', label: 'Hinglish', meet: 'English (India)', option: EN_IN, summary: 'AUTO' },
  { code: 'mr', label: 'Marathi', meet: 'Marathi (India)', option: /^(?:marathi|मराठी)/i, summary: 'AUTO' },
  { code: 'gu', label: 'Gujarati', meet: 'Gujarati (India)', option: /^(?:gujarati|ગુજરાતી)/i, summary: 'AUTO' },
  { code: 'ta', label: 'Tamil', meet: 'Tamil (India)', option: /^(?:tamil|தமிழ்)/i, summary: 'AUTO' },
  { code: 'te', label: 'Telugu', meet: 'Telugu (India)', option: /^(?:telugu|తెలుగు)/i, summary: 'AUTO' },
  { code: 'kn', label: 'Kannada', meet: 'Kannada (India)', option: /^(?:kannada|ಕನ್ನಡ)/i, summary: 'AUTO' },
  { code: 'bn', label: 'Bengali', meet: 'Bengali (Bangladesh)', option: /^(?:bengali|bangla|বাংলা)/i, summary: 'AUTO' },
  { code: 'ml', label: 'Malayalam', meet: 'Malayalam (India)', option: /^(?:malayalam|മലയാളം)/i, summary: 'AUTO' },
  { code: 'ur', label: 'Urdu', meet: 'Urdu', option: /^(?:urdu|اردو)/i, summary: 'AUTO' },
  { code: 'pa', label: 'Punjabi', meet: 'Punjabi', option: /^(?:punjabi|ਪੰਜਾਬੀ)/i, summary: 'AUTO', listed: false }
];
export const captionLanguage = (code: string | null | undefined): CaptionLanguage | null => CAPTION_LANGUAGES.find(l => l.code === (code ?? '').toLowerCase()) ?? null;
export const captionLanguageName = (code: string | null | undefined): string => captionLanguage(code)?.label ?? (code ? code.toUpperCase() : 'Not set');
