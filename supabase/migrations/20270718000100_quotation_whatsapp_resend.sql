-- Quotation WhatsApp: "Send via WhatsApp" is the only trigger, and a sent message can be sent again on purpose (31 December 2026).
-- 1. proposal_whatsapp_request: p_resend now also queues a message that was already sent. A message still being sent is never queued twice, and one
--    accepted less than a minute ago is returned as it is (a repeated click).
-- 2. Proposal links that have waited for more than an hour are closed: they waited for a sender that was not connected, and must not go to the
--    client by themselves when one is. The Business Associate sends them with the button.
-- Run it BEFORE the code of the same pull request is deployed. Safe to run again.

create or replace function public.proposal_whatsapp_request(p_id uuid, p_resend boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  v_num text := private.proposal_number(p);
  w public.proposal_whatsapp_dispatches;
  v_key text;
begin
  if p.version = 0 then raise exception 'VALIDATION_ERROR: Publish the proposal first.' using errcode = 'P0001'; end if;
  if p.expires_at < now() then raise exception 'VALIDATION_ERROR: This proposal has expired. Revise and publish it again.' using errcode = 'P0001'; end if;
  if v_num is null then raise exception 'VALIDATION_ERROR: The client has no valid WhatsApp or mobile number on the CRM record.' using errcode = 'P0001'; end if;
  v_key := 'PROPWA|' || p.id || '|' || p.version || '|' || v_num;
  insert into public.proposal_whatsapp_dispatches (proposal_id, version, dedupe_key, recipient_masked, requested_by)
  values (p.id, p.version, v_key, left(v_num, 2) || 'XXXXXX' || right(v_num, 2), private.my_id())
  on conflict (dedupe_key) do nothing returning * into w;
  if w.id is null then
    select * into w from public.proposal_whatsapp_dispatches where dedupe_key = v_key for update;
    if coalesce(p_resend, false) and (w.status in ('FAILED', 'SKIPPED', 'DRY_RUN')
         or (w.status in ('ACCEPTED', 'DELIVERED', 'READ') and coalesce(w.accepted_at, w.updated_at) < now() - interval '1 minute')) then
      -- created_at moves too: the screens show the newest message of the proposal (what was sent before stays in the audit log)
      update public.proposal_whatsapp_dispatches set status = 'PENDING', attempts = 0, next_attempt_at = now(), detail = null, failed_at = null,
             accepted_at = null, delivered_at = null, provider_ref = null, response_code = null, requested_by = private.my_id(), created_at = now(), updated_at = now()
       where id = w.id returning * into w;
    end if;
  end if;
  return jsonb_build_object('id', w.id, 'status', w.status, 'detail', w.detail, 'recipient', w.recipient_masked, 'version', w.version, 'attempts', w.attempts);
end $$;
revoke all on function public.proposal_whatsapp_request(uuid, boolean) from public, anon;
grant execute on function public.proposal_whatsapp_request(uuid, boolean) to authenticated;

update public.proposal_whatsapp_dispatches
   set status = 'SKIPPED', detail = 'It waited too long and was not sent. Use Send via WhatsApp to send it now.', locked_until = null, updated_at = now()
 where status in ('PENDING', 'RETRY') and event is null and created_at < now() - interval '1 hour';
