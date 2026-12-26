import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import type { MessageOutcome } from '../automations/subscriptionMessages.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { whatsAppApi, WhatsAppApiSender, type WhatsAppApi } from '../demos/whatsapp.js';
import { guardPhone } from '../security/stagingGuard.js';

/**
 * The careers welcome WhatsApp (docs/CAREERS_WELCOME_WHATSAPP.md): every new candidate gets one pre-approved message on the mobile number given at sign-up
 * (the terms they accept at sign-up say so). The database decides and records (career_welcome_* functions, migration 20270525000100: one row per account, retries
 * after 10 and 30 minutes, a lost live attempt never repeated); this module only posts what it hands over.
 *
 * It has its OWN webhook (CAREERS_WHATSAPP_WEBHOOK_URL): never the onboarding / invoice one (WHATSAPP_WEBHOOK_URL) and never the demo one (`business`).
 * The automation routes on stage_code = CANDIDATE_WELCOME and sends the Meta template named in the payload. Without that webhook it goes straight through
 * the WhatsApp API the demo messages use, once CAREERS_WELCOME_TEMPLATE names the approved template (careerWelcomeSender).
 *
 * AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP (when not set, AUTOMATION_MODE): off | dry_run (default: decided and logged, nothing sent) | live.
 * On staging only the numbers in AUTOMATION_TEST_RECIPIENTS are ever sent to (guardPhone), so no real candidate is messaged from the test site.
 */
/** The provider's address that answers with WhatsApp's own message id or error. Its other one (`crmapi`) answers with a queue number, which says neither. */
const DIRECT_API = 'https://crmdirectapi.1automations.com/api/meta_v2/v19.0';

/**
 * The WhatsApp API for the careers messages: their own number, because an approved template exists only on the number it was made for. Without
 * CAREERS_WHATSAPP_PHONE_NUMBER_ID and CAREERS_WHATSAPP_ACCESS_TOKEN it is the demo messages' number; with only one of them, nothing (never one
 * number's token with the other's id).
 */
export function careersWhatsAppApi(env: NodeJS.ProcessEnv = process.env): WhatsAppApi | null {
  const id = env.CAREERS_WHATSAPP_PHONE_NUMBER_ID?.trim(), token = env.CAREERS_WHATSAPP_ACCESS_TOKEN?.trim();
  return id || token ? whatsAppApi({ WHATSAPP_API_URL: DIRECT_API, WHATSAPP_PHONE_NUMBER_ID: id, WhatsApp_Access_Token: token }) : whatsAppApi(env);
}

export type CareerWelcomeMode = 'off' | 'dry_run' | 'live';

export function careerWelcomeMode(env: NodeJS.ProcessEnv = process.env): CareerWelcomeMode {
  const v = (env.AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP || env.AUTOMATION_MODE || 'dry_run').trim().toLowerCase();
  return v === 'live' || v === 'off' ? v : 'dry_run';
}

/** https only (a local address for tests); never stored or shown. */
export function careerWelcomeWebhookUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.CAREERS_WHATSAPP_WEBHOOK_URL ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface CareerWelcomeJob { id: string; attempts: number; firstName: string; to: string }

// The template's {{2}} and {{3}} for the first version (owner, 18 Dec 2026): the HR team, and no vacancy yet (a variable can never be empty).
export const CAREER_WELCOME_HR_NAME = 'The Amuwa HR team';
// no leading space: the template has the space before {{3}} (WhatsApp may trim a space at the start of a variable)
export const CAREER_WELCOME_TAIL = 'as you get started';

const parameters = (job: CareerWelcomeJob) => [job.firstName, CAREER_WELCOME_HR_NAME, CAREER_WELCOME_TAIL];

/** The builder event: the onboarding keys (so the router reads it the same way) plus the template and its variables. Route on stage_code = CANDIDATE_WELCOME. */
export function careerWelcomePayload(job: CareerWelcomeJob, env: NodeJS.ProcessEnv = process.env, now = new Date()): Record<string, unknown> {
  const ten = job.to.replace(/\D/g, '').slice(-10);
  const key = `careers-welcome:${job.id}`;
  return {
    name: job.firstName, email: '', phone: `91${ten}`, department: '', website: '', whatsapp_number: `91${ten}`, number: ten,
    status: 'Candidate Registered', stage_code: 'CANDIDATE_WELCOME', source: 'Careers website', automation: 'Careers Welcome',
    event_key: key,
    template_name: (env.CAREERS_WELCOME_TEMPLATE ?? '').trim() || 'careers_welcome_v1', template_language: 'en',
    template_parameters: parameters(job),
    event: 'candidate.registered', eventId: job.id, idempotencyKey: key, attempt: job.attempts, sentAt: now.toISOString(),
    customer: { name: job.firstName, company: '', phone: `+91${ten}`, email: null }
  };
}

