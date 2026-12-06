# Architecture map: where things live and how they travel

Use this to decide **where** a change belongs before writing it. Verified in the code in December 2026. The diagram and the audit of
strengths and weaknesses are in `docs/architecture/ARCHITECTURE_AUDIT.md` §3 to §5.

## 1. The layers, and the one rule

```
React screen (src/components/<area>/)
  └─ typed call (src/lib/api/endpoints.ts → src/lib/api/client.ts)
       └─ Hono route (server/routes.ts)
            └─ controller (server/controllers/index.ts): unwrap the request, call one service method
                 └─ service (server/services/*): validate with Zod, orchestrate
                      └─ repository (server/repositories/*): ONE database call each
                           └─ database function or table, as the signed-in person (PostgREST → PostgreSQL)
```

**The database decides.** Every permission and business rule is enforced by row-level security or by a `security definer` function
that checks the caller. The API and the screen repeat a check only to give a friendlier message. A change that enforces a rule only in
the screen or only in the API is wrong, however well it works in the browser.

## 2. Where a change belongs

| I need to... | It belongs in | Not in |
| --- | --- | --- |
| decide who may see or change a record | a database function or policy (`private.*` helpers) | a controller, a React component |
| validate the shape of a request | one Zod schema in `shared/validation.ts`, used by the form and the service | ad hoc checks in a handler |
| define what an endpoint returns | a type in `shared/contracts.ts` | an inline object type |
| add an endpoint | a line in `server/routes.ts` next to its neighbours, a controller entry, a service method, a repository method | `server/app.ts` (that file is middleware and the few routes with no signed-in user) |
| run several database steps as one | **one** database function (a transaction) | several repository calls in a row |
| do something after answering (send mail, push) | return `after` from the handler, or `afterResponse(c, ...)` in `server/app.ts` | an unawaited promise |
| run something on a schedule | a step of `/internal/attendance/reminders` (5-minute) or `/internal/automations/dispatch` (daily) in `server/app.ts`, with a claim / lease in the database | a timer in the browser |
| call an outside service | a module under `server/` with its own timeout and failure handling | the browser |
| show a list that stays live | `listenToTables` / `useLiveReload` over the shared channel (`src/lib/realtimeShared.ts`) | a new Realtime channel of the screen's own, or polling |
| keep something for the session in the browser | React state or a module-level store cleared on sign-out | `localStorage` for business data |

## 3. Source tree

