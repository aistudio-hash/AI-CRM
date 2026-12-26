/**
 * Cuts one channel of sound into pieces of speech, by a speech detector's answer for each 32 ms. Only these pieces reach the recogniser: given silence, Whisper writes words that nobody
 * said. Nothing is kept but the piece being spoken and a third of a second before it.
 */
export const RATE = 16_000, FRAME = 512;
const ms = (n: number) => Math.round((n / 1000) * RATE / FRAME);
const START = 0.5, STOP = 0.35, BEFORE = ms(320), QUIET = ms(800), SHORT_QUIET = ms(300), MIN_SPEECH = ms(250), LONG = ms(12_000), MAX = ms(16_000), OVERLAP = ms(800);
export interface Piece { audio: Float32Array; startedAt: number; endedAt: number; speechMs: number; /** it was cut while the person was speaking: the next one begins with the same words */ cut: boolean }

export class Segmenter {
  private before: Float32Array[] = [];
  private frames: Float32Array[] = [];
  private speech = 0;
  private quiet = 0;
  private from = 0;
  private talking = false;
  /** `at`: when the last sample of the frame was heard. */
  push(frame: Float32Array, probability: number, at: number): Piece | null {
    const frameMs = (FRAME / RATE) * 1000;
    if (!this.talking) {
      this.before.push(frame);
      if (this.before.length > BEFORE) this.before.shift();
      if (probability < START) return null;
      this.talking = true; this.frames = this.before; this.before = []; this.speech = 1; this.quiet = 0; this.from = at - this.frames.length * frameMs;
      return null;
    }
    this.frames.push(frame);
    if (probability >= STOP) { this.speech++; this.quiet = 0; } else this.quiet++;
    if (this.quiet >= QUIET || (this.frames.length >= LONG && this.quiet >= SHORT_QUIET)) return this.close(at, false);
    return this.frames.length >= MAX ? this.close(at, true) : null;
  }
  /** The end, a pause, or a muted microphone: what was said so far. */
  flush(at: number): Piece | null { return this.talking ? this.close(at, false) : (this.clear(), null); }
  clear(): void { this.before = []; this.frames = []; this.speech = 0; this.quiet = 0; this.talking = false; }
  private close(at: number, cut: boolean): Piece | null {
    const frames = this.frames, speech = this.speech, from = this.from, audio = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => audio.set(f, i * FRAME));
    this.clear();
    if (cut) { this.talking = true; this.frames = frames.slice(-OVERLAP); this.speech = this.frames.length; this.from = at - (this.frames.length * FRAME / RATE) * 1000; }
    return speech < MIN_SPEECH ? null : { audio, startedAt: Math.round(from), endedAt: Math.round(at), speechMs: Math.round((speech * FRAME / RATE) * 1000), cut };
  }
}
