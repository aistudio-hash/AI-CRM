-- Read-only diagnosis: why no CEO (Operations Head) appears in the Crocodial mapping list.
-- Paste into the Supabase SQL editor and run. It only SELECTs; it changes nothing.
-- One row per CEO and per Crocodial link that exists on their HOME department (or one row with no link).
select p.full_name                                   as ceo,
       hd.name                                       as home_department,
       hd.facet_of is not null                       as home_is_facet,
       p.head_division                               as ceo_side,
       (select string_agg(d.name || coalesce(' (' || o.division || ')', ''), ', ')
          from public.operations_head_departments o join public.departments d on d.id = o.department_id
         where o.profile_id = p.id)                  as assigned_departments,
       (select string_agg(d.name || ' / ' || coalesce(s.division, 'both'), ', ')
          from private.scopes_of(p.id) s join public.departments d on d.id = s.department_id) as scope_rows,
       c.name                                        as connection,
       l.division                                    as link_side,
       private.croc_profile_check(p.id, l.department_id, l.division) ->> 'inFunction' as in_function,
       private.croc_profile_check(p.id, l.department_id, l.division) ->> 'eligible'   as eligible,
       (select string_agg(distinct d.name || ' / ' || l2.division, ', ')
          from public.crocodial_department_links l2 join public.departments d on d.id = l2.department_id) as all_linked_departments
  from public.profiles p
  left join public.departments hd on hd.id = p.department_id
  left join public.crocodial_department_links l on l.department_id = p.department_id
  left join public.crocodial_connections c on c.id = l.connection_id
 where p.role = 'DEPARTMENT_HEAD' and p.is_operations_head and p.status = 'ACTIVE'
 order by p.full_name, c.name, l.division;
