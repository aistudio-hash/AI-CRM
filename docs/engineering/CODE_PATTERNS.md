# Code patterns: how things are written here

The approved way to do the common things, each with the file that shows it. Follow the neighbouring code when in doubt. Conventions are
also listed in `AGENTS.md` §5 and §8.3 to §8.4; this file is the "how", with examples from the repository.

## 1. Frontend (React, `src/`)

### 1.1 Calling the API

Every call goes through `src/lib/api/client.ts` and is declared once, typed, in `src/lib/api/endpoints.ts`:

```ts
// src/lib/api/endpoints.ts
syncStatus: () => api.get<CrocodialSyncStatus[]>('/crocodial/sync'),
```

- The response type comes from `shared/contracts.ts`. Do not call `fetch` from a component.
- Show the server's message with `errorMessage(e)` (`src/lib/api/client.ts`): it is already written for the user.
- The client shares identical GETs that are in flight and forgets everything on any write. Do not add a cache on top of it
  ([PERFORMANCE_GUIDE.md](PERFORMANCE_GUIDE.md) §4).
- New features use the API, not direct `supabase.from(...)` reads from the browser. The older hooks that read tables directly
  (`src/lib/support.ts`, `src/lib/workTasks.ts`, `src/services/teamMemberStore.ts`) are existing code, not the model.

### 1.2 There is no data-fetching library, on purpose

State is React state plus small hooks. Do not add TanStack Query, SWR, Redux or a router library: it would create a second way of
doing everything ([ADR-0010](../architecture/decisions/0010-no-data-library-small-helpers.md)). The helpers that cover the needs:

| Need | Use | File |
| --- | --- | --- |
| A list that must not show an older answer over a newer one | `useLatestRequest()` | `src/lib/latestRequest.ts`; used in `src/components/crocodial/CrocodialLeads.tsx` |
| Search as you type | a 300 ms debounce, then the request | `useDebounced` in `src/components/team-member/pipeline/shared.tsx` |
| Several parts of a screen asking for the same list at once | `sharedLoad(key, load, fresh)` | `src/lib/sharedLoad.ts`; used in `src/lib/support.ts`, `src/lib/workTasks.ts` |
| A list that stays live | `useLiveReload(reload, tables)` or `listenToTables(tables, cb)` | `src/lib/useLiveReload.ts`, `src/lib/realtimeShared.ts` |
| A menu page whose code loads when opened | `lazyPage(() => import('./X'), 'X')` | `src/lib/lazyPage.tsx`; used in `src/components/sales-head/SalesHeadDashboard.tsx` |
| A heavy library needed on a click | `await import(...)` at the point of use | `src/lib/loadJsZip.ts`, `src/lib/ocr/readShopPhoto.ts` |
| Remember the page a dashboard was on | `useRememberedPage` | `src/hooks/useRememberedPage.ts` |
| A toast, a confirmation, a prompt | `toast`, `confirmAction`, `promptInput` | `src/components/feedback/AppFeedback.tsx` (never `alert` / `confirm` / `prompt`: a test fails) |

### 1.3 A dashboard and its pages

- A role dashboard is one component with a `page` state and a menu; `src/App.tsx` loads each dashboard with `lazy`.
- Inside a dashboard, pages opened from the menu are `lazyPage(...)` constants. The **landing** page and anything always on screen (the
  shell, the bell) stay normal imports, and so do sections rendered inside another page: a lazy piece inside a lazy page shows two
  loading flashes.
- A page reads only what it shows. A dashboard that needs a number asks for the number; it does not download the list and count it.

### 1.4 Lists, filters and paging

- Filter, sort and page **on the server**. Never load a table into the browser to filter it.
- Debounce typing; guard against out-of-order answers (`useLatestRequest`); reset to page 1 when a filter changes.
- Totals shown as "of N" are exact; keep them exact.
- Reference for a complete filtered, paged list with counts: `src/components/crocodial/CrocodialCallsPanel.tsx`.

### 1.5 Live updates

- Use the shared channel helpers. A screen must not call `supabase.channel(...)` for a plain table:
  `supabase/tests/realtime_channels_guard.test.ts` fails if one does (the allowed exceptions are listed in that test, with reasons).
