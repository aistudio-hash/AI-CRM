import type { SupabaseClient } from '@supabase/supabase-js';
import { WabastoreClient, wabastoreConfig, type MessageOutcome, type WabastoreFetch } from '../automations/subscriptionMessages.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';

/**
 * Each submitted or amended meeting summary, to the Managing Director by WhatsApp (a short notice), as well as in the bell (migration
 * 20270418000100, docs/MEETING_SUMMARIES.md). The database queues one message per revision and Managing Director and hands over what is due
 * (mms_md_claim); this sends it and records the answer (mms_md_finish). No e-mail (the owner asked for WhatsApp only).
 *
 * AUTOMATION_MODE_MD_SUMMARY_WHATSAPP (else AUTOMATION_MODE): sent through Wabastore only when it is "live", Wabastore is connected and the
 * template is marked approved in the settings; otherwise a dry run is recorded.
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
  channel: 'WHATSAPP';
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

/** "Mon, 7 Dec 2026, 10:30 am" in India time. */
export function meetingWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

const writerLine = (j: MdSummaryJob) => {
  const extra = [j.writer.designation, j.writer.department].filter(Boolean).join(', ');
  return `${j.writer.name || 'A colleague'}${extra ? ` (${extra})` : ''}`;
};
const counts = (c: MdSummaryContent) =>
  `${c.decisions?.length ?? 0} decision(s), ${c.actions?.length ?? 0} action item(s), ${c.blockers?.length ?? 0} blocker(s)`;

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
  whatsapp?: { send(j: MdSummaryJob): Promise<MessageOutcome> } | null;
  whatsappMode?: MdSummaryMode;
}

export function mdWhatsAppSender(doFetch?: WabastoreFetch, env: NodeJS.ProcessEnv = process.env): { send(j: MdSummaryJob): Promise<MessageOutcome> } | null {
  const cfg = wabastoreConfig(env);
  if (!cfg.webhookUrl) return null;
  const client = new WabastoreClient(cfg, doFetch);
  return { send: j => client.post(j.to, mdWhatsAppPayload(j)) };
}

const mask = (to: string) => `${to.slice(0, 5)}XXXXXX${to.slice(-4)}`;

async function sendOne(j: MdSummaryJob, mode: MdSummaryMode, whatsapp: MdSummaryDeps['whatsapp']): Promise<Outcome> {
  if (mode === 'off') return { outcome: 'SKIPPED', detail: 'WhatsApp is switched off on the server.' };
  if (mode !== 'live') return { outcome: 'DRY_RUN', detail: `Dry run - not sent: summary WhatsApp to ${mask(j.to)}` };
  if (!whatsapp) return { outcome: 'SKIPPED', detail: 'Wabastore is not connected on the server (WABASTORE_WEBHOOK_URL).' };
  if (!j.template.approved || !j.template.name) return { outcome: 'SKIPPED', detail: 'The WhatsApp template is not approved, so nothing was sent.' };
  const r = await whatsapp.send(j);
  return { outcome: r.outcome === 'ACCEPTED' ? 'SENT' : r.outcome, detail: r.detail, code: r.code ?? null, ref: r.ref ?? null };
}

/** Claim and send due messages. Never throws (it also runs right after a summary is submitted, next to the user's request). */
export async function runMdSummaryMessages(opts: MdSummaryDeps & { limit?: number; budgetMs?: number } = {}): Promise<MdSummaryRunSummary> {
  const out: MdSummaryRunSummary = { claimed: 0, sent: 0, dryRun: 0, retrying: 0, failed: 0, skipped: 0 };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const db = opts.db ?? getServiceClient();
  const whatsappMode = opts.whatsappMode ?? mdWhatsAppMode();
  // switched off on the server: nothing is claimed, the messages wait
  if (whatsappMode === 'off') return { ...out, note: 'WhatsApp for meeting summaries is switched off on the server (AUTOMATION_MODE_MD_SUMMARY_WHATSAPP=off).' };
  const claimMode = whatsappMode === 'live' ? 'live' : 'dry_run';
  const whatsapp = opts.whatsapp === undefined ? mdWhatsAppSender() : opts.whatsapp;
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
        try {
          r = await sendOne(j, whatsappMode, whatsapp);
        } catch (err) {
          r = { outcome: 'RETRY', detail: `Could not send the message (${(err as Error).name || 'error'}).` };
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
