# Support-side heads own customers, and one customer sheet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pull request 2 of the design: a Support-side Department Head can name themselves as a customer's Relationship Manager (Excel upload,
Import Customers, Google Sheet sync, Add Customer form), and the Add Customer template is the one customer sheet the CRM offers.

**Architecture:** The CRM already places a head's own leads in the first team of the head's side (`private.lead_team_of`,
`private.tg_customers_before_write`) and `private.can_assign_customer_owner` already lets a head assign to themselves; only the two entry points
refuse a head: `public.import_customer_data` (the Relationship Manager lookup only searches Support **team members**) and
`public.create_support_customer` (`owner.team_id is null` refused), plus `private.import_set_acquisition` ("Brought by" needs a team). One
migration redefines those three (copies of their latest definitions, changed only where a head is concerned) around one new helper. The Google
Sheet sync calls `import_customer_data` as the person who connected the sheet, so it follows with no change; the sync script is **not** changed.
The screens: the Import Customers page offers only the Add Customer template, both upload screens say when an old-format file was read, and the
Add Customer form lets a Support-side head choose themselves.

**Tech Stack:** PostgreSQL migrations and plpgsql tests, React + TypeScript screens, Playwright browser tests, the API integration test.

**Spec:** `docs/superpowers/specs/2026-12-10-customer-sheet-head-owners-cover-credit-design.md` (5.2, 5.3 and "Decisions of 2026-12-11").

## Global Constraints