export type WebhookFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Why nothing may be sent to this number at all, or null. */
function refusal(job: Pick<CareerWelcomeJob, 'to'>): MessageOutcome | null {
  if (!/^\+91[6-9]\d{9}$/.test(job.to)) return { outcome: 'FAILED', detail: 'The candidate has no valid Indian mobile number, so nothing was sent.' };
  const s = automationSettings();
  const staging = guardPhone(job.to, s.testRecipients);
  if (!staging.allowed) return { outcome: 'SKIPPED', detail: staging.detail };
  if (s.testRecipients && !s.testRecipients.phones.has(job.to.slice(-10))) return { outcome: 'SKIPPED', detail: 'Not sent: this number is not in AUTOMATION_TEST_RECIPIENTS.' };
  return null;
}

/** 2xx accepted; 408 / 429 / 5xx / timeout / no answer: retried; other 4xx: failed. The reply may echo the message: only its status is kept. */
export class CareerWelcomeSender {
  constructor(private readonly url: string, private readonly doFetch: WebhookFetch = (u, i) => fetch(u, i), private readonly timeoutMs = 10_000) {}
  async send(job: CareerWelcomeJob): Promise<MessageOutcome> {
    const refused = refusal(job);
    if (refused) return refused;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.doFetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': `careers-welcome:${job.id}` },
        body: JSON.stringify(careerWelcomePayload(job)),
        signal: ctl.signal
      });
      await res.text().catch(() => '');
      if (res.status >= 200 && res.status < 300) return { outcome: 'ACCEPTED', detail: `The WhatsApp automation accepted the message (HTTP ${res.status}).`, code: res.status, ref: `careers-welcome:${job.id}` };
      if (res.status === 408 || res.status === 429 || res.status >= 500) return { outcome: 'RETRY', detail: `The WhatsApp automation is busy or unavailable (HTTP ${res.status}). It will be tried again.`, code: res.status };
      return { outcome: 'FAILED', detail: `The WhatsApp automation refused the message (HTTP ${res.status}).`, code: res.status };
    } catch (err) {
      return { outcome: 'RETRY', detail: (err as Error)?.name === 'AbortError' ? 'The WhatsApp automation did not answer in time.' : 'Could not reach the WhatsApp automation.' };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class CareerWelcomeApiSender extends WhatsAppApiSender {
  constructor(api: WhatsAppApi, private readonly template: string, doFetch?: WebhookFetch, timeoutMs?: number) { super(api, doFetch, timeoutMs); }
  async send(job: CareerWelcomeJob): Promise<MessageOutcome> {
    return refusal(job) ?? this.sendTemplate(job.to, this.template, 'en', parameters(job));
  }
}

/**
 * The partner welcome: one message to the number on a new partner request, when PARTNER_WELCOME_TEMPLATE names the approved template (one variable: the
 * first name). Same mode and same rules on who may receive it as the candidate welcome. Best effort and never throws: the request is saved either way.
 * shortcut: a failed send is not retried (the partner has the e-mail too), add a queue if partners report missing messages
 */
export async function partnerWelcomeQuietly(r: { id: string; name: string; mobile: string }, api: WhatsAppApi | null = careersWhatsAppApi(), doFetch?: WebhookFetch): Promise<MessageOutcome | null> {
  const template = process.env.PARTNER_WELCOME_TEMPLATE?.trim();
  if (!api || !template || careerWelcomeMode() !== 'live') return null;
  try {
    const out = await new PartnerWelcomeSender(api, doFetch).welcome(`+91${r.mobile}`, template, r.name);
    console.log(JSON.stringify({ level: out.outcome === 'ACCEPTED' ? 'info' : 'error', msg: 'partner welcome whatsapp', request: r.id, outcome: out.outcome, detail: out.detail }));
    return out;
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'partner welcome whatsapp failed', request: r.id, error: (e as Error)?.name }));
    return null;
  }
}
class PartnerWelcomeSender extends WhatsAppApiSender {
  async welcome(to: string, template: string, name: string): Promise<MessageOutcome> {
    const first = name.trim().split(/\s+/)[0] ?? '';
    // only a plain name: the form is open to anyone, and this text goes out under Amuwa's name
    return refusal({ to }) ?? this.sendTemplate(to, template, 'en', [/^[\p{L}\p{M}.'’-]{1,40}$/u.test(first) ? first[0].toUpperCase() + first.slice(1) : 'there']);
  }
}

/**
 * The careers webhook when it is set (the owner's choice, 18 Dec 2026), else the WhatsApp API. The API only when CAREERS_WELCOME_TEMPLATE is set: naming the
 * template says Meta approved it. Before that WhatsApp would refuse it, and a refused welcome is never sent again.
 */
export function careerWelcomeSender(env: NodeJS.ProcessEnv = process.env): Pick<CareerWelcomeSender, 'send'> | null {
  const url = careerWelcomeWebhookUrl(env);
  if (url) return new CareerWelcomeSender(url);
  const api = careersWhatsAppApi(env);
  const template = env.CAREERS_WELCOME_TEMPLATE?.trim();
  return api && template ? new CareerWelcomeApiSender(api, template) : null;
}

export interface CareerWelcomeSummary { mode: CareerWelcomeMode; claimed: number; dryRun: number; accepted: number; retrying: number; failed: number; skipped: number; note?: string; error?: string }

const mask = (to: string) => `${to.slice(0, 5)}XXXXX${to.slice(-2)}`;
/** The database does not have the careers welcome functions yet (its migration is run by hand, possibly after this code is deployed). */
const missingRpc = (e: { code?: string; message?: string }) => ['PGRST202', '42883'].includes(e.code ?? '') || /could not find the function|does not exist/i.test(e.message ?? '');

/** The sign-up queues the welcome (unless the feature is off). Never throws: a welcome must never stop a sign-up. */
export async function enqueueCareerWelcome(userId: string, name: string, phone: string, db?: SupabaseClient): Promise<boolean> {
  if (careerWelcomeMode() === 'off' || (!db && !hasServiceClient())) return false;
  try {
    const r = await (db ?? getServiceClient()).rpc('career_welcome_enqueue', { p_user: userId, p_name: name, p_phone: phone });
    if (r.error && !missingRpc(r.error)) console.error(JSON.stringify({ level: 'error', msg: 'careers welcome not queued', error: r.error.message }));
    return !r.error && r.data === true;
  } catch {
    return false;
  }
}

/** Claims and sends due messages. Never throws (it runs right after a sign-up and in the scheduled run). */
export async function runCareerWelcomeWhatsApp(opts: { db?: SupabaseClient; sender?: Pick<CareerWelcomeSender, 'send'> | null; mode?: CareerWelcomeMode; limit?: number } = {}): Promise<CareerWelcomeSummary> {
  const mode = opts.mode ?? careerWelcomeMode();
  const out: CareerWelcomeSummary = { mode, claimed: 0, dryRun: 0, accepted: 0, retrying: 0, failed: 0, skipped: 0 };
  if (mode === 'off') return { ...out, note: 'The careers welcome WhatsApp is switched off.' };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const sender = opts.sender === undefined ? careerWelcomeSender() : opts.sender;
  if (mode === 'live' && !sender) return { ...out, mode: 'off', note: 'No careers WhatsApp sender is connected (CAREERS_WHATSAPP_WEBHOOK_URL, or the WhatsApp API with CAREERS_WELCOME_TEMPLATE). Nothing was sent.' };
  const db = opts.db ?? getServiceClient();
  try {
    const limit = opts.limit ?? 10;
    while (out.claimed < limit) {
      const claim = await db.rpc('career_welcome_claim', { p_limit: Math.min(5, limit - out.claimed), p_mode: mode });
      if (claim.error) {
        if (missingRpc(claim.error)) return { ...out, note: 'The careers welcome migration (20270525000100) is not run on this database yet.' };
        throw new Error(`career_welcome_claim: ${claim.error.message}`);
      }
      const jobs = (claim.data as CareerWelcomeJob[]) ?? [];
      if (jobs.length === 0) break;
      for (const job of jobs) {
        out.claimed += 1;
        let r: MessageOutcome | { outcome: 'DRY_RUN'; detail: string; code?: null; ref?: null };
        if (mode !== 'live' || !sender) r = { outcome: 'DRY_RUN', detail: `Dry run - not sent: careers welcome to ${mask(job.to)}` };
        else {
          try { r = await sender.send(job); } catch (err) { r = { outcome: 'RETRY', detail: `Could not send the message (${(err as Error).name || 'error'}).` }; }
        }
        const fin = await db.rpc('career_welcome_finish', { p_dispatch: job.id, p_outcome: r.outcome, p_detail: r.detail, p_response_code: r.code ?? null, p_ref: r.ref ?? null });
        if (fin.error) throw new Error(`career_welcome_finish: ${fin.error.message}`);
        const status = (fin.data as { status: string }).status;
        console.log(JSON.stringify({ level: 'info', msg: 'careers welcome dispatch', dispatch: job.id, mode, attempt: job.attempts, outcome: status, to: mask(job.to) }));
        if (status === 'DRY_RUN') out.dryRun += 1;
        else if (status === 'ACCEPTED') out.accepted += 1;
        else if (status === 'RETRY') out.retrying += 1;
        else if (status === 'SKIPPED') out.skipped += 1;
        else out.failed += 1;
      }
    }
  } catch (err) {
    out.error = (err as Error)?.message ?? 'unknown';
    console.error(JSON.stringify({ level: 'error', msg: 'careers welcome run failed', error: out.error }));
  }
  return out;
}

/** Right after a sign-up: send its welcome now. Best effort; the scheduled run sends the rest. */
export async function careerWelcomeQuietly(): Promise<void> {
  if (careerWelcomeMode() === 'off' || !hasServiceClient()) return;
  await runCareerWelcomeWhatsApp({ limit: 3 }).catch(() => undefined);
}
