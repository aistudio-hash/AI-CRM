import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { CrocodialClient, CrocodialError, crocodialToken, safeNextUrl, type ClientOptions, type CrocodialResource } from './client.js';
import { credentialCheck, credentialProblem, reportRuntime, runtimeInfo } from './runtime.js';
import { testCrocodialConnection } from './directory.js';
import { keySecret, openKey } from './keys.js';
import { googleBusy } from '../meetings/worker.js';

/**
 * The read-only Crocodial sync (migration 20270115000200, docs/CROCODIAL_INTEGRATION.md). Runs with the automation dispatch and on the
 * Super Admin's "Sync now", for connections that are switched on AND serve a switched-on, rolled-out department (the database decides).
 *
 * Per connection: the user list is refreshed (so new Crocodial users show up for mapping), then leads, follow-ups, remarks and call logs,
 * each on its own: one failing does not stop or move the others. Per resource the database hands out a lease and says what to fetch (a
 * resumed pull, a full pull, or rows updated since the checkpoint); every page is stored as it arrives, so a pull that runs out of time
 * resumes from the next page on the next run. The checkpoint moves only after a resource was read to the end.
 *
 * Only the fields the CRM needs are kept. Leads (20270304000100) also keep e-mail (for matching), interest, budget, deal value, products,
 * import batch, call due / expected close dates, AI call status and only the custom fields whose keys the Super Admin allowed for the
 * connection; never raw numbers of other kinds, SIM, location or recording files. After the leads are read, the CRM lead links are
 * reconciled in batches (croc_reconcile): separate from the read, resumable, and only for departments whose lead import is switched on.
 */
// the small lists first, the call log (by far the largest) last: a first read that takes several runs never holds the others back
export const SYNC_RESOURCES = ['leads', 'followups', 'remarks', 'call-logs'] as const;
export type SyncResource = (typeof SYNC_RESOURCES)[number];

const ref = z.object({ id: z.number().int().positive() }).passthrough().nullable().optional();
const str = z.string().nullable().optional();
const looseText = z.union([z.string(), z.number()]).nullable().optional();
const leadSchema = z.object({
  id: z.number().int().positive(), name: str, phone_number: str, company: str, city: str, status: str, source: str,
  assigned_to: ref, created_by: ref, called: z.boolean().nullable().optional(), dialer_outcome: str, remark_count: z.number().int().nullable().optional(),
  next_followup_at: str, last_interaction_at: str, created_at: str, updated_at: str,
  // (20270304000100) optional, read defensively: a field of another shape is dropped, never fails the row
  email: z.unknown().optional(), interest: z.unknown().optional(), budget: looseText.or(z.unknown()).optional(), deal_value: z.unknown().optional(),
  products: z.unknown().optional(), import_batch_id: z.unknown().optional(), import_batch: z.unknown().optional(), call_due_date: z.unknown().optional(),
  call_due_at: z.unknown().optional(), expected_close_date: z.unknown().optional(), expected_close_at: z.unknown().optional(), ai_call_status: z.unknown().optional(),
  custom_fields: z.unknown().optional()
}).passthrough();

/** A scalar as short text (numbers too); anything else is dropped. */
export function scalarText(v: unknown, max: number): string | null {
  if (typeof v === 'string') return v.trim() ? v.trim().slice(0, max) : null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v).slice(0, max);
  if (v && typeof v === 'object' && 'name' in (v as Record<string, unknown>)) return scalarText((v as Record<string, unknown>).name, max);
  if (v && typeof v === 'object' && 'id' in (v as Record<string, unknown>)) return scalarText((v as Record<string, unknown>).id, max);
  return null;
}
/** Products as one short line: a list of names or strings, or a string. */
export function productsText(v: unknown): string | null {
  if (Array.isArray(v)) {
    const names = v.map(x => scalarText(x, 120)).filter((x): x is string => !!x);
    return names.length ? names.join(', ').slice(0, 500) : null;
  }
  return scalarText(v, 500);
}
/** The name Crocodial gives a person reference ({id, name}), or null. */
export function personName(v: unknown): string | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? scalarText((v as Record<string, unknown>).name, 200) : null;
}
/** Custom fields: a flat object of scalars (the database keeps only the keys allowed for the connection). */
export function customFields(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 50)) {
    const t = scalarText(x, 200);
    if (t !== null && /^[A-Za-z0-9_.\- ]{1,60}$/.test(k)) out[k] = t;
  }
  return Object.keys(out).length ? out : null;
}
const callSchema = z.object({
  id: z.number().int().positive(), phone_number: str, contact_name: str, call_type: str, call_at: str,
  duration_seconds: z.number().int().nullable().optional(), connected: z.boolean().nullable().optional(), called_by: ref, lead: ref, synced_at: str
}).passthrough();
const followupSchema = z.object({
  id: z.number().int().positive(), lead: ref, phone_number: str, note: str, scheduled_at: str, done: z.boolean().nullable().optional(),
  completed_at: str, created_by: ref, created_at: str, updated_at: str
}).passthrough();
const remarkSchema = z.object({
  id: z.number().int().positive(), lead: ref, phone_number: str, remark: str, written_by: ref, created_at: str, updated_at: str
}).passthrough();

