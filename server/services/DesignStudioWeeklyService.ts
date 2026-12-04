import type { DswAccess, DswForward, DswForwardPage, DswForwardResult, DswHrRecipients, DswReport, DswWeekly } from '../../shared/contracts.js';
import { dswForwardSchema, dswForwardsQuerySchema, dswHrRecipientSchema, dswReportQuerySchema, dswReviewSchema, dswWeekQuerySchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { DesignStudioWeeklyRepository } from '../repositories/DesignStudioWeeklyRepository.js';

// pdf-lib is loaded only when a PDF is actually drawn
const weeklyPdf = () => import('../reports/weeklyPdf.js');
export interface PdfFile { fileName: string; contentBase64: string }

/**
 * Amuwa Design Studio weekly reports: the Department Head's weekly view and PDFs, forwarding to HR / the Super Admin, and the recipients'
 * review. Validates with the schemas the screens use; the database decides who may do what.
 */
export class DesignStudioWeeklyService {
  constructor(private readonly repo: DesignStudioWeeklyRepository) {}

  access(): Promise<DswAccess> { return this.repo.access(); }
  weekly(query: unknown): Promise<DswWeekly> { const q = parse(dswWeekQuerySchema, query); return this.repo.weekly(q.from, q.to); }
  report(query: unknown): Promise<DswReport> { return this.repo.report(parse(dswReportQuerySchema, query)); }
  async reportPdf(query: unknown): Promise<PdfFile> {
    const q = parse(dswReportQuerySchema, query);
    const r = await this.repo.report(q);
    const subject = r.subjectName ?? r.department;
    const m = await weeklyPdf();
    const bytes = await m.renderWeeklyReportPdf(r, { reportType: q.type, subjectName: subject });
    return { fileName: m.weeklyPdfName(r, q.type, subject), contentBase64: Buffer.from(bytes).toString('base64') };
  }
  forward(body: unknown): Promise<DswForwardResult> { return this.repo.forward(parse(dswForwardSchema, body)); }
  forwards(query: unknown): Promise<DswForwardPage> { return this.repo.forwards(parse(dswForwardsQuerySchema, query ?? {})); }
  forwardGet(id: string): Promise<DswForward> { return this.repo.forwardGet(parse(uuidSchema, id)); }
  /** The PDF of a forwarded report: drawn from the copy saved when it was sent (what the recipient received). */
  async forwardPdf(id: string): Promise<PdfFile> {
    const f = await this.repo.forwardGet(parse(uuidSchema, id));
    if (!f.content) throw new AppError('NOT_FOUND', 'The forwarded report has no saved content.');
    const m = await weeklyPdf();
    const bytes = await m.renderWeeklyReportPdf(f.content, { reportType: f.reportType, subjectName: f.subjectName, forwarded: { sentBy: f.sentBy, sentAt: f.sentAt, version: f.version } });
    return { fileName: m.weeklyPdfName(f.content, f.reportType, f.subjectName), contentBase64: Buffer.from(bytes).toString('base64') };
  }
  review(id: string, body: unknown): Promise<DswForward> {
    const r = parse(dswReviewSchema, body);
    return this.repo.review(parse(uuidSchema, id), r.remarks ?? null, r.reviewed);
  }
  hrRecipients(): Promise<DswHrRecipients> { return this.repo.hrRecipients(); }
  setHrRecipient(body: unknown): Promise<DswHrRecipients> { const b = parse(dswHrRecipientSchema, body); return this.repo.setHrRecipient(b.profileId, b.allowed); }
}
