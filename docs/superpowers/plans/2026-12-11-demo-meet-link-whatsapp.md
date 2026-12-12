# Demo Google Meet link + WhatsApp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every online BA demo gets a real Google Meet link made on the presenting BA's own Google account, shown in Appointo, and sent to the lead on WhatsApp (booked / rescheduled / cancelled).

**Architecture:** Two pull requests into `staging`.
- **PR A: the Meet link on the BA's calendar.** A database change makes the BA the Google organiser of demo meetings. When a demo moves to another BA, the event moves to the new BA's calendar. The lead stops being a Google guest. The screens already show the link and get a "pending / connect Google" state.
- **PR B: WhatsApp.** A dispatch table and a queue modelled on the lead welcome message (`20270104000200_lead_assignment_whatsapp.sql`, `server/leads/whatsapp.ts`). It adds settings, "Send again", a status chip, and a failure notice to the BA and the Telecaller.

**Tech Stack:** PostgreSQL (Supabase, PostgREST RPC), Hono on a Cloudflare Worker, React 18 + Tailwind, Wabastore (Meta templates), Google Calendar API.

**Spec:** `docs/superpowers/specs/2026-12-10-demo-meet-link-whatsapp-design.md`. Where this plan differs from it, the plan wins; each difference is listed under "Corrections to the spec".

## Corrections to the spec (found in the code on `staging` `307dbac`)

1. **The organiser is the booker, not the BA.**
   - `private.mtg_organiser(m)` = `coalesce(google_owner_id, created_by, host_id)`. `ba_demos.created_by` is the person who booked, usually the Telecaller (`demo_book_core`, `20270426000100`).
   - So today a Telecaller-booked demo goes on the **Telecaller's** calendar, or nowhere when the Telecaller has not connected Google.
   - This is why Appointo shows "-". The screens already read the generated link: `coalesce(d.meeting_link, meetings.meet_link)` in `ba_lead_row`, `tc_demo_row` and `ba_rep_demo_json`.
2. **No write-back into `ba_demos.meeting_link`.** `mtg_mirror` turns any valid `meeting_link` into mode `ONLINE_LINK`. A copied link would then freeze: no new conference after a BA change, and no `meet_link` update. The generated link stays in `meetings.meet_link`, and the screens keep reading it from there. `meeting_link_source` is not needed.
3. **A BA change (`private.demo_rematch`, `ba_contact_reassign`) leaves the event on the old BA's calendar,** because `google_owner_id` is sticky. PR A moves it.
4. **The lead stops being a Google guest.** The CRM's own meeting e-mails to the lead (`meeting_mail_outbox`: reminders, HOST_CHANGED, RUNNING_LATE) are **kept**. For `ba_demo` meetings, `mailDecision` no longer skips them as "Google sent the invitation", because Google no longer does. *Default, to confirm with the owner:* a lead with an e-mail address gets the CRM e-mail and the WhatsApp message.

## Global Constraints

- Migrations: timestamp later than every file on `staging` and `main`. Today the latest is `20270427000200`; use `20270428000100` (PR A) and `20270428000200` (PR B), and check again before pushing.
- Migrations are idempotent, run as one pasted script, use no temp tables, and use `security definer` + `set search_path = ''`. Revoke from `public, anon` and grant to `authenticated` (or to `service_role` only for worker RPCs). Errors are `'FORBIDDEN: …' / 'VALIDATION_ERROR: …' / 'NOT_FOUND: …'`.
- The code must work before its migration runs. A missing RPC is treated as "nothing to do", never as an error to the user.
- No real messages from tests. `AUTOMATION_MODE_DEMO_WHATSAPP` = `off | dry_run | live`, default `dry_run` (falls back to `AUTOMATION_MODE`). `AUTOMATION_TEST_RECIPIENTS` is enforced by `WabastoreClient.post`.
- Template names: `amuwa_demo_booked`, `amuwa_demo_rescheduled`, `amuwa_demo_cancelled`. Category Utility, language `en`.
- Template wording (approved by the owner on 11 Dec 2026):
  - booked: `Hi {{1}}, your demo is booked for {{2}} at {{3}} with {{4}}. Join here: {{5}}`
  - rescheduled: `Hi {{1}}, your demo has been moved to {{2}} at {{3}} with {{4}}. Join here: {{5}}`
  - cancelled: `Hi {{1}}, your demo on {{2}} with {{3}} has been cancelled.`
  - Variables: booked/rescheduled `{{1}}` lead name, `{{2}}` date (`DD Mon YYYY`), `{{3}}` time (`HH12:MI AM`), `{{4}}` BA name, `{{5}}` Meet link. Cancelled `{{1}}` lead name, `{{2}}` old date and time (`DD Mon YYYY, HH12:MI AM`), `{{3}}` BA name.
  - Times are in `ba_demos.client_timezone`, else `Asia/Kolkata`.
