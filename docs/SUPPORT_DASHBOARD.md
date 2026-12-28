# Support Team Member dashboard

Opens for a **team member of a Support team** who is not a Technical Consultant. Sales team members, other departments and Technical Consultants keep their own dashboards.

| Who | Dashboard |
| --- | --- |
| Team member, Support team | Support Team Member dashboard (`/support-member/dashboard/:id`) |
| Team member, Support team, marked Technical Consultant | Technical Consultant dashboard |
| Team member, Sales team | Sales Team Member dashboard |
| Team member, any other team | Team Member dashboard |
| Team lead | Team Lead dashboard (Support leads also get **Support Customers** and **Support Tickets**) |
| Department head | Department Head dashboard (**Support Desk** page) |

The dashboard comes from the person's role and team (`profiles.role`, `teams.division`, `profiles.is_technical_consultant`) and is stored in `profiles.default_dashboard`, kept in step by a trigger. Moving someone to another team changes their dashboard; nobody is created twice.

## Pages (sidebar order)
1. **Dashboard - Existing Customers** - customers assigned to the member plus post-sale customers of the department; search, status filter, customer profile (details, communication, tickets, tasks, invoices).
2. **Assigned Tasks** - tasks from the Team Lead (`work_tasks`): Pending / In Progress / Blocked / Completed, history with who updated.
3. **Add Customer** - `create_support_customer()`; service / product from the services catalog (`crm_services`); choosing WhatsApp API shows campaigns sent and the message package (bought / sent / remaining). Validates, refuses duplicate e-mail / phone, gives a customer ID (`CUS-00001`), then returns to Existing Customers. Each row has **Edit** (`update_support_customer()`) for the assigned member, their team lead and the department head.
4. **Tickets** - members see three columns: Pending, Waiting for customer reply, Complete. Tickets are opened from a customer's profile; team leads can also create them from Support Tickets, and assign / reassign / close them.
5. **Invoices** - read-only list of invoices linked to the member's customers (`member_invoices.customer_id`), plus **Invoice requests**: customer, from month, to month and an optional note (`request_invoice()`); the team lead, department head and the customer's owner are notified.

## Security
Everything is enforced in the database (RLS + functions), not only in the UI:
- tickets and tasks are visible to the assignee, creator, the team lead of the team, the department head of the department and the Super Admin;
- Support team members cannot insert, update or delete invoices (restrictive policies);
- Support staff only read **post-sale** (`CUSTOMER` stage) customers of their own department, never leads or other departments.

Migrations (idempotent; run each whole file, in order): `20261009000100_support_member_dashboard.sql`, `20261009000200_support_customer_services_invoice_requests.sql`.

## The new Support menus (pull request 1.4, December 2026)

`src/components/support-member/supportNav.ts` defines both menus on the shared model (workspaces with tabs, five phone tabs, an address for
every page; every old one-segment address still opens its page).

| | Support Team Member | Support Team Lead |
| --- | --- | --- |
| Phone tabs | Home · Customers · Tickets · Crocodial · Tasks | Home · Customers · Support · Crocodial · Team |
| Customers | Clients in onboarding (was "My clients"), Add customer, Import, Documents, Calendar & campaigns | Customers, Client handover, Import, Documents, Calendar & campaigns, Team's sales leads (was "Team Leads") |
| Support desk | Tickets, Service delivery (was Delivery Queue) | the same |
| Billing and renewals | Invoices, Recharges | the same |
| Sales leads | My leads, Potential customers, Onboarding, Payment status (own records only, as before) | — |
| Crocodial | My calls, Follow-ups | Team calls, My calls |
| Tasks / Team | My tasks | Team tasks (Assign and follow); Team (Members and access, Team performance) |

Crocodial for Support shows call activity and Crocodial leads only; Support lead tags from Crocodial are a later decision (project 4).
The panels explain themselves to a person not connected yet. The Support Department Head keeps the shared Department Head dashboard,
whose other users (Accounts, heads without a side, Support CEO) move together in project 4.

## Support Department Head: the new menu (project 4 of the dashboard simplification)

The Support Department Head is the `DepartmentHeadDashboard` with the Support side, not Accounts and not a CEO. It now has the menu from
the approved design (`docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md` Appendix A), built by
`supportHeadMenu` in `src/components/support-member/supportNav.ts`.

* **Workspaces** (each page of the old menu is a tab):
  * Home
  * Customers: Customers, Client handover (with a badge), Import, Leads, Client notices
  * Support desk
  * Billing and renewals: Invoices, Recharges
  * Crocodial: Team calls, only when the department uses Crocodial
  * Team tasks: Assign, Work updates, Task reports, Daily tasks, Team activity
  * Team: Members and access, Team performance, Rankings, Team attendance, Internship reviews
  * Reports and income: Daily reports, Department income, Incentive setup
  * Help
* **Phone tabs:** Home, Customers, Support, Crocodial, Team. Tasks replaces Crocodial when the department has no Crocodial.
* **Other heads are unchanged:** Accounts, a head with no side, and the CEOs keep their menu. A proposal for them is in
  `docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md`, waiting for the owner.
* **Crocodial for Support** shows calls only. Lead tags from Crocodial stay Sales-only: the owner decided this on 6 December 2026 (D7).
* **Known limit:** the page is still remembered in the browser and has no address of its own, as before.
* **Tests:** `support_nav.test.ts` (Support Department Head block) and `ui_department_head_dashboard.test.mjs` (Support-side head).
