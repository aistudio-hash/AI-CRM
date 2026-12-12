# Demo Google Meet link, sent to the lead on WhatsApp (design)

Status: **design approved by the owner on 10 Dec 2026. Nothing is built yet.** Build is planned for 11 Dec 2026, starting with
`superpowers:writing-plans`. Statements are marked *decided* (the owner chose it), *proposed* (my call, can be changed) or *verified* (seen in
the code on `staging` at `7a718b4`…`eeff2c4`).

## 1. Intent

When a Business Associate (BA) demo is scheduled, the CRM itself creates a real Google Meet link. It sends that link to the lead on WhatsApp,
and the Appointo "Join Google Meet" button opens that same meeting. The BA can then start the demo with one click, with no copying or pasting
of links.

## 2. What exists today (verified)

- Every `ba_demos` row is mirrored into `public.meetings` as a `GOOGLE_MEET` meeting by `private.mtg_mirror_ba_demo`
  (`20270101000500_meetings_google_calendar.sql`). The host is the demo's `assigned_to` (the BA).
- When that BA has connected their own Google account (Meetings → "Google, hours & booking links"), the meetings worker
  (`server/meetings/worker.ts`, `server/meetings/google.ts`) creates an event on the BA's calendar with a Meet conference. It stores the link in
  `meetings.meet_link` and sets `google_sync_status` (`PENDING / SYNCED / FAILED / NOT_CONNECTED / SKIPPED`).
- **That link is never copied back to `ba_demos.meeting_link`.** Appointo's "Google Meet link" column and "Join Google Meet" show only a link
  typed by hand, so they show "-" today.
- The lead is invited by Google e-mail (`sendUpdates`, `guestUpdates()`), and only when the lead has an e-mail address. Crocodial leads
  often have a phone number only.
- WhatsApp to leads already exists for the lead welcome message (`docs/LEAD_WHATSAPP.md`, `server/leads/whatsapp.ts`). It goes through Wabastore
  with Meta templates, a dispatch table with a unique key, retries, DRY_RUN / live modes, `AUTOMATION_TEST_RECIPIENTS`, delivery and read status,
  and audit.

## 3. Goals

1. *Decided:* the link is created by Google on the **BA's own connected Google account**. The BA owns the meeting, so opening the link as the
   BA starts it and lets them admit the client.
