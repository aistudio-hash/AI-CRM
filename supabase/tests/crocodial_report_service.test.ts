/**
 * Send to HR (server/services/CrocodialReportService.ts), with a fake repository and a fake private store: one PDF and one record per department and
 * side; a section already sent unchanged or with nobody's data is skipped; every file stored is recorded with the checksum of the bytes stored; no
 * orphan file when the database refuses; a retried click is the same request; the stored file is checked against its checksum before it is served;
 * and before the migration is run there is simply nothing to open.
 */
import { createHash } from 'node:crypto';
import type { CrocReport, CrocReportSection, CrocSubmittedReport } from '../../shared/contracts.js';
import { AppError } from '../../server/http/errors.js';
import type { CrocodialReportRepository, CrocReportStoredFile } from '../../server/repositories/CrocodialReportRepository.js';
import type { StorageRepository } from '../../server/repositories/StorageRepository.js';
import { CrocodialReportService } from '../../server/services/CrocodialReportService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
async function fails(p: Promise<unknown>, code: string, pattern?: RegExp): Promise<AppError | null> {
  try { await p; } catch (e) { return e instanceof AppError && e.code === code && (!pattern || pattern.test(e.message)) ? e : null; }
  return null;
}

const person = (i: number, available = true) => ({
  profileId: `p${i}`, name: `Person ${i}`, role: 'TEAM_MEMBER' as const, designation: 'Team Member', roleDetail: null, teamName: 'T', timezone: 'Asia/Kolkata', departmentId: 'x', departmentName: 'x',
  division: 'SALES' as const, available, stale: false, lastSyncAt: available ? '2026-12-12T07:15:00.000Z' : null,
  calls: available ? { made: 5, connected: 3, notConnected: 2, unknownStatus: 0, connectRate: 60, talkSeconds: 300, uniqueNumbers: 4, incoming: 0, missed: 0 } : null,
  followups: available ? { scheduled: 2, completed: 1, pending: 1, overdue: 0, completionRate: 50 } : null
});
const section = (id: string, name: string, division: 'SALES' | 'SUPPORT', o: Partial<CrocReportSection> = {}): CrocReportSection => ({
  departmentId: id, departmentName: name, division, connectedEmployees: 2, unavailable: 0, anyStale: false, lastSyncAt: '2026-12-12T07:15:00.000Z', timezone: 'Asia/Kolkata', timezoneMixed: false,
  dataHash: id.padEnd(32, '0').slice(0, 32), alreadySent: null,
  totals: { made: 10, connected: 6, notConnected: 4, unknownStatus: 0, connectRate: 60, talkSeconds: 600, uniqueNumbers: 8, incoming: 0, missed: 0, followupsScheduled: 4, followupsCompleted: 2, followupsPending: 2, followupsOverdue: 0 },
  people: [person(1), person(2)], ...o
});
const report = (sections: CrocReportSection[]): CrocReport => ({
  from: '2026-12-06', to: '2026-12-12', timezone: 'Asia/Kolkata', generatedAt: '2026-12-12T08:35:00.000Z',
  filters: { departmentId: null, division: null, designation: null, profileId: null }, caller: { id: 'c', name: 'Ravi Mehta', designation: 'DH', designationName: 'Department Head' }, hasData: sections.length > 0, sections
});

// fakes -----------------------------------------------------------------------------------------------------------------------------------------------
class FakeRepo {
  built: unknown[] = [];
  submitted: { q: Record<string, unknown>; preset: string | null; requestId: string; hash: string; file: CrocReportStoredFile }[] = [];
  access = async () => ({ submit: true, read: false, scope: null });
  constructor(public next: CrocReport, public onSubmit?: (n: number) => Promise<{ repeated?: boolean; notified?: number }> | { repeated?: boolean; notified?: number }) {}
  build = async (q: unknown) => { this.built.push(q); return this.next; };
  submit = async (q: Record<string, unknown>, preset: string | null, requestId: string, hash: string, file: CrocReportStoredFile) => {
    this.submitted.push({ q, preset, requestId, hash, file });
    const r = (await this.onSubmit?.(this.submitted.length)) ?? {};
    return { report: { id: `r${this.submitted.length}`, department: String(q.departmentId), division: q.division } as unknown as CrocSubmittedReport, repeated: !!r.repeated, notified: r.notified ?? 2 };
  };
  get = async () => { throw new Error('not used'); };
}
class FakeStorage {
  files = new Map<string, Uint8Array>();
  removed: string[] = [];
  storeGenerated = async (_bucket: string, path: string, bytes: Uint8Array) => { this.files.set(path, bytes); return { provider: 'SUPABASE' as const, reference: `ref:${path}`, etag: 'e', size: bytes.length }; };
  remove = async (_bucket: string, paths: string[]) => { for (const p of paths) { this.files.delete(p); this.removed.push(p); } return true; };
  readStored = async (_provider: unknown, _bucket: string, path: string) => { const f = this.files.get(path); if (!f) throw new Error('missing'); return f; };
}
const mk = (r: CrocReport, onSubmit?: FakeRepo['onSubmit']) => {
  const repo = new FakeRepo(r, onSubmit), storage = new FakeStorage();
  return { repo, storage, svc: new CrocodialReportService(repo as unknown as CrocodialReportRepository, storage as unknown as StorageRepository) };
};
const REQ = '11111111-1111-4111-8111-111111111111';
const body = { from: '2026-12-06', to: '2026-12-12', requestId: REQ, preset: 'Last 7 Days' };

