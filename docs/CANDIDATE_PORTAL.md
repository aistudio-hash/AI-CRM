# Candidate careers portal implementation plan

> Historical plan. Two things changed since it was written: work now branches from and merges into `staging`, not `main` (`AGENTS.md` §1),
> and the `/candidate` and `/careers` screens are no longer served on the CRM domain (`src/main.tsx`); the candidate API and the HR
> recruitment screens remain.

## Review and scope
Read root AGENTS.md and the recruitment/training, backend, authentication, storage and existing candidate-demo implementation. Implement on new codex branches from current main; additive migrations only. Ship separately reviewable increments with dependencies made explicit.

1. Foundation: verified candidate identity separate from staff/client membership; public published jobs, owned profile and PDF resume versions, immutable application snapshots linked to existing HR candidates. No existing HR records are claimed by email alone.
2. Assessments and recruitment: HR authoring/invitation, timed server-graded MCQ attempts, candidate applications and interview/status screens, audited HR decisions. Passing an assessment never grants staff access.
3. Joining/training: explicit offers and candidate responses, private requested documents, candidate enrollment linked to existing training evidence. No automatic staff account creation or employment confirmation.

## Data and permissions
New career_* tables keep applicant identity, postings, files and applications without changing existing meanings. hr_candidates remains the internal recruitment record. Sensitive tables have RLS and no authenticated writes: checked SECURITY DEFINER RPCs use empty search_path. Candidate identity always comes from auth.uid(), with verified email and no inferred HR-record ownership. HR uses existing private.hr_require_staff. Public users see only published non-expired job fields. Candidate DTOs never include internal notes or answer keys. Trainers retain existing day-scoped permissions.

## API and validation
Candidate routes bypass staff-profile authentication but use caller JWT/PostgREST and checked candidate RPCs. Normal staff routes keep their authentication. UI -> controller -> service/shared Zod -> repository -> RPC. Public jobs return paginated records. Files use existing storage drivers, database-generated paths, signed uploads, completion size/signature inspection and short-lived authorized downloads.

## Failures and compatibility
Unique application keys and immutable submission snapshots prevent duplicate applications and resume replacement changing history. Row locks and expected-version checks protect state changes. Explicit loading/empty/error states; absent migrations return actionable service-unavailable errors. No seeded production jobs or questions. Existing staff, client, financial, recruitment and training flows retain their functions and authorization. Candidate signup requests can opt out of staff-profile provisioning but cannot acquire staff privileges. Email changes do not transfer application ownership.

## Validation and rollout
Add database ownership, denied staff/client/other-candidate access, duplicate/retry, submission snapshots, assessment timing/scoring, transition and audit tests. Add API tests traversing Hono/PostgREST and browser tests for registration/forms/uploads/test resume. Run npm ci, typecheck, build, unit, db and api before each push; merge latest main and recheck. List each new migration per PR; run twice locally. Deploy migration before feature enablement; default old staff screens remain usable without it. Supabase must require verified email. Existing storage signing requires service credentials; candidate files stay private. Content-signature verification does not equal malware scanning; production document rollout needs an explicit scanning policy.

## Assessment and screen increment
Candidate UI uses a distinct `amuwa-candidate-session` auth storage key, preserving staff/client sessions. `/careers` is public; `/candidate` hosts the authenticated shell. Profiles, resume versions, application snapshots, timed assessments and interviews have real loading/empty/error states. HR Recruitment gains a Candidate portal tab for job publishing, immutable test authoring, invitations, application stages and interviews. The assessment timer uses a server timestamp plus monotonic elapsed time; SQL deadlines remain authoritative. Each answer is acknowledged before another change, with explicit retry/reload after a failed save. Answer keys and internal feedback are omitted from candidate DTOs. Initial interview outcomes are recorded by authorized HR staff on behalf of the panel; a dedicated interviewer dashboard remains a future extension.