2. *Decided:* the link reaches the lead **by WhatsApp, not by Google**. Google must not e-mail the lead about demos.
3. *Decided:* a **rescheduled** demo sends one WhatsApp message with the new time; a **cancelled** demo sends a short cancellation.
4. *Proposed:* the generated link is written back to the demo, so Appointo (BA Demo Management, the Telecaller's Appointo, My Crocodial leads)
   shows it and "Join Google Meet" opens it. A link the BA typed by hand is never overwritten.

## 4. Non-goals and anti-goals

- No company-wide Google account, and no Zoom or other platform. (The owner rejected the shared-account option: the BA would join as a guest and
  could be stuck in the waiting room.)
- No change to how demos are allocated, booked, rescheduled or cancelled, or to who may do it.
- Not for in-person demos (`mode = IN_PERSON`): they get no Meet link. *Proposed:* they get no WhatsApp message in this version.
- **Anti-goals:**
  - A lead receives a message for a demo that did not happen, or two messages for one booking.
  - A real customer is messaged from the test site.
  - A demo fails to save because Google or WhatsApp is down.
  - The link is shown to someone who cannot see the demo.

## 5. Constraints

- AGENTS.md rules apply:
  - migrations are idempotent, pasteable in one script and run by hand;
  - the code works before the migration is run;
  - access is through `security definer` functions;
  - no secrets in code;
  - no real messages from tests.
- WhatsApp business messages need **Meta-approved templates**. Nothing goes live until Meta approves them (hours to days). Approval is the
  owner's action, through Wabastore or WhatsApp Manager.
- Opt-in and quality rating: the same warning as in `docs/LEAD_WHATSAPP.md` applies. These messages are about a demo the lead agreed to, so they
  are Utility.

## 6. Approaches considered

| Approach | Trade-off | Outcome |
| --- | --- | --- |
| **A. Each BA's own Google account** (the existing connection) | The BA owns the meeting, so one-click start and admitting the client work. A BA who has not connected Google gets no link. | **Chosen by the owner** |
| B. One company Google account for all demos | Always a link, nothing per BA. The BA joins as a guest and may wait to be admitted, which breaks "Enter meeting starts it". | Rejected |
| C. BA pastes a link by hand (today) | No work, but error-prone. This is the problem being solved. | Kept only as a manual override |

## 7. Design

### 7.1 Link creation (Google)
- Keep the existing mirror and worker. For meetings whose source is `ba_demo`, *proposed*:
  - do not add the lead as a Google guest, so Google never e-mails them (the BA is the organiser);
  - keep the host's own event and the conference.
- After the worker gets `hangoutLink` / the conference URI, copy it to `ba_demos.meeting_link` in a new `private` function. It is written only
  when the demo's link is empty or was itself generated earlier, so a typed link wins. *Proposed:* add `ba_demos.meeting_link_source`
  (`MANUAL | GOOGLE`, nullable) so the CRM knows which it is.
- On reschedule, Google keeps the same Meet link on a patched event. *Verify when building.* If the link changes, the new one is copied and
  sent.

### 7.2 BA not connected to Google (proposed)
- Booking still works; nothing is blocked. The demo shows "No Meet link yet: connect Google" to the BA, with a button to Meetings → connect.
  The Telecaller sees "Meet link pending".
- The WhatsApp message waits until a link exists (see 7.3). If the demo starts before then, no message is sent, and the BA is notified once at
  booking time to connect Google or paste a link.
- The BA can still type a link by hand. A typed link is sent the same way.

### 7.3 WhatsApp messages (decided: booked, rescheduled, cancelled)
- New dispatch table, server-only, modelled on `lead_whatsapp_dispatches`: one row per demo, per event, per demo version.
  - Unique key: `DEMOWA|<demo id>|<kind>|<starts_at epoch>`. Retries, double clicks and re-syncs then never send twice.
  - `kind` is `BOOKED | RESCHEDULED | CANCELLED`.
- **BOOKED:** queued when the demo is scheduled. It is sent once the demo has a Meet link. Online demos are never sent without the link.
- **RESCHEDULED:** sent once per new time, with the new date and time and the link. *Proposed:* if the demo is moved again before the message
  goes, only the latest time is sent.
- **CANCELLED:** a short cancellation. *Proposed:* it is sent only if a BOOKED or RESCHEDULED message was actually sent, so a lead never hears
  about a demo they were never told about.
- Skip and record the reason when:
  - the lead has no valid Indian mobile number;
  - the demo is in the past;
  - the demo is in person;
  - the feature is off.
- The same modes and switches as the lead welcome message: `AUTOMATION_MODE_DEMO_WHATSAPP` (`off` / `dry_run` / `live`, default `dry_run`),
  `AUTOMATION_TEST_RECIPIENTS` on the test site, and `WABASTORE_WEBHOOK_URL`. Delivery and read status come from the existing
  `/internal/whatsapp/status`.
- Settings for the Super Admin and the Sales Department Head: on/off, plus each template's name, language and approved flag, as in the lead
  welcome settings.
- *Proposed* templates (Utility, English, no buttons with offers). The wording is to be confirmed with the owner before submitting to Meta:
  - `amuwa_demo_booked`: `{{1}}` lead name, `{{2}}` date, `{{3}}` time, `{{4}}` BA name, `{{5}}` Meet link.
  - `amuwa_demo_rescheduled`: the same variables, "has been moved to".
  - `amuwa_demo_cancelled`: `{{1}}` lead name, `{{2}}` the old date and time, `{{3}}` BA name.
- Times are written in the lead's time zone, Asia/Kolkata by default.

### 7.4 Screens (proposed)
- **Appointo (BA):**
  - the "Google Meet link" column and "Join Google Meet" use the generated link;
  - a "WhatsApp sent / delivered / read / failed" chip on the demo;
  - "Send again" for a failed message.
- **Telecaller Appointo and My Crocodial leads:** the same link and the WhatsApp status, read-only.
- The demo form's note "This page does not send invitations, create video meetings or send reminders" is replaced with what now happens.

### 7.5 Permissions
- Unchanged: whoever can see the demo sees its link and message status. Only the BA host and the people who can change the demo can use
  "Send again".
- The dispatch tables are server-only. The phone number is masked everywhere, as in the lead welcome message.

### 7.6 Failure handling
- Google down or not connected: the demo is saved; the link and the message wait; the existing worker retries.
- WhatsApp failure: retry after 10 and 30 minutes, then FAILED, visible on the demo with "Send again". A live attempt with no recorded result is
  marked FAILED and not repeated.
- Crocodial auto-booked demos (Scheduled statuses) follow the same path, because they create `ba_demos` rows too.

## 8. Rollout

1. Migration: the dispatch tables, settings, the `meeting_link_source` column, write-back and queue functions, and triggers. It is
   additive, safe to run twice, and the code works before it is run.
2. Owner: submit the three templates to Meta; once approved, tick "approved" and switch it on.
3. Test site first, with `AUTOMATION_TEST_RECIPIENTS` set to the team's own numbers, then live.
4. Each BA connects Google once. *Proposed:* a banner on the BA dashboard until they do.

## 9. Tests to write

- **SQL:**
  - the link is written back and never overwrites a manual link;
  - one message per kind and time;
  - cancel only after a sent booking;
  - skip reasons;
  - permission refusals: another BA, a Telecaller who is not the source, a client.
- **Server:** the payload has no empty parameters; test numbers only on staging.
- **Browser:** the link column, Join, the status chip, the "connect Google" state.
- **API:** the settings routes and "Send again".

## 10. Left to the builder

- The exact table and function names.
- Whether the write-back runs in the worker after `insertEvent` / `patchEvent`, or in a database function the worker calls.
- How the Google guest list is changed for demos only.

Check that Meetings for other sources still e-mail their guests.

## 11. Open, to confirm with the owner when building

- The final WhatsApp wording of the three templates.
- Whether the Telecaller should also get a notification when the lead's message fails.
