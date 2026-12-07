/**
 * Meeting summaries to the Managing Director by e-mail and WhatsApp (server/meetings/mdSummaryMessages.ts, migration 20270418000100):
 * the e-mail carries the whole summary (escaped), the WhatsApp template gets six non-empty parameters in a fixed order, dry run sends
 * nothing, live WhatsApp needs Wabastore and the approved template, and every outcome is recorded as it happened. A stub database, a stub
 * e-mail sender and a stub Wabastore stand in: nothing real is sent.
 */
import { liveChannels, automationSettings, type AutomationSettings } from '../../server/automations/config.js';
import {
  mdWhatsAppMode, mdWhatsAppParameters, mdWhatsAppPayload, renderMdSummaryEmail, runMdSummaryMessages, type MdSummaryJob
} from '../../server/meetings/mdSummaryMessages.js';
import { meetingSummaryMdSettingsSchema } from '../../shared/validation.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const job = (over: Partial<MdSummaryJob> = {}): MdSummaryJob => ({
  id: 'm-1', channel: 'EMAIL', attempts: 1, to: 'md@example.com', recipientName: 'Arjun Mehta', kind: 'SUBMITTED', revision: 1, changeNote: null,
  submittedAt: '2026-12-07T06:00:00Z',
  writer: { name: 'Priya Shah', designation: 'Sales Team Lead', department: 'Wabastore' },
  meeting: { id: 'mt-1', reference: 'MTG-000058', title: 'Weekly <sales> review', kind: 'MEETING', startsAt: '2026-12-07T05:00:00Z', endsAt: '2026-12-07T05:30:00Z' },
  summary: {
    executiveSummary: 'Reviewed the pipeline & agreed a daily check.',
    discussionPoints: ['Lead conversion', 'Follow-ups'],
    decisions: [{ title: 'Daily lead review', description: 'Every morning', status: 'APPROVED', decidedByName: 'Priya Shah' }],
    actions: [{ title: 'Call pending leads', assigneeName: 'Ravi Joshi', dueDate: '2026-12-10', priority: 'HIGH' }],
    blockers: [{ category: 'CEO_DECISION', description: 'Budget for two callers', needsCeoAttention: true }],
    nextSteps: 'Track for two weeks.',
    attended: ['Priya Shah', 'Ravi Joshi']
  },
  template: { name: 'meeting_summary_md', language: 'en', approved: true },
  ...over
});

// ---------------------------------------------------------------- the e-mail
{
  const m = renderMdSummaryEmail(job());
  check(m.subject === 'Meeting summary: Weekly <sales> review', 'the subject names the meeting', m.subject);
  check(m.html.includes('Weekly &lt;sales&gt; review') && !m.html.includes('<sales>') && m.html.includes('pipeline &amp; agreed'), 'what people typed is escaped');
  check(['Dear Arjun Mehta', 'Priya Shah (Sales Team Lead, Wabastore) submitted the summary', 'MTG-000058', 'Executive summary', 'Lead conversion',
         'Daily lead review', 'Call pending leads', 'Ravi Joshi', 'Needs your attention', 'Budget for two callers', 'Track for two weeks.',
         '1 decision(s), 1 action item(s), 1 blocker(s)'].every(s => m.html.includes(s)),
    'the whole summary is in the e-mail: writer, decisions, actions with owners, blockers, next steps');
  check(m.text.includes('Decisions') && m.text.includes('- Call pending leads (Ravi Joshi, due') && m.text.includes('Meeting reports'), 'with a plain-text version');
  const r = renderMdSummaryEmail(job({ kind: 'REVISED', revision: 2, changeNote: 'Due date moved.' }));
  check(r.subject.startsWith('Meeting summary amended') && r.html.includes('amended the summary (revision 2)') && r.html.includes('Due date moved.'),
    'an amendment says so, with what changed');
  const e = renderMdSummaryEmail(job({ summary: { noDecisions: true, noBlockers: true } }));
  check(e.html.includes('No decisions were taken.') && e.html.includes('No blockers.') && !e.html.includes('Action items'), 'an empty summary reads cleanly');
}

