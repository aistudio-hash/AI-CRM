# Standard Quotations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **The owner chose native execution (superpowers:executing-plans) and asked to start without a review stop.**

**Goal:** Every sales role except Telecaller, and the CEO, creates quotations in the one standard (Business Associate) format, sends them to the client, and sees them up the chain; discounted quotations need the CEO's approval before they can be finalised or sent.

**Architecture:** One table (`public.ba_quotations`) and one engine: the existing line calculation (`private.ba_quote_calc`), numbering (`ba_quotation_seq`), PDF (`server/ba/pdf.ts renderQuotationPdf`) and editor. The table gains a customer link, an owner, department / team, an approval state and sending / outcome fields. **Approval is enforced by a trigger on the table**, so both the existing BA functions and the new `quotation_*` functions obey it without the BA functions being rewritten. New `quotation_*` functions serve every other role (quotations linked to a lead / customer, not a BA contact). A shared server service renders, stores and e-mails the PDF. The BA editor becomes data-source agnostic and is reused on a new Quotations page.

**Tech Stack:** PostgreSQL / Supabase (plpgsql, RLS), Hono API (`server/`), React + Vite + Tailwind, pdf-lib, the CRM's e-mail providers, SQL tests, API integration test, Playwright browser tests.

**Spec:** `docs/superpowers/specs/2026-11-29-standard-quotations-design.md` (approved; in PR #352 with the other designs).

## Global Constraints

- One migration: `supabase/migrations/20270315000100_standard_quotations.sql` (later than `20270314000100_incentives_support_custom.sql` in PR #352 and every migration on main). Safe to run twice, pasteable in the SQL editor, no temp tables, nothing deleted; existing BA quotations are back-filled, never rewritten.
- Roles that create: sales Team Member (any sales sub-role **except `TELECALLER`**), Team Lead, Department Head, Business Associate, CEO (Operations Head), MD (Super Admin). Telecaller → `FORBIDDEN`.
- Visibility (enforced in the database): own; Team Lead → `private.lead_sees(team, owner)`; Department Head → own department; CEO → departments in `department_operations_owner`; Super Admin → all.
- A quotation **needs approval** when any line has `discountPct > 0`, or a unit price below its `service_prices.unit_price`. Computed in the database, never sent by the browser.
- The **CEO owning the quotation's department** (or the MD) approves; nobody approves their own; the MD's own quotations need no approval; a CEO's own discounted quotation is approved by the MD.
- Any change to lines / GST after approval clears it (`approved_hash` ≠ current hash).
- Same number format as today (`QT-YYYY-NNNNN`, revisions `r1`, `r2`, …), same PDF.
- Existing per-service discount ceilings (`service_prices.max_discount_pct`, set by the Department Head) still apply: the CEO approves discounts within them.
- Errors as `VALIDATION_ERROR: / FORBIDDEN: / NOT_FOUND: / CONFLICT:`; audit every status change; lists paged (10 per page).
- Checks before every push: typecheck, build, test:unit, test:db, test:api (AGENTS.md §6).

## Review Focus

1. **A BA quotation with a discount** goes through the old BA "Generate PDF" path → refused until the CEO approves (trigger), with the same message as the new path. *(Task 1 test.)*
2. **Edit after approval** (one line's discount changed) → approval cleared, finalise refused until approved again; editing only the notes or payment terms keeps the approval. *(Task 1 test.)*
3. **Sending a quotation whose client has no e-mail** → clear `VALIDATION_ERROR: Add the client's e-mail …` and nothing marked sent; an e-mail provider failure → not marked sent, the error shown. *(Task 3 tests.)*
4. **Two people finalising / sending at once** → one PDF, one "sent" record (claim + row lock as in the BA path). *(Task 2 + Task 3 tests.)*
5. **A Team Lead's or Department Head's view of a BA quotation** (BA rows back-filled with customer, department, team) → visible to the right heads, not to another department. *(Task 1 test.)*

---

### Task 1: Schema, back-fill, approval trigger, visibility (migration part 1)

**Files:**
- Create: `supabase/migrations/20270315000100_standard_quotations.sql` (sections 1–2)
- Create: `supabase/tests/standard_quotations_test.sql`; add one line to `supabase/tests/run.sh` after the BA test line.

**Interfaces — produces:**
- `ba_quotations` columns: `customer_id uuid references customers(id)`, `owner_id uuid references profiles(id)`, `department_id uuid references departments(id)`, `team_id uuid references teams(id)`, `needs_approval boolean not null default false`, `approval_status text not null default 'NONE' check in ('NONE','PENDING','APPROVED','REJECTED')`, `approval_requested_at timestamptz`, `approved_by uuid`, `approved_at timestamptz`, `approval_note text ≤ 2000`, `approved_hash text`, `sent_at timestamptz`, `sent_by uuid`, `sent_channels text[]`, `sent_to text`, `outcome_at timestamptz`, `outcome_by uuid`, `outcome_note text ≤ 2000`; `contact_id` becomes nullable; check `customer_id is not null or contact_id is not null`.
- `status` check re-added as `ba_quotations_status_check`: `DRAFT, FINAL, SENT, ACCEPTED, REJECTED, EXPIRED`.
- Back-fill (idempotent): for rows with `contact_id`: `customer_id = ba_contacts.lead_id`, `owner_id = ba_contacts.assigned_to`, `department_id / team_id` from the contact; `needs_approval` recomputed.
- Indexes: `(department_id, created_at desc)`, `(owner_id, created_at desc)`, `(customer_id)`, `(approval_status) where approval_status = 'PENDING'`.
- `private.quotation_lines_hash(p_items jsonb, p_gst boolean) returns text` — md5 of the lines' serviceCode/quantity/unitPrice/discountPct/gstRate + gst flag.
- `private.quotation_needs_approval(p_items jsonb) returns boolean` — any line `discountPct > 0` or `unitPrice < service_prices.unit_price` (active price).
- Trigger `ba_quotations_standard` (BEFORE INSERT OR UPDATE) via `private.tg_quotation_standard()`:
  - fills `customer_id / owner_id / department_id / team_id` from the contact on insert when missing;
  - sets `needs_approval`; when the hash differs from `approved_hash` and `approval_status in ('PENDING','APPROVED')` → `approval_status = 'NONE'`, approval fields cleared;
  - on `status` DRAFT → FINAL: if `needs_approval` and not (`approval_status = 'APPROVED'` and `approved_hash` = current hash) and the owner is not the Super Admin → `raise exception 'VALIDATION_ERROR: This quotation has a discount: the CEO must approve it before it is finalised.'`.
- `private.quotation_visible(q public.ba_quotations) returns boolean` — the visibility rule (Global Constraints).
- `private.quotation_can_use_customer(p_customer uuid) returns boolean` — `private.can_access_customer(p_customer)` or the caller is an Operations Head owning the customer's department; Telecallers never.

- [ ] **Step 1: Failing tests** (own departments `sq`, `sq2` with a CEO each, a Sales head, a Sales Team Lead, a Sales member, a Telecaller, a BA; one active `service_prices` row at 10000 with `max_discount_pct` 20):
  - back-fill: an existing BA quotation (created through `ba_quotation_save` as the BA) has `customer_id`, `owner_id` = the BA, `department_id`.
  - `needs_approval`: a line at list price, 0 % → false; 10 % discount → true; price 9000 (< 10000) → true.
  - BA path: `ba_quotation_finalize_begin` / `_record` on the 10 %-discount draft → `VALIDATION_ERROR` "CEO must approve" (Review Focus 1).
  - approval then an edit of a line → `approval_status = 'NONE'`; an edit of `notes` only → approval kept (Review Focus 2) (approval set directly as owner in this task; the approve function comes in Task 2).
  - `quotation_visible` as: owner yes; Sales Team Lead of the team yes; Sales head of the department yes; CEO owning it yes; `sq2`'s CEO no (Review Focus 5); MD yes.
- [ ] **Step 2: Run** `supabase/tests/standard_quotations_test.sql` against the built test DB → FAIL (columns missing).
- [ ] **Step 3: Implement sections 1–2.**
- [ ] **Step 4: Run → PASS; the BA suite (`business_associate_test.sql`) still passes.**
- [ ] **Step 5: Commit** — `feat(quotations): one quotation table for every role; discount approval enforced by trigger`.

### Task 2: Quotation functions for every role (migration part 2)

**Files:** migration section 3; tests appended.

**Interfaces — produces** (security definer; JSON shape = `private.ba_quotation_full` + `{customerId, owner:{id,name}, department, needsApproval, approvalStatus, approvalNote, approvedBy, sentAt, sentTo, sentChannels, outcomeAt, outcomeNote}` via `private.quotation_full(q)`; client from `customers` when there is no contact):
- `quotation_list(p_filter jsonb, p_offset integer default 0, p_limit integer default 10) returns jsonb` → `{total, items}`; filter keys `status`, `approval` ('PENDING'), `ownerId`, `customerId`, `q` (number/client text); rows = `private.quotation_visible`.
- `quotation_get(p_id uuid)` (visible only, else `NOT_FOUND`).
- `quotation_save(p_id uuid, p_customer uuid, p_data jsonb)` — create (customer usable by caller, Telecaller refused) or update (owner only; DRAFT only); same `p_data` keys and validation as `ba_quotation_save` (reuse `private.ba_quote_calc`); numbering identical.
- `quotation_review(p_id)`, `quotation_revise(p_id)` — owner; same rules as the BA ones.
- `quotation_request_approval(p_id)` — owner; `needs_approval` must be true; DRAFT; sets PENDING; notifies the deciding CEO (owner's department's Operations Head; the MD when the owner is that CEO or the department has none).
- `quotation_decide(p_id, p_approve boolean, p_note text)` — Operations Head owning the department or Super Admin; never the owner; row lock; PENDING only else `CONFLICT`; reject needs a note; approve stores `approved_hash`; notify the owner; audit.
- `quotation_finalize_begin(p_id)` / `quotation_finalize_record(p_id, bucket, path, provider, ref, etag, size)` — owner; same checks/claim as the BA pair; expected path `'{department}/customers/{customer}/quotation-{number}-r{revision}.pdf'` in bucket `ba-documents`; sets `valid_until`.
- `quotation_file(p_id)` — visible readers; FINAL or later.
- `quotation_send_begin(p_id)` → `{quotation, to}` (owner; status FINAL or SENT; claim like finalize; `to` = customer e-mail, `VALIDATION_ERROR: Add the client's e-mail address to the lead first.` when none) and `quotation_mark_sent(p_id, p_channels text[], p_to text)` — status SENT, `sent_*`, audit, client activity note.
- `quotation_set_outcome(p_id, p_outcome text, p_note text)` — `ACCEPTED|REJECTED` from SENT; owner or anyone above them (visible and not a Team Member).
- `private.quotations_expire()` returns integer — SENT and `valid_until < office today` → EXPIRED.
- **The BA functions** `ba_quotations_list` / `ba_quotation_get` keep working; `ba_quotation_file` also accepts visible readers.

- [ ] **Step 1: Failing tests:** member creates for own lead; Telecaller `FORBIDDEN`; member of another team cannot use a lead they cannot see; numbering `QT-YYYY-` continues the BA sequence; request approval → CEO notified; member cannot decide; other CEO `FORBIDDEN`; CEO approves; second decide `CONFLICT`; CEO's own discounted quotation → only `sa` decides; finalize begin/record (path checked) → FINAL with `valid_until`; send_begin with no e-mail → `VALIDATION_ERROR`; send_begin twice at once → second `CONFLICT` (claim); mark_sent → SENT; outcome ACCEPTED; expire marks an old SENT as EXPIRED; list paging + filters; Team Lead / head / CEO lists contain the member's quotation, `sq2`'s CEO list does not.
- [ ] **Step 2: Run → FAIL.**  **Step 3: Implement section 3.**  **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(quotations): create, approve, finalise, send and track quotations from every sales role`.

### Task 3: Server — shared quotation service, PDF, e-mail

**Files:**
- Create: `server/quotations/mailer.ts` (`sendQuotationEmail(i: QuotationMailInput, settings?) → { outcome: 'SENT'|'NOT_SENT'|'FAILED'; detail: string; messageId: string|null; to: string|null }`, modelled on `server/invoices/mailer.ts`, subject `Quotation {number} from Amuwa Corporation`, the PDF attached).
- Create: `server/services/QuotationService.ts`, `server/repositories/QuotationRepository.ts`; routes in `server/routes.ts` next to the BA ones: `GET /quotations`, `POST /quotations`, `GET/PATCH /quotations/:id`, `POST /quotations/:id/ai|review|revise|request-approval|decide|finalize|send|outcome`, `GET /quotations/:id/file`.
- Modify: `shared/validation.ts` / `shared/contracts.ts` — one feature block each (`quotationListQuerySchema`, `quotationCreateSchema`, `quotationDecideSchema`, `quotationOutcomeSchema`, `quotationSendSchema`; `QuotationRow`, `QuotationDetail`).
- Modify: `server/app.ts` dispatch — call `private.quotations_expire()` via an rpc (add a public wrapper `quotations_expire_run()` granted to `service_role` only, in the migration).
- Test: API block in `supabase/tests/api_integration.test.ts` (one `{}` before the final console.log); unit `supabase/tests/quotation_mailer.test.ts`.

**Interfaces:**
- Consumes: Task 2 functions.
- Produces: the HTTP API above. `POST /quotations/:id/send` body `{ channels?: ('EMAIL'|'WHATSAPP')[] }` (default `['EMAIL']`; WHATSAPP only when the invoice WhatsApp channel is live, else ignored with a note) → `{ quotation, delivery: { email: outcome } }`; only a SENT e-mail calls `quotation_mark_sent`.

- [ ] **Step 1: Failing tests** — mailer unit: subject/to/attachment name `QT-2026-00012-r1.pdf`, NOT_SENT without a provider, FAILED on provider error (fake provider as in `ses_email` test). API: member create → approve as CEO → finalize (fake storage as the BA tests use) → send with the fake mail provider → SENT → outcome ACCEPTED; Telecaller 403; no client e-mail → 422 and status stays FINAL (Review Focus 3); two sends at once → one SENT (Review Focus 4).
- [ ] **Step 2: Run → FAIL.**  **Step 3: Implement.**  **Step 4: Run → PASS** (`npm run test:api`, the unit test).
- [ ] **Step 5: Commit** — `feat(quotations): API, PDF storage and sending by e-mail`.

### Task 4: Client — API, a shared editor, the Quotations page

**Files:**
- Modify: `src/lib/api/endpoints.ts` — `quotationsApi` (list/get/create/save/ai/review/revise/requestApproval/decide/finalize/send/outcome/file).
- Modify: `src/components/business-associate/QuotationPage.tsx` — `QuotationEditor` takes an `api: QuotationSource` prop (`get, create(owner key, body), save, ai, review, revise, finalize, file, prices`); the BA page passes the BA source; behaviour unchanged for BAs. The editor shows the approval banner (`needsApproval`, `approvalStatus`, Request approval button) and, after FINAL, **Send to client** and the outcome buttons when the source supports them.
- Create: `src/components/quotations/QuotationsPage.tsx` — list (paged, filters: status; for heads/CEO also person), New quotation (pick a lead/customer the person can see — reuse the customer search the pipeline uses), the shared editor with the company source; an **Approvals** tab when the caller can decide.
- Test: `supabase/tests/ui_quotations.test.mjs` + harness/stub (records rpc / fetch calls).

- [ ] **Step 1: Failing browser test:** member sees the list, creates a quotation for a lead, a 10 % line shows "Needs the CEO's approval" and Generate PDF is disabled until approved; Request approval sends the request; CEO Approvals tab shows it, Approve sends the decision; after FINAL, Send to client calls `/quotations/:id/send`; BA page still loads its own list; no sideways scroll at 390 px.
- [ ] **Step 2–4:** RED → implement → GREEN; typecheck clean.
- [ ] **Step 5: Commit** — `feat(quotations): one editor for every role and the Quotations page`.

### Task 5: Dashboards, expiry, docs, checks, PR

**Files:**
- Modify navigation to add **Quotations** (`QuotationsPage`): sales Team Member (`src/components/team-member/TeamMemberLayout.tsx` / `MemberSections.tsx`, hidden for `TELECALLER`), Team Lead (`TeamLeadDashboard.tsx`, sales teams), Sales Head (`salesHeadNav.ts` / `SalesHeadDashboard.tsx`), sales sub-role dashboards (`src/components/sales-head/roles/*` where a page list exists), CEO (`DepartmentHeadDashboard.tsx` when `operationsHead`), MD (`SuperAdminDashboard.tsx`). The BA keeps its own Quotation page (now with send/approval).
- Modify: `docs/` — a new `docs/QUOTATIONS.md` (roles, approval, sending, statuses, migration).
- [ ] **Step 1:** Browser test asserts the nav entry for a sales member and its absence for a Telecaller (extend `ui_quotations`).
- [ ] **Step 2:** `git fetch origin main && git merge origin/main`; re-check the migration timestamp is the newest.
- [ ] **Step 3:** All checks (Global Constraints); failures identical on clean `origin/main` are proven and listed.
- [ ] **Step 4:** Push `claude/standard-quotations`; open the PR listing `20270315000100_standard_quotations.sql` (to run **after** `20270314000100` from PR #352).
