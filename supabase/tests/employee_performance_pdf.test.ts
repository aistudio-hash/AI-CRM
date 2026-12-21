/**
 * The Employee Performance PDFs and their service (server/performance/reportPdf.ts, server/services/PerformanceReportService.ts): a real PDF for one
 * employee, one designation and the complete department (Telecaller, Business Associate and Sales Executive apart, each with individual figures and
 * totals), every figure printed from the report the database built, "N/A" (never 0) for a figure that is not available, department revenue counted
 * once, and the service asks the database for exactly what the scope names (the browser's other filters never widen it).
 */
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import type { PerfEmployee, PerfReport, PerfSection } from '../../shared/contracts.js';
import type { PerfDesignation } from '../../shared/performanceMetrics.js';
import { AppError } from '../../server/http/errors.js';
import type { CrocodialReportRepository } from '../../server/repositories/CrocodialReportRepository.js';
import { performanceFileName, renderPerformancePdf } from '../../server/performance/reportPdf.js';
import type { PerformanceReportRepository } from '../../server/repositories/PerformanceReportRepository.js';
import { PerformanceReportService } from '../../server/services/PerformanceReportService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
async function fails(p: Promise<unknown>, code: string): Promise<boolean> {
  try { await p; } catch (e) { return e instanceof AppError && e.code === code; }
  return false;
}
async function textOf(bytes: Uint8Array): Promise<{ pages: string[]; all: string; flat: string }> {
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages().map(page => {
    const c = page.node.Contents();
    const streams = c && 'asArray' in c ? (c as { asArray(): unknown[] }).asArray() : [c];
    let text = '';
    for (const ref of streams) {
      const obj = doc.context.lookup(ref as never);
      if (!(obj instanceof PDFRawStream)) continue;
      const raw = Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1');
      for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) text += Buffer.from(m[1], 'hex').toString('latin1') + '\n';
    }
    return text;
  });
  // a long header or note wraps onto several lines of the same cell, which are drawn one after the other: read them as one line
  return { pages, all: pages.join('\n'), flat: pages.join(' ').replace(/\s+/g, ' ') };
}

const METRICS: Record<PerfDesignation, Record<string, number | null>> = {
  TELECALLER: { calls: 120, callSeconds: 5400, hotLeads: 7, demosScheduled: 4, demosAttempted: 3 },
  BUSINESS_ASSOCIATE: { connectedCalls: 60, leads: 25, callSeconds: 7300, demosGiven: 9, proposalsSent: 6, followUps: 31, amountProposed: 450000, amountReceived: 125000 },
  SALES_EXECUTIVE: { uniqueVisits: 40, demos: 5, shopsCovered: 33, proposalsSent: 3, amountProposed: 90000, amountReceived: 25000 }
};
const emp = (id: string, name: string, d: PerfDesignation, o: Record<string, number | null> = {}): PerfEmployee => ({
  profileId: id, name, designation: d, departmentId: 'd1', departmentName: 'Wabastore', teamName: 'Team One', metrics: { ...METRICS[d], ...o }
});
const section = (d: PerfDesignation, employees: PerfEmployee[], totals: Record<string, number | null>, unavailable: Record<string, number> = {}): PerfSection => ({
  departmentId: 'd1', departmentName: 'Wabastore', designation: d, employeeCount: employees.length, employees, totals, unavailable
});
const tc = [emp('t1', 'Asha Telecaller', 'TELECALLER'), emp('t2', 'Ravi Unmapped', 'TELECALLER', { calls: null, callSeconds: null, hotLeads: null })];
const report: PerfReport = {
  from: '2026-12-06', to: '2026-12-12', timezone: 'Asia/Kolkata', generatedAt: '2026-12-13T08:30:00.000Z', filters: { departmentId: 'd1', designation: null, profileId: null },
  caller: { id: 'hr', name: 'Hema HR' }, hasData: true,
  sections: [
    section('TELECALLER', tc, { calls: 120, callSeconds: 5400, hotLeads: 7, demosScheduled: 8, demosAttempted: 6 }, { calls: 1, callSeconds: 1, hotLeads: 1 }),
    section('BUSINESS_ASSOCIATE', [emp('b1', 'Bina Associate', 'BUSINESS_ASSOCIATE')], METRICS.BUSINESS_ASSOCIATE),
    section('SALES_EXECUTIVE', [emp('s1', 'Sunil Executive', 'SALES_EXECUTIVE')], METRICS.SALES_EXECUTIVE)
  ],
  departments: [{ departmentId: 'd1', departmentName: 'Wabastore', once: { proposalsSent: 8, amountProposed: 500000, amountReceived: 140000 } }]
};

