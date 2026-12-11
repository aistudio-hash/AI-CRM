# Plan: Sales Executive → Appointo → Business Associate

The design is in `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md` ("Appointo for a Sales Executive"). This file is the plan it was built from.

1. **What changes.**
   * Lead details and My Leads: Send to Appointo, which becomes View in Appointo once sent.
   * The Sales Executive's Appointo: the three status tabs and Schedule demo.
   * The Business Associate's Assigned Leads and Demo dashboard: the request source badge, the source filter, the details, and the Appointo
     status filter.
   * The Telecaller's My Demos: the three status buttons.
2. **Data.** Three nullable columns on `ba_contacts` (who asked, when, their kind), one index and one trigger. Nothing else is new: the lead,
   the contact and the demo are the existing rows.
3. **Permissions.** All in the database:
   * Only a Sales Executive may send, only their own lead, only within their department, and only to a Business Associate of that department.
   * The Business Associate lists are unchanged in who sees what.
4. **API.**
   * `POST /demo-pipeline/leads/:id/send-to-appointo`, `GET /demo-pipeline/appointo/status`, `GET /demo-pipeline/appointo/mine`.
   * `source` / `appointo` filters on `GET /ba/assigned-leads` and `GET /demo-pipeline/board`.
5. **Edge cases.**
   * Double click: a lock in the button, the row lock in the database, and the unique contact per lead.
   * A department with no Business Associate: a clear error.
   * Another department, or a converted lead: refused.
   * A cancelled demo can be sent again.
   * Before the migration: the button is hidden, the list falls back, and the filters are not called.
6. **Impact.**
   * Telecaller hand-over, booking and notifications are unchanged except for the wording of the Business Associate's notice, which now
     names the booker's role.
   * `ba_assigned_leads` / `ba_demo_board` keep their signatures.
7. **Tests.** SQL, unit and API. Each includes refusals for another role, someone else's lead, another department and a visitor.
8. **Rollout.** Run `20270429000100_appointo_sales_executive.sql` after the code is deployed. The code works before it is run.
