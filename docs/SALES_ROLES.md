# Sales Executive and Business Associate: who is who

Both are **Team Members of a Sales team** and both open the **same Sales dashboard** (the Business Associate dashboard, `/business-associate/dashboard/:id`, see
`SALES_DASHBOARD_MERGE.md`). The only difference is the *Sales role* on the profile.

| | **Sales Executive** | **Business Associate** |
| --- | --- | --- |
| Who | A Sales Team Member with **no special Sales role** (the default for everyone added to a Sales team) | A Sales Team Member who has been given the **Business Associate** role |
| How it is set | Nothing: *no Sales role* **is** the Sales Executive | Staff Management → Sales Role → *Business Associate* |
| Dashboard | the Sales dashboard (title: **Sales Executive Dashboard**) | the same Sales dashboard (title: **Business Associate Dashboard**) |
| Works | their own leads from first contact to onboarding: Leads, Potential, Customer onboarding, Part payments, My Customers, Tasks & Follow-ups, My Tasks, Field Visit, Calendar, Quotations, Subscriptions, Invoices, Delivery Queue, Chat, Reports, Raise an Issue | everything a Sales Executive does, **and** the contacts Telecallers hand over (BA Tasks), their quotations, demo schedule and scope of project; Business Associate incentives apply (`SALES_INCENTIVES.md`) |

The other Sales roles are unchanged: **Telecaller** (own dashboard), **Sales Team Lead**, **Sales Department Head**, and **Influencer**, **Visit Sales**, **Business Partner**
(no dashboard yet: a notice page).

## What did not change

* **The dashboard and its pages** are the same for both: one dashboard, each page exists once. Permissions are enforced by the API and the database from the profile, as before.
* **The database.** `profiles.sales_sub_role` still holds `TELECALLER`, `BUSINESS_ASSOCIATE`, `INFLUENCER`, `VISIT_SALES`, `BUSINESS_PARTNER` or nothing. A Sales Executive is *nothing*,
  because dozens of rules (lead scope, field visits, incentives, Crocodial, ...) already read "no Sales role" as a plain Sales member; adding a stored value would have changed all of them.
  No migration.

## What changed (names and definitions only)

* `shared/contracts.ts`: `SALES_EXECUTIVE_LABEL`, `SALES_ROLE_DEFINITIONS` (who each role is and what it does), `salesRoleLabel(subRole)` (Sales Executive when no role is set).
* **Staff Management:** the Sales Role dropdown names the default choice *Sales Executive (no special Sales role)* next to *Business Associate* and explains both; a Sales member without a role is listed
  as *Sales Executive* (it used to say *No Sales role*).
* **Dashboard names:** the default Sales dashboard is called *Sales Executive Dashboard* (sign-in preview, Staff Management "will open"), the Business Associate's stays *Business Associate Dashboard*;
  the role shown in the dashboard header is *Sales Executive* or *Business Associate*.
* **Dashboard Explorer:** the Sales Team Member position is shown as *Sales Executive*.

## Making someone a Business Associate (or back)

Super Admin / the people allowed to manage staff: *Staff Management* → the employee's *Sales role* dropdown → *Business Associate* (or *Sales Executive* to remove the role). The change takes effect on their next page load.

## Tests

`supabase/tests/sales_dashboard_routing.test.ts` (27 checks: both roles open the same dashboard, the labels, "Sales Executive is not a stored role"), `ui_designstudio_roles.test.mjs`
(the dropdown and its definitions).

## Hand-overs go to Business Associates only (migration 20270410000100, December 2026)

The owner decided on 6 December 2026 that only Business Associates give demos. Since this migration:

* A Telecaller hand-over (Convert, the automatic hand-over through a Telecaller link, "Demo required", a reassignment) can only be given
  to a **Business Associate** (`private.ba_handover_eligible`). Sales Executives (Sales Team Members with no Sales role) are no longer
  picked, offered, linked or accepted. Members of the unified departments (International, Reseller) keep the earlier rule.
* A Sales Executive keeps every hand-over they already hold and keeps working it (contact, notes, quotations, scope documents, demos):
  `private.ba_eligible` and `private.is_business_associate` are unchanged.
* Managers move those hand-overs: the Sales Department Head's Business Associate list and the Sales Team Lead's Team Members page show
  "Hand-overs held by Sales Executives" with a Reassign button (`GET /ba/held-by-sales-executives`,
  `public.ba_contacts_held_by_sales_executives()`; Super Admin: all, Department Head: their department, Team Lead: their team).
  A Team Lead can move one only to a Business Associate of their own team, as before.
* An existing Telecaller link to a Sales Executive is no longer used; the hand-over falls back to the department's least busy Business
  Associate when one is asked for. Nothing in the data was changed or deleted.
