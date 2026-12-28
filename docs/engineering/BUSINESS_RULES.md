# Business rules: roles, hierarchy, ownership and the main workflow

What the organisation looks like **as stored in the database**, who may see what, and how a lead becomes a supported customer.
Verified against the migrations in December 2026. The permission tables per feature are in `docs/ROLE_AND_PERMISSION_MATRIX.md`; this
file is the model underneath them.

**Do not change a role, a scope rule or a workflow step to make an implementation simpler.** They are business decisions. If a task
seems to need one changed, stop and ask.

## 1. Roles as stored

There are only four stored roles. Everything else is a role **plus** a flag, a team's division or a department.

```
app_role        SUPER_ADMIN | DEPARTMENT_HEAD | TEAM_HEAD | TEAM_MEMBER      (profiles.role)
account_status  PENDING | ACTIVE | SUSPENDED | REVOKED | REJECTED            (profiles.status)
team_division   SALES | SUPPORT | GENERAL                                    (teams.division)
```

`private.my_role()` answers only for an `ACTIVE` profile: every other status has no role at all.

| Business role | Stored as | Shown as | Lands on |
| --- | --- | --- | --- |
| Super Admin | `SUPER_ADMIN` | **Managing Director** | `SuperAdminDashboard` |
| CEO (Operations Head): Sales, Support, or both | `DEPARTMENT_HEAD` + `is_operations_head`; departments in `operations_head_departments`; function `SALES`, `SUPPORT` or empty (both) | **CEO** ("Sales CEO", "Support CEO") | `SalesHeadDashboard` for the Sales function, otherwise `DepartmentHeadDashboard`, each with an Operations page |
| Sales Department Head | `DEPARTMENT_HEAD` + `head_division = 'SALES'` | Department Head | `SalesHeadDashboard` |
| Support Department Head | `DEPARTMENT_HEAD` + `head_division = 'SUPPORT'` | Department Head | `DepartmentHeadDashboard` |
| Department Head without a fixed side | `DEPARTMENT_HEAD`, `head_division` empty: both sides of the home department | Department Head | `DepartmentHeadDashboard` |
| Sales / Support Team Lead | `TEAM_HEAD` in a `SALES` / `SUPPORT` team | Team Lead | `TeamLeadDashboard` / `SupportLeadDashboard` |
| Sales Team Member | `TEAM_MEMBER`, `SALES` team, no `sales_sub_role` | Sales Executive | `BusinessAssociateDashboard` |
| | Since `20270411000200` a Sales Executive receives **no new** Telecaller hand-overs (only Business Associates do); they keep the ones they hold until a manager moves them | | |
| Telecaller | `sales_sub_role = 'TELECALLER'` | Telecaller | `TelecallerDashboard` |
| Business Associate | `sales_sub_role = 'BUSINESS_ASSOCIATE'` | Business Associate | `BusinessAssociateDashboard` |
| Support Team Member | `TEAM_MEMBER`, `SUPPORT` team, no flag. To a client this person is the **Relationship Manager** (not a stored role) | Team Member | `SupportMemberDashboard` |
| Technical Consultant | `is_technical_consultant`, `SUPPORT` team | Technical Consultant | `TechnicalSupportDashboard` |
| Meta Verifier | `is_meta_verifier`, `SUPPORT` team; extra departments in `meta_verifier_departments` | Meta Verifier | `TechnicalSupportDashboard` (verifier mode) |
| Accounts Department Head / Team Lead / Team Member | the plain roles in the department with slug `accounts` | Department Head / Team Lead / Team Member | `DepartmentHeadDashboard` / `AccountsDashboard` |
| HR Admin Head | `DEPARTMENT_HEAD` of the department with slug `hr` | HR Department Head | the HR panel |
| HR Recruiter | HR staff + `hr_sub_role = 'HR_RECRUITER'` | HR Recruiter | `RecruiterDashboard` |
| HR Assistant | HR staff + `hr_sub_role = 'HR_ASSISTANT'` (older accounts: empty) | HR | the HR panel |
| | **Since `20270427000100` (owner decision, 10 Dec 2026: the company has no HR Head) every active HR member who is not an HR Recruiter has the HR Head's powers**: `private.is_hr_leadership()` and the functions that named the HR Department Head (review / internship decisions and exceptions, probation, telecaller settings, final placement, HR notifications). Nobody changes their own HR designation; Recruiters and Super Admin-only actions are unchanged. The automatic choice of ONE HR reviewer (`rv_assign`, `rv_tell`, `tc_hr_reviewer`) falls back to that HR member when there is no HR Department Head (`20270428000200`, `private.hr_default_reviewer()`) | | |
| Client | **not a profile**: an Auth user linked in `customer_client_accounts` | | `src/client/ClientApp.tsx` (`/client/*`) |
| Candidate | **not a profile**: `career_applicants` | | API only (`server/candidateRoutes.ts`); `/candidate` and `/careers` are not served on the CRM domain (`src/main.tsx`) |