- On a change, re-read as little as possible: the changed part, not every list on the page (`reloadReads` in `src/lib/support.ts` is the example).
- No polling timers where a live change or reload-on-action works. The existing timers stop while the tab is hidden; a new one must too.

### 1.6 Forms

- Validate with the **same** Zod schema the service uses (`shared/validation.ts`).
- Disable the submit button while saving; show the server's message; focus the first invalid field (`src/lib/focusFirstInvalid.ts`).
- A write that may be retried must be safe to repeat: the database function is what makes it so (a unique key, `on conflict`).

### 1.7 Every screen has four states

Loading, empty ("No ... yet", never sample data), error (the server's message, with a way to retry), and not allowed. Hiding a button is
a courtesy, not a permission: the database refuses the action whoever calls it.

### 1.8 Sign-out and stored data

Business data is not kept in `localStorage`. What a screen keeps in memory must be dropped on sign-out; the lead store shows how
(`src/lib/leadCache.ts`, called from `logout` in `src/context/AuthContext.tsx`). Preferences (theme, last page) may stay.

### 1.9 Look and layout

Tailwind, the shared shell (`src/components/layout/shell`), the existing buttons and inputs. Labels for inputs, `aria-label` on icon
buttons, keyboard usable, no sideways scroll at phone widths (`docs/MOBILE_UI_GUIDELINES.md`,
`node scripts/mobile-audit/run.mjs`). Role names shown to people come from `shared/roleNames.ts` ("Super Admin" is displayed as
"Managing Director", "Operations Head" as "CEO"); the stored keys never change.

## 2. API (Hono, `server/`)

### 2.1 An endpoint, layer by layer

```ts
// server/routes.ts: next to its neighbours; `options: S` marks a sensitive (extra rate-limited) route
{ method: 'GET', path: '/crocodial/calls', handler: crocodial.calls },

// server/controllers/index.ts: no logic
calls: (async ctx => ok(await svc(ctx).crocodial.calls(ctx.req.query))) as Handler,

// server/services/CrocodialService.ts: validate, then one repository call
const q = parse(crocodialCallsQuerySchema, query);

// server/repositories/CrocodialRepository.ts: ONE database call, as the caller
calls(filter, sort, offset, limit) {
  return this.rpc<CrocodialCallsPage>('croc_calls_search', { p_filter: filter, p_sort: sort, p_offset: offset, p_limit: limit });
}
```

- The repository uses `ctx.db`, the client **as the signed-in person**. Row-level security and the function's own checks apply.
- The service never decides permissions from `actor.role`; it may pre-check to give a clearer message, but the database function is
  the check. Never use an id, role, price or total sent by the browser to authorise anything.
- Request and response shapes: one Zod schema in `shared/validation.ts`, one type in `shared/contracts.ts`. Add yours in one block
  with a heading comment; do not reorder or reformat the file (`AGENTS.md` §4).
- Errors: throw `AppError(code, message)` (`server/http/errors.ts`). Database errors raised as `FORBIDDEN: ...`,
  `VALIDATION_ERROR: ...`, `NOT_FOUND: ...`, `CONFLICT: ...` pass through with their message; write those messages for the user.
- The response contract is `{ success, data | error }`. Never change the shape of an existing response: add optional fields.

### 2.2 Extend an endpoint or add one?

- **Extend** when the screen needs one more field or filter of the same list for the same audience: an optional query parameter or an
  optional response field.
- **Add** when the audience, the permission rule or the cost is different (a count for a dashboard is not the list with a flag; a
  client route is never a staff route with a parameter).
- **Do not** build one large endpoint that returns everything a dashboard might need: the fast parts then wait for the slowest
  ([ADR-0005](../architecture/decisions/0005-no-boot-endpoint.md)).

### 2.3 Round trips

Each repository call is a network round trip to the database server.

- A read endpoint should need one call after authentication; a write, one function call that also returns what the screen needs
  next. Anything more needs a reason in the pull request.
- Calls that do not depend on each other go in one `Promise.all` (`PipelineService.get` in `server/services/PipelineService.ts`).
- A loop with an `await` on the database inside it is an N+1: move the loop into one database function.
- **A list with joined details picks the page first.** PostgREST places embedded rows *before* the limit, so a list that selects
  related rows computes them for every match. Select the ids of the page (filters, order, range, exact count), then read the details
  for those ids (`PipelineRepository.list`, `server/repositories/PipelineRepository.ts`; [ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) L-02).
- A count asks for the count: `select('id', { count: 'exact', head: true })`, not a row with all its columns.
- Select the columns used; no `select('*')` on the server.

### 2.4 Work after the answer

Sending e-mail, WhatsApp or push never delays the response. Return `after: () => Promise` from the handler, or use
`afterResponse(c, promise)` in `server/app.ts` (Cloudflare `waitUntil`; awaited on Node and in tests, so tests see the result). Keep
the wait only where the person pressed a button to send and is looking at the result. The scheduled dispatch is the safety net for
anything not sent at once, so the work must be claimable from the database (see the dispatchers in `server/automations/`).

### 2.5 The privileged client

`getServiceClient()` (`server/db/supabase.ts`) bypasses row-level security. Use it only where the list in
[SECURITY_GUIDE.md](SECURITY_GUIDE.md) §3 allows, and only after a check made as the caller. It has a 60-second deadline; the
caller's client has 20 seconds.

### 2.6 Outside services

A module under `server/` with: its own timeout (`AbortSignal.timeout`), a bounded retry for transient errors, no retry for a refused
credential, a short error code in the result and never the provider's raw text to the user. A URL that came from a user goes through
`server/net/safeFetch.ts` (blocks private and metadata addresses, re-checks redirects). `server/crocodial/client.ts` is the model for a
rate-limited API.

### 2.7 Scheduled work

A step inside the existing cron endpoints (`server/app.ts`), with: a claim or lease in the database so two runs cannot do the same
work, a time budget, its own `try` so one step failing does not stop the others, and a small bounded concurrency (the Crocodial sync
reads two accounts at a time, `CONNECTION_CONCURRENCY` in `server/crocodial/sync.ts`).

### 2.8 Settings

Every environment variable the server reads is named in `.env.example` with a comment (a test fails otherwise:
`supabase/tests/cloudflare_audit.test.ts`). Secrets are Worker secrets; only `VITE_` values reach the browser, and those are public by design.

### 2.9 Logging

One JSON line per request already exists (method, route, status, time, request id, user id). Log codes and ids, never tokens,
passwords, request bodies or personal data. The request id travels to the database (`X-Request-Id`) and into audit rows.

## 3. TypeScript

Strict. No `any` in new code except at a real boundary (a raw database row being mapped), no `@ts-ignore`. Small functions, the
naming and comment density of the surrounding file. Comments say **why**. Remove what your change makes unused, and only that.

## 4. Things a test will stop you doing

| Guard | Stops |
| --- | --- |
| `supabase/tests/no_hardcoded_secrets.test.ts` | a key, token or JWT written in `src/`, `server/`, `api/`, `worker/`, `shared/` |
| `supabase/tests/no_native_dialogs.test.ts` | `alert`, `confirm`, `prompt` |
| `supabase/tests/realtime_channels_guard.test.ts` | a screen opening its own Realtime channel for a plain table |
| `supabase/tests/cloudflare_audit.test.ts` | an environment variable not documented in `.env.example` |
| `supabase/tests/notification_category.test.ts` | a notification type written by a migration with no category |
| `supabase/tests/schema_security_guard_test.sql` | a table without row-level security, an open policy, a `security definer` function without `search_path` |
| `supabase/tests/security_test.sql` | a function or table that signed-out visitors can reach |

## Role menus (December 2026)

A dashboard's menu is one pure definition, `RoleMenu<P>` from `src/components/layout/roleNav.ts`: groups of workspaces (names, icons and
address segments from the catalogue `src/components/layout/workspaces.ts`), each with one or more tabs (pages), five phone tabs, `aliases`
for old page ids and addresses, and `extraPages` reachable only by link. The dashboard derives the desktop menu (`toShellGroups`), the
address of a page (`pathOfPage`), the page of an address (`pageFromPath`), what an old id now opens (`resolvePage`, never a page the role
lacks) and the search entries (`searchEntries`). Keep the definition in its own file next to the dashboard and test it like
`supabase/tests/ba_nav.test.ts` (five phone tabs; every old page reachable). Two traps: a workspace and a page may share a name ("demos"),
so the menu's choice (`openNav`: a workspace opens its first tab) and a page's own id (`open`) are opened differently; and a workspace's
tab row needs its own accessible name ("Demos sections") because pages may have tab lists of their own.