/** Crocodial's row -> what the database stores (the person a record belongs to is only ever its Crocodial user id). */
export const TO_STORE: Record<SyncResource, { schema: z.ZodTypeAny; map: (r: any) => Record<string, unknown> }> = {
  leads: {
    schema: leadSchema,
    map: r => ({ id: r.id, name: r.name ?? null, phone: r.phone_number ?? null, company: r.company ?? null, city: r.city ?? null, status: r.status ?? null,
      source: r.source ?? null, assignedTo: r.assigned_to?.id ?? null, createdBy: r.created_by?.id ?? null, called: r.called ?? null,
      dialerOutcome: r.dialer_outcome ?? null, remarkCount: r.remark_count ?? null, nextFollowupAt: r.next_followup_at ?? null,
      lastInteractionAt: r.last_interaction_at ?? null, createdAt: r.created_at ?? null, updatedAt: r.updated_at ?? null,
      email: scalarText(r.email, 254), interest: scalarText(r.interest, 200), budget: scalarText(r.budget, 40), dealValue: scalarText(r.deal_value, 40),
      products: productsText(r.products), importBatch: scalarText(r.import_batch_id ?? r.import_batch, 80),
      callDueAt: scalarText(r.call_due_at ?? r.call_due_date, 40), expectedCloseAt: scalarText(r.expected_close_at ?? r.expected_close_date, 40),
      aiCallStatus: scalarText(r.ai_call_status, 60), customFields: customFields(r.custom_fields) })
  },
  'call-logs': {
    schema: callSchema,
    map: r => ({ id: r.id, calledBy: r.called_by?.id ?? null, lead: r.lead?.id ?? null, phone: r.phone_number ?? null, contactName: r.contact_name ?? null,
      callType: r.call_type ?? null, callAt: r.call_at ?? null, durationSeconds: r.duration_seconds ?? 0, connected: r.connected ?? null, syncedAt: r.synced_at ?? null })
  },
  followups: {
    schema: followupSchema,
    map: r => ({ id: r.id, createdBy: r.created_by?.id ?? null, lead: r.lead?.id ?? null, phone: r.phone_number ?? null, note: r.note ?? null,
      scheduledAt: r.scheduled_at ?? null, done: r.done ?? null, completedAt: r.completed_at ?? null, createdAt: r.created_at ?? null, updatedAt: r.updated_at ?? null })
  },
  remarks: {
    schema: remarkSchema,
    map: r => ({ id: r.id, writtenBy: r.written_by?.id ?? null, lead: r.lead?.id ?? null, phone: r.phone_number ?? null, remark: r.remark ?? null,
      createdAt: r.created_at ?? null, updatedAt: r.updated_at ?? null })
  }
};

/**
 * (20270417000100) What croc_sync_store_extra keeps besides the mapped fields: each lead's latest remark, and the names Crocodial gives the
 * people on a record (to list Crocodial users missing from the employee list). Kept apart from TO_STORE, whose keys are the shared field
 * map's (shared/crocodialFields.ts).
 */
