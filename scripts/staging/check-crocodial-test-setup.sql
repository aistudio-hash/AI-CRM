-- =============================================================================
-- READ-ONLY check of the testing database before testing the Crocodial mapping. It changes nothing and returns no e-mail address, token or password.
-- Run PART 1 and PART 2 one after the other in the Supabase SQL editor (the editor shows only the last result), and send me the two results.
-- PART 3 needs the Crocodial migrations; if it says a relation does not exist, run the missing migrations first (docs/CROCODIAL_INTEGRATION.md).
-- =============================================================================

-- PART 1: which Crocodial migrations this database has, and what it holds
select 'migration' as section, m.item, m.present::text as detail
  from (values
    ('20270115 crocodial tables', to_regclass('public.crocodial_connections') is not null),
    ('20270321 branches', to_regprocedure('public.croc_department_link_branch_set(uuid,bigint)') is not null),
    ('20270328 admin accounts', to_regprocedure('public.croc_account_overview(uuid)') is not null),
    ('20270330 sales/support division', to_regprocedure('public.croc_mapping_candidates(uuid,uuid,text)') is not null),
    ('20270331 overlap guard', to_regprocedure('private.croc_user_mapped_elsewhere(uuid,bigint)') is not null),
    ('20270401 unified departments', coalesce((select p.prosrc like '%unified_sales_support%' from pg_proc p where p.oid = to_regprocedure('private.croc_profile_check(uuid,uuid,text)')), false))
  ) m(item, present)
union all
select 'totals', 'departments / teams / profiles / active profiles',
       (select count(*) from public.departments) || ' / ' || (select count(*) from public.teams) || ' / ' || (select count(*) from public.profiles)
       || ' / ' || (select count(*) from public.profiles where status = 'ACTIVE')
union all
select 'totals', 'made-up staff (qa.crm.*@example.com): total / active',
       (select count(*) from auth.users where email like 'qa.crm.%@example.com') || ' / '
       || (select count(*) from public.profiles p join auth.users u on u.id = p.id where u.email like 'qa.crm.%@example.com' and p.status = 'ACTIVE');

-- PART 2: staff per department and team division (who can be offered for Sales or Support). "unified" departments (International, Reseller) have only a General team.
select d.name as department, d.unified_sales_support as unified, t.division as team_division, count(*) filter (where p.status = 'ACTIVE') as active_staff,
       count(*) filter (where p.status <> 'ACTIVE') as not_active, count(*) filter (where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER') as active_team_members,
       count(*) filter (where p.status = 'ACTIVE' and u.email like 'qa.crm.%@example.com') as of_which_made_up
  from public.departments d
  left join public.teams t on t.department_id = d.id
  left join public.profiles p on p.team_id = t.id and p.role <> 'SUPER_ADMIN'
  left join auth.users u on u.id = p.id
 where d.facet_of is null
 group by d.name, d.unified_sales_support, t.division
 order by d.name, t.division;

-- PART 3: the Crocodial set-up that exists (names and states only; never a token)
select 'connection' as section, c.name as item, coalesce(c.credential_ref, '-') || ' | enabled=' || c.enabled || ' | health=' || c.health as detail from public.crocodial_connections c
union all
select 'rollout', d.name || ' ' || r.division, 'allowed=' || r.allowed from public.crocodial_rollout r join public.departments d on d.id = r.department_id
union all
select 'link', c.name || ' > ' || d.name || ' ' || l.division, 'branch=' || coalesce(l.branch_external_id::text, 'none') || ' | on=' || l.enabled || ' | lead_import=' || l.lead_import
  from public.crocodial_department_links l join public.crocodial_connections c on c.id = l.connection_id join public.departments d on d.id = l.department_id
union all
select 'mappings', c.name, count(*) || ' (' || string_agg(distinct m.status, ',') || ')' from public.crocodial_employee_mappings m join public.crocodial_connections c on c.id = m.connection_id group by c.name
order by 1, 2;

-- PART 4: the branches each connection reads (from its last Test connection) and how many Crocodial users each holds
select c.name as connection, b.external_id as branch_id, b.name as branch, b.status, b.missing_since is not null as missing,
       (select count(*) from public.crocodial_ext_employees e where e.connection_id = c.id and e.missing_since is null and b.external_id = any (e.branch_ids)) as users
  from public.crocodial_ext_branches b join public.crocodial_connections c on c.id = b.connection_id
 order by c.name, b.name;
