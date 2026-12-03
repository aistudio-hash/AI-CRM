/**
 * The scheduled runs on the Contabo server. On Cloudflare the three crons in wrangler.jsonc started them; here the same three schedules are
 * checked by the server itself, so nothing else (no system cron, no second container) has to be kept in step with the code:
 *
 *   30 3 * * *   and   0 5 * * *   (UTC)  -> the automations dispatch   (worker/index.ts runScheduledDispatch)
 *   every 5 minutes                        -> the attendance reminders  (worker/index.ts runScheduledReminders, which also runs the Crocodial sync when due)
 *
 * Run ONE copy of the server: two copies would each fire every schedule and send a reminder twice.
 */
export type ScheduledJob = 'dispatch' | 'reminders';

/** Which jobs belong to this UTC minute. Seconds are ignored, so a tick that arrives a few seconds late is still the same minute. */
export function jobsDueAt(at: Date): ScheduledJob[] {
  const hour = at.getUTCHours();
  const minute = at.getUTCMinutes();
  const jobs: ScheduledJob[] = [];
  if ((hour === 3 && minute === 30) || (hour === 5 && minute === 0)) jobs.push('dispatch');
  if (minute % 5 === 0) jobs.push('reminders');
  return jobs;
}

/** One key per UTC minute: the timer ticks more than once a minute, a minute must still run only once. */
export const minuteKey = (at: Date): string => at.toISOString().slice(0, 16);

export interface SchedulerHandle {
  stop(): void;
}

/**
 * Checks the clock every `tickMs` and runs each job due in a new minute once. A failing job is logged and never stops the others or the next
 * tick. `now` and `setTimer` are parameters only so the unit test can drive the clock.
 */
export function startScheduler(
  run: (job: ScheduledJob, scheduledAt: Date) => Promise<void>,
  options: { tickMs?: number; now?: () => Date; log?: (line: string) => void } = {}
): SchedulerHandle {
  const tickMs = options.tickMs ?? 15_000;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.log(line));
  let lastMinute = '';
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    const at = now();
    const key = minuteKey(at);
    if (key === lastMinute) return;
    lastMinute = key;
    for (const job of jobsDueAt(at)) {
      run(job, at).catch(err => log(`[cron] ${job} failed: ${err instanceof Error ? err.message : 'error'}`));
    }
  };

  const timer = setInterval(tick, tickMs);
  timer.unref?.();
  tick();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    }
  };
}