// the happy path -------------------------------------------------------------------------------------------------------------------------------------
{
  const { repo, storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES'), section('aaaa', 'M Pillar Corporation', 'SUPPORT'), section('bbbb', 'Digitree Infotech', 'SALES')]));
  const res = await svc.submit(body);
  check(res.sent.length === 3 && res.skipped.length === 0 && res.failed.length === 0 && res.notified === 6, 'three sections are three reports (one per department and side), and HR notifications are counted');
  check(repo.submitted.length === 3 && new Set(repo.submitted.map(s => s.requestId)).size === 3, 'each section has its own request id');
  check(repo.submitted.every(s => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/.test(s.requestId)), 'and a valid UUID');
  check(repo.submitted.map(s => `${s.q.departmentId}:${s.q.division}`).join() === 'aaaa:SALES,aaaa:SUPPORT,bbbb:SALES', 'each is recorded for its own department and side');
  check(repo.submitted.every(s => s.file.bucket === 'hr-documents' && s.file.path.startsWith(`crocodial-reports/${s.q.departmentId}/`) && s.file.path.endsWith('.pdf') && storage.files.has(s.file.path)), 'every PDF is in the private reports folder');
  check(repo.submitted.every(s => s.file.sha256 === createHash('sha256').update(storage.files.get(s.file.path)!).digest('hex') && s.file.size === storage.files.get(s.file.path)!.length), 'each recorded checksum and size are those of the stored bytes');
  check(repo.submitted.every(s => Buffer.from(storage.files.get(s.file.path)!.subarray(0, 5)).toString('latin1') === '%PDF-'), 'the stored files are PDFs');
  check(repo.submitted.every(s => s.hash.length === 32 && s.preset === 'Last 7 Days'), 'the section\'s figures hash and the period label travel with it');
  check(repo.submitted[0].file.fileName === 'Crocodial-Activity-M-Pillar-Corporation-Sales-2026-12-06-to-2026-12-12.pdf', 'the file is named after its department, side and period');
  check(storage.removed.length === 0, 'nothing is removed when everything works');
  const again = await mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')])).svc.submit(body);
  const retry = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]));
  await retry.svc.submit(body); await retry.svc.submit(body);
  check(retry.repo.submitted[0].requestId === retry.repo.submitted[1].requestId && again.sent.length === 1, 'the same click (same request id) gives the same section request id, so a retry is the same request');
}

// the filters reach the database, and only as filters --------------------------------------------------------------------------------------------------
{
  const { repo, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]));
  await svc.submit({ ...body, departmentId: '22222222-2222-4222-8222-222222222222', division: 'SALES', designation: 'TEAM_MEMBER', profileId: '33333333-3333-4333-8333-333333333333' });
  check((repo.built[0] as any).designation === 'TEAM_MEMBER' && (repo.submitted[0].q as any).profileId === '33333333-3333-4333-8333-333333333333' && (repo.submitted[0].q as any).departmentId === 'aaaa',
    'the designation and employee filters are passed on; the section recorded is the one the database built, not the browser\'s department id');
  check(await fails(svc.submit({ ...body, role: 'SUPER_ADMIN' }), 'VALIDATION_ERROR'), 'a parameter the report does not take is refused');
  check(await fails(svc.submit({ ...body, from: '2026-12-12', to: '2026-12-06' }), 'VALIDATION_ERROR', /start date is after/), 'a start date after the end date is refused');
  check(await fails(svc.submit({ ...body, from: '2026-01-01', to: '2026-12-12' }), 'VALIDATION_ERROR', /at most 93 days/), 'more than 93 days is refused');
  check(await fails(svc.submit({ ...body, division: 'GENERAL' }), 'VALIDATION_ERROR'), 'only Sales or Support');
  check(await fails(svc.submit({ ...body, requestId: 'x' }), 'VALIDATION_ERROR'), 'a request id is required');
  check(await fails(svc.exportPdf({ from: '2026-12-12', to: '2026-12-06' }), 'VALIDATION_ERROR'), 'the export validates the period too');
}

