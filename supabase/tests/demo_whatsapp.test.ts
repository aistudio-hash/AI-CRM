/**
 * Demo WhatsApp (server/demos/whatsapp.ts): the parameters follow the templates' order in the client's time zone and are never empty, dry run
 * sends nothing, live needs an approved template, outcomes are recorded as they happened, and a database without the migration is "nothing to
 * do", not an error. A stub database and a stub sender stand in: nothing real is sent.
 */
import {
  applyDemoDeliveryReport, demoWhatsAppDelivery, demoWhatsAppMode, demoWhatsAppParameters, demoWhatsAppPayload, runDemoWhatsApp,
  type DemoWhatsAppJob, type DemoWhatsAppSender
} from '../../server/demos/whatsapp.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const job = (over: Partial<DemoWhatsAppJob> = {}): DemoWhatsAppJob => ({
  id: 'w-1', attempts: 1, demoId: 'd-1', kind: 'BOOKED', leadName: 'Ravi', baName: 'Priya', startsAt: '2026-12-15T09:30:00Z', timezone: 'Asia/Kolkata',
  meetLink: 'https://meet.google.com/abc-defg-hij', to: '+919820000123', template: { name: 'demo_confirmation_ba', language: 'en', approved: true }, ...over
});

// ---------------------------------------------------------------- modes
check(demoWhatsAppMode({} as any) === 'dry_run' && demoWhatsAppMode({ AUTOMATION_MODE_DEMO_WHATSAPP: 'yes' } as any) === 'dry_run', 'the default mode is dry run; an unknown value is never live');
check(demoWhatsAppMode({ AUTOMATION_MODE: 'live', AUTOMATION_MODE_DEMO_WHATSAPP: 'off' } as any) === 'off' && demoWhatsAppMode({ AUTOMATION_MODE: 'live' } as any) === 'live',
  'its own variable wins over AUTOMATION_MODE');
check(!demoWhatsAppDelivery({ AUTOMATION_MODE_DEMO_WHATSAPP: 'live' } as any).ready, 'live without Wabastore is not ready');

// ---------------------------------------------------------------- the parameters
check(JSON.stringify(demoWhatsAppParameters(job())) === JSON.stringify(['Ravi', '15 Dec 2026', '03:00 PM', 'Priya', 'https://meet.google.com/abc-defg-hij']),
  'BOOKED: name, date, time, BA and link, in the client\'s time zone', demoWhatsAppParameters(job()));
check(JSON.stringify(demoWhatsAppParameters(job({ kind: 'CANCELLED', meetLink: null }))) === JSON.stringify(['Ravi', '15 Dec 2026, 03:00 PM', 'Priya']),
  'CANCELLED: name, the time they were told, BA', demoWhatsAppParameters(job({ kind: 'CANCELLED' })));
check(demoWhatsAppParameters(job({ timezone: 'Asia/Dubai' }))[2] === '01:30 PM', 'a client abroad gets their own time');
check(demoWhatsAppParameters(job({ startsAt: '2026-09-01T03:00:00Z' }))[1] === '01 Sep 2026', 'September is written Sep');
{
  const p = demoWhatsAppParameters(job({ leadName: null, baName: '  ', meetLink: null }));
  check(p[0] === 'there' && p[3] === 'our team' && p.every(v => v.trim().length > 0), 'a missing value is never sent empty', p);
}
check(demoWhatsAppPayload(job()).reference === 'demo-whatsapp:w-1' && demoWhatsAppPayload(job()).template === 'demo_confirmation_ba', 'the request names the message and the template');

// ---------------------------------------------------------------- the run, against a stub database
function stubDb(jobs: DemoWhatsAppJob[], opts: { missing?: boolean } = {}) {
  const finished: { id: string; outcome: string }[] = [];
  let claims = 0;
  const db = {
    rpc: async (fn: string, args: any) => {
      if (opts.missing) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${fn}` } };
      if (fn === 'demo_whatsapp_claim') { claims += 1; return { data: claims === 1 ? jobs : [], error: null }; }
      if (fn === 'demo_whatsapp_finish') { finished.push({ id: args.p_dispatch, outcome: args.p_outcome }); return { data: { status: args.p_outcome }, error: null }; }
      if (fn === 'demo_whatsapp_status_update') return { data: { matched: true }, error: null };
      return { data: null, error: { message: 'unexpected' } };
    }
  } as any;
  return { db, finished };
}
const neverSender: DemoWhatsAppSender = { send: async () => { throw new Error('must not send'); } };

{
  const { db, finished } = stubDb([job()]);
  const s = await runDemoWhatsApp({ db, mode: 'dry_run', sender: neverSender });
  check(s.dryRun === 1 && finished[0].outcome === 'DRY_RUN', 'dry run decides and records, and never calls the sender', s);
}
{
  const { db, finished } = stubDb([job({ template: { name: 'demo_confirmation_ba', language: 'en', approved: false } })]);
  const s = await runDemoWhatsApp({ db, mode: 'live', sender: neverSender });
  check(s.skipped === 1 && finished[0].outcome === 'SKIPPED', 'live with an unapproved template sends nothing', s);
}
{
  const { db, finished } = stubDb([job()]);
  const sent: DemoWhatsAppJob[] = [];
  const sender: DemoWhatsAppSender = { send: async j => { sent.push(j); return { outcome: 'RETRY', detail: 'Provider busy', code: 503, ref: null }; } };
  const s = await runDemoWhatsApp({ db, mode: 'live', sender });
  check(sent.length === 1 && finished[0].outcome === 'RETRY' && s.retrying === 1, 'live: the provider\'s RETRY is recorded as it happened', s);
}
{
  const { db } = stubDb([], { missing: true });
  const s = await runDemoWhatsApp({ db, mode: 'dry_run' });
  check(!s.error && /not run/.test(s.note ?? ''), 'a database without the migration is nothing to do, not an error', s);
  check((await applyDemoDeliveryReport('demo-whatsapp:x', 'DELIVERED', null, db)).matched === false, 'and its delivery reports simply do not match');
}
check((await runDemoWhatsApp({ mode: 'off' })).claimed === 0, 'off processes nothing');

console.log(`demo whatsapp: ${passed} passed`);