- A failed message notifies the BA host **and** the Telecaller (owner, 11 Dec 2026). The Telecaller is `private.ba_contact_telecaller(c)` and also `ba_demos.booked_by`, when either is not the BA.
- Never make a Sales Executive or a Telecaller the presenter. Allocation, booking and permissions are unchanged.
- Keep both sides in the hot files (`shared/validation.ts`, `shared/contracts.ts`, `server/routes.ts`, `server/controllers/index.ts`, `supabase/tests/run.sh`, `run-unit.sh`, `api_integration.test.ts`).

## Review Focus

1. **A demo is moved to another BA at the same time.** The old event leaves the old BA's calendar *without* Google e-mailing anyone (`sendUpdates=none`). The new BA's calendar gets a new link. The lead gets one RESCHEDULED message with the new BA and link. (Tests in Task A1 and B1.)
2. **A demo is booked while the BA is not connected, then the BA connects.** Nothing is sent until the link exists. Then exactly one BOOKED message goes, with the current time, even if the demo was moved meanwhile. (Task B1.)
3. **Cancelled after a test-mode-only message.** In `dry_run`, a DRY_RUN announce counts as sent, so the cancel is exercised. In `live`, only ACCEPTED/DELIVERED/READ count. (Task B1.)
4. **Demos already on a Telecaller's calendar when PR A's migration runs.** Future SCHEDULED ones are moved to the BA (stale event deleted quietly). Past and completed ones are left alone. (Task A1.)
5. **A demo with a hand-typed link.** The typed link is used for the screens and the message; Google does not replace it. (Task B1: the message uses `coalesce(ba_demos.meeting_link, meetings.meet_link)`.)

---

## PR A: Meet link on the BA's own calendar

Branch: `claude/demo-meet-whatsapp` (this branch; the spec commit is already on it). PR title: "Appointo: demo Meet link on the BA's own Google calendar".

### Task A1: Database: the BA organises demo meetings, and a BA change moves the event

**Files:**
- Create: `supabase/migrations/20270428000100_demo_meet_on_ba_calendar.sql`
- Create: `supabase/tests/demo_meet_organiser_test.sql`
- Modify: `supabase/tests/run.sh` (one line)

**Interfaces:**
- Produces:
  - `private.mtg_organiser(m public.meetings) returns uuid`: for `source_type = 'ba_demo'` it is `coalesce(m.google_owner_id, m.host_id)`; otherwise unchanged. A plain CASE with no lookups.
  - Table `public.meeting_stale_events (id bigserial pk, meeting_id uuid, owner_id uuid not null, calendar_id text not null, event_id text not null, created_at timestamptz default now(), done_at timestamptz, attempts int default 0, error text)`. RLS on, no grants.
  - `public.mtg_stale_claim(p_limit int default 20) returns jsonb`: `[{id, ownerId, calendarId, eventId}]` (service_role only).
  - `public.mtg_stale_done(p_id bigint, p_ok boolean, p_error text default null) returns void` (service_role only). After 5 failures the row is given up (done with error).

- [ ] **Step 1: Write the failing SQL test** `demo_meet_organiser_test.sql`, in the style of the existing `supabase/tests/*_test.sql` (fixtures: a BA, a Telecaller, a lead, `ba_contacts`; both Google connections inserted directly as `CONNECTED`). Assertions:
  - a demo inserted with `created_by` = the Telecaller and `assigned_to` = the BA → `private.mtg_organiser(meeting)` = the BA, and `google_sync_status = 'PENDING'` (the BA is connected; the Telecaller is not even needed);
  - BA not connected, Telecaller connected → `NOT_CONNECTED`;
  - a non-demo meeting with a creator ≠ host still returns the creator (unchanged behaviour);
  - simulate a synced demo (`google_event_id='ev1'`, `google_calendar_id='primary'`, `google_owner_id`=BA1), then `update ba_demos set assigned_to = BA2` → one `meeting_stale_events` row `(BA1,'primary','ev1')`. The meeting has `google_event_id`, `google_calendar_id`, `google_owner_id` null, `google_sync_status='PENDING'` and `meet_link` null;
  - `mtg_connection_saved(BA)` re-queues a NOT_CONNECTED future demo hosted by the BA but created by the Telecaller;
  - running the migration file a second time changes nothing (row counts equal).
