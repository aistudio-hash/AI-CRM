# Telecaller dashboard ⇄ Business Associate: integration guide

For the developer building the Telecaller dashboard. It describes what the Business Associate (BA) side already does and the exact names to call,
so neither side has to be rebuilt. Every name below exists in the code (branch `claude/ba-digital-profile`). For any SQL function, the **latest**
migration that defines it is the one that runs. Related docs: `docs/BUSINESS_ASSOCIATE.md`, `docs/TELECALLER_BA_SYNC.md`, `docs/TELECALLER.md`.

Layering (from `AGENTS.md`): React page → `server/routes.ts` (mounted at `/api/v1`) → `server/controllers/index.ts` → `server/services/*` (Zod from
`shared/validation.ts`) → `server/repositories/*` (one RPC) → `security definer` function in `supabase/migrations/*.sql`. Types are in `shared/contracts.ts`.

---

# Part 1: Existing implementation

## 1. Tables and the Lead ID ⇄ BA client link

| Table | Role | Key columns for integration |
|---|---|---|
| `customers` | **The lead.** One row, shared by the Telecaller and the BA; nothing is copied | `id` (the Lead ID), `owner_id`, `lifecycle_stage` (`'LEAD'` until Accounts confirms payment), `name`, `company`, `phone`, `whatsapp`, `email`, `city`, `address`, `business_category`, `lead_source`, `notes`, `next_follow_up_at`, `expected_budget`, `lead_temperature`, `call_status`, `payment_workflow` |
| `customer_services` | Services the lead wants (`service_code` → `crm_services.code`) | `customer_id`, `service_code` |
| `ba_contacts` | **The BA client.** One per lead | `id` (BA contact id), `lead_id` (**unique**, FK → `customers.id`), `department_id`, `team_id`, `telecaller_id`, `assigned_to`, `assigned_by`, `assigned_at`, `stage`, `stage_changed_at`, `requirements`, `profile` (jsonb), `next_follow_up`, `handover_note`, `demo_status`, `demo_status_changed_at`, `last_contacted_at` |
| `ba_contact_events` | History of a contact (`kind`: `ASSIGNED`, `REASSIGNED`, `NOTE`, `STAGE`, `REQUIREMENTS`, `QUOTATION`, `DEMO`, `SCOPE`, `CONTACT`) | `contact_id`, `kind`, `note`, `actor_id` |
| `telecaller_ba_links` | Which BA receives a Telecaller's leads (one row per Telecaller) | `telecaller_id` (PK), `ba_id`, `department_id` |
| `ba_demos` | Demos (one real record per demo) | `contact_id`, `starts_at`, `ends_at`, `mode`, `status`, `assigned_to`, `meeting_link`, `no_show`, `service_code`, `booked_by`, `idempotency_key` … |
| `ba_quotations`, `ba_scope_docs` | BA documents | `contact_id` |
| `ba_client_research`, `ba_research_state` | Web research suggestions (30-day reuse, Tavily pause) | `contact_id` |
| `ba_digital_profile` | Website / social link check runs | `contact_id` |
| `ba_research_jobs`, `ba_research_reports`, `ba_research_pitch` | Worker research jobs, reports, saved pitch | `contact_id` |

**Relationship:** `customers.id` = Lead ID. `ba_contacts.lead_id` → `customers.id`, unique, `on delete cascade`. So one lead has at most one BA contact.
The BA's API returns both ids (`BaContactRow.id` and `BaContactRow.leadId`). The Telecaller sees the contact id only through `converted.contactId`
on `TelecallerLead` (built by `private.telecaller_lead_json`).

Note: `ba_contact_log` is **not a table**. It is a function (`POST /ba/contacts/:id/contact-log`, BA only). The history table is `ba_contact_events`.

## 2. How a lead reaches a BA (four existing paths)

All four create the same single `ba_contacts` row. A second contact for one lead is impossible (unique `lead_id`).

