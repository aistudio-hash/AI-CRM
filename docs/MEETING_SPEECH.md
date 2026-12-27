# Speech recognition in the Amuwa Meeting Assistant

The extension listens to a demo itself: the microphone (Business Associate) and the Google Meet tab (client), as two channels, and turns speech into text on the employee's computer. Since 1.2.0 it does
so in many Indian languages, and **Google Meet's captions are not used any more**. The rest is phase 2 (`MEETING_ASSISTANT.md`); the English summary is `MEETING_SUMMARY_ENGINE.md`.

**State: testing environment only.** The CRM switches it on where `CRM_ENVIRONMENT` is `staging`; the variable `MEET_SPEECH_ENGINE` = `off` / `on` overrides that. Migrations, in this order:
`20270624000100`, `20270625000100_meeting_speech_engine.sql`, `20270626000100_meeting_languages.sql`. Before the last one is run everything works; only the new details (language packs, messages) are not kept.

## 1. Update, install, go back

1. Extract `amuwa-meeting-assistant-test-1.2.0.zip`. **Update:** copy its files over the ones in the folder Chrome uses. **New:** keep the folder (`MEETING_ASSISTANT.md` §1).
2. `chrome://extensions`: the round arrow on the extension's card (update) or **Load unpacked** (new, Developer mode on). Then reload the CRM page and the Meet page.
3. Click the Amuwa icon → **Languages**. Allow the microphone if asked. An engine that was downloaded with 1.1.x is still there. Press **Download** at the languages your clients speak.

**Go back to 1.1.1:** copy the files of the 1.1.1 zip over the same folder, press the round arrow, open **Set up speech recognition** and press Download once: the engine comes from this browser, not from the internet
again. The CRM works with all versions; nothing recorded is lost. The migration can stay.

**The computer:** Chrome 116 or newer on Windows, 2 processor cores (4 are better), 4 GB of memory for the small engines, 8 GB for the large ones. **The network** must allow `huggingface.co` and the addresses it
sends downloads to (`*.hf.co`), only while a language is downloaded.

## 2. A demo

Join Google Meet from the CRM → click the **Amuwa icon in Chrome's toolbar, on the Meet tab** → check the language → tick that everyone agrees → **Start Transcription**. (Chrome hands over a tab's sound only after a
click on the icon; the card in the page cannot start it.) The two bars must move: You, Client. **Leave call**: the last sentences are finished, then the summary is written. Keep Chrome open until the popup says it is saved.

* The language is the one the client chose in Appointo. **Change language** at any time: what was written stays as it is. Appointo has no "Hinglish": choose it here.
* A small language pack that is missing is fetched at once; what is said in the meantime waits (up to ten minutes) and is written down afterwards. The languages of the demos of the next 36 hours are prepared by
  themselves (switch on the Languages page). A large pack is always the person's own decision.
* **Also spoken** (trial): a second language besides English. Both engines hear every sentence and the surer one is taken. Twice the work for the computer.

| It says | Do this |
| --- | --- |
| Client audio unavailable | Open the Meet tab, click the icon there, Resume (or Start) |
| Microphone audio unavailable | Languages → Allow the microphone; check the address bar's site settings |
| Muted / Not known | You are muted in Meet, or Meet does not show it: nothing you say is written down |
| Speech engine loading | Nothing to do: what is said now is written in a moment |
| No speech detected | Check that the bars move when somebody speaks |
| Audio processing delayed | The computer is slow for the engine. Nothing is lost up to ten minutes of sound; more is named as missing. Close other programs, plug in the charger, or choose another engine (Languages → Manage) |
| Speech recognition interrupted | Press **Retry Recognition**: the sound of those parts was kept |
| Language model unavailable | Press Download in the popup |
| This sounds like ... | Another language was heard three times in a row. Change it if that is right; the extension never changes it alone. Only the engine for all languages can tell |
| Synchronisation pending | No connection to the CRM: it is kept on this computer and tried every minute; Retry Sync tries at once |
| The download was interrupted | Retry: it goes on with the parts that are here |
| The file that arrived is not the one we checked | It is not used. Retry; if it happens again, tell your team lead |

