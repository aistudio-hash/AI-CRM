-- =============================================================================
-- Today's demos: the demo's mode and the state of its Google Meet link (December 2026; docs/DEMO_WHATSAPP.md "Today's demos").
--
-- Why: the Business Associate's "Today's demos" card must say what is going on with the Meet link: available, being made, refused by Google,
-- or "connect your Google Calendar". It could not: the day's rows carried the link but neither the demo's mode (an in-person demo looked like
-- "link pending") nor the state of the sync that makes the link (a Google refusal looked like "pending" for ever).
--
-- What: private.demo_day_row (the latest body is 20270317000100) gets two more keys and nothing else changes:
--   mode      ba_demos.mode: ONLINE or IN_PERSON
--   meetSync  meetings.google_sync_status of the demo's meeting: PENDING / SYNCED / FAILED / NOT_CONNECTED / SKIPPED (null before the meeting
--             exists). Only the state: Google's own error text stays in the database.
--
-- Safe to run twice; adds no table or column and deletes nothing. The screen works before it is run (it then treats the demo as online with
-- an unknown link state, as before).
-- =============================================================================

create or replace function private.demo_day_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_row(d) || jsonb_build_object(
    'running', d.started_at is not null and d.ended_at is null,
    'authorisedPersonAttended', d.authorised_person_attended,
    'overrunPrompted', d.overrun_prompted_at is not null and d.ended_at is null, 'overrunAnswer', d.overrun_answer,
    'handedBackFrom', (select p.full_name from public.profiles p where p.id = d.handed_back_from),
    'next', (select jsonb_build_object('id', n.id, 'title', n.title, 'startsAt', n.starts_at) from private.demo_next_of(d) n where n.id is not null),
    'canStart', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and now() >= d.starts_at - interval '15 minutes',
    'canHandBack', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and d.starts_at > now(),
    'mode', d.mode,
    'meetSync', (select m.google_sync_status from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1))
$$;
revoke all on function private.demo_day_row(public.ba_demos) from public, anon, authenticated;

notify pgrst, 'reload schema';