- [ ] **Step 2: Run it and see it fail:** `bash supabase/tests/run.sh demo_meet_organiser_test.sql` (see `docs/engineering/TESTING_GUIDE.md` §2 for the throw-away PostgreSQL). Expected: FAIL, `meeting_stale_events` does not exist.
- [ ] **Step 3: Write the migration.** Start from the latest definitions (all in `20270113000100_meetings_creator_organiser.sql`; grep again).
  - Redefine `mtg_organiser`.
  - In `tg_meetings_touch` and `mtg_connection_saved`, replace the inline `coalesce(google_owner_id, created_by, host_id)` with `private.mtg_organiser(new)` / `private.mtg_organiser(m)`. Keep the rest of the bodies verbatim.
  - The move goes in `tg_meetings_touch` (it is BEFORE UPDATE). It applies when `new.source_type = 'ba_demo'`, `new.host_id <> old.host_id`, `old.google_event_id` is not null and `old.google_owner_id` is distinct from `new.host_id`. It inserts the stale row and clears event, calendar, owner and `meet_link`. For demos with a typed link (`mode = 'ONLINE_LINK'`) it keeps `meet_link`.
  - A one-off `do $$` block: for `ba_demo` meetings with `status='SCHEDULED'`, `starts_at > now()` and `google_owner_id` set and ≠ `host_id`, stale-row the event and clear it the same way. This is idempotent because the cleared rows no longer match.
- [ ] **Step 4: Run the test:** same command. Expected: PASS. Also run the existing meetings SQL tests (`grep -l mtg_ supabase/tests/*_test.sql`); expected PASS.
- [ ] **Step 5: Commit:** `git commit -m "Demos: the BA organises the Google event; a BA change moves it"`.

### Task A2: Worker: delete stale events quietly; keep the lead off the Google guest list

**Files:**
- Modify: `server/meetings/google.ts` (`deleteEvent` gets `opts?: { notify?: boolean }`; `eventBody` drops guests without `profileId` when `m.sourceType === 'ba_demo'`; add `sourceType?: string | null` to `CalendarMeeting`)
- Modify: `server/meetings/worker.ts`:
  - stale sweep before the sync claim: `mtg_stale_claim`, `deleteEvent(..., { notify: false })`, then `mtg_stale_done`. If the RPC is missing (migration not run), skip;
  - in `mailDecision`, return `SEND`, not `SKIP`, for an external guest of a `ba_demo` meeting.
- Modify: `server/meetings/mail.ts` only if the claimed mail's `meeting` lacks `sourceType` (`mtg_json` already returns it).
- Test: `supabase/tests/meetings_google.test.ts`. If no unit test covers `eventBody` / `mailDecision`, find it with `grep -ln "eventBody\|mailDecision" supabase/tests`; else create `demo_meet_google.test.ts` and add it to `run-unit.sh`.

**Interfaces:**
- Consumes: `mtg_stale_claim`, `mtg_stale_done` (A1).
- Produces: `deleteEvent(token, calendarId, eventId, f?, opts?)`, keeping old call sites unchanged.

- [ ] **Step 1: Write the failing unit tests:**
  - `eventBody({...demo, sourceType:'ba_demo', attendees:[{email:'lead@x.com', profileId:null,...},{email:'tl@amuwa.com', profileId:'p1',...}]}, url, true).attendees` deep-equals `[{email:'tl@amuwa.com'}]` (with `displayName` if given). The same meeting with `sourceType: null` keeps both;
  - the conference request is still present for `ba_demo`;
  - `mailDecision` for an external guest (`toProfileId: null`), kind `CONFIRMED`, `googleSyncStatus: 'SYNCED'`, `sourceType: 'ba_demo'` → `'SEND'`; the same with `sourceType: null` → `'SKIP'`;
  - `deleteEvent` with `{ notify: false }` calls a URL containing `sendUpdates=none`, even when `isStaging()` is false.
