-- =============================================================================
-- Crocodial "Scheduled" statuses: a change that cannot be booked yet still reaches the Business Associate (December 2026).
--
-- Why: a Crocodial status in the account's Scheduled list is booked automatically when Crocodial has the date, the time and the product
-- (20270423000200). When a detail is missing (PENDING_DETAILS) or the time is not free (SLOT_UNAVAILABLE) the request waited on the
-- Telecaller's Appointo page only: the lead was never handed to a Business Associate, so the BA dashboard showed nothing. A status such as
-- "demo ready" put in the Scheduled list therefore looked like it did nothing on the Business Associate's side.
--
-- What: when such a change is first marked PENDING_DETAILS or SLOT_UNAVAILABLE (mode On, not a preview), the lead is handed over exactly as a
-- Demo Ready change is (private.ba_sync_lead with Demo required: same department, same Business Associate rules, the lead id kept, one
-- BA client per lead, the BA notified once). Nothing is booked and the lead is not marked Demo Scheduled: the booking still waits for the
-- details or a free time (the Telecaller completes it in Appointo, or the next sync books it).
-- A failure here never fails the sync step (it is logged as a warning).
--
-- Safe to run twice. No new table; deletes nothing. Before it is run nothing changes.
-- =============================================================================

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crocodial_status_transitions' and column_name = 'kind') then
    raise exception 'This migration (20270426000200) needs 20270423000200_appointo_crocodial_scheduled.sql to be run first.';
  end if;
end $$;

create or replace function private.tg_croc_scheduled_pending_handover()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
begin
  if new.customer_id is null or new.mode <> 'ON' then return null; end if;
  if exists (select 1 from public.crocodial_demo_ready_settings s where s.connection_id = new.connection_id and s.mode <> 'ON') then return null; end if;
  select * into l from public.customers where id = new.customer_id;
  if l.id is null or l.lifecycle_stage <> 'LEAD' then return null; end if;
  begin
    perform private.ba_sync_lead(l.id, l.lead_temperature, true);
  exception when others then
    raise warning 'Crocodial Scheduled hand-over of lead % failed: %', l.id, sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.tg_croc_scheduled_pending_handover() from public, anon, authenticated;

drop trigger if exists tg_croc_scheduled_pending_handover on public.crocodial_status_transitions;
create trigger tg_croc_scheduled_pending_handover
  after update of outcome on public.crocodial_status_transitions
  for each row when (new.kind = 'SCHEDULED' and new.outcome in ('PENDING_DETAILS', 'SLOT_UNAVAILABLE')
                     and old.outcome not in ('PENDING_DETAILS', 'SLOT_UNAVAILABLE'))
  execute function private.tg_croc_scheduled_pending_handover();
