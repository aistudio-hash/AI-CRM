# Crocodial for DTalk Sales: implementation plan

Request: connect Crocodial's **DTalk** branch (Branch Head: Divya) to **D Talk Corporation · Sales** only. DTalk Support stays out. Reuse the
existing integration. Branch: `feature/crocodial-dtalk-sales-integration`.

## What already exists (reused, not duplicated)

The current integration (`docs/CROCODIAL_INTEGRATION.md`) is already a configurable, multi-department connector.

| Need | Already in place |
|---|---|
| Department + division mapping by id | `crocodial_rollout` and `crocodial_department_links` (department id + division; the division check allows **SALES only**, so Support cannot be linked) |
| Scalable to more branches and departments | connections × department links, configured in Super Admin → Crocodial Integration; a CEO can run the departments they lead |
| Secure credentials | key encrypted with `AUTOMATION_SECRET_KEY`, or a `CROCODIAL_TOKEN_*` server secret; never sent to the browser |
| Employee mapping | `crocodial_employee_mappings`: connection + Crocodial user id ↔ CRM profile + department + division + role snapshot + status. Proposed, then approved by a person; never matched by name; one-to-one per account; audited |
| Branch head gets no CRM rights | CRM rights come only from the profile's role. Crocodial roles are never read |
| Role-based visibility | `private.croc_can_view` (self; Team Lead → only people they lead; Department / Operations Head → `scopes_of` department + division; MD everything). Every screen reads through it, in the database |
| Sync | per connection: rate-limited (1.2 s, 429 back-off), paged, checkpointed (incremental), leased (no two runs at once), retried, logged (`crocodial_sync_runs`); 401/403 become health states; scheduled hourly + "Sync" buttons scoped to the caller's departments |
| Leads | `crocodial_crm_lead_links`: one link per (connection, Crocodial lead); matching by phone / e-mail inside the department; source "Crocodial"; Off / Preview / Import per department; no welcome WhatsApp; never past the lead stage (no customer, onboarding, Meta or delivery) |
| Dashboards | My Crocodial Activity (Telecaller, BA, member), Team panel (Team Lead / heads / MD) with totals, per-day chart, per-person table and drill-down, Sales head Telecaller and BA sections (separate metrics), refresh bar with last sync |

## Gaps this branch closes

1. **Crocodial branches.** A department link has no branch, and a mapping records no branch. When one Crocodial account holds several
   branches (M Pillar's branch and the new DTalk branch), nothing stops a DTalk Crocodial user being mapped into M Pillar Sales or the other
   way round.
   - Add `branch_external_id` to `crocodial_department_links`. It is the branch of the account this department link serves. Empty means every
     branch, which is today's behaviour, so M Pillar is unchanged.
   - Add `branch_external_id` to `crocodial_employee_mappings`, set when the mapping is proposed.
   - A link with a branch accepts only Crocodial users of that branch.
   - A branch serves one department per connection.
   - New audited function `croc_department_link_branch_set`, for the MD or the connection's manager.
2. **Mapping record.** The mapping JSON gains the branch id and name, and the last successful sync (the connection's last complete read).
3. **Super Admin.** A branch picker on each department link, and the branch and last sync shown on each mapping.
4. **Period presets.** Add Yesterday, This week and This month to the existing Today / 7 / 30 / 90 / custom, in the personal and team panels.
5. **Runbook.** The exact DTalk configuration steps (rollout, connection or link, branch, mappings, Preview → Import) in
   `docs/CROCODIAL_INTEGRATION.md`.

## Not built (and why)

- **Separate sync per branch inside one account.** One Crocodial token reads the whole account. The Outbound API has no branch filter that
  this integration has verified, so none is assumed. With a second token (a separate Crocodial account), DTalk is its own connection and
  syncs on its own, and the M Pillar connection is never contacted by a DTalk sync. With one shared account, one read serves both branches.
  The data is then split by mapping and branch, and nobody sees the other department's people.
- **Demo figures from Crocodial.** Crocodial has no demo data. Demos keep coming from the CRM demo schedule, as today.
- **Automatic mapping by e-mail.** The sync deliberately drops Crocodial e-mails, so mappings stay proposed and approved by a person.

## Risks checked by tests

- M Pillar links with no branch behave as before.
- A wrong-branch mapping is refused.
- A branch cannot serve two departments.
- DTalk Support cannot be linked, and a Support head sees no DTalk Sales activity.
- A Team Lead sees only their own team.
- A Crocodial branch head gets nothing extra.
- Re-running the migration is safe.