// skipped sections -------------------------------------------------------------------------------------------------------------------------------------
{
  const { repo, storage, svc } = mk(report([
    section('aaaa', 'M Pillar Corporation', 'SALES', { alreadySent: { id: 'old', sentAt: '2026-12-12T06:00:00.000Z' } }),
    section('aaaa', 'M Pillar Corporation', 'SUPPORT'),
    section('bbbb', 'Digitree Infotech', 'SALES', { connectedEmployees: 2, unavailable: 2, people: [person(1, false), person(2, false)] })
  ]));
  const res = await svc.submit(body);
  check(res.sent.length === 1 && res.sent[0].division === 'SUPPORT', 'only the section that was not already sent and has data is sent');
  check(res.skipped.some(s => s.reason === 'ALREADY_SENT' && s.sentAt) && res.skipped.some(s => s.reason === 'NO_DATA' && s.departmentName === 'Digitree Infotech'), 'the others are reported as skipped, with why');
  check(repo.submitted.length === 1 && storage.files.size === 1, 'and no file is stored for them');
}
{
  const { repo, storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES', { alreadySent: { id: 'old', sentAt: '2026-12-12T06:00:00.000Z' } })]));
  const e = await fails(svc.submit(body), 'CONFLICT', /already sent to HR on 12 Dec 2026, 11:30 IST and nothing has changed/);
  check(e && repo.submitted.length === 0 && storage.files.size === 0, 'everything already sent: a clear conflict with the date (India time), nothing stored');
}
check(await fails(mk(report([section('bbbb', 'Digitree Infotech', 'SALES', { unavailable: 2 })])).svc.submit(body), 'VALIDATION_ERROR', /not been read yet/), 'nobody\'s data read yet: nothing to send, and it says to sync first');
check(await fails(mk(report([])).svc.submit(body), 'VALIDATION_ERROR', /no Crocodial activity/), 'no matching employees: nothing to send');
check(await fails(mk(report([])).svc.exportPdf({ from: '2026-12-06', to: '2026-12-12' }), 'VALIDATION_ERROR', /nothing to export|no Crocodial activity/), 'and nothing to export');

// failures leave no orphan file ----------------------------------------------------------------------------------------------------------------------
{
  const { repo, storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES'), section('aaaa', 'M Pillar Corporation', 'SUPPORT')]),
    n => { if (n === 1) throw new AppError('CONFLICT', 'The Crocodial figures changed while the report was being prepared. Please send it again.'); return {}; });
  const res = await svc.submit(body);
  check(res.sent.length === 1 && res.failed.length === 1 && /figures changed/.test(res.failed[0].message), 'one section failing does not undo the other; the person is told which and why');
  check(storage.files.size === 1 && storage.removed.length === 1 && repo.submitted.length === 2, 'the file of the failed section is removed (no orphan)');
}
{
  const { storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]), () => { throw new AppError('CONFLICT', 'This report was already sent to HR on 12 Dec 2026 11:30 and nothing has changed since.'); });
  check(await fails(svc.submit(body), 'CONFLICT', /already sent to HR/) && storage.files.size === 0 && storage.removed.length === 1, 'a duplicate caught by the database (two tabs at once) is a clear conflict (never "0 reports sent") and its file is removed');
}
{
  const { storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]), () => { throw new AppError('FORBIDDEN', 'Only Operations Heads and Department Heads can send Crocodial activity reports to HR.'); });
  check(await fails(svc.submit(body), 'SERVICE_UNAVAILABLE', /Only Operations Heads/) && storage.files.size === 0, 'when nothing could be sent the person gets the error (not a success screen), and no file is kept');
}
{
  const { storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]), () => { throw new Error('connection reset with secret token abc'); });
  const e = await fails(svc.submit(body), 'SERVICE_UNAVAILABLE', /could not be sent/);
  check(e && !/secret|abc/.test(e.message) && storage.files.size === 0, 'an unexpected failure shows a plain message (no internals) and keeps no file');
}
{
  const { storage, svc } = mk(report([section('aaaa', 'M Pillar Corporation', 'SALES')]), () => ({ repeated: true, notified: 0 }));
  const res = await svc.submit(body);
  check(res.sent.length === 1 && res.notified === 0 && storage.files.size === 0, 'a request the database had already recorded keeps its first file; the new one is removed');
}

