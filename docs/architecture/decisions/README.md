# Architectural decision records

Why the significant choices in this CRM were made, with the evidence, so that they can be followed with understanding and revisited
when the evidence changes. An ADR is not a prohibition: each ends with the conditions under which to reconsider it.

Read the relevant ones before reversing a design choice or proposing something on the "considered and not done" list
(`docs/engineering/PERFORMANCE_GUIDE.md` §5).

| ADR | Decision |
| --- | --- |
| [0001](0001-database-is-the-security-boundary.md) | The database is the security boundary; the API acts as the caller |
| [0002](0002-no-permission-cache.md) | Who the caller is, is never cached |
| [0003](0003-no-new-infrastructure.md) | No Hyperdrive, Redis, KV, Durable Objects, queues or replicas without a measured need |
| [0004](0004-set-based-rewrites-with-equivalence-tests.md) | Hot database functions are rewritten set-based and proven by comparison with the previous body |
| [0005](0005-no-boot-endpoint.md) | No single call that merges the sign-in requests |
| [0006](0006-exact-totals.md) | Totals shown to people are exact |
| [0007](0007-lists-pick-the-page-first.md) | A list with joined details selects the page by id, then reads the details |
| [0008](0008-crocodial-sync-shape.md) | Crocodial sync: periodic, per account, two accounts at a time, full re-read only on demand |
| [0009](0009-inbound-endpoints-fail-closed.md) | An inbound endpoint with no secret configured refuses |
| [0010](0010-no-data-library-small-helpers.md) | No data-fetching or state library; a few small helpers instead |
| [0011](0011-migrations-by-hand-code-first.md) | Migrations are run by hand, so code and database must work in either order |

## Writing one

Write an ADR when a choice sets a pattern others will follow, rejects an obvious alternative, or would be expensive to rediscover.
Not for routine changes. Copy the shape of an existing file:

```
# ADR-NNNN: <the decision, as a statement>

- Status: Proposed | Accepted | Superseded by ADR-NNNN
- Date recorded:

## Context                   the situation and the problem, with the constraints that matter here
## Alternatives considered   the real options, numbered
## Decision                  which one, concretely (files, functions)
## Evidence                  measurements, tests, findings: what makes this more than an opinion
## Consequences              benefit; trade-off; security, performance and infrastructure implications
## Reconsider when           the conditions that would justify a different answer
```

Number it next in sequence, add it to the table above, and link it from the guide it affects. To change a decision, write a new ADR
that supersedes the old one and mark the old one; do not rewrite history.
