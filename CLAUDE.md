# CLAUDE.md

The instructions for this repository are in **`AGENTS.md`**, which is the single canonical file for every coding agent. They are
imported here so that Claude Code loads them:

@AGENTS.md

Nothing in this file adds to or overrides `AGENTS.md`. Keep it that way: put rules in `AGENTS.md` and knowledge in `docs/engineering/`
(start at `docs/engineering/README.md`).

For Claude Code specifically:

* The detailed guides in `docs/engineering/` are **not** loaded automatically. Open the ones the table in `AGENTS.md` §0.2 names for the task.
* A session in the cloud runs in a container that is discarded: commit and push work in progress to the task's branch, and leave the
  hand-over note described in `AGENTS.md` §10 before stopping.
* Long suites (`npm run test:db` about 25 minutes, `npm run test:unit` about 20) are best started in the background while other work continues.
  Which suites a change needs, and when, is `AGENTS.md` §6. They need a throw-away PostgreSQL in the container (`TESTING_GUIDE.md` §2): the
  test-database guard refuses any other server.
