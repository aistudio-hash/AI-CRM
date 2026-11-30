# Wabastore Sales - Super Admin dashboard

Only the Super Admin sees this when entering Wabastore > Sales. The Department Head's Sales dashboard, Shreya's Sales Team Member dashboard and every other department are unchanged.

## Sidebar (in this order)
1. **Team Members** - the Wabastore Sales people (name, e-mail, role, status) from the database, with **Add Team Member** (the existing account-creation form).
2. **Access Control** - the existing member form (role, team) and access actions: suspend, revoke, restore, promote, remove. The API and database still enforce the hierarchy and approvals.
3. **Team Performance** - team members, leads added, open leads, moved on, follow-ups, lead status mix, and one row per member.
4. **Leads** - with the four numbered steps the Sales Team Member dashboard shows under My Leads: **1 Leads**, **2 Potential**, **3 Customer onboarding** and **4 Part payments**, each with its real count. Leads is the Sales Team Member lead list (search, service / source / member / follow-up filters, status tabs, paging) for every lead the team added, plus **Added by / Owner**. Open a lead for read-only details and its activity history. Leads are still created and worked by the Sales Team Members; the Super Admin cannot add leads here.

Notification Center stays last in the sidebar.

## What "Wabastore Sales" means in the data
The sub-department is a **department id + team division SALES** - never a name. A department can have several Sales-division teams; all of them count. Support teams and other departments are excluded.

## Metrics (all counts of real rows)
- Team members: active Team Leads / Team Members of those teams.
- Leads added: customers of those teams (per member: `customers.created_by`).
- Open leads and status mix: `lifecycle_stage = LEAD` and `lead_status`.
- Moved on: customers now at Potential, Onboarding or Customer (there is no "converted" lead status).
- Follow-ups: `next_follow_up_at` overdue / today / not set.
- Not tracked in the data yet: lead re-assignment history and completed follow-ups.

## Technical
- `public.division_leads_overview(department_id, division)` - Super Admin, or the Department Head of that department.
- `GET /api/v1/pipeline/division-overview?departmentId&division`
- `GET /api/v1/pipeline/customers` takes `departmentId`, `division`, `ownerId`; `GET /api/v1/users` takes `division`; leads now carry `createdBy`.
- Deploy: run `supabase/migrations/20261014000100_division_leads_overview.sql`.

## Customer onboarding and Part payments
- **3 Customer onboarding** is the Sales Team Member's onboarding list (status tabs, search, service / member filters, document-progress cards) for the sub-department's ONBOARDING customers, view only, with who added each. Collecting documents and running the onboarding stay with the Sales Team Members.
- **4 Part payments** is the Sales Team Member's part-payments list (Balance due / Fully paid / Returned to leads / All, search, salesperson and date filters), read only, limited to the sub-department with `part_payments_list(..., p_department, p_division)`.
- Counts come from `division_leads_overview` (`onboarding`, `partPayments`). Deploy: `supabase/migrations/20261017000100_division_pipeline_counts.sql`.

## Potential
**2 Potential** is the Sales Team Member's Potential screen (payment cards, search, service / member filters, sort), view only, for the sub-department's POTENTIAL customers with **Added by / Owner**. Confirming payments and starting onboarding stay with the Sales Team Members.

