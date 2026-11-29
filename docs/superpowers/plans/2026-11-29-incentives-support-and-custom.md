# Support Incentives and MD-defined (Custom) Incentives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **The owner chose native execution (superpowers:executing-plans).**

**Goal:** Give Support the same incentive cascade as Sales, and let the MD (Super Admin) create Custom incentives that staff claim and the CEO (Operations Head) approves, crediting the existing Wallet.

**Architecture:** Extend the Sales incentive engine (migrations `20270119000100`, `20270121000100`) instead of building a second one: rules get a `department_function` (SALES / SUPPORT) and a `CUSTOM` event; the chain, the "people below me" list and the allocation check become function-aware through new `*_for(…, function)` helpers with the old one-argument functions kept as SALES wrappers; a new `incentive_claims` table plus security-definer functions handle claim → CEO decision → `private.earn` per chain level. The browser calls the functions directly through `incomeApi` (`src/lib/income.ts`), as the incentive screens already do (no server routes).

**Tech Stack:** PostgreSQL / Supabase (plpgsql, RLS), React + Vite + Tailwind, `@supabase/supabase-js` rpc, SQL tests (`supabase/tests/*_test.sql`), Playwright browser tests (`supabase/tests/ui_*.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-29-incentives-support-and-custom-design.md`

## Global Constraints

- One migration: `supabase/migrations/20270314000100_incentives_support_custom.sql` (later than every migration on main; rename to a newer timestamp if main gets a later one before merge). Safe to run twice; pasteable as one script in the Supabase SQL editor; no temp tables; nothing dropped or deleted.
- Rules are never edited for money: ended and replaced (unchanged).
- Support rules are `CUSTOM` only. `SALE_PAID`, `DEMO_COMPLETED`, `VISIT_COMPLETED` behave exactly as today.
- A custom claim is decided by the **Operations Head owning the claimant's department** (`department_operations_owner`) or the Super Admin; **never by the claimant** (an Operations Head's own claim → Super Admin only).
- Money: rupees, `numeric(14,2)`; credited through `private.earn` into `public.earnings` (Wallet shows it as "Incentive Credit"). No new earnings page.
- Every new public function: `security definer`, `set search_path = ''`, `revoke all … from public, anon`, `grant execute … to authenticated`; errors as `VALIDATION_ERROR: / FORBIDDEN: / NOT_FOUND: / CONFLICT:`; audit via `private.write_audit`.
- Lists the UI shows are paged with the existing `Paged` / `Pager` (10 per page).
- Checks before every push: `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:db`, `npm run test:api` (AGENTS.md §6).

## Review Focus

