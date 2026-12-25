import type { SupabaseClient } from '@supabase/supabase-js';
import { automationSettings } from '../automations/config.js';
import type { MessageOutcome } from '../automations/subscriptionMessages.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { guardPhone, isStaging } from '../security/stagingGuard.js';
import { demoRescheduleUrl } from './reschedule.js';
import { demoDate, demoTime, demoWhatsAppMode, mask, missingRpc, safeHookUrl, trace } from './whatsapp.js';

/**
 * DEMO_SCHEDULED: a Telecaller's new demo, posted once to the 1automations webhook in the secret AMUWA_DEMO_WHATSAPP_WEBHOOK_URL
 * (docs/DEMO_WHATSAPP.md, "The DEMO_SCHEDULED event"). The database queues the event in the booking's own transaction (migration
 * 20270625000100) and hands over the records; this module builds the JSON and posts it. The automation chooses the recipient and the wording.
 *
 * Nothing leaves the server unless the secret is set and the demo WhatsApp mode is live. On the test site only a number in
 * AUTOMATION_TEST_RECIPIENTS is posted (guardPhone).
 */
const VARIABLE = 'AMUWA_DEMO_WHATSAPP_WEBHOOK_URL';
export type WebhookFetch = (url: string, init: RequestInit) => Promise<Response>;
export const APPLICATION = 'Amuwa CRM';

export const demoScheduledWebhookUrl = (env: NodeJS.ProcessEnv = process.env): string | null => safeHookUrl(env[VARIABLE]);

interface Person { id: string | null; name: string | null; phone: string | null }
/** What the database hands over for one event (public.demo_event_claim). */
export interface DemoEventJob {
  id: string;
  type: 'DEMO_SCHEDULED';
  attempt: number;
  occurredAt: string;
  customer: { id: string; name: string | null; company: string | null; phone: string; email: string | null };
  demo: {
    id: string; status: string; service: string | null; serviceName: string | null; startsAt: string; endsAt: string; timezone: string;
    language: string | null; mode: string; note: string | null; meetLink: string | null;
  };
  telecaller: Person;
  businessAssociate: Person;
  department: { id: string | null; name: string | null };
  contactId: string;
}

const LABELS = { 'Customer requirements': 'requirements', 'Telecaller remarks': 'remarks', 'Additional notes': 'notes' } as const;
/** The booking form's boxes, which are saved as one note (assignNote in BookDemo.tsx). A note without those headings is the remarks. */
export function splitNote(note: string | null): { requirements: string; remarks: string; notes: string } {
  const out = { requirements: '', remarks: '', notes: '' };
  const parts = (note ?? '').split(/^(Customer requirements|Telecaller remarks|Additional notes): /m);
  out.remarks = parts[0].trim();
  for (let i = 1; i < parts.length; i += 2) out[LABELS[parts[i] as keyof typeof LABELS]] = parts[i + 1].trim();
  return out;
}

export function languageName(code: string | null): string {
  if (!code) return '';
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
}

/**
 * The JSON of one event. The first block is the 1automations contract the CRM's other webhook messages use (server/automations/dispatcher.ts), so the
 * router matches `stage_code` = DEMO_SCHEDULED; the same values follow as flat template fields and then grouped, with ids and exact times.
 */
export function demoScheduledPayload(job: DemoEventJob, now = new Date()): Record<string, unknown> {
  const { customer: c, demo: d } = job;
  const digits = c.phone.replace(/\D/g, '');
  const name = (c.name ?? '').trim() || 'Customer';
  const product = d.serviceName ?? d.service ?? '';
  const note = splitNote(d.note);
  const date = demoDate(d.startsAt, d.timezone);
  const start = demoTime(d.startsAt, d.timezone);
  const end = demoTime(d.endsAt, d.timezone);
  const reschedule = demoRescheduleUrl(d.id);
  return {
    name, email: c.email ?? '', phone: digits, department: job.department.name ?? '', website: '',
    whatsapp_number: digits, number: c.phone.startsWith('+91') ? digits.slice(-10) : digits,
    status: 'Demo Scheduled', stage_code: job.type, source: automationSettings().whatsapp.source, automation: 'Demo Scheduled', event_key: job.id,

    customer_name: name, business_name: c.company ?? '', product,
    demo_date: date, demo_time: start, demo_end_time: end, demo_timezone: d.timezone,
    language: d.language ?? '', language_name: languageName(d.language),
    customer_requirements: note.requirements, telecaller_remarks: note.remarks, additional_notes: note.notes,
    telecaller_name: job.telecaller.name ?? '', telecaller_phone: job.telecaller.phone ?? '',
    business_associate_name: job.businessAssociate.name ?? '', business_associate_phone: job.businessAssociate.phone ?? '',
    google_meet_link: d.meetLink ?? '', reschedule_link: reschedule ?? '',

    event_type: job.type, event_id: job.id, event_timestamp: job.occurredAt, sent_at: now.toISOString(), attempt: job.attempt, application: APPLICATION,
    customer: { id: c.id, name: c.company || name, contact_person: name, phone: c.phone, email: c.email },
    demo: {
      id: d.id, status: d.status, product, service_code: d.service, mode: d.mode, date, start_time: start, end_time: end, starts_at: d.startsAt, ends_at: d.endsAt,
      timezone: d.timezone, language: d.language, remarks: note.remarks, additional_notes: note.notes, customer_requirements: note.requirements, meet_link: d.meetLink
    },
    telecaller: job.telecaller, business_associate: job.businessAssociate, assigned_department: job.department,
    crm: { lead_id: c.id, demo_id: d.id, client_record_id: job.contactId }
  };
}