export const TO_STORE_EXTRA: Record<SyncResource, (r: any) => Record<string, unknown>> = {
  leads: r => ({ id: r.id, assignedTo: r.assigned_to?.id ?? null, createdBy: r.created_by?.id ?? null, latestRemark: scalarText(r.latest_remark, 2000),
    assignedToName: personName(r.assigned_to), createdByName: personName(r.created_by) }),
  'call-logs': r => ({ id: r.id, calledBy: r.called_by?.id ?? null, calledByName: personName(r.called_by) }),
  followups: r => ({ id: r.id, createdBy: r.created_by?.id ?? null, createdByName: personName(r.created_by) }),
  remarks: r => ({ id: r.id, writtenBy: r.written_by?.id ?? null, writtenByName: personName(r.written_by) })
};

/** updated_since in the form the guide shows (an ISO date-time with an offset). */
export const sinceParam = (iso: string | null | undefined): string | undefined => (iso ? new Date(iso).toISOString().replace(/\.\d{3}Z$/, '+00:00') : undefined);

export interface ResourceSummary { resource: SyncResource; outcome: 'DONE' | 'PARTIAL' | 'FAILED' | 'SKIPPED'; pages: number; rows: number; skipped: number; error?: string }
export interface ReconcileSummary { batches: number; processed: number; created: number; updated: number; held: number; failed: number; pending: number; enabled: boolean; error?: string }
export interface DemoReadySummary { processed: number; handedOver: number; /** a Business Associate's own leads put on their Demos board (20270422000100; absent before it) */ ownLead?: number; preview: number; waiting: number; failed: number; mode?: string; error?: string }
export interface ScheduledSummary { booked: number; pendingDetails: number; slotUnavailable: number; alreadyBooked: number; preview: number; waiting: number; failed: number; mode?: string; error?: string }
export interface ConnectionSummary { connectionId: string; health: string; resources: ResourceSummary[]; error?: string; reconcile?: ReconcileSummary; demoReady?: DemoReadySummary; scheduled?: ScheduledSummary }
export interface CrocodialSyncSummary { connections: ConnectionSummary[]; requests: number; note?: string }

type Begin = { ok: boolean; reason?: string; full?: boolean; since?: string | null; page?: number };

async function rpc<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** At most this many pages (of 500 rows) of one resource per scheduled run; a longer read continues on the next run. Sync now is not capped
 * (only by its time budget), so a full read the Super Admin starts finishes in one press. */
export const MAX_PAGES_PER_RUN = 10;

/** How often a connection is due: CROCODIAL_SYNC_EVERY_MINUTES (5, 10, 15, 20, 30 or 60; default 60). The Worker's tick uses the same setting. */
export function syncEveryMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number((env.CROCODIAL_SYNC_EVERY_MINUTES ?? '').trim());
  return [5, 10, 15, 20, 30, 60].includes(n) ? n : 60;
}

/**
 * "Not synced within ..." as croc_sync_due receives it: the setting less half a tick of the Worker's 5-minute cron. A run stamps its
 * connection a few seconds AFTER its tick, so at the next tick the stamp was always a few seconds younger than the full interval and the
 * connection was "not due yet": an hourly setting synced every two hours. With the margin, the tick that is due finds the connection due.
 */
export const DUE_MARGIN_SECONDS = 150;
export function dueInterval(env: NodeJS.ProcessEnv = process.env): string {
  return `${syncEveryMinutes(env) * 60 - DUE_MARGIN_SECONDS} seconds`;
}

/**
 * The page a pull starts on. A new pull starts on page 1. A pull that stopped part-way (time budget, page cap, an error) resumes on a later run,
 * and by then rows may have left Crocodial's list before the stopping point (a lead deleted, say): every later row moves up, and the first rows
 * of the page it stopped on would slide onto the page already read and be skipped, and after a full read wrongly marked missing. So it re-reads
 * the last page it stored as well: a shift of up to one page (500 rows) is covered. The cost is one request; the rows read twice are unchanged
 * and are not rewritten (croc_sync_store skips them). Crocodial's list order is not documented, so this does not assume one. (CROC-05)
 */
export const resumePage = (page: number | null | undefined): number => (page && page > 1 ? page - 1 : 1);

/** How many Admin accounts a run reads at the same time (each has its own token and rows). */
export const CONNECTION_CONCURRENCY = 2;

