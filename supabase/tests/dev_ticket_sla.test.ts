// Developer tickets, Phase 3c, without a database: the words for the reply clock, the settings schema (the database checks the same rules
// again, supabase/tests/dev_ticket_sla_test.sql) and the 5-minute run asking the database to escalate late tickets.
import { bugSlaSettingsSchema } from '../../shared/validation.js';
import { slaDayMinutes, slaMinutes, slaReplyBadge } from '../../src/components/bugs/ticketSlaText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

// ---- the words
check(slaMinutes(45) === '45 min' && slaMinutes(60) === '1 h' && slaMinutes(90) === '1 h 30 min' && slaMinutes(540) === '9 h', 'working time in minutes and hours');
check(slaMinutes(null) === '–' && slaMinutes(-5) === '0 min', 'nothing measured, and never a negative time');
check(slaDayMinutes('10:00', '19:00') === 540 && slaDayMinutes('09:30', '18:00') === 510, 'a working day in minutes');
const brief = (responseMinutes: number, responseState: string) => ({ targetKey: 'HIGH' as const, responseTargetMinutes: 60, responseMinutes, responseState: responseState as never });
check(slaReplyBadge(brief(20, 'DUE'))?.text === 'Reply due in 40 min' && slaReplyBadge(brief(20, 'DUE'))?.tone === 'ok', 'running: how long is left');
check(slaReplyBadge(brief(50, 'DUE_SOON'))?.tone === 'warn', 'three quarters gone: louder');
check(slaReplyBadge(brief(95, 'OVERDUE'))?.text === 'No reply: 35 min past the target' && slaReplyBadge(brief(95, 'OVERDUE'))?.tone === 'late', 'past the target: by how much');
check(slaReplyBadge(brief(40, 'MET'))?.text === 'Replied in 40 min', 'met');
check(slaReplyBadge(brief(80, 'MISSED'))?.text === 'Replied late (1 h 20 min)', 'missed');
check(slaReplyBadge(brief(0, 'NONE')) === null && slaReplyBadge(null) === null && slaReplyBadge(undefined) === null,
  'nothing for an unmeasured ticket, an old one or before the migration');

// ---- the settings
const target = (over: Record<string, unknown> = {}) => ({ targetKey: 'HIGH', responseMinutes: 60, escalateAfterMinutes: 120, resolutionMinutes: null, ...over });
check(bugSlaSettingsSchema.safeParse({ coverageStart: '10:00', coverageEnd: '19:00', urgentAllDays: false, enabled: true, targets: [target()] }).success, 'the start settings');
check(bugSlaSettingsSchema.safeParse({ enabled: false }).success, 'only what changes is sent');
check(!bugSlaSettingsSchema.safeParse({ coverageStart: '9am' }).success, 'hours as HH:MM');
check(!bugSlaSettingsSchema.safeParse({ coverageStart: '18:30', coverageEnd: '19:00' }).success, 'at least an hour a day');
check(!bugSlaSettingsSchema.safeParse({ targets: [target({ targetKey: 'SOON' })] }).success, 'a known priority');
check(!bugSlaSettingsSchema.safeParse({ targets: [target(), target({ responseMinutes: 30, escalateAfterMinutes: null })] }).success, 'each priority once');
check(!bugSlaSettingsSchema.safeParse({ targets: [target({ responseMinutes: 1.5 })] }).success, 'whole minutes');
check(!bugSlaSettingsSchema.safeParse({ targets: [target({ responseMinutes: 0 })] }).success, 'at least a minute');
check(!bugSlaSettingsSchema.safeParse({ targets: [target({ escalateAfterMinutes: 30 })] }).success, 'the Managing Director is told after the reply target');
check(!bugSlaSettingsSchema.safeParse({ targets: [target({ resolutionMinutes: 30 })] }).success, 'a resolution target is not shorter than the reply target');
check(bugSlaSettingsSchema.safeParse({ targets: [target({ escalateAfterMinutes: null, resolutionMinutes: 600 })] }).success, 'no escalation, a resolution target');
check(!bugSlaSettingsSchema.safeParse({ startedAt: '2026-01-01' }).success && !bugSlaSettingsSchema.safeParse({ targets: [target({ updatedBy: 'x' })] }).success,
  'when it started and who changed it are the database\'s, never sent');

// ---- the 5-minute run
process.env.SUPABASE_URL = 'http://db.test';
process.env.VITE_SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.VITE_SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
const called: { fn: string; body: Record<string, unknown> }[] = [];
let missing = false;
let failing = false;
globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input instanceof Request ? input.url : input);
  const fn = url.split('/rpc/')[1]?.split('?')[0] ?? '';
  called.push({ fn, body: init?.body ? JSON.parse(String(init.body)) : {} });
  if (fn === 'dev_bug_sla_run' && missing) {
    return new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.dev_bug_sla_run' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }
  if (fn === 'dev_bug_sla_run' && failing) {
    return new Response(JSON.stringify({ code: 'P0001', message: 'boom' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  const data = fn === 'dev_bug_sla_run' ? { checked: 3, replyMissed: 2, escalated: 1, enabled: true } : fn === 'mtg_oversight_run' ? { reminders: 0 } : { generated: 0, jobsCreated: 0, noDevice: 0 };
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
const { runScheduledNotifications } = await import('../../server/automations/attendanceReminders.js');
const at = new Date('2026-11-30T05:00:00Z');
const totals = await runScheduledNotifications(at, true);
const slaCall = called.find(c => c.fn === 'dev_bug_sla_run');
check(slaCall && slaCall.body.p_now === at.toISOString() && totals.generated === 3, 'every 5-minute run asks the database to escalate late tickets, as at its time, and counts them', { called, totals });
missing = true;
const before = await runScheduledNotifications(at, true);
check(before.generated === 0, 'before the migration is run, the other notices carry on without it', before);
missing = false;
failing = true;
const origError = console.error;
console.error = () => {};
const broken = await runScheduledNotifications(at, true).finally(() => { console.error = origError; });
check(broken.generated === 0, 'a failure of the escalation never stops the other notices', broken);
console.log(`=== ${passed} DEVELOPER TICKET SLA CHECKS PASSED ===`);