## Joining, training and notifications increment
Offers are saved as drafts; only an HR Team Head/Department Head or Super Admin may release/withdraw them. A candidate accepts the exact released version. Declining and expiry remain separate from application rejection. Candidates may withdraw active recruitment applications; post-acceptance departures are handled by HR. Job-cycle reapplications reuse only an HR link previously established by that same authenticated applicant, never an email-only claim.

Requested joining documents reuse the verified private PDF upload/sealing path and are excluded from resume selection. HR records approval or a replacement reason; all requested documents must be approved before training enrollment. Enrollment uses `CANDIDATE:<application UUID>` and a nullable application link in the existing HR training tables, without making an employee/profile. The existing Training workspace records attendance and practical reports. Assign one separate online assessment for each training day; it becomes startable on/after that day. Final placement needs all three passed online assessments, all verified training days and the final practical pass. HR leadership explicitly approves; staff account creation remains the existing authorized employee provisioning workflow.

Portal Updates and application timelines expose only candidate-visible events (no draft offer work, answer keys, internal panel feedback or trainer remarks). Candidate email jobs are transactionally deduplicated by event. `CAREER_EMAIL_MODE=off` is the default; `dry_run` consumes pending jobs as DRY_RUN and `live` uses the existing configured email provider, with CC/BCC cleared. A global test-recipient filter disables this dispatcher rather than allowing other recipients through. Failed/ambiguous sends require manual operator review; they are not automatically resent. No WhatsApp sending is added. Existing cron dispatch performs expiry and upload cleanup even with candidate email disabled. Its twice-daily cadence is a safety net; deadlines are also enforced immediately on candidate reads/saves/submits.

## Deployment order and settings
Apply these files, in order, after all existing main migrations:
1. `20261220010000_candidate_careers_foundation.sql`
2. `20261220020000_candidate_assessments_workflow.sql`
3. `20261220030000_candidate_joining_training.sql`

Each script is rerunnable and uses no cross-statement temporary state. Deploy migrations before the corresponding code. Existing staff/client features do not require portal membership; older databases show an actionable migration-required error only when opening the new feature. `/candidate` replaces the old unlocked seeded trainee demo, while `/careers` serves public vacancies. Supabase Auth must enable email confirmation and permit `<app origin>/candidate` as a redirect URL. The portal uses the existing VITE_SUPABASE_URL/ANON_KEY and server service binding; candidate/staff browser sessions use different storage keys and candidate sign-out is local to its session.

Supabase Storage gets a private `career-resumes` bucket limited to PDFs/10 MB. R2 installations use the existing driver/configuration and must permit direct browser PUT from the application origin through bucket CORS. Completion checks size/signature and copies to a new sealed object; original upload URLs can never modify the sealed object. The dispatcher removes temporary copies and expired reservations after successful storage deletion. A PDF signature check is not a malware scan; enable a document-scanning service before accepting sensitive documents in a production rollout that requires malware screening. No scanner or external AI service is silently installed or represented as available.

The initial release uses HR-managed panel scheduling/outcome capture; a dedicated interviewer self-service dashboard, calendar-provider sync, AI resume ranking, video proctoring and automatic staff activation are not included. HR interview outcomes explicitly record the HR actor and remain internal. Assessment results are immediately visible to their owner; selection remains a separate HR decision. These choices keep the candidate journey operational without changing existing employee or financial authorization.

## Job catalogue increment

Migration `20261226000200_career_job_catalogue.sql` (additive, safe to run twice). Run it after the three migrations above.

**What a candidate sees of a job.** `career_postings` gains a stable `code` (`JOB-0001`, assigned once, never changes), `team`, `work_mode` (`REMOTE` / `HYBRID` / `ONSITE`), `salary_text` (free text, e.g. "Competitive"), `responsibilities` and `benefits` (one item per line) and `published_at` (the first time the job went live; unpublishing and republishing keeps it). Existing jobs are given a code in creation order and a published date from when they were created. HR enters the new fields in Recruitment → Candidate portal → job form; all are optional, and an older form that does not send them leaves them unchanged (sending an empty value clears just that field).

**Public API** (no sign-in, rate limits as for the other public route):

