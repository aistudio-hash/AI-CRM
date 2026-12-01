# Crocodial leads, owner link and demos: implementation plan

> Executed inline (the user asked for the whole build without stopping). Steps use checkbox syntax.

**Goal:** build `docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md`.

**Architecture:** three additive migrations (owner link and history move; `croc_leads_v2`; demo requests), the sync's extra per-page store and the
demo scan, thin API routes, and four UI pieces (Leads page, Demos to assign, admin tools, nav wiring). Every rule lives in the database.

**Spec:** `docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md`

## Global constraints

- Nothing is written to Crocodial. "Allow changes" stays off.
- Additive migrations only, safe to run twice. Applied migrations are never edited.
- No pay per call. The demo Telecaller share goes to the request's credited Telecaller.
- No native alert/confirm (AppFeedback). Mobile first.

## Review focus

1. A cancelled demo whose Crocodial status was never changed must not re-queue straight away (tested).
2. A move onto a user that already belongs to someone in the period must be refused (implemented; covered by the overlap check).
3. The backlog must open once, and a second sync must open nothing (tested).
4. A Telecaller must never see another Telecaller's leads or requests (tested).
5. An unmapped Telecaller's request must require the Team Lead to choose who to credit (implemented; validation message).

---

### Task 1: Owner login and history move (`20270325000100_crocodial_owner_link.sql`)

- [x] `crocodial_ext_people_seen`, `crocodial_ext_leads.latest_remark / assigned_to_name / created_by_name`, `crocodial_ext_employees.unlisted` (kept from being marked missing), `crocodial_connections.lead_owner_fallback`
- [x] `croc_sync_store_extra(connection, resource, rows)` (service role)
- [x] `croc_unlisted_users(connection)`, `croc_unlisted_link(connection, external, profile | null, department)`
- [x] `croc_mapping_move(mapping, to_external, reason, apply)`: preview / apply, the old mapping ends at its own start, the new one starts at the old start, telecaller weeks recalculated, audited
- [x] `croc_lead_owner_fallback_set`, `croc_connection_json` + `leadOwnerFallback`

### Task 2: Leads page (`20270325000200_crocodial_leads_v2.sql`)

- [x] `croc_leads_v2(f jsonb)`: scope MINE / TEAM / DEPARTMENT / ALL / profile; search, status chips, created ranges, import, product, called, source, owner; sort and 25 / 50 / 100 paging

### Task 3: Demo requests (`20270325000300_crocodial_demo_requests.sql`)

- [x] `crocodial_demo_statuses`, `crocodial_demo_requests`, `ba_demos.booked_via` + `CROCODIAL`
- [x] `croc_demo_scan`: clear closed requests, refresh open ones, open new ones (backlog once, re-queue only after leaving), one notice per Team Lead
- [x] `croc_demo_requests`, `croc_demo_request_options`, `croc_demo_request_assign`, `croc_demo_request_dismiss`
- [x] Trigger: a completed or cancelled demo closes the request and reminds the Telecaller. `ba_demos_incentives` pays the credited Telecaller.

### Task 4: Server, API, UI, docs, tests

- [x] `server/crocodial/sync.ts`: `personName`, `storeExtra`, `scanDemos` (never throw); unit tests in `crocodial_sync.test.ts`
- [x] contracts, validation, repository, service, controller, routes, `crocodialApi`
- [x] `CrocodialLeadsPage`, `CrocodialDemoRequests`, `CrocodialOwnerTools` / `MoveMappingDialog`; nav on the Team Lead, Department Head / CEO and Super Admin dashboards, and the Telecaller home
- [x] DB test `supabase/tests/crocodial_leads_demos_test.sql` (in `run.sh`)
- [x] `docs/CROCODIAL_INTEGRATION.md`

Verify with `npm run typecheck`, `npm run test:db` and the Crocodial unit tests.
