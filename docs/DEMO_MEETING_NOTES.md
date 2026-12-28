# Demo meeting notes and demo reports

The notes of a Business Associate's demo are the summary the CRM's own engine writes (`MEETING_SUMMARY_ENGINE.md`, `MEETING_ASSISTANT.md`). They stand in the Business Associate's
Daily Demo Report, in HR's Business Associate Demo Reports, in the daily report's draft and in the PDFs by themselves. **Nothing is asked of Gemini since 28 Dec 2026** (the owner's
decision): no notes are switched on, fetched or waited for, and no permission is asked for them.

Migration: `20270702000100_appointo_reschedule_and_summaries.sql` (after `20270608000100`, `20270612000100`, `20270628000100`; safe to run twice). Before it is run the reports show
what is stored, without summaries of the engine; no permission warning is shown either way.

## Whose words stand (`private.demo_notes_row`, the one function behind every report)

1. **The person's correction** ("Correct notes" in the report; kept in `demo_meeting_notes.edited`), part by part. A summary edited later in AI Meeting Summary wins over an older one.
2. **The CRM's summary** (`transcript_summaries`, source `AMUWA`): found by the **demo's id**, so a demo that was moved keeps it; the one of the meeting at the demo's present time first.
   The engine stores its sentences by part (`generated_details.sections`: summary, requirements, discussion, actionItems; engine 1.5.0). A summary from an older version is shown whole,
   with its next steps; "Regenerate" gives the parts. A text its Business Associate edited stands alone.
3. **Notes Gemini wrote before** (source `GEMINI`), with their document's link for the Business Associate. They and the submitted reports are kept as they were.
4. What was written at **End Demo**.

| What the report says | When |
| --- | --- |
| Completed, with notes | there are any of the above |
| Summary processing | the meeting still runs in the Meeting Assistant, or its summary is being written or tried again |
| Completed, "No meeting notes. The meeting was not transcribed." | the Meeting Assistant was not used, or nothing was captured (its Business Associate can add notes) |
| Completed, "Too little was said clearly ..." | the engine found nothing it could summarise. Nothing is made up |

HR reads the summary, never the transcript: the report function does not return it.

## When the meeting took place

The Meeting Assistant measures it. Where it was not used, and only for a Business Associate who allowed the CRM to read their Meet records before, the 5-minute run
(`POST /internal/demos/meeting-times`, `server/meetings/meetingTimes.ts`) asks Google Meet for the **start and end** of the demo's conference (`demo_notes_claim` / `demo_notes_result`, the
old names). Nobody is asked for that permission any more: without it, the length is Start to End as tapped in Appointo.

**The demo's own status is never changed by this.** Completing a demo is the Business Associate's decision and pays incentives. A meeting Google shows as
held whose outcome is not recorded is listed in the daily report's Work Pending ("Demo outcome to record").

## Business Associate demo reports (migrations `20270612000100`, `20270613000100`)

Nobody writes, sends or approves them. They are read from Appointo's demos and their summaries each time they are opened, so a summary that is written later and the Business
Associate's corrections are in them at once. They list and count **only demos that took place**: a missed, cancelled, rescheduled or coming demo is in Appointo, never here.

- **Business Associate**: Work Reports > Daily Demo Report. The day (or week, month, custom period), two totals (demos conducted, meeting duration), and client by client
  the product, the length and the notes as at most five points; **View Meeting Details** has all of them, part by part. The only
  action is **Correct notes**. The ordinary Daily Report tab is unchanged.
- **HR**: Reports > Business Associate Demo Reports (also in a Department HR's dashboard). Every Business Associate, with department, name, client and period filters; date by
  date and client by client. PDF arranged by Business Associate (individual when one is chosen), date, client, team or department, always with the notes; at most the latest 300 demos.
- Database: `ba_demo_report(from, to)` (one's own) and `ba_demo_reports(from, to, department, associate, client, limit, offset)`. Whose demos a person sees is
  `private.perf_roster`, the rule of Employee Performance.

Rules:

- **Conducted** = recorded as Completed, or Google's own record shows that the meeting took place, or the CRM has a summary of it (`20270704000100`: HR gets it also when End Demo was not pressed). The second part matters because Appointo marks "Business Associate did not
  start" by itself when Start is not tapped. Employee Performance's "Demos given" still counts recorded outcomes only, so it can be lower. **The demo's status is never changed.**
- **Duration** = what the Meeting Assistant measured, else Google's record, else Start to End as tapped in Appointo. **Day** = the day in India it took place.
- **Once**: one row per demo; the same client booked twice for the same moment counts once.
- Calls, leads, proposals, follow-ups and money are in Employee Performance only.
- The notes on screen (`shared/demoNotesView.ts`) are the words of the notes: split into points, repeated sentences left out. Nothing stored is changed. An older demo's
  Google document is linked in its details, for its Business Associate only (the document is in their Google account).
- The screen reads again on focus, every two minutes while a summary is being written, and every five while the period includes today.

A submitted **daily report** still keeps the day's demos as they were when it was submitted (`ba_demo_reports` the table, migration `20270611000100`), for whoever reviews it.

### Order and details (both reports, the submitted report and every PDF)

* The latest day first, and within a day the **longest meeting first** (a client's own demos too); a demo without a known length goes last (`longestFirst` /
  `latestDayLongestFirst` in `shared/demoNotesView.ts`). The order is applied to the demos loaded so far: with more than 50, "Show more" can add a longer meeting to a day already shown.
* **View Meeting Details** shows the client, date and time (India), the actual duration and the complete notes part by part (summary, discussion points, client requirements, action
  items). A part the CRM's summary does not have is left out.

## Who sees what (decided in the database)

- Correct the notes: the presenter and the client's Business Associate only.
- The demo reports (complete notes, without a Google document's link): the Business Associate, and HR and management under Employee Performance's own rule, without any submission.
  The demos beside a submitted daily report: whoever may read that report.
- Never: the Telecaller who booked the demo, other Business Associates, clients, public proposal pages.
- The client is told that written notes may be taken: a line in the demo's confirmation and reminder e-mails, and the Meeting Assistant's own consent step in the call. The WhatsApp
  message is a Meta-approved template and does not say it.

## Known limits

- Without the Meeting Assistant in the Business Associate's Chrome there is no transcript, so no summary: the report says so.
- The daily report holds 150 / 100 words, so long summaries are cut there; the complete ones are shown beside the submitted report.
- The PDF fonts print Latin letters only. The engine writes in English; a correction in another script is pointed to the CRM.
- A Meet made before 28 Dec 2026 may still have Gemini's automatic notes switched on at Google. The CRM does not read them.

## Tests

`appointo_reschedule_test.sql`, `demo_meeting_notes_test.sql` (the older functions), `demo_meeting_notes.test.ts`, `ba_daily_demo_reports_test.sql`, `ba_demo_reports_automatic_test.sql`,
`ba_demo_reports.test.ts`, `meeting_summary_engine.test.ts`, `ui_meeting_notes.test.mjs`, `ui_ba_demo_reports.test.mjs`, and the "demo meeting notes" block of `api_integration.test.ts` (Google is a fake).
