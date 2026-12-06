# ADR-0006: Totals shown to people are exact

- **Status:** Accepted (existing practice; confirmed December 2026)
- **Date recorded:** 5 December 2026

## Context

Lists show 'of N' totals and dashboards show counts. Exact counts must visit every matching row; on a large table an estimate is far cheaper.

## Alternatives considered

1. `count: 'estimated'` or a capped total ('over 10,000').
2. A summary table per day, kept by the writer.
3. Exact counts, with the query made cheap.

## Decision

Exact counts. The cost is attacked by making the counted set cheap to read (indexes, set-based scopes, counting narrow rows before joining details).

## Evidence

These are business numbers: leads, calls, money, people. A total that is 'about right' reads as a bug or as missing records. After the rewrites, exact totals are affordable at 100,000 customers and for a month of 2,000,000 calls.

## Consequences

- **Benefit:** People can trust the numbers.
- **Trade-off:** The whole-history, whole-company views stay slow (the calls list over all 2,000,000 calls: 3 to 4 s on the benchmark).
- **Implications:** Security: counts are restricted exactly like the list. Performance: the known remaining cost. Infrastructure: none.

## Reconsider when

If a specific view must cover years of data interactively: then a daily summary table reconciled against the raw rows (roadmap §5), or a total the screen labels as approximate, decided with the owner.