/**
 * One resource of one connection: begin (lease), pages until done, out of time or MAX_PAGES_PER_RUN, finish. Never throws for Crocodial's
 * errors. fullEvery: the periodic full re-read ('7 days' for Sync now); null for scheduled runs, which then never re-read everything on
 * their own (only the very first pull of a connection is full).
 */
async function syncResource(db: SupabaseClient, client: CrocodialClient, connectionId: string, resource: SyncResource, deadline: number, fullEvery: string | null, maxPages: number): Promise<ResourceSummary> {
  const b = await rpc<Begin>(db, 'croc_sync_begin', { p_connection: connectionId, p_resource: resource, p_full_every: fullEvery });
  if (!b.ok) return { resource, outcome: 'SKIPPED', pages: 0, rows: 0, skipped: 0, error: b.reason };
  const { schema, map } = TO_STORE[resource];
  let url: string | null = client.url(resource as CrocodialResource, { per_page: 500, updated_since: b.full ? undefined : sinceParam(b.since), page: resumePage(b.page) });
  let pages = 0;
  let rows = 0;
  let skipped = 0;
  try {
    while (url) {
      if (Date.now() > deadline || pages >= maxPages) {
        await rpc(db, 'croc_sync_finish', { p_connection: connectionId, p_resource: resource, p_outcome: 'PARTIAL', p_pages: pages, p_skipped: skipped });
        return { resource, outcome: 'PARTIAL', pages, rows, skipped };
      }
      const p = await client.page(url);
      pages += 1;
      const good: Record<string, unknown>[] = [];
      const extra: Record<string, unknown>[] = [];
      for (const r of p.rows) {
        const v = schema.safeParse(r);
        if (v.success) { good.push(map(v.data)); extra.push(TO_STORE_EXTRA[resource](v.data)); }
        else skipped += 1;
      }
      const next = safeNextUrl(url, p.meta.next_page_url);
      const nextPage = next ? Number(new URL(next).searchParams.get('page')) : null;
      rows += await rpc<number>(db, 'croc_sync_store', { p_connection: connectionId, p_resource: resource, p_rows: good, p_next_page: nextPage });
      await storeExtra(db, connectionId, resource, extra);
      url = next;
    }
    await rpc(db, 'croc_sync_finish', { p_connection: connectionId, p_resource: resource, p_outcome: 'DONE', p_pages: pages, p_skipped: skipped });
    return { resource, outcome: 'DONE', pages, rows, skipped };
  } catch (err) {
    const message = err instanceof CrocodialError ? err.message : 'The sync of this resource failed.';
    await rpc(db, 'croc_sync_finish', { p_connection: connectionId, p_resource: resource, p_outcome: 'FAILED', p_pages: pages, p_skipped: skipped, p_error: message })
      .catch(() => undefined);
    if (err instanceof CrocodialError && (err.health === 'AUTH_FAILED' || err.health === 'DISABLED_AT_SOURCE')) throw err;
    return { resource, outcome: 'FAILED', pages, rows, skipped, error: message };
  }
}

/**
 * The page's latest remarks and people's names (20270417000100). Best-effort and never throws: the records themselves are already stored,
 * and a database without that migration yet (the app deployed first) keeps syncing without them. Returns the error, if any.
 */
export async function storeExtra(db: SupabaseClient, connectionId: string, resource: SyncResource, rows: Record<string, unknown>[]): Promise<string | null> {
  if (!rows.length) return null;
  try {
    const { error } = await db.rpc('croc_sync_store_extra', { p_connection: connectionId, p_resource: resource, p_rows: rows });
    return error && !isMissingFunction(error) ? error.message.slice(0, 200) : null;
  } catch (err) {
    return (err as Error).message.slice(0, 200);
  }
}
const isMissingFunction = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? '');

/**
 * Sync the connections that are due (or one connection, for "Sync now"). Stops starting new pages at the time budget; a pull in
 * progress resumes next run. Never throws.
 */
