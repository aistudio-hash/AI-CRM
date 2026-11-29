# Design: Support incentives and MD-defined (custom) incentives

Status: approved in conversation on 2026-11-29 (owner). Part 1 of 3 (then quotations, then the demo pipeline).

## Intent

The MD (in the CRM: the **Super Admin**) must be able to reward new things without a developer, and the **Support** department must get the
same incentive structure Sales has. The MD decides what is rewarded; nothing is pre-assumed by the CRM.

## What the owner decided

- **No pre-built catalogue of events.** The MD adds incentives himself. (An earlier proposal of a catalogue - lead converted, onboarding
  finished, ticket resolved, ... - was rejected: "we don't have to assume anything".)
- **Support gets an Incentive section just like Sales**: MD creates the rule and gives it to a CEO (in the CRM: an **Operations Head**,
  `profiles.is_operations_head`, owner of departments through `department_operations_owner`), the CEO keeps a share and passes amounts down to
  the Department Head, the Department Head to the Team Lead, the Team Lead to the Team Member - the same pass-down screens Sales uses.
- **Custom incentives are earned by claim + approval** (the "B" mechanism): the employee claims it with a note / proof, **the CEO approves or
  rejects** (not the Department Head), and only an approved claim pays.
- **Money goes to the existing Wallet.** No new "My Earnings" page. The Wallet already shows `public.earnings` rows as "Incentive Credit".

## Goals

1. Incentive setup has a **Sales | Support** switch; Support rules work like Sales rules (cascade, pass-down, caps, start period, reversal).
2. The **For** list keeps Sales' three automatic events (Sale paid, Demo completed, Field visit completed) and adds **Custom (MD-defined)**.
   Support offers **Custom only** (no automatic Support events exist and none are assumed).
3. A custom rule's **name is the thing rewarded** ("5-star Google review", "Upsell closed"), with an amount per approved claim.
4. Employees see the custom rules that apply to them and can **claim** one; the **CEO** of their department approves/rejects; approval credits
   everyone in the chain their share, in the Wallet.

## Non-goals

- New automatic event types (e.g. ticket resolved). Adding one later is a developer task (a trigger calling `private.earn_event`).
- A new earnings / income page.
- Changing how Sales' three automatic events earn, or the Wallet, withdrawals, PIN, payouts.
- Multi-currency (see the demo pipeline design: earnings get a currency column there).

## Anti-goals (would make this a failure even if it works)

- One claim paying twice (double click, resubmission, two approvers at once).
- Someone approving their own claim, or a claim approved by a CEO who does not own the claimant's department.
- An edit to a rule changing money already earned (rules are never edited: ended and replaced, as today).

## Current state (what this builds on)

- `supabase/migrations/20270119000100_sales_incentives.sql`:
  - `incentive_rules` (event_type in SALE_PAID / DEMO_COMPLETED / VISIT_COMPLETED; SALE_PAID rules are scoped to an Operations Head and a
    product, `incentive_rules_sale_check`).
  - `incentive_allocations` (what each level passes down).
  - `earnings` (the ledger the Wallet reads).
  - `private.incentive_chain(profile)` (Team Member → Team Lead → Department Head → Operations Head; the Department Head is looked up with
    `private.incentive_sales_head`, i.e. the **SALES** function head of the department).
  - `private.earn`, `private.reverse_event`, `private.require_incentive_admin()` (Super Admin only).
- `20270207000100_employee_wallet.sql`: the Wallet is a view over `earnings` + `wallet_credits` + `payout_requests`.
- UI: Incentive setup in the Sales Head / Super Admin screens (`src/components/sales-head/...`); income view `src/lib/income.ts`.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Extend the Sales incentive engine** (department on rules, `CUSTOM` event, claims table) | One money engine, one set of tests, Wallet unchanged | **Chosen** |
| A separate Support incentive engine | Faster to start, but duplicates the money logic: two places for a payout bug, two ledgers into one Wallet | Rejected |

## Design

### Data (new migration, later than every migration on main; additive, safe to run twice)

- `incentive_rules`:
  - add `department_function text not null default 'SALES' check (in ('SALES','SUPPORT'))`.
  - allow `event_type = 'CUSTOM'` (drop/re-add the check constraint by name; same for `earnings.event_type`).
  - `CUSTOM` rules: scoped to an Operations Head like SALE_PAID (the cascade), `service_code` optional (a custom rule may or may not be about
    a product). Replace `incentive_rules_sale_check` with a check that keeps the SALE_PAID rule exactly as today and requires
    `scope_type = 'OPERATIONS_HEAD'` for CUSTOM.
  - `SUPPORT` rules may only be `CUSTOM` (check constraint).
  - optional `description text` (≤ 2000) for what counts and what proof to attach.
