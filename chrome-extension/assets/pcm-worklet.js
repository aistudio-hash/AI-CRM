// Hands the sound on in pieces of 512 samples (32 ms at 16 kHz), one channel. It keeps nothing.
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(512); this.n = 0; }
  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let v = 0; for (const c of channels) v += c[i];
      this.buffer[this.n++] = v / channels.length;
      if (this.n === 512) { this.port.postMessage(this.buffer, [this.buffer.buffer]); this.buffer = new Float32Array(512); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