| Path | API → SQL function (latest migration) | Who may call | Call status *Interested* needed? | Lead already handed over |
|---|---|---|---|---|
| **Convert** | `POST /telecaller/leads/:id/convert` body `baConvertSchema` `{ assigneeId?: uuid \| null, note?: ≤1000 }` → `telecaller_lead_convert(p_lead, p_assignee, p_note)` (`20261127000100`) | Telecaller (`private.require_telecaller`), own lead only (`owner_id = me`, `lifecycle_stage = 'LEAD'`) | **Yes** (`VALIDATION_ERROR` otherwise) | `CONFLICT: This lead has already been converted to a contact.` |
| **Automatic hand-over** (linked Telecaller) | `POST /telecaller/leads`, `PATCH /telecaller/leads/:id` → `telecaller_lead_save` → `private.ba_sync_lead` (`20270327000100`) | Telecaller, own lead | **No**, any call status | Silent (`on conflict (lead_id) do nothing`); only notifies the BA when the qualification changes |
| **Demo required** | `POST /telecaller/leads/:id/demo-required` body `telecallerDemoRequiredSchema` `{ required?: boolean = true, note?: ≤1000 }` → `telecaller_lead_demo_required` (`20270327000100`) | Telecaller, own lead | No | Reuses the contact; sets `demo_status = 'DEMO_REQUIRED'` |
| **Book demo** | `POST /demo-pipeline/leads/:id/book` → `demo_book(..., p_key, ...)` (`20270316000100`) | Telecaller or Super Admin (`private.demo_require_booker`) | No | Reuses the contact; `p_key` makes a retried booking return the same demo |

Each new contact writes an `ASSIGNED` event, an audit row (`BA_CONTACT_CREATED`) and a notification to the BA (`BA_CONTACT_ASSIGNED`, or `BA_NEW_LEAD` /
`BA_DEMO_REQUIRED` via `private.notify_once`). The lead keeps its owner (`customers.owner_id`) and its place in the Sales pipeline.

## 3. Assignment and reassignment

| Rule | Where |
|---|---|
| Who can receive a contact: `private.ba_eligible(profile)`: active `TEAM_MEMBER` who is `sales_sub_role = 'BUSINESS_ASSOCIATE'`, or a Sales-team member with no Sales role | `20261127000100` |
| Always the **same department** as the Telecaller | `telecaller_lead_convert`, `private.ba_pick_for` |
| Convert with `assigneeId`: that person, if eligible and same department | `telecaller_lead_convert` |
| Convert without `assigneeId`: a dedicated BA first, then the fewest open contacts (`stage <> 'COMPLETED'`), then the oldest profile | `telecaller_lead_convert` |
| Automatic hand-over: the BA in `telecaller_ba_links` only. No link → no contact (the Telecaller uses Convert) | `private.ba_pick_for(p_telecaller, false)` |
| Demo required: the linked BA, else the same least-busy fallback as Convert | `private.ba_pick_for(p_telecaller, true)` |
| Book demo: a free BA for the product and language (`private.demo_pick`), not the open-contact count | `demo_book` |
| List of choosable BAs with their open load: `GET /telecaller/ba-assignees` → `ba_assignees()` → `BaAssignee { id, name, departmentId, openContacts }` | Telecaller, Department Head (own dept), Super Admin |
| Link a Telecaller to a BA: `PATCH /telecaller/ba-links/:telecallerId` `{ baId: uuid \| null }` → `telecaller_ba_link_set`; read: `GET /telecaller/ba-links` → `telecaller_ba_links_list` | Set: Super Admin, Department Head (own dept). Read: also the Telecaller / BA (own row) |
| **Reassign**: `POST /ba/contacts/:id/reassign` body `baReassignSchema` `{ assigneeId: uuid, reason?: ≤500 }` → `ba_contact_reassign(p_contact, p_assignee, p_reason)` (`20270403000100`) | Super Admin; Department Head (own dept); Team Lead (`TEAM_HEAD`, own team, new BA must be in their team). Moves future scheduled demos too; the reason goes into `ba_contact_events` and the audit log. A Telecaller cannot reassign |

Known gap: a contact in stage `LOST` still counts as open load.

## 4. Business information the BA side reads

The BA reads the lead from `customers` (never a copy) plus its own fields on `ba_contacts`.

| Information | Stored in | Telecaller can write it today? |
|---|---|---|
| Client name (**required**) | `customers.name` | Yes (`telecallerLeadSchema.name`) |
| Business name (**required**) | `customers.company` | Yes (`company`) |
| Phone (**required**) / e-mail | `customers.phone` / `customers.email` | Yes |
| Address | `customers.address` | Yes |
| Lead source (**required**) | `customers.lead_source` | Yes |
| Services (**at least one**) | `customer_services` | Yes (`services`) |
| Notes | `customers.notes` | Yes |
| Lead temperature (**required**), call status (**required**) | `customers.lead_temperature`, `customers.call_status` | Yes |
| Follow-up date | `customers.next_follow_up_at` | Yes (`followUpDate`) |
| City | `customers.city` (≤120) | **No**: not in `telecallerLeadSchema` (`.strict()`, so it is refused). `create_lead` / `update_lead` do accept `city` |
| Business category | `customers.business_category` (free text, ≤120) | **No**: same as city (`businessCategory`) |
| Hand-over note | `ba_contacts.handover_note` (≤1000) | Only via Convert `note` |
| Requirements | `ba_contacts.requirements` (≤5000) | **No**: BA only (`PATCH /ba/contacts/:id`, `baContactUpdateSchema`) |
| Business profile incl. website | `ba_contacts.profile` (jsonb) | **No**: BA only |

