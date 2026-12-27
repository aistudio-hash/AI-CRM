/**
 * The speech engines of the Meeting Assistant as data (docs/MEETING_SPEECH.md): which languages each one knows, where its files are, how they are checked and under which licence.
 * The extension has this list inside; the CRM sends the same list, so a language pack for one of the three kinds of engine can be added or corrected in the CRM without a new extension.
 * Data only: an entry names files of one fixed host and their checksums. It can never bring code, another host, or a file that does not match its checksum.
 */
export type EngineKind = 'whisper' | 'whistle' | 'ctc';
/** What we know ourselves. PUBLISHER: only the publisher's own figures; nobody at Amuwa has heard it work yet. */
export type Evidence = 'REAL_CALL' | 'TEST_VOICES' | 'PUBLISHER';
export interface PackFile { name: string; sha256: string }
export interface SpeechPack {
  id: string; kind: EngineKind; label: string; /** codes of languages.ts, best first */ languages: string[]; /** English words inside the language are written in English letters */ mixes: boolean;
  repo: string; files: PackFile[]; megabytes: number; device: 'wasm' | 'webgpu'; dtype?: Record<string, string>; evidence: Evidence; note: string; author: string; licence: string;
}
export interface PackCatalogue { version: number; packs: SpeechPack[] }

const shruti = (code: string, name: string, sha256: string): SpeechPack => ({
  id: `shruti-${code}`, kind: 'whistle', label: `Shruti ${name[0].toUpperCase()}${name.slice(1)}`, languages: [code], mixes: true, repo: `udgamlabs/shruti-${name}`, files: [{ name: `shruti-${name}.cact`, sha256 }],
  megabytes: 30, device: 'wasm', evidence: 'PUBLISHER', note: 'Made for this language mixed with English. Not tested by Amuwa yet: compare it on a test call.', author: 'Udgam Labs', licence: 'Apache-2.0'
});