| Path | What |
| --- | --- |
| `src/App.tsx` | The shell: providers, the route → dashboard switch. Dashboards are `lazy` |
| `src/components/<area>/` | Screens, one folder per area. Role dashboards: `superadmin`, `sales-head`, `tasks/DepartmentHeadDashboard.tsx`, `team-lead`, `team-member`, `support-lead`, `support-member`, `telecaller`, `business-associate`, `accounts`, `hr`, `hr-recruiter`, `unified`, `operations` |
| `src/client/` | The Client Portal (customers' own logins), with its own CSS (`.cd-*`) |
| `src/candidate/` | The candidate (careers) portal |
| `src/context/` | `AuthContext` (session, profile, active department), `NotificationContext`, `DepartmentContext`, `LeadStoreContext` (legacy inbound leads) |
| `src/lib/api/` | `client.ts` (the one place that calls the API), `endpoints.ts` (every endpoint, typed) |
| `src/lib/` | Shared helpers: `realtimeShared.ts`, `lazyPage.tsx`, `latestRequest.ts`, `sharedLoad.ts`, `chunkReload.ts`, `support.ts`, `workTasks.ts`, ... |
| `shared/` | `contracts.ts` (types), `validation.ts` (Zod), `roleNames.ts` (display names): used by both sides |
| `server/app.ts` | Hono app: middleware order, authentication wrapper, the routes that have no signed-in user, the cron endpoints |
| `server/routes.ts` | Every signed-in staff route (`RouteDef`: method, path, handler, options) |
| `server/clientRoutes.ts`, `server/candidateRoutes.ts` | The client and candidate route tables |
| `server/auth/authenticate.ts` | `authenticateRequest`: one `api_session` call per request |
| `server/db/supabase.ts` | The three clients: as the caller (default), anon (token checks), service role (few, listed uses) |
| `server/http/` | `errors.ts` (`AppError`, database error → API error), `rateLimit.ts`, `types.ts` |
| `server/services/`, `server/repositories/` | One pair per area |
| `server/crocodial/` | The Crocodial client, directory read and sync |
| `server/automations/` | Dispatchers (e-mail, WhatsApp, HR, finance, welcome), push delivery, reminders |
| `server/webhooks/`, `server/meetings/`, `server/invoices/`, `server/payouts/`, `server/storage/` | Inbound leads; Google Calendar; invoice PDFs and mail; RazorpayX; R2 |
| `worker/` | The Cloudflare entry (`entry.ts`, `index.ts`: `fetch` and `scheduled`), security headers |
| `supabase/migrations/` | The database, as ordered SQL files |
| `supabase/tests/` | All tests (SQL, unit, browser, API, Worker, `e2e/`) and their runners |
| `supabase/maintenance/` | Read-only reports and the settings proposal for the server |
| `scripts/` | Seeding, smoke checks, `perf/` (scale data, benchmarks), `load/` (load test), `ops/` (server report, restore drill) |

## 4. One request

1. The browser calls `/api/v1/...` with `Authorization: Bearer <Supabase access token>` and, for a Department Head working in one of
   several departments or sides, `X-Active-Department` / `X-Active-Division`.
2. Middleware in order (`server/app.ts`): request id → staging guard → access log → security audit → security headers → CORS →
   `no-store` → body limit → per-address flood limit (a Cloudflare binding, not a database call).
3. `authenticateRequest` calls `public.api_session` **once**, with the caller's token. PostgREST verifies the token; the function
   returns the profile, the account status, the checked active department and the rate-limit result. Inactive accounts are refused
   (only `GET /me` lets them through). A busy database is answered "busy, try again"; it is never retried.
4. The handler runs with `ctx.db`, a Supabase client **as the caller**. Every query passes row-level security.
5. Each repository call is one HTTPS round trip from Cloudflare to the database server. This is the main cost of the design: count round
   trips first, query time second ([PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md)).
6. Errors raised by the database as `FORBIDDEN: ...`, `VALIDATION_ERROR: ...`, `NOT_FOUND: ...`, `CONFLICT: ...` become API errors with
   that code and message (`fromDatabaseError`, `server/http/errors.ts`). Anything else becomes a generic message; the detail goes to the log.
7. The answer is `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`.

## 5. Sign-in and sessions

- **Staff** sign in from the browser with Supabase Auth (`src/context/AuthContext.tsx`); the API never sees the password. `GET /me`
  loads the profile; a pending, suspended or revoked account gets its own screen.
- **Nothing in the token is trusted for permissions.** Role, status, department and team come from `profiles` on every request.
  Revoking an account takes effect on the next request and also bans the Auth user.
- **Accounts are created by the server** (`auth.admin.createUser`): staff by a manager, clients at payment confirmation or import,
  candidates by registration. Public sign-up is meant to be closed on the Auth server.
- **Clients** use `/client/*` routes and `client_*` database functions that take no customer id: the customer is the caller's own.
- **Candidates** use `/careers/*` and `/candidate-auth/*`.
- **Failed sign-ins** are counted by an Auth hook (`public.hook_password_verification_attempt`): five in fifteen minutes lock the account.
- **Password links** and Auth e-mails go through the CRM's own hook (`server/automations/authEmailHook.ts`).

## 6. Three ways the browser reads data

| Path | Used by | Know this |
| --- | --- | --- |
| API client | most screens | identical GETs in flight share one call; only the service catalogue is kept (60 s); any write clears everything |
| Direct Supabase reads | tickets, work tasks, support invoices, the team-member store, attendance, notices, legacy leads | still protected by row-level security; not covered by the API client's sharing. Prefer the API for new work |
| Realtime | lists that stay live | one shared channel per tab and table set, paced and paused in hidden tabs. A screen never opens its own channel for a plain table (a test enforces it) |

## 7. Module → documents

| Module | Start with |
| --- | --- |
| Pipeline: leads, potential, payments, onboarding | `docs/LEADS_ONBOARDING.md`, `docs/PAYMENTS_ACCOUNTS.md`, `docs/CLIENT_ONBOARDING_JOURNEY.md`, [BUSINESS_RULES.md](BUSINESS_RULES.md) |
| Accounts, invoices, GST, finance | `docs/ACCOUNTS_DESK.md`, `docs/DYNAMIC_INVOICES.md`, `docs/PAYMENT_GST.md` |
| Support: tickets, hand-over, recharges | `docs/SUPPORT_DASHBOARD.md`, `docs/TICKET_HIERARCHY.md`, `docs/SUPPORT_RECHARGES.md` |
| Roles, hierarchy, scopes | `docs/ROLE_AND_PERMISSION_MATRIX.md`, `docs/REPORTING_HIERARCHY.md`, `docs/DEPARTMENT_SCOPES.md`, `docs/OPERATIONS_HEAD.md` |
| Crocodial | [CROCODIAL_GUIDE.md](CROCODIAL_GUIDE.md), `docs/CROCODIAL_INTEGRATION.md` |
| Attendance, leave, field visits | `docs/ATTENDANCE_MANAGEMENT.md`, `docs/HR_ATTENDANCE_LEAVE.md`, `docs/FIELD_VISIT.md` |
| Meetings | `docs/MEETINGS_GOOGLE_CALENDAR.md`, `docs/MEETING_SUMMARIES.md` |
| Tasks and reports | `docs/TASK_MANAGEMENT_V2.md`, `docs/WORK_REPORTS.md`, `docs/BUSINESS_REPORTING.md` |
| HR and recruitment | `docs/HR_DIRECTORY.md`, `docs/HR_RECRUITER.md`, `docs/CANDIDATE_PORTAL.md` |
| Notifications and push | `docs/NOTIFICATION_ARCHITECTURE.md`, `docs/NOTIFICATION_RELIABILITY.md` |
| Chat | `docs/CHAT.md`, `docs/CHAT_ENCRYPTION.md` |
| Files | `docs/CLOUDFLARE_R2.md` |
| Security and audit log | [SECURITY_GUIDE.md](SECURITY_GUIDE.md), `docs/SECURITY.md`, `docs/ABUSE_PROTECTION.md` |