1. **Two approvals at the same moment** (CEO and Super Admin click Approve together) → exactly one succeeds, the other gets `CONFLICT`, and the chain is credited once. *(Task 3, test "concurrent decide credits once".)*
2. **The claimant leaves or is suspended between claim and approval** → approval still records the decision, `private.earn` skips the inactive person (existing rule), the others in the chain are credited. *(Task 3.)*
3. **The rule is ended after a claim is submitted** → a PENDING claim on an ended rule can still be decided (the work happened while it was in force: `occurred_on` within the rule's active period) and pays; a *new* claim on an ended rule is refused. *(Task 3.)*
4. **A Support person whose department has no Support head or no Operations Head** → the chain leaves out missing levels (nobody invented); a claim with no Operations Head in the chain is decided by the Super Admin. *(Task 1 chain test + Task 3.)*
5. **The monthly cap is reached mid-claim** → the claimant's credit is cut to what is left of the cap (0 → nothing credited for them), the levels above still get their shares; the decision still shows APPROVED. *(Task 3.)*

---

### Task 1: Schema + function-aware chain (migration part 1)

**Files:**
- Create: `supabase/migrations/20270314000100_incentives_support_custom.sql` (section 1)
- Create: `supabase/tests/incentives_support_custom_test.sql`
- Modify: `supabase/tests/run.sh` (one line after the `incentives_test.sql` line)

**Interfaces:**
- Produces:
  - `incentive_rules.department_function text not null default 'SALES' check (department_function in ('SALES','SUPPORT'))`
  - `incentive_rules.description text check (description is null or length(description) <= 2000)`
  - `incentive_rules.event_type` and `earnings.event_type` checks include `'CUSTOM'` (drop the old check constraint by its generated name with `alter table … drop constraint if exists`, re-add named `incentive_rules_event_type_check` / `earnings_event_type_check`)
  - constraint `incentive_rules_sale_check` replaced by `incentive_rules_kind_check`: `(event_type = 'SALE_PAID') <= (service_code is not null and scope_type = 'OPERATIONS_HEAD')` and `(event_type = 'CUSTOM') <= (scope_type = 'OPERATIONS_HEAD')` and `(department_function = 'SUPPORT') <= (event_type = 'CUSTOM')`; existing SALE_PAID rows must still satisfy the old meaning (service + OH)
  - table `incentive_claims (id uuid pk, rule_id uuid not null → incentive_rules, claimant_id uuid not null → profiles, note text not null 1..2000, evidence_file_id uuid null, occurred_on date not null, status text not null default 'PENDING' check in ('PENDING','APPROVED','REJECTED','WITHDRAWN','REVOKED'), decided_by uuid, decided_at timestamptz, decision_note text ≤ 2000, created_at timestamptz default now(), updated_at timestamptz default now())`, RLS on, no grants; unique index `incentive_claims_dup_idx` on `(rule_id, claimant_id, occurred_on, md5(note)) where status in ('PENDING','APPROVED')`; index `(status, created_at desc)`
  - `private.incentive_function_head(p_department uuid, p_function text) returns uuid` (SALES → existing `private.incentive_sales_head`; SUPPORT → `(private.department_head_of(p_department, null, 'SUPPORT')).id`)
  - `private.incentive_chain_for(p_profile uuid, p_function text) returns table (ord integer, level text, profile_id uuid)` — same body as `private.incentive_chain` with the head from `incentive_function_head`
  - `private.incentive_chain(p_profile uuid)` redefined as `select * from private.incentive_chain_for(p_profile, 'SALES')`
  - `private.incentive_reports_for(p_profile uuid, p_function text)` — same as `private.incentive_reports` with `teams.division = p_function` and the function head; `private.incentive_reports(p_profile)` → `_for(p_profile,'SALES')`

- [ ] **Step 1: Write the failing tests** in `incentives_support_custom_test.sql` (header like `incentives_test.sql`; `\i` the migration twice; fixture `sup_dh` = a DEPARTMENT_HEAD of wabastore with `head_division = 'SUPPORT'` via `test.create_auth_user`; `sup_th` = Support Team Lead, `sup_plain` = Support member, `inc_oh` = wabastore Operations Head; joining dates long ago):

```sql
select test.check((select array_agg(level order by ord) = array['TEAM_MEMBER','TEAM_HEAD','DEPARTMENT_HEAD','OPERATIONS_HEAD']
                     and (select profile_id from private.incentive_chain_for(test.id('sup_plain'), 'SUPPORT') where level = 'DEPARTMENT_HEAD') = test.id('sup_dh')
                   from private.incentive_chain_for(test.id('sup_plain'), 'SUPPORT')), 'support chain: member -> support lead -> support head -> CEO');
select test.check((select array_agg(profile_id order by ord) from private.incentive_chain(test.id('tm_a')))
                = (select array_agg(profile_id order by ord) from private.incentive_chain_for(test.id('tm_a'), 'SALES')), 'the sales chain is unchanged');
select test.check((select count(*) = 1 from private.incentive_reports_for(test.id('sup_dh'), 'SUPPORT') where profile_id = test.id('sup_th')), 'the support head passes down to the support team lead');
select test.must_fail($$insert into incentive_rules (name, event_type, department_function, amount, scope_type, scope_value, active_from) values ('Test sup sale', 'SALE_PAID', 'SUPPORT', 10, 'OPERATIONS_HEAD', test.id('inc_oh')::text, current_date)$$, 'support rules are custom only', 'check');
-- department without a support head: the chain skips the level
```

- [ ] **Step 2: Run, expect failure** — `PGUSER=postgres … supabase/tests/run.sh` → fails at the first check (`incentive_chain_for` does not exist).
- [ ] **Step 3: Write section 1 of the migration** (columns, checks, table, indexes, the four helper functions, the two wrappers; revoke on private functions).
- [ ] **Step 4: Run, expect PASS** for these checks and for `incentives_test.sql` (Sales unchanged).
- [ ] **Step 5: Commit** — `feat(incentives): support chain + custom rule schema`.

### Task 2: Rules and pass-down for Support and Custom (migration part 2)

**Files:** Modify the migration (section 2); tests appended to `incentives_support_custom_test.sql`.

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces (replace the latest definitions, keeping signatures):
  - `public.incentive_rule_create(p jsonb) returns uuid` — accepts `departmentFunction` (`'SALES'` default | `'SUPPORT'`), `eventType` including `'CUSTOM'`, `description`; CUSTOM: `scopeType` must be `'OPERATIONS_HEAD'` with an active Operations Head, `serviceCode` optional (validated if given); SUPPORT requires CUSTOM (`VALIDATION_ERROR: Support incentives are custom: name what is rewarded.`); the one-rule-per-OH-and-product conflict stays SALE_PAID-only.
  - `public.incentive_rule_update(p_rule uuid, p jsonb)` — may change `description` too (rest unchanged).
  - `public.incentive_allocation_set(p_rule uuid, p_recipient uuid, p_amount numeric)` — allowed for `SALE_PAID` **and** `CUSTOM`; uses `private.incentive_chain_for(p_recipient, r.department_function)`.
  - `public.incentive_setup(p_function text default 'SALES') returns jsonb` — rules filtered to `department_function = p_function` (admin sees all of that function); `given` / `kept` / `reports` use `incentive_reports_for(me, p_function)` for SALE_PAID and CUSTOM; `options.teams` / `options.people` filtered by `p_function`; adds `'function'` and `'canDecideClaims'` (= Super Admin or `is_operations_head`). Keep the zero-argument call working (default). **First `drop function if exists public.incentive_setup();`** (the old zero-argument version): otherwise both exist and a call without arguments is ambiguous. Re-grant after creating.
  - `private.incentive_rule_json(r)` adds `'departmentFunction'`, `'description'`.

- [ ] **Step 1: Failing tests** (as `sa`): create a SUPPORT CUSTOM rule ₹300 for `inc_oh` → id; SUPPORT + `SALE_PAID` refused (`VALIDATION_ERROR`); CUSTOM without an Operations Head refused; as `inc_oh` set ₹200 for `sup_dh` → ok, ₹400 refused; as `sup_dh` set ₹120 for `sup_th` → ok; as `sup_th` set ₹50 for `sup_plain` → ok; as `sh_head` (Sales head) setting for `sup_th` → `FORBIDDEN`; `incentive_setup('SUPPORT')` as `sup_dh` lists the rule with `myAmount = 200`, `kept = 80`; `incentive_setup()` (no arg) as `sh_head` still returns only Sales rules.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement section 2.**
- [ ] **Step 4: Run `test:db`, expect PASS** (both incentive test files).
- [ ] **Step 5: Commit** — `feat(incentives): support and custom rules with pass-down`.

### Task 3: Claims and crediting (migration part 3)

**Files:** Modify the migration (section 3); tests appended to `incentives_support_custom_test.sql`.

**Interfaces:**
- Produces:
  - `public.incentive_claimable_rules() returns jsonb` — active CUSTOM rules where the caller's `incentive_chain_for(me, r.department_function)` top = `r.scope_value` and `private.incentive_amount(r.id, me) > 0`; each `{ruleId, name, description, departmentFunction, myAmount}`.
  - `public.incentive_claim_submit(p jsonb) returns jsonb` — `p: {ruleId, note, occurredOn, evidenceFileId?}`; refuses: rule not claimable by caller (`FORBIDDEN`), not active now (`VALIDATION_ERROR: This incentive has ended.`), `occurredOn` in the future or outside `active_from..coalesce(active_to, ended_at::date)` (`VALIDATION_ERROR`), caller before the start period (`private.incentive_eligible`), duplicate (`CONFLICT: You already claimed this.`). Notifies the deciding Operations Head (`notifications`, type `INCENTIVE_CLAIM_SUBMITTED`). Returns the claim JSON.
  - `public.incentive_claim_withdraw(p_claim uuid) returns jsonb` — own PENDING only.
  - `public.incentive_claims_mine(p_limit integer default 200) returns jsonb`.
  - `public.incentive_claims_to_decide(p_status text default 'PENDING', p_offset integer default 0, p_limit integer default 10) returns jsonb` — `{total, items:[{id, rule:{id,name,description}, claimant:{id,name,department}, note, occurredOn, evidenceFileId, status, createdAt, decidedBy, decidedAt, decisionNote, amount}]}`; Operations Head: claimants whose department they own (excluding their own claims); Super Admin: all.
  - `public.incentive_claim_decide(p_claim uuid, p_approve boolean, p_note text) returns jsonb` — permission as Global Constraints; `select … for update`; status must be PENDING (`CONFLICT: This claim was already decided.`); reject needs a note; on approve call `private.earn_claim(claim)`; audit `INCENTIVE_CLAIM_APPROVED` / `_REJECTED`; notify claimant (`INCENTIVE_CLAIM_DECIDED`).
  - `public.incentive_claim_revoke(p_claim uuid, p_reason text) returns jsonb` — Super Admin only, APPROVED → REVOKED, `private.reverse_event('CLAIM:'||id)`, audit.
  - `private.earn_claim(c public.incentive_claims) returns void` — walks `private.incentive_chain_for(c.claimant_id, r.department_function) order by ord`, exactly like the level loop of `private.earn_sale_payment` with fraction 1: the first level (claimant) gets `incentive_amount(rule, claimant)` capped by `monthly_cap` (cap logic as in `private.earn_event`, using `private.incentive_lineage`), role `'CLOSER'`; each higher level gets `greatest(amount(level) - max_below, 0)`, role `TEAM_LEAD` / `DEPARTMENT_HEAD` / `OPERATIONS_HEAD`; `event_type 'CUSTOM'`, `event_ref 'CLAIM:'||c.id`, `p_on = c.occurred_on`.

- [ ] **Step 1: Failing tests** (rule from Task 2: OH 300 → DH 200 → TL 120 → member 50):
  - `sup_plain` sees the rule in `incentive_claimable_rules()`; `sh_head` does not.
  - submit → PENDING; same claim again → `CONFLICT`; future `occurredOn` → `VALIDATION_ERROR`.
  - `sup_plain` deciding own claim → `FORBIDDEN`; another department's Operations Head → `FORBIDDEN`; `inc_oh` approves → APPROVED.
  - earnings for `CLAIM:<id>`: `sup_plain` 50 (CLOSER), `sup_th` 70, `sup_dh` 80, `inc_oh` 100 — total 300.
  - deciding again → `CONFLICT`; **concurrent decide credits once** (second `incentive_claim_decide` after the first → `CONFLICT`, earnings count unchanged).
  - reject without note → `VALIDATION_ERROR`; withdraw someone else's → `FORBIDDEN`.
  - Review Focus 2: suspend `sup_th`, approve a second claim → `sup_th` gets no earning, the others do; restore.
  - Review Focus 3: end the rule; PENDING claim submitted before still approvable and pays; a new submit → `VALIDATION_ERROR`.
  - Review Focus 4: claim by a person whose department has no Operations Head → `inc_oh` cannot see it; `sa` can decide it.
  - Review Focus 5: rule with `monthly_cap = 60` → second approved claim this month credits `sup_plain` 10 (60 − 50), the levels above their full shares.
  - `incentive_claim_revoke` → earnings REVERSED; `wallet` balance equals the ledger (reuse the check in `wallet_test.sql`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement section 3.**
- [ ] **Step 4: Run `test:db`, expect PASS.**
- [ ] **Step 5: Commit** — `feat(incentives): custom claims approved by the CEO, credited to the wallet`.

### Task 4: Browser API and types

**Files:**
- Modify: `src/lib/income.ts`
- Test: `supabase/tests/incentive_claims_client.test.ts` (unit; add to `run-unit.sh` list)

**Interfaces:**
- Produces (in `src/lib/income.ts`):
  - `IncentiveEvent` adds `'CUSTOM'`; `EVENT_LABEL.CUSTOM = 'Custom (MD-defined)'`
  - `export type IncentiveFunction = 'SALES' | 'SUPPORT'`
  - `IncentiveRule` adds `departmentFunction: IncentiveFunction; description: string | null`; `RuleInput` adds `departmentFunction?: IncentiveFunction; description?: string | null`
  - `IncentiveSetupData` adds `function: IncentiveFunction; canDecideClaims: boolean`
  - `export interface ClaimableRule { ruleId: string; name: string; description: string | null; departmentFunction: IncentiveFunction; myAmount: number }`
  - `export interface IncentiveClaim { id: string; rule: { id: string; name: string; description: string | null }; claimant?: { id: string; name: string; department: string | null }; note: string; occurredOn: string; evidenceFileId: string | null; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'REVOKED'; createdAt: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; amount: number | null }`
  - `incomeApi.setup(fn: IncentiveFunction = 'SALES')` → `rpc('incentive_setup_for', { p_function: fn })` (ruling in Task 2: a separate name, not an overload)
  - `incomeApi.claimable()`, `claimSubmit(p: { ruleId: string; note: string; occurredOn: string; evidenceFileId?: string | null })`, `claimWithdraw(id)`, `claimsMine()`, `claimsToDecide(status: string, offset: number, limit = 10): Promise<{ total: number; items: IncentiveClaim[] }>`, `claimDecide(id, approve: boolean, note: string)`, `claimRevoke(id, reason)`
  - `export function claimNoteError(note: string): string | null` — `'Describe what you did.'` when trimmed length < 5, `'Keep it under 2000 characters.'` above 2000.

- [ ] **Step 1: Failing unit test** — `claimNoteError('')` → `'Describe what you did.'`; `claimNoteError('x'.repeat(2001))` → `'Keep it under 2000 characters.'`; `claimNoteError('Closed upsell for Sharma Traders')` → `null`; `EVENT_LABEL.CUSTOM === 'Custom (MD-defined)'`; `incomeApi.claimsToDecide('PENDING', 10)` calls rpc `incentive_claims_to_decide` with `{ p_status: 'PENDING', p_offset: 10, p_limit: 10 }` (stub `getSupabase`).
- [ ] **Step 2: Run** `npm run test:unit` (just this file via the esbuild one-liner from `run-unit.sh`) → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run → PASS; `npm run typecheck` → clean.**
- [ ] **Step 5: Commit** — `feat(incentives): client types and calls for support and custom incentives`.

### Task 5: Incentive setup screen — Sales | Support, Custom rules, Claims to decide

**Files:**
- Modify: `src/components/income/IncentiveSetup.tsx`
- Create: `src/components/income/IncentiveClaimsToDecide.tsx`
- Modify (nav): `src/components/tasks/DepartmentHeadDashboard.tsx` (add page `incentive-setup` for a Support head (`head_division = 'SUPPORT'`) and for an Operations Head), `src/components/team-lead/TeamLeadDashboard.tsx` (show `incentive-setup` when `division === 'SALES' || division === 'SUPPORT'`)
- Test: `supabase/tests/ui_incentive_claims.test.mjs` + `supabase/tests/ui/incentive_claims_harness.tsx` (+ stub like `ui/task_hierarchy_stubs.ts`, answering the rpc calls); add `ui_incentive_claims` to the browser list in `run-unit.sh`

**Interfaces:**
- Consumes: Task 4 `incomeApi`, types.
- Produces: `IncentiveSetup` reads a `function` from a `[Sales | Support]` segmented control (shown to the Super Admin and to Operations Heads; Support heads/leads see Support only, Sales heads/leads Sales only — from their division); rule form: For = Sale paid / Demo completed / Field visit completed / Custom (MD-defined) for Sales, Custom only for Support; Custom shows Name, Description, Amount per approved claim, CEO, optional Product, Monthly cap. `IncentiveClaimsToDecide` (rendered inside `IncentiveSetup` when `canDecideClaims`): tabs Pending / Decided, `Paged` list, Approve / Reject (note required for reject) with `confirmAction`.

- [ ] **Step 1: Failing browser test** — Super Admin view: switch to Support → For offers only "Custom (MD-defined)"; create sends `{ departmentFunction: 'SUPPORT', eventType: 'CUSTOM', scopeType: 'OPERATIONS_HEAD', … }`; Operations Head view shows "Claims to decide" with 1 pending, Approve calls `incentive_claim_decide` with `p_approve: true`; Reject without a note shows "Add a note for the employee" and sends nothing; no sideways scroll at 390 px.
- [ ] **Step 2: Run** `node supabase/tests/ui_incentive_claims.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run → PASS; typecheck clean.**
- [ ] **Step 5: Commit** — `feat(incentives): support switch, custom rules and claim decisions in Incentive setup`.

### Task 6: Claim an incentive — in the Wallet

**Files:**
- Modify: `src/components/wallet/WalletPage.tsx` (new tab **Claim an incentive**, shown when `incomeApi.claimable()` returns at least one rule or the person has claims)
- Create: `src/components/wallet/ClaimIncentive.tsx`
- Test: extend `supabase/tests/ui_incentive_claims.test.mjs` (the harness mounts `ClaimIncentive` too)

**Interfaces:**
- Consumes: `incomeApi.claimable/claimSubmit/claimWithdraw/claimsMine`, `claimNoteError`.
- Produces: `ClaimIncentive` — list of claimable rules (name, description, "you get ₹X per approved claim"), a form (what you did, date it happened (default today, not in the future), optional proof file via the existing private upload), "My claims" (`Paged`) with status chips and Withdraw on PENDING.

- [ ] **Step 1: Failing browser test** — the claimable rule is listed with "₹50 per approved claim"; submitting with an empty note shows "Describe what you did." and sends nothing; a valid claim sends `incentive_claim_submit` with `{ ruleId, note, occurredOn }` and shows it as Pending; Withdraw sends `incentive_claim_withdraw`; an approved claim shows "Approved" and is not withdrawable.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(wallet): claim an MD-defined incentive`.

### Task 7: Docs, full checks, pull request

**Files:**
- Modify: `docs/SALES_INCENTIVES.md` (new section "Support and custom incentives": switch, custom rules, claims, CEO approval, revoke)
- Modify: `src/lib/search/searchEngine.ts` (add 'claim incentive' synonyms to the incentives entry)

- [ ] **Step 1:** `git fetch origin main && git merge origin/main` (merge commit; keep both sides on conflicts; re-check the migration timestamp is still the newest).
- [ ] **Step 2:** Run all checks (Global Constraints). Expected: all green except failures that are identical on unchanged `main` (prove by running them on a clean `origin/main` worktree).
- [ ] **Step 3:** Commit docs; push `claude/incentives-support-custom`; open the PR listing the migration to run (`20270314000100_incentives_support_custom.sql`) and the check results.