// ---------------------------------------------------------------- the WhatsApp template
{
  const p = mdWhatsAppParameters(job({ channel: 'WHATSAPP', to: '+919876543210' }));
  check(p.length === 6 && p[0] === 'Arjun Mehta' && p[1] === 'Priya Shah (Sales Team Lead, Wabastore)' && p[2] === 'submitted'
        && p[3] === 'Weekly <sales> review' && /7 Dec,? 2026/.test(p[4]) && p[5] === '1 decision(s), 1 action item(s), 1 blocker(s)',
    'six parameters in the template order', p);
  const q = mdWhatsAppParameters(job({ kind: 'REVISED', recipientName: null, writer: { name: null, designation: null, department: null }, summary: {} }));
  check(q.every(x => x.trim().length > 0) && q[2] === 'amended' && q[0] === 'Sir', 'never an empty parameter (WhatsApp refuses one)', q);
  const t = mdWhatsAppParameters(job({ meeting: { ...job().meeting, title: 'Line one\nLine two' } }));
  check(!t[3].includes('\n'), 'no line breaks in a parameter');
  const pay = mdWhatsAppPayload(job({ channel: 'WHATSAPP', to: '+919876543210' }));
  check(pay.to === '+919876543210' && pay.template === 'meeting_summary_md' && pay.reference === 'md-summary:m-1' && (pay.parameters as string[]).length === 6,
    'the request carries the number, the template and a reference');
}

// ---------------------------------------------------------------- modes and settings
check(mdWhatsAppMode({} as any) === 'dry_run' && mdWhatsAppMode({ AUTOMATION_MODE: 'live' } as any) === 'live'
      && mdWhatsAppMode({ AUTOMATION_MODE: 'live', AUTOMATION_MODE_MD_SUMMARY_WHATSAPP: 'off' } as any) === 'off'
      && mdWhatsAppMode({ AUTOMATION_MODE_MD_SUMMARY_WHATSAPP: 'yes' } as any) === 'dry_run',
  'WhatsApp is a dry run by default; its own switch wins; an unknown value is never live');
check(!meetingSummaryMdSettingsSchema.safeParse({ emailEnabled: true, whatsappEnabled: true, templateName: null, templateLanguage: 'en', templateApproved: true }).success
      && !meetingSummaryMdSettingsSchema.safeParse({ emailEnabled: true, whatsappEnabled: true, templateName: 'Bad Name', templateLanguage: 'en', templateApproved: false }).success
      && meetingSummaryMdSettingsSchema.safeParse({ emailEnabled: true, whatsappEnabled: false, templateName: 'meeting_summary_md', templateLanguage: 'en_US', templateApproved: true }).success,
  'the settings form: a Wabastore template name, and "approved" needs one');

