import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { WabastoreClient, wabastoreConfig, type MessageOutcome, type WabastoreFetch } from '../automations/subscriptionMessages.js';

/**
 * Demo WhatsApp: the client of a Business Associate demo gets the date, time, Business Associate and Google Meet link (docs/DEMO_WHATSAPP.md).
 * The database decides and records (migration 20270429000200: triggers on ba_demos and meetings queue one dispatch per demo time and link;
 * demo_whatsapp_claim / _finish / _status_update run it); this module only sends what the database hands over, through Wabastore.
 *
 * AUTOMATION_MODE_DEMO_WHATSAPP (when it is not set, AUTOMATION_MODE decides):
 *   off      nothing is processed.
 *   dry_run  (default) each message is decided and logged as "would send"; nothing leaves the server.
 *   live     sent through Wabastore, and only for a template the settings mark approved. AUTOMATION_TEST_RECIPIENTS still limits who receives it.
 */
export type DemoWhatsAppMode = 'off' | 'dry_run' | 'live';

export function demoWhatsAppMode(env: NodeJS.ProcessEnv = process.env): DemoWhatsAppMode {
  const v = (env.AUTOMATION_MODE_DEMO_WHATSAPP || env.AUTOMATION_MODE || 'dry_run').trim().toLowerCase();
  return v === 'live' || v === 'off' ? v : 'dry_run';
}

/** What this server does with demo messages right now, in words for the settings page. */
export function demoWhatsAppDelivery(env: NodeJS.ProcessEnv = process.env): { mode: DemoWhatsAppMode; ready: boolean; note: string } {
  const mode = demoWhatsAppMode(env);
  if (mode === 'off') return { mode, ready: false, note: 'The server has the demo WhatsApp switched off (AUTOMATION_MODE_DEMO_WHATSAPP or AUTOMATION_MODE is "off"). Nothing is sent.' };
  if (mode === 'dry_run') return { mode, ready: false, note: 'The server is in test mode: messages are prepared and logged but NOT sent to clients. Set AUTOMATION_MODE_DEMO_WHATSAPP=live to send.' };
  if (!wabastoreConfig(env).webhookUrl) return { mode, ready: false, note: 'Wabastore is not connected on the server (WABASTORE_WEBHOOK_URL). Nothing is sent.' };
  return { mode, ready: true, note: 'Messages go through Wabastore.' };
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
 *   BOOKED / RESCHEDULED  {{1}} client name, {{2}} date, {{3}} time, {{4}} Business Associate, {{5}} Meet link
 *   CANCELLED             {{1}} client name, {{2}} the date and time they were told, {{3}} Business Associate
 */
export function demoWhatsAppParameters(job: DemoWhatsAppJob): string[] {
  const name = (job.leadName ?? '').trim() || 'there';
  const ba = (job.baName ?? '').trim() || 'our team';
  const tz = job.timezone || 'Asia/Kolkata';
  const date = demoDate(job.startsAt, tz);
  const time = demoTime(job.startsAt, tz);
  if (job.kind === 'CANCELLED') return [name, `${date}, ${time}`, ba];
  return [name, date, time, ba, (job.meetLink ?? '').trim() || 'your Business Associate will share the link'];
}

/** The request to Wabastore (same shape as the other WhatsApp messages; PROVISIONAL until Wabastore's send API is settled). */
export function demoWhatsAppPayload(job: DemoWhatsAppJob): Record<string, unknown> {
  return {
    reference: `demo-whatsapp:${job.id}`,
    to: job.to,
    template: job.template.name,
    language: job.template.language,
    parameters: demoWhatsAppParameters(job)
  };
}

export interface DemoWhatsAppSender {
  send(job: DemoWhatsAppJob): Promise<MessageOutcome>;
}

export class WabastoreDemoSender implements DemoWhatsAppSender {
  private readonly client: WabastoreClient;
  constructor(doFetch?: WabastoreFetch, env: NodeJS.ProcessEnv = process.env) {
    this.client = new WabastoreClient(wabastoreConfig(env), doFetch);
  }
  send(job: DemoWhatsAppJob): Promise<MessageOutcome> {
    return this.client.post(job.to, demoWhatsAppPayload(job));
  }
}

export function demoWhatsAppSender(env: NodeJS.ProcessEnv = process.env): DemoWhatsAppSender | null {
  return wabastoreConfig(env).webhookUrl ? new WabastoreDemoSender(undefined, env) : null;
}

type Result = MessageOutcome | { outcome: 'DRY_RUN'; detail: string; code?: null; ref?: null };

const mask = (to: string) => `${to.slice(0, 5)}XXXXXX${to.slice(-4)}`;
/** The database does not have the demo WhatsApp functions yet (its migration is run by hand, possibly after this code is deployed). */
const missingRpc = (e: { code?: string; message?: string }) =>
  ['PGRST202', '42883'].includes(e.code ?? '') || /could not find the function|does not exist/i.test(e.message ?? '');

/** Claim and send due messages. Never throws (it also runs right after a demo changes, next to the user's request). */
export async function runDemoWhatsApp(
  opts: { db?: SupabaseClient; limit?: number; sender?: DemoWhatsAppSender | null; mode?: DemoWhatsAppMode; budgetMs?: number } = {}
): Promise<DemoWhatsAppRunSummary> {
  const mode = opts.mode ?? demoWhatsAppMode();
  const out: DemoWhatsAppRunSummary = { mode, claimed: 0, dryRun: 0, accepted: 0, retrying: 0, failed: 0, skipped: 0 };
  if (mode === 'off') return { ...out, note: 'Demo WhatsApp is switched off (AUTOMATION_MODE_DEMO_WHATSAPP=off).' };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const sender = opts.sender === undefined ? demoWhatsAppSender() : opts.sender;
  if (mode === 'live' && !sender) {
    return { ...out, mode: 'off', note: 'Live demo WhatsApp is not available: Wabastore is not connected (set WABASTORE_WEBHOOK_URL). Nothing was sent.' };
  }
  const db = opts.db ?? getServiceClient();
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  try {
    const limit = opts.limit ?? 20;
    while (out.claimed < limit && Date.now() < deadline) {
      const claim = await db.rpc('demo_whatsapp_claim', { p_limit: Math.min(5, limit - out.claimed), p_mode: mode });
      if (claim.error) {
        if (missingRpc(claim.error)) return { ...out, note: 'The demo WhatsApp migration (20270429000200) is not run on this database yet.' };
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
