import { z } from 'zod';
import type { RechargeUploadTicket } from './contracts.js';

/** HR's reports to the Super Admin (migration 20270719000100): the shapes and rules the screens and the server share. */
export const HR_MD_REPORT_TYPES = ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv'] as const;
export type HrMdReportType = (typeof HR_MD_REPORT_TYPES)[number];
export const HR_MD_REPORT_EXTENSIONS: Record<string, HrMdReportType> = {
  pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/csv'
};
export const HR_MD_REPORT_MAX_BYTES = 10 * 1024 * 1024;

const title = z.string().trim().min(3, 'Give the report a title (at least 3 characters).').max(150, 'The title can have at most 150 characters.');
const note = z.string().trim().max(2000, 'The note can have at most 2,000 characters.').optional().nullable().transform(v => v || null);
export const hrMdReportUploadSchema = z.object({
  title, note,
  fileName: z.string().trim().min(1, 'The file needs a name.').max(200, 'The file name can have at most 200 characters.'),
  mimeType: z.enum(HR_MD_REPORT_TYPES, { errorMap: () => ({ message: 'Upload an Excel file (.xlsx, .xls), a CSV or a PDF.' }) }),
  sizeBytes: z.coerce.number().int().positive('This file is empty.').max(HR_MD_REPORT_MAX_BYTES, 'The file can be at most 10 MB.')
}).strict();
export const hrMdReportLinkSchema = z.object({
  title, note,
  url: z.string().trim().max(1000, 'This link is too long.')
    .regex(/^https:\/\/(docs|drive)\.google\.com\/[^\s<>"]+$/, 'Paste the link of the Google Sheet. It starts with https://docs.google.com/ or https://drive.google.com/.')
}).strict();
/** an edit without a new file; url only for a Google Sheet (left out = the link stays) */
export const hrMdReportUpdateSchema = z.object({ title, note, url: hrMdReportLinkSchema.shape.url.optional() }).strict();
export const hrMdReportListSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const hrMdReportOpenSchema = z.object({ action: z.enum(['view', 'download']).default('view') }).strict();

export interface HrMdReportAccess { canSend: boolean; canRead: boolean }
export interface HrMdReport {
  id: string; title: string; note: string | null; kind: 'FILE' | 'LINK'; fileName: string | null; mimeType: string | null; sizeBytes: number | null;
  senderName: string; sentAt: string; seenAt: string | null;
  /** last edited (20270720000100); null = never, absent = the database cannot edit yet */
  updatedAt?: string | null;
  /** the Google Sheet link, for its own sender only */
  url?: string | null;
}
export interface HrMdReportList { total: number; unseen: number; page: number; pageSize: number; rows: HrMdReport[] }
export type HrMdReportTicket = RechargeUploadTicket;
