# Crocodial for Wabastar Sales: implementation plan

Request: connect Crocodial's **Wabastar** branch (Branch Head: KRISHNAVENI YERRAMREDDY) to **Wabastar · Sales** only, as its own connection
(own Crocodial account and API token). Wabastar Support stays out. Reuse the shared integration. Branch: `feature/crocodial-wabastar-sales-integration`.

## Decision: configuration only

The shared integration already supports everything Wabastar needs (checked against the code, the live schema and a new database test):

| Need | Where it already lives |
|---|---|
| Independent connection, own token | `crocodial_connections` (stored encrypted key or `CROCODIAL_TOKEN_*` secret); one connection per Crocodial account; a credential name is used once |
| Department + division by id | `crocodial_rollout` / `crocodial_department_links`: department id + `SALES` only (check constraint) |
| Branch of the account | `branch_external_id` on the link and on every mapping (`20270321000100`, already on the live database) |
| Employee mapping | `croc_mapping_create/approve`: by Crocodial user id, one-to-one, Sales members only, audited, never by name |
| Role-based visibility | `private.croc_can_view` in every function (self / Team Lead / Department Head and Operations Head scope / MD) |
| Status mapping per account | `crocodial_status_mappings` keyed by (connection, status): independent per connection |
| Leads / calls / tag filters | `croc_reconcile` (Off / Preview / Import), `croc_calls_search`, lead tag columns (`20270322000100`, live) |
| Sync | per connection: leased, rate-limited, retried, logged; "Sync New Data" is scoped to the caller's connections |
| Dashboards | existing Sales dashboards, Telecaller / BA sections, team panel, period presets |

Wabastar's Support is **not** a separate department row (unlike D Talk's Wabatalk): it is a division of the same department. The division checks above are what
isolate it, and the new test proves them for this shape.

## What this branch adds

1. `supabase/tests/crocodial_wabastar_test.sql` (registered in `supabase/tests/run.sh`): Wabastar next to M Pillar and D Talk, each with its own account.
2. The runbook section "Wabastar Sales" in `docs/CROCODIAL_INTEGRATION.md` with the exact Super Admin steps.

No migration, no table, no code change: none is needed. The Wabastar live rollout row and connection are created by the Managing Director on the Super Admin page.

## Not done here (needs Wabastar's token)

Live verification (test connection, branch id, user list, status list, first sync) needs the Wabastar token. It is entered by the Managing Director on the page, never in the repository.
