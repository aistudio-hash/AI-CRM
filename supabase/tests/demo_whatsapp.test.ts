/**
 * Demo WhatsApp (server/demos/whatsapp.ts): the parameters follow the templates' order in the client's time zone and are never empty, dry run
 * sends nothing, live needs an approved template, outcomes are recorded as they happened, and a database without the migration is "nothing to
 * do", not an error. A stub database and a stub sender stand in: nothing real is sent.
 */
import { demoOfToken, demoRescheduleUrl, withoutOwnTime } from '../../server/demos/reschedule.js';
import { manageToken } from '../../server/meetings/mail.js';
import {
  applyDemoDeliveryReport, demoWebhookPayload, demoWhatsAppDelivery, demoWhatsAppMode, demoWhatsAppParameters, demoWhatsAppPayload, demoWhatsAppSender,
  runDemoWhatsApp, WebhookDemoSender, WhatsAppApiDemoSender, whatsAppApi, whatsAppWebhookUrl, type DemoWhatsAppJob, type DemoWhatsAppSender
} from '../../server/demos/whatsapp.js';

process.env.MEETING_LINK_SECRET = 's'.repeat(40);
process.env.APP_URL = 'https://test.example.test';
const DEMO = '0d0d0d0d-1111-4222-8333-444455556666';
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
  id: 'w-1', attempts: 1, demoId: DEMO, kind: 'BOOKED', leadName: 'Ravi', baName: 'Priya', startsAt: '2026-12-15T09:30:00Z', timezone: 'Asia/Kolkata',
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
// ---------------------------------------------------------------- the client's reschedule link
{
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

// ---------------------------------------------------------------- the WhatsApp automation webhook (WHATSAPP_WEBHOOK_URL)
{
  const HOOK = 'https://hooks.example.test/webhook/demo';
  check(whatsAppWebhookUrl({ WHATSAPP_WEBHOOK_URL: HOOK } as any) === HOOK && whatsAppWebhookUrl({ WHATSAPP_WEBHOOK_URL: 'http://hooks.example.test/x' } as any) === null
    && whatsAppWebhookUrl({} as any) === null, 'the webhook must be https (a plain http address is refused)');
  check(demoWhatsAppSender({ WHATSAPP_WEBHOOK_URL: HOOK, WABASTORE_WEBHOOK_URL: 'https://wabastore.example.test/x' } as any) instanceof WebhookDemoSender,
    'with the webhook set, it is the one sender (never Wabastore as well)');
  check(demoWhatsAppDelivery({ AUTOMATION_MODE_DEMO_WHATSAPP: 'live', WHATSAPP_WEBHOOK_URL: HOOK } as any).ready, 'live with the webhook is ready');
  const BIZ = 'https://hooks.example.test/webhook/business';
  check(whatsAppWebhookUrl({ business: BIZ, WHATSAPP_WEBHOOK_URL: HOOK } as any) === BIZ && whatsAppWebhookUrl({ business: ' ', WHATSAPP_WEBHOOK_URL: HOOK } as any) === HOOK
    && whatsAppWebhookUrl({ business: 'http://hooks.example.test/x' } as any) === null, 'the `business` variable wins over WHATSAPP_WEBHOOK_URL (one webhook only), https only');
  check(/\(business\)/.test(demoWhatsAppDelivery({ AUTOMATION_MODE_DEMO_WHATSAPP: 'live', business: BIZ } as any).note), 'the settings page names the `business` webhook');
  const APT = 'https://hooks.example.test/appointo';
  check(whatsAppWebhookUrl({ APPOINTO_WHATSAPP_WEBHOOK_URL: APT, business: BIZ, WHATSAPP_WEBHOOK_URL: HOOK } as any) === APT
    && whatsAppWebhookUrl({ APPOINTO_WHATSAPP_WEBHOOK_URL: 'http://hooks.example.test/x', WHATSAPP_WEBHOOK_URL: HOOK } as any) === HOOK,
    'APPOINTO_WHATSAPP_WEBHOOK_URL wins over `business` and the shared WHATSAPP_WEBHOOK_URL, https only');
  check(/APPOINTO_WHATSAPP_WEBHOOK_URL/.test(demoWhatsAppDelivery({ AUTOMATION_MODE_DEMO_WHATSAPP: 'live', APPOINTO_WHATSAPP_WEBHOOK_URL: APT } as any).note),
    'the settings page names the Appointo webhook');

  const full = job({ dedupeKey: 'k', company: 'Ravi Traders', email: null, endsAt: '2026-12-15T10:15:00Z', demoStatus: 'SCHEDULED', mode: 'ONLINE',
    service: 'WHATSAPP_API', serviceName: 'WhatsApp API', baId: 'ba-1', requestedById: 'se-1', requestedByName: 'Sam', requestSource: 'SALES_EXECUTIVE',
    departmentId: 'dep-1', departmentName: 'Wabastore' });
  const p = demoWebhookPayload(full, new Date('2026-12-11T08:00:00Z')) as any;
  check(p.customer_name && p.customer_whatsapp === p.whatsapp_number && p.business_name === 'Ravi Traders' && p.product === 'WhatsApp API'
    && p.business_associate_name === p.ba_name && p.sent_on_behalf_of === p.ba_name && p.google_meet_link === p.meet_link, 'the Business Associate template fields are filled');
  check(p.event === 'demo.booked' && p.idempotencyKey === 'demo-whatsapp:w-1' && p.eventId === 'w-1' && p.attempt === 1 && p.sentAt === '2026-12-11T08:00:00.000Z',
    'the payload says what happened, once per message (the same key on every attempt)', p);
  check(p.customer.name === 'Ravi' && p.customer.company === 'Ravi Traders' && p.customer.phone === '+919820000123' && p.customer.email === null, 'the customer', p.customer);
  check(p.appointment.date === '15 Dec 2026' && p.appointment.time === '03:00 PM' && p.appointment.endTime === '03:45 PM' && p.appointment.meetLink === 'https://meet.google.com/abc-defg-hij'
    && p.appointment.serviceName === 'WhatsApp API', 'the appointment, in the client\'s time zone, with the Meet link', p.appointment);
  check(p.businessAssociate.name === 'Priya' && p.requestedBy.name === 'Sam' && p.requestSource === 'SALES_EXECUTIVE' && p.departmentInfo.name === 'Wabastore',
    'the BA, who asked for it, from where, and the department');
  check(p.template_name === 'demo_confirmation_ba' && p.template_parameters.length === 6 && p.template_parameters[5] === demoRescheduleUrl(DEMO)
    && p.reschedule_link === p.template_parameters[5] && p.template_parameters.every((v: string) => v.trim()), 'and the template with its six parameters, the last the reschedule link', p);
  check((demoWebhookPayload(job({ kind: 'RESCHEDULED' })) as any).template_parameters.length === 6, 'a moved demo carries the six parameters too');
  check(p.stage_code === 'DEMO_BOOKED' && p.status === 'Demo Booked' && p.automation === 'Demo Booking' && p.phone === '919820000123' && p.whatsapp_number === '919820000123'
    && p.number === '9820000123' && p.event_key === 'demo-whatsapp:w-1' && p.department === 'Wabastore' && p.name === 'Ravi',
    'the Automation Builder keys the onboarding and invoice messages use, with a stage_code to route on', p);
  check(p.demo_date === '15 Dec 2026' && p.demo_time === '03:00 PM' && p.ba_name === 'Priya' && p.meet_link === 'https://meet.google.com/abc-defg-hij'
    && p.requested_by === 'Sam' && p.request_source === 'SALES_EXECUTIVE' && p.company === 'Ravi Traders', 'and the demo as flat fields for the template');
  const c = demoWebhookPayload(job({ kind: 'CANCELLED' })) as any;
  check(c.appointment.meetLink === null && c.meet_link === '' && c.event === 'demo.cancelled' && c.stage_code === 'DEMO_CANCELLED' && c.reschedule_link === '' && c.template_parameters.length === 3, 'a cancellation carries no link');

  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number) => async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{"ok":true}', { status }); };
  const prev = process.env.AUTOMATION_TEST_RECIPIENTS;
  process.env.AUTOMATION_TEST_RECIPIENTS = '9820000123';
  const ok = await new WebhookDemoSender(HOOK, reply(200)).send(full);
  check(ok.outcome === 'ACCEPTED' && ok.code === 200 && ok.ref === 'demo-whatsapp:w-1' && calls.length === 1 && calls[0].url === HOOK, 'HTTP 200: accepted', ok);
  check((calls[0].init.headers as Record<string, string>)['idempotency-key'] === 'demo-whatsapp:w-1' && JSON.parse(String(calls[0].init.body)).event === 'demo.booked',
    'posted as JSON with an Idempotency-Key header');
  check((await new WebhookDemoSender(HOOK, reply(503)).send(full)).outcome === 'RETRY' && (await new WebhookDemoSender(HOOK, reply(429)).send(full)).outcome === 'RETRY',
    'busy (429, 5xx): tried again');
  check((await new WebhookDemoSender(HOOK, reply(404)).send(full)).outcome === 'FAILED', 'refused (404): failed, with the reason');
  check((await new WebhookDemoSender(HOOK, async () => { throw new TypeError('fetch failed'); }).send(full)).outcome === 'RETRY', 'no answer: tried again');
  calls.length = 0;
  const secret = process.env.MEETING_LINK_SECRET;
  delete process.env.MEETING_LINK_SECRET;
  const unsigned = await new WebhookDemoSender(HOOK, reply(200)).send(full);
  check(unsigned.outcome === 'FAILED' && /MEETING_LINK_SECRET/.test(unsigned.detail ?? '') && calls.length === 0, 'without a reschedule link the six-variable template is never posted', unsigned);
  process.env.MEETING_LINK_SECRET = secret;
  {
    let claimed = false;
    const db = { rpc: async (fn: string) => { if (fn === 'demo_whatsapp_claim') claimed = true;
      return fn === 'demo_public_get' ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } : { data: [], error: null }; } } as any;
    const s = await runDemoWhatsApp({ db, mode: 'live', sender: new WebhookDemoSender(HOOK, reply(200)) });
    check(!claimed && calls.length === 0 && /20270607000100/.test(s.note ?? ''), 'before the reschedule migration the messages wait: no client gets a link that does not open', s);
  }
  const other = await new WebhookDemoSender(HOOK, reply(200)).send(job({ to: '+919811111111' }));
  check(other.outcome === 'SKIPPED' && calls.length === 0, 'a number not in AUTOMATION_TEST_RECIPIENTS is never posted', other);
  check((await new WebhookDemoSender(HOOK, reply(200)).send(job({ to: '12345' }))).outcome === 'FAILED' && calls.length === 0, 'an invalid number is never posted');
  // on the test site the demo confirmation goes to every client, as on the live CRM (owner's decision): the allow-list is not applied
  const prevEnv = process.env.CRM_ENVIRONMENT;
  process.env.CRM_ENVIRONMENT = 'staging';
  const onStaging = await new WebhookDemoSender(HOOK, reply(200)).send(job({ to: '+919811111111' }));
  check(onStaging.outcome === 'ACCEPTED' && calls.length === 1, 'staging: a number not on the testers\' list is posted (demo WhatsApp only)', onStaging);
  check((await new WebhookDemoSender(HOOK, reply(200)).send(job({ to: '12345' }))).outcome === 'FAILED' && calls.length === 1, 'staging: an invalid number is still never posted');
  if (prevEnv === undefined) delete process.env.CRM_ENVIRONMENT; else process.env.CRM_ENVIRONMENT = prevEnv;
  if (prev === undefined) delete process.env.AUTOMATION_TEST_RECIPIENTS; else process.env.AUTOMATION_TEST_RECIPIENTS = prev;
}

