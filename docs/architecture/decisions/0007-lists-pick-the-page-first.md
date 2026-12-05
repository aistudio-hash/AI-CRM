# ADR-0007: A list with joined details selects the page by id, then reads the details

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

PostgREST builds embedded relations as lateral joins placed before `ORDER BY ... LIMIT`. For the pipeline list this meant fetching the owner, creator, services and onboarding row of all 32,000 matching leads to return 25 (2.2 s per page).

## Alternatives considered

1. Move the list into a database function that pages first.
2. Two requests: ids of the page (filters, order, range, exact count), then the details for those ids.
3. Drop the embedded details and let the screen ask for them.

## Decision

Two requests, in the repository (`PipelineRepository.list`).

## Evidence

Measured on 100,000 customers: 2.2 s → 0.3 to 0.4 s under load. The list has about 25 filters built in TypeScript; moving them into SQL would duplicate that logic and need its own equivalence proof.

## Consequences

- **Benefit:** About twenty times less database work at that size, with the filter code untouched and the response unchanged.
- **Trade-off:** One more round trip per list, which costs a little on a very small list.
- **Implications:** Security: both requests run as the caller; row-level security applies to each. Performance: as above. Infrastructure: none.

## Reconsider when

If the round trip to the database is measured to be large in production, move the list into one function with an equivalence test.
