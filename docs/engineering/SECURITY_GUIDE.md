# Security guide

How this CRM is protected, what every change must keep true, and the tests that prove it. The history of findings and fixes is in
`docs/SECURITY.md`; the open ones are in `docs/architecture/ARCHITECTURE_AUDIT.md` §5.1.

## 1. The model in five sentences

1. The browser signs in with Supabase Auth and sends the access token with every API request.
2. The API never decides who the caller is from the token's contents or from anything in the request: `public.api_session` (called with
   that token) returns the profile, status and scope from the database, on every request.
3. All data access is made **as the caller**, so row-level security and each function's own checks apply to it.
4. Business rules and permissions live in `security definer` functions and policies; the API and the screens only repeat them to be helpful.
5. A small, listed set of operations uses the service-role key, each after a check made as the caller (§3).

So calling PostgREST directly with a stolen token gains nothing the token's owner could not do, and hiding a button protects nothing.

## 2. Rules for every change

- **Never trust a role, an employee id, a department id, a division, a price or a total sent by the browser.** The database function
  works out who the caller is and what they may touch.
- **Scope ids are checked, not believed.** `X-Active-Department` and `X-Active-Division` are validated in the database
  (`private.active_department_id`) against what the Super Admin authorised for that Department Head.
- **A record outside the caller's scope is "not found"**, in lists, in detail calls, in counts, in exports and in search.
- **Row-level security is never switched off**, for speed or for convenience. A slow policy is rewritten to be set-based
  ([DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5), with a test proving the same rows are visible.
- **Every new table**: `enable row level security`, and either policies or no grant at all. Every new `security definer` function:
  `set search_path = ''`. A test fails otherwise (`supabase/tests/schema_security_guard_test.sql`).
- **Every new public function**: `revoke all ... from public, anon`, then the grant it needs. Signed-out visitors may call exactly
  three functions (`list_registration_options`, `career_jobs`, `career_job`); a test fails if that grows.
- **Clients** (customer logins) reach only `/client/*` routes and `client_*` functions, which take no customer id.
- **Sales and Support are separate sides.** A Department Head of one side, a Team Lead, or a Crocodial mapping of one division must
  not see the other side's records. Test both directions.
- **Validate input twice**: the shared Zod schema in the service, and again in the database function. Lengths are capped.
- **Errors tell the user what to do, and nothing about the system**: no SQL, stack trace, host name or key.
- **Audit** money, status, permission and personal-data changes in the same transaction (`audit_logs`; metadata is scrubbed of
  anything named like a password, token or secret).

## 3. The service-role key

`getServiceClient()` (`server/db/supabase.ts`) bypasses row-level security. It exists for things a signed-in user cannot do for
themselves. Allowed uses, each already in the code:

| Use | Where | What authorises it first |
| --- | --- | --- |
| Create, ban, delete an Auth user; set a password | `server/repositories/AuthAdminRepository.ts` | a database function called as the caller decides the caller may manage that person |
| Record a security event (a refused or rate-limited request) | `record_server_event` | nothing to authorise: it writes about the request itself |
| Scheduled work with no signed-in user (dispatchers, Crocodial sync, reminders) | `server/automations/*`, `server/crocodial/sync.ts` | the cron secret on the internal endpoint; functions granted to `service_role` only |
| Inbound webhooks (leads, Resend, RazorpayX, biometric punches) | `server/webhooks/*`, `server/email/*` | the sender's secret or signature |
| Storage operations on a path that a database row names | `server/storage/*` | the row was returned by a function called as the caller |
| Google Calendar tokens | `server/meetings/connect.ts` | a signed state bound to the browser that started the connect |

Adding a use:

1. First ask whether a `security definer` function called as the caller can do it instead. Usually it can.
2. If not, the caller's right to do it is established **in the database, as the caller**, before the privileged call, and the id
   passed to the privileged call comes from that answer, not from the request.
3. Never read or write business tables with it from a request handler.
4. Never send it, or anything derived from it, to the browser. CI searches the built bundle for it.

## 4. Endpoints with no signed-in user

They are in `server/app.ts` (not in `server/routes.ts`), and each has its own protection: a shared secret of at least 16 characters
compared in constant time, or a signature, or a rate limit plus an abuse check. **With no secret configured they refuse (503)**; none
may accept everybody (the lead webhook did until December 2026: `WEBHOOK_ALLOW_UNSIGNED=true` is now the only, deliberate, way).
A new one follows `requireDispatchSecret` in `server/app.ts`.

## 5. Secrets

- Keys, tokens and passwords live in Worker secrets; `.env.example` lists the names. Nothing secret is in `src/`, in a `VITE_`
  variable, in a test, a log, a document or a commit. `supabase/tests/no_hardcoded_secrets.test.ts` scans for them.
- A secret that was ever committed stays in git history: it is **rotated at the provider**, not edited out
  (two such keys are open in the audit, SEC-03).
- Crocodial tokens: read from `CROCODIAL_TOKEN_*` secrets or stored encrypted (`server/crocodial/keys.ts`); only "set / not set" and
  the last four characters ever reach the browser.
- Never print a secret's value in output, a report or a chat. Describe where it is.

## 6. Files

Uploads go straight to storage with a signed, single-use link; the path is generated by the database; completion checks the **stored**
object's real size and signature (not what the browser claimed); buckets are private; downloads are signed links of about two minutes.
Follow `PipelineService` document upload or `CareerService` resume upload for a new upload.

## 7. The browser

No `dangerouslySetInnerHTML`. E-mail templates escape every interpolated value (`esc()`). The content security policy allows scripts
only from the site itself (`worker/securityHeaders.ts`); do not add inline scripts or a script CDN. The API sets one cookie only
(`crm_gcal`, for the Google Calendar connect); everything else is the bearer token.

## 8. Negative tests every protected feature needs

For each new function, route or table, the SQL test (and for a route, the API test) shows:

| Case | Expect |
| --- | --- |
| Signed out | refused |
| A pending, suspended or revoked account | refused |
| A Team Member of another team asking for this record by id | "not found" |
| A Team Lead of another team; a Department Head of another department | "not found" / not in the list |
| A Department Head of the **other side** of the same department | not visible |
| A client asking for another customer's record | "not found" |
| An employee of an unrelated department (HR, Accounts) | refused unless the feature is theirs |
| The same id passed in the body, the query and the path of a route that should ignore it | no effect |
| Counts, summaries, exports and search for each of the above | the same restriction as the list |
| A double submit / the same request twice | one result |
| An invalid state transition | `CONFLICT` or `VALIDATION_ERROR`, nothing changed |

The test helpers are `test.login('<persona>')`, `test.check(bool, label)` and `test.must_fail(sql, label, pattern)`
([TESTING_GUIDE.md](TESTING_GUIDE.md) §3).

## 9. Things that need the owner, not a code change

Rotating a key; changing Auth settings (sign-up, password rules, multi-factor sign-in, hooks); firewall, SSH and proxy rules on the
server; anything in Cloudflare's dashboard. Describe the change, the reason, the risk and the way back; do not attempt it
([INFRASTRUCTURE_GUIDE.md](INFRASTRUCTURE_GUIDE.md) §2).
