# ADR-0005: No single call that merges the sign-in requests

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

About 12 to 14 API calls fire at every staff sign-in before the dashboard's own calls. A single 'boot' or batch endpoint would replace them with one request and one sign-in check.

## Alternatives considered

1. A fixed `/boot` endpoint returning everything the shell needs.
2. A generic batch endpoint, with the browser coalescing GETs issued in the same tick.
3. Keep separate calls; remove the ones that are not needed.

## Decision

Keep separate calls. The unneeded ones were removed (the legacy lead read for everybody) and repeated downloads are shared.

## Evidence

The browser already sends these requests side by side over one connection, so merging them saves database work (one sign-in check instead of twelve) but not waiting time. A merged answer waits for its slowest part, so fast widgets would get slower. The database was not short of CPU for these calls.

## Consequences

- **Benefit:** Independent parts of the screen keep loading independently; a failed part does not fail the others.
- **Trade-off:** About twelve `api_session` calls per sign-in remain.
- **Implications:** Security: no change. Performance: neutral on waiting time; forgoes a saving in database calls. Infrastructure: none.

## Reconsider when

If production statistics show the sign-in burst is a real share of database load, or the round trip from the Worker to the database turns out to be much slower than the browser's to the Worker (then a server-side fan-out would help).
