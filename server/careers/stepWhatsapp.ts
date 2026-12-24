import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageOutcome } from '../automations/subscriptionMessages.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { whatsAppApi, WhatsAppApiSender, type WhatsAppApi } from '../demos/whatsapp.js';
import { careerPhoneRefusal, careerWelcomeMode, type CareerWelcomeMode, type WebhookFetch } from './welcomeWhatsapp.js';

/**
 * WhatsApp for every step of a candidate's application and of a partner request (owner, 24 Dec 2026; docs/CAREERS_STEP_WHATSAPP.md). The database queues
 * one message per step (career_step_whatsapp, migration 20270615000100); this module sends what it hands over through the WhatsApp API.
 *
 * CAREERS_WHATSAPP_TEMPLATES names the templates WhatsApp has approved (comma separated, or "all"): nothing else is claimed. The mode and the rules on who may
 * receive a message are the welcome's (AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP, else AUTOMATION_MODE; the staging guard; AUTOMATION_TEST_RECIPIENTS).
 */
export interface CareerStepJob { id: string; attempts: number; template: string; to: string; name: string; role: string; at: string | null }

const first = (name: string) => { const w = name.trim().split(/\s+/)[0] ?? ''; return /^[\p{L}\p{M}.'’-]{1,40}$/u.test(w) ? (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w) : 'there'; };
const role = (j: CareerStepJob) => j.role.trim() || 'your chosen role';
/** "Mon 28 Dec, 11:30 AM" in India. */
const when = (at: string | null) => {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return 'soon';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute} ${p.dayPeriod}`;
};

/** Each template's {{1}}, {{2}} .. in order, never empty (WhatsApp refuses an empty one). The words live in WhatsApp Manager. */
export const CAREER_STEP_TEMPLATES: Record<string, (j: CareerStepJob) => string[]> = {
  amuwa_application_received: j => [first(j.name), role(j)],
  amuwa_test_ready: j => [first(j.name), role(j)],
  amuwa_interview_update: j => [first(j.name), role(j)],
  amuwa_application_update: j => [first(j.name), role(j)],
  amuwa_call_scheduled: j => [first(j.name), role(j), when(j.at)],
  amuwa_partner_enquiry: j => [first(j.name)],
  amuwa_partner_update: j => [first(j.name)]
};

export function approvedStepTemplates(env: NodeJS.ProcessEnv = process.env): string[] {
  const names = (env.CAREERS_WHATSAPP_TEMPLATES ?? '').split(',').map(x => x.trim()).filter(Boolean);
  const known = Object.keys(CAREER_STEP_TEMPLATES);
  return names.includes('all') ? known : known.filter(k => names.includes(k));
}

export class CareerStepSender extends WhatsAppApiSender {
  constructor(api: WhatsAppApi, doFetch?: WebhookFetch, timeoutMs?: number) { super(api, doFetch, timeoutMs); }
  async send(j: CareerStepJob): Promise<MessageOutcome> {
    return careerPhoneRefusal(j.to) ?? this.sendTemplate(j.to, j.template, 'en', CAREER_STEP_TEMPLATES[j.template](j));
  }
}

export interface CareerStepSummary { mode: CareerWelcomeMode; claimed: number; sent: number; note?: string; error?: string }

/** The database does not have the queue yet (its migration is run by hand). */
const missingRpc = (e: { code?: string; message?: string }) => ['PGRST202', '42883'].includes(e.code ?? '') || /could not find the function|does not exist/i.test(e.message ?? '');

/** Claims and sends due messages. Never throws. */
export async function runCareerStepWhatsApp(opts: { db?: SupabaseClient; sender?: Pick<CareerStepSender, 'send'>; mode?: CareerWelcomeMode; templates?: string[]; limit?: number } = {}): Promise<CareerStepSummary> {
  const mode = opts.mode ?? careerWelcomeMode();
  const out: CareerStepSummary = { mode, claimed: 0, sent: 0 };
  const templates = opts.templates ?? approvedStepTemplates();
  if (mode === 'off' || !templates.length) return { ...out, note: 'No careers WhatsApp template is switched on (CAREERS_WHATSAPP_TEMPLATES).' };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const api = whatsAppApi();
  const sender = opts.sender ?? (api ? new CareerStepSender(api) : null);
  if (mode === 'live' && !sender) return { ...out, note: 'The WhatsApp API is not connected.' };
  try {
    const db = opts.db ?? getServiceClient();
    const claim = await db.rpc('career_step_whatsapp_claim', { p_templates: templates, p_mode: mode, p_limit: opts.limit ?? 10 });
    if (claim.error) {
      if (missingRpc(claim.error)) return { ...out, note: 'The migration 20270615000100 is not run on this database yet.' };
      throw new Error(claim.error.message);
    }
    const jobs = (claim.data as CareerStepJob[]) ?? [];
    out.claimed = jobs.length;
    await Promise.all(jobs.map(async j => {
      let r: { outcome: string; detail: string; code?: number | null; ref?: string | null };
      if (mode !== 'live' || !sender) r = { outcome: 'DRY_RUN', detail: 'Dry run - not sent' };
      else {
        try { r = await sender.send(j); } catch (e) { r = { outcome: 'RETRY', detail: `Could not send the message (${(e as Error).name || 'error'}).` }; }
      }
      const fin = await db.rpc('career_step_whatsapp_finish', { p_id: j.id, p_outcome: r.outcome, p_detail: r.detail, p_response_code: r.code ?? null, p_ref: r.ref ?? null });
      if (fin.error) console.error(JSON.stringify({ level: 'error', msg: 'careers step whatsapp result not recorded', id: j.id, error: fin.error.message }));
      if (r.outcome === 'ACCEPTED') out.sent += 1;
      console.log(JSON.stringify({ level: 'info', msg: 'careers step whatsapp', id: j.id, template: j.template, outcome: fin.data ?? r.outcome }));
    }));
  } catch (e) {
    out.error = (e as Error).message;
    console.error(JSON.stringify({ level: 'error', msg: 'careers step whatsapp run failed', error: out.error }));
  }
  return out;
}
