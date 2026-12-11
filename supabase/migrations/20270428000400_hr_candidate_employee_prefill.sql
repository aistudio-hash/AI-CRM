-- =============================================================================
-- "Add Team Member" from a selected candidate (owner decision, 11 Dec 2026): HR does not retype what the application already says.
--
-- public.hr_candidate_employee_prefill(application) gives the Employee Requests form the details it can start from: the candidate's name,
-- e-mail and phone, the joining date of their offer, the title of the vacancy and its department. It only READS; the request itself is made
-- through the existing form and the existing approval route, so nothing about who may add an employee changes.
--
-- Who: HR staff (the HR Assistant, and the Super Admin). An HR Recruiter, anyone from another department, an employee and a candidate are
-- refused: adding an employee is HR Assistant work, not recruitment work. Only a candidate who has been selected (SELECTED, JOINING, TRAINING or
-- COMPLETED) can be read this way.
--
-- Safe to run twice. The code works before it is run (the screen then shows the form empty, as today).
-- =============================================================================

create or replace function public.hr_candidate_employee_prefill(p_application uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
begin
  perform private.hr_require_staff();
  select a.id, a.stage,
         coalesce(nullif(btrim(ap.name), ''), nullif(btrim(hc.name), ''), '') as full_name,
         lower(au.email) as email,
         coalesce(nullif(btrim(ap.phone), ''), nullif(btrim(hc.phone), ''), '') as phone,
         j.title as vacancy_title, pos.title as position_title, pos.department_id, dep.name as department,
         o.joining_date, o.status as offer_status
    into r
    from public.career_applications a
    join public.career_applicants ap on ap.id = a.applicant_id
    join auth.users au on au.id = a.applicant_id
    join public.hr_candidates hc on hc.id = a.hr_candidate_id
    join public.career_postings j on j.id = a.posting_id
    join public.hr_positions pos on pos.id = j.position_id
    left join public.departments dep on dep.id = pos.department_id
    left join lateral (
      select x.joining_date, x.status from public.career_offers x
       where x.application_id = a.id and x.status in ('ACCEPTED', 'RELEASED', 'DRAFT')
       order by case x.status when 'ACCEPTED' then 0 when 'RELEASED' then 1 else 2 end, x.created_at desc limit 1
    ) o on true
   where a.id = p_application;
  if r.id is null then
    raise exception 'NOT_FOUND: Application not found.' using errcode = 'P0001';
  end if;
  if r.stage not in ('SELECTED', 'JOINING', 'TRAINING', 'COMPLETED') then
    raise exception 'VALIDATION_ERROR: Only a selected candidate can be added as a team member.' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'applicationId', r.id, 'stage', r.stage,
    'fullName', r.full_name, 'email', r.email, 'contactNumber', r.phone,
    'designation', coalesce(nullif(btrim(r.position_title), ''), r.vacancy_title),
    'departmentId', r.department_id, 'department', r.department,
    'joiningDate', r.joining_date, 'offerStatus', r.offer_status);
end $$;
revoke all on function public.hr_candidate_employee_prefill(uuid) from public, anon;
grant execute on function public.hr_candidate_employee_prefill(uuid) to authenticated;

notify pgrst, 'reload schema';
