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

## Business Associate demo reports (migrations `20270612000100`, `20270613000100`)

Nobody writes, sends or approves them. They are read from Appointo's demos and the notes each time they are opened, so notes that arrive later and the Business
Associate's corrections are in them at once. They list and count **only demos that took place**: a missed, cancelled, rescheduled or coming demo is in Appointo, never here.

- **Business Associate**: Work Reports > Daily Demo Report. The day (or week, month, custom period), two totals (demos conducted, meeting duration), and client by client
  the product, the length and the notes as at most five points (**Show all notes** has the rest). The only
  action is **Correct notes**. The ordinary Daily Report tab is unchanged.
- **HR**: Reports > Business Associate Demo Reports (also in a Department HR's dashboard). Every Business Associate, with department, name, client and period filters; date by
  date and client by client. PDF arranged by Business Associate (individual when one is chosen), date, client, team or department, always with the notes; at most the latest 300 demos.
- Database: `ba_demo_report(from, to)` (one's own) and `ba_demo_reports(from, to, department, associate, client, limit, offset)`. Whose demos a person sees is
  `private.perf_roster`, the rule of Employee Performance.

Rules:

- **Conducted** = recorded as Completed, or Google's own record shows that the meeting took place. The second part matters because Appointo marks "Business Associate did not
  start" by itself when Start is not tapped. Employee Performance's "Demos given" still counts recorded outcomes only, so it can be lower. **The demo's status is never changed.**
- **Duration** = Google's; without it, Start to End as tapped in Appointo. **Day** = the day in India of the booked time.
- **Once**: one row per demo; the same client booked twice for the same moment counts once.
- Calls, leads, proposals, follow-ups and money are in Employee Performance only.
- The notes on screen (`shared/demoNotesView.ts`) are Gemini's own words: split into points, repeated sentences and Google's footer left out. No AI, nothing stored is changed. The
  full original and the document's link stay in Appointo > Meeting notes; the link is shown to the Business Associate only (the document is in their Google account).
- The screen reads again on focus, every two minutes while a demo waits for its notes, and every five while the period includes today.

A submitted **daily report** still keeps the day's demos as they were when it was submitted (`ba_demo_reports` the table, migration `20270611000100`), for whoever reviews it.

### HR: longest meeting first, and the meeting details pop-up (no migration)

* **Order.** HR > Reports > Business Associate Demo Reports keeps the days latest first, and within a day lists the client with the longest meeting
  first (a client's own demos too); a demo whose length Google did not record goes last. The HR PDFs, in every arrangement, use the same order
  (`longestFirst` / `latestDayLongestFirst` in `shared/demoNotesView.ts`). The Business Associate's own report keeps the order the meetings were held.
  The order is applied to the demos loaded so far: with more than 50 demos, "Show more" can add a longer meeting to a day already shown.
* **Compact entries.** Each demo shows its service, length, Business Associate, status and two lines of the notes, with a **View Meeting Details**
  button. The pop-up shows the client, date and time (India), the actual duration, and Gemini's complete notes part by part (summary, discussion
  points, client requirements, action items). The Google Docs link appears only when the database returns it to the reader; today the reports
  function leaves `documentUrl` out for everyone but the demo's own Business Associate, so HR does not see it. Widening that is a permission change for the owner to decide.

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
- The demo reports (complete notes, without the Google document's link): the Business Associate, and HR and management under Employee Performance's own rule, without any submission.
  The demos beside a submitted daily report: whoever may read that report.
- Never: the Telecaller who booked the demo, other Business Associates, clients, public proposal pages.
- The client is told that notes may be taken: a line in the demo's confirmation and reminder e-mails, and Google Meet's own notice in the call. The WhatsApp
  message is a Meta-approved template and does not say it.

## Known limits

- Gemini takes notes only in the languages Google supports, one per meeting. In a language it does not support it writes no summary: Notes unavailable.
- Google advises meetings of 15 minutes or more. It keeps a conference record for 30 days, so older demos cannot be synced.
- The headings are recognised in English. A document with other headings gives its opening text as the summary, and the original in full.
- The daily report holds 150 / 100 words, so long summaries are cut there; the complete ones are shown beside the submitted report.

## Tests

`demo_meeting_notes_test.sql`, `demo_meeting_notes.test.ts`, `ba_daily_demo_reports_test.sql`, `ba_demo_reports_automatic_test.sql`, `ba_demo_reports.test.ts`, `ui_meeting_notes.test.mjs`, `ui_ba_demo_reports.test.mjs`, and the "demo meeting notes" block of `api_integration.test.ts` (Google is a fake in
all of them). A real meeting has to be tried on the testing site after the set-up: book a demo, hold it for 15 minutes in English, and wait for Synced.