| Route | What |
| --- | --- |
| `GET /careers/jobs?page&search&team&mode&location` | open jobs, 20 per page, newest first. `search` matches title, code, team and location and treats `%` / `_` literally. `team` and `location` are case-insensitive exact matches, `mode` is `REMOTE`/`HYBRID`/`ONSITE`. Returns `{ items, total, facets }`; `facets` lists the teams, locations and work modes of **all** open jobs with counts (so filter chips stay complete while a filter is active). |
| `GET /careers/jobs/:id` | one open job. An unpublished, closed or expired job is `404` — it does not reveal that it exists. |

Both return the same job shape (`CareerJob` in `shared/contracts.ts`): id, code, title, description, location, employment type, close date, published date, team, work mode, pay, responsibilities, benefits, **and the vacancy's skills, qualifications and experience**. Those last three were not public before; they are the candidate-facing requirements of the vacancy, so HR should not put internal notes in them (the form says so). Nothing else from the vacancy — responsible recruiter, number of openings, status note, approval, required steps — is ever public. The shape is built in one place (`private.career_job_public`).

**Compatibility.** `career_jobs(page, search)` keeps working (the new arguments have defaults), and the API only sends a filter when one is set, so the plain list works on a database that has not had this migration yet. The single-job route and the HR fields need the migration. The anonymous-callable function list in `supabase/tests/security_test.sql` now includes `career_job`: that is the one deliberate widening of what signed-out visitors can call.

**Tests.** `supabase/tests/careers_catalogue_test.sql` (codes, published date, filters, facets, literal search, public shape, single read, HR validation and permissions), unit checks in `careers_validation.test.ts`, and a block at the end of `api_integration.test.ts`.

## Removed from the CRM domain (November 2026)

The candidate portal (`/candidate`) and the public careers pages (`/careers`) are no longer served by the CRM web app (for example
`https://crm.amuwacorporation.com/candidate`). Both addresses, and old links to them, now open the CRM's own home page. The candidate
screens (`src/candidate/*` except `parts.tsx`, which the HR screens share) and their browser test were deleted.

Not changed: the database (`career_*` tables and functions), the API (`/api/v1/careers/*`, `/api/v1/candidate/*`) and its tests, and the HR
Recruitment screens (jobs, tests, applications, interviews, offers, joining). A candidate portal on a separate domain can keep using the API.
The HR "Open public careers page" button appears only when `VITE_CAREERS_URL` is set to that site's address. If the portal is moved to its
own domain, add that domain's `/candidate` address to the Supabase Auth redirect URLs and add it to `API_ALLOWED_ORIGINS` for the API.

## Registration without verification

Candidates register and are signed in at once: no verification e-mail, OTP or approval. See [CANDIDATE_REGISTRATION.md](CANDIDATE_REGISTRATION.md) for the endpoint, the migration (`20261229000100_candidate_direct_registration`), the removed gates and the security trade-offs.

## Fix: dashboard "We hit a snag" for every candidate (migration `20261229000200_fix_career_documents_list`)

`public.career_documents()` (the list of joining documents HR requested, loaded by the candidate dashboard on every visit) referred to table aliases that did
not exist in its list branch since it was first written, so PostgreSQL answered `42P01 missing FROM-clause entry for table "appl"`. The API reports `42P01` as
"This feature needs a database update that has not been applied yet" (503), so the whole dashboard failed for every candidate, with or without a verified e-mail,
and the message pointed at the wrong cause. The migration corrects only that list branch (the upload branch and the grants are unchanged) and is safe to run twice.
`supabase/tests/careers_test.sql` now lists documents for a candidate with none, with one, and for another candidate.

## Waiting candidate e-mails go out every 5 minutes (23 Dec 2026)

`runCareerMailDispatch` (`server/automations/careerDispatcher.ts`) sends the waiting candidate e-mails, at most 10 a run. The twice-daily
dispatch still calls it, and now the 5-minute run (`/internal/attendance/reminders`) does too, last, so it never delays the attendance
reminders. While `CAREER_EMAIL_MODE` is off it makes no database call. Two runs at once cannot take the same e-mail (`career_mail_claim` locks
the rows it takes; it takes them by id, which is random, so not oldest first). A failed send is not retried automatically, as before.

