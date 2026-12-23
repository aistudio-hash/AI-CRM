-- 20270609000100 (teams in the employee list) and 20270609000200 (no automatic offer on links shared before it). Leaves nothing behind.
begin;
do $$
declare
  p public.quotation_proposals;
  v jsonb;
  hr uuid;
begin
  select * into p from public.quotation_proposals where version > 0 and (expires_at is null or expires_at > now()) limit 1;
  if p.id is null then raise exception 'TEST FAILED: no published proposal to test with'; end if;
  -- triggers off: only the offer's own columns matter here
  set local session_replication_role = replica;
  update public.quotation_proposals set offer_pct = null, offer_until = null, offer_decided = false, first_published_at = timestamptz '2026-12-20 12:00:00+05:30' where id = p.id;
  update public.quotation_proposals set offer_decided = true
   where not offer_decided and offer_pct is null and version > 0 and first_published_at < timestamptz '2026-12-27 00:00:00+05:30';
  v := public.proposal_public_view(p.token, true);
  if v -> 'offer' <> 'null'::jsonb then raise exception 'TEST FAILED: a link shared before the feature got an offer: %', v -> 'offer'; end if;
  raise notice 'ok - a link shared before the automatic offer keeps its price';
  update public.quotation_proposals set offer_decided = false, first_published_at = now() + interval '1 year' where id = p.id;
  perform public.proposal_public_view(p.token, true);
  if (select offer_pct from public.quotation_proposals where id = p.id) not between 5 and 10 then raise exception 'TEST FAILED: a new link has no automatic offer'; end if;
  raise notice 'ok - a newly shared link still gets its automatic offer';

  select id into hr from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' limit 1;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', hr, 'role', 'authenticated')::text, true);
  v := public.perf_options_all();
  if exists (select 1 from jsonb_array_elements(v -> 'employees') e where not (e ? 'teamId' and e ? 'teamName' and e ? 'designation' and e ? 'departmentName'))
     or not exists (select 1 from jsonb_array_elements(v -> 'employees') e where e ->> 'teamId' is not null) then raise exception 'TEST FAILED: the employee list has no teams'; end if;
  raise notice 'ok - every employee in the list has the team keys';
  perform set_config('request.jwt.claims', '{}', true);
  begin
    perform public.perf_options_all();
    raise exception 'TEST FAILED: signed out reads the employee list';
  exception when insufficient_privilege then raise notice 'ok - signed out is refused'; end;
end $$;
rollback;
