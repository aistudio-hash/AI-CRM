import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings, clientEmailSettings, type AutomationSettings } from '../automations/config.js';
import { sendEmail } from '../automations/providers.js';
import { WabastoreClient, wabastoreConfig, type MessageOutcome, type WabastoreFetch } from '../automations/subscriptionMessages.js';
import type { RenderedEmail } from '../automations/templates.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { sendBlocker } from '../invoices/mailer.js';

/**
 * Each submitted or amended meeting summary, to the Managing Director by e-mail (the whole summary) and WhatsApp (a short notice), as well
 * as in the bell (migration 20270418000100, docs/MEETING_SUMMARIES.md). The database queues one message per revision, Managing Director and
 * channel and hands over what is due (mms_md_claim); this sends it and records the answer (mms_md_finish).
 *
 * E-mail follows AUTOMATION_MODE like every other meeting e-mail: sent only when it is "live" (else a dry run is recorded), through the
 * configured provider, with the test environment's recipient guard. WhatsApp follows AUTOMATION_MODE_MD_SUMMARY_WHATSAPP (else
 * AUTOMATION_MODE): sent through Wabastore only when it is "live", Wabastore is connected and the template is marked approved in the settings.
 */
export type MdSummaryMode = 'off' | 'dry_run' | 'live';

export function mdWhatsAppMode(env: NodeJS.ProcessEnv = process.env): MdSummaryMode {
  const v = (env.AUTOMATION_MODE_MD_SUMMARY_WHATSAPP || env.AUTOMATION_MODE || 'dry_run').trim().toLowerCase();
  return v === 'live' || v === 'off' ? v : 'dry_run';
}

interface SummaryPerson { name?: string | null }
export interface MdSummaryContent {
  purposeNote?: string | null;
  executiveSummary?: string | null;
  discussionPoints?: string[] | string | null;
  noDecisions?: boolean;
  noBlockers?: boolean;
  nextSteps?: string | null;
  followUp?: { required?: boolean; date?: string | null; outcome?: string | null } | null;
  decisions?: { title: string; description?: string | null; department?: string | null; team?: string | null; decidedByName?: string | null; status?: string | null }[];
  actions?: { title: string; description?: string | null; assigneeName?: string | null; dueDate?: string | null; priority?: string | null; status?: string | null }[];
  blockers?: { category?: string | null; description: string; needsCeoAttention?: boolean }[];
  attended?: string[];
  submittedBy?: string | null;
}

/** One message the database handed over. */
export interface MdSummaryJob {
  id: string;
  channel: 'EMAIL' | 'WHATSAPP';
  attempts: number;
  to: string;
  recipientName: string | null;
  kind: 'SUBMITTED' | 'REVISED';
  revision: number;
  changeNote: string | null;
  submittedAt: string;
  writer: { name: string | null; designation: string | null; department: string | null } & SummaryPerson;
  meeting: { id: string; reference: string | null; title: string; kind: string | null; startsAt: string; endsAt: string };
  summary: MdSummaryContent;
  template: { name: string | null; language: string; approved: boolean };
}

export interface MdSummaryRunSummary { claimed: number; sent: number; dryRun: number; retrying: number; failed: number; skipped: number; note?: string; error?: string }

const appUrl = () => automationSettings().appUrl ?? 'https://crm.amuwacorporation.com';
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl = (s: unknown) => esc(s).replace(/\r?\n/g, '<br>');
const points = (v: MdSummaryContent['discussionPoints']): string[] =>
  (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x ?? '').trim()).filter(Boolean);
