import { z } from 'zod';
import type { LeadUploadRawRow } from './contracts.js';

/**
 * Upload Leads from Google Sheets (docs/LEAD_SHEET_UPLOAD.md, migration 20270616000100). The columns of the official sheet, what the Apps Script
 * sends, and how a sheet row becomes a row of the Excel upload (so the one existing rule set decides). Used by the browser (template, script),
 * the API (validation) and the tests.
 */
export type LeadSheetField =
  | 'businessName' | 'contactPerson' | 'phone' | 'altPhone' | 'email' | 'website' | 'address' | 'city' | 'state' | 'country' | 'industry'
  | 'service' | 'leadSource' | 'remarks' | 'department' | 'assigneeEmail' | 'teamLeadEmail';

export const LEAD_SHEET_INPUT_COLUMNS: { key: LeadSheetField; label: string; required: boolean; example: string; note: string }[] = [
  { key: 'businessName', label: 'Business Name', required: true, example: 'Example Traders', note: 'Required' },
  { key: 'contactPerson', label: 'Contact Person', required: false, example: 'Example Person', note: 'Used as the customer name; empty = the business name' },
  { key: 'phone', label: 'Phone Number', required: true, example: '9000000000', note: 'Required. 10-digit Indian mobile, +91 allowed' },
  { key: 'altPhone', label: 'Alternate Phone Number', required: false, example: '', note: 'Saved in the lead notes' },
  { key: 'email', label: 'Email', required: false, example: 'name@example.com', note: '' },
  { key: 'website', label: 'Website', required: false, example: '', note: 'Saved in the lead notes' },
  { key: 'address', label: 'Address', required: false, example: '', note: 'Saved in the lead notes' },
  { key: 'city', label: 'City', required: false, example: 'Surat', note: '' },
  { key: 'state', label: 'State', required: false, example: '', note: 'Saved in the lead notes' },
  { key: 'country', label: 'Country', required: false, example: 'India', note: 'Saved in the lead notes' },
  { key: 'industry', label: 'Industry', required: false, example: 'Retail', note: 'The lead\'s business type' },
  { key: 'service', label: 'Interested Service', required: true, example: 'WhatsApp API', note: 'Required by the CRM. A service name from Add Lead; several: separate with ;' },
  { key: 'leadSource', label: 'Lead Source', required: false, example: 'Referral', note: 'Empty = Other' },
  { key: 'remarks', label: 'Remarks', required: false, example: '', note: '' },
  { key: 'department', label: 'Department', required: false, example: 'Sales', note: 'For your information: the lead goes to the department of its owner' },
  { key: 'assigneeEmail', label: 'Assigned Employee Email', required: false, example: '', note: 'Empty = you. Only people you may give leads to (your team / department)' },
  { key: 'teamLeadEmail', label: 'Assigned Team Lead Email', required: false, example: '', note: 'For your information: the CRM uses the owner\'s own Team Lead' }
];
/** The import columns the script writes back. */
export const LEAD_SHEET_RESULT_COLUMNS = ['Import Status', 'CRM Lead ID', 'Import Date', 'Error Message'] as const;
/** The hidden column with the stable import key of each row (what makes a repeated upload create nothing twice). */
export const LEAD_SHEET_KEY_COLUMN = 'CRM Import Key';

export const LEAD_SHEET_MAX_ROWS_PER_REQUEST = 100;

const cell = z.preprocess(v => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string().max(2000, 'A value in this row is too long.'));
const optionalEmail = cell.refine(v => v.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()), 'Enter a valid e-mail address.');

export const leadSheetRowSchema = z
  .object({
    /** the row number in the sheet (the heading row is 1) */
    r: z.number().int().min(2).max(100_000),
    /** a random id the script wrote into the row the first time: the same row always sends the same key */
    importKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'The row has no valid import key.'),
    businessName: cell, contactPerson: cell, phone: cell, altPhone: cell, email: cell, website: cell, address: cell, city: cell, state: cell,
    country: cell, industry: cell, service: cell, leadSource: cell, remarks: cell, department: cell, assigneeEmail: optionalEmail, teamLeadEmail: optionalEmail
  })
  .strict();
export const leadSheetUploadSchema = z
  .object({
    uploadId: z.string().uuid('The upload could not be identified.'),
    sheetName: z.string().max(120).optional(),
    scriptVersion: z.number().int().min(1).max(1000).optional(),
    rows: z.array(leadSheetRowSchema).min(1, 'There are no rows to upload.').max(LEAD_SHEET_MAX_ROWS_PER_REQUEST, `Send at most ${LEAD_SHEET_MAX_ROWS_PER_REQUEST} rows at a time (the script does this by itself).`)
  })
  .strict()
  .refine(v => new Set(v.rows.map(x => x.r)).size === v.rows.length, { message: 'Each sheet row can appear once.' })
  .refine(v => new Set(v.rows.map(x => x.importKey)).size === v.rows.length, { message: 'Each import key can appear once.' });
export type LeadSheetUploadInput = z.infer<typeof leadSheetUploadSchema>;
export type LeadSheetRowInput = z.infer<typeof leadSheetRowSchema>;

/** A sheet row as a row of the Excel upload (the existing rules then decide everything). Extra columns go into the lead notes. */
export function leadSheetRowToRaw(row: LeadSheetRowInput): LeadUploadRawRow {
  const t = (v: string) => v.trim();
  const extra = [
    ['Alternate phone', row.altPhone], ['Website', row.website], ['Address', row.address], ['State', row.state], ['Country', row.country]
  ].filter(([, v]) => t(v) !== '').map(([k, v]) => `${k}: ${t(v)}`);
  return {
    row: row.r,
    name: t(row.contactPerson) || t(row.businessName),
    contactPerson: '',
    phone: t(row.phone),
    email: t(row.email),
    company: t(row.businessName),
    businessType: t(row.industry),
    location: t(row.city),
    services: t(row.service),
    leadSource: t(row.leadSource),
    description: [t(row.remarks), ...extra].filter(Boolean).join('\n'),
    followUpDate: '',
    assignee: t(row.assigneeEmail).toLowerCase()
  };
}

// ---- what the API answers --------------------------------------------------------------------------------------------------------------
export interface LeadSheetUploadHistory {
  uploadId: string; at: string; sheet: string | null; rows: number; created: number; already: number; duplicates: number; failed: number; outcome: 'OK' | 'PARTIAL' | 'FAILED';
}
export interface LeadSheetConnection {
  id: string; keyHint: string; status: 'ACTIVE' | 'REVOKED'; createdAt: string; lastUploadAt: string | null; uploadCount: number;
  totals: { uploaded: number; successful: number; failed: number; duplicates: number };
  history: LeadSheetUploadHistory[];
}
/** The key is shown ONCE, inside the script. */
export interface LeadSheetConnectResult { connection: LeadSheetConnection; key: string }
export type LeadSheetRowOutcome = 'CREATED' | 'ALREADY' | 'DUPLICATE' | 'INVALID' | 'FAILED';
export interface LeadSheetUploadResult {
  results: { row: number; importKey: string; outcome: LeadSheetRowOutcome; leadId: string | null; message: string | null }[];
  summary: { created: number; already: number; duplicates: number; failed: number };
}
