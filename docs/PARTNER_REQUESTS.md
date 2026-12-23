# Business partner requests (23 Dec 2026)

The careers website's Partner page has a short form: name, mobile, city, an optional e-mail, who they are and how they want to work with Amuwa.
It used to open the visitor's own e-mail app; now it saves the request in the CRM. No account is made and nothing is promised about income.

## What happens
1. The website's server calls `POST /partner-requests` (public, strict fields; limits `PARTNER_PER_IP_HOUR` 5, `PARTNER_PER_EMAIL_DAY` 3, `PARTNER_SITE_HOUR` 60).
2. `partner_request_submit` (service role only) saves it and notifies the HR Assistants, the HR head and the Super Admin. A number with a request
   still waiting for a call is not saved twice and nobody is notified again; the visitor gets the same answer either way.
3. If an e-mail address was given, a confirmation goes out at once (`server/careers/partnerRequests.ts`), under the candidate e-mails' switch
   (`CAREER_EMAIL_MODE=live`) and the testers' guard. It is sent once and not retried.
   When HR saves a new status the partner is e-mailed too (Called, Agreed, Not going ahead; each at most once). HR's note is never sent.
4. HR works through **Recruitment portal → Partner Requests**: New, Called, Agreed, Not going ahead, with one note. Every change is in the audit log.

## Who
`private.is_hr_leadership()`: HR Assistants, the HR Department Head and the Super Admin. HR Recruiters, other departments, clients and candidates are refused.

## Rollout
Run `supabase/migrations/20270608000200_partner_requests.sql`. Before it is run the form asks the visitor to call instead, and the CRM page says the
database update is missing. No new environment variable is needed.

## Not in this change
No partner login or dashboard, no earnings, fee or agreement (these facts are not decided). No bot check on the form: it relies on the limits.

## Tests
`supabase/tests/partner_requests_test.sql`, the "partner requests" block in `api_integration.test.ts`, `ui_partner_requests.test.mjs`, `talent_pool_mail.test.ts`.