const words = (s: string | null | undefined) => (s ?? '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase());

/** "Mon, 7 Dec 2026, 10:30 am" in India time. */
export function meetingWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

function dateOnly(s: string | null | undefined): string {
  if (!s) return '';
  const d = new Date(`${s.slice(0, 10)}T00:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? s : new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

const writerLine = (j: MdSummaryJob) => {
  const extra = [j.writer.designation, j.writer.department].filter(Boolean).join(', ');
  return `${j.writer.name || 'A colleague'}${extra ? ` (${extra})` : ''}`;
};
const counts = (c: MdSummaryContent) =>
  `${c.decisions?.length ?? 0} decision(s), ${c.actions?.length ?? 0} action item(s), ${c.blockers?.length ?? 0} blocker(s)`;

/** The e-mail: the whole summary as it was submitted (this revision), and where to find it in the CRM. */
export function renderMdSummaryEmail(j: MdSummaryJob): RenderedEmail {
  const c = j.summary ?? {};
  const revised = j.kind === 'REVISED';
  const subject = `${revised ? 'Meeting summary amended' : 'Meeting summary'}: ${j.meeting.title}`.slice(0, 200);
  const section = (title: string, body: string) => body ? `<h3 style="margin:20px 0 6px;font-size:15px;color:#0f172a">${esc(title)}</h3>${body}` : '';
  const para = (s: string | null | undefined) => (s && s.trim() ? `<p style="margin:0 0 8px">${nl(s.trim())}</p>` : '');
  const list = (items: string[]) => items.length ? `<ul style="margin:0;padding-left:20px">${items.map(i => `<li style="margin:0 0 6px">${i}</li>`).join('')}</ul>` : '';

  const decisions = c.decisions?.length
    ? list(c.decisions.map(d => `<b>${esc(d.title)}</b>${d.status ? ` <span style="color:#64748b">(${esc(words(d.status))})</span>` : ''}`
        + (d.description ? `<br>${nl(d.description)}` : '')
        + ([d.department, d.team].filter(Boolean).length ? `<br><span style="color:#64748b">${esc([d.department, d.team].filter(Boolean).join(' · '))}</span>` : '')
        + (d.decidedByName ? `<br><span style="color:#64748b">Decided by ${esc(d.decidedByName)}</span>` : '')))
    : (c.noDecisions ? para('No decisions were taken.') : '');
  const actions = c.actions?.length
    ? list(c.actions.map(a => `<b>${esc(a.title)}</b> &middot; ${esc(a.assigneeName || 'Unassigned')}`
        + (a.dueDate ? ` &middot; due ${esc(dateOnly(a.dueDate))}` : '') + (a.priority ? ` &middot; ${esc(words(a.priority))}` : '')
        + (a.description ? `<br>${nl(a.description)}` : '')))
    : '';
  const blockers = c.blockers?.length
    ? list(c.blockers.map(b => `${b.needsCeoAttention ? '<b style="color:#b91c1c">Needs your attention</b> &middot; ' : ''}${esc(words(b.category || 'OTHER'))}: ${nl(b.description)}`))
    : (c.noBlockers ? para('No blockers.') : '');
  const followUp = c.followUp?.required
    ? para(`Follow-up${c.followUp.date ? ` on ${dateOnly(c.followUp.date)}` : ''}${c.followUp.outcome ? `: ${c.followUp.outcome}` : ''}`)
    : '';

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1e293b;max-width:680px">
<p style="margin:0 0 12px">Dear ${esc(j.recipientName || 'Sir')},</p>
<p style="margin:0 0 12px">${esc(writerLine(j))} ${revised ? `amended the summary (revision ${esc(j.revision)})` : 'submitted the summary'} of the meeting
<b>${esc(j.meeting.title)}</b>${j.meeting.reference ? ` (${esc(j.meeting.reference)})` : ''}, held on ${esc(meetingWhen(j.meeting.startsAt))}.</p>
${revised && j.changeNote ? `<p style="margin:0 0 12px;padding:8px 12px;background:#fef3c7;border-radius:8px"><b>What changed:</b> ${nl(j.changeNote)}</p>` : ''}
<p style="margin:0 0 4px;color:#475569">${esc(counts(c))}${c.attended?.length ? ` &middot; attended by ${esc(c.attended.join(', '))}` : ''}</p>
${section('Purpose', para(c.purposeNote))}
${section('Executive summary', para(c.executiveSummary))}
${section('Discussion', list(points(c.discussionPoints).map(nl)))}
${section('Decisions', decisions)}
${section('Action items', actions)}
${section('Blockers', blockers)}
${section('Next steps', para(c.nextSteps))}
${section('Follow-up', followUp)}
<p style="margin:24px 0 0"><a href="${esc(appUrl())}" style="color:#2563eb">Open the CRM</a> (Meetings &rarr; Meeting reports) to ask for a clarification or mark an item for follow-up.</p>
<p style="margin:16px 0 0;color:#94a3b8;font-size:12px">Amuwa CRM &middot; sent automatically when a meeting summary is submitted or amended.</p>
</div>`;

  const t = (title: string, lines: string[]) => (lines.length ? `\n${title}\n${lines.map(l => `- ${l}`).join('\n')}\n` : '');
  const text = [
    `Dear ${j.recipientName || 'Sir'},`,
    '',
    `${writerLine(j)} ${revised ? `amended the summary (revision ${j.revision})` : 'submitted the summary'} of the meeting "${j.meeting.title}"${j.meeting.reference ? ` (${j.meeting.reference})` : ''}, held on ${meetingWhen(j.meeting.startsAt)}.`,
    revised && j.changeNote ? `What changed: ${j.changeNote}` : '',
    counts(c) + (c.attended?.length ? `; attended by ${c.attended.join(', ')}` : ''),
    c.purposeNote ? `\nPurpose\n${c.purposeNote}` : '',
    c.executiveSummary ? `\nExecutive summary\n${c.executiveSummary}` : '',
    t('Discussion', points(c.discussionPoints)),
    t('Decisions', (c.decisions ?? []).map(d => `${d.title}${d.description ? `: ${d.description}` : ''}`)),
    t('Action items', (c.actions ?? []).map(a => `${a.title} (${a.assigneeName || 'Unassigned'}${a.dueDate ? `, due ${dateOnly(a.dueDate)}` : ''})`)),
    t('Blockers', (c.blockers ?? []).map(b => `${b.needsCeoAttention ? '[Needs your attention] ' : ''}${words(b.category || 'OTHER')}: ${b.description}`)),
    c.nextSteps ? `\nNext steps\n${c.nextSteps}` : '',
    '',
    `Open the CRM (Meetings > Meeting reports): ${appUrl()}`
  ].filter(l => l !== '').join('\n');
  return { subject, html, text };
}

/**
 * The WhatsApp template's parameters, in this order (the template in Wabastore must use them as {{1}} ... {{6}}):
 *   {{1}} the Managing Director's name, {{2}} who wrote it, {{3}} "submitted" or "amended", {{4}} the meeting, {{5}} when it was held,
 *   {{6}} the counts ("2 decision(s), 3 action item(s), 0 blocker(s)").
 * Never empty: WhatsApp refuses a template with an empty parameter.
 */
export function mdWhatsAppParameters(j: MdSummaryJob): string[] {
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/\s{4,}/g, '   ').trim().slice(0, 200) || '-';
  return [
    clean(j.recipientName || 'Sir'),
    clean(writerLine(j)),
    j.kind === 'REVISED' ? 'amended' : 'submitted',
    clean(j.meeting.title),
    clean(meetingWhen(j.meeting.startsAt)),
    clean(counts(j.summary ?? {}))
  ];
}

export function mdWhatsAppPayload(j: MdSummaryJob): Record<string, unknown> {
  const parameters = mdWhatsAppParameters(j);
  return {
    reference: `md-summary:${j.id}`,
    to: j.to,
    template: j.template.name,
    language: j.template.language,
    parameters,
    variables: { mdName: parameters[0], writer: parameters[1], action: parameters[2], meeting: parameters[3], heldOn: parameters[4], counts: parameters[5] }
  };
}

type Outcome = { outcome: 'SENT' | 'DRY_RUN' | 'RETRY' | 'FAILED' | 'SKIPPED'; detail: string; code?: number | null; ref?: string | null };

export interface MdSummaryDeps {
  db?: SupabaseClient;
  email?: (j: MdSummaryJob, s: AutomationSettings) => Promise<Outcome>;
  whatsapp?: { send(j: MdSummaryJob): Promise<MessageOutcome> } | null;
  settings?: AutomationSettings;
  whatsappMode?: MdSummaryMode;
}

async function defaultEmail(j: MdSummaryJob, s: AutomationSettings): Promise<Outcome> {
  const r = await sendEmail(s, { email: j.to, name: j.recipientName || j.to, display: true }, renderMdSummaryEmail(j), undefined,
    { category: 'MEETING', template: 'meeting-summary-md', idempotencyKey: `md-summary:${j.id}` });
  if (r.ok) return { outcome: 'SENT', detail: 'Accepted by the e-mail provider.', ref: r.ref ?? null };
  return { outcome: r.retry ? 'RETRY' : 'FAILED', detail: r.detail || 'The e-mail could not be sent.', code: r.code ?? null };
}

export function mdWhatsAppSender(doFetch?: WabastoreFetch, env: NodeJS.ProcessEnv = process.env): { send(j: MdSummaryJob): Promise<MessageOutcome> } | null {
  const cfg = wabastoreConfig(env);
  if (!cfg.webhookUrl) return null;
  const client = new WabastoreClient(cfg, doFetch);
  return { send: j => client.post(j.to, mdWhatsAppPayload(j)) };
}

const mask = (to: string) => (to.includes('@') ? to.replace(/^(.).*(@.*)$/, '$1***$2') : `${to.slice(0, 5)}XXXXXX${to.slice(-4)}`);

async function sendOne(j: MdSummaryJob, deps: Required<Pick<MdSummaryDeps, 'email' | 'settings' | 'whatsappMode'>> & { whatsapp: MdSummaryDeps['whatsapp'] }): Promise<Outcome> {
  if (j.channel === 'EMAIL') {
    const blocked = sendBlocker(deps.settings, j.to);
    if (blocked) {
      // a dry run is recorded as such; anything else (no provider, not a test recipient) is final for this message
      return deps.settings.mode === 'live' ? { outcome: 'SKIPPED', detail: blocked } : { outcome: 'DRY_RUN', detail: `Dry run - not sent: summary e-mail to ${mask(j.to)}` };
    }
    return deps.email(j, deps.settings);
  }
  if (deps.whatsappMode !== 'live') return { outcome: 'DRY_RUN', detail: `Dry run - not sent: summary WhatsApp to ${mask(j.to)}` };
  if (!deps.whatsapp) return { outcome: 'SKIPPED', detail: 'Wabastore is not connected on the server (WABASTORE_WEBHOOK_URL).' };
  if (!j.template.approved || !j.template.name) return { outcome: 'SKIPPED', detail: 'The WhatsApp template is not approved, so nothing was sent.' };
  const r = await deps.whatsapp.send(j);
  return { outcome: r.outcome === 'ACCEPTED' ? 'SENT' : r.outcome, detail: r.detail, code: r.code ?? null, ref: r.ref ?? null };
}

/** Claim and send due messages. Never throws (it also runs right after a summary is submitted, next to the user's request). */
export async function runMdSummaryMessages(opts: MdSummaryDeps & { limit?: number; budgetMs?: number } = {}): Promise<MdSummaryRunSummary> {
  const out: MdSummaryRunSummary = { claimed: 0, sent: 0, dryRun: 0, retrying: 0, failed: 0, skipped: 0 };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const db = opts.db ?? getServiceClient();
  const whatsappMode = opts.whatsappMode ?? mdWhatsAppMode();
  // "off": WhatsApp is not even claimed (it waits); e-mail is still handled
  const claimMode = whatsappMode === 'live' ? 'live' : 'dry_run';
  const deps = {
    email: opts.email ?? defaultEmail,
    settings: opts.settings ?? clientEmailSettings(automationSettings()),
    whatsappMode,
    whatsapp: opts.whatsapp === undefined ? mdWhatsAppSender() : opts.whatsapp
  };
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const limit = opts.limit ?? 10;
  try {
    while (out.claimed < limit && Date.now() < deadline) {
      const claim = await db.rpc('mms_md_claim', { p_limit: Math.min(5, limit - out.claimed), p_mode: claimMode });
      if (claim.error) {
        // the migration has not been run yet: nothing to send
        if (/mms_md_claim/.test(claim.error.message)) return { ...out, note: 'Migration 20270418000100 has not been run.' };
        throw new Error(`mms_md_claim: ${claim.error.message}`);
      }
      const jobs = (claim.data as MdSummaryJob[]) ?? [];
      if (!jobs.length) break;
      for (const j of jobs) {
        out.claimed += 1;
        let r: Outcome;
        if (j.channel === 'WHATSAPP' && whatsappMode === 'off') r = { outcome: 'SKIPPED', detail: 'WhatsApp is switched off on the server.' };
        else {
          try {
            r = await sendOne(j, deps);
          } catch (err) {
            r = { outcome: 'RETRY', detail: `Could not send the message (${(err as Error).name || 'error'}).` };
          }
        }
        const fin = await db.rpc('mms_md_finish', { p_id: j.id, p_outcome: r.outcome, p_detail: r.detail, p_response_code: r.code ?? null, p_ref: r.ref ?? null });
        if (fin.error) throw new Error(`mms_md_finish: ${fin.error.message}`);
        const status = (fin.data as { status: string }).status;
        if (status === 'SENT') out.sent += 1;
        else if (status === 'DRY_RUN') out.dryRun += 1;
        else if (status === 'RETRY') out.retrying += 1;
        else if (status === 'SKIPPED') out.skipped += 1;
        else out.failed += 1;
      }
    }
  } catch (err) {
    out.error = (err as Error)?.message?.slice(0, 200) ?? 'unknown';
    console.error(JSON.stringify({ level: 'error', msg: 'meeting summary messages to the Managing Director failed', error: out.error }));
  }
  return out;
}

/** Right after a summary is submitted or amended: send its messages now (best effort; the 5-minute run is the safety net and the retry). */
export async function mdSummaryMessagesQuietly(): Promise<void> {
  if (!hasServiceClient()) return;
  await runMdSummaryMessages({ limit: 4, budgetMs: 6_000 }).catch(() => undefined);
}
