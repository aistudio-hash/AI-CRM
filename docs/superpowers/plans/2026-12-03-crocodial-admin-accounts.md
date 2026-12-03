# Crocodial Admin-account integration: plan

## Requirements (restated)
- One connection per Crocodial Admin account (one token); the sync reads the whole account; department/division access is by mapping only.
- Token settings renamed: `CROCODIAL_TOKEN_DTALK`→`DIVYA`, `MPILLAR`→`RESHMA`, `WABASTAR`→`AARTI`, without losing connections, mappings or synced data.
- Super Admin sees account, branch and user structure with mapped / unmapped state; unmapped data is never on an operational dashboard.
- No auto-mapping by name; no CRM permission from the Crocodial hierarchy; overlap between tokens is reported, never merged.

## Plan
1. **What changes:** Super Admin > Crocodial Integration gets an "Account overview" per connection; a token for another account is refused with a reason; a department link on a multi-branch account must choose its branch.
2. **Data:** no new tables. Migration `20270327000100_crocodial_admin_accounts.sql`: credential-ref rename (idempotent), identity guard in `croc_store_directory`, branch guards in `croc_department_link_save` / `croc_department_link_branch_set` / `croc_mapping_create`, read function `croc_account_overview`.
3. **Permissions:** `croc_account_overview`: Super Admin (MD) all; CEO only connections they manage; everyone else FORBIDDEN. Visibility of leads/calls unchanged (`croc_can_view`).
4. **API:** `GET /crocodial/connections/:id/account`; type `CrocodialAccount` in `shared/contracts.ts`.
5. **Edge cases:** first test of a connection (empty directory) is allowed; a renamed ref is never moved onto a name another connection uses; a re-run changes nothing; accounts with no mapped user show everything as unmapped.
6. **Impact:** sync code is unchanged. The one behaviour change is the branch requirement on multi-branch accounts (tests updated deliberately).
7. **Tests:** `crocodial_admin_accounts_test.sql` (rename, guards, counts, overlaps, no token text, FORBIDDEN cases, visibility), updated `crocodial_branches_test.sql`, unit test for the conflict message, browser test for the overview.
8. **Rollout:** run the migration, set the three server settings, Test connection on each, choose a branch per link, map people.

## Not built (no verified API support)
Managers / branch heads / roles; a per-branch sync (no verified branch filter on leads or calls).
