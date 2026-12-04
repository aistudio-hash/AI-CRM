# Sales Executives, quick field leads, a simpler CRM, staff account fixes and Crocodial: design

Status: agreed with the owner in conversation on 2026-12-04; delivered as several pull requests into `staging` (section 10).
Mockups: the "Simple Sales & Support dashboard – phone mockups" canvas (Sales Executive home, Add a lead, Telecaller home, More).

Calls marked **(my call)** were not decided by the owner; they are proposals the owner can overrule while reading.

## 1. Why

- **Sales Executives work in the field.** They meet a shop, and the shop is only a lead. Later a Telecaller calls it and pitches the
  services. Today the field Add Lead form asks for the customer's name, lead source, services and, per service, the plan, duration
  and amount. That is the Telecaller's job, and it slows the Sales Executive down in front of the shop.
- **Sales and Support staff are not technical.** They mostly use attendance, leads and Add Lead. The rest of their menus (a Business
  Associate has about 30 entries) confuses them, and even the developer sometimes cannot explain what a feature is for.
- **Performance will be measured from Crocodial**, the calling app the Sales staff use, so every Sales and Support dashboard needs a
  Crocodial section. (How performance is scored is a later discussion.)
- **Managers want to see where field staff are.** Crocodial's own app tracks location well (in the background, during the shift), but
  its Outbound API does not offer location yet. The owner will ask the Crocodial team (Crocodial's site names Amuwa as its parent
  company) to open a read-only location and attendance feed. Until then the CRM's own browser tracking is improved.
- **Staff administration has gaps:** a wrong e-mail on a new staff record cannot be corrected; a resend of the password link is not
  offered when the link expired; promoting a Team Lead to Department Head is refused until all their customers are handed away.
- **Discontinued customers** clutter the CEO's lists and cannot always be deleted (customers with invoices or verified payments are
  protected financial records).

## 2. Goals

1. A **Sales Executive** (the field role) adds a lead in about 30 seconds: mobile number, shop name, a photo of the visiting card or
   shop board, the location. Nothing else.
2. The lead reaches the **Department Head and the CEO**; either assigns it to a Telecaller. The Telecaller sees the photo, the map pin,
   who visited and when, and completes the customer's details, services and plans.
3. **Every role keeps every feature it has today**, but the menu is simpler and works on a phone: a bottom bar with the 4 most-used
   items plus **More**, and More shows the role's whole current menu in plain groups, each item with one line on what it is for.
   Then the busiest pages are simplified one by one.
4. A **Crocodial** section in every Sales and Support dashboard, for every role.
5. **Staff accounts:** correct a wrong e-mail; resend the password link; promote a Team Lead to Department Head without losing their
   customers, with a new Team Lead chosen then or later.
6. The **CEO marks a customer Discontinued** (reversible) so it leaves everyone's active lists.
7. **Live location** of Sales Executives on the HR, CEO and Department Head dashboards: the CRM's own tracking now, Crocodial's feed
   once Crocodial opens it.
8. **Field leads also go into Crocodial**, once the Crocodial team gives us its lead webhook / API details.

## 3. Non-goals and anti-goals

- **No feature is removed from anyone's dashboard.** Simplifying means grouping, explaining and moving to More, never deleting.
- Performance scoring from Crocodial: later.
- No background location from a web page (a browser cannot do it); no simulated positions.
- No rewrite of all dashboards into one new app (approach C below).
- **Anti-goals (failure even if it "works"):** a promotion that loses a person's customers or incentives; a discontinued customer whose
  invoices or payments disappear from Accounts or the income reports; a Sales Executive seeing another person's lead details; a field
  lead that creates a duplicate of an existing customer; managers or colleagues outside the existing visibility rules seeing someone's
  location.

## 4. Approaches considered (for the simpler CRM)

