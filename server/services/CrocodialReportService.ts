import { createHash, randomUUID } from 'node:crypto';
import type {
  CrocHrEmployeeActivity, CrocHrEmployeeByDay, CrocHrOptions, CrocReport, CrocReportAccess, CrocReportFile, CrocReportFilterChoices, CrocReportOptions, CrocReportSection, CrocReportSubmitResult, CrocSubmittedReport, CrocSubmittedReportPage
} from '../../shared/contracts.js';
import { crocHrEmployeeDailyQuerySchema, crocHrEmployeePdfQuerySchema, crocHrEmployeeQuerySchema, crocReportFileQuerySchema, crocReportQuerySchema, crocReportsListQuerySchema, crocReportSubmitSchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { CrocodialReportRepository } from '../repositories/CrocodialReportRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

// pdf-lib (and the drawing code) is loaded only when a PDF is actually drawn
const pdf = () => import('../crocodial/reportPdf.js');

/** The private bucket the HR documents already use (20261229000200); the reports live under their own folder in it. */
export const CROC_REPORT_BUCKET = 'hr-documents';
/** The most calls one employee's PDF lists (the newest; the page says when there were more). */
export const HR_PDF_MAX_CALLS = 5000;
const NONE: CrocReportAccess = { submit: false, read: false, scope: null };

/** A section whose figures can be sent: at least one of its people has Crocodial data. */
const hasFigures = (s: CrocReportSection) => s.connectedEmployees > s.unavailable;

/**
 * Crocodial activity reports. The database builds the report (as the signed-in person: who they may report on is decided there) and checks every
 * send again; this layer draws the PDF from that very report, stores the file privately, and hands the file's details back to the database.
 * Nothing the browser sends decides who may see what: the department, side, designation and employee filters only narrow what the database allows.
 */
export class CrocodialReportService {
  constructor(private readonly repo: CrocodialReportRepository, private readonly storage: StorageRepository) {}

  /** Before the migration is run there is nothing to open: no entry, no buttons, no error. */
  async access(): Promise<CrocReportAccess> {
    try {
      return await this.repo.access();
    } catch (e) {
      if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE') return NONE;
      throw e;
    }
  }
  options(): Promise<CrocReportOptions> { return this.repo.options(); }
  /** The report as the screen shows it. */
  preview(query: unknown): Promise<CrocReport> { return this.repo.build(parse(crocReportQuerySchema, query)); }

  /** The PDF of the report for the chosen filters (one page group per department and side). Nothing is saved or sent. */
  async exportPdf(query: unknown): Promise<CrocReportFile> {
    return this.reportPdf(await this.repo.build(parse(crocReportQuerySchema, query)));
  }

  private async reportPdf(report: CrocReport): Promise<CrocReportFile> {
    if (!report.hasData) throw new AppError('VALIDATION_ERROR', 'There is no Crocodial activity to export for this selection.');
    const m = await pdf();
    const bytes = await m.renderCrocodialReportPdf(report);
    return { fileName: m.crocReportFileName(report, report.sections.length === 1 ? report.sections[0] : undefined), contentBase64: Buffer.from(bytes).toString('base64') };
  }

  // ---- HR's direct access (20270503000100): no report has to be sent; the database decides who may read what ----
  hrActivity(query: unknown): Promise<CrocReport> { return this.repo.hrActivity(parse(crocReportQuerySchema, query)); }
  hrOptions(): Promise<CrocHrOptions> { return this.repo.hrOptions(); }
  /** The consolidated PDF (department by department, Sales and Support apart) of what HR is looking at: the same drawing as the heads' export. */
  async hrPdf(query: unknown): Promise<CrocReportFile> {
    return this.reportPdf(await this.repo.hrActivity(parse(crocReportQuerySchema, query)));
  }
  hrEmployee(query: unknown): Promise<CrocHrEmployeeActivity> {
    const q = parse(crocHrEmployeeQuerySchema, query);
    return this.repo.hrEmployee(q.profileId, q.from, q.to, q.pageSize, (q.page - 1) * q.pageSize);
  }
  /**
   * One employee, day by day (HR's Weekly report): the period's figures counted over the whole period, and each date's figures, every one read by the same database
   * function and rules as the single-period view (one call per date, so the connected / talk-time / unique-number rules are the existing ones). No calls are listed.
   */
  async hrEmployeeByDay(profileId: string, from: string, to: string): Promise<CrocHrEmployeeByDay> {
    const dates = daysBetween(from, to);
    const [whole, ...each] = await Promise.all([this.repo.hrEmployee(profileId, from, to, 1, 0), ...dates.map(d => this.repo.hrEmployee(profileId, d, d, 1, 0))]);
    return {
      person: whole.person, from: whole.from, to: whole.to, timezone: whole.timezone, generatedAt: whole.generatedAt, caller: whole.caller,
      days: dates.map((date, i) => ({ date, calls: each[i].person.calls, followups: each[i].person.followups }))
    };
  }
  async hrEmployeeDaily(query: unknown): Promise<CrocHrEmployeeByDay> {
    const q = parse(crocHrEmployeeDailyQuerySchema, query);
    return this.hrEmployeeByDay(q.profileId, q.from, q.to);
  }
  /** One employee's PDF: their figures, every call of the period (the newest 5,000 at most, said on the page when there are more) and their follow-ups. */
  async hrEmployeePdf(query: unknown): Promise<CrocReportFile> {
    const q = parse(crocHrEmployeePdfQuerySchema, query);
    if (q.layout === 'daily') {
      // the Weekly report: one consolidated block per date, the same as on the screen (no individual calls)
      const parsed = parse(crocHrEmployeeDailyQuerySchema, { profileId: q.profileId, from: q.from, to: q.to });
      const byDay = await this.hrEmployeeByDay(parsed.profileId, parsed.from, parsed.to);
      const dm = await pdf();
      const dbytes = await dm.renderCrocodialEmployeeDailyPdf(byDay);
      return { fileName: dm.crocEmployeeFileName(byDay, 'Weekly'), contentBase64: Buffer.from(dbytes).toString('base64') };
    }
    const detail = await this.repo.hrEmployee(q.profileId, q.from, q.to, HR_PDF_MAX_CALLS, 0);
    const m = await pdf();
    const bytes = await m.renderCrocodialEmployeePdf(detail);
    return { fileName: m.crocEmployeeFileName(detail), contentBase64: Buffer.from(bytes).toString('base64') };
  }

  /**
   * Send to HR: one report (one PDF, one record, one notification) for each department and side in the selection, so HR can file Sales and
   * Support apart. A section already sent unchanged is skipped (the duplicate check), a section nobody's data has been read for is skipped, and one
   * failing does not undo the others. The database builds each section again when it records it and refuses if the figures changed meanwhile.
   */
  async submit(body: unknown): Promise<CrocReportSubmitResult> {
    const input = parse(crocReportSubmitSchema, body);
    const { requestId, preset, ...q } = input;
    const report = await this.repo.build(q);
    const result: CrocReportSubmitResult = { sent: [], skipped: [], failed: [], notified: 0 };
    if (!report.hasData) throw new AppError('VALIDATION_ERROR', 'There is no Crocodial activity to send for this selection.');
    const m = await pdf();
    const todo: CrocReportSection[] = [];
    for (const s of report.sections) {
      if (!hasFigures(s)) result.skipped.push({ departmentName: s.departmentName, division: s.division, reason: 'NO_DATA' });
      else if (s.alreadySent) result.skipped.push({ departmentName: s.departmentName, division: s.division, reason: 'ALREADY_SENT', sentAt: s.alreadySent.sentAt });
      else todo.push(s);
    }
    if (todo.length === 0) {
      const dup = result.skipped.find(x => x.reason === 'ALREADY_SENT');
      if (dup) throw new AppError('CONFLICT', `This report was already sent to HR${dup.sentAt ? ` on ${istText(dup.sentAt)}` : ''} and nothing has changed since.`);
      throw new AppError('VALIDATION_ERROR', 'Crocodial data has not been read yet for these employees, so there is nothing to send. Sync the data first.');
    }
    for (const s of todo) {
      // one request id per section, derived from the click's id: a retried click is the same request for the same section
      const sectionRequest = uuidFrom(`${requestId}|${s.departmentId}|${s.division}`);
      const path = `crocodial-reports/${s.departmentId}/${randomUUID()}.pdf`;
      let stored: Awaited<ReturnType<StorageRepository['storeGenerated']>> | null = null;
      try {
        // a PDF of this section alone, drawn from the very report the database just built
        const bytes = await m.renderCrocodialReportPdf({ ...report, sections: [s] });
        stored = await this.storage.storeGenerated(CROC_REPORT_BUCKET, path, bytes, 'application/pdf');
        const done = await this.repo.submit({ ...q, departmentId: s.departmentId, division: s.division }, preset ?? null, sectionRequest, s.dataHash, {
          fileName: m.crocReportFileName(report, s), provider: stored.provider, bucket: CROC_REPORT_BUCKET, path, reference: stored.reference, etag: stored.etag,
          size: stored.size, sha256: createHash('sha256').update(bytes).digest('hex')
        });
        // a retry of a request that had already been recorded: its file is the first one; the one just stored is not needed
        if (done.repeated) await this.storage.remove(CROC_REPORT_BUCKET, [path], stored.provider).catch(() => undefined);
        result.sent.push(done.report);
        result.notified += done.notified ?? 0;
      } catch (e) {
        // no row, no orphan file
        if (stored) await this.storage.remove(CROC_REPORT_BUCKET, [path], stored.provider).catch(() => undefined);
        const message = e instanceof AppError ? e.message : 'The report could not be sent. Please try again.';
        if (e instanceof AppError && e.code === 'CONFLICT' && /already sent/i.test(message)) result.skipped.push({ departmentName: s.departmentName, division: s.division, reason: 'ALREADY_SENT' });
        else result.failed.push({ departmentName: s.departmentName, division: s.division, message });
        if (!(e instanceof AppError)) console.error('[crocodial-report] send failed', { department: s.departmentId, division: s.division });
      }
    }
    // nothing was sent: tell the person why (an error or a duplicate caught by the database), never a success screen with zero reports
    if (result.sent.length === 0) {
      if (result.failed.length > 0) throw new AppError('SERVICE_UNAVAILABLE', result.failed[0].message);
      throw new AppError('CONFLICT', 'This report was already sent to HR and nothing has changed since.');
    }
    return result;
  }

  list(query: unknown): Promise<CrocSubmittedReportPage> { return this.repo.list(parse(crocReportsListQuerySchema, query ?? {})); }
  filters(): Promise<CrocReportFilterChoices> { return this.repo.filters(); }

  /**
   * The PDF as it was sent: the stored file, read only after the database said this person may open it (an unauthorised person gets "not found",
   * the same as for a report that does not exist). The file's checksum is verified, so a changed or damaged file is never served.
   */
  async file(id: string, query: unknown): Promise<CrocReportFile & { report: CrocSubmittedReport }> {
    const reportId = parse(uuidSchema, id);
    const { action } = parse(crocReportFileQuerySchema, query ?? {});
    const { storage, ...report } = await this.repo.get(reportId, action);
    const bytes = await this.storage.readStored(storage.provider, storage.bucket, storage.path);
    if (createHash('sha256').update(bytes).digest('hex') !== storage.sha256) {
      console.error('[crocodial-report] stored file does not match its checksum', { id: reportId });
      throw new AppError('SERVICE_UNAVAILABLE', 'This report file could not be verified. Please tell the administrator.');
    }
    return { fileName: report.fileName, contentBase64: Buffer.from(bytes).toString('base64'), report: report as CrocSubmittedReport };
  }
}

/** Every calendar day from `from` to `to` (YYYY-MM-DD, both included). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** A stable UUID-shaped id from text (so a retried click maps to the same record). */
function uuidFrom(text: string): string {
  const h = createHash('sha256').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** "12 Dec 2026, 14:05 IST" for a message. */
function istText(iso: string): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const t = new Date(new Date(iso).getTime() + 330 * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getUTCDate())} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${p(t.getUTCHours())}:${p(t.getUTCMinutes())} IST`;
}
