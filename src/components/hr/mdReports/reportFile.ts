import { HR_MD_REPORT_EXTENSIONS, HR_MD_REPORT_MAX_BYTES, type HrMdReport, type HrMdReportTicket, type HrMdReportType } from '../../../../shared/hrMdReports';
import { hrMdReportsApi } from '../../../lib/api/hrMdReports';
import { looksLike } from '../../../lib/checklistUpload';
import { uploadToTicket } from '../../../lib/uploadToTicket';

/** The file part of sending and of editing a report (SubmitReports, EditReport). The server and the database check everything again. */
export const REPORT_ACCEPT = '.xlsx,.xls,.csv,.pdf';
export const reportMime = (name: string): HrMdReportType | undefined => HR_MD_REPORT_EXTENSIONS[name.split('.').pop()?.toLowerCase() ?? ''];
export const typeText = (r: Pick<HrMdReport, 'kind' | 'mimeType'>) =>
  r.kind === 'LINK' ? 'Google Sheet' : r.mimeType === 'application/pdf' ? 'PDF' : r.mimeType === 'text/csv' ? 'CSV' : 'Excel';

/** why a file cannot be sent, or null when it can */
export function reportFileProblem(f: File): string | null {
  if (!reportMime(f.name)) return 'Upload an Excel file (.xlsx, .xls), a CSV or a PDF.';
  if (!f.size) return 'This file is empty.';
  return f.size > HR_MD_REPORT_MAX_BYTES ? 'The file can be at most 10 MB.' : null;
}

/** Uploads the file with the ticket `begin` gives and completes it; a failed upload is cancelled. */
export async function uploadReportFile(file: File, mime: HrMdReportType, begin: () => Promise<HrMdReportTicket>): Promise<HrMdReport> {
  if (!(await looksLike(file, mime))) throw new Error(`${file.name} is not a real ${file.name.split('.').pop()?.toUpperCase()} file.`);
  const ticket = await begin();
  try {
    await uploadToTicket(ticket, file, mime);
    return await hrMdReportsApi.completeUpload(ticket.attachment.id);
  } catch (err) {
    void hrMdReportsApi.abortUpload(ticket.attachment.id).catch(() => undefined);
    throw err;
  }
}