export async function runCrocodialSync(
  opts: ClientOptions & { db?: SupabaseClient; connectionId?: string; budgetMs?: number; env?: NodeJS.ProcessEnv; context?: 'SYNC' | 'REFRESH' } = {}
): Promise<CrocodialSyncSummary> {
  const out: CrocodialSyncSummary = { connections: [], requests: 0 };
  if (!opts.db && !hasServiceClient()) return { ...out, note: 'The server has no service key.' };
  const db = opts.db ?? getServiceClient();
  const deadline = Date.now() + (opts.budgetMs ?? 15_000);
  let due: { id: string; credentialRef: string | null; tokenCiphertext?: string | null }[];
  try {
    // Sync now (one connection) is always due; scheduled runs only for connections not synced within the setting
    due = await rpc(db, 'croc_sync_due', { p_connection: opts.connectionId ?? null, p_min_interval: dueInterval(opts.env) });
  } catch (err) {
    return { ...out, note: (err as Error).message.slice(0, 200) };
  }
  // One connection, start to finish. Crocodial's errors become the connection's health.
  const syncOne = async (c: (typeof due)[number], summary: ConnectionSummary): Promise<void> => {
    // a key stored by the CRM comes first; one this server can no longer decrypt (AUTOMATION_SECRET_KEY changed) is never guessed around:
    // the connection is marked "Key needs to be entered again" and skipped
    const secret = keySecret(opts.env);
    if (c.tokenCiphertext && !secret) {
      // This server has no AUTOMATION_SECRET_KEY at all (for example an old deployment that still receives the scheduled call): it
      // cannot tell whether the key is good, so it only reports itself and leaves the read (and the health) to a server that has it.
      await reportRuntime(db, c.id, runtimeInfo(opts.env), { nameValid: false, detected: false, formatValid: false }, opts.context ?? 'SYNC');
      summary.health = 'KEY_UNREADABLE';
      summary.error = 'Skipped: this server has no AUTOMATION_SECRET_KEY, so it cannot open the stored key; a server that has it reads this connection.';
      return;
    }
    const stored = c.tokenCiphertext ? openKey(c.tokenCiphertext, secret) : null;
    if (c.tokenCiphertext && !stored) {
      summary.health = 'KEY_UNREADABLE';
      summary.error = 'Key needs to be entered again.';
      await db.rpc('croc_connection_status', { p_connection: c.id, p_health: 'KEY_UNREADABLE', p_error: null });
      return;
    }
    const token = stored ?? crocodialToken(c.credentialRef, opts.env);
    if (!token && !c.credentialRef) {
      summary.health = 'NO_CREDENTIAL';
      summary.error = 'No Crocodial key has been entered for this connection yet.';
      await db.rpc('croc_connection_status', { p_connection: c.id, p_health: 'NO_CREDENTIAL', p_error: summary.error });
      return;
    }
    if (!token) {
      // A server without the token never marks a connection broken while another server (for example the Cloudflare Worker, when an
      // old Vercel deployment still receives the scheduled call) has a valid one: it leaves the read to that server.
      const rt = runtimeInfo(opts.env);
      const check = credentialCheck(c.credentialRef, opts.env);
      const seen = await reportRuntime(db, c.id, rt, check, opts.context ?? 'SYNC');
      summary.health = 'NO_CREDENTIAL';
      if (seen.otherHasCredential) {
        summary.error = 'Skipped: this server has no token; another server that has it reads this connection.';
        return;
      }
      summary.error = credentialProblem(c.credentialRef ?? '', check, rt);
      await db.rpc('croc_connection_status', { p_connection: c.id, p_health: 'NO_CREDENTIAL', p_error: summary.error });
      return;
    }
    // the account's users first: a new Crocodial user appears for mapping, a removed one is marked missing
    const dir = await testCrocodialConnection(c, { ...opts, deadline: opts.deadline ?? deadline, db, context: opts.context ?? 'SYNC', token: stored ?? undefined });
    out.requests += dir.requests;
    if (!dir.ok) {
      summary.health = dir.health;
      summary.error = dir.message;
      return;
    }
    // the client knows the run's deadline, so a 429 never waits a minute past it (the pull resumes on the next run instead)
    const client = new CrocodialClient(token, { ...opts, deadline: opts.deadline ?? deadline });
    try {
      // Sync now (one connection): the weekly full re-read when due, and no page cap; scheduled runs: top-ups only, at most MAX_PAGES_PER_RUN.
      // An employee's Refresh reads one connection too, but never starts the full re-read: that rewrites every row of the account and
      // belongs to the Super Admin's Sync now (docs/CROCODIAL_INTEGRATION.md), not to a button any mapped employee can press at midday.
      const fullEvery = opts.connectionId && (opts.context ?? 'SYNC') !== 'REFRESH' ? '7 days' : null;
      const maxPages = opts.connectionId ? Number.POSITIVE_INFINITY : MAX_PAGES_PER_RUN;
      for (const r of SYNC_RESOURCES) summary.resources.push(await syncResource(db, client, c.id, r, deadline, fullEvery, maxPages));
      // the CRM lead links: after the read, in batches, within the same time budget (what is left continues on the next run)
      summary.reconcile = await reconcileLeads(db, c.id, deadline);
      // Demo Ready -> Business Associate (20270413000100): after the reconciliation, so the CRM links exist; Off unless a manager switched it on
      summary.demoReady = await demoReadyHandovers(db, c.id, deadline);
      // Scheduled -> Appointo booking (20270423000200): the demo is booked at the time Crocodial holds; Off unless a manager chose the statuses
      summary.scheduled = await scheduledBookings(db, c.id, deadline);
      const failed = summary.resources.find(r => r.outcome === 'FAILED');
      summary.health = failed ? 'ERROR' : 'OK';
      await db.rpc('croc_connection_status', { p_connection: c.id, p_health: failed ? 'ERROR' : 'OK', p_error: failed ? `${failed.resource}: ${failed.error}` : null });
    } catch (err) {
      const e = err as CrocodialError;
      summary.health = e.health;
      summary.error = e.message;
      await db.rpc('croc_connection_status', { p_connection: c.id, p_health: e.health, p_error: e.message });
    }
    out.requests += client.requests;
  };
  // Each Admin account has its own token (so its own Crocodial rate limit) and its own rows, so accounts are read side by side, at most
  // CONNECTION_CONCURRENCY at a time: read one after another, five accounts did not fit the scheduled run's time budget and the last ones
  // in the list were cut off run after run. A small pool keeps the database's share of a 4-core server modest.
  const queue = [...(due ?? [])];
  const worker = async (): Promise<void> => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      if (Date.now() > deadline) return;
      const summary: ConnectionSummary = { connectionId: c.id, health: 'OK', resources: [] };
      out.connections.push(summary);
      try {
        await syncOne(c, summary);
      } catch (err) {
        // one account's unexpected failure never stops the others
        summary.health = 'ERROR';
        summary.error = (err as Error).message?.slice(0, 200) || 'The sync of this connection failed.';
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONNECTION_CONCURRENCY, queue.length) }, worker));
  return out;
}

