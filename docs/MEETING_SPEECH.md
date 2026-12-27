# Speech recognition in the Amuwa Meeting Assistant (phase 2.1)

The extension (since 1.1.0) listens to a demo itself: the microphone (Business Associate) and the Google Meet tab (client), as two channels, and turns speech into text on the employee's computer. Google
Meet's captions are only a second choice. The rest is phase 2 (`MEETING_ASSISTANT.md`).

**State: testing environment only.** The CRM switches it on where `CRM_ENVIRONMENT` is `staging`; the variable `MEET_SPEECH_ENGINE` = `off` / `on` overrides that. Migration `20270625000100_meeting_speech_engine.sql`,
after `20270624000100`. Before it is run everything of phase 2 works, without the transcription details.

## 1. Update or install

1. Extract `amuwa-meeting-assistant-test-1.1.1.zip`. **Update:** copy its files over the ones in the folder you use. **New:** keep the folder.
2. `chrome://extensions`: press the round arrow on the extension's card (update) or **Load unpacked** (new, Developer mode on). Chrome may ask you to accept the new permissions.
3. Click the Amuwa icon, **Set up speech recognition**: allow the microphone, press **Download** (once: 105 MB for the small engine, 565 to 760 MB for the large one) and wait for **Ready for transcription**.

**Roll back:** load the folder of the 1.1.0 or 1.0.0 zip instead. The CRM works with all of them.

## 2. A demo

Join Google Meet from the CRM → click the **Amuwa icon in Chrome's toolbar, on the Meet tab** → tick that everyone agrees → **Start Transcription**. (Chrome hands over a tab's sound only after a click on the icon; the card in the page
cannot start it.) The two bars must move: You, Client. **Leave call**: the last sentences are finished, then the summary is written. Keep Chrome open until the popup says it is saved.

| It says | Do this |
| --- | --- |
| The sound of the tab could not be opened | Open the Meet tab, click the icon there, Start again |
| Your microphone cannot be used | Set up → Allow the microphone; check the address bar's site settings |
| Muted | You are muted in Meet: nothing you say is written down |
| Not known | Meet does not show the microphone's state, so it is not listened to |
| ... seconds behind | The computer is slow for the engine. Nothing is lost up to ten minutes of sound; more is named as missing |

## 3. The computer

| | Engine | Needs |
| --- | --- | --- |
| Recommended | Whisper Large V3 Turbo, 565 or 760 MB | A graphics chip that Chrome can use (WebGPU), 8 GB memory or more |
| Without that | Hinglish, small (trial), 105 MB, or Whisper Small, 250 MB, for English | 4 processor cores, 4 GB memory |
| Weaker | Google Meet's captions | |

Built-in Intel graphics up to the 11th generation get the small engine (measured, §5). The set-up page tests each engine with a known sentence: more than 5 seconds is too slow for a live meeting, and that engine is then
not recommended on this computer any more.

## 4. How it works

`chrome-extension/src/speech/`: `offscreen.ts` (the hidden page that listens), `vad.worker.ts` + `segmenter.ts` (Silero VAD finds speech and cuts it), `asr.worker.ts` (Whisper through Transformers.js: WebGPU or WebAssembly), `text.ts` (what is believed), `models.ts` (the engines).

* All code is inside the extension; only the model's data comes from huggingface.co, once, into the browser's cache.
* Sound lives in memory until its text is made (at most ten minutes of it), and is never stored or sent. Withdrawing the permission throws it away.
* It fails closed: no sign from the Meet page for 90 seconds, a pause, a mute, or an unknown microphone state means nothing is taken.
* Echo: the browser's echo cancellation, and a microphone line that repeats what the client said at the same moment is dropped.

**Decisions made from measurements, do not undo them without new ones**

* **No vocabulary hints to Whisper.** With the hint "price, रुपये", "पच्चीस हज़ार" (25,000) came out as 20,000, as sure as ever. Names are corrected only in the summary (`vocabulary.ts`), beside the original.
* **No confidence figure.** Wrong amounts had the same score as right ones: a figure would give false safety.
* **Silence never reaches Whisper.** Given silence, noise or hum it wrote a word every time; its own "no speech" value said 0.
* **The language is told, not detected.**

## 5. What was measured (26 December 2026)

Made-up Galezo Dhaba conversation, **computer voices, no real people**, quiet; 2 processor cores, no graphics chip.

| | English | Hindi with English words |
| --- | --- | --- |
| Large V3 Turbo | 10 of 10 lines right but the names; ₹25,000, ₹20,000, 150 to 200, 7 days, Monday 3 pm all right | Meaning kept in most lines; ₹20,000 right; ₹25,000, "डेढ़ सौ" and Monday misheard |
| Small | The same amounts right | Not usable |

Speed there, on the processor alone: Turbo 2.5 seconds for each second of speech, Small 1.8 (with our own decoder). That is why Turbo needs a graphics chip.

**In the real extension** (`supabase/tests/meeting_speech_browser.mjs`): live microphone and live tab, captions off, a tiny Whisper: 10 of 10 sentences, each under the right person, both amounts right, muting, finishing after "Leave call", no sound sent.
The graphics path ran with an imitated chip and passed its own test.

**First real call** (27 December 2026, version 1.1.0, "Hinglish, small (trial)", a Windows laptop with Intel gen-9 graphics and 4 cores, two real people, real Google Meet, 22 seconds of speech):

* Speed of the engine's own test: Large V3 Turbo 23.1 seconds, Hinglish small 4.6.
* Both people were heard and kept apart; nothing was lost for speed. Most words were right. Wrong: "Amuwa" as "amvaas", "150 to 200" as "01 50 to 200", and "Tata CLiQ ki", which nobody is known to have said.
* Mistakes of ours, fixed in 1.1.1 and summary engine 1.3.0: a budget parted by a pause was left out; the person's own Meet name counted as a second client ("Participants"); a second Start button on the card began Google's captions instead; the large engine was recommended.

**Not tested:** a full-length demo, a price, days and a follow-up date by real voices, Marathi and Gujarati, headphones, the large engine on a strong graphics chip, memory use, "Hinglish, large (trial)".

## 6. Run the browser test

`MODEL_DIR=<whisper in the transformers.js layout> BA_WAV=... CLIENT_WAV=... node supabase/tests/meeting_speech_browser.mjs`. Not in CI: it needs a model and recordings.