**Business category values.** The database has no check on `customers.business_category`. The CRM's list lives in code:
`AI_WEBSITE_BUSINESS_TYPES` (`shared/validation.ts`) and `BUSINESS_CATEGORIES` (`src/components/team-member/pipeline/shared.tsx`), same 11 values:
`Jewellery / Gold`, `Retail`, `Restaurant / Food`, `Healthcare`, `Education`, `Real Estate`, `Beauty / Salon`, `Fitness`, `Manufacturing`, `Services`, `Other`.

**Website, Instagram and social links.** `customers` has **no website column** and there is **no Instagram field** anywhere.
The website lives in `ba_contacts.profile.website`. The allowed profile keys are `PROFILE_FIELDS` in `shared/baContent.ts`:
`industry`, `location`, `website`, `businessModel`, `productsServices`, `targetAudience`, `businessGoals`, `existingProcesses`, `marketingChannels`,
`digitalPresence`, `currentTools`, `operationalChallenges`, `acquisitionApproach`, `technologyGaps` (each ≤2000 characters; `businessProfileSchema` is `.strict()`).
Social links are found by the research (the BA's Digital Profile and research worker, from the client's own website) and kept in the research results,
not in a lead column. `'Instagram'` in `LEAD_SOURCES` is a lead source, not a link.
Note: `ba_contact_update` **replaces** the whole `profile` object, so any writer must send the full object.

What research reads: `ba_research_begin` / `ba_research_claim` / `ba_digital_profile_begin` use `customers.company` (else `name`), `customers.city`,
`customers.business_category`, `ba_contacts.profile ->> 'website'` and `profile ->> 'industry'`. `ba_research_begin` refuses a lead without company or name.

## 5. Enumerations (exact stored values)

| Enum | Values | Defined in |
|---|---|---|
| Call status (`customers.call_status`) | `PENDING`, `CONTACTED`, `INTERESTED`, `FOLLOW_UP_REQUIRED`, `NOT_INTERESTED`, `COMPLETED` | `CALL_STATUSES` (`shared/contracts.ts`), check `customers_call_status_check` |
| Qualification = lead temperature (`customers.lead_temperature`) | `HOT`, `WARM`, `COLD` (on screen: Hot, **Mediocre**, Cold) | `LEAD_TEMPERATURES`, `QUALIFICATION_LABEL`, `private.ba_qualification_label` |
| BA stage (`ba_contacts.stage`) | `NEW`, `IN_PROGRESS`, `CONTACTED`, `DEMO_PROPOSED`, `DEMO_SCHEDULED`, `DEMO_COMPLETED`, `FOLLOW_UP_PENDING`, `QUOTATION_PENDING`, `QUOTATION_SENT`, `NEGOTIATION`, `SCOPE_PENDING`, `CONVERSION_SUBMITTED`, `COMPLETED`, `LOST` | `BA_STAGES`, `BA_STAGE_LABELS` |
| Demo workflow status (`ba_contacts.demo_status`) | `DEMO_REQUIRED`, `DEMO_PENDING`, `DEMO_PROPOSED`, `DEMO_SCHEDULED`, `DEMO_CONFIRMED`, `DEMO_RESCHEDULED`, `DEMO_COMPLETED`, `DEMO_CANCELLED`, `CLIENT_NO_SHOW`, `FOLLOW_UP_REQUIRED` | `DEMO_WORKFLOW_STATUSES`, `DEMO_WORKFLOW_LABEL` |
| Demo record status (`ba_demos.status`) / mode | `SCHEDULED`, `RESCHEDULED`, `COMPLETED`, `CANCELLED` / `ONLINE`, `IN_PERSON` | `DEMO_STATUSES`, `DEMO_MODES` |
| BA contact channels (`ba_contact_log`) | `CALL`, `WHATSAPP`, `EMAIL`, `MEETING`, `OTHER` | `BA_CONTACT_CHANNELS` |

There is no separate "qualification" column: qualification is `lead_temperature`.

## 6. Requirements, demos and stage sync

**Customer requirements:** `customer_services` (what the Telecaller selects), `customers.notes`, `customers.expected_budget` (lead side), and
`ba_contacts.requirements` + `ba_contacts.profile` (BA side, shared by quotations and Scope of Project).

