/**
 * The careers welcome WhatsApp (server/careers/welcomeWhatsapp.ts, docs/CAREERS_WELCOME_WHATSAPP.md): its own webhook, the payload the WhatsApp
 * automation routes on (stage_code CANDIDATE_WELCOME) with the template's three variables (never empty), dry run sends nothing, live needs the
 * careers webhook, each outcome is recorded as it happened, only numbers on the test list receive anything on staging / when a list is set, and
 * every new candidate is queued once at sign-up. A stub database and a fake fetch stand in: nothing real is sent.
 */
import {
  CAREER_WELCOME_HR_NAME, CAREER_WELCOME_TAIL, CareerWelcomeApiSender, CareerWelcomeSender, careerWelcomeMode, careerWelcomePayload, careerWelcomeSender, careerWelcomeWebhookUrl,
  enqueueCareerWelcome, careersWhatsAppApi, partnerWelcomeQuietly, runCareerWelcomeWhatsApp, type CareerWelcomeJob
} from '../../server/careers/welcomeWhatsapp.js';
import { candidateRegisterSchema } from '../../shared/validation.js';
import { registerCandidate } from '../../server/services/CandidateRegistrationService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const job = (over: Partial<CareerWelcomeJob> = {}): CareerWelcomeJob => ({ id: 'w-1', attempts: 1, firstName: 'Priya', to: '+919820000123', ...over });

// ---------------------------------------------------------------- mode and webhook
check(careerWelcomeMode({} as any) === 'dry_run' && careerWelcomeMode({ AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP: 'live' } as any) === 'live' && careerWelcomeMode({ AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP: 'yes' } as any) === 'dry_run',
  'the default mode is dry run; an unknown value is never live');
check(careerWelcomeMode({ AUTOMATION_MODE: 'live' } as any) === 'live' && careerWelcomeMode({ AUTOMATION_MODE: 'live', AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP: 'off' } as any) === 'off',
  'without its own variable it follows AUTOMATION_MODE; its own variable wins');
