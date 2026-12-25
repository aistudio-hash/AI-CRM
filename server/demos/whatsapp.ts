import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import type { MessageOutcome } from '../automations/subscriptionMessages.js';
import { automationSettings } from '../automations/config.js';
import { isStaging } from '../security/stagingGuard.js';

/**
 * Demo WhatsApp: the client of a Business Associate demo gets the date, time, Business Associate and Google Meet link (docs/DEMO_WHATSAPP.md).
 * The database decides and records (migration 20270430000200: triggers on ba_demos and meetings queue one dispatch per demo time and link;
 * demo_whatsapp_claim / _finish / _status_update run it); this module only sends what the database hands over, through the WhatsApp API.
 *
 * AUTOMATION_MODE_DEMO_WHATSAPP (when it is not set, AUTOMATION_MODE decides):
 *   off      nothing is processed.
 *   dry_run  (default) each message is decided and logged as "would send"; nothing leaves the server.
 *   live     sent, and only for a template the settings mark approved. AUTOMATION_TEST_RECIPIENTS still limits who receives it.
 *
 * Where it is sent: the WhatsApp API only (WHATSAPP_API_URL, WHATSAPP_PHONE_NUMBER_ID and the secret WhatsApp_Access_Token). No webhook takes
 * over when it is not set up: the messages wait in the database and the settings page says what is missing.
 */
export type DemoWhatsAppMode = 'off' | 'dry_run' | 'live';

export function demoWhatsAppMode(env: NodeJS.ProcessEnv = process.env): DemoWhatsAppMode {
  const v = (env.AUTOMATION_MODE_DEMO_WHATSAPP || env.AUTOMATION_MODE || 'dry_run').trim().toLowerCase();
  return v === 'live' || v === 'off' ? v : 'dry_run';
}

const NOT_CONNECTED = 'The WhatsApp API is not connected on the server (WhatsApp_Access_Token, WHATSAPP_API_URL and WHATSAPP_PHONE_NUMBER_ID).';

/** What this server does with demo messages right now, in words for the settings page. */
export function demoWhatsAppDelivery(env: NodeJS.ProcessEnv = process.env): { mode: DemoWhatsAppMode; ready: boolean; note: string } {
  const mode = demoWhatsAppMode(env);
  if (mode === 'off') return { mode, ready: false, note: 'The server has the demo WhatsApp switched off (AUTOMATION_MODE_DEMO_WHATSAPP or AUTOMATION_MODE is "off"). Nothing is sent.' };
  if (mode === 'dry_run') return { mode, ready: false, note: 'The server is in test mode: messages are prepared and logged but NOT sent to clients. Set AUTOMATION_MODE_DEMO_WHATSAPP=live to send.' };
  if (!whatsAppApi(env)) return { mode, ready: false, note: `${NOT_CONNECTED} Messages wait until it is.` };
  return { mode, ready: true, note: 'Messages go straight through the WhatsApp API.' };
}

export type DemoWhatsAppKind = 'BOOKED' | 'RESCHEDULED' | 'CANCELLED';

/** What the database hands over for one message. */
export interface DemoWhatsAppJob {
  id: string;
  attempts: number;
  demoId: string;
  kind: DemoWhatsAppKind;
  leadName: string | null;
  baName: string | null;
  startsAt: string;
  timezone: string;
  meetLink: string | null;
  to: string;
  template: { name: string | null; language: string; approved: boolean };
  // the booking's details, for the WhatsApp automation webhook (20270430000200; absent from an older database)
  dedupeKey?: string;
  company?: string | null;
  email?: string | null;
  endsAt?: string | null;
  demoStatus?: string | null;
  mode?: string | null;
  service?: string | null;
  serviceName?: string | null;
  baId?: string | null;
  requestedById?: string | null;
  requestedByName?: string | null;
  requestSource?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
}

export interface DemoWhatsAppRunSummary {
  mode: DemoWhatsAppMode;
  claimed: number;
  dryRun: number;
  accepted: number;
  retrying: number;
  failed: number;
  skipped: number;
  note?: string;
  error?: string;
}

