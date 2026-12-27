/**
 * The speech models the extension can use: Whisper (OpenAI), as converted for the browser by onnx-community on Hugging Face. They are data files, not code: the code that runs them is
 * inside the extension. Measured on made-up Hinglish of a demo (docs/MEETING_SPEECH.md): large-v3-turbo reads Hindi and Hinglish well, small does not; so small is offered for
 * English, on a computer without a usable graphics chip, and says so.
 */
export interface SpeechModel { id: string; label: string; repo: string; device: 'webgpu' | 'wasm'; dtype: Record<string, string>; /** about, in MB: shown before the download */ megabytes: number; hindi: boolean; /** trained by others for these languages only; not measured by us yet */ only?: string[] }
export const HOST = 'https://huggingface.co';
export const MODELS: SpeechModel[] = [
  { id: 'turbo-f16', label: 'Large V3 Turbo', repo: 'onnx-community/whisper-large-v3-turbo', device: 'webgpu', dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' }, megabytes: 565, hindi: true },
  { id: 'turbo', label: 'Large V3 Turbo', repo: 'onnx-community/whisper-large-v3-turbo', device: 'webgpu', dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' }, megabytes: 760, hindi: true },
  // Oriserve's Whisper for Hinglish (Apache 2.0): it writes Hindi in Roman letters
  { id: 'apex', label: 'Hinglish, large (trial)', repo: 'arunava-ctrl/Whisper-Hindi2Hinglish-Apex-ONNX', device: 'webgpu', dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' }, megabytes: 760, hindi: true, only: ['hi', 'hinglish', 'en'] },
  { id: 'swift', label: 'Hinglish, small (trial)', repo: 'vikasghodke/Whisper-Hindi2Hinglish-Swift-ONNX', device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, megabytes: 105, hindi: true, only: ['hi', 'hinglish', 'en'] },
  { id: 'small', label: 'Small', repo: 'onnx-community/whisper-small', device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, megabytes: 250, hindi: false }
];
export const model = (id: string | null | undefined) => MODELS.find(m => m.id === id) ?? null;

export interface Computer { webgpu: boolean; f16: boolean; adapter: string | null; memory: number | null; cores: number; chrome: boolean }
/** Longer than this for the engine's own test sentence: the text runs further and further behind a conversation. */
export const TOO_SLOW_MS = 5000;
/** Built-in Intel graphics up to the 11th generation. Measured on one of them (gen-9, 27 Dec 2026): the large engine took 23.1 seconds for the test sentence, the small one 4.6. */
const WEAK = /^intel gen-?(?:[1-9]|1[01])(?!\d)/i;
/** `null`: this computer is not enough for any of them. `slow`: engines that failed the test of speed here. */
export function recommend(c: Computer, slow: string[] = []): SpeechModel | null {
  if (!c.chrome) return null;
  const large = c.f16 ? 'turbo-f16' : 'turbo';
  if (c.webgpu && !WEAK.test(c.adapter ?? '') && !slow.includes(large) && (c.memory === null || c.memory >= 8)) return model(large);
  return c.cores >= 4 && (c.memory === null || c.memory >= 4) ? model('swift') : null;
}

/**
 * What Whisper is told about the language. Always told, never guessed: its own detection took Hindi with English words for something else in the tests, and then it translates.
 * Hinglish is Hindi: it writes the English words as they are.
 */
const WHISPER: Record<string, string> = { hi: 'hi', hinglish: 'hi', en: 'en', mr: 'mr', gu: 'gu', ta: 'ta', te: 'te', kn: 'kn', ml: 'ml', bn: 'bn', pa: 'pa', ur: 'ur' };
export const whisperLanguage = (code: string | null | undefined, m?: SpeechModel | null) => (m?.only ? 'hi' : WHISPER[code ?? ''] ?? 'hi');