## Candidate e-mails say what happened (23 Dec 2026)

Asked in the hiring meeting: a candidate should be told what happened, not only that "there is an update". `careerMailContent`
(`server/automations/careerDispatcher.ts`) now has its own words for each career event that is e-mailed: application received, online test sent,
status changed, interview booked or changed, document asked for or reviewed, offer updated, training set up, training test ready, placement
approved. Each says what happened and what to do, links to the right page of the careers website when `CAREERS_SITE_URL` is set (otherwise it
asks to sign in), is signed "HR Recruitment Team, Amuwa Corporation" and says it was sent automatically. No result, score, reason or date
is put in any message (the first name and the role are, since `20270606000200`): those are read in the portal after signing in. An event without its own words keeps the general note; the talent pool
alert is unchanged. No migration for the words: the mail job already carries the event kind. Tests: `supabase/tests/talent_pool_mail.test.ts`.

## An e-mail for every step (23 Dec 2026)

Migration `20270606000200_career_step_emails.sql` completes the list, so a candidate is told by e-mail from sign-up and the first screening to the decision:

| Step | E-mail | Event |
| --- | --- | --- |
| Signed up | Welcome to Amuwa Careers (once per account, on the first signed-in request) | `CAREER_WELCOME` (not shown in the portal's updates) |
| Applied | We have received your application | `CAREER_APPLICATION_SUBMITTED` |
| Screening started, or resumed | Your application is being reviewed | `CAREER_STAGE_CHANGED` / `SCREENING` |
| HR call planned | We will call you, with the day and time (migration `20270608000300`) | `CAREER_CALL_SCHEDULED` |
| Put on hold | Your application is on hold | `CAREER_STAGE_CHANGED` / `ON_HOLD` |
| Online test | You have an online test to take; We have received your online test | `CAREER_TEST_INVITED`, `CAREER_TEST_SUBMITTED` |
| Voice test | You have a voice test to record; We have received your voice recording | `CAREER_VOICE_TEST_REQUESTED`, `CAREER_VOICE_TEST_SUBMITTED` |
| Interview | Please confirm a time; booked; cancelled; thank you for attending | `CAREER_INTERVIEW_UPDATED` / its status |
| Selected or not selected | the decision letter, never a second e-mail | `recruitment_decision_emails` ([HR_RECRUITER.md](HR_RECRUITER.md)) |
| Offer, documents, training, placement | as before | |

`career_mail_claim` returns the stage or interview status as `step`, the candidate's `name` and the `role` applied for; `careerMailContent` uses the
words of `KIND:STEP`, then of `KIND`, greets by first name and names the role. The name is typed at sign-up with an unverified address, so only a
plain first name is ever used (`greeting`); anything else becomes "Dear candidate". Results,
scores, reasons and notes are still never put in an e-mail. A planned call and an interview name their day and time, in the subject too:
Gmail shows two e-mails with the same subject as one conversation. Since 23 Dec 2026 they are sent
right after the change (`careerMailQuietly` in `server/app.ts`); the 5-minute run is the safety net.

## Candidate and partner e-mails are no-reply (23 Dec 2026)
Owner decision: these e-mails go out from the no-reply address (the live Worker's `EMAIL_FROM`, or `EMAIL_FROM_CAREERS`), and a person who needs
to reach the company uses the phone number and the e-mail address on the careers website. So every candidate and partner e-mail ends with
"Please do not reply to this e-mail ..." and a link to `<CAREERS_SITE_URL>/company` (`noReplyNote`, `server/automations/careerDispatcher.ts`), and
its Reply-To is its own sender (`careersReplyTo`), not the general `EMAIL_REPLY_TO` (the client team's inbox). `EMAIL_REPLY_TO_CAREERS` can still
name an inbox on purpose. Not changed: the selection and rejection letters, whose fixed wording ends with "Questions? Write to ..." (`HR_REPLY_TO`).
Code only, no migration.