- `incentive_claims`: `id`, `rule_id`, `claimant_id`, `note` (1-2000), `evidence_file_id` (optional, the existing private file storage),
  `occurred_on date`, `status` PENDING / APPROVED / REJECTED / WITHDRAWN, `decided_by`, `decided_at`, `decision_note`, `created_at`.
  - unique partial index to stop exact duplicates: (`rule_id`, `claimant_id`, `occurred_on`, `md5(note)`) where status in PENDING/APPROVED.
  - RLS on, no table grants; access through security-definer functions.
- `earnings.event_ref` for a claim: `'CLAIM:<claim id>'` (fits the existing 3-80 char check).

### Chain for Support

`private.incentive_chain` gets a function parameter (default `'SALES'`): for `'SUPPORT'` the Department Head is the department's **SUPPORT**
function head (`private.department_head_of(dept, null, 'SUPPORT')`), same fallback rules (missing levels are left out; a Department Head who
is also the Operations Head is not counted twice). Sales callers keep calling it unchanged.

### Functions (security definer, `set search_path = ''`, revoke from public/anon, grant to authenticated)

- `incentive_rule_create(p)`: accepts `departmentFunction` and `eventType = 'CUSTOM'`; still Super Admin only.
- `incentive_allocation_set(...)`: unchanged logic, works for Support rules through the Support chain.
- `incentive_claimable_rules()`: the active CUSTOM rules whose chain includes the caller's level/department (what the employee may claim).
- `incentive_claim_submit(p)`: claimant = caller; rule must be active, CUSTOM, applicable to the caller; caller past the start period
  (`private.incentive_eligible`); `occurred_on` not in the future and within the rule's active period.
- `incentive_claim_withdraw(id)`: own PENDING claims only.
- `incentive_claims_for_me()`: own claims with status.
- `incentive_claims_to_decide(filters, page)`: for an **Operations Head**: PENDING claims of people in departments they own
  (`department_operations_owner`); for the Super Admin: all. Paged in the database.
- `incentive_claim_decide(id, approve, note)`:
  - caller must be the Operations Head owning the claimant's department (or the Super Admin); **never the claimant** (an Operations Head's own
    claim is decided by the Super Admin);
  - row lock (`for update`) on the claim; only PENDING can be decided (a second click / second approver gets `CONFLICT`);
  - on approve: for each level of the **claimant's** chain (`private.incentive_chain(claimant, function)`), call `private.earn(level
    profile, rule, 'CUSTOM', 'CLAIM:'||id, role, null, service_code, 1, that level's share, occurred_on)`. A level's share is what it holds
    for the rule minus what it passed down (exactly how SALE_PAID splits today; `private.incentive_amount`), the claimant's level getting what
    reached it. Respect `monthly_cap`. Idempotent: `earnings` is unique on (profile_id, rule_id, event_ref, role) and `private.earn` upserts.
  - reject requires a note.
- Reversal: an APPROVED claim can be **revoked** by the Super Admin with a reason → `private.reverse_event('CLAIM:'||id)`; Wallet shows a
  Reversal (existing behaviour).
- Audit log for submit / decide / revoke; notifications: CEO on submit, claimant on decision.

### Screens

- **Incentive setup** (Super Admin): `[ Sales | Support ]` switch; For list: Sales = Sale paid / Demo completed / Field visit completed /
  Custom; Support = Custom. Custom shows Name + Description + amount per approved claim + CEO + optional product + monthly cap.
- **Pass-down** screens for CEO / Department Head / Team Lead: the existing ones, filtered by the switch.
- **Claims to decide** (Operations Head; Super Admin sees all): list (paged, 10 per page as elsewhere), claim detail with note and evidence,
  Approve / Reject with note.
- **Claim an incentive** (every Sales and Support employee who has a claimable rule): from their dashboard's Wallet area - a list of rules they
  can claim and their claims with status. No new earnings page: approved claims appear in the Wallet as Incentive Credit.

### API

Routes next to the existing incentive routes in `server/routes.ts` → controller → service (Zod schemas in `shared/validation.ts`, types in
`shared/contracts.ts`, one feature block each) → repository → the functions above.

## Tests

- SQL: Support chain resolution; CUSTOM rule creation rules (Support only CUSTOM; SALE_PAID unchanged); claim submit eligibility (start
  period, rule applies, not future); decide permissions (other department's CEO refused, own claim refused, Super Admin allowed);
  double-decide → CONFLICT; approval credits each level once, respects the monthly cap; revoke reverses; Wallet balance equals ledger.
- API integration block; unit tests for validation; browser test for the claim and decide screens.

## Rollout

One migration to run in the Supabase SQL editor (listed in the PR). Before it runs the new screens show "not available yet" (as other
features do); Sales incentives keep working throughout.

## Left to the builder

Exact screen placement inside each dashboard; wording; evidence file size/type limits (reuse the existing upload rules).
