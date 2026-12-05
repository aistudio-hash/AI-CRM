# ADR-0011: Migrations are run by hand, so code and database must work in either order

- **Status:** Accepted (existing practice)
- **Date recorded:** 5 December 2026

## Context

A merge deploys the code automatically within minutes. A migration is pasted into the SQL editor by the owner, on the testing database and later on production, possibly days after the code.

## Alternatives considered

1. Automate migrations in the deploy.
2. Keep them manual and require compatibility both ways.

## Decision

Manual, with the rule that the code works before its migration is run and the migration works with the old code; every migration is safe to run twice and carries its rollback in its header.

## Evidence

The owner controls when the production database changes. The SQL editor may run statements on different connections, hence no temporary tables.

## Consequences

- **Benefit:** A release cannot break because one half arrived first; a migration can be re-run safely.
- **Trade-off:** Features need a fallback path until the migration runs; the latest definition of a function must be found among many files.
- **Implications:** Security: no deploy credential can alter the database. Performance: none. Infrastructure: none.

## Reconsider when

If migrations are ever automated: then the both-orders rule can relax, with a rollback plan per migration.
