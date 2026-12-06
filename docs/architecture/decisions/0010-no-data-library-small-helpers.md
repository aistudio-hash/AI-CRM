# ADR-0010: No data-fetching or state library; a few small helpers instead

- **Status:** Accepted (existing practice; confirmed December 2026)
- **Date recorded:** 5 December 2026

## Context

The frontend uses React state, a typed API client and hooks. It had real problems a library would address: duplicate downloads, out-of-order answers, no cancellation, whole-list refetches.

## Alternatives considered

1. Adopt TanStack Query (or SWR) across the app.
2. Adopt it for new screens only.
3. Fix the specific problems with small helpers in the existing style.

## Decision

Small helpers: in-flight GET sharing in the API client, `sharedLoad`, `useLatestRequest`, `lazyPage`, the shared Realtime channel.

## Evidence

Several hundred component files load data their own way; converting them is a rewrite with regression risk and no measured need, and adopting a library for new screens only would leave two competing patterns. The helpers fixed the measured problems in a few dozen lines each.

## Consequences

- **Benefit:** One way of doing things; no new dependency; fixes landed incrementally.
- **Trade-off:** No general cache, no automatic background refetch, no request cancellation yet (an older request finishes and is ignored).
- **Implications:** Security: nothing kept between requests, so nothing to leak after sign-out. Performance: the measured problems are fixed. Infrastructure: none.

## Reconsider when

If a screen needs something the helpers cannot express without becoming a small library themselves (for example optimistic updates across many screens).
