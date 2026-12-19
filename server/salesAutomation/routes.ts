import type { Context, Hono } from 'hono';
import type { ZodTypeAny, z } from 'zod';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { enforce, type BucketResult } from '../http/rateLimit.js';
import { parse } from '../http/validate.js';
import {
  salesAutomationActivitiesQuerySchema, salesAutomationEmployeesQuerySchema, salesAutomationLeadIdSchema, salesAutomationLeadsQuerySchema,
  salesAutomationNoQuerySchema, salesAutomationSyncQuerySchema, salesLeadsBulkBodySchema, salesLeadsBulkImportIdSchema, salesLeadsBulkImportQuerySchema,
  salesLeadsBulkImportsQuerySchema, salesLeadsBulkValidateBodySchema
} from '../../shared/validation.js';
import { bulkRowsForDatabase, failedRowsCsv, prepareBulkRows } from './bulk.js';
import { salesAutomationKeyFrom, salesAutomationKeyHash } from './key.js';
import { decodeCursor, encodeCursor, type SyncCursor } from './cursor.js';

/**
 * The external, read-only Sales Automation feed: /api/v1/sales-automation/* (docs/SALES_AUTOMATION_API.md; migration 20270518000100).
 *
 * Not a signed-in person's route: the caller is another server, identified by an integration key ("Authorization: Bearer sak_...") whose hash
 * the database holds together with the departments it may read. The server calls self-authorizing functions through the service client; every
 * function checks the key again and applies the integration's department list, so nothing here decides who sees what. The service-role key
 * stays on this server and is never sent anywhere.
 */
export const SALES_AUTOMATION_BASE = '/sales-automation';

interface Integration { id: string; name: string; rate_limit_per_minute: number; departments: string[] }
interface Deps { clientIp: (c: Context) => string }
interface Pagination { page: number; limit: number; total: number; has_more: boolean }

const envelope = (c: Context, message: string, data: unknown, pagination?: Pagination) =>
  c.json({ success: true, message, data, ...(pagination ? { pagination } : {}) });

function rateHeaders(c: Context, r: BucketResult) {
  c.header('RateLimit-Limit', String(r.max_hits));
  c.header('RateLimit-Remaining', String(Math.max(0, r.max_hits - r.hits)));
  c.header('RateLimit-Reset', String(Math.max(0, Math.ceil((new Date(r.reset_at).getTime() - Date.now()) / 1000))));
}

/** The database signals a refused key with "UNAUTHENTICATED: ..."; fromDatabaseError does not know that prefix. */
function databaseFailure(error: { message?: string; code?: string }): AppError {
  if (/^UNAUTHENTICATED:/.test(error.message ?? '')) return new AppError('UNAUTHENTICATED', 'A valid integration key is required.');
  return fromDatabaseError(error as never);
}

/** Query string -> object. A name sent twice is refused, not silently reduced to one of its values. */
function queryOf(c: Context): Record<string, string> {
  const out: Record<string, string> = {};
  const url = new URL(c.req.url);
  for (const key of new Set(url.searchParams.keys())) {
    const values = url.searchParams.getAll(key);
    if (values.length > 1) throw new AppError('VALIDATION_ERROR', `The parameter "${key}" is given more than once.`);
    out[key] = values[0];
  }
  return out;
}
const validated = <S extends ZodTypeAny>(schema: S, c: Context): z.infer<S> => parse(schema, queryOf(c));