| | Approach | Trade-off |
|---|---|---|
| A | Change only the shared dashboard frame (`src/components/layout/shell.tsx`, `Sidebar.tsx`, used by about 90 screens): phone bottom bar + More with grouped, explained menus | Fast, low-risk, consistent for every role; a confusing page stays confusing |
| **B (chosen)** | **A first, then simplify the busiest pages one by one** (home screens around daily actions, cluttered forms and tables), starting with Sales Executive, Telecaller, Business Associate, then Support | Fixes real usability problems; more work, delivered as a series of small pull requests |
| C | Rebuild every dashboard as one new app | Ruled out: weeks of work, conflicts with every parallel branch, most likely to break what people depend on |

The owner chose **B, starting with A**. Everything is tested on test.amuwacorporation.com (its own database, `ai-crm-staging`) first.

## 5. Decisions

### 5.1 Sales Executive role
- The existing Sales role code `VISIT_SALES` is kept internally (incentive rules, reports, checks keep working) and is **shown as
  "Sales Executive" everywhere** (create-staff form, Team Members & Access, income and incentive screens, Crocodial panels). The label
  "Visit Sales" disappears from the CRM. The live database has no `VISIT_SALES` person today (checked 2026-12-04), so nothing migrates.
- Who sets it: as today (Super Admin and the Department Head), plus a Sales CEO for departments they cover **(my call: consistent with
  the CEO's other staff powers below)**.
- A Sales Executive gets **their own simple dashboard** (replacing today's "dashboard not set up yet" page `/sales-role/:id`):
  Home, Add Lead, My Leads, Attendance, More (mockups 1 and 2). It is built on the shared frame of section 5.3.
- The **Field Visit menu of Telecallers, Business Associates and Sales Team Members stays** (the owner's rule: nothing is removed).
  The Sales Executive is the field role; the others may still use it.

### 5.2 Quick field lead
- **Fields:** mobile number (required), shop name (required), photo of the visiting card or shop board, location. The existing
  on-phone photo reader (`ShopPhotoScan`, `readShopPhoto`, `scanFill`) fills the number and shop name from the photo; every value stays
  editable.
- **Photo and location are expected but do not block saving (my call):** a Sales Executive in a shop with no signal or a refused GPS
  must still be able to save. A lead saved without them is marked "no photo" / "location not captured" for the head and the Telecaller.
- **The photo is now stored** (today it is only read on the phone): uploaded with a signed single-use link to a private bucket, the
  server checking size and real content type, opened with short-lived signed links, as the telecaller sheets and invoices are.
  Visible to the Sales Executive who took it, the Department Head / CEO who route the lead, the Telecaller who owns it, and the Super
  Admin. Kept with the lead (no automatic deletion) **(my call)**.
- **The record:** one ordinary lead in `customers` (stage LEAD, source "Field visit", `created_by` the Sales Executive), with the shop
  name as the business name and, until the Telecaller enters it, as the display name **(my call)**. It is marked **"Details needed"**
  until the Telecaller completes it. It carries the location (latitude, longitude, accuracy, time) and the photo reference.
- **Services, plans and the customer's name are not asked at creation.** They become required when the Telecaller **sends the lead to
  Accounts**, which already needs the amount and services; the database checks it there.
- **Duplicates (owner's decision: same department only):** if the mobile number (last 10 digits) already belongs to a lead or
  customer **of the Sales Executive's department** (base department, as the Crocodial lead import matches), **no new record is
  created**. A record with that number in another department does not count: a new lead is created in this department. The Sales Executive sees "Already with us" and nothing about who owns it or its details. The visit (time, location,
  photo, Sales Executive) is added to the existing record's history and its owner is notified.
- **Retries / double taps:** the form sends a `clientRequestId`; a retry returns the same lead (as `create_lead_once` does today).
- **What the Sales Executive sees afterwards:** their own leads only, with the date, the shop, the current stage in plain words
  (New, With a Telecaller, Became a customer, Not interested) and the Telecaller's name. Not the notes, amounts, payments or the
  Telecaller's calls **(my call)**.

### 5.3 Routing to the Telecaller
- The lead goes to the existing **"Field Visit Leads – Pending Assignment"** queue (`field_visit_lead_routes`) and the Sales
  Department Heads covering it are notified, as today.
- **New:** a **Sales CEO** (`private.is_sales_ceo()`) sees the same queue for the departments their Sales scope covers, and may assign
  too. Today `private.require_field_visit_lead_head()` refuses a CEO; it is widened for the CEO's covered departments only. The CEO is
  also notified of new pending field leads **(my call; can be a daily digest later if it is noisy)**.
- Assigning works as today (`field_visit_lead_assign`): the Telecaller becomes the owner, is notified, and the Sales Executive is told
  who has it. Audit and history as today.
- The **Telecaller's lead** shows a **Field visit** card: photo, map pin (OpenStreetMap + Google Maps link), the Sales Executive's
  name, date and time, and "Details needed" with the missing items (customer name, services, plans). The Telecaller Home puts new
  field leads first in "Call these first" (mockup 3).

### 5.4 The simpler CRM (approach B)
**Part A: the shared frame (first pull request).**
- **Phones (below the tablet width):** a fixed bottom bar with 5 buttons: the role's 4 most-used items and **More**. Safe-area
  padding, 44 px touch targets, labels under icons, the current page highlighted.
- **More:** the role's **whole current menu**, in plain groups (My work, Leads & customers, Team, Help & people, Account), each item
  with **one line on what it is for**. The descriptions live in one shared file keyed by menu id, written in simple English; a menu
  item without a description shows only its name (never a blank or a guess).
- **Desktop:** the same groups and the same one-line descriptions in the side menu (under the name or as a tooltip, whichever reads
  better in the existing layout). Nothing is removed or reordered beyond grouping.
- **First four items per role (my call; the owner can change them):**

  | Role | 1 | 2 | 3 | 4 |
  |---|---|---|---|---|
  | Sales Executive | Home | Add Lead | My Leads | Attendance |
  | Telecaller | Home | Leads | Crocodial | Attendance |
  | Business Associate | Home | Leads | Demos | Attendance |
  | Sales Team Member | Home | Leads | Crocodial | Attendance |
  | Support member | Home | Customers | Tickets | Attendance |
  | Team Lead | Overview | Team | Leads / Customers | Crocodial |
  | Department Head / CEO | Overview | Leads / Customers | Team | Crocodial |
  | Everyone else | the first four items of their current menu | | | |

- Dashboards that do not use the shared frame today (Department, Operations, Technical Support, the Team Member layout) get the same
  bottom bar and More through the same component, without rewriting their frames **(my call)**.

**Part B: page-by-page simplification (later pull requests, one area each, a mockup first each time):** Sales Executive (new), the
Telecaller home, the Business Associate home and menu, the Support member home; then where the owner reports confusion.

### 5.5 Crocodial section everywhere in Sales and Support
- Every Sales and Support dashboard, every role (member, Telecaller, Business Associate, Sales Executive, Team Lead, Department Head,
  CEO), shows a **Crocodial** menu entry.
- **Connected (approved mapping):** the person's own activity, as "My Crocodial Activity" today; managers also their team / department
  views as today (`private.croc_can_view`, unchanged).
- **Not connected:** "Your Crocodial account isn't connected yet. Ask your administrator." (never an empty page, never zeros).
- **Support:** today a Crocodial user can be mapped only to a **Sales** person (pilot rule). A separate pull request allows mapping
  Support people (division SUPPORT) for departments the Super Admin rolls out, with the same approval rules.
- The figures shown stay those of today until performance is discussed.

### 5.6 Staff accounts
**Correcting a wrong e-mail.** Who: the Managing Director (Super Admin), HR, a CEO for departments they cover, and the person's
Department Head. A new database function checks the caller; the server changes the Supabase Auth login e-mail with the service role.
- Password **not set yet**: the change is immediate; the old link stops working; a new welcome e-mail goes to the corrected address.
- Password **already set**: the login e-mail changes too; a notice goes to the old address.
- The e-mail must be valid and unused; the Super Admin account is never changed from the application; every change is audited
  (`STAFF_EMAIL_CHANGED`, before and after).

**Resending the password link.** The same people see **"Resend password link"** for any staff member who has not set a password yet,
with "Link sent at … / expired" beside it, on the staff list (Team Members & Access, HR's employee views). It reuses the existing
welcome-e-mail resend (at most one every 2 minutes). Staff can still request their own new link as today.

**Who appoints whom (database-enforced):**
- **CEO:** the MD only (already so: `FORBIDDEN: Only the Super Admin can make or remove an Operations Head`).
- **Department Head:** the MD, or a CEO for departments they cover. **One Department Head per department:** a promotion into a
  department that has one is refused with "*Name* is the Department Head here. Move or offboard them first." (the existing offboarding
  hands their work over).
- **Team Lead:** the MD or a CEO (for their departments). Not a Department Head.

**Team Lead → Department Head without losing anything.**
- Today `assign_user` refuses with "Reassign this user's customers before making them a department head." This check is removed for
  this promotion path: the promoted person **keeps their own customers and leads as owner**, with history, payments, invoices and
  incentives untouched.
- Their Department Head dashboard gets a **"My own customers"** section next to the department view.
- **Their old team:** the MD or CEO picks the new Team Lead in the same promotion screen, or later. Until one is chosen, the team shows
  "No Team Lead, choose one" on the MD and CEO dashboards, and the new Department Head covers the team meanwhile.
- The promotion is one audited step (`STAFF_PROMOTED_TO_DEPARTMENT_HEAD`, with the team and the new Team Lead if chosen).
- **Risk for the builder:** code that assumes a Department Head owns no customers (lead scopes, incentives, pipeline lists, the
  Department Head's own counts). Search for `DEPARTMENT_HEAD` with `owner_id` and test each.

### 5.7 CEO: Discontinued customer
- Who: the MD, and a CEO for departments they cover.
- **Mark Discontinued** with a reason and a date. It is reversible (**Restore**), audited both ways.
- A discontinued customer leaves everyone's **active** lists, dashboards, counts and follow-up / renewal reminders, and its automations
  stop. It stays in Accounts' history, invoices, payments and the income reports; it is findable through a "Discontinued" filter.
- **Client login is switched off while discontinued and back on with Restore (my call).**
- **Hard delete** stays as today (Super Admin and the customer's Department Head) and only for customers that never had an issued
  invoice or a verified payment; the CEO is added to it for their departments **(my call)**.
- Implemented as a new status column (not a new lifecycle stage), so the meaning of `lifecycle_stage` does not change.

### 5.8 Live location
**Now (CRM's own tracking).** The visit-based live location (`lead_visit_locations`, `field_visit_tracking_*`) exists. Improvements
**(my calls)**:
- For a **Sales Executive**, sharing follows the **working day**: after a one-time consent screen, Punch In offers "Share my location
  while I work" and Punch Out stops it; breaks pause it. Visit-based sharing stays for the other roles.
- The screen is kept awake while sharing (Screen Wake Lock, where the phone supports it), positions taken offline are sent later
  (as today), and after a reload it offers **Resume** instead of resuming silently.
- The board ("Active field staff": Live / Stale / Offline, last position, map) is shown on the **HR, CEO and Department Head**
  dashboards (the Team Lead keeps theirs). Visibility rules as today (`private.can_track_visitor`), extended to the CEO's covered
  departments.
- The limit stays stated in the UI: a web page cannot track with the phone locked or the browser closed.

**Later (Crocodial feed).** When the Crocodial team adds a read-only locations / attendance resource to the Outbound API, the existing
connector reads it (same token, same approved mappings, same `croc_can_view` rules) and the same board shows Crocodial's points, which
work with the phone locked.

### 5.9 Field leads into Crocodial (later)
Crocodial accepts leads by webhook, REST API or a linked Google Sheet and shares them between callers. When the Crocodial team gives us
the webhook / API details and a token allowed to make changes, an assigned field lead is sent to Crocodial for its Telecaller. The
existing lead link (`crocodial_lead_links`, one per connection and external lead) prevents duplicates when the lead is read back.
Designed in detail once the details are known.

## 6. Permissions summary

| Action | Who (enforced in the database) |
|---|---|
| Add a quick field lead | active Sales Executive (also the existing Field Visit roles through their form) |
| See a field lead's photo / location | its Sales Executive, covering Department Head / CEO, owning Telecaller, Super Admin |
| Assign a pending field lead | Sales Department Head (as today), Sales CEO for covered departments |
| Correct a staff e-mail / resend password link | Super Admin, HR, CEO (covered departments), the person's Department Head |
| Promote Team Lead → Department Head | Super Admin, CEO (covered departments) |
| Choose a Team Lead | Super Admin, CEO (covered departments) |
| Make a CEO | Super Admin only |
| Mark Discontinued / Restore | Super Admin, CEO (covered departments) |
| See live location | as today (`can_track_visitor`) + HR board + CEO covered departments |

A Sales Executive never sees another person's leads; another department, Support or a client sees nothing of the above.

## 7. Edge cases

- Duplicate mobile numbers (section 5.2); retries and double taps (`clientRequestId`, `for update` locks).
- Photo upload fails or there is no signal: the lead saves without it; the photo can be added later from My Leads.
- GPS refused: saved with "location not captured".
- Two heads assigning the same lead at once: the row lock makes the second a no-op or a reassignment with history (as today).
- Promotion into a department with a head: refused with the name. Promotion of someone with open field-lead routes or Crocodial
  mappings: they stay valid.
- E-mail already used by another account: refused with a clear message.
- Discontinued customer with an open ticket or pending payment request: still allowed; the ticket and request stay visible to their
  teams **(my call)**.
- Older database (migrations not yet run): new screens show a clear "not available yet" message; old screens keep working.

## 8. Impact on existing features

- `customers` gains optional columns (field-lead location, photo reference, details status, discontinued status / reason / date).
  Every list that counts active customers or leads must exclude discontinued ones: dashboards, lead scopes (`private.lead_scope_ids`),
  reminders, automations, global search (shown with a "Discontinued" tag), Crocodial reconciliation (a discontinued record is never
  re-opened by a sync).
- `assign_user`: the "reassign customers first" check is replaced by the promotion path in 5.6.
- Field Visit Add Lead: today's full form stays for the other roles; the Sales Executive gets the quick form.
- Incentives and income: labels only (`VISIT_SALES` → "Sales Executive").

## 9. Tests

Database tests per pull request (allowed and refused callers, including another department and a client), the API block in
`api_integration.test.ts`, unit tests for the menu configuration (every role's bottom bar ids exist in its menu; every description
key matches a menu id), and browser tests at phone width (390 px) for the bottom bar, More, the quick lead form (photo, GPS granted
and refused, duplicate, double tap) and the promotion screen.

## 10. Delivery (each a pull request into `staging`, tested on test.amuwacorporation.com)

1. **Shared frame (Part A)** + the Crocodial menu entry for every Sales and Support role. No migration.
2. **Sales Executive + quick field lead**: label, dashboard, quick form, photo storage, duplicates, CEO in the queue, Telecaller field
   card. Split into (2a) database + API and (2b) screens.
3. **Staff accounts**: e-mail correction, resend password link, promotion with Team Lead choice.
4. **Discontinued customers.**
5. **Live location**: working-day sharing for Sales Executives, boards for HR, CEO, Department Head.
6. **Crocodial for Support** (mapping Support people).
7. **Part B page clean-ups**, one area per pull request, each with a mockup first.
8. **Later, when Crocodial is ready:** the location / attendance feed; sending field leads into Crocodial.

Each pull request lists the migrations the owner must run, and works before they are run (new screens say "not available yet").

## 11. Left to the owner

- Ask the Crocodial team for: a read-only locations and attendance resource in the Outbound API; the lead webhook / API details and a
  token allowed to make changes (for section 5.9).
- Review the first-four menu items per role (5.4) and the one-line descriptions when the first pull request is on the test site.