const part = (d: Date, timeZone: string, o: Intl.DateTimeFormatOptions) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...o, timeZone }).formatToParts(d);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'Asia/Kolkata' }).formatToParts(d);
  }
};
/** "15 Dec 2026" in the client's time zone. */
export function demoDate(iso: string, timeZone: string): string {
  const p = part(new Date(iso), timeZone, { day: '2-digit', month: 'short', year: 'numeric' });
  const get = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${get('day')} ${get('month').slice(0, 3)} ${get('year')}`;
}
/** "03:00 PM" in the client's time zone. */
export function demoTime(iso: string, timeZone: string): string {
  const p = part(new Date(iso), timeZone, { hour: '2-digit', minute: '2-digit', hour12: true });
  const get = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${get('hour').padStart(2, '0')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`;
}

/**
 * The template's parameters in order, never empty (WhatsApp refuses an empty parameter):
 *   BOOKED / RESCHEDULED  the nine lines of `booking_system`, whose own text is only "Hello {{1}}" and the closing thanks, so the labels are sent
 *                         too: {{1}} client name, {{2}} what happened, {{3}} date, {{4}} time, {{5}} Business Associate, {{6}} Meet link,
 *                         {{7}} closing line, {{8}} and {{9}} the signature
 *   CANCELLED             {{1}} client name, {{2}} the date and time they were told, {{3}} Business Associate
 */
export function demoWhatsAppParameters(job: DemoWhatsAppJob): string[] {
  const name = (job.leadName ?? '').trim() || 'there';
  const ba = (job.baName ?? '').trim() || 'our team';
  const tz = job.timezone || 'Asia/Kolkata';
  const date = demoDate(job.startsAt, tz);
  const time = demoTime(job.startsAt, tz);
  if (job.kind === 'CANCELLED') return [name, `${date}, ${time}`, ba];
  return [
    name,
    `Your business demo with Amuwa Corporation ${job.kind === 'RESCHEDULED' ? 'has been rescheduled' : 'is confirmed'}.`,
    `📅 Date: ${date}`,
    `🕒 Time: ${time}`,
    `👤 Business Associate: ${ba}`,
    `🔗 Meeting Link: ${(job.meetLink ?? '').trim() || 'your Business Associate will share the link'}`,
    'We look forward to discussing your business requirements and suitable solutions.',
    'Regards,',
    'Team Amuwa'
  ];
}