check(careerWelcomeWebhookUrl({ CAREERS_WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/careers' } as any) === 'https://hooks.example.test/careers'
  && careerWelcomeWebhookUrl({ CAREERS_WHATSAPP_WEBHOOK_URL: 'http://hooks.example.test/careers' } as any) === null
  && careerWelcomeWebhookUrl({ CAREERS_WHATSAPP_WEBHOOK_URL: 'http://localhost:9999/x' } as any) !== null,
  'the careers webhook must be https (a local address is allowed for tests)');
check(careerWelcomeWebhookUrl({ WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/onboarding', business: 'https://hooks.example.test/demo' } as any) === null,
  'it never falls back to the onboarding / invoice webhook or the demo webhook: only its own');

// ---------------------------------------------------------------- the payload
{
  const p = careerWelcomePayload(job(), {} as any, new Date('2026-12-18T09:30:00Z')) as any;
  check(p.stage_code === 'CANDIDATE_WELCOME' && p.automation === 'Careers Welcome' && p.event_key === 'careers-welcome:w-1' && p.idempotencyKey === p.event_key,
    'the automation routes on stage_code CANDIDATE_WELCOME; the key is one per candidate account');
  check(p.phone === '919820000123' && p.whatsapp_number === '919820000123' && p.number === '9820000123' && p.customer.phone === '+919820000123', 'the number is 91 plus ten digits, no plus sign');
  check(p.template_name === 'careers_welcome_v1' && p.template_language === 'en'
    && JSON.stringify(p.template_parameters) === JSON.stringify(['Priya', CAREER_WELCOME_HR_NAME, CAREER_WELCOME_TAIL]), "the template's three variables are in order: first name, HR team, vacancy phrase");
  check(p.template_parameters.every((v: string) => v.trim().length > 0), 'no variable is ever empty (WhatsApp refuses an empty one)');
  check(p.template_parameters.every((v: string) => v === v.trim() && !/\s{2,}|[\n\t]/.test(v)), 'no variable starts or ends with a space, or holds a line break or a run of spaces (WhatsApp trims or refuses them)');
  check(careerWelcomePayload(job(), { CAREERS_WELCOME_TEMPLATE: 'careers_welcome_test' } as any).template_name === 'careers_welcome_test', 'the template name can be set per site (the buttons carry fixed addresses)');
  check(p.email === '' && p.customer.email === null && !JSON.stringify(p).includes('password'), 'the payload carries no e-mail, no password');
}

// ---------------------------------------------------------------- the driver
function stubDb(batches: CareerWelcomeJob[][]) {
  const finished: any[] = [];
  const claims: any[] = [];
  const db: any = {
    rpc: async (fn: string, args: any) => {
      if (fn === 'career_welcome_claim') { claims.push(args); return { data: batches.shift() ?? [], error: null }; }
      if (fn === 'career_welcome_finish') { finished.push(args); return { data: { status: args.p_outcome }, error: null }; }
      return { data: null, error: { message: 'unexpected ' + fn } };
    }
  };
  return { db, finished, claims };
}
const never = { send: async () => { throw new Error('must not send'); } };
{
  const s = stubDb([[job()]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'dry_run', sender: never });
  check(r.dryRun === 1 && s.finished[0].p_outcome === 'DRY_RUN' && s.claims[0].p_mode === 'dry_run', 'dry run: logged, nothing sent', r);
  check(/^Dry run - not sent/.test(s.finished[0].p_detail) && !s.finished[0].p_detail.includes('9820000123'), 'the dry-run note masks the number');
}
{
  const s = stubDb([[job()]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'off', sender: never });
  check(r.claimed === 0 && s.claims.length === 0, 'off: nothing is even claimed');
}
{
  const s = stubDb([[job()]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'live', sender: null });
  check(r.mode === 'off' && r.claimed === 0 && /CAREERS_WHATSAPP_WEBHOOK_URL/.test(r.note ?? ''), 'live without the careers webhook: nothing claimed, and it says why', r);
}
{
  const s = stubDb([[job()]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'live', sender: { send: async () => ({ outcome: 'ACCEPTED', detail: 'ok', code: 200, ref: 'careers-welcome:w-1' }) } });
  check(r.accepted === 1 && s.finished[0].p_ref === 'careers-welcome:w-1', 'live: accepted, with its reference', r);
}
{
  const outcomes = ['ACCEPTED', 'RETRY', 'FAILED', 'SKIPPED'] as const;
  let n = 0;
  const s = stubDb([[job({ id: 'a' }), job({ id: 'b' }), job({ id: 'c' }), job({ id: 'd' })]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'live', sender: { send: async () => ({ outcome: outcomes[n++], detail: 'x' }) } });
  check(r.accepted === 1 && r.retrying === 1 && r.failed === 1 && r.skipped === 1, 'each outcome is recorded as it happened', r);
}
{
  const s = stubDb([[job()]]);
  const r = await runCareerWelcomeWhatsApp({ db: s.db, mode: 'live', sender: { send: async () => { throw new TypeError('boom'); } } });
  check(r.retrying === 1 && s.finished[0].p_outcome === 'RETRY', 'a sender that throws is retried, not lost');
}
{
  const r = await runCareerWelcomeWhatsApp({ db: { rpc: async () => ({ data: null, error: { message: 'db down' } }) } as any, mode: 'dry_run' });
  check(r.error?.includes('db down') && r.claimed === 0, 'a database error is reported, never thrown');
  const old = await runCareerWelcomeWhatsApp({ db: { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.career_welcome_claim' } }) } as any, mode: 'dry_run' });
  check(!old.error && /not run on this database/.test(old.note ?? ''), 'before the migration is run: a note, no error');
}

// ---------------------------------------------------------------- the webhook: the request it receives
{
  const calls: any[] = [];
  const saved = { ...process.env };
  delete process.env.AUTOMATION_TEST_RECIPIENTS;
  const sender = new CareerWelcomeSender('https://hooks.example.test/careers', async (url, init) => (calls.push({ url, init }), new Response('{}', { status: 200 })));
  const out = await sender.send(job());
  const body = JSON.parse(calls[0].init.body);
  check(out.outcome === 'ACCEPTED' && calls[0].url === 'https://hooks.example.test/careers' && calls[0].init.headers['idempotency-key'] === 'careers-welcome:w-1', 'the webhook receives the message with its idempotency key', out);
  check(body.stage_code === 'CANDIDATE_WELCOME' && body.template_parameters[0] === 'Priya', 'the body is the welcome payload');
  check((await new CareerWelcomeSender('https://x.test/', async () => new Response('', { status: 503 })).send(job())).outcome === 'RETRY'
    && (await new CareerWelcomeSender('https://x.test/', async () => new Response('', { status: 429 })).send(job())).outcome === 'RETRY'
    && (await new CareerWelcomeSender('https://x.test/', async () => new Response('', { status: 400 })).send(job())).outcome === 'FAILED', '503 and 429 are retried; another 4xx is failed');
  check((await new CareerWelcomeSender('https://x.test/', async () => { throw new TypeError('network'); }).send(job())).outcome === 'RETRY', 'no answer is retried');
  check((await sender.send(job({ to: '+911234567890' }))).outcome === 'FAILED' && calls.length === 1, 'a number that is not an Indian mobile is never sent');
  process.env.AUTOMATION_TEST_RECIPIENTS = '9000000000';
  const blocked = await sender.send(job());
  check(blocked.outcome === 'SKIPPED' && calls.length === 1, 'AUTOMATION_TEST_RECIPIENTS: other numbers are never sent to');
  Object.assign(process.env, saved);
  if (!saved.AUTOMATION_TEST_RECIPIENTS) delete process.env.AUTOMATION_TEST_RECIPIENTS;
}

// ---------------------------------------------------------------- straight through the WhatsApp API (the connection the demo messages use)
{
  const env = { WHATSAPP_API_URL: 'https://api.example.test/api/meta/v19.0', WHATSAPP_PHONE_NUMBER_ID: '123', WhatsApp_Access_Token: 'test-token' };
  const named = { ...env, CAREERS_WELCOME_TEMPLATE: 'careers_welcome_test' };
  check(careerWelcomeSender(env as any) === null, 'the API is not used until CAREERS_WELCOME_TEMPLATE names the approved template');
  check(careerWelcomeSender(named as any) instanceof CareerWelcomeApiSender, 'with the template named, the welcome goes straight through the WhatsApp API');
  check(careerWelcomeSender({ ...named, CAREERS_WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/careers' } as any) instanceof CareerWelcomeSender, 'its own webhook still goes first');
  check(careerWelcomeSender({ ...named, WhatsApp_Access_Token: '', WHATSAPP_WEBHOOK_URL: 'https://hooks.example.test/onboarding', business: 'https://hooks.example.test/demo' } as any) === null,
    'without the API: nothing, never the onboarding, invoice or demo webhook');
  const own = { ...env, CAREERS_WHATSAPP_PHONE_NUMBER_ID: ' 456 ', CAREERS_WHATSAPP_ACCESS_TOKEN: 'careers-token' };
  const mine = careersWhatsAppApi(own as any);
  check(/^https:\/\/[^/]+\/api\/meta_v2\/v19\.0\/456\/messages$/.test(mine?.url ?? '') && mine?.token === 'careers-token', "the careers messages' own number, with its own token", mine);
  check(careersWhatsAppApi(env as any)?.token === 'test-token' && careersWhatsAppApi({ ...own, CAREERS_WHATSAPP_ACCESS_TOKEN: '' } as any) === null
    && careersWhatsAppApi({ ...own, CAREERS_WHATSAPP_PHONE_NUMBER_ID: undefined } as any) === null, "without it the demo messages' number; with half of it nothing, never a mix");
  check(careerWelcomeSender({ ...own, CAREERS_WHATSAPP_ACCESS_TOKEN: '', CAREERS_WELCOME_TEMPLATE: 'x' } as any) === null, 'and then the welcomes wait');

  const calls: any[] = [];
  const saved = process.env.AUTOMATION_TEST_RECIPIENTS;
  delete process.env.AUTOMATION_TEST_RECIPIENTS;
  const sender = new CareerWelcomeApiSender({ url: 'https://api.example.test/api/meta/v19.0/123/messages', token: 'test-token' }, 'careers_welcome_test',
    async (url, init) => (calls.push({ url, init }), new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 })));
  const out = await sender.send(job());
  const body = JSON.parse(calls[0].init.body);
  check(out.outcome === 'ACCEPTED' && out.ref === 'wamid.1' && calls[0].init.headers.authorization === 'Bearer test-token', 'a message id: accepted', out);
  check(body.to === '919820000123' && body.template.name === 'careers_welcome_test' && body.template.language.code === 'en'
    && JSON.stringify(body.template.components.map((c: any) => [c.type, c.parameters.map((x: any) => x.text)])) === JSON.stringify([['body', ['Priya', CAREER_WELCOME_HR_NAME, CAREER_WELCOME_TAIL]]]),
    "the named template with its three variables in order; the buttons' fixed addresses need none", body);
  check((await sender.send(job({ to: '+911234567890' }))).outcome === 'FAILED' && calls.length === 1, 'the API too: a number that is not an Indian mobile is never sent');
  process.env.AUTOMATION_TEST_RECIPIENTS = '9000000000';
  check((await sender.send(job())).outcome === 'SKIPPED' && calls.length === 1, 'the API too: AUTOMATION_TEST_RECIPIENTS limits who receives it');
  if (saved === undefined) delete process.env.AUTOMATION_TEST_RECIPIENTS; else process.env.AUTOMATION_TEST_RECIPIENTS = saved;
}

// ---------------------------------------------------------------- the partner welcome
{
  const keep = ['PARTNER_WELCOME_TEMPLATE', 'AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP', 'AUTOMATION_TEST_RECIPIENTS', 'CRM_ENVIRONMENT'].map(k => [k, process.env[k]] as const);
  for (const [k] of keep) delete process.env[k];
  const calls: any[] = [];
  const api = { url: 'https://api.example.test/123/messages', token: 'test-token' };
  const send = (name = 'asha rao') => partnerWelcomeQuietly({ id: 'p-1', name, mobile: '9820000123' }, api, async (_u, init) => (calls.push(JSON.parse(String(init.body))), new Response(JSON.stringify({ messages: [{ id: 'wamid.9' }] }), { status: 200 })));
  process.env.AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP = 'live';
  check((await send()) === null && calls.length === 0, 'partner welcome: nothing until PARTNER_WELCOME_TEMPLATE names the approved template');
  process.env.PARTNER_WELCOME_TEMPLATE = 'amuwa_partner_welcome';
  check((await send())?.outcome === 'ACCEPTED' && calls[0].to === '919820000123' && calls[0].template.name === 'amuwa_partner_welcome' && JSON.stringify(calls[0].template.components[0].parameters.map((x: any) => x.text)) === '["Asha"]', 'partner welcome: the template with the first name', calls[0]);
  await send('win-now.example/x');
  check(calls[1].template.components[0].parameters[0].text === 'there', 'partner welcome: a link typed as a name is never sent on');
  process.env.CRM_ENVIRONMENT = 'staging';
  check((await send())?.outcome === 'SKIPPED' && calls.length === 2, 'partner welcome: on the test site only testers');
  process.env.AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP = 'dry_run';
  check((await send()) === null && calls.length === 2, 'partner welcome: only in live mode');
  for (const [k, v] of keep) if (v === undefined) delete process.env[k]; else process.env[k] = v;
}

// ---------------------------------------------------------------- the sign-up
check(candidateRegisterSchema.safeParse({ name: 'Priya Sharma', email: 'priya@example.com', phone: '9820000123', password: 'a-long-password-1' }).success
  && !candidateRegisterSchema.safeParse({ name: 'Priya Sharma', email: 'priya@example.com', phone: '9820000123', password: 'a-long-password-1', whatsappConsent: true }).success
  && !candidateRegisterSchema.safeParse({ name: 'Priya Sharma', email: 'priya@example.com', phone: '9820000123', password: 'a-long-password-1', role: 'ADMIN' }).success,
  'sign-up: no extra field is needed for the welcome, and unknown fields are still refused');
{
  const queued: any[] = [];
  const repo = { createCandidateUser: async () => 'user-1' } as any;
  const record = (async () => undefined) as any;
  const welcome = (async (id: string, name: string, phone: string) => (queued.push({ id, name, phone }), true)) as any;
  process.env.SUPABASE_URL ??= 'https://x.supabase.test';
  process.env.SUPABASE_ANON_KEY ??= 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'service';
  const body = { name: 'Priya Sharma', email: 'priya@example.com', phone: '+91 98200 00123', password: 'a-long-password-1' };
  await registerCandidate({ ...body }, repo, record, welcome);
  check(queued.length === 1 && queued[0].id === 'user-1' && queued[0].phone === '9820000123', 'every sign-up is queued, with the ten-digit number', queued);
  check((await enqueueCareerWelcome('u', 'Priya', '9820000123', { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) } as any)) === false, 'before the migration is run the queue call returns false and never throws');
  check((await enqueueCareerWelcome('u', 'Priya', '9820000123', { rpc: async () => { throw new Error('network'); } } as any)) === false, 'a failing queue call never stops a sign-up');
  let threw = false;
  try { await registerCandidate({ ...body }, repo, record, (async () => false) as any); } catch { threw = true; }
  check(!threw, 'a welcome that could not be queued does not fail the sign-up');
}

console.log(`=== ${passed} CAREERS WELCOME WHATSAPP CHECKS PASSED ===`);