- [ ] **Step 2: Run:** `npx tsx supabase/tests/<file>.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes listed under Files.
- [ ] **Step 4: Run the test plus `npm run typecheck`.** Expected: PASS, no type errors.
- [ ] **Step 5: Commit:** `git commit -m "Meetings worker: demos keep the lead off Google; stale events removed quietly"`.

### Task A3: Run the Google sync right after a demo changes

**Files:**
- Modify: `server/app.ts`: next to the `assignsLeads` kick (line ~800), add `if (changesDemos(method, path)) await afterResponse(c, meetingsQuietly())`.
- Create: `server/meetings/demoKick.ts` exporting `changesDemos(method: string, path: string): boolean`.
- Test: `supabase/tests/demo_kick.test.ts`, added to `run-unit.sh`.

**Interfaces:**
- Produces: `changesDemos`. PR B extends what the kick runs.

- [ ] **Step 1: Failing test.**
  - `changesDemos` returns true for POST/PATCH on these routes (take the exact paths from `server/routes.ts`; grep `demo_book`, `ba_demo_save`, `ba_demo_status_set`, `ba_contact_reassign`, `telecaller_lead_demo_required`, `croc_lead_demo_required`):
    - the demo book routes;
    - BA demo save and status set;
    - contact reassign;
    - demo hand-back.
  - It returns false for GET and for `/meetings/...`, which already kick.
- [ ] **Step 2: Run** `npx tsx supabase/tests/demo_kick.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with a `RegExp[]` list, like `KICK_PATHS` in `server/leads/whatsapp.ts`.
- [ ] **Step 4: Run** the test and typecheck. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task A4: Screens: "Meet link pending" and "connect Google"

**Files:**
- Modify: `src/components/business-associate/AssignedLeadsPage.tsx`: the link cell and the Actions menu. Today they show "-" when a live online demo has no `meetingLink`.
- Modify: `src/components/demo-pipeline/MyAppointmentsPage.tsx` (Telecaller) and the demo list in `src/components/crocodial/CrocodialLeads.tsx`.
- Modify: the demo form note "This page does not send invitations, create video meetings or send reminders". Find it with `grep -rn "does not send invitations" src`.
- Modify: `src/components/business-associate/BusinessAssociateDashboard.tsx`: a banner when the BA's Google is not connected, with a button to Meetings → "Google, hours & booking links". Read the connection status through the existing Meetings API (grep `google_calendar_connections` / `connection` in `src/components/meetings/`); add no new route.
- Test: `supabase/tests/ui_demo_meet_link.test.mjs` (pattern: `ui_ba_actions_menu.test.mjs`), added to `run-unit.sh`.

- [ ] **Step 1: Failing browser test.**
  - A live online demo with no link shows "Meet link pending" to the Telecaller. To the BA it shows "No Meet link yet: connect Google" when not connected, and "Meet link pending" when connected.
  - A demo with a link shows "Join Google Meet" with that `href`.
  - An `IN_PERSON` demo shows "In person", never "pending".
  - The banner is shown when not connected and hidden when connected.
