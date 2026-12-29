import { z } from 'zod';
import type { LeadUploadRawRow } from './contracts.js';
import { cleanIndianMobile } from './contactValidation.js';
import { prepareLeadUploadRow, type LeadUploadPreparedRow } from './leadUpload.js';

/**
 * Upload Leads from Google Sheets with a personal connection (docs/PERSONAL_LEAD_SHEET.md, migration 20270709000200): the columns of the official
 * sheet, what the Apps Script sends, and how a sheet row becomes an Upload Leads row, so the one existing rule set decides. Used by the browser
 * (template, script), the API (validation) and the tests.
 */
export type LeadSheetField =
  | 'businessName' | 'contactPerson' | 'phone' | 'altPhone' | 'email' | 'website' | 'address' | 'city' | 'state' | 'country' | 'industry'
  | 'service' | 'leadSource' | 'remarks' | 'department' | 'assigneeEmail' | 'teamLeadEmail';

export const LEAD_SHEET_COLUMNS: { key: LeadSheetField; label: string; required: boolean; example: string; note: string }[] = [
  { key: 'businessName', label: 'Business Name', required: true, example: 'Example Traders', note: 'Required' },
  { key: 'contactPerson', label: 'Contact Person', required: false, example: 'Example Person', note: 'Empty: the business name is used' },
  { key: 'phone', label: 'Phone Number', required: true, example: '9000000000', note: 'Required. A 10-digit Indian mobile number; +91 is allowed' },
  { key: 'altPhone', label: 'Alternate Phone Number', required: false, example: '', note: 'Kept in the lead\'s notes' },
  { key: 'email', label: 'Email', required: false, example: 'name@example.com', note: '' },
  { key: 'website', label: 'Website', required: false, example: 'www.example.com', note: 'Kept in the lead\'s notes' },
  { key: 'address', label: 'Address', required: false, example: '', note: '' },
  { key: 'city', label: 'City', required: false, example: 'Surat', note: '' },
  { key: 'state', label: 'State', required: false, example: 'Gujarat', note: 'Kept in the lead\'s notes' },
  { key: 'country', label: 'Country', required: false, example: 'India', note: 'Kept in the lead\'s notes' },
  { key: 'industry', label: 'Industry', required: false, example: 'Retail', note: 'The lead\'s business type' },
  { key: 'service', label: 'Interested Service', required: false, example: '', note: 'A service name from Add Lead. Several: separate with ;' },
  { key: 'leadSource', label: 'Lead Source', required: false, example: 'Referral', note: 'Empty: Other' },
  { key: 'remarks', label: 'Remarks', required: false, example: '', note: '' },
  { key: 'department', label: 'Department', required: false, example: '', note: 'May be left empty: the lead goes to the department of the person who gets it' },
  { key: 'assigneeEmail', label: 'Assigned Employee Email', required: false, example: '', note: 'Empty: the lead is yours. Only people you may already give leads to' },
  { key: 'teamLeadEmail', label: 'Assigned Team Lead Email', required: false, example: '', note: 'May be left empty: the CRM uses the employee\'s own Team Lead' }
];
/** The columns the script writes back. */
export const LEAD_SHEET_RESULT_COLUMNS = ['Import Status', 'CRM Lead ID', 'Import Date', 'Error Message'] as const;
/** The hidden column with the import key of each row: what makes a repeated upload create nothing twice. */
export const LEAD_SHEET_KEY_COLUMN = 'CRM Import Key';
/** rows per request (one database transaction each), as for the file upload */
export const LEAD_SHEET_REQUEST_ROWS = 100;

const cell = z.preprocess(v => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string().max(5000, 'A value in this row is too long.'));
export const leadSheetRowSchema = z
  .object({
    /** the row number in the sheet (the headings are row 1) */
    row: z.number().int().min(2).max(100_000),
    /** a random id the script wrote into the row the first time: the same row always sends the same one */
    importKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'The row has no valid import key.'),
    businessName: cell, contactPerson: cell, phone: cell, altPhone: cell, email: cell, website: cell, address: cell, city: cell, state: cell,
    country: cell, industry: cell, service: cell, leadSource: cell, remarks: cell, department: cell, assigneeEmail: cell, teamLeadEmail: cell
  })
  .strict();
export const leadSheetUploadSchema = z
  .object({
    /** one id for one click on Upload, however many requests it takes */
    uploadId: z.string().uuid('The upload could not be identified.'),
    sheetName: z.string().max(120).default(''),
    /** the last request of this click: the import is closed and its summary notification goes out */
    last: z.boolean().default(false),
    /** true = Preview Leads: the same checks, nothing is saved */
    preview: z.boolean().default(false),
    rows: z.array(leadSheetRowSchema).min(1, 'There are no rows to upload.').max(LEAD_SHEET_REQUEST_ROWS, `Send at most ${LEAD_SHEET_REQUEST_ROWS} rows at a time.`)
  })
  .strict()
  .refine(v => new Set(v.rows.map(x => x.row)).size === v.rows.length, { message: 'Each sheet row can appear once.' })
  .refine(v => new Set(v.rows.map(x => x.importKey)).size === v.rows.length, { message: 'Each import key can appear once.' });