/** Batches of croc_reconcile until nothing is waiting or the time is up. Never throws (the read already succeeded). */
export async function reconcileLeads(db: SupabaseClient, connectionId: string, deadline: number, batch = 200): Promise<ReconcileSummary> {
  const out: ReconcileSummary = { batches: 0, processed: 0, created: 0, updated: 0, held: 0, failed: 0, pending: 0, enabled: false };
  try {
    while (Date.now() < deadline && out.batches < 50) {
      const r = await rpc<{ processed?: number; created?: number; updated?: number; held?: number; failed?: number; pending?: number; enabled?: boolean; skipped?: string }>(
        db, 'croc_reconcile', { p_connection: connectionId, p_limit: batch });
      out.batches += 1;
      if (r.skipped) { out.error = r.skipped; break; }
      out.enabled = !!r.enabled;
      out.processed += r.processed ?? 0; out.created += r.created ?? 0; out.updated += r.updated ?? 0; out.held += r.held ?? 0; out.failed += r.failed ?? 0;
      out.pending = r.pending ?? 0;
      if (!r.enabled || (r.processed ?? 0) < batch) break;
    }
  } catch (err) {
    out.error = (err as Error).message.slice(0, 200);
  }
  return out;
}

/** Acts on the account's recorded changes into a Demo Ready status (croc_demo_ready_process). Never throws: before the migration is run, or
 *  on any error, the sync's own result is unchanged and the summary carries the error. */