## 3. The languages and what is known of each

| Language | First engine (size) | What we know |
| --- | --- | --- |
| Hindi, Hinglish, English | As in 1.1.1: Whisper Large V3 Turbo (565 or 760 MB) with a strong graphics chip, otherwise "Hinglish, small" (105 MB) | One real call (27 December 2026, 22 seconds of speech), computer voices |
| Marathi, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Bengali, Urdu, Odia, Assamese | Shruti, one file each (30 MB) | **Not heard by us yet.** The publisher's word errors in real conversations: Urdu 23%, Gujarati 28.5%, Assamese 30%, Punjabi 33%, Bengali 36%, Odia 36%, Marathi 38%, Telugu 45%, Tamil 52.5%, Kannada 57%, Malayalam 57% |
| The same and Hindi, English | "All Indian languages" (366 MB), when chosen | Measured by us, §5: usable for English, fair for Malayalam, Hindi and Gujarati, weak for Marathi, Bengali and Urdu; the rest not measured |
| Nepali, Sanskrit, Konkani, Maithili, Dogri, Bodo, Manipuri, Santali, Kashmiri, Sindhi | Shruti | Not tested; the CRM does not summarise them |

At those error rates a transcript helps to remember a meeting; it is no record of exact words. **Amounts, days and names must be checked by the Business Associate.** The Languages page shows for every engine whether it was
used in a real call, tested with computer voices, or not tested by Amuwa.

## 4. How it works

`chrome-extension/src/speech/`: `offscreen.ts` (the hidden page that listens, one queue in the order of speaking), `vad.worker.ts` + `segmenter.ts` (Silero VAD finds speech and cuts it), `engines.ts` (one worker per engine: at most one large and
two small in memory), the three kinds `asr.worker.ts` (Whisper, Transformers.js), `whistle.worker.ts` (Shruti, Cactus engine), `ctc.worker.ts` + `ctc.ts` (Omnilingual, ONNX Runtime), `store.ts` (downloads), `text.ts` (what is believed).

* **The list of language packs is data** (`shared/meetAssistant/packs.ts`). The extension has it inside; the CRM sends the same list, and a list with a higher `version` replaces it. A new language, or a better file for one, therefore
  needs a CRM release and no new extension, as long as it is one of the three kinds. The list can only name files of huggingface.co with their checksums: never code, another site, or a file that does not match.
* All code is inside the extension (Manifest V3); only the models' data is downloaded, in parts of 4 MB, checked with SHA-256 (Whisper's files are fetched by Transformers.js, without our checksum), and kept by the browser.
* Sound lives in memory until its text is made (at most ten minutes of it), and is never stored or sent. Withdrawing the permission throws it away.
* It fails closed: no sign from the Meet page for 90 seconds, a pause, a mute, or an unknown microphone state means nothing is taken.
* Echo: the browser's echo cancellation, and a microphone line that repeats what the client said at the same moment is dropped.
* An engine that fails is started again, then the next engine of the language that is here is asked, then the part waits for Retry Recognition. What is still missing at the end is named in the CRM as a missing period.

**Decisions made from measurements, do not undo them without new ones**

* **No vocabulary hints to an engine.** With the hint "price, रुपये", "पच्चीस हज़ार" (25,000) came out as 20,000, as sure as ever. Names are corrected only in the summary, beside the original.
* **No confidence figure for a sentence is shown.** Wrong amounts had the same score as right ones. The figure only compares two languages, and counts the sentences below 0.4 as "not sure".
* **Silence never reaches an engine.** Given silence, noise or hum Whisper wrote a word every time.
* **The language is told, not detected.** The engine for all languages may only write the letters of its language: with English letters allowed, Gujarati and Urdu sentences ended in English ones; with digits allowed,
  "पंचवीस" became "52ीस", an amount nobody said.

## 5. What was measured

**1.2.0, 27 December 2026: "All Indian languages" in the real extension** (`meeting_speech_browser.mjs`): live microphone and live tab on a stand-in for Google Meet. The same made-up demo of eight sentences in each language, **computer
voices, no real people**, quiet; 2 processor cores.

