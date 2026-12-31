import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import type { MessageOutcome } from '../automations/subscriptionMessages.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { demoDate, demoTime, whatsAppApi, WhatsAppApiSender, type WhatsAppApi } from '../demos/whatsapp.js';
import { guardPhone, skipNonTesterPhone } from '../security/stagingGuard.js';

/**
 * The proposal link by WhatsApp (docs/QUOTATION_CART_AND_PROPOSALS.md). The database decides and records (proposal_whatsapp_* functions: one
 * message per proposal version and number, retries after 10 and 30 minutes, a lost result never repeated); this module only posts what it hands over.
 *
 * It goes to the WhatsApp Automation Builder webhook the onboarding and invoice messages use (QUOTATION_WHATSAPP_WEBHOOK_URL when set, else
 * WHATSAPP_WEBHOOK_URL), as an event with stage_code QUOTATION_PROPOSAL. It never uses the Appointo demo confirmation webhook (`business`).
 * No PDF is attached: the message carries the proposal's web link.
 *
 * QUOTATION_WHATSAPP_TEMPLATE (31 Dec 2026, set for the test site): the link then goes only through the WhatsApp API, with that approved Utility
 * template and its five variables. A refusal is a failure the Business Associate sees; it never falls back to the webhook, whose workflow may use a
 * Marketing template. The answers to a negotiation have their own words, so they keep the webhook.
 *
 * AUTOMATION_MODE_PROPOSAL_WHATSAPP (when not set, AUTOMATION_MODE): off | dry_run (default: decided and logged, nothing sent) | live.
 * On staging only the numbers in AUTOMATION_TEST_RECIPIENTS are ever sent to (guardPhone), so no real client is messaged from the test site.
 */
export type ProposalWhatsAppMode = 'off' | 'dry_run' | 'live';

export function proposalWhatsAppMode(env: NodeJS.ProcessEnv = process.env): ProposalWhatsAppMode {
  const v = (env.AUTOMATION_MODE_PROPOSAL_WHATSAPP || env.AUTOMATION_MODE || 'dry_run').trim().toLowerCase();
  return v === 'live' || v === 'off' ? v : 'dry_run';
}

export function proposalWebhookUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const own = (env.QUOTATION_WHATSAPP_WEBHOOK_URL ?? '').trim();
  if (/^https:\/\/[^\s]+$/i.test(own)) return own;
  return automationSettings().whatsapp.webhookUrl;
}

/** The approved Utility template of the proposal link, or null (the link then goes through the webhook as before). */
export function quotationTemplate(env: NodeJS.ProcessEnv = process.env): { name: string; language: string } | null {
  const name = env.QUOTATION_WHATSAPP_TEMPLATE?.trim();
  return name ? { name, language: env.QUOTATION_WHATSAPP_LANGUAGE?.trim() || 'en' } : null;
}

export function proposalWhatsAppDelivery(env: NodeJS.ProcessEnv = process.env): { mode: ProposalWhatsAppMode; ready: boolean; note: string } {
  const mode = proposalWhatsAppMode(env);
  if (mode === 'off') return { mode, ready: false, note: 'Proposal WhatsApp is switched off on the server. Copy the link and share it yourself.' };
  if (mode === 'dry_run') return { mode, ready: false, note: 'Test mode: the message is prepared and logged but NOT sent. Copy the link to share it.' };
  const t = quotationTemplate(env);
  if (t) return whatsAppApi(env)
    ? { mode, ready: true, note: `The message goes through the WhatsApp API (${t.name}).` }
    : { mode, ready: false, note: 'The WhatsApp API is not connected (WhatsApp_Access_Token). Copy the link to share it.' };
  if (!proposalWebhookUrl(env)) return { mode, ready: false, note: 'No WhatsApp service is connected (WHATSAPP_WEBHOOK_URL). Copy the link to share it.' };
  return { mode, ready: true, note: 'The message goes through the WhatsApp automation.' };
}

export interface ProposalWhatsAppJob {
  id: string;
  attempts: number;
  proposalId: string;
  version: number;
  token: string;
  customerName: string | null;
  businessName: string | null;
  to: string;
  total: number | string | null;
  quotationNo: string | null;
  revision: number | null;
  expiresAt: string | null;
  associateName: string | null;
  associatePhone: string | null;
  /** the answer to a negotiation this message is about (20270607000200); absent for the proposal link itself */
  event?: 'ACCEPT' | 'COUNTER' | 'DECLINE' | null;
  amount?: number | string | null;
}

export const proposalUrl = (token: string) => `${(automationSettings().appUrl ?? 'https://crm.amuwacorporation.com').replace(/\/+$/, '')}/proposal/${token}`;