// ---- the three PDFs ------------------------------------------------------------------------------------------------------------------------------
const dept = await textOf(await renderPerformancePdf(report, 'DEPARTMENT'));
for (const [want, label] of [['Amuwa Corporation', 'the company'], ['Employee Performance Report', 'the report title'], ['Complete Department Performance Report', 'the department title'], ['Wabastore', 'the department'],
  ['06 Dec 2026 to 12 Dec 2026 (Asia/Kolkata)', 'the date range'], ['13 Dec 2026, 14:00 IST', 'the generation date (India time)'], ['Hema HR', 'who generated it'],
  ['Telecaller performance', 'the Telecaller section'], ['Business Associate performance', 'the Business Associate section'], ['Sales Executive performance', 'the Sales Executive section'],
  ['Total Hot Leads', 'Hot leads (never Positive Leads)'], ['Total Demos Scheduled', 'demos scheduled'], ['Total Demos Attempted', 'demos attempted'], ['Total Connected Calls', 'connected calls'],
  ['Total Daily Follow-ups', 'follow-ups'], ['Total Amount Received', 'amount received'], ['Total Unique Visits', 'unique visits'], ['Total Shops Covered', 'shops covered'],
  ['Asha Telecaller', 'a Telecaller'], ['Bina Associate', 'a Business Associate'], ['Sunil Executive', 'a Sales Executive'], ['1h 30m', 'a duration'], ['Rs. 4,50,000', 'an amount (Indian grouping)'],
  ['Rs. 1,40,000', 'department revenue counted once'], ['counted once', 'the once note'], ['stays credited to that Sales Executive', 'the attribution note'], ['Page 1 of', 'the page number']] as const) {
  check(dept.flat.includes(want), `the department PDF prints ${label}`, want);
}
check(!/Positive Leads/i.test(dept.all), 'and never "Positive Leads"');
check(dept.all.includes('N/A') && dept.flat.includes('Totals leave those people out: Total Calls (1 of 2)'), 'a figure that was not available prints N/A and the totals say who was left out');
check(!/Ravi Unmapped\n0\n/.test(dept.all), 'and an unavailable figure is not drawn as 0');

const desig = await textOf(await renderPerformancePdf({ ...report, sections: [report.sections[0]], departments: [] }, 'DESIGNATION'));
check(desig.all.includes('Telecaller Performance Report') && !desig.all.includes('Business Associate performance') && desig.all.includes('Ravi Unmapped'), 'the designation PDF holds that designation only, every employee of it');

const ind = await textOf(await renderPerformancePdf({ ...report, sections: [{ ...report.sections[2], employees: [report.sections[2].employees[0]] }], departments: [] }, 'INDIVIDUAL'));
for (const [want, label] of [['Sunil Executive', 'the employee'], ['Sales Executive', 'the designation'], ['Team One', 'the team'], ['Wabastore', 'the department'], ['Activity summary', 'the chart'],
  ['Amount proposed and amount received', 'the money chart'], ['Where each figure comes from', 'the sources'], ['Rs. 25,000', 'the amount received']] as const) check(ind.flat.includes(want), `the individual PDF prints ${label}`, want);
const na = await textOf(await renderPerformancePdf({ ...report, sections: [{ ...report.sections[0], employees: [tc[1]] }], departments: [] }, 'INDIVIDUAL'));
check(na.flat.includes('Not available (shown as N/A, not zero): Total Calls, Total Call Duration, Total Hot Leads'), 'an individual with unreadable figures says which, and shows N/A');

const many = Array.from({ length: 60 }, (_, i) => emp(`m${i}`, `Employee ${i}`, 'TELECALLER'));
const long = await textOf(await renderPerformancePdf({ ...report, sections: [section('TELECALLER', many, METRICS.TELECALLER)], departments: [] }, 'DESIGNATION'));
check(long.pages.length >= 3 && long.pages.every((p, i) => p.includes(`Page ${i + 1} of ${long.pages.length}`)), `a 60-person designation runs over numbered pages (${long.pages.length})`);
check(new Set([...long.all.matchAll(/Employee (\d+)\n/g)].map(m => m[1])).size === 60, 'every one of the 60 people is printed');
check(performanceFileName(report, 'DEPARTMENT') === 'Employee-Performance-Wabastore-Complete-2026-12-06-to-2026-12-12.pdf', 'the department file name');
check(performanceFileName(report, 'DESIGNATION') === 'Employee-Performance-Wabastore-Telecaller-2026-12-06-to-2026-12-12.pdf', 'the designation file name');
check(performanceFileName({ ...report, sections: [report.sections[2]] }, 'INDIVIDUAL') === 'Employee-Performance-Sunil-Executive-2026-12-06-to-2026-12-12.pdf', 'the individual file name');

