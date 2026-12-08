-- =============================================================================
-- Field Visit location timeline: how often the phone sends a position.
-- Until now the phone sent a position every time the employee moved about 25 m or once a minute. The location timeline of a visit is drawn
-- from fewer points (default: one every 10 minutes), so the interval becomes a setting that the phone reads from the server.
--   * field_visit_tracking_settings.ping_interval_seconds: 60 to 1800, default 600 (10 minutes).
--     To change it (SQL editor): update public.field_visit_tracking_settings set ping_interval_seconds = 900;   -- 15 minutes
--   * every tracking answer (start, points, board, trail) now carries "pingIntervalSeconds", so the phone sends that often and the Live / Stale /
--     Offline label allows for it.
-- Additive and safe to run twice. Nothing is deleted. A database without this migration keeps the old behaviour (the phone falls back to it).
-- =============================================================================
alter table public.field_visit_tracking_settings add column if not exists ping_interval_seconds integer not null default 600;
alter table public.field_visit_tracking_settings drop constraint if exists field_visit_tracking_settings_ping_interval_check;
alter table public.field_visit_tracking_settings add constraint field_visit_tracking_settings_ping_interval_check check (ping_interval_seconds between 60 and 1800);

create or replace function private.lead_visit_tracking_json(v public.lead_visits)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'visitId', v.id, 'visitStatus', v.status, 'trackingStatus', v.tracking_status, 'trackingStartedAt', v.tracking_started_at,
    'trackingStoppedAt', v.tracking_stopped_at, 'stopReason', v.tracking_stop_reason, 'issue', v.tracking_issue, 'issueAt', v.tracking_issue_at,
    'lastLocation', (select jsonb_build_object('latitude', l.latitude, 'longitude', l.longitude, 'accuracyMeters', l.accuracy_m, 'recordedAt', l.recorded_at)
                       from public.lead_visit_locations l where l.visit_id = v.id order by l.recorded_at desc, l.id desc limit 1),
    'points', (select count(*) from public.lead_visit_locations l where l.visit_id = v.id),
    'pingIntervalSeconds', coalesce((select s.ping_interval_seconds from public.field_visit_tracking_settings s where s.id), 600))
$$;
revoke all on function private.lead_visit_tracking_json(public.lead_visits) from public, anon, authenticated;
