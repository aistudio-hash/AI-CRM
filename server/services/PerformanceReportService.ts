import type { CrocReportCalls, CrocReportFile, PerfDaily, PerfDemoMeetings, PerfEmployee, PerfOptions, PerfReport } from '../../shared/contracts.js';
import { perfDailyQuerySchema, perfPdfQuerySchema, perfReportQuerySchema, type PerfDailyQuery, type PerfReportQuery } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { teamReport } from '../performance/teamReport.js';
import type { CrocodialReportRepository } from '../repositories/CrocodialReportRepository.js';
import type { PerformanceReportRepository } from '../repositories/PerformanceReportRepository.js';
import { PERF_CALL_SUMMARY_ROLES } from '../../shared/performanceMetrics.js';

// pdf-lib (and the drawing code) is loaded only when a PDF is actually drawn
const pdf = () => import('../performance/reportPdf.js');

/**
 * Employee Performance reports. The database builds the report as the signed-in person (who may be seen is decided there: Super Admin, HR, Operations
 * Head, Department Head, Team Lead, or oneself) and the PDF is drawn from that very answer, so a download can never show more than the screen may.
 */
export class PerformanceReportService {
  constructor(private readonly repo: PerformanceReportRepository, private readonly croc?: CrocodialReportRepository) {}
  /** Before the migration is run there is nothing to open: no entry, no error. */
  async access(): Promise<{ hr: boolean }> {
    try { return await this.repo.access(); } catch (e) {
      if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE') return { hr: false };
      throw e;
    }
  }
  /**
   * Every employee the caller may see (20270526000100); before that migration is run, the people with a known designation, as before. The teams, for the team-wise
   * PDF, are named by perf_options (20270608000100): the people who can be in a team's report.
   */
  async options(): Promise<PerfOptions> {
    const [all, known] = await Promise.all([this.repo.optionsAll().catch((e: unknown) => { if (isMissing(e)) return null; throw e; }), this.repo.options()]);
    if (!all) return known;
    const team = new Map(known.employees.filter(e => e.teamId).map(e => [e.id, { teamId: e.teamId, teamName: e.teamName }]));
    return { ...all, employees: all.employees.map(e => ({ ...e, ...team.get(e.id) })) };
  }
  async report(query: unknown): Promise<PerfReport> { return this.full(parse(perfReportQuerySchema, query)); }