- [ ] **Step 2: `npm run build`, then run** `node supabase/tests/ui_demo_meet_link.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The note now says: "Online demos get a Google Meet link on the presenting Business Associate's Google Calendar. The client gets it on WhatsApp once that is switched on."
- [ ] **Step 4: `npm run build`, then run the test and `ui_ba_actions_menu.test.mjs`.** Expected: PASS.
- [ ] **Step 5: Commit, then open PR A.**
  - Docs: add a "Demo Meet link" section to `docs/MEETINGS_GOOGLE_CALENDAR.md` and `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md`.
  - Run all of AGENTS.md §6 that the paths reach: typecheck, build, test:unit, test:db, test:api, test:worker.
  - `git merge origin/staging`, push, and open the PR into `staging`. It lists migration `20270428000100_demo_meet_on_ba_calendar.sql`.
  - **Ask the owner before merging.**

---

## PR B: WhatsApp to the lead

Branch: `claude/demo-whatsapp`, from `staging` **after PR A is merged**. PR title: "Appointo: send the demo Meet link to the lead on WhatsApp".

### Task B1: Database: settings, dispatches, queue, claim/finish, failure notice

**Files:**
- Create: `supabase/migrations/20270428000200_demo_whatsapp.sql`
- Create: `supabase/tests/demo_whatsapp_test.sql`, added to `run.sh`

**Interfaces:**
- Tables (RLS on, no grants; server-only):
  - `demo_whatsapp_settings` (single row `id = 1`: `enabled bool default false`, and for each of `booked`, `rescheduled`, `cancelled` a `<k>_template text`, `<k>_language text default 'en'`, `<k>_approved bool default false`). The fresh row is filled with the three names, off and not approved.
  - `demo_whatsapp_dispatches`:
    - columns `id uuid`, `demo_id uuid`, `intent text check in ('ANNOUNCE','CANCEL')`, `kind text` (null until claimed: `BOOKED`, `RESCHEDULED`, `CANCELLED`), `starts_at timestamptz`, `meet_link text`, `dedupe_key text unique`, `status text` (`PENDING`, `PROCESSING`, `DRY_RUN`, `ACCEPTED`, `DELIVERED`, `READ`, `RETRY`, `FAILED`, `SKIPPED`, `SUPERSEDED`), `attempts int`, `next_attempt_at`, `to_phone text`, `detail text`, `provider_ref text`, `created_at`, `updated_at`;
    - index on `(status, next_attempt_at)`.
- Dedupe key: `DEMOWA|<demo id>|<intent>|<starts_at epoch>|<md5(link or '')>`. A BA change at the same time therefore makes a new row.
- Functions:
  - `private.demo_wa_queue(p_demo uuid)`:
    - called by `AFTER INSERT OR UPDATE OF status, starts_at, assigned_to, mode, meeting_link ON ba_demos`, and by `AFTER UPDATE OF meet_link ON meetings WHEN (new.source_type = 'ba_demo')`;
    - never raises; failures become warnings;
    - does nothing when settings are off or the demo is `IN_PERSON`;
    - for a live online demo with a link: marks older PENDING/RETRY announces of the demo `SUPERSEDED` and inserts an ANNOUNCE (`on conflict do nothing`);
    - when cancelled: inserts a CANCEL keyed on the old `starts_at`, and supersedes pending announces.
  - `public.demo_whatsapp_claim(p_limit int, p_mode text) returns jsonb` (service_role):
    - marks live PROCESSING rows older than 10 minutes as FAILED "not recorded";
    - claims due PENDING/RETRY rows and resolves `kind` now. An ANNOUNCE is BOOKED when no earlier announce for the demo is "sent", else RESCHEDULED. "Sent" is ACCEPTED/DELIVERED/READ, plus DRY_RUN when `p_mode = 'dry_run'`.
    - A CANCEL with no sent announce becomes SKIPPED "the lead was never told about this demo".
    - SKIPPED reasons, decided here:
      - no valid Indian mobile (`private` phone normaliser used by `lead_whatsapp_claim`: reuse it);
      - the demo has started (`starts_at <= now()`) for an announce;
      - an ANNOUNCE whose demo no longer has a link waits (stays PENDING) until `starts_at`, then becomes SKIPPED "no Meet link".
    - Returns the job shape in Task B2.
  - `public.demo_whatsapp_finish(p_dispatch uuid, p_outcome text, p_detail text, p_response_code int, p_ref text) returns jsonb` (service_role):
    - RETRY after 10, then 30 minutes; FAILED after 3 attempts;
    - on FAILED, `private.notify_once(...)` of kind `DEMO_WHATSAPP_FAILED` to the BA (`ba_demos.assigned_to`), to `private.ba_contact_telecaller(c)` and to `booked_by`, each when not null and deduped. Title: "WhatsApp to <lead> failed"; body: the detail;
    - writes the audit `DEMO_WHATSAPP_<STATUS>`.
  - `public.demo_whatsapp_status_update(p_ref text, p_status text, p_detail text) returns jsonb` (service_role): matches `provider_ref` or `'demo-whatsapp:' || id`.
  - `public.demo_whatsapp_for_demo(p_demo uuid) returns jsonb` (authenticated): the latest non-SUPERSEDED row `{status, kind, detail, at, canRetry}`, phone masked. FORBIDDEN unless the caller can see the demo; reuse the check `ba_demo_save` / `demo_can_manage` use for viewing (read the latest definition).
  - `public.demo_whatsapp_retry(p_demo uuid) returns jsonb` (authenticated): only the BA host or someone `private.demo_can_manage` allows. It re-queues the latest FAILED/SKIPPED/DRY_RUN row as a new PENDING row (new key suffix `|retry<n>`).
  - `public.demo_whatsapp_settings_get() / _save(p jsonb)` (authenticated): Super Admin and Sales Department Head only (copy the check in `lead_whatsapp_settings_save`). Changing a template's name or language clears its `approved`. Writes the audit `DEMO_WHATSAPP_SETTINGS_CHANGED`.

- [ ] **Step 1: Failing SQL test.** One assertion per line below:
  - settings off → booking queues nothing;
  - on, online demo, link set on `meetings.meet_link` → exactly one PENDING ANNOUNCE; updating the same row again → still one;
  - before a link exists → nothing queued; the link arrives → one ANNOUNCE; claim → kind BOOKED;
  - moved twice before the claim → only the latest is PENDING, the older is SUPERSEDED; claim → BOOKED with the latest time;
  - after a sent (ACCEPTED) BOOKED, a time change → a new ANNOUNCE; claim → RESCHEDULED;
  - BA change at the same time with a new link → a new ANNOUNCE (different md5) → RESCHEDULED;
  - cancel after a sent announce → CANCEL claimed as CANCELLED; cancel with none sent → SKIPPED; in `dry_run` mode with a DRY_RUN announce → CANCELLED;
  - `IN_PERSON` → nothing; lead without a valid number → SKIPPED with the reason;
  - finish RETRY ×3 → FAILED and one `DEMO_WHATSAPP_FAILED` notification each to the BA and the Telecaller (none twice);
  - `demo_whatsapp_for_demo` as another BA → FORBIDDEN; as a client role → FORBIDDEN; as the source Telecaller → row;
  - `demo_whatsapp_retry` as the Telecaller (not a manager of the demo) → FORBIDDEN; as the BA → new PENDING;
  - `demo_whatsapp_settings_save` as a BA → FORBIDDEN;
  - the migration run twice → same counts.
- [ ] **Step 2: Run** `bash supabase/tests/run.sh demo_whatsapp_test.sql`. Expected: FAIL.
- [ ] **Step 3: Write the migration**, following `20270104000200_lead_assignment_whatsapp.sql` for the structure, grants and audit calls.
- [ ] **Step 4: Run** the test, `lead_whatsapp_test.sql` and `demo_meet_organiser_test.sql`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task B2: Server sender

**Files:**
- Create: `server/demos/whatsapp.ts`
- Modify: `server/app.ts`:
  - the dispatch run gets `const demoWhatsApp = await runDemoWhatsApp().catch(...)` next to `leadWhatsApp`, and it is added to the run's result;
  - the delivery-report router: when `ref.startsWith('demo-whatsapp:')`, or neither invoice nor lead matched, try `applyDemoDeliveryReport`;
  - the A3 kick becomes `meetingsQuietly().then(demoWhatsAppQuietly)`.
- Test: `supabase/tests/demo_whatsapp.test.ts` (pattern: `lead_whatsapp.test.ts`), added to `run-unit.sh`.

**Interfaces:**
- `export type DemoWhatsAppMode = 'off' | 'dry_run' | 'live'`
- `demoWhatsAppMode(env?)`
- `demoWhatsAppDelivery(env?)`: `{ mode, ready, note }`
- `interface DemoWhatsAppJob { id; attempts; demoId; kind: 'BOOKED'|'RESCHEDULED'|'CANCELLED'; leadName: string|null; baName: string|null; startsAt: string; timezone: string; meetLink: string|null; to: string; template: { name: string|null; language: string; approved: boolean } }`
- `demoWhatsAppParameters(job): string[]`, in the order of the Global Constraints, never empty: lead name → `there`, BA name → `our team`.
- `demoWhatsAppPayload(job)`: `{ reference: 'demo-whatsapp:<id>', to, template, language, parameters }`
- `runDemoWhatsApp(opts)`: `DemoWhatsAppRunSummary`, never throws
- `demoWhatsAppQuietly()`: limit 3, 5 s
- `applyDemoDeliveryReport(ref, status, detail, db?)`

- [ ] **Step 1: Failing tests.**
  - The parameters for BOOKED at `2026-12-15T09:30:00Z` in `Asia/Kolkata` are `['Ravi', '15 Dec 2026', '03:00 PM', 'Priya', 'https://meet.google.com/abc-defg-hij']`.
  - CANCELLED gives `['Ravi', '15 Dec 2026, 03:00 PM', 'Priya']`.
  - A null lead name gives `there`. No parameter is ever empty.
  - The mode defaults to `dry_run`.
  - A run in `dry_run` with a fake db never calls the sender. A `live` job with `approved:false` is SKIPPED.
  - A live sender `RETRY` is passed to `demo_whatsapp_finish`.
  - A missing `demo_whatsapp_claim` RPC (PostgREST "function not found") returns a summary with a note, not an error.
- [ ] **Step 2: Run** `npx tsx supabase/tests/demo_whatsapp.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `WabastoreClient` and `wabastoreConfig` from `server/automations/subscriptionMessages.ts`. Format dates with `Intl.DateTimeFormat('en-GB', { timeZone })`.
- [ ] **Step 4: Run** the test, `lead_whatsapp.test.ts` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task B3: API: settings, demo status, Send again

