/**
 * Meeting summaries to the Managing Director by WhatsApp (server/meetings/mdSummaryMessages.ts, migration 20270418000100): the template gets
 * six non-empty parameters in a fixed order, dry run sends nothing, live needs Wabastore and the approved template, "off" claims nothing, and
 * every outcome is recorded as it happened. A stub database and a stub Wabastore stand in: nothing real is sent. There is no e-mail.
 */
import * as md from '../../server/meetings/mdSummaryMessages.js';
import {
  mdWhatsAppMode, mdWhatsAppParameters, mdWhatsAppPayload, runMdSummaryMessages, type MdSummaryJob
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
  id: 'm-1', channel: 'WHATSAPP', attempts: 1, to: '+919876543210', recipientName: 'Arjun Mehta', kind: 'SUBMITTED', revision: 1, changeNote: null,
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

// ---------------------------------------------------------------- the WhatsApp template
check(!('renderMdSummaryEmail' in md), 'there is no summary e-mail any more');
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
check(!meetingSummaryMdSettingsSchema.safeParse({ whatsappEnabled: true, templateName: null, templateLanguage: 'en', templateApproved: true }).success
      && !meetingSummaryMdSettingsSchema.safeParse({ whatsappEnabled: true, templateName: 'Bad Name', templateLanguage: 'en', templateApproved: false }).success
      && meetingSummaryMdSettingsSchema.safeParse({ whatsappEnabled: false, templateName: 'meeting_summary_md', templateLanguage: 'en_US', templateApproved: true }).success,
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
const neverWa = { send: async () => { throw new Error('must not send WhatsApp'); } };
const wa = job({ id: 'w-1' });
{
  const s = stubDb([[job(), wa]]);
  const r = await runMdSummaryMessages({ db: s.db, whatsappMode: 'dry_run', whatsapp: neverWa });
  check(r.dryRun === 2 && s.finished.every(f => f.p_outcome === 'DRY_RUN') && s.claims[0].p_mode === 'dry_run', 'dry run: recorded, nothing sent', r);
  check(!s.finished.some(f => /9876543210/.test(f.p_detail)), 'the dry-run note masks the number');
}
{
  const sent: MdSummaryJob[] = [];
  const s = stubDb([[wa]]);
  const r = await runMdSummaryMessages({ db: s.db, whatsappMode: 'live',
    whatsapp: { send: async j => { sent.push(j); return { outcome: 'ACCEPTED', detail: 'accepted', code: 202, ref: 'wamid.1' }; } } });
  check(r.sent === 1 && sent.length === 1 && s.claims[0].p_mode === 'live', 'live: the WhatsApp is sent', r);
  check(s.finished[0].p_outcome === 'SENT' && s.finished[0].p_ref === 'wamid.1', 'Wabastore\'s acceptance is recorded as sent, with its reference');
}
{
  const s = stubDb([[{ ...wa, template: { name: 'meeting_summary_md', language: 'en', approved: false } }]]);
  await runMdSummaryMessages({ db: s.db, whatsappMode: 'live', whatsapp: neverWa });
  check(s.finished[0].p_outcome === 'SKIPPED' && /not approved/.test(s.finished[0].p_detail), 'live without the approved template is not sent');
}
{
  const s = stubDb([[wa]]);
  await runMdSummaryMessages({ db: s.db, whatsappMode: 'live', whatsapp: null });
  check(s.finished[0].p_outcome === 'SKIPPED' && /Wabastore is not connected/.test(s.finished[0].p_detail), 'without Wabastore nothing is sent, and it says why');
}
{
  const s = stubDb([[job(), wa]]);
  let n = 0;
  await runMdSummaryMessages({ db: s.db, whatsappMode: 'live', whatsapp: { send: async () => {
    if (n++ === 0) return { outcome: 'RETRY', detail: 'Wabastore is busy' };
    throw new Error('socket closed');
  } } });
  check(s.finished.length === 2 && s.finished.every(f => f.p_outcome === 'RETRY'), 'a busy provider or a crash is retried later, not lost');
}
{
  const s = stubDb([[wa]]);
  const r = await runMdSummaryMessages({ db: s.db, whatsappMode: 'off', whatsapp: neverWa });
  check(s.claims.length === 0 && r.claimed === 0 && /switched off/.test(r.note ?? ''), 'switched off on the server: nothing is even claimed (the messages wait)');
}
{
  const db: any = { rpc: async () => ({ data: null, error: { message: 'Could not find the function public.mms_md_claim(p_limit, p_mode)' } }) };
  const r = await runMdSummaryMessages({ db, whatsappMode: 'dry_run' });
  check(!r.error && /20270418000100/.test(r.note ?? ''), 'before the migration is run: nothing to do, no error');
}

console.log(`=== MEETING SUMMARY TO THE MANAGING DIRECTOR UNIT CHECKS PASSED (${passed}) ===`);
