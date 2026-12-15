# Talent pool and new-role e-mails

Owner's decisions (14 Dec 2026): every HR staff member sees the pool; at most 3 alert e-mails per candidate per week; e-mail only; "Invite to
apply" comes later; interests are used for matching, hobbies are kept for HR to read and never used for matching.

## What happens

1. On the careers site, a candidate who finds no suitable role can join the pool. The tick box is separate from saving the profile and is not
   pre-ticked. They can leave at any time.
2. Once a day the server's scheduled job (`runCareerAutomation`) calls `career_talent_match_run()`. Each newly published vacancy (last 14 days,
   open) is matched to pool members:
   - a skill of the candidate is found in the vacancy's skills or title, or an interest word starts a word of its title or team;
   - the job type matches when the candidate chose one.
3. **What each match produces:** a `CAREER_NEW_ROLE` note on the candidate's Updates page and an e-mail.
4. **Limits:**
   - One alert per candidate per vacancy (unique in `career_talent_alerts`).
   - At most 3 alerts per candidate per 7 days.
   - Nothing for a vacancy the candidate already applied for.
   - At most 500 alerts per run.
5. **The e-mail** names the role and links to it when `CAREERS_SITE_URL` is set on the server, for example `https://careers-test.amuwacorporation.com`. Without it, the e-mail asks the candidate to sign in. Sending follows `CAREER_EMAIL_MODE` (`off`, a dry run, or `live`), as every candidate e-mail does.
6. **HR's view:** Recruiter portal → Recruitment → **Talent Pool**. It lists name, city, education, experience, skills, interests, hobbies, job type, the date joined, the alerts sent and the resume. It has no phone or e-mail.

## Database (migration `20270505000200_career_talent_pool.sql`)

- **`career_applicants`:** `talent_pool_at`, `talent_pool_left_at`, `talent_interests`, `talent_hobbies`, `talent_job_type`.
- **`career_talent_alerts`:** RLS on, no grants.
- **`career_talent_pool()` / `career_talent_pool_set(p_data)`:** the signed-in candidate's own row only.
- **`recruiter_talent_pool(p_search, p_page)` and `recruiter_talent_resume(p_id)`:** HR staff only (`private.recruiter_require()`). The resume is only a pool member's own ready file.
- **`career_talent_match_run()`:** `service_role` only.
- **`career_mail_claim`:** also returns `kind`, `title` and `postingId`.

## API

- **Candidate:** `GET /candidate/talent-pool`, and `POST /candidate/talent-pool` with `{ join, interests?, hobbies?, jobType? }`.
- **HR:** `GET /recruiter/talent-pool?q=&page=` and `GET /recruiter/talent-pool/resumes/:id/url`.

## Tests

- **Database:** `supabase/tests/career_talent_pool_test.sql`.
- **API:** the "talent pool API" block in `api_integration.test.ts`.
- **E-mail wording:** `talent_pool_mail.test.ts`.
- **HR page:** `ui_talent_pool.test.mjs`.