export interface DemoEventRunSummary { claimed: number; sent: number; retrying: number; failed: number; note?: string; error?: string }

/** 2xx accepted; 408, 429, 5xx, a timeout or no answer: tried again; any other answer: failed. The reply is never stored: it may echo the message. */
async function post(job: DemoEventJob, url: string, doFetch: WebhookFetch = (u, i) => fetch(u, i), timeoutMs = 10_000): Promise<MessageOutcome> {
  const tests = automationSettings().testRecipients;
  const tester = tests?.phones.has(job.customer.phone.replace(/\D/g, '').slice(-10));
  if (!guardPhone(job.customer.phone, tests).allowed || (!isStaging() && tests && !tester)) {
    return { outcome: 'FAILED', detail: 'Not sent: this number is not a test recipient (AUTOMATION_TEST_RECIPIENTS).' };
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'idempotency-key': job.id },
      body: JSON.stringify(demoScheduledPayload(job)),
      signal: ctl.signal
    });
    await res.text().catch(() => '');
    const code = res.status;
    if (code >= 200 && code < 300) return { outcome: 'ACCEPTED', detail: `The WhatsApp automation accepted the event (HTTP ${code}).`, code };
    if (code === 408 || code === 429 || code >= 500) return { outcome: 'RETRY', detail: `The WhatsApp automation is busy or unavailable (HTTP ${code}).`, code };
    return { outcome: 'FAILED', detail: `The WhatsApp automation refused the event (HTTP ${code}). Check ${VARIABLE} and the workflow.`, code };
  } catch (err) {
    const aborted = (err as Error)?.name === 'AbortError';
    return { outcome: 'RETRY', detail: aborted ? `The WhatsApp automation did not answer within ${Math.round(timeoutMs / 1000)} seconds.` : 'Could not reach the WhatsApp automation.' };
  } finally {
    clearTimeout(timer);
  }
}

/** Claim and post the due events. Never throws: it also runs right after a booking, next to the person's request. */
export async function runDemoEvents(
  opts: { db?: SupabaseClient; limit?: number; budgetMs?: number; fetch?: WebhookFetch; timeoutMs?: number } = {}
): Promise<DemoEventRunSummary> {
  const out: DemoEventRunSummary = { claimed: 0, sent: 0, retrying: 0, failed: 0 };
  const url = demoScheduledWebhookUrl();
  if (!url) return { ...out, note: `${VARIABLE} is not set.` };
  if (demoWhatsAppMode() !== 'live') return { ...out, note: 'The demo WhatsApp mode is not live. Nothing is sent.' };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const db = opts.db ?? getServiceClient();
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  try {
    // one at a time: an event is claimed only when there is time to post it
    while (out.claimed < (opts.limit ?? 20) && Date.now() < deadline) {
      const claim = await db.rpc('demo_event_claim', { p_limit: 1 });
      if (claim.error) {
        if (missingRpc(claim.error)) return { ...out, note: 'The DEMO_SCHEDULED migration (20270625000100) is not run on this database yet.' };
        throw new Error(`demo_event_claim: ${claim.error.message}`);
      }
      const job = (claim.data as DemoEventJob[] | null)?.[0];
      if (!job) break;
      out.claimed += 1;
      const r = await post(job, url, opts.fetch, opts.timeoutMs);
      const fin = await db.rpc('demo_event_finish', {
        p_event: job.id, p_attempt: job.attempt, p_outcome: r.outcome === 'ACCEPTED' ? 'SENT' : r.outcome === 'RETRY' ? 'RETRY' : 'FAILED', p_http: r.code ?? null, p_error: r.detail ?? null
      });
      if (fin.error) throw new Error(`demo_event_finish: ${fin.error.message}`);
      const status = (fin.data as { status: string }).status;
      trace('demo event', { event: job.id, type: job.type, demo: job.demo.id, attempt: job.attempt, status, httpStatus: r.code ?? null, to: mask(job.customer.phone) });
      if (status === 'SENT') out.sent += 1;
      else if (status === 'PENDING') out.retrying += 1;
      else out.failed += 1;
    }
  } catch (err) {
    out.error = (err as Error)?.message ?? 'unknown';
    console.error(JSON.stringify({ level: 'error', msg: 'demo event run failed', error: out.error }));
  }
  return out;
}

/** Right after a booking (and its Google sync, so the Meet link is usually there): post its event now. The scheduled runs do the rest. */
export async function demoEventsQuietly(): Promise<void> {
  await runDemoEvents({ limit: 3, budgetMs: 5_000 });
}
