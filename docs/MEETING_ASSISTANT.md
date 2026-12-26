# Amuwa Meeting Assistant (phase 2 of the AI Meeting Summary)

Our own Chrome extension writes down Google Meet's free live captions of a Business Associate's demo, after everyone agreed. The CRM turns them into a
transcript, the real times of the meeting and an English summary (the phase 1 engine, `MEETING_SUMMARY_ENGINE.md`). No audio or video, no outside AI service.

Since 1.1.0 the extension can recognise speech itself: `MEETING_SPEECH.md`.

**State: testing environment only.** Migration: `20270624000100_meeting_assistant.sql`, after `20270623000100`. Before it is run the CRM works as before and
the extension says it is not set up.

## 1. Install it (each Business Associate, once, Google Chrome on Windows)

1. Save `amuwa-meeting-assistant-test-1.0.0.zip`, right-click it, **Extract All**, and keep the folder (for example in Documents). Chrome reads it from there: do not delete it.
2. Chrome, puzzle icon, **Manage Extensions**, or type `chrome://extensions`.
3. Switch on **Developer mode** (top right), choose **Load unpacked**, select the folder `amuwa-meeting-assistant` (the one with `manifest.json` in it).
4. Puzzle icon, pin **Amuwa Meeting Assistant**.
5. Open https://test.amuwacorporation.com as the Business Associate (reload it if it was open). AI Meeting Summary says **Meeting Assistant is connected**.

New version: replace the files in the same folder, then the round arrow on the extension's card in `chrome://extensions`, then reload Meet and the CRM.

## 2. A demo

Join Google Meet in the CRM → a small card appears in Meet → tick that everyone agrees → **Start transcription** → hold the meeting → **Leave call**. The meeting is then in
AI Meeting Summary, Meeting activity. How the demo went is still said in **End Demo**: the extension starts a demo (within an hour of its time) but never completes it.

| It says | Do this |
| --- | --- |
| Not connected | Open the CRM in the same Chrome as a Business Associate and reload it |
| No card in the Meet | The Meet is not one of your online demos, or the demo went to somebody else. Open it with Join Google Meet |
| No captions | Turn on captions in Meet (CC button or the C key) |
| Choose ... yourself | Meet's language list is on the left of its captions |
| Failed, kept here | No connection to the CRM: it is tried every minute; Retry Sync tries at once. Do not remove the extension before it is saved |

## 3. How it works

* `chrome-extension/`: `meetDom.ts` is everything that depends on Google's page (change only this when Google changes it), `meet.ts` the meeting, `panel.ts` the card, `background.ts` the
  sending, `crm.ts` the connection with the CRM page. `npm run build:extension` makes `dist-extension/` (folder and ZIP) for the CRM in `config.staging.json`.
* `shared/meetAssistant/`: captions that grow (`captions.ts`), the times (`timeline.ts`), the languages (`languages.ts`, the configurable mapping).
* `server/services/MeetAssistantService.ts`; the extension's calls are `/integrations/meet-assistant/*`, the screens' `/meeting-assistant/*`.
* A meeting that breaks off is closed after `meet_settings.reconnect_minutes` (5) by the extension or by the five-minute run, whichever comes first.

**Security.** The extension holds its own key, not a CRM login: only its hash is stored, it reaches the `meet_ext_*` functions as its owner and nothing else, it ends after 90 days, with
Disconnect, or when the person is no longer an active Business Associate. The demo, its Business Associate and its Meet code are checked in the database at every start. The Meet codes are compared
in the browser: the code of a personal meeting is sent nowhere. Captions are refused by the database before a consent and after its withdrawal. They leave the browser's storage once the CRM has them.

**Data.** `meet_sessions` is one row per demo, Business Associate and booked time, with every id a report needs (lead, department, who booked it, Calendar event): phase 3 (HR) needs only new
functions with HR's own rules. The cleaned transcript and the summary are a row of `transcript_summaries` (source EXTENSION).

## 4. Known limits

* Google offers no caption interface: a change of its page can stop the capture. The card then warns and the period is marked incomplete.
* Google's caption list (checked December 2026) has no Punjabi, and Bengali only as Bengali (Bangladesh).
* Tamil, Telugu, Kannada, Bengali, Malayalam, Urdu and Punjabi are written down, but the engine cannot summarise them: that is said beside the summary.
* Another person in the meeting counts as the client: Google does not say who they are.
* Appointo has no "Hinglish": it can be chosen in the extension (captions in English (India)).
* Nothing deletes old transcripts: the company has to decide how long they are kept.
* Tested with a stand-in for Google Meet's page, not in a real meeting (`supabase/tests/ui_meeting_assistant_extension.test.mjs`).
