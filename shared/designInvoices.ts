import { z } from 'zod';
import type { RechargeUploadTicket } from './contracts.js';

/** Amuwa Design Studio's stored invoices (migration 20270722000100): the shapes and rules the screen and the server share. */
export const DESIGN_INVOICE_EXTENSIONS: Record<string, 'application/pdf' | 'image/jpeg' | 'image/png'> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
export const DESIGN_INVOICE_MAX_BYTES = 10 * 1024 * 1024;
const optional = (max: number, what: string) => z.string().trim().max(max, `The ${what} can have at most ${max} characters.`).optional().nullable().transform(v => v || null);
export const designInvoiceUploadSchema = z.object({
  title: z.string().trim().min(1, 'Enter the invoice title.').max(150, 'The title can have at most 150 characters.'),
  invoiceNumber: optional(60, 'invoice number'),
  clientName: optional(150, 'client name'),
  invoiceDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date.').refine(v => !Number.isNaN(Date.parse(v)), 'Choose a valid date.')]).optional().nullable().transform(v => v || null),
  fileName: z.string().trim().min(1, 'The file needs a name.').max(200, 'The file name can have at most 200 characters.'),
  mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png'], { errorMap: () => ({ message: 'Upload a PDF, JPG or PNG file.' }) }),
  sizeBytes: z.coerce.number().int().positive('This file is empty.').max(DESIGN_INVOICE_MAX_BYTES, 'The file can be at most 10 MB.')
}).strict();
export const designInvoiceListSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), search: z.string().trim().max(120).optional() }).strict();
export const designInvoiceOpenSchema = z.object({ action: z.enum(['view', 'download']).default('view') }).strict();

export type DesignInvoiceUpload = z.input<typeof designInvoiceUploadSchema>;
export interface DesignInvoice {
  id: string; title: string; invoiceNumber: string | null; clientName: string | null; invoiceDate: string | null; fileName: string; mimeType: string; sizeBytes: number;
  uploadedAt: string; uploaderName: string;
}
export interface DesignInvoiceList { total: number; page: number; pageSize: number; rows: DesignInvoice[] }
export type DesignInvoiceTicket = RechargeUploadTicket;