export function registerSalesAutomationRoutes(app: Hono<any>, { clientIp }: Deps) {
  /** Every request: a flood limit per address (before any key work), the key, then the integration's own quota. */
  async function authorize(c: Context): Promise<{ integration: Integration; hash: string; meta: { request_id: string; ip: string } }> {
    const ip = clientIp(c);
    await enforce([{ key: `sa:ip:${ip}`, limit: 600, window: 60 }], 'memory');
    if (!hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'The server has no service key.');
    let hash: string;
    try {
      hash = salesAutomationKeyHash(salesAutomationKeyFrom(c.req.header('authorization')));
    } catch (err) {
      await enforce([{ key: `sa:bad:${ip}`, limit: 30, window: 300 }], 'memory'); // guessing is slowed down; the first 30 are answered 401
      throw err;
    }
    const { data, error } = await getServiceClient().rpc('sales_automation_authenticate', { p_key_hash: hash });
    if (error) throw databaseFailure(error);
    if (!data) {
      await enforce([{ key: `sa:bad:${ip}`, limit: 30, window: 300 }], 'memory');
      throw new AppError('UNAUTHENTICATED', 'A valid integration key is required.');
    }
    const integration = data as Integration;
    rateHeaders(c, await enforce([{ key: `sa:key:${integration.id}`, limit: integration.rate_limit_per_minute, window: 60 }], 'shared'));
    return { integration, hash, meta: { request_id: c.get('requestId') ?? '', ip } };
  }

  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await getServiceClient().rpc(name, args);
    if (error) throw databaseFailure(error);
    return data as T;
  }
  // a filter the caller did not send is simply absent (the database treats null and absent alike, but a smaller payload is easier to read in logs)
  const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

  const listRoute = (path: string, rpc: string, schema: ZodTypeAny, what: string) =>
    app.get(`${SALES_AUTOMATION_BASE}${path}`, async c => {
      const { hash, meta } = await authorize(c);
      const q = validated(schema, c) as Record<string, unknown>;
      const r = await call<{ items: unknown[]; total: number; page: number; limit: number; has_more: boolean }>(rpc, { p_key_hash: hash, p_filters: defined(q), p_meta: meta });
      return envelope(c, `${what} retrieved successfully.`, r.items, { page: r.page, limit: r.limit, total: Number(r.total), has_more: r.has_more });
    });

  // A. GET /leads
  listRoute('/leads', 'sales_automation_leads', salesAutomationLeadsQuerySchema, 'Leads');

  // C. GET /leads/sync - registered BEFORE /leads/:leadId, or "sync" would be read as a lead id
  app.get(`${SALES_AUTOMATION_BASE}/leads/sync`, async c => {
    const { hash, meta } = await authorize(c);
    const { cursor, ...filters } = validated(salesAutomationSyncQuerySchema, c);
    const r = await call<{ items: unknown[]; deleted: unknown[]; has_more: boolean; cursor: SyncCursor; server_time: string; settled_until: string }>(
      'sales_automation_sync', { p_key_hash: hash, p_filters: defined(filters), p_cursor: cursor ? decodeCursor(cursor) : null, p_meta: meta });
    return c.json({
      success: true,
      message: 'Lead changes retrieved successfully.',
      data: { items: r.items, deleted: r.deleted },
      sync: { next_cursor: encodeCursor(r.cursor), has_more: r.has_more, server_time: r.server_time, settled_until: r.settled_until, count: r.items.length, deleted_count: r.deleted.length }
    });
  });

  // G. Bulk upload of leads (Google Sheets). Only for a key the Managing Director switched "lead upload" on for (the database checks it).
  // Registered BEFORE /leads/:leadId, or "bulk" would be read as a lead id.
  async function bulkBody(c: Context): Promise<unknown> {
    if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) throw new AppError('VALIDATION_ERROR', 'Send the request as JSON (Content-Type: application/json).');
    try { return await c.req.json(); } catch { throw new AppError('VALIDATION_ERROR', 'The request body is not valid JSON.'); }
  }
  /** The write routes also have their own, smaller quota: a sheet sends a few requests, never hundreds a minute. */
  async function bulkQuota(integrationId: string) {
    await enforce([{ key: `sa:bulk:${integrationId}`, limit: 30, window: 60 }], 'shared');
  }
  const bulkMessage = (r: { dry_run: boolean; replayed: boolean; summary: Record<string, number> }) =>
    r.dry_run ? 'Leads checked. Nothing was saved.' : r.replayed ? 'This batch was already processed. The first result is returned and nothing was created again.'
      : `Leads processed: ${r.summary.created} created, ${r.summary.duplicates} duplicate, ${r.summary.invalid + r.summary.failed} not created.`;

  app.post(`${SALES_AUTOMATION_BASE}/leads/bulk/validate`, async c => {
    const { integration, hash, meta } = await authorize(c);
    await bulkQuota(integration.id);
    const body = parse(salesLeadsBulkValidateBodySchema, await bulkBody(c));
    const r = await call<{ dry_run: boolean; replayed: boolean; summary: Record<string, number> }>('sales_automation_leads_bulk', {
      p_key_hash: hash, p_batch_id: body.batch_id ?? `validate-${crypto.randomUUID()}`, p_file_name: body.file_name ?? null,
      p_rows: bulkRowsForDatabase(prepareBulkRows(body.leads)), p_dry_run: true, p_meta: meta
    });
    return envelope(c, bulkMessage(r), r);
  });

  app.post(`${SALES_AUTOMATION_BASE}/leads/bulk`, async c => {
    const { integration, hash, meta } = await authorize(c);
    await bulkQuota(integration.id);
    const body = parse(salesLeadsBulkBodySchema, await bulkBody(c));
    const r = await call<{ dry_run: boolean; replayed: boolean; summary: Record<string, number> }>('sales_automation_leads_bulk', {
      p_key_hash: hash, p_batch_id: body.batch_id, p_file_name: body.file_name ?? null,
      p_rows: bulkRowsForDatabase(prepareBulkRows(body.leads)), p_dry_run: false, p_meta: meta
    });
    return envelope(c, bulkMessage(r), r);
  });

  // the import history of this key
  app.get(`${SALES_AUTOMATION_BASE}/leads/bulk`, async c => {
    const { hash, meta } = await authorize(c);
    const q = validated(salesLeadsBulkImportsQuerySchema, c);
    const r = await call<{ items: unknown[]; total: number; page: number; limit: number; has_more: boolean }>('sales_automation_lead_imports', { p_key_hash: hash, p_filters: defined(q), p_meta: meta });
    return envelope(c, 'Imports retrieved successfully.', r.items, { page: r.page, limit: r.limit, total: Number(r.total), has_more: r.has_more });
  });

  // one import; ?format=csv gives the rows that were not created, to fix and send again
  app.get(`${SALES_AUTOMATION_BASE}/leads/bulk/:importId`, async c => {
    const { hash, meta } = await authorize(c);
    const { importId } = parse(salesLeadsBulkImportIdSchema, { importId: c.req.param('importId') });
    const { format } = validated(salesLeadsBulkImportQuerySchema, c);
    const r = await call<{ rows: { row: number; status: string; message: string | null; data?: Record<string, unknown> | null }[] }>('sales_automation_lead_import', { p_key_hash: hash, p_import: importId, p_meta: meta });
    if (format === 'csv') {
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="failed-rows-${importId}.csv"`);
      c.header('Cache-Control', 'no-store');
      return c.body(failedRowsCsv(r.rows));
    }
    return envelope(c, 'Import retrieved successfully.', r);
  });

  // B. GET /leads/:leadId
  app.get(`${SALES_AUTOMATION_BASE}/leads/:leadId`, async c => {
    const { hash, meta } = await authorize(c);
    const { leadId } = parse(salesAutomationLeadIdSchema, { leadId: c.req.param('leadId') });
    validated(salesAutomationNoQuerySchema, c); // no parameters
    return envelope(c, 'Lead retrieved successfully.', await call('sales_automation_lead', { p_key_hash: hash, p_lead: leadId, p_meta: meta }));
  });

  // F. GET /leads/:leadId/activities
  app.get(`${SALES_AUTOMATION_BASE}/leads/:leadId/activities`, async c => {
    const { hash, meta } = await authorize(c);
    const { leadId } = parse(salesAutomationLeadIdSchema, { leadId: c.req.param('leadId') });
    const q = validated(salesAutomationActivitiesQuerySchema, c);
    const r = await call<{ items: unknown[]; total: number; page: number; limit: number; has_more: boolean }>('sales_automation_lead_activities', { p_key_hash: hash, p_lead: leadId, p_filters: defined(q), p_meta: meta });
    return envelope(c, 'Lead activities retrieved successfully.', r.items, { page: r.page, limit: r.limit, total: Number(r.total), has_more: r.has_more });
  });

  // D. GET /departments - the integration's Sales departments with their CEO, Department Head, teams and Team Leads
  app.get(`${SALES_AUTOMATION_BASE}/departments`, async c => {
    const { hash, meta } = await authorize(c);
    validated(salesAutomationNoQuerySchema, c);
    return envelope(c, 'Departments retrieved successfully.', await call('sales_automation_departments', { p_key_hash: hash, p_meta: meta }));
  });

  // E. GET /employees
  listRoute('/employees', 'sales_automation_employees', salesAutomationEmployeesQuerySchema, 'Employees');
}
