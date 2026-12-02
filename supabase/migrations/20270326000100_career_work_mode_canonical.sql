-- =============================================================================
-- Careers: one spelling for a vacancy's work mode, so the public "On-site" filter and label work.
--
-- The contract (shared/validation.ts, career_jobs, the HR forms) is REMOTE | HYBRID | ONSITE. The live database holds the older spelling
-- ON_SITE on some vacancies, and its career_postings_work_mode_check constraint (created by 20261226000200_career_job_catalogue) is
-- missing, so nothing stopped it. Effect on the public careers site:
--   * career_jobs(.., p_mode => 'ONSITE') compares work_mode = 'ONSITE', so an ON_SITE vacancy never matches the On-site filter, and
--   * the facet list offers "ON_SITE", a value the portal's work-mode filter does not know.
--
-- This migration is data-preserving and safe to run twice:
--   1. rewrites ON_SITE / ON-SITE / "On site" (any case, any of space, "-", "_") to ONSITE, and likewise a differently written REMOTE or HYBRID;
--   2. adds a BEFORE trigger that does the same to every future insert or update, whoever writes it;
--   3. restores career_postings_work_mode_check (NOT VALID first, then VALIDATE, so a value that is not any of the three stops the migration
--      with nothing changed instead of being guessed at).
-- No vacancy is removed, unpublished or reordered, and no other column is touched.
-- =============================================================================

-- The one place that decides how a work mode is spelled. null in, null out; anything it does not recognise is returned as it came, so the
-- constraint below (not a guess) decides about it.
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

-- Existing rows. Only the ones that are spelled differently are touched.
update public.career_postings
   set work_mode = private.career_work_mode_canonical(work_mode)
 where work_mode is not null
   and work_mode is distinct from private.career_work_mode_canonical(work_mode);

alter table public.career_postings drop constraint if exists career_postings_work_mode_check;
alter table public.career_postings add constraint career_postings_work_mode_check
  check (work_mode is null or work_mode in ('REMOTE', 'HYBRID', 'ONSITE')) not valid;
alter table public.career_postings validate constraint career_postings_work_mode_check;
