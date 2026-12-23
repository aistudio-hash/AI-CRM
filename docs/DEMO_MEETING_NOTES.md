# Demo meeting notes (Google Meet, Gemini)

After a Business Associate's demo, the CRM fetches the notes Gemini wrote in Google Meet, stores them, and uses them in the client's history, the
daily report and HR's Employee Performance. No n8n, no paid AI, no meeting bot: the CRM reads the Google document as it is.

Migration: `supabase/migrations/20270608000100_demo_meeting_notes.sql` (safe to run twice). Before it is run everything works as before; the Meeting
notes tab says that a database update is needed.

## How it works

1. A demo booked in Appointo gets its Google Meet link on the presenting Business Associate's calendar, as before. Nothing of that is changed.
2. Every 5 minutes (the Worker's existing cron, `POST /internal/demos/meeting-notes`) the server, as that Business Associate:
   - switches **automatic notes** on for the coming demos (only the notes; recording and transcription are left as they are);
   - looks up the finished ones: conference record, smart notes, Google document.
3. The document's own sections are stored: Summary, Details / Decisions (discussion points), Suggested next steps (action items). **Client requirements** are
   the document's own section when it has one, else the sentences that state a need, word for word. **Follow-up** is the next steps that name one.
4. One row per demo (`demo_meeting_notes`, unique `demo_id`): syncing again updates it. The Business Associate's edits are kept apart (`edited`); the
   original is never overwritten by them, nor they by a new sync.

| Status | Meaning | What happens next |
| --- | --- | --- |
| Scheduled | Google shows no meeting on this link yet | looked up from the start time on |
| In progress | the conference has no end yet | every 5 minutes |
| Awaiting notes | the conference is over, no notes document yet | every 5 minutes for an hour, then every 30, for a day |
| Synced | notes stored | done; "Sync again" asks once more |
| Notes unavailable | no meeting was held on the link, Gemini made no notes, or in person | manual notes |
| Permission required | the Business Associate has not allowed notes, or Google refused | fetched after they allow it |
| Sync failed | Google could not be read (the reason is shown) | up to 8 more tries, further and further apart |

**The demo's own status is never changed by this.** Completing a demo is the Business Associate's decision and pays incentives. A meeting Google shows as
held whose outcome is not recorded is listed in the daily report's Work Pending ("Demo outcome to record").

## Daily Demo Report (migration `20270611000100`)

- Work Reports > Daily Demo Report (the Business Associate's first tab): every demo of the day with its complete notes beside it, the day's figures, PDF.
  Daily, Weekly, Monthly, Custom to look; one day at a time to send. **Send Today's Report** submits the person's ordinary daily report
  (`work_report_save` / `work_report_submit`), so one per day, the same reviewers and notifications. A saved draft is sent in its own words.
- On submission a trigger on `work_reports` stores the demos, notes and figures in `ba_demo_reports`. Later corrections and syncs do not change them; only
  a demo that had no notes shows them once they exist, marked as added later. A report that is sent back can be corrected and is stored anew.
- Figures: `private.perf_employee`, the same as Employee Performance. Conducted = recorded as Completed; a held demo without an outcome is "Outcome to record".
- HR is not notified; the report appears in HR > Employee Performance. The PDF font has Latin letters only.
- Reports sent before the migration show the day's demos as they are now.

## Set-up (administrator, once per environment)

1. **Google Cloud console**, the project of `GOOGLE_CLIENT_ID` › APIs & Services › Library: enable **Google Meet API** and **Google Docs API**.
2. **OAuth consent screen** (Google Auth Platform › Data access) › Add scopes:

   | Scope | For |
   | --- | --- |
   | `https://www.googleapis.com/auth/meetings.space.readonly` | find the meeting and its notes |
   | `https://www.googleapis.com/auth/meetings.space.settings` | switch automatic notes on (Calendar made the meeting, so `meetings.space.created` is not enough) |
   | `https://www.googleapis.com/auth/documents.readonly` | read the notes document |

   With user type **Internal** (all Business Associates in the company's Workspace) no Google verification is needed. With **External**, the sensitive scopes
   need Google's verification, or each Business Associate added as a test user (test users must allow again every 7 days).
3. **Google Admin console** › Apps › Google Workspace › Google Meet › Gemini settings: "Take notes for me" must be allowed for the Business Associates. The edition
   must include it (Business Standard / Plus, Enterprise Standard / Plus).
4. Only if the company restricts third-party apps: Admin console › Security › Access and data control › API controls › Manage app access: add the CRM's OAuth client ID as **Trusted**.
5. Worker secrets: the existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` (docs/MEETINGS_GOOGLE_CALENDAR.md). Nothing new.
6. Each Business Associate, once: Appointo › Meeting notes › **Allow meeting notes**, and ticks every permission. Those who connected Google before must do it too.

**Domain-wide delegation is not used**: every call is made with the Business Associate's own permission. If the company later wants no per-person consent, it
needs a service account (new code) and, in Admin console › Security › API controls › Domain-wide delegation, its client ID with exactly the three scopes above.

## Who sees what (decided in the database)

- The notes in full: the presenter, the client's Business Associate, and whoever may read the client (their Team Lead, Department Head, the Super Admin).
- Edit and Sync again: the presenter and the client's Business Associate only.
- The Daily Demo Report (complete notes, without the Google document's link): whoever may read the submitted daily report, and HR and management under
  Employee Performance's own rule, at once after it is sent. Demos of days not sent yet: Employee Performance shows them without the discussion points.
- Never: the Telecaller who booked the demo, other Business Associates, clients, public proposal pages.
- The client is told that notes may be taken: a line in the demo's confirmation and reminder e-mails, and Google Meet's own notice in the call. The WhatsApp
  message is a Meta-approved template and does not say it.

## Known limits

- Gemini takes notes only in the languages Google supports, one per meeting. In a language it does not support it writes no summary: Notes unavailable.
- Google advises meetings of 15 minutes or more. It keeps a conference record for 30 days, so older demos cannot be synced.
- The headings are recognised in English. A document with other headings gives its opening text as the summary, and the original in full.
- The daily report holds 150 / 100 words, so long summaries are cut there; the complete ones are shown beside the submitted report.

## Tests

`demo_meeting_notes_test.sql`, `demo_meeting_notes.test.ts`, `ba_daily_demo_reports_test.sql`, `ui_meeting_notes.test.mjs`, and the "demo meeting notes" block of `api_integration.test.ts` (Google is a fake in
all of them). A real meeting has to be tried on the testing site after the set-up: book a demo, hold it for 15 minutes in English, and wait for Synced.