// ---- the service -------------------------------------------------------------------------------------------------------------------------------
const asked: Record<string, unknown>[] = [];
let answer: PerfReport = report;
// migrated = false: the database does not have 20270526000100 yet (perf_report_as / perf_options_all are missing)
let migrated = true;
const oldCalls: string[] = [];
const missing = () => new AppError('SERVICE_UNAVAILABLE', 'needs a database update');
const repo = {
  reportAs: async (q: Record<string, unknown>) => { if (!migrated) throw missing(); asked.push(q); return answer; },
  report: async (q: Record<string, unknown>) => { oldCalls.push('report'); asked.push(q); return answer; },
  optionsAll: async () => { if (!migrated) throw missing(); return { departments: [], employees: [{ id: P, name: 'No Role', departmentId: null, designation: null }] }; },
  options: async () => { oldCalls.push('options'); return { departments: [], employees: [] }; },
  access: async () => { throw new AppError('SERVICE_UNAVAILABLE', 'needs a database update'); }
} as unknown as PerformanceReportRepository;
const svc = new PerformanceReportService(repo);
const D = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const base = { from: '2026-12-06', to: '2026-12-12' };

const f1 = await svc.pdf({ ...base, scope: 'INDIVIDUAL', profileId: P, departmentId: D, designation: 'TELECALLER' });
check(f1.fileName.endsWith('.pdf') && Buffer.from(f1.contentBase64, 'base64').subarray(0, 4).toString() === '%PDF', 'the service returns a PDF file');
check(JSON.stringify(asked[0]) === JSON.stringify({ ...base, profileId: P }), 'an individual PDF asks for that employee only', asked[0]);
await svc.pdf({ ...base, scope: 'DESIGNATION', departmentId: D, designation: 'TELECALLER', profileId: P });
check(JSON.stringify(asked[1]) === JSON.stringify({ ...base, departmentId: D, designation: 'TELECALLER' }), 'a designation PDF asks for the department and designation only', asked[1]);
await svc.pdf({ ...base, scope: 'DEPARTMENT', departmentId: D, designation: 'TELECALLER', profileId: P });
check(JSON.stringify(asked[2]) === JSON.stringify({ ...base, departmentId: D }), 'a department PDF asks for the department only', asked[2]);
check(await fails(svc.pdf({ ...base, scope: 'INDIVIDUAL' }), 'VALIDATION_ERROR'), 'an individual PDF needs the employee');
check(await fails(svc.pdf({ ...base, scope: 'DESIGNATION', departmentId: D }), 'VALIDATION_ERROR'), 'a designation PDF needs the designation');
check(await fails(svc.pdf({ ...base, scope: 'DEPARTMENT' }), 'VALIDATION_ERROR'), 'a department PDF needs the department');
check(await fails(svc.pdf({ from: '2026-01-01', to: '2026-12-12', scope: 'DEPARTMENT', departmentId: D }), 'VALIDATION_ERROR'), 'a period over 93 days is refused');
check(await fails(svc.report({ ...base, designation: 'POSITIVE' }), 'VALIDATION_ERROR'), 'an unknown designation is refused');
answer = { ...report, hasData: false, sections: [] };
check(await fails(svc.pdf({ ...base, scope: 'DEPARTMENT', departmentId: D }), 'NOT_FOUND'), 'nothing visible (or nothing allowed) is a refusal, not an empty PDF');
check(JSON.stringify(await svc.access()) === '{"hr":false}', 'before the migration is run there is simply nothing to open');

// 20270526000100: a job role chosen for one employee, and the code before that migration is run
answer = report;
await svc.pdf({ ...base, scope: 'INDIVIDUAL', profileId: P, reportAs: 'SALES_EXECUTIVE' });
check(JSON.stringify(asked.at(-1)) === JSON.stringify({ ...base, profileId: P, reportAs: 'SALES_EXECUTIVE' }), 'an individual PDF follows the job role chosen for the employee', asked.at(-1));
check(await fails(svc.report({ ...base, departmentId: D, reportAs: 'TELECALLER' }), 'VALIDATION_ERROR'), 'a job role to report as needs the employee');
answer = { ...report, hasData: false, sections: [], missingRole: true };
check(await fails(svc.pdf({ ...base, scope: 'INDIVIDUAL', profileId: P }), 'VALIDATION_ERROR'), 'an employee with no job role: the PDF asks for the job role');
answer = report;
check((await svc.options()).employees[0]?.designation === null && oldCalls.length === 0, 'the Employee Name list comes from perf_options_all (everyone, a person without a designation too)');
migrated = false;
check((await svc.options()).employees.length === 0 && oldCalls.includes('options'), 'before the migration is run, the list is perf_options\'s, as before');
await svc.report({ ...base, departmentId: D });
check(oldCalls.includes('report'), 'before the migration is run, a report without a chosen job role is perf_report\'s, as before');
check(await fails(svc.report({ ...base, profileId: P, reportAs: 'TELECALLER' }), 'SERVICE_UNAVAILABLE'), 'and a chosen job role says the database update is needed');

