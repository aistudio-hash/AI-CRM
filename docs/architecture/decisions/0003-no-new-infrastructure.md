# ADR-0003: No Hyperdrive, Redis, KV, Durable Objects, queues or replicas without a measured need

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

The stack is one Worker, one PostgreSQL behind self-hosted Supabase, and R2. Several additions are commonly suggested for a Worker-plus-Postgres application.

## Alternatives considered

1. Cloudflare Hyperdrive.
2. A shared cache (Redis, KV, Durable Objects).
3. Cloudflare Queues for background work.
4. A read replica or a second database.

## Decision

None of them, for now.

## Evidence

Hyperdrive pools direct PostgreSQL connections from a Worker; this Worker opens none (all access is HTTPS to PostgREST), so there is nothing for it to pool. No measured problem needs a shared cache, and shared caches of authenticated data are the usual route to showing one person another's records. Background work already has claim-and-lease queues in the database and fits the cron budgets. Every slowdown found so far was per-row work inside a function, fixed in SQL at no infrastructure cost.

## Consequences

- **Benefit:** No new service to pay for, secure, monitor and fail.
- **Trade-off:** If a future need is real, it starts from zero.
- **Implications:** Security: fewer places for data to leak. Performance: unaffected (the bottlenecks were elsewhere). Infrastructure: none added.

## Reconsider when

A measured bottleneck that these specifically solve: for example a sync that can no longer cover all accounts within its interval (queues), or reporting load that provably competes with interactive use (a replica).
