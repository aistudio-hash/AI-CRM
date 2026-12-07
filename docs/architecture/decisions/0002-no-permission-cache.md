# ADR-0002: Who the caller is, is never cached

- **Status:** Accepted (proposed and rejected three times: October and November 2026, December 2026)
- **Date recorded:** 5 December 2026

## Context

Every API request starts with one database call, `api_session`, which returns the profile, account status, active department and rate-limit result. Caching it for a few seconds would save one round trip per request.

## Alternatives considered

1. Cache the answer per token for 10 to 15 seconds in the Worker.
2. Verify the token locally and cache the profile.
3. Keep one call per request.

## Decision

Keep one call per request.

## Evidence

`api_session` also carries the account status and the active department chosen by request headers. A cached answer would keep a suspended or demoted person in for the cache's lifetime and could return the wrong department to a head working in several. Worker instances share no memory, so a cache would also be inconsistent between them. The call's share of database time was about 16% on the hosted project's statistics: it is simply the count of requests.

## Consequences

- **Benefit:** Revocation takes effect on the next request. No stale-authorisation class of bug exists.
- **Trade-off:** One round trip per request that cannot be removed. The lever is fewer requests per screen, not a cheaper sign-in check.
- **Implications:** Security: decisive. Performance: a fixed cost per request. Infrastructure: no KV or Durable Object needed.

## Reconsider when

If production measurements show `api_session` itself (not the number of requests) dominating, and a design exists that still reflects a status or scope change immediately.