  /**
   * One employee date by date (HR's Weekly report). It is the SAME report read once for the whole period (the totals: a lead, shop or proposal seen on two days
   * is one in the period, so the days are not added up) and once for each day, all through the same database function, so who may be seen, the job role and
   * every figure come from the one place. Nothing is calculated here.
   */
  async daily(query: unknown): Promise<PerfDaily> { return this.dailyOf(parse(perfDailyQuerySchema, query)); }
  private async dailyOf(q: PerfDailyQuery): Promise<PerfDaily> {
    const whole = await this.read({ from: q.from, to: q.to, profileId: q.profileId, reportAs: q.reportAs });
    const base = { from: whole.from, to: whole.to, timezone: whole.timezone, generatedAt: whole.generatedAt, caller: whole.caller };
    const employee = whole.sections.flatMap(s => s.employees)[0] ?? null;
    if (!whole.hasData || !employee) return { ...base, hasData: false, missingRole: whole.missingRole, employee: null, days: [] };
    const dates: string[] = [];
    for (let t = Date.parse(`${q.from}T00:00:00Z`); t <= Date.parse(`${q.to}T00:00:00Z`); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
    const days: PerfDaily['days'] = [];
    for (let i = 0; i < dates.length; i += 4) {
      days.push(...await Promise.all(dates.slice(i, i + 4).map(async date => {
        const one = await this.read({ from: date, to: date, profileId: q.profileId, reportAs: q.reportAs });
        return { date, metrics: one.sections.flatMap(s => s.employees)[0]?.metrics ?? {} };
      })));
    }
    return { ...base, hasData: true, employee, days };
  }

  /** perf_report_as (20270526000100) when it exists; before it is run, perf_report, which is the same report unless a job role was chosen for an employee. */
  private async read(q: PerfReportQuery): Promise<PerfReport> {
    try { return await this.repo.reportAs(q); } catch (e) {
      if (isMissing(e) && !q.reportAs) return this.repo.report(q);
      throw e;
    }
  }

  /** The figures and, for Business Associates, their demo meetings. Meetings that cannot be read never hide the figures: the report says so. */
  private async full(q: PerfReportQuery): Promise<PerfReport> {
    const report = await this.read(q);
    const demoMeetings = await this.meetings(q, report.sections.flatMap(s => s.employees));
    return demoMeetings === undefined ? report : { ...report, demoMeetings };
  }
  /**
   * undefined: nobody to list, or the database has no meeting notes yet; null: they could not be read. The database lists them by the RECORDED job role, so for
   * somebody HR only reports as a Business Associate it is not asked: its "none" could be wrong.
   */
  private async meetings(q: PerfReportQuery, people: PerfEmployee[]): Promise<PerfDemoMeetings | null | undefined> {
    if (!people.some(e => e.designation === 'BUSINESS_ASSOCIATE' && (e.assignedDesignation === undefined || e.assignedDesignation === 'BUSINESS_ASSOCIATE'))) return undefined;
    try { return await this.repo.demoMeetings(q); } catch (e) { return isMissing(e) ? undefined : null; }
  }

  /** One employee, one designation of a department, one team, or the complete department (Telecaller, Business Associate and Sales Executive apart). */
  async pdf(query: unknown): Promise<CrocReportFile> {
    const { scope, layout, teamId, ...q } = parse(perfPdfQuerySchema, query);
    if (layout === 'weekly') {
      // one employee, date by date, on a single landscape page: drawn from the same answer as the screen's Weekly report; a Business Associate's demo meetings follow
      const one: PerfDailyQuery = { from: q.from, to: q.to, profileId: q.profileId!, reportAs: q.reportAs };
      const d = await this.dailyOf(one);
      if (d.missingRole) throw new AppError('VALIDATION_ERROR', 'This employee has no job role recorded. Choose the Job Role to report them as.');
      if (!d.hasData) throw new AppError('NOT_FOUND', 'There is no performance report to download for this selection.');
      const meetings = await this.meetings(one, d.employee ? [d.employee] : []);
      const w = await pdf();
      return { fileName: w.performanceWeeklyFileName(d), contentBase64: Buffer.from(await w.renderPerformanceWeeklyPdf(d, meetings)).toString('base64') };
    }
    // only what the scope names is asked for; the browser's other filters do not widen it
    const filter: PerfReportQuery = scope === 'INDIVIDUAL' ? { from: q.from, to: q.to, profileId: q.profileId, reportAs: q.reportAs }
      : scope === 'DESIGNATION' ? { from: q.from, to: q.to, departmentId: q.departmentId, designation: q.designation }
      : { from: q.from, to: q.to, departmentId: q.departmentId };
    let report = await this.full(filter);
    if (scope === 'TEAM') {
      const members = (await this.options()).employees.filter(e => e.teamId === teamId);
      report = teamReport(report, members.map(e => e.id), members[0]?.teamName ?? 'Team');
    }
    if (report.missingRole) throw new AppError('VALIDATION_ERROR', 'This employee has no job role recorded. Choose the Job Role to report them as.');
    if (!report.hasData) throw new AppError('NOT_FOUND', 'There is no performance report to download for this selection.');
    // the individual PDF of a Telecaller / Business Associate carries the call summary (the same Crocodial activity read as the screen); whoever may not read
    // Crocodial activity, or a person whose data is not read yet, gets the PDF without it
    const callSummary: Record<string, CrocReportCalls | null> = {};
    if (scope === 'INDIVIDUAL' && this.croc) {
      for (const e of report.sections.filter(s => PERF_CALL_SUMMARY_ROLES.includes(s.designation)).flatMap(s => s.employees)) {
        try { callSummary[e.profileId] = (await this.croc.hrEmployee(e.profileId, report.from, report.to, 1, 0)).person.calls; } catch { /* no call summary for this reader */ }
      }
    }
    const m = await pdf();
    const bytes = await m.renderPerformancePdf(report, scope, callSummary);
    return { fileName: m.performanceFileName(report, scope), contentBase64: Buffer.from(bytes).toString('base64') };
  }
}

/** the database function is not there yet (its migration has not been run) */
const isMissing = (e: unknown) => e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE';