export async function demoReadyHandovers(db: SupabaseClient, connectionId: string, deadline: number, limit = 200): Promise<DemoReadySummary> {
  // out of time: the changes stay recorded and waiting, and the next run acts on them
  if (Date.now() > deadline) return { processed: 0, handedOver: 0, preview: 0, waiting: 0, failed: 0, error: 'Left for the next run (no time left in this one).' };
  try {
    const r = await rpc<Partial<DemoReadySummary>>(db, 'croc_demo_ready_process', { p_connection: connectionId, p_limit: limit });
    return { processed: r?.processed ?? 0, handedOver: r?.handedOver ?? 0, ownLead: r?.ownLead ?? 0, preview: r?.preview ?? 0, waiting: r?.waiting ?? 0, failed: r?.failed ?? 0, mode: r?.mode };
  } catch (err) {
    return { processed: 0, handedOver: 0, preview: 0, waiting: 0, failed: 0, error: (err as Error).message.slice(0, 200) };
  }
}

type BusyFn = (ids: string[], from: Date, to: Date) => Promise<Record<string, { start: string; end: string }[]>>;
const DAY_MS = 86_400_000;

/**
 * Books the demos of leads that moved into a "Scheduled" status (Appointo V1, 20270423000200). The database settles what it can alone
 * (switched off, no CRM lead yet, missing date / product: Pending scheduling details) and returns the requests ready to book with their
 * candidate Business Associates; their Google busy times are read here (a calendar that cannot be read counts as busy, as for a booking by
 * hand), then each is booked by croc_schedule_book as the lead's Telecaller, with every allocation rule of demo_book. A time that is not free
 * is never booked: the request records the next free times instead. Never throws: before the migration is run, or on any error, the
 * sync's own result is unchanged and the summary carries the error.
 */
export async function scheduledBookings(db: SupabaseClient, connectionId: string, deadline: number, limit = 50,
                                        busy: BusyFn = (ids, from, to) => googleBusy(ids, from, to, db, { onError: 'busy' })): Promise<ScheduledSummary> {
  const out: ScheduledSummary = { booked: 0, pendingDetails: 0, slotUnavailable: 0, alreadyBooked: 0, preview: 0, waiting: 0, failed: 0 };
  if (Date.now() > deadline) return { ...out, error: 'Left for the next run (no time left in this one).' };
  try {
    const r = await rpc<{ ready?: { id: number; startsAt: string; candidates?: string[] }[]; waiting?: number; pendingDetails?: number; preview?: number; failed?: number; mode?: string }>(
      db, 'croc_schedule_prepare', { p_connection: connectionId, p_limit: limit });
    out.mode = r?.mode; out.waiting = r?.waiting ?? 0; out.pendingDetails = r?.pendingDetails ?? 0; out.preview = r?.preview ?? 0; out.failed = r?.failed ?? 0;
    for (const item of r?.ready ?? []) {
      // what is not booked in this run stays waiting and is prepared again on the next one
      if (Date.now() > deadline) { out.waiting += 1; continue; }
      const start = new Date(item.startsAt);
      let b: Record<string, unknown> = {};
      // the requested day and the three after it: the window the alternatives are taken from when the time asked for is not free
      try { b = await busy(item.candidates ?? [], new Date(start.getTime() - DAY_MS), new Date(start.getTime() + 4 * DAY_MS)); } catch { b = {}; }
      try {
        const res = await rpc<{ outcome?: string }>(db, 'croc_schedule_book', { p_id: item.id, p_busy: b });
        switch (res?.outcome) {
          case 'BOOKED': out.booked += 1; break;
          case 'PENDING_DETAILS': out.pendingDetails += 1; break;
          case 'SLOT_UNAVAILABLE': out.slotUnavailable += 1; break;
          case 'ALREADY_BOOKED': out.alreadyBooked += 1; break;
          case 'FAILED': out.failed += 1; break;
          default: break;
        }
      } catch {
        out.failed += 1;
      }
    }
  } catch (err) {
    out.error = (err as Error).message.slice(0, 200);
  }
  return out;
}

/** With the automation dispatch: a short, best-effort run. */
export async function crocodialSyncQuietly(budgetMs = 15_000): Promise<CrocodialSyncSummary | { error: string }> {
  return runCrocodialSync({ budgetMs }).catch(err => ({ error: err instanceof Error ? err.message : 'failed' }));
}
