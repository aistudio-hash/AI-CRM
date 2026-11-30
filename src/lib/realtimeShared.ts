import { getSupabase } from '../services/supabaseClient';

/**
 * One Realtime channel per browser tab and per set of tables, shared by every component that listens to the same tables.
 *
 * Supabase checks Row Level Security once per subscription for every changed row, so ten components listening to the same table in
 * one tab used to cost ten checks per change. Each listener is still called on every change (and keeps its own delay); the channel
 * opens with the first listener and closes when the last one leaves. Without a configured Supabase client nothing happens, as before.
 *
 * Paced, so live updates never pile onto a struggling database: a burst of changes (e.g. the backlog delivered after a stall) makes one
 * reload per channel after a short random delay (0.4-2 s, so the tabs of the whole office do not reload at the same instant), and a
 * hidden tab does not reload at all until it is shown again.
 *
 * Kept for a short while: when the last listener leaves (the user moves to another screen) the channel stays open for 30 seconds, and the next
 * screen that listens to the same tables takes it over. Closing and reopening it on every move cost the database a new subscription each time
 * (Realtime looks up the published tables and sets up the change feed again), which was the main source of the subscription set-ups seen in
 * Query Performance.
 */
type Pacing = {
  delay: () => number;
  setTimer: (fn: () => void, ms: number) => void;
  isHidden: () => boolean;
  /** Call fn whenever the tab is shown again; returns how to stop. */
  onVisible: (fn: () => void) => () => void;
  /** Run fn once after ms; returns how to cancel it. (Tests only: the app uses setTimeout.) */
  later?: (fn: () => void, ms: number) => () => void;
};
/** How long a channel stays open after its last listener left. */
export const REALTIME_KEEP_ALIVE_MS = 30_000;
const defaultLater = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };
const visibleWaiters = new Set<() => void>();
let visibilityHooked = false;
let pacing: Pacing = {
  delay: () => 400 + Math.floor(Math.random() * 1600),
  setTimer: (fn, ms) => { setTimeout(fn, ms); },
  isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onVisible: fn => {
    visibleWaiters.add(fn);
    const stop = () => { visibleWaiters.delete(fn); };
    if (visibilityHooked || typeof document === 'undefined') return stop;
    visibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      for (const w of [...visibleWaiters]) w();
    });
    return stop;
  }
};
/** Tests only: controllable timers and visibility. */
export function setRealtimePacingForTests(p: Pacing) { pacing = p; }

type Supabase = NonNullable<ReturnType<typeof getSupabase>>;
type Shared = { sb: Supabase; channel: ReturnType<Supabase['channel']>; listeners: Set<() => void>; stopVisible: () => void; cancelClose?: () => void };
const shared = new Map<string, Shared>();

/** `client` is for tests only; the app always uses the browser's Supabase client. */
export function listenToTables(tables: readonly string[], listener: () => void, client: Supabase | null = getSupabase()): () => void {
  const key = [...tables].sort().join(',');
  let entry = shared.get(key);
  if (!entry) {
    const sb = client;
    if (!sb) return () => undefined;
    const listeners = new Set<() => void>();
    let pending = false;
    let missed = false;
    const deliver = () => { pending = false; listeners.forEach(l => l()); };
    const schedule = () => {
      if (pending) return;
      pending = true;
      pacing.setTimer(deliver, pacing.delay());
    };
    const notify = () => {
      if (pacing.isHidden()) { missed = true; return; }
      schedule();
    };
    const stopVisible = pacing.onVisible(() => {
      if (!missed || !listeners.size) return;
      missed = false;
      schedule();
    });
    let channel = sb.channel(`shared-${key.replace(/[^a-z0-9_,]/gi, '')}-${Math.random().toString(36).slice(2, 8)}`);
    for (const table of tables) channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, notify);
    channel.subscribe();
    entry = { sb, channel, listeners, stopVisible };
    shared.set(key, entry);
  }
  // someone is listening again before the keep-alive ran out: the open channel is reused
  entry.cancelClose?.();
  entry.cancelClose = undefined;
  entry.listeners.add(listener);
  const mine = entry;
  const close = () => {
    mine.cancelClose = undefined;
    if (mine.listeners.size || shared.get(key) !== mine) return;
    shared.delete(key);
    mine.stopVisible();
    void mine.sb.removeChannel(mine.channel);
  };
  return () => {
    if (!mine.listeners.delete(listener)) return;   // stopping twice does nothing
    if (!mine.listeners.size && shared.get(key) === mine && !mine.cancelClose) {
      mine.cancelClose = (pacing.later ?? defaultLater)(close, REALTIME_KEEP_ALIVE_MS);
    }
  };
}