// opening a stored report ----------------------------------------------------------------------------------------------------------------------------
{
  const { repo, storage, svc } = mk(report([]));
  const bytes = new Uint8Array(Buffer.from('%PDF-1.7 stored report bytes'));
  storage.files.set('crocodial-reports/aaaa/f.pdf', bytes);
  const meta = { id: 'rid', fileName: 'Crocodial-Activity-X.pdf', storage: { provider: 'SUPABASE', bucket: 'hr-documents', path: 'crocodial-reports/aaaa/f.pdf', sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length } };
  const asked: unknown[] = [];
  repo.get = (async (...a: unknown[]) => { asked.push(a); return meta; }) as never;
  const f = await svc.file('22222222-2222-4222-8222-222222222222', { action: 'DOWNLOAD' });
  check(Buffer.from(f.contentBase64, 'base64').equals(Buffer.from(bytes)) && f.fileName === 'Crocodial-Activity-X.pdf' && (asked[0] as unknown[])[1] === 'DOWNLOAD', 'the stored file is served as stored, after the database was asked (and told it is a download)');
  check(!('storage' in f.report), 'the file\'s storage location never leaves the server');
  meta.storage.sha256 = 'a'.repeat(64);
  check(await fails(svc.file('22222222-2222-4222-8222-222222222222', {}), 'SERVICE_UNAVAILABLE', /could not be verified/), 'a file whose checksum no longer matches is not served');
  check(await fails(svc.file('not-a-uuid', {}), 'VALIDATION_ERROR'), 'a malformed id is refused before anything is read');
  check(await fails(svc.file('22222222-2222-4222-8222-222222222222', { action: 'DELETE' }), 'VALIDATION_ERROR'), 'only view or download');
  repo.get = (async () => { throw new AppError('NOT_FOUND', 'Report not found.'); }) as never;
  check(await fails(svc.file('22222222-2222-4222-8222-222222222222', {}), 'NOT_FOUND') && (await fails(svc.file('22222222-2222-4222-8222-222222222222', {}), 'NOT_FOUND'))!.message === 'Report not found.', 'a report the database will not show is "not found" and no file is read');
}

// before the migration is run ------------------------------------------------------------------------------------------------------------------------
{
  const { repo, svc } = mk(report([]));
  repo.access = async () => { throw new AppError('SERVICE_UNAVAILABLE', 'This feature needs a database update that has not been applied yet.'); };
  const a = await svc.access();
  check(!a.submit && !a.read && a.scope === null, 'before the migration is run nobody is offered the feature (no buttons, no menu entry, no error)');
  repo.access = async () => { throw new AppError('INTERNAL'); };
  check(await fails(svc.access(), 'INTERNAL'), 'but any other failure is not hidden');
}