| | Letters wrong | Words wrong | Sentences | "25,000" / "30,000" understood | Speed (1.0 = as long as the speech) |
| --- | --- | --- | --- | --- | --- |
| English | 5% | 24% | 8 of 8 | yes / no, pointed out | 0.85 |
| Malayalam | 8% | 37% | 8 of 8 | no, pointed out / no, pointed out | 0.95 |
| Hindi | 18% | 67% | 8 of 8 | no, pointed out / yes | 0.86 |
| Gujarati | 25% | 54% | 8 of 8 | no, pointed out / no, pointed out | 0.84 |
| Bengali | 23% | 66% | 8 of 8 | no, pointed out / no, pointed out | 0.93 |
| Urdu | 34% | 73% | 7 of 8 | no, not summarised / yes | 0.93 |
| Marathi (a Hindi voice) | 39% | 83% | 8 of 8 | no, pointed out / no, pointed out | 0.88 |

"Words wrong" counts one wrong letter as a wrong word. In all runs no wrong amount reached a summary. Chrome used about 2.7 GB of memory in the middle of a run, 3.8 GB at the highest. Punjabi, Tamil, Telugu, Kannada, Odia and Assamese: only
a robot voice was at hand, which the engine did not understand at all; that says nothing about people, so **they count as untested**.

**The summary from a correct transcript** of the same demo: all of wish, enquiries, budget, price, days, quotation and call right in all 13 languages (`meeting_summary_languages.test.ts`), with dictionaries that no speaker has checked yet.

**Shruti:** its engine starts in the extension and refuses a wrong file; its language files could not be fetched in the workspace, so **no sentence was ever recognised with it by us**.

**1.1.0, 26 December 2026**, computer voices, Hindi with English words and English: Large V3 Turbo 10 of 10 lines right but the names, and the meaning of most Hindi lines; ₹25,000, "डेढ़ सौ" and Monday misheard in Hindi.
On the processor alone Turbo takes 2.5 seconds for each second of speech: it needs a graphics chip.

**First real call** (27 December 2026, version 1.1.0, "Hinglish, small", a Windows laptop with Intel gen-9 graphics and 4 cores, two real people, real Google Meet, 22 seconds of speech): both people were heard and kept apart; nothing was lost for
speed. Most words were right. Wrong: "Amuwa" as "amvaas", "150 to 200" as "01 50 to 200", and "Tata CLiQ ki", which nobody is known to have said. The engine's own test took 23.1 seconds with Large V3 Turbo and 4.6 with Hinglish small: built-in
Intel graphics up to the 11th generation therefore get the small engine, and more than 5 seconds counts as too slow for a live meeting.

**Not tested:** version 1.2.0 in a real Google Meet; every regional language with real people; a full-length demo; two languages in one sentence with real voices; headphones; the large engine on a strong graphics chip; "Also spoken".

## 6. Tests

* `meet_speech.test.ts` (rules, routing, the list of packs, letters), `ui_meeting_assistant_extension.test.mjs` (the extension in Chromium with real sound, real downloads and a stand-in for the model), `meeting_languages_test.sql`.
* With a real model, by hand (needs the model's files and two recordings): `MODEL_DIR=... ENGINE=omni LANGUAGE=ml BA_WAV=... CLIENT_WAV=... node supabase/tests/meeting_speech_browser.mjs`.

## 7. Testing a language with a speaker

One Business Associate and one colleague, both speaking the language, a test demo in that language, ten sentences from a sheet with: a wish, a number of enquiries, a budget, a price, a number of days, a day and time, two business names.
Compare transcript and summary with the sheet. If amounts and days are right in 8 of 10, set `evidence` to `REAL_CALL` in `packs.ts` and raise the list's `version`; otherwise try the other engine under Manage and note the result here.

## 8. Licences

`chrome-extension/THIRD_PARTY.txt`. Everything is under the MIT or Apache 2.0 licence and may be used commercially, free of charge.