Also in the code, easy to forget: Department HR (`hr_sub_role = 'HR_DEPARTMENT'`, a Team Member in a `GENERAL` team of a business
department → `DepartmentHrDashboard`); the other Sales sub-roles `INFLUENCER`, `VISIT_SALES`, `BUSINESS_PARTNER` (a "not set up yet"
page); AI Studio and AI Design Studio staff (their own dashboards); the unified departments International and Reseller
(`departments.unified_sales_support` → `UnifiedDashboard`); plain `GENERAL` Team Leads and Team Members.

Facts that trip people up:

- **"CEO" means two things.** On screen it is the Operations Head. In database and server text written before the rename, "CEO" and
  "Super Admin" both mean the `SUPER_ADMIN`, shown as Managing Director. `shared/roleNames.ts` relabels text on the way out; the
  stored keys (`SUPER_ADMIN`, `is_operations_head`) never change. Meetings documents that say "CEO approval" mean the Managing Director.
- A Technical Consultant and a Meta Verifier are mutually exclusive (a trigger enforces it).
- **A Sales Team Lead or Department Head can have a job role too** (`profiles.job_role`: Business Associate, Telecaller, Sales Executive). It only decides what
  HR's reports list them as and, for a Team Lead of a Sales team, the role they are scored in (Sales performance, since `20270706000100`): no permission, dashboard or hand-over follows from it (`docs/SALES_TEAM_JOB_ROLES.md`). A Team Member's is their `sales_sub_role`.
  The heads of International and Reseller can have one, nobody in the Design Studios can (`private.department_has_sales`).
- There is no `designation` or `function` column on `profiles`; the designation is in `employee_personal_details`.
- The dashboard a person lands on is computed in the database (`profiles.default_dashboard`, set by a trigger) and mapped in
  `src/lib/auth/roleMapping.ts`. That mapping is **navigation only**; it authorises nothing.

Where to look: columns in `20261006000100_core_schema.sql` and the migrations that add each flag; display names in
`shared/roleNames.ts`; routing in `src/App.tsx` and `src/utils/router.ts`.

## 2. Hierarchy and scope

Chain: Managing Director → CEO → Department Head → Team Lead → Team Member.

| Rule | Decided by (latest definition) |
| --- | --- |
| Who may create or manage whom: the Super Admin creates heads, leads and members; a Department Head creates leads and members of the department; a Team Lead creates members of the team. Nobody changes their own role, status or placement | `private.actor_can_assign_role` (`20261212000200`) |
| A member's direct Team Lead: `manager_id` if that person is an active Team Lead of the same team; if `manager_id` is empty, the team's **only** Team Lead; with several leads and none assigned, nobody | `private.direct_lead_of` (`20270107000100`), `private.sole_team_lead` |
| What a Team Lead sees: themselves and their **direct** members. A member with no resolvable lead is visible to no Team Lead | `private.led_by`, `private.lead_sees` (`20261225000100`); set form `private.my_direct_people()` (`20270408000200`) |
| Which (department, side) pairs a head covers: the home department with `head_division`; rows of `department_access`; for an Operations Head, `operations_head_departments`. An empty side means the whole department | `private.scopes_of` (`20270331000100`), `private.my_scopes` |
| Which department a head is working in **right now**: the `X-Active-Department` / `X-Active-Division` headers, accepted only if within the scopes above; otherwise the home department. The headers never grant access | `private.active_department_id`, `private.active_head_division` (`20261124000100`); `private.my_department_id()` returns the active one |
| Narrowing a head to the active side | `private.sales_scope_team` (`20261123000100`), `private.head_covers` (`20261224000100`); `GENERAL` teams count for either side |
| One head per department and side | a trigger from `20261120000100` |

"Facet" departments (for example Wabatalk as the Support side of D Talk, `departments.facet_of`) resolve to the base department's
side. Unified departments are always whole (no sides).

