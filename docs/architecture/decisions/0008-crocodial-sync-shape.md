# ADR-0008: Crocodial sync: periodic, per account, two accounts at a time, full re-read only on demand

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

Five Admin accounts are read by a cron with a time budget. The sync had run every two hours instead of hourly, read accounts in a fixed order so the last were cut off, and any employee's Refresh could start a full rewrite of an account.

## Alternatives considered

1. Read all accounts at once.
2. Keep one at a time and lengthen the budget.
3. A small pool, oldest first.
4. A queue per account.

## Decision

Top-ups on the configured interval (default hourly, less half a tick so the due check cannot skip); two accounts at a time, oldest sync first; unchanged rows are not rewritten; the weekly full re-read only from the Super Admin's Sync now.

## Evidence

Each account has its own token and rows, so two can run side by side without sharing a rate limit; the database server has four shared cores, so the pool is kept small. Tests: `crocodial_sync.test.ts`, `crocodial_sync_order_test.sql`.

## Consequences

- **Benefit:** Every account gets its turn; data is at most an interval old; no rewrite storm in working hours.
- **Trade-off:** Not real time. Records deleted in Crocodial are noticed only at a full re-read.
- **Implications:** Security: unchanged. Performance: two concurrent writers on the database; about twice as many runs as before the interval fix. Infrastructure: none.

## Reconsider when

More than about ten accounts, or a run that can no longer cover all accounts within the interval (then a queue per account); a verified Crocodial webhook (then event-driven updates).
