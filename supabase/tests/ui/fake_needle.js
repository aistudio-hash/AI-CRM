// A stand-in for the WebAssembly speech engine (chrome-extension/vendor/needle) in the browser test: no speech model, only its interface. The "language pack" is a small text that names a language
// and the test's server; what was "heard" is asked from that server, so that the test decides it. The real engine and real models: docs/MEETING_SPEECH.md §6.
var createNeedle = async () => {
  const H = new Uint8Array(96 << 20), text = new TextEncoder(); let base = 1024, top = base, pack = null, error = '';
  const malloc = n => { if (top + n > H.length) top = base; const p = top; top += (n + 15) & ~15; return p; };
  const string = p => { let e = p; while (H[e]) e++; return new TextDecoder().decode(H.slice(p, e)); };
  return { HEAPU8: H, _malloc: malloc, _free() {}, UTF8ToString: string, _needle_models: () => 3,
    _needle_load(p) { let e = p; while (H[e] !== 10) e++; try { pack = JSON.parse(new TextDecoder().decode(H.slice(p, e))); return 0; } catch { error = 'not a pack'; return -1; } },
    _needle_last_error() { const p = malloc(error.length + 1); H.set(text.encode(error + '\0'), p); return p; },
    _needle_transcribe(pcm, n, tag, keywords, words, out) {
      let said = 'The price is twenty five thousand rupees.', probability = 0.9;
      for (const t = Date.now(); Date.now() - t < 120;);
      if (!tag) { const x = new XMLHttpRequest(); x.open('POST', pack.ask, false); x.send(JSON.stringify({ language: pack.language, samples: n })); const a = JSON.parse(x.responseText); if (a.error) { error = a.error; return -1; } said = a.text; probability = a.probability ?? 0.9; }
      H.set(text.encode(JSON.stringify({ text: said, words: said.split(' ').map(word => ({ word, probability })) }) + '\0'), out); return 0;
    } };
};
