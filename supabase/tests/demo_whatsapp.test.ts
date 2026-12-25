/**
 * Demo WhatsApp (server/demos/whatsapp.ts): the parameters follow the templates' order in the client's time zone and are never empty, dry run
 * sends nothing, live needs an approved template, outcomes are recorded as they happened, and a database without the migration is "nothing to
 * do", not an error. A stub database and a stub sender stand in: nothing real is sent.
 */
import { demoOfToken, demoRescheduleUrl, withoutOwnTime } from '../../server/demos/reschedule.js';
import { manageToken } from '../../server/meetings/mail.js';
import {
  applyDemoDeliveryReport, demoWhatsAppDelivery, demoWhatsAppMode, demoWhatsAppParameters, demoWhatsAppSender,
  runDemoWhatsApp, WhatsAppApiDemoSender, whatsAppApi, type DemoWhatsAppJob, type DemoWhatsAppSender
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
check(!demoWhatsAppDelivery({ AUTOMATION_MODE_DEMO_WHATSAPP: 'live' } as any).ready, 'live without the WhatsApp API is not ready');

// ---------------------------------------------------------------- the parameters
const NINE = ['Ravi', 'Your business demo with Amuwa Corporation is confirmed.', '📅 Date: 15 Dec 2026', '🕒 Time: 03:00 PM', '👤 Business Associate: Priya',
  '🔗 Meeting Link: https://meet.google.com/abc-defg-hij', 'We look forward to discussing your business requirements and suitable solutions.', 'Regards,', 'Team Amuwa'];
check(JSON.stringify(demoWhatsAppParameters(job())) === JSON.stringify(NINE), 'BOOKED: the nine lines of booking_system, in the client\'s time zone', demoWhatsAppParameters(job()));
check(JSON.stringify(demoWhatsAppParameters(job({ kind: 'RESCHEDULED' }))) === JSON.stringify(NINE.map((v, i) => i === 1 ? 'Your business demo with Amuwa Corporation has been rescheduled.' : v)),
  'RESCHEDULED: the same nine, saying it was rescheduled', demoWhatsAppParameters(job({ kind: 'RESCHEDULED' })));
check(JSON.stringify(demoWhatsAppParameters(job({ kind: 'CANCELLED', meetLink: null }))) === JSON.stringify(['Ravi', '15 Dec 2026, 03:00 PM', 'Priya']),
  'CANCELLED: name, the time they were told, BA', demoWhatsAppParameters(job({ kind: 'CANCELLED' })));
check(demoWhatsAppParameters(job({ timezone: 'Asia/Dubai' }))[3] === '🕒 Time: 01:30 PM', 'a client abroad gets their own time');
check(demoWhatsAppParameters(job({ startsAt: '2026-09-01T03:00:00Z' }))[2] === '📅 Date: 01 Sep 2026', 'September is written Sep');
{
  const p = demoWhatsAppParameters(job({ leadName: null, baName: '  ', meetLink: null }));
  check(p.length === 9 && p[0] === 'there' && p[4] === '👤 Business Associate: our team' && /will share the link/.test(p[5]), 'a missing value is never sent empty', p);
}

// ---------------------------------------------------------------- the client's reschedule page link (server/demos/reschedule.ts)
{
  process.env.MEETING_LINK_SECRET = 's'.repeat(40);
  process.env.APP_URL = 'https://test.example.test';
  const DEMO = '0d0d0d0d-1111-4222-8333-444455556666';
  const url = demoRescheduleUrl(DEMO)!;
  const token = url.split('/book/demo/')[1];
  const refused = (t: string) => { try { demoOfToken(t); return false; } catch { return true; } };
  check(url.startsWith('https://test.example.test/book/demo/') && demoOfToken(token) === DEMO, 'the link opens its own demo', url);
  check(demoRescheduleUrl('0d0d0d0d-1111-4222-8333-444455556667') !== url && refused(token.slice(0, -2) + 'xx') && refused(`0d0d0d0d-1111-4222-8333-444455556667.${token.split('.')[1]}`)
    && refused(DEMO), 'each demo has its own link; an altered one, or another demo with this signature, is refused');
  check(refused(manageToken(DEMO, process.env.MEETING_LINK_SECRET!)), 'a meeting link never opens a demo');
  check(demoRescheduleUrl(DEMO, {} as any) === null, 'no signing secret: no link');
  const own = { startsAt: '2026-12-15T09:30:00.000Z', endsAt: '2026-12-15T10:15:00.000Z' };
  check(JSON.stringify(withoutOwnTime([{ start: own.startsAt, end: own.endsAt }, { start: '2026-12-15T09:00:00.000Z', end: '2026-12-15T11:00:00.000Z' }, { start: '2026-12-16T09:00:00Z', end: '2026-12-16T10:00:00Z' }], own))
    === JSON.stringify([{ start: '2026-12-15T09:00:00.000Z', end: own.startsAt }, { start: own.endsAt, end: '2026-12-15T11:00:00.000Z' }, { start: '2026-12-16T09:00:00Z', end: '2026-12-16T10:00:00Z' }]),
    'the demo\'s own calendar event does not block it; everything around it still does');
}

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
{
  // the DEMO_SCHEDULED webhook set up: the hand-over runs before the claim, in live mode only, and a fault in it sends nothing
  const order: string[] = [];
  const over = { error: null as null | { message: string; code?: string } };
  const db = { rpc: async (fn: string) => { order.push(fn); return fn === 'demo_event_take_over' ? { data: 0, error: over.error } : { data: [], error: null }; } } as any;
  await runDemoWhatsApp({ db, mode: 'live', sender: neverSender });
  check(!order.includes('demo_event_take_over'), 'without the DEMO_SCHEDULED webhook the CRM\'s own confirmation is unchanged', order);
  process.env.AMUWA_DEMO_WHATSAPP_WEBHOOK_URL = 'https://hooks.example.test/scheduled';
  order.length = 0; await runDemoWhatsApp({ db, mode: 'dry_run', sender: neverSender });
  check(!order.includes('demo_event_take_over'), 'nor in a test run', order);
  order.length = 0; await runDemoWhatsApp({ db, mode: 'live', sender: neverSender });
  check(order[0] === 'demo_event_take_over' && order[1] === 'demo_whatsapp_claim', 'with it, the hand-over comes before the claim', order);
  over.error = { message: 'down' }; order.length = 0;
  const s = await runDemoWhatsApp({ db, mode: 'live', sender: neverSender });
  check(!!s.error && !order.includes('demo_whatsapp_claim'), 'a failed hand-over sends nothing: no second confirmation by accident', order);
  over.error = { message: 'Could not find the function', code: 'PGRST202' }; order.length = 0;
  await runDemoWhatsApp({ db, mode: 'live', sender: neverSender });
  check(order.includes('demo_whatsapp_claim'), 'before the migration the CRM\'s own messages go on');
  delete process.env.AMUWA_DEMO_WHATSAPP_WEBHOOK_URL;
}

// ---------------------------------------------------------------- the WhatsApp API, the only sender
{
  const env = { WHATSAPP_API_URL: 'https://api.example.test/api/meta/v19.0/', WHATSAPP_PHONE_NUMBER_ID: '123', WhatsApp_Access_Token: 'test-token' };
  const hooks = { business: 'https://hooks.example.test/b', WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/w', WABASTORE_WEBHOOK_URL: 'https://wabastore.example.test/x' };
  const api = whatsAppApi(env as any)!;
  check(api.url === 'https://api.example.test/api/meta/v19.0/123/messages', 'the address of the WhatsApp API', api.url);
  check(whatsAppApi({ ...env, WHATSAPP_API_URL: 'http://api.example.test/v19.0' } as any) === null && whatsAppApi({ ...env, WHATSAPP_PHONE_NUMBER_ID: '12/x' } as any) === null,
    'https and a numeric phone number id only');
  check(demoWhatsAppSender({ ...env, ...hooks } as any) instanceof WhatsAppApiDemoSender, 'the API sends, whatever webhooks are set');
  check(demoWhatsAppSender({ ...env, ...hooks, WhatsApp_Access_Token: '' } as any) === null, 'without the token no webhook takes over');
  const d = demoWhatsAppDelivery({ ...env, ...hooks, WhatsApp_Access_Token: ' ', AUTOMATION_MODE: 'live' } as any);
  check(!d.ready && /WhatsApp_Access_Token/.test(d.note), 'and the settings page names what is missing', d);
  const on = demoWhatsAppDelivery({ ...env, AUTOMATION_MODE: 'live' } as any);
  check(on.ready && !JSON.stringify(on).includes('test-token'), 'with it: ready, and the token is never shown', on);

  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
  const send = (status: number, body: unknown, over = {}) => new WhatsAppApiDemoSender(api, reply(status, body)).send(job(over));
  const sent = { messages: [{ id: 'wamid.1' }] };
  const ok = await send(200, sent, { leadName: 'Ravi\n  Kumar', template: { name: 'booking_system', language: 'ca', approved: true } });
  const b = JSON.parse(String(calls[0].init.body));
  const params = b.template.components[0].parameters;
  check(ok.outcome === 'ACCEPTED' && ok.ref === 'wamid.1' && calls[0].url === api.url && (calls[0].init.headers as Record<string, string>).authorization === 'Bearer test-token', 'a message id: accepted', ok);
  check(b.to === '919820000123' && b.type === 'template' && b.template.name === 'booking_system' && b.template.language.code === 'ca' && params.length === 9
    && params[0].text === 'Ravi Kumar' && params[8].text === 'Team Amuwa' && params.every((x: any) => x.type === 'text' && x.text && !/\n/.test(x.text)), 'the template with its nine variables, on one line each', b);
  await send(200, sent, { kind: 'CANCELLED' });
  check(JSON.parse(String(calls[1].init.body)).template.components[0].parameters.length === 3, 'a cancellation has three');
  const bad = await send(200, { error: { code: 132000, message: '(#132000) Number of parameters does not match for 919820000123' } });
  check(bad.outcome === 'FAILED' && /132000/.test(bad.detail ?? '') && !bad.detail!.includes('919820000123'), 'HTTP 200 with an error is a failure, with the reason and no phone number', bad);
  check((await send(200, { success: false, error: 'invalid meta api version' })).outcome === 'FAILED' && (await send(200, {})).outcome === 'FAILED', 'nor is any answer without a message id accepted');
  check((await send(200, { error: { code: 130429, message: 'Rate limit hit' } })).outcome === 'RETRY' && (await send(503, {})).outcome === 'RETRY', 'busy: tried again');
  const slow = await new WhatsAppApiDemoSender(api, (_u, i) => new Promise((_r, no) => i.signal!.addEventListener('abort', () => no(Object.assign(new Error(), { name: 'AbortError' })))), 5).send(job());
  check(slow.outcome === 'FAILED' && /may have been sent/.test(slow.detail ?? ''), 'no answer in time: never sent twice', slow);

  calls.length = 0;
  const prev = process.env.AUTOMATION_TEST_RECIPIENTS, prevEnv = process.env.CRM_ENVIRONMENT;
  process.env.AUTOMATION_TEST_RECIPIENTS = '9820000123';
  const other = await send(200, sent, { to: '+919811111111' });
  check(other.outcome === 'SKIPPED' && calls.length === 0, 'a number not in AUTOMATION_TEST_RECIPIENTS is never sent', other);
  check((await send(200, sent, { to: '12345' })).outcome === 'FAILED' && calls.length === 0, 'an invalid number is never sent');
  // on the test site the demo confirmation goes to every client, as on the live CRM (owner's decision): the allow-list is not applied
  process.env.CRM_ENVIRONMENT = 'staging';
  check((await send(200, sent, { to: '+919811111111' })).outcome === 'ACCEPTED' && calls.length === 1, 'staging: a number not on the testers\' list is sent (demo WhatsApp only)');
  if (prevEnv === undefined) delete process.env.CRM_ENVIRONMENT; else process.env.CRM_ENVIRONMENT = prevEnv;
  if (prev === undefined) delete process.env.AUTOMATION_TEST_RECIPIENTS; else process.env.AUTOMATION_TEST_RECIPIENTS = prev;

  // live with only webhooks set: nothing is claimed, so the messages wait for the API instead of being lost
  const keep = { ...process.env };
  for (const k of ['WHATSAPP_API_URL', 'WHATSAPP_PHONE_NUMBER_ID', 'WhatsApp_Access_Token']) delete process.env[k];
  Object.assign(process.env, hooks);
  let claimed = false;
  const s = await runDemoWhatsApp({ db: { rpc: async () => { claimed = true; return { data: [], error: null }; } } as any, mode: 'live' });
  for (const k of Object.keys(hooks)) delete process.env[k];
  Object.assign(process.env, keep);
  check(!claimed && s.claimed === 0 && /wait/.test(s.note ?? ''), 'live without the API: nothing is claimed, the messages wait', s);
}

// ---------------------------------------------------------------- a trace of every decision (Cloudflare logs), without personal data
{
  const lines: any[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => { try { lines.push(JSON.parse(String(a[0]))); } catch { /* not a trace line */ } };
  try {
    const { db } = stubDb([job()]);
    const accepted: DemoWhatsAppSender = { send: async j => ({ outcome: 'ACCEPTED', detail: 'ok', code: 200, ref: `demo-whatsapp:${j.id}` }) };
    await runDemoWhatsApp({ db, mode: 'live', sender: accepted });
    await runDemoWhatsApp({ db: stubDb([]).db, mode: 'live', sender: null });
    await runDemoWhatsApp({ db: stubDb([], { missing: true }).db, mode: 'dry_run' });
  } finally {
    console.log = realLog;
  }
  const sent = lines.find(l => l.msg === 'demo whatsapp dispatch');
  check(sent && sent.dispatch === 'w-1' && sent.demo === 'd-1' && sent.kind === 'BOOKED' && sent.outcome === 'ACCEPTED' && sent.responseCode === 200 && sent.hasMeetLink === true,
    'a sent message leaves a trace: which message, what the provider answered, and whether it had a Meet link', lines);
  const text = JSON.stringify(lines);
  check(!text.includes('9820000123') && !text.includes('meet.google.com') && !text.includes('Ravi'), 'the trace has no phone number, Meet link or client name', text);
  check(sent && /^\+91\d{2}X{6}0123$/.test(sent.to), 'only a masked recipient is traced', sent);
  const why = lines.find(l => l.msg === 'demo whatsapp not sent' && /no sender/i.test(l.reason));
  check(why && why.mode === 'off', 'live with no sender connected says why nothing was sent', lines);
  const mig = lines.find(l => l.msg === 'demo whatsapp not sent' && /migration/i.test(l.reason));
  check(mig, 'a database without the migration says so in the log, not only in the return value', lines);
}

console.log(`demo whatsapp: ${passed} passed`);
