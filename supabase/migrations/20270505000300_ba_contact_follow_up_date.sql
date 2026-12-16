-- =============================================================================
-- My clients: a client's follow-up date is the contact's, else the lead's own (set by the Telecaller), the same date the follow-up count
-- uses (private.ba_follow_up_due, 20270505000200). Before, a client counted as due showed "-" in the Follow-up column.
-- Only 'nextFollowUp' changes; the rest of private.ba_contact_json (20270502000200) is copied as is.
-- Safe to run twice; pasteable as one script. Rollback: re-run private.ba_contact_json from 20270502000200.
-- =============================================================================

create or replace function private.ba_contact_json(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', c.lead_id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'email', l.email, 'leadSource', l.lead_source,
    'telecaller', (select p.full_name from public.profiles p where p.id = c.telecaller_id), 'telecallerId', c.telecaller_id,
    'assignedAt', c.assigned_at, 'businessAssociate', (select p.full_name from public.profiles p where p.id = c.assigned_to), 'assignedTo', c.assigned_to,
    'stage', c.stage, 'stageChangedAt', c.stage_changed_at, 'nextFollowUp', coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date),
    'leadTemperature', l.lead_temperature,
    'category', coalesce(nullif(btrim(c.profile ->> 'industry'), ''), nullif(btrim(l.business_category), '')),
    'location', coalesce(nullif(btrim(c.profile ->> 'location'), ''), l.address, nullif(btrim(l.city), '')),
    'city', nullif(btrim(l.city), ''), 'businessCategory', nullif(btrim(l.business_category), ''), 'instagram', private.profile_instagram(c.profile),
    'lastContactedAt', c.last_contacted_at,
    'researchedAt', private.ba_researched_at(c.id),
    'converted', l.lifecycle_stage is distinct from 'LEAD',
    'quotation', (select jsonb_build_object('id', q.id, 'number', q.quotation_no, 'revision', q.revision, 'status', q.status, 'total', q.total)
                    from public.ba_quotations q where q.contact_id = c.id order by q.created_at desc, q.id limit 1),
    'nextDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now() order by d.starts_at limit 1),
    'lastDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id order by d.starts_at desc limit 1),
    'scope', (select jsonb_build_object('id', s.id, 'version', s.version, 'status', s.status)
                from public.ba_scope_docs s where s.contact_id = c.id order by s.version desc limit 1))
    from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_contact_json(public.ba_contacts) from public, anon, authenticated;