export const CATALOGUE: PackCatalogue = { version: 1, packs: [
  // ---- Hindi, Hinglish and English
  { id: 'turbo-f16', kind: 'whisper', label: 'Whisper Large V3 Turbo', languages: ['hi', 'hinglish', 'en', 'mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'bn', 'ur', 'ne', 'as', 'sa', 'sd'], mixes: true, repo: 'onnx-community/whisper-large-v3-turbo', files: [], megabytes: 565, device: 'webgpu',
    dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' }, evidence: 'TEST_VOICES', note: 'Needs a strong graphics chip. Measured for Hindi and English only.', author: 'OpenAI, converted by onnx-community', licence: 'MIT' },
  { id: 'turbo', kind: 'whisper', label: 'Whisper Large V3 Turbo', languages: ['hi', 'hinglish', 'en', 'mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'bn', 'ur', 'ne', 'as', 'sa', 'sd'], mixes: true, repo: 'onnx-community/whisper-large-v3-turbo', files: [], megabytes: 760, device: 'webgpu',
    dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' }, evidence: 'TEST_VOICES', note: 'Needs a strong graphics chip. Measured for Hindi and English only.', author: 'OpenAI, converted by onnx-community', licence: 'MIT' },
  { id: 'swift', kind: 'whisper', label: 'Hinglish, small', languages: ['hinglish', 'hi', 'en'], mixes: true, repo: 'vikasghodke/Whisper-Hindi2Hinglish-Swift-ONNX', files: [], megabytes: 105, device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    evidence: 'REAL_CALL', note: 'Writes Hindi in English letters. Used in a real call on 27 December 2026.', author: 'Oriserve, converted by vikasghodke', licence: 'Apache-2.0' },
  { id: 'apex', kind: 'whisper', label: 'Hinglish, large', languages: ['hinglish', 'hi', 'en'], mixes: true, repo: 'arunava-ctrl/Whisper-Hindi2Hinglish-Apex-ONNX', files: [], megabytes: 760, device: 'webgpu', dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' },
    evidence: 'PUBLISHER', note: 'Needs a strong graphics chip. Not tested by Amuwa yet.', author: 'Oriserve, converted by arunava-ctrl', licence: 'Apache-2.0' },
  { id: 'small', kind: 'whisper', label: 'Whisper Small', languages: ['en'], mixes: false, repo: 'onnx-community/whisper-small', files: [], megabytes: 250, device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    evidence: 'TEST_VOICES', note: 'English only.', author: 'OpenAI, converted by onnx-community', licence: 'MIT' },
  { id: 'shruti-hi', kind: 'whistle', label: 'Shruti Hindi', languages: ['hi', 'hinglish', 'en'], mixes: true, repo: 'udgamlabs/Shruti', files: [{ name: 'shruti.cact', sha256: 'b189e954aaed4a9fd41acbad3ac05e486381e96325b22a4c695b9ea5153d7065' }], megabytes: 30, device: 'wasm',
    evidence: 'PUBLISHER', note: 'Hindi in Hindi letters, English words in English. Not tested by Amuwa yet.', author: 'Udgam Labs', licence: 'Apache-2.0' },
  // ---- one language each, with English
  shruti('mr', 'marathi', 'f51a92944cc25515e703518cfef5ec9c52bf0db4cf91741530ebdded1df5bb05'),
  shruti('gu', 'gujarati', '23fd52c8edb36b24383c70b82d6dd21bfa7b070ca1606b15510e75bbf3822e1f'),
  shruti('pa', 'punjabi', '30d8f09ceac37a0d009f480896e3daac123dde94d1e2e913a0983ecdcde7fa36'),
  shruti('ta', 'tamil', '8202f454350fb9ca2d2115ef5e81332c99de93b7c2f7c06fc9d2457995a4dec8'),
  shruti('te', 'telugu', '197166720f32163bc2102ebf9dc0374d51ec9928175649071da92d943cca0d9e'),
  shruti('kn', 'kannada', '492cdfdea934061edfefd14f2bd1e0255468adc8d0f0e3e9c2847cee69d5d5d8'),
  shruti('ml', 'malayalam', '5c8e3904c6fcbe984a26140835026ebb30f0df29596860ca5b9dabdc64513372'),
  shruti('bn', 'bengali', '0a423c25f534e2099b43bc4e826018978c44a9f523cea19125686883a2a7c572'),
  shruti('ur', 'urdu', 'b5aaecd79cad932f24b1ab36ba61973d010bb8b14c1e8ee45ae9ad66955b4e8a'),
  shruti('or', 'odia', 'e2818089abbd521b2224c01eec0d40e926673427d1abb0f78c27ebcfef71541d'),
  shruti('as', 'assamese', '86b41d774be36b6eadc4fb0ae906a8f444705b822f5c433e68e49ff3de56cd0e'),
  shruti('ne', 'nepali', 'af3bf553a1448a468a376e491eedfaf5f53ee16ed9c6855173baa3d6c21aa7a0'),
  shruti('sa', 'sanskrit', 'd6a0efbad1000edadad4334b1263bf860f8ef845c36ff2c81d83a9f8e8ad507c'),
  shruti('kok', 'konkani', 'c6c4de2cbc4c7e45af03cca684f4ed2c98c83ac5d68fa6044923a38b4ce902ff'),
  shruti('mai', 'maithili', '7f87b9f2ce702956ad49bcec0f1da999bf4d38b3610b3d354ee9fac93f084842'),
  shruti('doi', 'dogri', '5f0fc33adfc8bd1e2b0c973feaa34bf43b1c6f552ff2d0be300353d7339591bd'),
  shruti('brx', 'bodo', 'fc38949cb343a7f914988f920286c6ee24d8166fafaad4ee4784af638b089580'),
  shruti('mni', 'manipuri', 'e3152c6b3ff1214ec9492811e51cd6e43037efdfb3d935df6238aca897975e5d'),
  shruti('sat', 'santali', '1faad55924ed6c01c3cff970c919b8c82c3ecc3712da7a22ce51f6344a125699'),
  shruti('ks', 'kashmiri', '142cab90aba96992d3a0f5913ff72ba0e2097edb3aad613eeae247ff0cbc3504'),
  shruti('sd', 'sindhi', 'd58f4646ca8fa87d62b0cea6ae53ba7c66fda6bd04ce18e2e37479ae72a79294'),
  // ---- every language in one, larger; it writes English words in the letters of the language
  { id: 'omni', kind: 'ctc', label: 'All Indian languages', languages: ['mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'bn', 'ur', 'or', 'as', 'hi', 'hinglish', 'en', 'ne', 'sa', 'kok', 'mai', 'doi', 'brx', 'sd', 'ks'], mixes: false,
    repo: 'csukuangfj/sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-v2-int8-2026-02-05', files: [
      { name: 'tokens.txt', sha256: '7d99997ef207ff14c2cfe825f2aa037528ea250113cc3c6392bfe49326884ba6' }, { name: 'model.int8.onnx', sha256: 'e3042b2f3b3ef0af2211bf99d2b4bf94a21f5ac0e9898827e7dd6d003a860e91' }
    ], megabytes: 366, device: 'wasm', evidence: 'TEST_VOICES', note: 'One download for every language. Letters wrong with computer voices: English 5%, Malayalam 8%, Hindi 13 to 18%, Gujarati 27%, Marathi 17 to 39%, Bengali 23 to 37%, Urdu 34 to 40%. Not measured for the others.', author: 'Meta, converted by k2-fsa', licence: 'Apache-2.0' }
] };

const KINDS: EngineKind[] = ['whisper', 'whistle', 'ctc'], text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
function readPack(v: unknown): SpeechPack | null {
  const p = v as SpeechPack;
  if (!p || typeof p !== 'object' || !/^[a-z0-9-]{1,40}$/.test(p.id) || !KINDS.includes(p.kind) || !/^[\w.-]{1,96}\/[\w.-]{1,96}$/.test(p.repo) || p.repo.includes('..')) return null;
  if (!text(p.label, 60) || typeof p.note !== 'string' || p.note.length > 300 || !text(p.author, 100) || !text(p.licence, 40) || !['wasm', 'webgpu'].includes(p.device) || !['REAL_CALL', 'TEST_VOICES', 'PUBLISHER'].includes(p.evidence)) return null;
  if (!Array.isArray(p.languages) || !p.languages.length || !p.languages.every(l => /^[a-z]{2,10}$/.test(l)) || !(p.megabytes > 0 && p.megabytes <= 2000)) return null;
  // Transformers.js finds Whisper's files by itself; every other file is named and has a checksum
  if (!Array.isArray(p.files) || (p.kind !== 'whisper' && !p.files.length) || !p.files.every(f => /^[\w.-]{1,120}$/.test(f?.name) && !f.name.startsWith('.') && /^[0-9a-f]{64}$/.test(f.sha256))) return null;
  return p;
}
/** The CRM's list when it is newer than the one inside the extension; entries that this extension cannot use safely are left out. */
export function readCatalogue(raw: unknown, own = CATALOGUE): PackCatalogue {
  const c = raw as PackCatalogue | null | undefined;
  if (!c || typeof c !== 'object' || !Number.isInteger(c.version) || c.version <= own.version || !Array.isArray(c.packs)) return own;
  const packs = c.packs.slice(0, 100).map(readPack).filter((p): p is SpeechPack => !!p);
  return packs.length ? { version: c.version, packs } : own;
}

export interface Computer { webgpu: boolean; f16: boolean; adapter: string | null; memory: number | null; cores: number; chrome: boolean }
/** Longer than this for an engine's own test sentence: the text runs further and further behind a conversation. */
export const TOO_SLOW_MS = 5000;
/** Built-in Intel graphics up to the 11th generation. Measured on one of them (gen-9, 27 Dec 2026): the large engine took 23.1 seconds for the test sentence, the small one 4.6. */
const WEAK = /^intel gen-?(?:[1-9]|1[01])(?!\d)/i;
/** Can this computer run it at all? */
export const runs = (p: SpeechPack, c: Computer | null): boolean => !c || (c.chrome && (c.memory === null || c.memory >= (p.megabytes > 300 ? 8 : 4)) && (p.device === 'webgpu' ? c.webgpu && !(p.id === 'turbo-f16' && !c.f16) && !(p.id === 'turbo' && c.f16) : c.cores >= 2));

export interface RouteContext { computer: Computer | null; /** engines that failed the test of speed here */ slow?: string[]; /** what the person chose for a language */ choice?: Record<string, string> }
/**
 * The engines for a language, best first. The order rests on what is known: for Hindi, Hinglish and English the engine that has worked in a real call (the large one where the graphics chip is strong
 * enough); for the other languages the one made for that language mixed with English, then the one for all languages.
 */
export function enginesFor(language: string | null | undefined, packs: SpeechPack[], ctx: RouteContext): SpeechPack[] {
  const lang = language || 'hinglish', slow = ctx.slow ?? [], weak = WEAK.test(ctx.computer?.adapter ?? ''), north = ['hi', 'hinglish', 'en'].includes(lang);
  const score = (p: SpeechPack): number => {
    if (ctx.choice?.[lang] === p.id) return -1;
    const late = slow.includes(p.id) || (p.device === 'webgpu' && (weak || !ctx.computer)) ? 100 : 0;
    if (north) return late + ({ 'turbo-f16': 1, turbo: 1, swift: 2, 'shruti-hi': 3, omni: 5, apex: 6, small: 7 }[p.id] ?? 4);
    return late + (p.kind === 'whistle' ? 1 : p.kind === 'ctc' ? 2 : 3) + (p.languages.length > 1 ? 0.5 : 0);
  };
  return packs.filter(p => p.languages.includes(lang) && runs(p, ctx.computer)).map(p => [score(p), p] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
