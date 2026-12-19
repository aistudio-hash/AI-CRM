import { z } from 'zod';
import { leadCreateSchema, type SalesLeadsBulkRow } from '../../shared/validation.js';

/**
 * Sales leads bulk upload (docs/SALES_AUTOMATION_API.md, migration 20270527000100): what the server does to the rows before the database sees
 * them, and how the rows that were not created are given back as a CSV.
 *
 * Nothing here decides who may do what: the database function checks the key, the departments, the employees and the duplicates. This file only
 * applies the Add Lead field rules (the same Zod fields as the Add Lead form) so a wrong value is reported against its row, and turns the sheet's
 * column names into the names the database function reads.
 */

const lead = leadCreateSchema.shape;
/** The Add Lead rules for the values a sheet row can carry. Lead source is optional here: an empty one means "Other" (as in Upload Leads). */
const rowValues = z.object({
  name: lead.name, company: lead.company, phone: lead.phone, whatsapp: lead.whatsapp, email: lead.email,
  city: lead.city, address: lead.address, businessCategory: lead.businessCategory, notes: lead.notes
});
const FIELD_LABEL: Record<string, string> = {
  name: 'Customer Name', company: 'Business Name', phone: 'Mobile Number', whatsapp: 'WhatsApp Number', email: 'Email', city: 'City',
  address: 'Business Address', businessCategory: 'Business Category', notes: 'Notes'
};

/** A web address: with or without http(s)://, no spaces. Only a plain text note is made of it, never a link the CRM opens by itself. */
const WEBSITE = /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;

const clean = (v: string) => v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();

export interface PreparedBulkRow {
  row: number;
  name: string; company: string; phone: string; whatsapp: string; email: string; city: string; address: string; businessCategory: string;
  leadSource: string; assignee: string; department: string; website: string; notes: string;
  services: string[];
  /** What is wrong with this row (the first thing), or null. The database keeps it as the row's INVALID message. */
  problem: string | null;
}

export function prepareBulkRows(rows: SalesLeadsBulkRow[]): PreparedBulkRow[] {
  return rows.map(r => {
    const name = clean(r.customer_name), company = clean(r.business_name), phone = clean(r.mobile), whatsapp = clean(r.whatsapp);
    const email = clean(r.email), city = clean(r.city), address = clean(r.business_address), businessCategory = clean(r.business_category);
    const leadSource = clean(r.lead_source), assignee = clean(r.assigned_employee_email), department = clean(r.department);
    const website = clean(r.website), notes = r.notes.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    const services = [...new Set(clean(r.interested_services).split(/[;,\n]/).map(s => s.trim()).filter(Boolean))].slice(0, 20);

    let problem: string | null = null;
    const parsed = rowValues.safeParse({ name, company, phone, whatsapp, email, city, address, businessCategory, notes });
    let out = { name, phone, whatsapp, email, city, address, businessCategory, notes, company };
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = String(issue.path[0] ?? '');
      problem = FIELD_LABEL[field] && !issue.message.toLowerCase().includes(FIELD_LABEL[field].toLowerCase().split(' ')[0]) ? `${FIELD_LABEL[field]}: ${issue.message}` : issue.message;
    } else {
      const d = parsed.data;
      out = { name: d.name, company: d.company, phone: d.phone, whatsapp: d.whatsapp ?? '', email: d.email ?? '', city: d.city ?? '', address: d.address ?? '', businessCategory: d.businessCategory ?? '', notes: d.notes ?? '' };
    }
    if (!problem && website && (website.length > 300 || !WEBSITE.test(website))) problem = 'Website: enter a web address such as www.example.com.';
    if (!problem && leadSource.length > 60) problem = 'Lead Source: use at most 60 characters.';
    if (!problem && assignee.length > 254) problem = 'Assigned Employee Email: this is too long.';
    return { row: r.row, ...out, leadSource, assignee, department, website, services, problem };
  });
}

/** The body of the database call: the names the function reads (docs: p_rows). */
export const bulkRowsForDatabase = (rows: PreparedBulkRow[]) => rows.map(r => ({
  row: r.row, name: r.name, company: r.company, phone: r.phone, whatsapp: r.whatsapp, email: r.email, city: r.city, address: r.address,
  businessCategory: r.businessCategory, leadSource: r.leadSource, assignee: r.assignee, department: r.department, website: r.website, notes: r.notes,
  services: r.services, problem: r.problem
}));

// ---- the rows that were not created, as a CSV to fix and upload again -----------------------------------------------------------------------
const CSV_COLUMNS: { header: string; key: string }[] = [
  { header: 'Customer Name', key: 'name' }, { header: 'Business Name', key: 'company' }, { header: 'Mobile Number', key: 'phone' },
  { header: 'WhatsApp Number', key: 'whatsapp' }, { header: 'Email', key: 'email' }, { header: 'City', key: 'city' },
  { header: 'Business Address', key: 'address' }, { header: 'Business Category', key: 'businessCategory' }, { header: 'Lead Source', key: 'leadSource' },
  { header: 'Assigned Employee Email', key: 'assignee' }, { header: 'Department', key: 'rawDepartment' }, { header: 'Website', key: 'website' },
  { header: 'Notes', key: 'rawNotes' }, { header: 'Interested Services', key: 'services' }
];

/** A cell that starts with = + - @ (or a tab / return) would run as a formula in a spreadsheet: it is written as text. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : Array.isArray(value) ? value.join('; ') : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface ImportRow { row: number; status: string; message: string | null; data?: Record<string, unknown> | null }
export function failedRowsCsv(rows: ImportRow[]): string {
  const head = ['Sheet Row', 'Result', 'Reason', ...CSV_COLUMNS.map(c => c.header)];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows.filter(x => x.status !== 'CREATED')) {
    const d = r.data ?? {};
    lines.push([r.row, r.status, r.message ?? '', ...CSV_COLUMNS.map(c => d[c.key])].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