**Files:**
- Modify: `shared/validation.ts` and `shared/contracts.ts` (one "Demo WhatsApp" block each), `server/routes.ts`, `server/controllers/index.ts`.
- Create: `server/services/DemoWhatsAppService.ts` and `server/repositories/DemoWhatsAppRepository.ts` (pattern: `LeadWhatsAppService.ts` and `LeadWhatsAppRepository.ts`).
- Test: a "demo WhatsApp" block in `supabase/tests/api_integration.test.ts`.

**Routes:**
| Route | Calls |
| --- | --- |
| `GET /sales/demo-whatsapp/settings` | `demo_whatsapp_settings_get`, plus `demoWhatsAppDelivery()` |
| `POST /sales/demo-whatsapp/settings` `{ enabled, booked:{templateName,templateLanguage,templateApproved}, rescheduled:{…}, cancelled:{…} }` | `demo_whatsapp_settings_save` |
| `GET /ba/demos/:id/whatsapp` | `demo_whatsapp_for_demo` |
| `POST /ba/demos/:id/whatsapp/retry` | `demo_whatsapp_retry`, then `demoWhatsAppQuietly()` after the response |

- [ ] **Step 1: Failing API checks.**
  - Super Admin GET → 200 with three templates.
  - BA POST settings → 403.
  - Another BA GET demo status → 403.
  - The host BA retry → 200.
  - An invalid UUID → 400.
