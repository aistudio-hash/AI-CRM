# ADR-0009: An inbound endpoint with no secret configured refuses

- **Status:** Accepted, December 2026
- **Date recorded:** 5 December 2026

## Context

The lead webhook accepted unauthenticated requests until `WEBHOOK_SECRET` was set, so that existing senders kept working during set-up. It wrote with the service-role key.

## Alternatives considered

1. Keep 'open until configured'.
2. Refuse when unconfigured.
3. Refuse, with an explicit setting to accept unsigned requests.

## Decision

Refuse (503), with `WEBHOOK_ALLOW_UNSIGNED=true` as the deliberate, visible opt-out. Every other internal endpoint already refused.

## Evidence

A forgotten setting should fail loudly on the testing site, not silently accept the internet in production.

## Consequences

- **Benefit:** A missing secret is noticed at once.
- **Trade-off:** A deployment without the secret loses inbound leads until it is set: a release-note item.
- **Implications:** Security: closes an anonymous write path. Performance and infrastructure: none.

## Reconsider when

Not expected. The opt-out should be removed once no sender needs it.