// ---------------------------------------------------------------- the driver
function stubDb(batches: MdSummaryJob[][]) {
  const finished: any[] = [];
  const claims: any[] = [];
  const db: any = {
    rpc: async (fn: string, args: any) => {
      if (fn === 'mms_md_claim') { claims.push(args); return { data: batches.shift() ?? [], error: null }; }
      if (fn === 'mms_md_finish') { finished.push(args); return { data: { status: args.p_outcome }, error: null }; }
      return { data: null, error: { message: 'unexpected ' + fn } };
    }
  };
  return { db, finished, claims };
}
const baseSettings = automationSettings();
const dry: AutomationSettings = { ...baseSettings, mode: 'dry_run' };
Object.assign(process.env, { EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 'test-key-not-real', EMAIL_FROM: 'Amuwa CRM <crm@example.com>' });
const live: AutomationSettings = { ...automationSettings(), mode: 'live', testRecipients: null };
check(liveChannels(live).includes('EMAIL'), 'the live test settings have an e-mail provider');
const neverEmail = async () => { throw new Error('must not e-mail'); };
const neverWa = { send: async () => { throw new Error('must not send WhatsApp'); } };
const wa = job({ id: 'w-1', channel: 'WHATSAPP', to: '+919876543210' });
{
  const s = stubDb([[job(), wa]]);
  const r = await runMdSummaryMessages({ db: s.db, settings: dry, whatsappMode: 'dry_run', email: neverEmail, whatsapp: neverWa });
  check(r.dryRun === 2 && s.finished.every(f => f.p_outcome === 'DRY_RUN') && s.claims[0].p_mode === 'dry_run', 'dry run: both recorded, nothing sent', r);
  check(!s.finished.some(f => /9876543210|md@example\.com/.test(f.p_detail)), 'the dry-run note masks the address and the number');
}
{
  const sent: MdSummaryJob[] = [];
  const s = stubDb([[job(), wa]]);
  const r = await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'live', email: async j => { sent.push(j); return { outcome: 'SENT', detail: 'ok', ref: 'e-1' }; },
    whatsapp: { send: async j => { sent.push(j); return { outcome: 'ACCEPTED', detail: 'accepted', code: 202, ref: 'wamid.1' }; } } });
  check(r.sent === 2 && sent.length === 2 && s.claims[0].p_mode === 'live', 'live: the e-mail and the WhatsApp are sent', r);
  check(s.finished.find(f => f.p_id === 'w-1')?.p_outcome === 'SENT' && s.finished.find(f => f.p_id === 'w-1')?.p_ref === 'wamid.1', 'Wabastore\'s acceptance is recorded as sent, with its reference');
}
{
  const s = stubDb([[{ ...wa, template: { name: 'meeting_summary_md', language: 'en', approved: false } }]]);
  await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'live', email: neverEmail, whatsapp: neverWa });
  check(s.finished[0].p_outcome === 'SKIPPED' && /not approved/.test(s.finished[0].p_detail), 'live WhatsApp without the approved template is not sent');
}
{
  const s = stubDb([[wa]]);
  await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'live', email: neverEmail, whatsapp: null });
  check(s.finished[0].p_outcome === 'SKIPPED' && /Wabastore is not connected/.test(s.finished[0].p_detail), 'without Wabastore nothing is sent, and it says why');
}
{
  const s = stubDb([[job(), wa]]);
  await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'live', email: async () => ({ outcome: 'RETRY', detail: 'Provider busy' }),
    whatsapp: { send: async () => { throw new Error('socket closed'); } } });
  check(s.finished.every(f => f.p_outcome === 'RETRY'), 'a busy provider or a crash is retried later, not lost');
}
{
  const s = stubDb([[job({ to: 'not-an-address' })]]);
  await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'live', email: neverEmail, whatsapp: neverWa });
  check(s.finished[0].p_outcome === 'SKIPPED', 'an invalid e-mail address is not sent');
}
{
  const s = stubDb([[wa]]);
  await runMdSummaryMessages({ db: s.db, settings: live, whatsappMode: 'off', email: neverEmail, whatsapp: neverWa });
  check(s.finished[0].p_outcome === 'SKIPPED' && s.claims[0].p_mode === 'dry_run', 'WhatsApp switched off on the server: not sent');
}
{
  const db: any = { rpc: async () => ({ data: null, error: { message: 'Could not find the function public.mms_md_claim(p_limit, p_mode)' } }) };
  const r = await runMdSummaryMessages({ db, settings: dry, whatsappMode: 'dry_run' });
  check(!r.error && /20270418000100/.test(r.note ?? ''), 'before the migration is run: nothing to do, no error');
}

console.log(`=== MEETING SUMMARY TO THE MANAGING DIRECTOR UNIT CHECKS PASSED (${passed}) ===`);