- [ ] **Step 2: Run** `npm run test:api`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:api` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task B4: Screens: settings page, status chip, Send again

**Files:**
- Create: `src/components/demo-pipeline/DemoWhatsAppSettings.tsx` (pattern: `src/components/leads/LeadWhatsApp.tsx`). Its menu entries go next to "Lead Welcome WhatsApp" in the Super Admin Automations group and in the Sales Department Head menu. It shows the three template texts in a "Template submitted to Meta" box.
- Modify: `AssignedLeadsPage.tsx`: a chip "WhatsApp sent / delivered / read / failed / skipped / test run" in the Details row and the Actions menu, plus "Send again" for the host BA.
- Modify: `MyAppointmentsPage.tsx` and `CrocodialLeads.tsx`: the same chip, read-only.
- Test: `supabase/tests/ui_demo_whatsapp.test.mjs`, added to `run-unit.sh`.

- [ ] **Step 1: Failing browser test.**
  - The chip text for each status.
  - "Send again" is visible to the BA on FAILED and hidden for the Telecaller.
  - The settings page saves and shows "Test run" in `dry_run`.
  - The phone shows masked.
- [ ] **Step 2: Run** `npm run build`, then `node supabase/tests/ui_demo_whatsapp.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Show the loading, empty, error and forbidden states. Disable the button while saving.
- [ ] **Step 4: Run** the build and the test. Expected: PASS.
- [ ] **Step 5: Docs, checks, PR.**
  - Create `docs/DEMO_WHATSAPP.md`, with the three templates, the Meta sample values, the env, the routes, going live and the tests (structure of `docs/LEAD_WHATSAPP.md`).
  - Run all of AGENTS.md §6.
  - `git merge origin/staging`, push, and open the PR into `staging`. It lists migration `20270428000200_demo_whatsapp.sql`.
  - **Ask the owner before merging.**

## Rollout (owner)

1. Merge PR A, then run `20270428000100_demo_meet_on_ba_calendar.sql` on AI-CRM-STAGING.
2. Each BA connects Google once. Check that `GOOGLE_CLIENT_ID` and the other Google settings exist on the test site.
3. Merge PR B, then run `20270428000200_demo_whatsapp.sql`.
4. Submit the three templates to Meta through Wabastore. Once they are approved, tick "approved" and switch the feature on.
5. On the test site, set `AUTOMATION_TEST_RECIPIENTS` to the team's own numbers, then `AUTOMATION_MODE_DEMO_WHATSAPP=live`.
