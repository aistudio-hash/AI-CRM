import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { leadSheetRowToRaw, leadSheetUploadSchema, type LeadSheetConnectResult, type LeadSheetConnection, type LeadSheetUploadResult } from '../../shared/leadSheet.js';
import { prepareLeadUploadRow } from '../../shared/leadUpload.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { unwrap } from '../repositories/base.js';

/**
 * Upload Leads from Google Sheets (docs/LEAD_SHEET_UPLOAD.md, migration 20270616000100).
 *
 * A Sales employee who may upload leads connects their sheet: the CRM makes a secret key (shown once, inside the Apps Script), keeps only its
 * SHA-256 hash, and "Amuwa CRM > Upload All New Leads" sends the rows. Each row is prepared with the Excel upload's own rules (prepareLeadUploadRow)
 * and saved by the database AS the person who connected the sheet (lead_sheet_apply -> lead_upload_rows -> create_lead). Nothing a sheet says (an
 * employee e-mail, a department) is permission: the database checks who that person may give leads to. No service-role key ever leaves the server.
 */
const KEY_PREFIX = 'crmls_';
const KEY_PATTERN = /^crmls_[A-Za-z0-9_-]{43}$/;

export const leadSheetKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');

/** The key the sheet sends ("Authorization: Bearer crmls_..."), checked for its shape before the database is asked. */
export function leadSheetKeyFrom(header: string | undefined): string {
  const key = (header ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!KEY_PATTERN.test(key)) throw new AppError('UNAUTHENTICATED', 'This key is not valid. Copy the script again from the CRM: Upload Leads > Google Sheets.');
  return key;
}

export class LeadSheetService {
  constructor(private readonly db: SupabaseClient) {}

  async connection(): Promise<LeadSheetConnection | null> {
    return unwrap(await this.db.rpc('lead_sheet_connection_get')) as LeadSheetConnection | null;
  }

  /** Connects the sheet, or replaces the key (the old script stops working at once). The key is returned once and never stored. */
  async connect(): Promise<LeadSheetConnectResult> {
    const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const connection = unwrap(await this.db.rpc('lead_sheet_connection_create', { p_key_hash: leadSheetKeyHash(key), p_key_hint: key.slice(-4) })) as LeadSheetConnection;
    return { connection, key };
  }

  async disconnect(): Promise<{ revoked: boolean }> {
    return unwrap(await this.db.rpc('lead_sheet_connection_revoke')) as { revoked: boolean };
  }
}

/** "Connect to Amuwa CRM" / "Check Upload History" in the sheet: is the key valid, and what has this connection uploaded. */
export async function checkLeadSheet(authorization: string | undefined): Promise<LeadSheetConnection & { connectedAs: string }> {
  const keyHash = leadSheetKeyHash(leadSheetKeyFrom(authorization));
  if (!hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'The Google Sheets upload is not set up on the server.');
  return unwrap(await getServiceClient().rpc('lead_sheet_check', { p_key_hash: keyHash })) as LeadSheetConnection & { connectedAs: string };
}

/** One "Upload" from the sheet (no CRM login: the key names the connection, the database acts as its owner). */
export async function runLeadSheetUpload(authorization: string | undefined, body: unknown): Promise<LeadSheetUploadResult> {
  const keyHash = leadSheetKeyHash(leadSheetKeyFrom(authorization));
  const input = parse(leadSheetUploadSchema, body);
  if (!hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'The Google Sheets upload is not set up on the server.');
  const rows = input.rows.map(sheetRow => {
    const raw = leadSheetRowToRaw(sheetRow);
    const p = prepareLeadUploadRow(raw);
    const { row: _row, ...values } = raw;
    return { row: p.row, importKey: sheetRow.importKey, ...(p.fields ?? {}), services: p.services, assignee: p.assignee, problem: p.problem, raw: values };
  });
  const contentHash = createHash('sha256').update(`${input.uploadId}:${input.rows.map(r => r.importKey).sort().join(',')}`, 'utf8').digest('hex');
  return unwrap(await getServiceClient().rpc('lead_sheet_apply', {
    p_key_hash: keyHash, p_upload: input.uploadId, p_sheet: input.sheetName ?? '', p_hash: contentHash, p_rows: rows
  })) as LeadSheetUploadResult;
}