- Branch `claude/customer-sheet-head-owners` from `staging`; pull request into `staging`.
- Migration `supabase/migrations/20270502000100_head_owned_customers.sql` (later than every migration on `staging` and `main`, and than
  `20270428000100` of pull request #534; re-check right before committing). Safe to run twice, one script, no temp tables, nothing deleted.
- A head may own a customer only when **all** hold: active, `role = 'DEPARTMENT_HEAD'`, `head_division = 'SUPPORT'`, `private.lead_team_of(id)`
  is not null (the department has a Support team). A CEO with that side counts.
- Who may name the head: **the head themselves or the Super Admin**. Never a Team Lead, a Team Member or another head.
- Message for a head whose side is not Support, word for word:
  `Your side isn't set to Support. Ask the Managing Director to set it, or name a Support team member.`
- Every other import / form rule (duplicates, mobile, required fields, services, client logins, Team Member always gets their own customers) is
  unchanged. The sync script (`src/lib/sheetSyncScript.ts`) is not changed.
- Old customer sheets (the 88-column one-sheet file and the multi-tab file) are still **read**; only no longer offered. Notice text, word for word:
  `This is the old customer sheet. It was read, but next time use the one-row-per-customer sheet (Download template).`

## Review Focus

1. A head who has the same full name as a Support team member: the name must not become ambiguous for the team member's other uploaders, and the
   head's own upload with that name picks the head only if no team member of theirs has it (else "More than one ... use the e-mail"). (Task 1 test.)
2. The head's customer in the Support desk / Team Lead lists and as the recharge RM (`support_member_of` returns the head). (Task 1 test.)
3. A Google Sheet connected by a Support-side head, with rows naming the head and rows naming a member: both saved, each to its own owner. (Task 2 test.)
4. A head whose side changes from Support to Sales later: their existing customers stay theirs; new rows naming them are refused with the message. (Task 1 test.)
5. A Support Team Lead naming their own head: refused ("was not found in your Support team(s)"), never silently given to the head. (Task 1 test.)

---

### Task 1: The database (head as Relationship Manager)

**Files:**
- Create: `supabase/migrations/20270502000100_head_owned_customers.sql`
- Create: `supabase/tests/head_owned_customers_test.sql`
- Modify: `supabase/tests/run.sh` (one line for the new test, right after the `import_brought_by_test.sql` line)

**Interfaces:**
- Produces: `private.head_owns_customers(p_profile uuid) returns boolean` (the four conditions of Global Constraints); redefined
  `public.import_customer_data(p_data jsonb, p_commit boolean default false)` (same signature as the latest, `20261121000100`), `public.create_support_customer(...)`
  (same signature as the latest, `20270127000100`), `private.import_set_acquisition(uuid, text, text)`.

- [ ] **Step 1: Write the failing test** `head_owned_customers_test.sql` (pattern of `import_brought_by_test.sql`: `\i` the new migration at the
  top, a `create temp table` of JSON inputs, `test.login`, `test.check` / `test.must_fail`). Fixtures: make `dh_wab` a Support-side head
  (`update profiles set head_division = 'SUPPORT'`) and keep `dh_wbx` with no side; a Support team member of Wabastore and its Team Lead from the
  shared fixtures (find them in `rls_test.sql` / `import_test.sql`). Checks (labels in quotes):
  - `dh_wab` imports a row whose Relationship Manager is `DH Wabastore` → committed; the customer's `owner_id` = `dh_wab`, `team_id` = Wabastore's
    Support team (`private.lead_team_of(dh_wab)`), `department_id` = Wabastore: `'a Support-side head can be the Relationship Manager by their own name'`
  - the same with the head's e-mail: `'or their CRM e-mail'`
  - `private.support_member_of(<that customer>) = test.id('dh_wab')`: `'recharges find the head as the customer''s RM'`
  - the Wabastore Support Team Lead and a Support member see it (the existing list function they use, or `customers` select under RLS): `'the Support team sees the head''s customer'`
  - `dh_wbx` (no side) imports a row naming themselves → the row's error is exactly the Global Constraints message: `'a head whose side is not Support is told why'`
  - a Sales-side head the same: same message
  - the Wabastore Support Team Lead imports a row naming `DH Wabastore` → error `was not found in your Support team(s)`: `'a Team Lead cannot give a customer to the head'`
  - another head of the same department (create one in the test, Support side) naming `DH Wabastore` → refused: `'nor another head'`
  - `create_support_customer(..., p_assignee => test.id('dh_wab'))` as `dh_wab` → saved, owner `dh_wab`: `'Add Customer: the head can choose themselves'`; as the Team Lead with `p_assignee => dh_wab` → `FORBIDDEN`
  - "Brought by" naming `DH Wabastore` with type Support → saved, `acquisition_division = 'SUPPORT'`, `acquired_by = dh_wab`: `'the head can be who brought the customer'`
  - after `update profiles set head_division = 'SALES' where id = dh_wab`: the earlier customer still has `owner_id = dh_wab`; a new row naming them gets the message (`'a head who leaves the Support side keeps their customers but gets no new ones'`); set it back.
  - a Team Member's upload still gets the customers for themselves whatever the column says (unchanged rule).
- [ ] **Step 2:** Run `supabase/tests/run.sh` (local PostgreSQL). Expected: FAIL at the first check (`Support Team Member "DH Wabastore" was not found ...`).
- [ ] **Step 3: Write the migration.** Header comment (what, why, owner's decision of 2026-12-11, safe to run twice, run after `20270428000100`).
  - `private.head_owns_customers(p_profile uuid)`: `stable security definer set search_path = ''`; revoke from public, anon, authenticated.
  - `import_customer_data`: copy the latest definition; in the "who looks after the customer" block, after `v_member` is read and the caller is not a
    Team Member: if `v_member` matches the **caller** (full name or e-mail, case-insensitive) and the caller is a `DEPARTMENT_HEAD`, then the owner is
    the caller when `private.head_owns_customers(me.id)`, else raise the Global Constraints message; when the name (not the e-mail) matches both the
    caller and a Support team member the caller may assign, raise the existing "More than one member is called ... Write their CRM e-mail instead."; if the caller is the Super Admin, also accept a
    head who matches by name / e-mail and passes `head_owns_customers`. Otherwise the existing team-member lookup runs unchanged. The check
    `owner.team_id is null or ... division = 'SUPPORT'` accepts an owner for whom `private.head_owns_customers(owner.id)` is true. Keep the rest
    of the function byte-for-byte.
  - `create_support_customer`: copy the latest; the two refusals (`owner.team_id is null`, the Support-team check) accept an owner for whom
    `head_owns_customers(owner.id)` is true **and** `owner.id = me.id or me.role = 'SUPER_ADMIN'`.
  - `import_set_acquisition`: copy; when the named person has no team and `head_owns_customers` (or is a Sales-side head with `lead_team_of`),
    use their side (`head_division`) as the division instead of refusing.
  - Every redefined public function: `revoke all ... from public, anon; grant execute ... to authenticated;` as in the original.
- [ ] **Step 4:** Run `supabase/tests/run.sh`. Expected: exit 0 (all suites; the new file's checks print `ok -`).
- [ ] **Step 5:** Run the migration twice more on that database (`psql -v ON_ERROR_STOP=1 -f ...`). Expected: no error.
- [ ] **Step 6: Commit** "Customers: a Support-side Department Head can be the Relationship Manager".

### Task 2: The Google Sheet sync with a head's rows (API)

**Files:**
- Modify: `supabase/tests/api_integration.test.ts` (one new `{ ... }` block just before the final `API INTEGRATION CHECKS PASSED` line)

**Interfaces:**
- Consumes: Task 1.

- [ ] **Step 1: Write the block.** As a Support-side head (make one in the block's set-up like the existing Google Sheet sync block does for its
  owner: find it with `grep -n "customer-sheet/sync" supabase/tests/api_integration.test.ts`), connect a sheet (`POST /customers/sheet-sync`), then
  `POST /integrations/customer-sheet/sync` with the **Add Customer template headings** (row 1 the instruction text, row 2 `Relationship Manager *`,
  `Customer Name *`, `Business Name *`, `Mobile *`, ..., `Service 1`, ...) and two rows: one naming the head, one naming a Support team member of the
  department. Checks: both rows `ADDED`; each customer's owner is the one named; a third row naming a head of another department → `ERROR` with
  `was not found`. Label prefix `head sheet sync:`.
- [ ] **Step 2:** braces check (`npx esbuild ... --outfile=/dev/null`), then `supabase/tests/run-api.sh`. Expected: `=== N API INTEGRATION CHECKS PASSED ===`.
- [ ] **Step 3: Commit** "Tests: a head's Google Sheet sync in the Add Customer format".

### Task 3: One sheet on the screens, and the head in the Add Customer form

**Files:**
- Modify: `src/components/support/ExistingCustomerImport.tsx` (lines 22-23 and 99-105 on `staging`: the template downloads)
- Modify: `src/components/support-member/CustomerUpload.tsx` (the result of the parse: show the old-format notice)
- Modify: `src/components/support-member/AddCustomerPage.tsx` and, if the choice list is built there, `CustomerForm.tsx` (offer "Me (Department Head)")
- Modify: `src/components/support/SheetSync*.tsx` or wherever the Google Sheet sync page names the template (find with `grep -rn "one-sheet" src/components`)
- Test: a browser test next to the existing ones for these screens (find with `grep -ln "ExistingCustomerImport\|CustomerUpload" supabase/tests/ui/*.tsx`; else create `supabase/tests/ui/customer_sheet_harness.tsx` + `supabase/tests/ui_customer_sheet.test.mjs` and add it to `run-unit.sh`'s `for ui in` list)

**Interfaces:**
- Consumes: the parser's result field `format: 'tabs' | 'one-sheet' | 'customer-rows'` (`shared/existingCustomerImport.ts`, unchanged).

- [ ] **Step 1: Write the failing browser checks:** the Import Customers page has exactly one template download and it is
  `/templates/Customer_Upload_Template.xlsx`; uploading a one-sheet file (use an existing fixture of `import_template.test.ts` or build one with the
  test's xlsx writer) shows the exact old-format notice and still lists its rows; the Add Customer form for a profile with
  `role: 'DEPARTMENT_HEAD', headDivision: 'SUPPORT'` offers "Me (Department Head)" and sends `p_assignee` = the head's id; for `headDivision: null`
  it does not offer it; the Google Sheet sync page names "the Add Customer sheet (one row per customer)".
- [ ] **Step 2:** `npm run build && node supabase/tests/<the test>.test.mjs`. Expected: FAIL on the first check.
- [ ] **Step 3: Implement** the four screen changes. Remove the two now-unused template constants (they belong to this change). Keep
  `public/templates/Existing_Customers_*.xlsx` files (old links in people's notes keep working; my call).
- [ ] **Step 4:** run the test again; `npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** "Customers: one sheet offered everywhere; a Support-side head can choose themselves".

### Task 4: Docs, full checks, pull request

**Files:**
- Modify: `docs/EXISTING_CUSTOMERS_IMPORT.md`, `docs/CUSTOMER_UPLOAD.md`, `docs/CUSTOMER_SHEET_SYNC.md`, `docs/SAMPLE_SHEETS.md` (a new section each, per AGENTS.md §4)

- [ ] **Step 1:** Write the sections: one sheet offered, old files still read with the notice; a Support-side head can be the Relationship Manager
  (who may name them, the message for other heads, where their customers sit); the Google Sheet sync needs no new script.
- [ ] **Step 2:** `git fetch origin staging && git merge origin/staging`; `npm run typecheck`, `npm run build`, `npm run test:unit`, `test:db`,
  `test:api`. Expected: all pass, or failures shown to fail identically on `staging` (AGENTS.md §6).
- [ ] **Step 3:** Push; open the pull request into `staging`: what changed, **migration: `20270502000100_head_owned_customers.sql`** (after
  `20270428000100` of #534), checks with results, what was not tested.
