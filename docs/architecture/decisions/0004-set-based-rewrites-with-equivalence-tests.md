# ADR-0004: Hot database functions are rewritten set-based and proven by comparison with the previous body

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

Several functions and policies evaluated a helper once per row and became unusable at realistic volumes (customers row-level security, the Department Head lead list, the Crocodial calls list and sync status, the scope overview). Rewriting permission-bearing SQL risks changing who sees what.

## Alternatives considered

1. Leave the functions and raise time limits or hardware.
2. Rewrite and rely on the existing tests.
3. Rewrite, keep the previous body in a test, and require identical results for several roles and many arguments.

## Decision

The third, every time.

## Evidence

Five rewrites done this way: `customers_rls_equivalence_test.sql`, `head_leads_speed_test.sql`, `crocodial_calls_fast_path_test.sql` (1,232 requests compared), `crocodial_sync_status_fast_test.sql`, `dashboard_scope_overview_fast_test.sql`. Gains from 3× to over 50×, with no difference in results found.

## Consequences

- **Benefit:** Speed without a change in behaviour, and a test that fails if a later edit widens or narrows a scope.
- **Trade-off:** The tests take time in the suite (about a minute each) and carry a copy of old SQL. Where an order is only partly defined, lists are compared as sets.
- **Implications:** Security: the scope cannot drift unnoticed. Performance: the point. Infrastructure: none.

## Reconsider when

Never for the method. A particular equivalence test may be removed once the old body is no longer a meaningful reference (for example after a deliberate rule change, which then gets its own tests).