const rupees = (n: unknown) => `Rs.${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateIn = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

/** What the message says: the proposal link, or the Business Associate's answer to a negotiation. */
function messageText(job: ProposalWhatsAppJob, first: string, url: string): string {
  const by = job.associateName ? ` Your Business Associate: ${job.associateName}${job.associatePhone ? ` (+91 ${job.associatePhone})` : ''}.` : '';
  const quotation = `quotation ${job.quotationNo ?? ''}`.trim();
  if (job.event === 'ACCEPT') return `Hello ${first}, good news: your requested price of ${rupees(job.amount)} for ${quotation} is approved. See the updated quotation and accept it here: ${url}${by}`;
  if (job.event === 'COUNTER') return `Hello ${first}, we have a revised offer of ${rupees(job.amount)} for ${quotation}. See it, accept it or reply here: ${url}${by}`;
  if (job.event === 'DECLINE') return `Hello ${first}, we have replied to your request on ${quotation}. Read the reply here: ${url}${by}`;
  return `Hello ${first}, here is your personalised proposal for ${job.businessName ?? 'your business'} from Amuwa: ${url}${by}`;
}

/** The builder event: the onboarding keys (so the router reads it the same way) plus the proposal. Route on stage_code = QUOTATION_PROPOSAL. */
export function proposalWebhookPayload(job: ProposalWhatsAppJob): Record<string, unknown> {
  const ten = job.to.replace(/\D/g, '').slice(-10);
  const url = proposalUrl(job.token);
  const first = (job.customerName ?? '').trim().split(/\s+/)[0] || 'there';
  return {
    name: job.customerName || 'Customer', email: '', phone: `91${ten}`, department: '', website: '', whatsapp_number: `91${ten}`, number: ten,
    status: 'Quotation Proposal', stage_code: 'QUOTATION_PROPOSAL', source: automationSettings().whatsapp.source, automation: 'Quotation Proposal',
    event_key: `proposal|${job.id}|${job.attempts}`,
    customer_name: job.customerName ?? '', business_name: job.businessName ?? '', proposal_url: url,
    quotation_number: job.quotationNo ?? '', quotation_revision: job.revision ?? 1, quotation_amount: rupees(job.total), valid_until: dateIn(job.expiresAt),
    associate_name: job.associateName ?? '', associate_phone: job.associatePhone ? `91${job.associatePhone}` : '',
    negotiation_event: job.event ?? '', revised_amount: job.amount == null ? '' : rupees(job.amount),
    message: messageText(job, first, url)
  };
}

/** Why this message may not be sent at all, or null. */
function refusal(job: ProposalWhatsAppJob): MessageOutcome | null {
  if (!/^\+91[6-9]\d{9}$/.test(job.to)) return { outcome: 'FAILED', detail: 'The client has no valid Indian mobile number, so nothing was sent.' };
  const s = automationSettings();
  const staging = guardPhone(job.to, s.testRecipients);
  if (!staging.allowed) return { outcome: 'SKIPPED', detail: staging.detail };
  if (skipNonTesterPhone(s.testRecipients, job.to)) return { outcome: 'SKIPPED', detail: 'Not sent: this number is not in AUTOMATION_TEST_RECIPIENTS.' };
  return null;
}

/** The template's variables: {{1}} client name, {{2}} quotation link, {{3}} valid until (date), {{4}} its time, {{5}} Business Associate. */
export function quotationParameters(job: ProposalWhatsAppJob): string[] {
  // the link stops at 00:00 after the last valid day: the client is told 11:59 PM of that day
  const until = new Date(Date.parse(job.expiresAt ?? '') - 1).toISOString();
  return [(job.customerName ?? '').trim() || 'there', proposalUrl(job.token), demoDate(until, 'Asia/Kolkata'), `${demoTime(until, 'Asia/Kolkata')} IST`,
    (job.associateName ?? '').trim() || 'Amuwa Corporation'];
}

export class ProposalTemplateSender extends WhatsAppApiSender {
  constructor(api: WhatsAppApi, private readonly template: { name: string; language: string }, doFetch?: WebhookFetch) { super(api, doFetch); }
  async send(job: ProposalWhatsAppJob): Promise<MessageOutcome> {
    return refusal(job) ?? this.sendTemplate(job.to, this.template.name, this.template.language, quotationParameters(job));
  }
}

/** Who sends: see the note at the top. Null when nothing is connected (the messages then wait). */
export function proposalWhatsAppSender(env: NodeJS.ProcessEnv = process.env, doFetch?: WebhookFetch): Pick<ProposalWebhookSender, 'send'> | null {
  const url = proposalWebhookUrl(env);
  const hook = url ? new ProposalWebhookSender(url, doFetch) : null;
  const template = quotationTemplate(env);
  if (!template) return hook;
  const api = whatsAppApi(env);
  const link = api ? new ProposalTemplateSender(api, template, doFetch) : null;
  return {
    async send(job) {
      if (job.event) return hook ? hook.send(job) : { outcome: 'SKIPPED', detail: 'Not sent: no WhatsApp message is set up for answers to a negotiation. The client sees the answer on the quotation page.' };
      return link ? link.send(job) : { outcome: 'FAILED', detail: 'The WhatsApp API is not connected (WhatsApp_Access_Token). Nothing was sent.' };
    }
  };
}

export type WebhookFetch = (url: string, init: RequestInit) => Promise<Response>;

/** 2xx accepted; 408 / 429 / 5xx / timeout / no answer: retried; other 4xx: failed. The reply may echo the message: only its status is kept. */
export class ProposalWebhookSender {
  constructor(private readonly url: string, private readonly doFetch: WebhookFetch = (u, i) => fetch(u, i), private readonly timeoutMs = 10_000) {}
  async send(job: ProposalWhatsAppJob): Promise<MessageOutcome> {
    const refused = refusal(job);
    if (refused) return refused;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.doFetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': `proposal-whatsapp:${job.id}` },
        body: JSON.stringify(proposalWebhookPayload(job)),
        signal: ctl.signal
      });
      await res.text().catch(() => '');
      if (res.status >= 200 && res.status < 300) return { outcome: 'ACCEPTED', detail: `The WhatsApp automation accepted the message (HTTP ${res.status}).`, code: res.status, ref: `proposal-whatsapp:${job.id}` };
      if (res.status === 408 || res.status === 429 || res.status >= 500) return { outcome: 'RETRY', detail: `The WhatsApp automation is busy or unavailable (HTTP ${res.status}). It will be tried again.`, code: res.status };
      return { outcome: 'FAILED', detail: `The WhatsApp automation refused the message (HTTP ${res.status}).`, code: res.status };
    } catch (err) {
      return { outcome: 'RETRY', detail: (err as Error)?.name === 'AbortError' ? 'The WhatsApp automation did not answer in time.' : 'Could not reach the WhatsApp automation.' };
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface ProposalWhatsAppSummary { mode: ProposalWhatsAppMode; claimed: number; dryRun: number; accepted: number; retrying: number; failed: number; skipped: number; note?: string; error?: string }

/** Claims and sends due messages. Never throws (it runs inside a request and the scheduled run). */
export async function runProposalWhatsApp(opts: { db?: SupabaseClient; sender?: Pick<ProposalWebhookSender, 'send'> | null; mode?: ProposalWhatsAppMode; limit?: number } = {}): Promise<ProposalWhatsAppSummary> {
  const mode = opts.mode ?? proposalWhatsAppMode();
  const out: ProposalWhatsAppSummary = { mode, claimed: 0, dryRun: 0, accepted: 0, retrying: 0, failed: 0, skipped: 0 };
  if (mode === 'off') return { ...out, note: 'Proposal WhatsApp is switched off.' };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const sender = opts.sender === undefined ? proposalWhatsAppSender() : opts.sender;
  if (mode === 'live' && !sender) return { ...out, mode: 'off', note: 'No WhatsApp service is connected (WHATSAPP_WEBHOOK_URL). Nothing was sent.' };
  const db = opts.db ?? getServiceClient();
  try {
    const limit = opts.limit ?? 10;
    while (out.claimed < limit) {
      const claim = await db.rpc('proposal_whatsapp_claim', { p_limit: Math.min(5, limit - out.claimed), p_mode: mode });
      if (claim.error) {
        if (/proposal_whatsapp_claim/.test(claim.error.message)) return { ...out, note: 'Proposals are not set up on the database yet.' };
        throw new Error(`proposal_whatsapp_claim: ${claim.error.message}`);
      }
      const jobs = (claim.data as ProposalWhatsAppJob[]) ?? [];
      if (jobs.length === 0) break;
      for (const job of jobs) {
        out.claimed += 1;
        let r: MessageOutcome | { outcome: 'DRY_RUN'; detail: string; code?: null; ref?: null };
        if (mode !== 'live' || !sender) r = { outcome: 'DRY_RUN', detail: `Dry run - not sent: proposal ${job.quotationNo ?? ''} to ${job.to.slice(0, 5)}XXXXX${job.to.slice(-2)}` };
        else {
          try { r = await sender.send(job); } catch (err) { r = { outcome: 'RETRY', detail: `Could not send the message (${(err as Error).name || 'error'}).` }; }
        }
        const fin = await db.rpc('proposal_whatsapp_finish', { p_dispatch: job.id, p_outcome: r.outcome, p_detail: r.detail, p_response_code: r.code ?? null, p_ref: r.ref ?? null });
        if (fin.error) throw new Error(`proposal_whatsapp_finish: ${fin.error.message}`);
        const status = (fin.data as { status: string }).status;
        if (status === 'DRY_RUN') out.dryRun += 1;
        else if (status === 'ACCEPTED') out.accepted += 1;
        else if (status === 'RETRY') out.retrying += 1;
        else if (status === 'SKIPPED') out.skipped += 1;
        else out.failed += 1;
      }
    }
  } catch (err) {
    out.error = (err as Error)?.message ?? 'unknown';
    console.error(JSON.stringify({ level: 'error', msg: 'proposal whatsapp run failed', error: out.error }));
  }
  return out;
}

export async function applyProposalDeliveryReport(ref: string, status: string, detail: string | null, db: SupabaseClient = getServiceClient()): Promise<{ matched: boolean }> {
  const r = await db.rpc('proposal_whatsapp_status_update', { p_ref: ref, p_status: status.toUpperCase(), p_detail: detail });
  if (r.error) throw new Error(`proposal_whatsapp_status_update: ${r.error.message}`);
  return { matched: Boolean((r.data as { matched: boolean }).matched) };
}
