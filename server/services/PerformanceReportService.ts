import type { CrocReportFile, PerfDemoMeetings, PerfOptions, PerfReport } from '../../shared/contracts.js';
import { perfPdfQuerySchema, perfReportQuerySchema, type PerfReportQuery } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { teamReport } from '../performance/teamReport.js';
import type { PerformanceReportRepository } from '../repositories/PerformanceReportRepository.js';

// pdf-lib (and the drawing code) is loaded only when a PDF is actually drawn
const pdf = () => import('../performance/reportPdf.js');

/**
 * Employee Performance reports. The database builds the report as the signed-in person (who may be seen is decided there: Super Admin, HR, Operations
 * Head, Department Head, Team Lead, or oneself) and the PDF is drawn from that very answer, so a download can never show more than the screen may.
 */
export class PerformanceReportService {
  constructor(private readonly repo: PerformanceReportRepository) {}
  /** Before the migration is run there is nothing to open: no entry, no error. */
  async access(): Promise<{ hr: boolean }> {
    try { return await this.repo.access(); } catch (e) {
      if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE') return { hr: false };
      throw e;
    }
  }
  options(): Promise<PerfOptions> { return this.repo.options(); }
  async report(query: unknown): Promise<PerfReport> { return this.full(parse(perfReportQuerySchema, query)); }

  /** The figures and, for Business Associates, their demo meetings. Meetings that cannot be read never hide the figures: the report says so. */
  private async full(q: PerfReportQuery): Promise<PerfReport> {
    const report = await this.repo.report(q);
    if (!report.sections.some(s => s.designation === 'BUSINESS_ASSOCIATE')) return report;
    let demoMeetings: PerfDemoMeetings | null | undefined;
    try { demoMeetings = await this.repo.demoMeetings(q); } catch (e) {
      demoMeetings = e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE' ? undefined : null;
    }
    return demoMeetings === undefined ? report : { ...report, demoMeetings };
  }

  /** One employee, one designation of a department, one team, or the complete department (Telecaller, Business Associate and Sales Executive apart). */
  async pdf(query: unknown): Promise<CrocReportFile> {
    const { scope, teamId, ...q } = parse(perfPdfQuerySchema, query);
    // only what the scope names is asked for; the browser's other filters do not widen it
    const filter = scope === 'INDIVIDUAL' ? { from: q.from, to: q.to, profileId: q.profileId }
      : scope === 'DESIGNATION' ? { from: q.from, to: q.to, departmentId: q.departmentId, designation: q.designation }
      : { from: q.from, to: q.to, departmentId: q.departmentId };
    let report = await this.full(filter);
    if (scope === 'TEAM') {
      const members = (await this.options()).employees.filter(e => e.teamId === teamId);
      report = teamReport(report, members.map(e => e.id), members[0]?.teamName ?? 'Team');
    }
    if (!report.hasData) throw new AppError('NOT_FOUND', 'There is no performance report to download for this selection.');
    const m = await pdf();
    const bytes = await m.renderPerformancePdf(report, scope);
    return { fileName: m.performanceFileName(report, scope), contentBase64: Buffer.from(bytes).toString('base64') };
  }
}