**Demos:**
- Request: Telecaller → `telecaller_lead_demo_required` sets `demo_status = 'DEMO_REQUIRED'`; `required: false` withdraws it only while still `DEMO_REQUIRED`.
- Booking by Telecaller: `/demo-pipeline/leads/:id/slots` (`demo_slots`) then `/demo-pipeline/leads/:id/book` (`demo_book`); own bookings: `GET /demo-pipeline/mine` (`demo_bookings_mine`).
- BA side: `ba_demo_save` (`POST /ba/demos`, `PATCH /ba/demos/:id`), `ba_demo_status` (`POST /ba/demos/:id/status`), `ba_demo_status_set`
  (`POST /ba/contacts/:id/demo-status`, only `DEMO_PENDING`, `DEMO_PROPOSED`, `DEMO_CONFIRMED`, `FOLLOW_UP_REQUIRED`), `ba_demo_summary_add`.
- The trigger `ba_demos_status_sync` (`private.tg_ba_demos_status_sync`) derives `DEMO_SCHEDULED`, `DEMO_RESCHEDULED`, `DEMO_COMPLETED`, `DEMO_CANCELLED`
  and `CLIENT_NO_SHOW` from `ba_demos`, whoever saved it, and notifies the Telecaller (`private.ba_contact_telecaller`: the lead's current Telecaller owner).

**Stage moves (automatic, `private.ba_advance`):** first BA work → `IN_PROGRESS`; Log contact → `CONTACTED`; quotation draft → `QUOTATION_PENDING`;
booked demo (BA or `demo_book`) → `DEMO_SCHEDULED`; completed demo → `SCOPE_PENDING`; a cancelled demo with no other live demo → back to `IN_PROGRESS`.
Manual changes go through `ba_contact_update`, guarded by `private.ba_stage_refusal` (e.g. `DEMO_SCHEDULED` needs a live demo, `CONVERSION_SUBMITTED`
needs `customers.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION'`). "Converted" is not a stage: it means `customers.lifecycle_stage <> 'LEAD'`,
after which the stage is frozen. `update_lead` refuses edits while the lead is with Accounts.

**What the Telecaller sees:** the Telecaller **cannot read `ba_contacts`** (RLS `ba_contacts_select` uses `private.ba_can_read`: assignee, Super Admin,
Department Head, Team Lead). So the BA `stage`, `requirements` and `profile` are invisible to them. They see:
- `TelecallerLead.converted { contactId, convertedAt, businessAssociate }` (`GET /telecaller/leads`, `/telecaller/leads/:id`);
- `TelecallerDemoRow` (`demoStatus`, `businessAssociate`, `demo`, `followUpDate`) via `GET /telecaller/demos` (`telecaller_demos_list`) and
  counts via `GET /telecaller/demo-metrics` (`telecaller_demo_metrics`);
- their own `notifications` rows (one per BA demo step). Realtime: `ba_contacts` / `ba_demos` are published, but RLS gives a Telecaller no rows, so
  Telecaller pages reload on their notifications.

## 7. Authentication and authorisation

- Every `/api/v1` route needs a Supabase session: `Authorization: Bearer <Supabase access token>`. The server calls the database with
  `createUserClient(accessToken)` (`server/db/supabase.ts`), so each function sees the real caller through `private.my_id()` / `private.my_role()`.
- The API never trusts an id or role from the browser. Lead ownership, department, BA eligibility and roles are checked inside the functions.
- Roles: `profiles.role` ∈ `SUPER_ADMIN`, `DEPARTMENT_HEAD`, `TEAM_HEAD`, `TEAM_MEMBER`; `profiles.sales_sub_role` ∈ `TELECALLER`, `BUSINESS_ASSOCIATE`, ….
  Telecaller = active `TEAM_MEMBER` with `sales_sub_role = 'TELECALLER'` (`private.is_telecaller`).
- Errors come back as `FORBIDDEN:`, `NOT_FOUND:`, `VALIDATION_ERROR:`, `CONFLICT:` messages; another person's lead or contact is `NOT_FOUND`.
- Research worker functions (`ba_research_claim`, `ba_research_progress`, `ba_research_finish`) are `service_role` only, never callable by a user.

## 8. Migrations: dependencies and order

Apply in name order (each is safe to run twice):

1. `20261118000100_telecaller.sql` (call status, temperature, `private.is_telecaller`)
2. `20261119000100_business_associate.sql` (`ba_contacts`, `ba_demos`, `telecaller_lead_convert` …)
3. `20261127000100_sales_member_business_associate.sql` (`private.ba_eligible`; latest `telecaller_lead_convert`, `ba_assignees`)
4. `20270225000100_ba_client_research.sql` (`ba_client_research`, `ba_research_state`)
5. `20270316000100_demo_pipeline_booking.sql`, `20270317000100_demo_pipeline_runtime.sql` (`demo_book`)
6. `20270327000100_telecaller_ba_sync.sql` (`telecaller_ba_links`, `demo_status`, `private.ba_sync_lead`)
7. `20270403000100_ba_sales_pipeline.sql` → `0200_ba_digital_profile` → `0300_ba_research_jobs` → `0400_ba_research_retry` → `0500_ba_research_pitch`
   (`0200` reads `ba_client_research`; `0400` and `0500` need `0300`) → `0600_ba_research_status` (**new, not yet run on staging**: "research
   done" in the Lead Pipeline and Home also counts the worker's reports; the client row falls back to the lead's `business_category` and `city`).

**Testing before the Telecaller dashboard exists:** `scripts/staging/ba-qa-clients.mjs` (staging only, removable with `--remove`) writes QA
leads exactly as a hand-over leaves them (lead owned by `qa.telecaller@example.com`, call status `INTERESTED`, `ba_contacts` row assigned to
`qa.business.associate@example.com`). It is a test fixture, not a lead-creation path in the BA dashboard.

The five `20270403000100`–`0500` files were renamed (first run as `20270328…`–`20270401…`), content unchanged, and **are already applied on the staging
database**. The handover of 2 Dec 2026 recorded `20270327000100_telecaller_ba_sync.sql` as *not yet run* on staging; verify before relying on links,
`/telecaller/demos` or `/ba/assigned-leads`: `select count(*) from pg_proc where proname = 'telecaller_ba_link_set';` (expect 1).

---

# Part 2: Proposed integration requirements (not implemented)

> **Update (Dec 2026):** P2, P3 and P4 are built in migration `20270424000100_telecaller_handover_details.sql` (city and type of business in the
> Telecaller lead form; website, Instagram link and requirements at Convert and through *Client details*, without replacing what the BA wrote).
> Detail: `docs/TELECALLER_BA_SYNC.md`, "Hand-over details for the Business Associate's research". The rest of Part 2 is unchanged.

Everything below is a proposal. **Any shared schema change (Zod in `shared/validation.ts`, types in `shared/contracts.ts`, or SQL) is to be agreed
before implementing**, and goes in a new migration with a later timestamp (`AGENTS.md` §3).

**P1. Use the existing hand-over; do not build a second one.** Create the BA contact only through `telecaller_lead_convert`, `telecaller_lead_save`
(linked Telecaller), `telecaller_lead_demo_required` or `demo_book`. Always identify the lead by `customers.id`; read the BA contact id from
`converted.contactId`.

**P2. Send the data research needs (to be agreed).** For good BA research the lead should carry, before or at conversion:
- `company` (already required);
- `businessCategory` from the CRM list above, saved in `customers.business_category`;
- `city`, saved in `customers.city`.
Today `telecallerLeadSchema` refuses both fields. Proposed change: add `city: leadCreateSchema.shape.city` and `businessCategory` (restricted to
`AI_WEBSITE_BUSINESS_TYPES`) to `telecallerLeadSchema`, and return them in `private.telecaller_lead_json`. `create_lead` / `update_lead` already store them.

**P3. Website / Instagram at conversion (to be agreed).** No function lets a Telecaller write `ba_contacts.profile`. Proposal: an optional
`website` (http/https URL, ≤2000) in `baConvertSchema`, written by `telecaller_lead_convert` into `ba_contacts.profile.website`, merged into the
existing object (not replacing it). An Instagram link has no field today; options are `profile.digitalPresence` (existing key) or a new key added
to `PROFILE_FIELDS`. Until agreed, the Telecaller can put the website / Instagram link in the Convert `note` (stored as `handover_note`).

**P4. Requirements at conversion (to be agreed).** Optional: let Convert pre-fill `ba_contacts.requirements` (≤5000). Today use `customers.notes`
or the Convert `note`.

**P5. What the Telecaller dashboard must not change:**
- the unique `ba_contacts.lead_id` rule, the four hand-over functions and their checks (own lead, same department, *Interested* for Convert);
- the stored enum values (`HOT/WARM/COLD`, call statuses, stages, demo statuses); show `WARM` as "Mediocre" with `QUALIFICATION_LABEL`;
- `ba_contacts.stage` and `ba_contacts.demo_status` derived values (stages move via `private.ba_advance`; demo statuses via the `ba_demos` trigger);
- no direct table writes, no `service_role` key in the browser, no ids or roles trusted from the browser;
- existing migrations (never edit; add new ones), and the BA routes under `/ba/*`.
