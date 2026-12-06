# ADR-0001: The database is the security boundary; the API acts as the caller

- **Status:** Accepted (in place since the Supabase backend; confirmed by the December 2026 audit)
- **Date recorded:** 5 December 2026

## Context

The API runs on Cloudflare and reaches PostgreSQL through PostgREST. Permissions depend on relationships (same team, same department and side, direct Team Lead), not on a flat role list. Where the rules live decides what a bug in a screen or an endpoint can expose.

## Alternatives considered

1. Enforce permissions in the API (middleware and services), with the database trusting the API's service key.
2. Enforce them in the database: row-level security and `security definer` functions that identify the caller themselves; the API forwards the caller's token.

## Decision

The second. Every data access is made as the signed-in person (`createUserClient`, `server/db/supabase.ts`); rules live in policies and functions with `set search_path = ''`; the API repeats a check only for a clearer message. The service-role key is limited to a listed set of uses (`docs/engineering/SECURITY_GUIDE.md` §3).

## Evidence

Audit, December 2026: 376 tables all with row-level security, no open policy, no privileged function without a pinned `search_path`, signed-out visitors can call three functions, and no case found of a user-supplied id reaching a privileged query without a database check as the caller.

## Consequences

- **Benefit:** A stolen token or a direct PostgREST call gains nothing its owner could not do. Business rules have one home.
- **Trade-off:** Logic in SQL is harder to test interactively and easy to make slow (per-row helpers). Mitigated by the SQL suite, the equivalence-test method and the scale benchmarks.
- **Implications:** Security: the strongest position available. Performance: permission helpers run inside queries, so they must be set-based (ADR-0004). Infrastructure: none.

## Reconsider when

If a requirement cannot be expressed in the database at acceptable cost, or the data layer stops being PostgREST.
