import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { runCrocodialSync } from './sync.js';

/**
 * Crocodial's "Lead edited" events (migration 20270427000100). Crocodial (Calllog AI CRM -> Post Data -> Leads -> Lead edited) sends a request
 * to the URL a manager created for the Admin account whenever someone changes a lead in the dialer app. The event's content is NOT trusted
 * or stored as lead data: the key in the URL only says which account changed something, and the server then reads that account's changed
 * leads through the read-only Datalake API, exactly as the scheduled sync does (and with all its rules: mappings, scopes, lead import,
 * Demo Ready and Scheduled handovers). Nothing is ever sent to Crocodial.
 *
 * The key is 32 random bytes (base64url, 43 characters). It is shown once to the manager who creates the link; the database keeps only its
 * SHA-256 and last 4 characters. It may arrive as ?key=..., as "Authorization: Bearer ..." or as "X-Webhook-Secret" (Crocodial's optional
 * sign-in). It is never logged: the request log records the path only, never the query string.
 */
export const LEAD_EVENTS_PATH = '/integrations/crocodial/lead-events';
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

export function newWebhookKey(): { key: string; hash: string; last4: string } {
  const key = randomBytes(32).toString('base64url');
  return { key, hash: webhookKeyHash(key), last4: key.slice(-4) };
}
export const webhookKeyHash = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** The key from the query string, the Authorization header or X-Webhook-Secret; null when none has the right shape. */
export function webhookKeyFrom(query: string | undefined | null, authorization: string | undefined | null, secretHeader: string | undefined | null): string | null {
  for (const v of [query, (authorization ?? '').replace(/^Bearer\s+/i, ''), secretHeader]) {
    const k = (v ?? '').trim();
    if (KEY_RE.test(k)) return k;
  }
  return null;
}

/** What is shown to the manager about the event (its name and Crocodial's lead id); anything else in it is ignored. */
export function eventSummary(body: unknown, query: Record<string, string | undefined> = {}): { event: string | null; lead: number | null } {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const params = b.params && typeof b.params === 'object' ? (b.params as Record<string, unknown>) : {};
  const rawEvent = b.event ?? b.event_name ?? query.event ?? query.event_name;
  const event = typeof rawEvent === 'string' && /^[\w .:-]{1,60}$/.test(rawEvent.trim()) ? rawEvent.trim() : null;
  const rawLead = params.id ?? query['params[id]'] ?? query['params.id'] ?? query.id;
  const n = typeof rawLead === 'number' ? rawLead : typeof rawLead === 'string' && /^\d{1,15}$/.test(rawLead.trim()) ? Number(rawLead.trim()) : NaN;
  return { event, lead: Number.isSafeInteger(n) && n > 0 ? n : null };
}

export interface ReceiveResult { matched: boolean; connectionId?: string; kick?: boolean }

/** Records the event (croc_webhook_receive). Throws only when the database cannot be reached. */
export async function receiveLeadEvent(key: string, summary: { event: string | null; lead: number | null }, db: SupabaseClient = getServiceClient()): Promise<ReceiveResult> {
  const { data, error } = await db.rpc('croc_webhook_receive', { p_token_hash: webhookKeyHash(key), p_event: summary.event, p_lead: summary.lead });
  if (error) throw new Error(`croc_webhook_receive: ${error.message}`);
  return (data ?? { matched: false }) as ReceiveResult;
}

export interface LeadEventReads { reads: number; connections: string[]; error?: string }

/**
 * Reads the leads of the accounts that have an event waiting: one account (after its event; then again while events keep arriving during
 * the read, at most 3 reads), or every waiting account (the 5-minute scheduled check). Each read is the scheduled sync's own read of the
 * leads alone, with a REFRESH context (never a full re-read). Never throws.
 */
export async function runLeadEventReads(opts: { connectionId?: string; budgetMs?: number; env?: NodeJS.ProcessEnv; db?: SupabaseClient;
                                               sync?: typeof runCrocodialSync } = {}): Promise<LeadEventReads> {
  const out: LeadEventReads = { reads: 0, connections: [] };
  if (!opts.db && !hasServiceClient()) return { ...out, error: 'The server has no service key.' };
  const db = opts.db ?? getServiceClient();
  const sync = opts.sync ?? runCrocodialSync;
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  const take = async (connection: string | null): Promise<string[]> => {
    const { data, error } = await db.rpc('croc_webhook_take', { p_connection: connection });
    if (error) throw new Error(`croc_webhook_take: ${error.message}`);
    return Array.isArray(data) ? (data as string[]) : [];
  };
  const read = async (connectionId: string): Promise<void> => {
    await sync({ db, connectionId, env: opts.env, context: 'REFRESH', resources: ['leads'], directory: false, budgetMs: deadline - Date.now() }).catch(() => undefined);
    out.reads += 1;
    if (!out.connections.includes(connectionId)) out.connections.push(connectionId);
  };
  try {
    if (opts.connectionId) {
      // the event already marked this account as started; after each read, read again only if another event arrived during it
      let next: string | undefined = opts.connectionId;
      for (let i = 0; next && i < 3 && deadline - Date.now() > 5_000; i += 1) {
        await read(next);
        next = deadline - Date.now() > 5_000 ? (await take(opts.connectionId))[0] : undefined;
      }
    } else {
      for (const id of await take(null)) {
        if (deadline - Date.now() < 5_000) break; // still pending: the next check reads it
        await read(id);
      }
    }
  } catch (err) {
    out.error = (err as Error).message.slice(0, 200);
  }
  return out;
}