// ---- the call summary (daily report): Total Calls, Call Duration, Incoming, Outgoing, Customers Approached ---------------------------------------------
{
  const calls = { made: 92, connected: 65, notConnected: 27, unknownStatus: 0, connectRate: 70.7, talkSeconds: 12005, uniqueNumbers: 76, incoming: 4, missed: 2 };
  const one = (e: PerfEmployee, c?: typeof calls | null) => renderPerformancePdf({ ...report, sections: [{ ...report.sections[0], employees: [e] }], departments: [] }, 'INDIVIDUAL', c === undefined ? {} : { [e.profileId]: c });
  const withCalls = await textOf(await one(tc[0], calls));
  for (const [want, label] of [['Call summary', 'the heading'], ['TOTAL CALLS', 'total calls'], ['98', 'total calls = outgoing + incoming + missed (92 + 4 + 2)'], ['CALL DURATION', 'duration'], ['3h 20m', 'the duration'],
    ['INCOMING', 'incoming'], ['OUTGOING', 'outgoing'], ['CUSTOMERS APPROACHED', 'customers approached'], ['76', 'the customers']] as const) check(withCalls.flat.includes(want), `the call summary prints ${label}`);
  check(!(await textOf(await one(tc[0]))).flat.includes('Call summary'), 'without call data (not asked for or not readable) there is no call summary');
  check((await textOf(await one(tc[0], null))).flat.includes('has not been read for this employee yet'), 'an employee whose Crocodial data is not read yet says so, not zeros');
  check(!ind.flat.includes('Call summary'), 'a Sales Executive has no call summary');

  // the service: the individual PDF of a Telecaller / Business Associate reads the same Crocodial activity as the screen; everything else does not
  const readFor: string[] = [];
  const croc = { hrEmployee: async (id: string) => { readFor.push(id); return { person: { calls } }; } } as unknown as CrocodialReportRepository;
  const withSvc = new PerformanceReportService({ reportAs: async () => ({ ...report, sections: [{ ...report.sections[0], employees: [tc[0]] }], departments: [] }) } as unknown as PerformanceReportRepository, croc);
  const pdfOf = async (scope: string) => textOf(Buffer.from((await withSvc.pdf({ from: '2026-12-06', to: '2026-12-12', scope, profileId: '22222222-2222-4222-8222-222222222222', departmentId: '11111111-1111-4111-8111-111111111111', designation: 'TELECALLER' })).contentBase64, 'base64'));
  check((await pdfOf('INDIVIDUAL')).flat.includes('Call summary') && readFor.length === 1 && readFor[0] === tc[0].profileId, 'the service adds the call summary to an individual PDF');
  await pdfOf('DESIGNATION');
  check(readFor.length === 1, 'and does not read Crocodial for a designation or department PDF');
  const denied = new PerformanceReportService({ reportAs: async () => ({ ...report, sections: [{ ...report.sections[0], employees: [tc[0]] }], departments: [] }) } as unknown as PerformanceReportRepository,
    { hrEmployee: async () => { throw new AppError('FORBIDDEN', 'no'); } } as unknown as CrocodialReportRepository);
  const f = await denied.pdf({ from: '2026-12-06', to: '2026-12-12', scope: 'INDIVIDUAL', profileId: '22222222-2222-4222-8222-222222222222' });
  check(!(await textOf(Buffer.from(f.contentBase64, 'base64'))).flat.includes('Call summary'), 'a reader who may not read Crocodial activity still gets the PDF, without the call summary');
}