export type LeadSheetRow = z.infer<typeof leadSheetRowSchema>;

const clean = (v: string) => v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
const WEBSITE = /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;
const LABELS = Object.fromEntries(LEAD_SHEET_COLUMNS.map(c => [c.key, c.label])) as Record<LeadSheetField, string>;

/** The example row of the template: never a lead. */
export const isLeadSheetExample = (r: Pick<LeadSheetRow, 'businessName' | 'phone'>) => clean(r.businessName) === 'Example Traders' && clean(r.phone) === '9000000000';

export interface LeadSheetPreparedRow {
  prepared: LeadUploadPreparedRow;
  address: string | null;
  /** the values a lead has no column for yet; also lines in its notes */
  details: Partial<Record<'altPhone' | 'website' | 'state' | 'country', string>>;
  /** as an Upload Leads row: what the import history keeps when the row was not saved */
  raw: LeadUploadRawRow;
}

/** One sheet row, checked with the Add Lead rules (the database then decides owner, duplicates, service, department and Team Lead). */
export function prepareLeadSheetRow(row: LeadSheetRow): LeadSheetPreparedRow {
  const t = (k: LeadSheetField) => clean(row[k]);
  const problems: string[] = [];
  const details: LeadSheetPreparedRow['details'] = {};
  if (t('altPhone')) {
    details.altPhone = cleanIndianMobile(t('altPhone')) || t('altPhone');
    if (!/^\+?[\d\s()/-]{6,20}$/.test(details.altPhone)) problems.push('Alternate Phone Number: enter a phone number.');
  }
  if (t('website')) {
    details.website = t('website');
    if (details.website.length > 300 || !WEBSITE.test(details.website)) problems.push('Website: enter a web address such as www.example.com.');
  }
  for (const k of ['state', 'country'] as const) {
    if (!t(k)) continue;
    details[k] = t(k);
    if (t(k).length > 100) problems.push(`${LABELS[k]}: is too long.`);
  }
  if (t('address').length > 500) problems.push('Address: is too long.');
  const extra = ([['Alternate phone', details.altPhone], ['Website', details.website], ['State', details.state], ['Country', details.country]] as const)
    .filter(([, v]) => v).map(([label, v]) => `${label}: ${v}`);
  const raw: LeadUploadRawRow = {
    row: row.row, name: t('contactPerson') || t('businessName'), contactPerson: '', phone: t('phone'), email: t('email'), company: t('businessName'),
    businessType: t('industry'), location: t('city'), services: t('service'), leadSource: t('leadSource'), description: [t('remarks'), ...extra].filter(Boolean).join('\n'),
    followUpDate: '', assignee: t('assigneeEmail').toLowerCase()
  };
  const prepared = prepareLeadUploadRow(raw, {
    servicesOptional: true,
    labels: { name: t('contactPerson') ? LABELS.contactPerson : LABELS.businessName, company: LABELS.businessName, phone: LABELS.phone, email: LABELS.email, businessType: LABELS.industry,
      location: LABELS.city, leadSource: LABELS.leadSource, description: LABELS.remarks }
  });
  if (isLeadSheetExample(row)) problems.unshift('This is the example row of the template. Delete it.');
  if (prepared.problem) problems.push(prepared.problem);
  // an empty Business Name fails as the lead's name and as its company: say it once
  const said = problems.join(' ').replace('Business Name: Customer name is required. ', '');
  return { prepared: { ...prepared, problem: said ? said.slice(0, 500) : null }, address: t('address') || null, details, raw };
}

// ---- what the API answers --------------------------------------------------------------------------------------------------------------
/** OK: every row became a lead. NONE: no row did. RUNNING / STOPPED: an upload that has not sent its last rows (yet). */
export type LeadSheetUploadStatus = 'OK' | 'PARTIAL' | 'NONE' | 'RUNNING' | 'STOPPED';
export interface LeadSheetHistoryItem {
  id: string; at: string; sheet: string; rows: number; created: number; duplicates: number; failed: number; status: LeadSheetUploadStatus;
}
export interface LeadSheetStatus {
  connection: { keyHint: string; createdAt: string; lastUsedAt: string | null; departmentName: string | null } | null;
  lastSuccessAt: string | null;
  totals: { rows: number; created: number; duplicates: number; failed: number };
  history: LeadSheetHistoryItem[];
}
/** The key is returned ONCE, when it is made. */
export interface LeadSheetConnectResult { status: LeadSheetStatus; key: string }
export type LeadSheetOutcome = 'CREATED' | 'ALREADY' | 'READY' | 'DUPLICATE' | 'INVALID' | 'FAILED';
export interface LeadSheetUploadResult {
  results: { row: number; importKey: string; outcome: LeadSheetOutcome; leadId?: string | null; leadCode?: string | null; ownerName?: string | null; message?: string | null }[];
  summary: { created: number; ready: number; already: number; duplicates: number; failed: number };
}
