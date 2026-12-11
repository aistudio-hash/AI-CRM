-- =============================================================================
-- Reviews without an HR Head (migration 20270427000300): the one HR person an automatic step names (the HR reviewer of a confirmation /
-- internship review, who in HR is told a review was decided, the HR reviewer of a telecaller's performance review) is the HR Department
-- Head if there is one, otherwise the longest-serving HR member who is not an HR Recruiter, never the employee. Reuses the HR people and
-- the review cycles of the earlier suites; everything here is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- HR reviewer without an HR Head'
reset role;
\i supabase/migrations/20270427000300_hr_reviewer_without_head.sql
\i supabase/migrations/20270427000300_hr_reviewer_without_head.sql

begin;
create temp table hrw (k text primary key, v uuid);
insert into hrw select 'head', id from profiles p where p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'
  and p.department_id = (select id from departments where slug = 'hr') order by p.created_at limit 1;
select test.check((select v is not null from hrw where k = 'head'), 'fixture: HR has a Department Head');
select test.check(private.hr_default_reviewer() = (select v from hrw where k = 'head'), 'with an HR Department Head, the HR Department Head is picked (unchanged)');

\echo '   no HR Head'
update profiles set status = 'SUSPENDED' where department_id = (select id from departments where slug = 'hr') and role = 'DEPARTMENT_HEAD';
insert into hrw select 'asst', private.hr_default_reviewer();
select test.check((select p.status = 'ACTIVE' and p.role in ('TEAM_HEAD', 'TEAM_MEMBER') and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER'
                          and p.department_id = (select id from departments where slug = 'hr')
                     from profiles p where p.id = (select v from hrw where k = 'asst')),
  'without an HR Head, an active HR member who is not a Recruiter is picked');
select test.check((select coalesce(p.hr_sub_role, '') = 'HR_ASSISTANT' from profiles p where p.id = (select v from hrw where k = 'asst'))
                  or not exists (select 1 from profiles p where p.status = 'ACTIVE' and p.hr_sub_role = 'HR_ASSISTANT'
                                   and p.department_id = (select id from departments where slug = 'hr') and p.role in ('TEAM_HEAD', 'TEAM_MEMBER')),
  'someone with the HR Assistant designation comes first');
select test.check(private.hr_default_reviewer((select v from hrw where k = 'asst')) is distinct from (select v from hrw where k = 'asst'),
  'nobody is picked to review themselves');

-- the HR reviewer named on a review
insert into hrw select 'cycle', id from hr_probation_cycles where profile_id is distinct from (select v from hrw where k = 'asst') order by created_at limit 1;
update hr_probation_cycles set hr_reviewer_id = null where id = (select v from hrw where k = 'cycle');
select private.rv_assign((select v from hrw where k = 'cycle'));
select test.check((select hr_reviewer_id = (select v from hrw where k = 'asst') from hr_probation_cycles where id = (select v from hrw where k = 'cycle')),
  'a review that starts without an HR Head names the HR Assistant as its HR reviewer');
select test.check((select count(*) >= 1 from hr_review_assignments where cycle_id = (select v from hrw where k = 'cycle') and reviewer_role = 'HR'
                     and to_id = (select v from hrw where k = 'asst') and reason = 'Assigned automatically (HR, no HR Department Head).'),
  'and the assignment is recorded, saying why');

-- who is told a review was decided
select private.rv_tell(c, 'HRW decided', 'HRW body') from hr_probation_cycles c where c.id = (select v from hrw where k = 'cycle');
select test.check((select count(*) = 1 from notifications where type = 'EMPLOYEE_REVIEW_DECIDED' and title = 'HRW decided'
                     and recipient_id = (select v from hrw where k = 'asst')),
  'the HR Assistant is told the review was decided (once)');

-- the telecaller performance reviewer
select test.check(private.tc_hr_reviewer() = coalesce((select p.id from telecaller_review_policy pol join profiles p on p.id = pol.hr_reviewer_id and p.status = 'ACTIVE' where pol.id),
                                                      (select v from hrw where k = 'asst')),
  'the telecaller performance review goes to the HR Assistant (a reviewer set in the policy still wins)');

-- the open reviews left without an HR reviewer are filled in when the migration runs
update hr_probation_cycles set hr_reviewer_id = null, status = 'PENDING', review_started_at = coalesce(review_started_at, now())
 where id = (select v from hrw where k = 'cycle');
\i supabase/migrations/20270427000300_hr_reviewer_without_head.sql
select test.check((select hr_reviewer_id = (select v from hrw where k = 'asst') from hr_probation_cycles where id = (select v from hrw where k = 'cycle')),
  'an open review that started without an HR reviewer gets one when the migration runs');

\echo '   never a Recruiter'
update profiles set status = 'SUSPENDED' where department_id = (select id from departments where slug = 'hr') and role in ('TEAM_HEAD', 'TEAM_MEMBER')
   and coalesce(hr_sub_role, '') <> 'HR_RECRUITER';
select test.check(private.hr_default_reviewer() is null
                  and exists (select 1 from profiles where status = 'ACTIVE' and hr_sub_role = 'HR_RECRUITER'),
  'with only HR Recruiters left, nobody is picked (a Recruiter never reviews)');
rollback;

reset role;
\echo '   ok: HR reviewer without an HR Head'