/** https only (a local address for tests). */
export function safeHookUrl(raw: string | undefined): string | null {
  raw = raw?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Why this message may not be sent at all, or null. */
function refusal(job: DemoWhatsAppJob): MessageOutcome | null {
  if (!/^\+91[6-9]\d{9}$/.test(job.to)) return { outcome: 'FAILED', detail: 'The client has no valid Indian mobile number, so nothing was sent.' };
  // The owner asked (Dec 2026) for the demo confirmation to reach every client on the test site too, as on the live CRM, so the staging
  // allow-list (guardPhone) is not applied here. Every other sender keeps it. Outside staging AUTOMATION_TEST_RECIPIENTS still limits it.
  const tests = automationSettings().testRecipients;
  if (!isStaging() && tests && !tests.phones.has(job.to.slice(-10))) return { outcome: 'SKIPPED', detail: 'Not sent: this number is not in AUTOMATION_TEST_RECIPIENTS.' };
  return null;
}

export type WhatsAppFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface WhatsAppApi { url: string; token: string }

/** The WhatsApp Cloud API (through 1automations): WHATSAPP_API_URL (with its version), WHATSAPP_PHONE_NUMBER_ID and the secret WhatsApp_Access_Token. */
export function whatsAppApi(env: NodeJS.ProcessEnv = process.env): WhatsAppApi | null {
  const base = safeHookUrl(env.WHATSAPP_API_URL);
  const phone = env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  const token = env.WhatsApp_Access_Token?.trim();
  return base && token && /^\d+$/.test(phone) ? { url: `${base.replace(/\/+$/, '')}/${phone}/messages`, token } : null;
}

// Meta: too many requests, or a fault on their side; nothing was sent
const META_RETRY = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

/**
 * Sends the approved template through the WhatsApp API. Only a message id counts as accepted: this API also answers HTTP 200 with an error.
 * It has no idempotency key, so a request that timed out may have been sent and is not tried again (the BA and the Telecaller are told).
 */
export class WhatsAppApiSender {
  constructor(private readonly api: WhatsAppApi, private readonly doFetch: WhatsAppFetch = (u, i) => fetch(u, i), private readonly timeoutMs = 15_000) {}
  protected async sendTemplate(to: string, name: string | null, language: string, parameters: string[]): Promise<MessageOutcome> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.doFetch(this.api.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${this.api.token}` },
        body: JSON.stringify({
          messaging_product: 'whatsapp', recipient_type: 'individual', to: to.slice(1), type: 'template',
          template: {
            name, language: { code: language },
            // WhatsApp refuses a parameter with a line break or a run of spaces
            components: [{ type: 'body', parameters: parameters.map(v => ({ type: 'text', text: v.replace(/\s+/g, ' ') })) }]
          }
        }),
        signal: ctl.signal
      });
      const text = await res.text();
      let j: { messages?: { id?: string }[]; error?: string | { code?: number; message?: string } } | null = null;
      try { j = JSON.parse(text); } catch { /* not JSON */ }
      const id = j?.messages?.[0]?.id;
      if (id) return { outcome: 'ACCEPTED', detail: 'WhatsApp accepted the message.', code: res.status, ref: id };
      const e = typeof j?.error === 'object' ? j.error : { message: j?.error };
      if (res.status === 408 || res.status === 429 || res.status >= 500 || META_RETRY.has(e?.code ?? 0)) {
        return { outcome: 'RETRY', detail: `The WhatsApp API is busy or unavailable (HTTP ${res.status}). It will be tried again.`, code: res.status };
      }
      // Meta's reason names the wrong template, language or number of variables; a phone number in it is not kept
      const why = (e?.message ?? 'no message id in the answer').replace(/\d{8,}/g, '…').slice(0, 200);
      return { outcome: 'FAILED', detail: `The WhatsApp API refused the message: ${why}`, code: res.status };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return { outcome: 'FAILED', detail: `The WhatsApp API did not answer within ${Math.round(this.timeoutMs / 1000)} seconds. The message may have been sent, so it is not sent again. Ask the client.` };
      }
      return { outcome: 'RETRY', detail: 'Could not reach the WhatsApp API.' };
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface DemoWhatsAppSender {
  send(job: DemoWhatsAppJob): Promise<MessageOutcome>;
}

export class WhatsAppApiDemoSender extends WhatsAppApiSender implements DemoWhatsAppSender {
  async send(job: DemoWhatsAppJob): Promise<MessageOutcome> {
    return refusal(job) ?? this.sendTemplate(job.to, job.template.name, job.template.language, demoWhatsAppParameters(job));
  }
}

export function demoWhatsAppSender(env: NodeJS.ProcessEnv = process.env): DemoWhatsAppSender | null {
  const api = whatsAppApi(env);
  return api ? new WhatsAppApiDemoSender(api) : null;
}

type Result = MessageOutcome | { outcome: 'DRY_RUN'; detail: string; code?: null; ref?: null };

/** One line per decision in the Worker's logs (Cloudflare). Only a masked number: never the full number, a name or the Meet link. */
export const trace = (msg: string, f: Record<string, unknown>) => console.log(JSON.stringify({ level: 'info', msg, ...f }));
export const mask = (to: string) => `${to.slice(0, 5)}XXXXXX${to.slice(-4)}`;
/** The database does not have the demo WhatsApp functions yet (its migration is run by hand, possibly after this code is deployed). */
export const missingRpc = (e: { code?: string; message?: string }) =>
  ['PGRST202', '42883'].includes(e.code ?? '') || /could not find the function|does not exist/i.test(e.message ?? '');

/** Claim and send due messages. Never throws (it also runs right after a demo changes, next to the user's request). */
export async function runDemoWhatsApp(
  opts: { db?: SupabaseClient; limit?: number; sender?: DemoWhatsAppSender | null; mode?: DemoWhatsAppMode; budgetMs?: number } = {}
): Promise<DemoWhatsAppRunSummary> {
  const mode = opts.mode ?? demoWhatsAppMode();
  const out: DemoWhatsAppRunSummary = { mode, claimed: 0, dryRun: 0, accepted: 0, retrying: 0, failed: 0, skipped: 0 };
  if (mode === 'off') return { ...out, note: 'Demo WhatsApp is switched off (AUTOMATION_MODE_DEMO_WHATSAPP=off).' };
  if (!opts.db && !hasServiceClient()) { trace('demo whatsapp not sent', { mode, reason: 'The server has no service key.' }); return { ...out, note: 'The server has no service key.' }; }
  const sender = opts.sender === undefined ? demoWhatsAppSender() : opts.sender;
  if (mode === 'live' && !sender) {
    const note = `Live demo WhatsApp: no sender. ${NOT_CONNECTED} The messages wait.`;
    trace('demo whatsapp not sent', { mode: 'off', reason: note });
    return { ...out, mode: 'off', note };
  }
  const db = opts.db ?? getServiceClient();
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  try {
    const limit = opts.limit ?? 20;
    // with the DEMO_SCHEDULED webhook set up, that automation confirms a Telecaller's booking: the CRM's own BOOKED message stands down for it
    if (mode === 'live' && safeHookUrl(process.env.AMUWA_DEMO_WHATSAPP_WEBHOOK_URL)) {
      const over = await db.rpc('demo_event_take_over');
      if (over.error && !missingRpc(over.error)) throw new Error(`demo_event_take_over: ${over.error.message}`);
    }
    while (out.claimed < limit && Date.now() < deadline) {
      const claim = await db.rpc('demo_whatsapp_claim', { p_limit: Math.min(5, limit - out.claimed), p_mode: mode });
      if (claim.error) {
        if (missingRpc(claim.error)) {
          const note = 'The demo WhatsApp migration (20270430000200) is not run on this database yet.';
          trace('demo whatsapp not sent', { mode, reason: note });
          return { ...out, note };
        }
        throw new Error(`demo_whatsapp_claim: ${claim.error.message}`);
      }
      const jobs = (claim.data as DemoWhatsAppJob[]) ?? [];
      if (jobs.length === 0) break;
      for (const job of jobs) {
        out.claimed += 1;
        let result: Result;
        if (mode !== 'live' || !sender) {
          result = { outcome: 'DRY_RUN', detail: `Dry run - not sent: demo ${job.kind.toLowerCase()} to ${mask(job.to)}` };
        } else if (!job.template.approved || !job.template.name) {
          result = { outcome: 'SKIPPED', detail: 'The template is not approved, so nothing was sent.' };
        } else {
          try {
            result = await sender.send(job);
          } catch (err) {
            result = { outcome: 'RETRY', detail: `Could not send the message (${(err as Error).name || 'error'}).` };
          }
        }
        const fin = await db.rpc('demo_whatsapp_finish', { p_dispatch: job.id, p_outcome: result.outcome, p_detail: result.detail, p_response_code: result.code ?? null, p_ref: result.ref ?? null });
        if (fin.error) throw new Error(`demo_whatsapp_finish: ${fin.error.message}`);
        const status = (fin.data as { status: string }).status;
        trace('demo whatsapp dispatch', { dispatch: job.id, demo: job.demoId, kind: job.kind, mode, attempt: job.attempts, outcome: status, responseCode: result.code ?? null,
          to: mask(job.to), hasMeetLink: !!(job.meetLink ?? '').trim(), detail: (result.detail ?? '').slice(0, 200) });
        if (status === 'DRY_RUN') out.dryRun += 1;
        else if (status === 'ACCEPTED') out.accepted += 1;
        else if (status === 'RETRY') out.retrying += 1;
        else if (status === 'SKIPPED') out.skipped += 1;
        else out.failed += 1;
      }
    }
  } catch (err) {
    out.error = (err as Error)?.message ?? 'unknown';
    console.error(JSON.stringify({ level: 'error', msg: 'demo whatsapp run failed', error: out.error }));
  }
  return out;
}

/** Right after a demo changes (and its Google sync ran): send its message now. Best effort; the scheduled dispatch sends the rest. */
export async function demoWhatsAppQuietly(): Promise<void> {
  if (demoWhatsAppMode() === 'off' || !hasServiceClient()) return;
  await runDemoWhatsApp({ limit: 3, budgetMs: 5_000 }).catch(() => undefined);
}

/** The provider's delivery report for a demo message (ACCEPTED -> DELIVERED -> READ, or FAILED), matched by the message reference. */
export async function applyDemoDeliveryReport(ref: string, status: string, detail: string | null, db: SupabaseClient = getServiceClient()): Promise<{ matched: boolean }> {
  const r = await db.rpc('demo_whatsapp_status_update', { p_ref: ref, p_status: status.toUpperCase(), p_detail: detail });
  if (r.error) {
    if (missingRpc(r.error)) return { matched: false };
    throw new Error(`demo_whatsapp_status_update: ${r.error.message}`);
  }
  return { matched: Boolean((r.data as { matched: boolean }).matched) };
}
