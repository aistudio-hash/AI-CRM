-- =============================================================================
-- META-002: a customer the Meta Verifier sent back returns to the verification queue once the client has fixed everything.
--
-- WHAT WAS WRONG: "Send back" (return_onboarding_to_sales) takes the customer out of the verifier's queue (forwarded_to_support_at = null,
-- returned_at = now()). The client then corrects the documents / details in the client portal, which flips the items back to SAVED, but nothing
-- put the customer back in the queue: only Sales' own "Send again" did. Until then private.can_review_onboarding() is false for the verifier,
-- so every approve / reject / complete call answered "Customer not found" and the corrected application could not be approved.
--
-- WHAT THIS DOES: when the client saves the last item that was sent back (and every required item is filled), the SAME onboarding row goes back to the
-- Meta Verifier (no new application, no new customer): returned_at is cleared, forwarded_to_support_at is set, the verifiers and the owner are told,
-- and the history keeps who sent it back, why, and that the client fixed it (activity log, audit log, verification note, the review notes of the items).
--   * only the Meta route; the Technical Consultant route keeps Sales' own "Send again";
--   * only after Accounts confirmed the amount (same rule as Sales' re-send), and only while the customer is still returned;
--   * if no active Meta Verifier covers the department, nothing moves and Sales' "Send again" stays the way (the client's save never fails);
--   * a second call changes nothing (the customer is no longer returned), so a double click or a retry cannot create a duplicate.
-- Additive and safe to run twice.
-- =============================================================================

create or replace function private.resubmit_after_client_fix(p_customer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.customer_onboarding;
  c public.customers;
  v_note text;
  v_recipient uuid;
begin
  select * into o from public.customer_onboarding where customer_id = p_customer for update;
  if o.customer_id is null or o.returned_at is null or o.forwarded_to_support_at is not null or o.accounts_confirmed_at is null then
    return;
  end if;
  select * into c from public.customers where id = p_customer;
  if c.id is null or c.lifecycle_stage <> 'ONBOARDING' or private.onboarding_route(p_customer) <> 'META' then
    return;
  end if;
  -- anything still sent back, or still empty, keeps waiting for the client (or Sales)
  if exists (select 1 from public.customer_onboarding_entries e where e.customer_id = p_customer and e.status = 'REJECTED') then
    return;
  end if;
  if exists (select 1 from private.customer_items(p_customer) i
              where not exists (select 1 from public.customer_onboarding_entries e
                                 where e.customer_id = p_customer and e.item_code = i.code and e.status in ('SAVED', 'VERIFIED'))) then
    return;
  end if;
  if not exists (select 1 from public.profiles p
                  where p.status = 'ACTIVE' and p.is_meta_verifier and private.verifier_covers(p.id, c.department_id)) then
    return;
  end if;

  v_note := o.return_note;
  update public.customer_onboarding
     set stage = 'SETUP', forwarded_to_support_at = now(), forwarded_by = null,
         returned_at = null, returned_by = null, return_note = null
   where customer_id = p_customer;

  insert into public.verification_notes (customer_id, author_id, outcome, body)
  values (p_customer, null, 'PENDING',
          left('The client corrected the items that were sent back and resubmitted the application for verification.'
               || coalesce(' Reason it was sent back: ' || v_note, ''), 2000));
  perform private.log_customer_activity(p_customer, 'FORWARDED_TO_SUPPORT', 'Corrected by the client and sent again to the Meta Verifier');
  perform private.write_audit('ONBOARDING_FORWARDED', 'customer', p_customer, c.department_id, c.team_id,
    jsonb_build_object('resubmitted', true, 'by', 'CLIENT', 'route', 'META', 'previous_return_note', v_note));

  for v_recipient in
    select p.id from public.profiles p join public.teams t on t.id = p.team_id
     where p.status = 'ACTIVE' and t.division = 'SUPPORT' and p.department_id = c.department_id and p.role = 'TEAM_HEAD'
    union
    select p.id from public.profiles p
     where p.status = 'ACTIVE' and p.is_meta_verifier and private.verifier_covers(p.id, c.department_id)
  loop
    perform private.notify(v_recipient, 'ONBOARDING_FORWARDED', format('Re-verify: %s', coalesce(c.company, c.name)),
      'The client corrected the items you sent back. The application is ready to verify again.', 'customer', p_customer);
  end loop;
  perform private.notify(c.owner_id, 'ONBOARDING_FORWARDED', format('Corrected by the client: %s', coalesce(c.company, c.name)),
    'The client fixed the items the Meta Verifier sent back, and the application is with the Meta Verifier again.', 'customer', p_customer);
end $$;
revoke all on function private.resubmit_after_client_fix(uuid) from public, anon, authenticated;

-- Every client save (a document, a detail) writes the entry as SAVED with saved_by_client = true; that is the moment to look.
create or replace function private.tg_entries_client_resubmit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.resubmit_after_client_fix(new.customer_id);
  return null;
end $$;
revoke all on function private.tg_entries_client_resubmit() from public, anon, authenticated;
drop trigger if exists customer_onboarding_entries_client_resubmit on public.customer_onboarding_entries;
create trigger customer_onboarding_entries_client_resubmit after insert or update of status, saved_by_client on public.customer_onboarding_entries
  for each row when (new.saved_by_client and new.status = 'SAVED')
  execute function private.tg_entries_client_resubmit();

-- META-001: who sent it back. Sales cannot read the verifier's profile (and should not), so the name is written next to returned_by
-- at the moment of the send-back and shown with the customer.
alter table public.customer_onboarding add column if not exists returned_by_name text;
create or replace function private.tg_onboarding_returned_by_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.returned_by_name := case when new.returned_by is null then null
                               else (select p.full_name from public.profiles p where p.id = new.returned_by) end;
  return new;
end $$;
revoke all on function private.tg_onboarding_returned_by_name() from public, anon, authenticated;
drop trigger if exists customer_onboarding_returned_by_name on public.customer_onboarding;
create trigger customer_onboarding_returned_by_name before insert or update of returned_by on public.customer_onboarding
  for each row execute function private.tg_onboarding_returned_by_name();
update public.customer_onboarding o set returned_by_name = p.full_name
  from public.profiles p where p.id = o.returned_by and o.returned_by_name is distinct from p.full_name;

notify pgrst, 'reload schema';
