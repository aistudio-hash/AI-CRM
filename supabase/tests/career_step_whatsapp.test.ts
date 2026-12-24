/** Careers WhatsApp for every step (server/careers/stepWhatsapp.ts): only approved templates are asked for, each gets its variables in order and never an empty
 *  one, a dry run sends nothing, each outcome is recorded, and only numbers that may receive a message do. Nothing real is sent. */
import { approvedStepTemplates, CAREER_STEP_TEMPLATES, CareerStepSender, runCareerStepWhatsApp, type CareerStepJob } from '../../server/careers/stepWhatsapp.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const job = (over: Partial<CareerStepJob> = {}): CareerStepJob => ({ id: 's-1', attempts: 1, template: 'amuwa_application_update', to: '+919820000123', name: 'Priya Sharma', role: 'Telecaller', at: null, ...over });

check(approvedStepTemplates({} as any).length === 0, 'nothing is switched on by default');
check(JSON.stringify(approvedStepTemplates({ CAREERS_WHATSAPP_TEMPLATES: ' amuwa_test_ready , unknown,amuwa_partner_update' } as any)) === JSON.stringify(['amuwa_test_ready', 'amuwa_partner_update'])
  && approvedStepTemplates({ CAREERS_WHATSAPP_TEMPLATES: 'all' } as any).length === 7, 'only named templates the CRM knows, or all seven');
const params = (o: Partial<CareerStepJob>) => { const j = job(o); return CAREER_STEP_TEMPLATES[j.template](j); };
check(JSON.stringify(params({})) === JSON.stringify(['Priya', 'Telecaller']), 'first name and job title');
check(JSON.stringify(params({ template: 'amuwa_call_scheduled', at: '2026-12-28T06:00:00Z' })) === JSON.stringify(['Priya', 'Telecaller', 'Mon 28 Dec, 11:30 AM']), 'a planned call names the day and time in India', params({ template: 'amuwa_call_scheduled', at: '2026-12-28T06:00:00Z' }));
check(JSON.stringify(params({ template: 'amuwa_partner_enquiry', name: 'asha' })) === JSON.stringify(['Asha']), 'a partner message has the first name only');
for (const t of Object.keys(CAREER_STEP_TEMPLATES)) check(CAREER_STEP_TEMPLATES[t](job({ template: t, name: 'www.x.y/<b>', role: ' ', at: 'nonsense' })).every(v => v.trim() && !/[<>/\n]/.test(v)), `${t}: no variable is empty or carries a link or markup`);

const saved = { ...process.env };
delete process.env.AUTOMATION_TEST_RECIPIENTS; delete process.env.CRM_ENVIRONMENT;
const calls: any[] = [];
const sender = new CareerStepSender({ url: 'https://api.example.test/123/messages', token: 'test-token' }, async (url, init) => (calls.push(JSON.parse(String(init.body))), new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 })));
const ok = await sender.send(job());
check(ok.outcome === 'ACCEPTED' && calls[0].to === '919820000123' && calls[0].template.name === 'amuwa_application_update' && calls[0].template.components[0].parameters.length === 2, 'the approved template goes to the number', calls[0]);
check((await sender.send(job({ to: '+911234567890' }))).outcome === 'FAILED' && calls.length === 1, 'a number that is not an Indian mobile is never sent');
process.env.AUTOMATION_TEST_RECIPIENTS = '9000000000';
check((await sender.send(job())).outcome === 'SKIPPED' && calls.length === 1, 'with a testers\' list, only testers');
delete process.env.AUTOMATION_TEST_RECIPIENTS; process.env.CRM_ENVIRONMENT = 'staging';
check((await sender.send(job())).outcome === 'SKIPPED' && calls.length === 1, 'on the test site, only testers');
for (const k of ['AUTOMATION_TEST_RECIPIENTS', 'CRM_ENVIRONMENT']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];

function stub(jobs: CareerStepJob[], claimError?: any) {
  const claims: any[] = [], done: any[] = [];
  const db: any = { rpc: async (fn: string, a: any) => fn === 'career_step_whatsapp_claim' ? (claims.push(a), { data: claimError ? null : jobs, error: claimError ?? null }) : (done.push(a), { data: a.p_outcome, error: null }) };
  return { db, claims, done };
}
const never = { send: async () => { throw new Error('must not send'); } };
let s = stub([job()]);
await runCareerStepWhatsApp({ db: s.db, mode: 'live', sender: never, templates: [] });
check(s.claims.length === 0, 'no approved template: nothing is claimed');
await runCareerStepWhatsApp({ db: s.db, mode: 'dry_run', sender: never, templates: ['amuwa_application_update'] });
check(s.done[0].p_outcome === 'DRY_RUN' && s.claims[0].p_templates[0] === 'amuwa_application_update', 'dry run: recorded, nothing sent');
s = stub([job({ id: 'a' }), job({ id: 'b' })]);
const r = await runCareerStepWhatsApp({ db: s.db, mode: 'live', templates: ['amuwa_application_update'], sender: { send: async j => { if (j.id === 'b') throw new TypeError('x'); return { outcome: 'ACCEPTED', detail: 'ok', ref: 'wamid.2' }; } } });
check(r.sent === 1 && s.done.find(x => x.p_id === 'a').p_ref === 'wamid.2' && s.done.find(x => x.p_id === 'b').p_outcome === 'RETRY', 'each outcome is recorded; a sender that throws is tried again', r);
s = stub([], { code: 'PGRST202', message: 'Could not find the function' });
const old = await runCareerStepWhatsApp({ db: s.db, mode: 'live', templates: ['amuwa_application_update'], sender: never });
check(!old.error && /not run/.test(old.note ?? ''), 'before the migration is run: a note, no error');
console.log(`=== ${passed} CAREERS STEP WHATSAPP CHECKS PASSED ===`);