// HR's Weekly report: one card per date, the period's own figures counted over the period (not added up) -------------------------------------------------
{
  const PID = '44444444-4444-4444-8444-444444444444';
  const reads: [string, string, number][] = [];
  const calls = (made: number) => ({ made, connected: made, notConnected: 0, unknownStatus: 0, connectRate: made ? 100 : null, talkSeconds: made * 60, uniqueNumbers: made, incoming: 0, missed: 0 });
  const repo = {
    hrEmployee: async (_id: string, from: string, to: string, limit: number, offset: number) => {
      reads.push([from, to, limit]); void offset;
      const day = from === to;
      // the whole period: 6 unique numbers although the days add up to 9 (the same numbers were called again on other days)
      const c = day ? calls(from === '2026-12-20' ? 0 : 3) : { ...calls(18), uniqueNumbers: 6, connectRate: 61.1 };
      return { person: { ...person(1), calls: c, followups: { scheduled: 2, completed: 1, pending: 1, overdue: 0, completionRate: 50 } }, from, to, timezone: 'Asia/Kolkata', generatedAt: '2026-12-21T05:00:00.000Z',
        caller: { id: 'h', name: 'Hema HR', designation: 'HR', designationName: 'HR' }, calls: { total: 0, offset: 0, limit, items: [] }, followups: { total: 0, items: [] } };
    }
  };
  const svc = new CrocodialReportService(repo as unknown as CrocodialReportRepository, new FakeStorage() as unknown as StorageRepository);
  const w = await svc.hrEmployeeDaily({ profileId: PID, from: '2026-12-14', to: '2026-12-20' });
  check(w.days.map(d => d.date).join() === '2026-12-14,2026-12-15,2026-12-16,2026-12-17,2026-12-18,2026-12-19,2026-12-20', 'the weekly report has one entry for every date of the week, Monday to Sunday');
  check(w.days[6].calls?.made === 0 && w.days[0].calls?.made === 3, 'a day without calls is a zero card, not a missing one');
  check(w.person.calls?.uniqueNumbers === 6 && w.person.calls.connectRate === 61.1 && w.days.reduce((n, d) => n + (d.calls?.uniqueNumbers ?? 0), 0) === 18, 'the week\'s unique numbers and connection % are read over the whole week, not added up from the days');
  check(reads.length === 8 && reads[0][0] === '2026-12-14' && reads[0][1] === '2026-12-20' && reads.every(r => r[2] === 1), 'one read for the week and one per date, none of them listing calls');
  check(await fails(svc.hrEmployeeDaily({ profileId: PID, from: '2026-12-01', to: '2026-12-31' }), 'VALIDATION_ERROR', /at most 14 days/), 'the day-by-day report is limited to two weeks');
  check(await fails(svc.hrEmployeeDaily({ profileId: PID, from: '2026-12-20', to: '2026-12-14' }), 'VALIDATION_ERROR', /start date is after/), 'a start date after the end date is refused');
  check(await fails(svc.hrEmployeeDaily({ profileId: 'x', from: '2026-12-14', to: '2026-12-20' }), 'VALIDATION_ERROR'), 'the employee id must be a UUID');
  const pdf = await svc.hrEmployeePdf({ profileId: PID, from: '2026-12-14', to: '2026-12-20', layout: 'daily' });
  check(pdf.fileName === 'Crocodial-Weekly-Activity-Person-1-2026-12-14-to-2026-12-20.pdf' && Buffer.from(pdf.contentBase64, 'base64').subarray(0, 5).toString('latin1') === '%PDF-', 'the weekly PDF is made from the same day-by-day read and named as a weekly report');
}

// the Sales job role filter (20270602000100) --------------------------------------------------------------------------------------------------------------
{
  const { crocReportQuerySchema, crocReportSubmitSchema } = await import('../../shared/validation.js');
  const { CrocodialReportRepository: Repo } = await import('../../server/repositories/CrocodialReportRepository.js');
  const base = { from: '2026-12-06', to: '2026-12-12' };
  check(crocReportQuerySchema.safeParse({ ...base, jobRole: 'SALES_EXECUTIVE' }).success, 'the job-role filter accepts Telecaller, Business Associate and Sales Executive');
  check(!crocReportQuerySchema.safeParse({ ...base, jobRole: 'TEAM_HEAD' }).success && !crocReportQuerySchema.safeParse({ ...base, jobRole: 'Telecaller ' }).success, 'a hierarchy role is not a job role');
  check(!crocReportSubmitSchema.safeParse({ ...base, jobRole: 'TELECALLER', requestId: '2b1a0c9e-5a0d-4b1e-8d52-6a1f6f0b1b11', departmentId: '2b1a0c9e-5a0d-4b1e-8d52-6a1f6f0b1b12', division: 'SALES' }).success, 'sending a report to HR does not take a job role');
  const seen: Record<string, unknown>[] = [];
  const db = { rpc: async (_fn: string, args: Record<string, unknown>) => { seen.push(args); return { data: {}, error: null }; } };
  const repo = new Repo(db as never);
  await repo.hrActivity({ ...base });
  await repo.hrActivity({ ...base, jobRole: 'TELECALLER' });
  check(!('p_job_role' in seen[0]) && seen[1].p_job_role === 'TELECALLER', 'the database is asked for a job role only when one is chosen (the report still works before the migration is run)');
}

console.log(`=== CROCODIAL REPORT SERVICE TESTS PASSED (${passed}) ===`);