## Lead tags
Every lead has one **tag**, such as "Demo done" or "No response / unreachable". A tag says where the lead is in more detail than the four lead statuses.
- **Each tag counts as a stage** (New, Contacted, Interested or Ready to buy). The lead's status is always its tag's stage, so the status tabs, counts, reports, incentives and performance work as before. A tag never moves a lead out of Leads: a tag that counts as Ready to buy shows the usual "Save & move to Potential" prompt, and moving to Potential is still a separate step.
- **Basic tags:** New, Contacted, Interested and Ready to buy are always there, for the whole company. Tapping a stage step on a lead gives it the basic tag of that stage.
- **Where you see tags:** the lead form and the lead page have a **Tag** select, grouped by stage. It offers the active tags that can be used in the lead's department. The chosen tag shows as a coloured chip on the lead page and in the Leads list, and the Leads list has a **Tag** filter next to the status tabs.
- **Who manages tags:** the Managing Director (all tags, including company-wide ones) and each CEO (tags for the departments they run Sales in), on the **Lead tags** page of their dashboard. They can add a tag, rename or recolour it, change the stage it counts as (the page says how many leads that moves first) and retire it. Everyone else only picks tags on their leads.
- **Retire:** a retired tag is no longer offered. Leads that already have it keep it and show it in a faded chip until someone picks another tag. A retired tag can be restored. The basic tags can't be retired.
- **Departments:** a department only ever sees company-wide tags and its own. When a lead moves to a department where its tag isn't available, it gets the basic tag of the same stage.
- **Crocodial:** each Crocodial status can be mapped onto a tag (in the connection's monitor on the Crocodial Integration page; migration `20270306000100_crocodial_status_tags.sql`). A lead whose Crocodial status is mapped takes that tag, and the tag's stage is its status. A status mapped to Ignore, or not mapped, does not change the lead's tag.
- Technical: `customers.lead_tag_id` (migration `20270305000100_lead_tags.sql`); `GET /api/v1/lead-tags?departmentId`, `POST /api/v1/pipeline/leads/:id/tag {tagId}`; `GET /api/v1/pipeline/customers` takes `leadTagId`, and leads carry `leadTagId`. The form still sends `leadStatus` (the tag's stage) before the tag, so an older server keeps working.

### Filtering leads and calls by tag (migration `20270322000100_lead_call_tag_filters.sql`)
One solution for every Sales department (M Pillar, D Talk and any other). It reuses the lead tags and the Crocodial status mapping above; there is no second tag system.

**Leads list.** Next to the status tabs ("Counts as"), **More filters** has:
- **Tags:** pick any number. A lead with *any* of them is shown. The list can be searched, has Select all and Clear, shows how many of your leads carry each tag (with your other filters applied), and lists retired tags last so older leads stay findable. Tags are chosen by id, so renaming a tag never breaks a filter.
- **Crocodial status:** the lead's original status in Crocodial, as Crocodial sent it.
- **Created from / to:** India days.
- **Sort:** newest, oldest, recently updated, tag name, tag order (the order set on the Lead tags page), last call, employee name.

How filters combine:
- Different kinds of filter combine (*and*). For example, tags *and* Crocodial status *and* source.
- Each active filter shows as a chip with ×. **Clear all** removes them all.
- The line under the filters reads "Showing N matching leads · K active filters".
- Filters are kept for the browser tab, so opening a lead and coming back keeps them. Changing a filter goes back to page 1.
- On a phone, the extra filters open in a drawer.
- The Tag column shows each lead's tag chip.

**Calls (Crocodial).** Shown on the team Crocodial page, on a person's activity page, and on a team member's own page.
- Every call lists its employee, contact (masked number), lead, **Lead tag**, Crocodial status, **call outcome** (call type · connected / not connected / unknown) and duration.
- **"Lead tag" is the linked lead's tag *now*, not the outcome of the call.** The CRM keeps no history of past tags, so it is never shown as one.
- A call whose Crocodial lead has no verified CRM lead (by connection and Crocodial lead id, never by name) is labelled **Unlinked**.
- **Filters:** employee, lead tag, Counts as, Crocodial status, call type, connected, linked/unlinked, duration and dates. All run on the server.
- **Sorts:** newest, oldest, longest, shortest, employee, tag name, tag order.

**Who sees what.** The server decides, as before:
- **Leads:** the row-level security on leads applies, so a person only ever counts and filters the leads they may see.
- **Calls:** `croc_can_view` applies. A Team Member sees their own calls; a Team Lead, their team's; a Department Head, their department's (DTalk Sales and M Pillar Sales apart); the MD, everyone. Support never sees Sales calls.
- A lead's name appears on a call only if the viewer may open that lead.

**Technical.**
- `GET /api/v1/pipeline/customers` takes:
  - `leadTagIds`, `leadStatuses`, `crocStatuses` (comma-separated);
  - `createdFrom` and `createdTo` (YYYY-MM-DD);
  - `teamId`;
  - `sort` = `updated|tagOrder|tagName|owner|lastCall`.
- `GET /api/v1/pipeline/leads/tag-counts?countTags=…` takes the same filters and returns `{tagId: count}`.
- `GET /api/v1/pipeline/leads/crocodial-statuses` returns `[{status, leads}]`.
- `GET /api/v1/crocodial/calls` takes `from`, `to`, `personIds`, `departmentId`, `tagIds`, `stages`, `crocStatuses`, `linked`, `callTypes`, `connected`, `minSeconds`, `maxSeconds`, `sort`, `page` and `pageSize`. It returns `{total, from, to, items}`.
- The lead search runs as the signed-in person. The computed fields `crocodial_status`, `last_call_at`, `owner_name`, `lead_tag_order` and `lead_tag_name` read only leads that person can see. The calls search is `croc_calls_search`.

**Not included.**
- There is no export of leads or calls in the CRM yet, so there is nothing for the filters to apply to.
- "Untagged" does not apply: every lead always has exactly one tag (the basic tag of its stage at least).
- A Business Associate's five lead filters (All, My, Department, To Accounts, Returned) use a separate query that does not take these filters yet. That view keeps its search, service, source, follow-up and status filters.

# Wabastore Support - Super Admin dashboard

Same structure as Sales, with the Support workflow instead of leads. Only the Super Admin sees it; the Support Team Member and Support Team Lead dashboards are unchanged.

Sidebar: **Team Members**, **Access Control**, **Team Performance**, **Customers**, **Tickets** (Notification Center last).
- Team Members / Access Control: the same member management, listing the Support-division teams (Technical Consultant is offered here).
- Team Performance: team members, customers, open / completed tickets, escalated, ticket status mix, tasks, and one row per member (customers added / owned, tickets by status, tasks) from `division_support_overview()`.
- Customers and Tickets: the existing Support supervisor screens, limited to the Support teams (`team_id` of the Support division). No Add customer for the Super Admin.
- The Support sub-department is department id + team division SUPPORT. No Sales member, lead or customer appears.
- Not tracked: ticket response / resolution times (no service-level targets are stored).

Deploy: run `supabase/migrations/20261015000100_division_overviews.sql` (after `20261014000100_division_leads_overview.sql`).

## Removed from every dashboard
The "CRM Network / ONLINE" card at the bottom of the sidebar and the "CLOUD: ACTIVE / LOCAL" badge in the header (both shared layout components).