// HR's Weekly report: one employee, date by date, the parameters of their JOB ROLE only, on one landscape page --------------------------------------------
{
  const UU = '2b1a0c9e-5a0d-4b1e-8d52-6a1f6f0b1b11';
  const dates = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
  const asked2: Record<string, unknown>[] = [];
  const mk = (d: PerfDesignation) => {
    const one = (q: Record<string, unknown>): PerfReport => {
      const day = q.from === q.to ? dates.indexOf(String(q.from)) + 1 : 0;
      const m: Record<string, number | null> = Object.fromEntries(Object.entries(METRICS[d]).map(([k, v]) => [k, day ? (v === null ? null : Math.max(0, Math.round((v as number) / 7) * (day % 2 ? 1 : 0))) : v]));
      const e = emp('x1', `${d} Person`, d, m);
      return { ...report, from: String(q.from), to: String(q.to), sections: [section(d, [e], m)], departments: [] };
    };
    return new PerformanceReportService({ reportAs: async (q: Record<string, unknown>) => { asked2.push(q); return one(q); } } as unknown as PerformanceReportRepository);
  };
  const LABELS: Record<PerfDesignation, string[]> = {
    TELECALLER: ['Total Calls', 'Total Call Duration', 'Total Hot Leads', 'Total Demos Scheduled', 'Total Demos Attempted'],
    BUSINESS_ASSOCIATE: ['Total Connected Calls', 'Total Leads', 'Total Call Duration', 'Total Demos Given', 'Total Proposals Sent', 'Total Daily Follow-ups', 'Total Amount Proposed', 'Total Amount Received'],
    SALES_EXECUTIVE: ['Total Unique Visits', 'Total Demos', 'Total Shops Covered', 'Total Proposals Sent', 'Total Amount Proposed', 'Total Amount Received']
  };
  const all = new Set(Object.values(LABELS).flat());
  for (const d of ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'] as PerfDesignation[]) {
    asked2.length = 0;
    const svc2 = mk(d);
    const daily = await svc2.daily({ from: '2026-12-14', to: '2026-12-20', profileId: UU });
    check(daily.hasData && daily.days.length === 7 && daily.days[0].date === '2026-12-14' && daily.days[6].date === '2026-12-20', `${d}: the Weekly report has one entry for each of the seven dates`);
    check(asked2.length === 8 && asked2[0].from === '2026-12-14' && asked2[0].to === '2026-12-20', `${d}: the whole week is read once for the totals, then each day, through the same database function`, asked2.length);
    check(JSON.stringify(daily.employee?.metrics) === JSON.stringify(METRICS[d]), `${d}: the weekly total is the period's own figure, not the days added up`);
    const pdf = await svc2.pdf({ from: '2026-12-14', to: '2026-12-20', scope: 'INDIVIDUAL', profileId: UU, layout: 'weekly' });
    const bytes = Buffer.from(pdf.contentBase64, 'base64');
    const doc = await PDFDocument.load(bytes);
    const t = await textOf(bytes);
    const [pw, ph] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
    check(doc.getPageCount() === 1 && pw > ph, `${d}: the weekly PDF is a single landscape A4 page`, [doc.getPageCount(), pw, ph]);
    check(LABELS[d].every(l => t.flat.includes(l)), `${d}: the PDF has every parameter of the job role`, LABELS[d]);
    check([...all].filter(l => !LABELS[d].some(x => x.startsWith(l))).every(l => !t.flat.includes(l)), `${d}: and none of another role's parameters`);
    check(dates.every(x => t.flat.includes(`${x.slice(8)} Dec 2026`)) && t.flat.includes('Weekly Total'), `${d}: a row for each date and the weekly total`);
    check(/Employee-Performance-Weekly-/.test(pdf.fileName) && !/[^A-Za-z0-9._-]/.test(pdf.fileName), `${d}: the file is named as a weekly report`, pdf.fileName);
    if (process.env.PERF_PDF_DIR) { const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync(process.env.PERF_PDF_DIR, { recursive: true }); writeFileSync(`${process.env.PERF_PDF_DIR}/weekly-${d.toLowerCase()}.pdf`, bytes); }
  }
  check(await fails(mk('TELECALLER').daily({ from: '2026-12-14', to: '2027-02-20', profileId: UU }), 'VALIDATION_ERROR'), 'more than 31 days date by date is refused');
  check(await fails(mk('TELECALLER').daily({ from: '2026-12-14', to: '2026-12-20' }), 'VALIDATION_ERROR'), 'the Weekly report needs the employee');
  check(await fails(mk('TELECALLER').pdf({ from: '2026-12-14', to: '2026-12-20', scope: 'DEPARTMENT', departmentId: UU, layout: 'weekly' }), 'VALIDATION_ERROR'), 'the date-by-date layout is for one employee');
}

console.log(`=== EMPLOYEE PERFORMANCE PDF TESTS PASSED (${passed}) ===`);