**Sales and Support are separate.** A head of one side, a Team Lead, and everybody below them see only their side's records. Any
feature that lists people, leads, customers, calls or tickets must be tested from both sides.

## 3. Who owns a record

- A customer or lead has `owner_id`; `team_id` and `department_id` are **derived from the owner** by a trigger on every write
  (`private.tg_customers_before_write`). Never set them from the browser. Changing the owner is checked by
  `private.can_assign_customer_owner`.
- **Who may open a customer** (`private.can_access_customer`): the Super Admin, any; a Department Head, those of the active
  department (and side); a Team Lead, those of the team owned by themselves or their direct members; a Team Member, their own.
- **After hand-over to Support**, access follows `customer_onboarding`: the `team_lead_id` at stages `TEAM_LEAD` and `TEAM_MEMBER`, the
  `team_member_id` at `TEAM_MEMBER`. Verifiers and consultants have their own read rules for customers routed to them.
- The department-wide Support desk is a setting (`access_settings.support_desk_department_wide`); it was switched **off** by
  `20270114000100`.
- **A client** is resolved from the signed-in account (`private.my_client_customer()`); `client_*` functions take no customer id.

## 4. The main workflow

State columns: `customers.lifecycle_stage` (`LEAD`, `POTENTIAL`, `ONBOARDING`, `CUSTOMER`, `LOST`), `lead_status` (`NEW`, `CONTACTED`,
`INTERESTED`, `READY_TO_BUY`), `payment_workflow` (`NONE`, `PENDING_PAYMENT_CONFIRMATION`, `RETURNED_FROM_ACCOUNTS`,
`PAYMENT_CONFIRMED`), `customer_onboarding.stage` and `handover_stage` (`CONSULTANT`, `DEPARTMENT_HEAD`, `TEAM_LEAD`, `TEAM_MEMBER`).

| # | Step | Who | Database function | Result |
| --- | --- | --- | --- | --- |
| 1 | Create a lead | Sales | `create_lead` (inbound enquiries: `claim_inbound_lead`) | `LEAD` |
| 2 | Move to Potential | Sales | `move_customer_to_potential` | `POTENTIAL`, `READY_TO_BUY` |
| 3 | Record a payment and attach proof | Sales | `record_customer_payment`; `payment_proof_files` | a pending payment |
| 4 | Send to Accounts | Sales | `send_lead_to_accounts`: needs a ready lead or a Potential, a payment, a service, a proof, whole rupees | `PENDING_PAYMENT_CONFIRMATION`; Accounts notified and e-mailed; audited |
| 5 | Verify the payment | Accounts | `accounts_record_payment`, `accounts_verify_payment`, `accounts_reject_payment`, `accounts_reverse_payment` | payment `VERIFIED` / `REJECTED` / `REVERSED` |
| 6 | Confirm | Accounts | `accounts_confirm_and_return`: needs a verified amount | `ONBOARDING`, `PAYMENT_CONFIRMED`; audited. **This is the only way onboarding starts** |
| 6b | Return to Sales instead | Accounts | `accounts_return_to_leads`: a reason is mandatory; refused once a payment is verified | `RETURNED_FROM_ACCOUNTS`; the stage is kept |
| 7 | Issue the invoice | Accounts | `accounts_issue_invoice`, then confirm payment on it | the paid PDF is e-mailed; WhatsApp optional |
| 8 | Create the client login | Accounts | `accounts_client_login_begin`, `record_client_account` | automatic only with `AUTO_CLIENT_LOGIN=on`; the welcome message is queued |
| 9 | Collect documents and checklist, send on | Sales | `forward_onboarding_to_support` | route `META` (Meta Verifier) or `TECHNICAL` (Technical Consultant); send-back: `return_onboarding_to_sales` |
| 10 | Meta verification | Meta Verifier | `set_meta_verification`, `record_meta_outcome`, `mark_meta_verification_completed` | `meta_status`; the completion message is queued |
| 11 | Hand over | consultant → Department Head → Team Lead → Team Member | `send_to_department_head`, `pass_to_team_lead` (Department Head or Super Admin), `assign_to_team_member` (the Team Lead, to a direct member) | `handover_stage` advances; each step audited |
| 12 | Support | Support team | `support_tickets`, `set_service_setup` | |

Routes for these are in `server/routes.ts` under `/pipeline/customers/:id/...`; the calls are in `server/repositories/PipelineRepository.ts`.

Rules that must survive any change here:

