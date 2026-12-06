-- =============================================================================
-- Careers: one spelling for a vacancy's work mode (ONSITE), so the public "On-site" filter and label work.
--
-- The contract (shared/validation.ts, career_jobs, recruiter_vacancy_save, the HR forms) is REMOTE | HYBRID | ONSITE. The live database was
-- set up differently, so the two halves disagreed:
--   * career_postings_work_mode_check allows ('ON_SITE', 'REMOTE', 'HYBRID') -- NOT 'ONSITE' -- and stored vacancies hold ON_SITE;
--   * private.vacancy_extras_check (used by hr_career_posting / vacancy_save) accepts ON_SITE and refuses ONSITE;
--   * career_jobs(.., p_mode => 'ONSITE') compares work_mode = 'ONSITE', so an ON_SITE vacancy never matches the public On-site filter.
--
-- This migration is data-preserving and safe to run twice. In this order (the order matters: the old constraint must go BEFORE any row is
-- rewritten, or the database refuses the rewrite):
--   1. drops the old constraint;
--   2. adds a BEFORE trigger that writes every work mode in its canonical spelling (ON_SITE / ON-SITE / "On site" -> ONSITE, any case);
--   3. rewrites the existing rows the same way;
--   4. restores career_postings_work_mode_check as ('REMOTE', 'HYBRID', 'ONSITE') (NOT VALID first, then VALIDATE: a value that is none of the
--      three stops the migration with nothing changed instead of being guessed at);
--   5. lets private.vacancy_extras_check accept ONSITE as well as ON_SITE (an in-place edit of the one list; nothing else in it changes).
--      Whatever is sent, the trigger stores ONSITE.
-- No vacancy is removed, unpublished or reordered, and no other column is touched.
-- =============================================================================

-- 1. The old constraint (it only allows ON_SITE, so it would reject the rewrite in step 3).
alter table public.career_postings drop constraint if exists career_postings_work_mode_check;

-- 2. The one place that decides how a work mode is spelled. null in, null out; anything it does not recognise is returned as it came, so the
--    constraint in step 4 (not a guess) decides about it.
create or replace function private.career_work_mode_canonical(p_mode text)
returns text language sql immutable set search_path = '' as $$
  select case upper(regexp_replace(p_mode, '[\s_-]+', '', 'g'))
           when 'ONSITE' then 'ONSITE'
           when 'REMOTE' then 'REMOTE'
           when 'HYBRID' then 'HYBRID'
           else p_mode
         end
$$;
revoke all on function private.career_work_mode_canonical(text) from public, anon, authenticated;

create or replace function private.tg_career_posting_work_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.work_mode := private.career_work_mode_canonical(new.work_mode);
  return new;
end $$;
revoke all on function private.tg_career_posting_work_mode() from public, anon, authenticated;

-- Named to sort before the other triggers on the table: the value is canonical before anything else looks at the row.
drop trigger if exists career_postings_a_work_mode on public.career_postings;
create trigger career_postings_a_work_mode before insert or update of work_mode on public.career_postings
  for each row execute function private.tg_career_posting_work_mode();

-- 3. Existing rows. Only the ones that are spelled differently are touched.
update public.career_postings
   set work_mode = private.career_work_mode_canonical(work_mode)
 where work_mode is not null
   and work_mode is distinct from private.career_work_mode_canonical(work_mode);

-- 4. The constraint the contract describes.
alter table public.career_postings add constraint career_postings_work_mode_check
  check (work_mode is null or work_mode in ('REMOTE', 'HYBRID', 'ONSITE')) not valid;
alter table public.career_postings validate constraint career_postings_work_mode_check;

-- 5. HR input check: accept ONSITE as well as ON_SITE. Edits only the list of allowed work modes, in the function as it is on this database
--    (it is not defined by any migration in this repository). Does nothing when the function is absent, already accepts ONSITE, or reads
--    differently from what is expected.
do $$
declare
  v_fn regprocedure := to_regprocedure('private.vacancy_extras_check(jsonb)');
  v_def text;
begin
  if v_fn is null then return; end if;
  v_def := pg_get_functiondef(v_fn);
  if v_def like '%''ONSITE''%' or position('not in (''ON_SITE'', ''REMOTE'', ''HYBRID'')' in v_def) = 0 then return; end if;
  execute replace(v_def, 'not in (''ON_SITE'', ''REMOTE'', ''HYBRID'')', 'not in (''ON_SITE'', ''ONSITE'', ''REMOTE'', ''HYBRID'')');
end $$;
