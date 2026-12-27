-- =============================================================================
-- Amuwa Meeting Assistant 1.2.0 (docs/MEETING_SPEECH.md): how a meeting was transcribed, in more detail. Run it after 20270625000100.
--
-- What: meet_session_engine also keeps which language packs were used, how many sentences the engine was not sure of, and what went wrong at what time (microphone unavailable, processing delayed, ...).
--       Never a word of what was said, never sound.
-- Who: as in 20270624000100, a Business Associate and their own meetings only.
-- Safe to run twice. Deletes nothing and changes no existing record. Before it is run everything works as before; these details are then not kept.
-- Way back: run meet_engine_row and meet_ext_engine of 20270625000100 again. The columns may stay.
-- =============================================================================

alter table public.meet_session_engine add column if not exists packs text[] not null default '{}';
alter table public.meet_session_engine add column if not exists unsure integer not null default 0;
alter table public.meet_session_engine add column if not exists diagnostics jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'meet_session_engine_diagnostics_check' and conrelid = 'public.meet_session_engine'::regclass) then
    alter table public.meet_session_engine add constraint meet_session_engine_diagnostics_check check (jsonb_typeof(diagnostics) = 'array' and length(diagnostics::text) <= 20000 and cardinality(packs) <= 10);
  end if;
end $$;

create or replace function private.meet_engine_row(p_session uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('method', e.method, 'model', e.model, 'state', e.state, 'mic', e.mic, 'tab', e.tab, 'micSpeechMs', e.mic_speech_ms, 'tabSpeechMs', e.tab_speech_ms, 'audioMs', e.audio_ms, 'processedMs', e.processed_ms,
    'unclear', e.unclear, 'echoes', e.echoes, 'gaps', e.gaps, 'packs', to_jsonb(e.packs), 'unsure', e.unsure, 'diagnostics', e.diagnostics) from public.meet_session_engine e where e.session_id = p_session
$$;
revoke all on function private.meet_engine_row(uuid) from public, anon, authenticated;

create or replace function public.meet_ext_engine(p_key_hash text, p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_packs text[] := array(select x from jsonb_array_elements_text(case when jsonb_typeof(p -> 'packs') = 'array' then p -> 'packs' else '[]'::jsonb end) with ordinality as t (x, n) order by n limit 10);
begin
  perform private.meet_act_as(p_key_hash);
  perform private.meet_session_own(p_session);
  insert into public.meet_session_engine as e (session_id, method, model, state, mic, tab, mic_speech_ms, tab_speech_ms, audio_ms, processed_ms, unclear, echoes, gaps, packs, unsure, diagnostics)
  values (p_session, p ->> 'method', p ->> 'model', p ->> 'state', p ->> 'mic', p ->> 'tab', (p ->> 'micSpeechMs')::bigint, (p ->> 'tabSpeechMs')::bigint, (p ->> 'audioMs')::bigint, (p ->> 'processedMs')::bigint, (p ->> 'unclear')::integer,
    (p ->> 'echoes')::integer, coalesce(p -> 'gaps', '[]'::jsonb), v_packs, coalesce((p ->> 'unsure')::integer, 0), coalesce(p -> 'diagnostics', '[]'::jsonb))
  on conflict (session_id) do update set method = excluded.method, model = excluded.model, state = excluded.state, mic = excluded.mic, tab = excluded.tab, mic_speech_ms = excluded.mic_speech_ms, tab_speech_ms = excluded.tab_speech_ms,
    audio_ms = excluded.audio_ms, processed_ms = excluded.processed_ms, unclear = excluded.unclear, echoes = excluded.echoes, gaps = excluded.gaps, packs = excluded.packs, unsure = excluded.unsure, diagnostics = excluded.diagnostics, updated_at = now();
  return private.meet_engine_row(p_session);
end $$;
revoke all on function public.meet_ext_engine(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meet_ext_engine(text, uuid, jsonb) to service_role;
