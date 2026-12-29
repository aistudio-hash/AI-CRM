import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { leadSheetUploadSchema, prepareLeadSheetRow, type LeadSheetConnectResult, type LeadSheetStatus, type LeadSheetUploadResult } from '../../shared/leadSheet.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { unwrap } from '../repositories/base.js';

/**
 * Upload Leads from Google Sheets with a personal connection (docs/PERSONAL_LEAD_SHEET.md, migration 20270709000200).
 *
 * A Sales employee gets a secret key from the CRM (shown once; only its SHA-256 hash is kept) and types it into their sheet's "Connect to Amuwa CRM".
 * The sheet sends its rows with that key; each row is checked with the Upload Leads rules and saved by the database AS that employee
 * (personal_sheet_apply). Nothing a sheet says (an employee e-mail, a department) is permission. The service-role key never leaves the server.
 */
const KEY_PREFIX = 'crmls_';
const KEY_PATTERN = /^crmls_[A-Za-z0-9_-]{43}$/;

export const leadSheetKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');

/** The key the sheet sends ("Authorization: Bearer crmls_..."), checked for its shape before the database is asked. */
export function leadSheetKeyFrom(header: string | undefined): string {
  const key = (header ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!KEY_PATTERN.test(key)) throw new AppError('UNAUTHENTICATED', 'This key is not valid. Get your key in the CRM: Upload Leads > Get my key.');
  return key;
}

export class LeadSheetService {
  constructor(private readonly db: SupabaseClient) {}

  async status(): Promise<LeadSheetStatus> {
    return unwrap(await this.db.rpc('personal_sheet_status')) as LeadSheetStatus;
  }

  /** Makes a key, or replaces it (the old one stops working at once). The key is returned once and never stored. */
  async connect(): Promise<LeadSheetConnectResult> {
    const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const status = unwrap(await this.db.rpc('personal_sheet_connection_create', { p_key_hash: leadSheetKeyHash(key), p_key_hint: key.slice(-4) })) as LeadSheetStatus;
    return { status, key };
  }

  async disconnect(): Promise<{ revoked: boolean }> {
    return unwrap(await this.db.rpc('personal_sheet_connection_revoke')) as { revoked: boolean };
  }
}

function service(): SupabaseClient {
  if (!hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'The Google Sheets upload is not set up on the server.');
  return getServiceClient();
}

/** "Connect to Amuwa CRM" and "Check Upload History" in the sheet: whose key it is, their totals and history. */
export async function checkLeadSheet(key: string): Promise<LeadSheetStatus & { connectedAs: string }> {
  return unwrap(await service().rpc('personal_sheet_check', { p_key_hash: leadSheetKeyHash(key) })) as LeadSheetStatus & { connectedAs: string };
}

/** One request of an upload or of a preview (no CRM login: the key names the connection, the database acts as its owner). */
export async function runLeadSheetUpload(key: string, body: unknown): Promise<LeadSheetUploadResult> {
  const input = parse(leadSheetUploadSchema, body);
  const rows = input.rows.map(sheetRow => {
    const { prepared: p, address, details, raw } = prepareLeadSheetRow(sheetRow);
    const { row: _row, ...values } = raw;
    return {
      row: p.row, importKey: sheetRow.importKey, ...(p.fields ?? { phone: raw.phone }), address, services: p.services, assignee: p.assignee,
      department: sheetRow.department.trim().slice(0, 200), teamLead: sheetRow.teamLeadEmail.trim().slice(0, 254), details, problem: p.problem, raw: values
    };
  });
  return unwrap(await service().rpc('personal_sheet_apply', {
    p_key_hash: leadSheetKeyHash(key), p_upload: input.uploadId, p_sheet: input.sheetName, p_rows: rows, p_last: input.last, p_dry: input.preview
  })) as LeadSheetUploadResult;
}