- Money and state move in one database function, with a row lock and an audit entry. Never split a step across API calls.
- Amounts are whole rupees. GST, invoice numbering and series are in `docs/PAYMENT_GST.md` and `docs/DYNAMIC_INVOICES.md`.
- Messages to customers (e-mail, WhatsApp) are **queued** in `automation_jobs` and sent by the dispatcher; they go out for real only when
  `AUTOMATION_MODE=live`. A test never sends one.
- **Importing a lead from Crocodial triggers nothing**: no onboarding, no payment step, no message.
- The Technical Consultant does not create client logins; Accounts does.

Known gaps (verified by search, December 2026): no function was found that sets `lifecycle_stage = 'CUSTOMER'` on the consultant / Meta
route (only the direct journey's `send_to_delivery_departments` does), and none that sets `LOST`; the consultant follow-up delay has no
default; the Department Head screen has no "Meta verification completed" button; incentive payouts are phase 2. Treat these as open
questions for the owner, not as things to "fix" on the way past.

## 5. Other modules in one line each

| Module | Tables | Entry | Document |
| --- | --- | --- | --- |
| Attendance | `attendance_records`, `attendance_events`, `attendance_correction_requests` | `src/components/attendance/AttendancePage.tsx` | `docs/ATTENDANCE_MANAGEMENT.md`, `docs/ATTENDANCE_PUNCH.md` |
| Leave | `leave_requests`, `paid_leave_ledger` | `/leave/*` | `docs/HR_ATTENDANCE_LEAVE.md` |
| Field visits | `field_visits`, `field_visit_lead_routes` | `server/services/FieldVisitService.ts` | `docs/FIELD_VISIT.md` |
| Meetings | `meetings`, `meeting_attendees`, `meeting_summaries` | `server/services/MeetingService.ts` | `docs/MEETINGS_GOOGLE_CALENDAR.md`, `docs/MEETING_SUMMARIES.md` |
| Reports | `work_reports`, `work_report_packages` | `server/services/WorkReportService.ts` | `docs/REPORTING_HIERARCHY.md`, `docs/WORK_REPORTS.md` |
| Tasks | `work_tasks`, `work_task_updates` | `server/services/WorkTaskService.ts` | `docs/TASK_MANAGEMENT_V2.md` |
| HR and recruitment | `hr_*`, `career_*` | `server/services/RecruitmentService.ts`, `CareerService.ts` | `docs/HR_RECRUITER.md`, `docs/CANDIDATE_PORTAL.md` |
| Notifications | `notifications`, `notification_deliveries` (written through `private.notify`) | `src/context/NotificationContext.tsx` | `docs/NOTIFICATION_ARCHITECTURE.md` |
| Chat | `chat_conversations`, `chat_messages`, `chat_members` | `server/services/ChatService.ts` | `docs/CHAT.md` |
| Quotations | `ba_quotations`, `service_prices` | `server/services/QuotationService.ts` | `docs/QUOTATIONS.md` |
| Wallet and incentives | `wallet_credits`, `incentive_rules`, `incentive_claims` | `server/services/PayoutService.ts` | `docs/EMPLOYEE_WALLET.md`, `docs/SALES_INCENTIVES.md` |

## 6. Documents that disagree with the code (the code is right)

Found while verifying this file; correct the document when you next work in its area.

| Document | Says | Now |
| --- | --- | --- |
| `docs/ROLES_AND_LIFECYCLE.md` §2 | a Department Head cannot have several departments | allowed since `20261224000100` (`docs/FUNCTION_SCOPES.md`) |
| `docs/TECHNICAL_CONSULTANT.md` | the consultant creates the client login | only Accounts does |
| `docs/LEADS_ONBOARDING.md`, `docs/PAYMENTS_ACCOUNTS.md` diagram | the first payment starts onboarding; a return goes back to Leads | onboarding starts only at the Accounts confirmation; a return keeps the stage (`20270406000200`) |
| `docs/TELECALLER.md` | a Business Associate gets the "not set up yet" page | they have their own dashboard |
| `docs/TEAM_LEAD_OWNERSHIP.md` | the department-wide Support desk is kept on | switched off by `20270114000100` |
| `docs/HR_RECRUITER.md` | two (or three) HR designations | four values including `HR_DEPARTMENT` |
| `docs/COMPANY_WORKFLOW.md` | describes a page | the page was removed; the API and function remain |
| `docs/CANDIDATE_PORTAL.md` | `/candidate` and `/careers` screens | both redirect to the CRM home; the API remains |
