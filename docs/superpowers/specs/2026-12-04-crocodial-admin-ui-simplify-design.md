# Crocodial Integration page: simpler layout (design)

Date: 2026-12-04. Status: approved by the owner (mock-up `crocodial-redesign-v2`, "go ahead with this design").

## Why

The Super Admin's Crocodial Integration page (Super Admin > Crocodial Integration) shows everything at once: the full connection-health
table for every account, the rollout list, and for each of the five Admin accounts a long card with key, account overview, branch picker,
departments, people, mapping form, sync table and leads. The owner finds it cluttered and congested. What they do here most is **map people**
and **check that sync is working**; those must be the easiest things to reach, and everything else one click away.

## Goals

- Short page: every section closed (one line) until opened; details are nested one level deeper ("dropdown inside the dropdown").
- **Connection status by Admin account**: one line per account (name, departments it serves, status, last sync). Opening it shows a short
  summary and its actions; *Technical details* (the current health table) and *Settings* (key, managed by, account overview, edit) are nested
  inside it.
- **Departments by department**: choose a Department and a Division (Sales / Support); only that department's data is shown: which account
  and branch serve it, its People, its Sync, its Leads in the CRM pipeline, and its link Settings.
- Rollout, Add an Admin account and History fold into one line each at the bottom.

## Non-goals / anti-goals

- No change to permissions, database functions, API calls, data, or what is synced. Layout only; every existing action stays reachable.
- The CEO's own Crocodial setup page (`scope="CEO"`, Sales Head dashboard) keeps its current layout (owner's request is about the Super Admin
  page; the CEO page is smaller and has its own tests). It shares the same building blocks, which do not change behaviour.
- No guessing: a Crocodial user without a mapping is shown as "Not mapped"; the page does not claim someone "has no CRM account" (the CRM
  account may exist in another team). The mapping form's employee list remains the source of truth, with a hint to add the person first.

## Approaches considered

- **A. One account at a time with tabs** - simple, but sync of all accounts can't be seen at once.
- **B. Overview table + side panel** - good overview, cramped mapping.
- **C. Separate Mapping / Sync pages + set-up wizard** - cleanest, most rework.
- **Chosen (owner): folded sections** - connection status listed by Admin account (each a dropdown with nested Technical details / Settings),
  and a Department + Division picker that shows only that department's People / Sync / Leads / Settings. Status must stay per account because
  each account has its own token and sync; a department (e.g. Wabastore) can be served by two accounts (Aarti Sales, Ashwini Support).

## Design

### Building block
`Disclosure` (in `src/components/crocodial/ui.tsx`): a header button (`aria-expanded`, keyboard usable) with title, a short summary and
optional right-side badges/actions; its body is rendered only while open (so the account overview, leads panel etc. are not fetched until
opened). Optional `defaultOpen`.

### 1. Connection status (one Disclosure per connection)
- Header: account name, the departments it serves (`Dept · Division` of its links), status badge (`healthCategory` of the health report when
  loaded, else the connection's stored health), On/Off, last successful sync.
- Body: four facts (status + its hint, last successful sync, people mapped `approved / account users`, last error); buttons Test connection,
  Sync now, Switch on/off, Edit; the test result and any refusal for this account.
- Nested Disclosure **Technical details**: the existing per-connection health block (server line, mismatch warning, credential setting,
  detected / format valid, times, runtimes table). Extracted from `CrocodialConnectionHealth` as `HealthDetails` (same content, same test ids).
- Nested Disclosure **Settings**: managed by, key source, the key form (`CrocodialKeyForm`), Account overview, and the edit form when editing.

### 2. Departments
- Pickers: **Department** (departments allowed in Rollout or already linked) and **Division** (Sales / Support). The choice is remembered for
  the browser tab. Default: the first department that has a link.
- "Served by" line: the account(s) linked to this department + division, with branch name/id and On/Off. If more than one account serves it
  (e.g. D Talk Sales via two accounts), an **Admin account** picker chooses which one the sections below show.
- No link yet: if the department/division is not allowed in Rollout, say so (allow it in Rollout below); otherwise a small form - Admin account,
  its Crocodial branch, **Link (stays off)** (the same two calls as today: save link, set branch).
- Sections (Disclosures):
  - **People** (open by default): a table of the Crocodial users of the link's branch (all the account's users if the link has no branch):
    Crocodial user, CRM employee, status (Approved · in effect / not in effect, Pending, Mapped elsewhere, Not mapped) and an action: **Map**
    (selects that user in the mapping form below) or **Manage** (opens the existing mapping card in the row: Approve, Revoke/Withdraw,
    count-from date, last sync). Pending rows open by default. Below: the existing mapping form (`MappingForm`, with the chosen user
    preselected) and the hint "Not in the list? Add them as a team member of this department and division first."
  - **Sync**: the existing sync panel for the serving account (Sync now; reads the whole account).
  - **Leads in the CRM pipeline**: the existing panel for the serving account.
  - **Settings**: the link's branch (change it), its stage, Switch the link on/off.
- The "approved mappings not in effect" warning stays, shown in People.

### 3. Bottom
Rollout (the current list and form), Add an Admin account (the current form), History (the current paged list) - each a closed Disclosure.

## Edge cases
- No connections: Connection status says so; Departments shows the link form only when an account exists.
- Health report fails or loads slowly: the status line falls back to the stored health; Technical details shows the error / "Checking...".
- A department with links on several accounts or a link with no branch (older set-up) still works (branch = every branch of that account).
- Actions keep the existing busy / error handling (`run`), refusals shown next to the account or section that caused them.
- Mobile: pickers and tables stack; the People table scrolls sideways inside its box, never the page.

## Tests
Update the Super Admin browser tests (`ui_crocodial`, `ui_crocodial_branches`, `ui_crocodial_division`, all via `crocodial_harness.tsx`) to the
new layout (open the sections, pick department/division) keeping every behavioural check; add checks for: everything closed at first, nested
Technical details, department picker shows only that department's people, multi-account department picker, link form when nothing is linked.
CEO page test (`ui_crocodial_ceo_setup`) must pass unchanged. Typecheck, build, unit tests.

## Left to the builder
Exact wording, spacing and icons, following `ui.tsx` styles; splitting `CrocodialAdminPage.tsx` into smaller files where it helps.