// ---------------------------------------------------------------- the WhatsApp API (WhatsApp_Access_Token)
{
  const env = { WHATSAPP_API_URL: 'https://api.example.test/api/meta/v19.0/', WHATSAPP_PHONE_NUMBER_ID: '123', WhatsApp_Access_Token: 'test-token' };
  const api = whatsAppApi(env as any)!;
  check(api.url === 'https://api.example.test/api/meta/v19.0/123/messages', 'the address of the WhatsApp API', api.url);
  check(demoWhatsAppSender({ ...env, APPOINTO_WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/x' } as any) instanceof WebhookDemoSender
    && /APPOINTO_WHATSAPP_WEBHOOK_URL/.test(demoWhatsAppDelivery({ ...env, AUTOMATION_MODE_DEMO_WHATSAPP: 'live', APPOINTO_WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/x' } as any).note),
    'the demo webhook APPOINTO_WHATSAPP_WEBHOOK_URL is the one sender, before the API (26 Dec 2026)');
  check(demoWhatsAppSender({ ...env, business: 'https://hooks.example.test/b', WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/w' } as any) instanceof WhatsAppApiDemoSender,
    'the shared webhooks (`business`, WHATSAPP_WEBHOOK_URL) stay behind the API');
  check(demoWhatsAppSender({ ...env, APPOINTO_WHATSAPP_WEBHOOK_URL: 'http://hooks.example.test/x' } as any) instanceof WhatsAppApiDemoSender, 'a demo webhook that is not https is ignored: the API sends');
  check(demoWhatsAppSender({ ...env, WhatsApp_Access_Token: '', APPOINTO_WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/x' } as any) instanceof WebhookDemoSender, 'without the token the webhook stays');
  check(!JSON.stringify(demoWhatsAppDelivery({ ...env, AUTOMATION_MODE: 'live' } as any)).includes('test-token'), 'the settings never show the token');
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
  const send = (status: number, body: unknown, over = {}) => new WhatsAppApiDemoSender(api, reply(status, body)).send(job(over));
  const sent = { messages: [{ id: 'wamid.1' }] };
  const ok = await send(200, sent, { leadName: 'Ravi\n  Kumar' });
  const b = JSON.parse(String(calls[0].init.body));
  const params = b.template.components[0].parameters;
  check(ok.outcome === 'ACCEPTED' && ok.ref === 'wamid.1' && (calls[0].init.headers as Record<string, string>).authorization === 'Bearer test-token', 'a message id: accepted', ok);
  check(b.to === '919820000123' && b.type === 'template' && b.template.name === 'demo_confirmation_ba' && b.template.language.code === 'en' && params.length === 5
    && params[0].text === 'Ravi Kumar' && /^Your business demo with Amuwa Corporation is confirmed\.$/.test(params[1].text) && /^📅 .+, .+ with .+$/.test(params[2].text) && params[3].text.startsWith('🔗 Join: https://') && /^🔄 Reschedule: https?:\/\/\S+\/book\/demo\/\S+$/.test(params[4].text)
    && params.every((x: any) => x.type === 'text' && x.text && !/\n/.test(x.text)), 'the API sends the five variables of booking_234, the reschedule link last, on one line each', b);
  await send(200, sent, { kind: 'RESCHEDULED' });
  check(/has been rescheduled\.$/.test(JSON.parse(String(calls[1].init.body)).template.components[0].parameters[1].text), 'a moved demo says so in the second variable');
  await send(200, sent, { kind: 'CANCELLED' });
  check(JSON.parse(String(calls[2].init.body)).template.components[0].parameters.length === 3, 'a cancellation has three');
  const bad = await send(200, { error: { code: 132000, message: '(#132000) Number of parameters does not match for 919820000123' } });
  check(bad.outcome === 'FAILED' && /132000/.test(bad.detail ?? '') && !bad.detail!.includes('919820000123'), 'HTTP 200 with an error is a failure, with the reason and no phone number', bad);
  check((await send(200, { success: false, error: 'invalid meta api version' })).outcome === 'FAILED' && (await send(200, {})).outcome === 'FAILED', 'nor is any answer without a message id accepted');
  check((await send(200, { error: { code: 130429, message: 'Rate limit hit' } })).outcome === 'RETRY' && (await send(503, {})).outcome === 'RETRY', 'busy: tried again');
  const slow = await new WhatsAppApiDemoSender(api, (_u, i) => new Promise((_r, no) => i.signal!.addEventListener('abort', () => no(Object.assign(new Error(), { name: 'AbortError' })))), 5).send(job());
  check(slow.outcome === 'FAILED' && /may have been sent/.test(slow.detail ?? ''), 'no answer in time: never sent twice', slow);
  calls.length = 0;
  check((await send(200, sent, { to: '12345' })).outcome === 'FAILED' && calls.length === 0, 'an invalid number is never sent');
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
  check(sent && sent.dispatch === 'w-1' && sent.demo === DEMO && sent.kind === 'BOOKED' && sent.outcome === 'ACCEPTED' && sent.responseCode === 200 && sent.hasMeetLink === true,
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
