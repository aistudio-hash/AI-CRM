import React, { useMemo, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { AI_STUDIO_REPORT_STATUS_LABELS } from '../../../shared/contracts';
import type { AiStudioHrAccess, AiStudioHrLeadReport, AiStudioHrMemberReport, AiStudioHrPerformance as Data, AiStudioHrReview } from '../../../shared/contracts';
import { aiStudioHrAssignSchema, aiStudioHrReviewSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Pager, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { newRequestId } from '../ai-studio/taskFieldsDraft';
import { HrReviewList, ReportTaskTable, deadlineStatus, indiaDay } from '../ai-studio/reportTasks';
import { dateText, dateTimeText, todayIso, useLoad } from '../ai-studio/ui';
import { rangeOf, type PeriodMode } from '../crocodial/reports/period';
import { downloadHrReportPdf, type HrReportPdfInput } from './aiStudioReportPdf';
import { SendToSuperAdmin } from './SendToSuperAdmin';

/**
 * The reports inside HR > Daily Reports – AI Studio (20270620000100; until 2027 its own "Daily Report Reviews" menu entry): every AI Studio employee with their daily report of a day (or their reports of a period), and its
 * actions: View Report, Add Review, and on the Super Admin's page Assign a task (HR's page has no Assign; `forward` is HR's page). Open to the HR employees the Super Admin named and to the Super Admin; the database checks it on every call.
 */
type Person = { id: string; name: string; role: 'Team Lead' | 'Team Member'; leadId: string | null; leadName: string | null };
type Report = AiStudioHrMemberReport | AiStudioHrLeadReport;
interface Row { key: string; person: Person; r: Report | null; submittedAt: string | null; reviews: AiStudioHrReview[]; overdue: boolean }
const PAGE = 25;

const rowsOf = (d: Data): Row[] => {
  const people = new Map<string, Person>();
  for (const t of d.teams) {
    if (t.leadId) people.set(t.leadId, { id: t.leadId, name: t.leadName ?? t.teamName, role: 'Team Lead', leadId: t.leadId, leadName: t.leadName });
    for (const m of t.members) people.set(m.id, { id: m.id, name: m.name, role: 'Team Member', leadId: t.leadId, leadName: t.leadName });
  }
  const row = (r: Report, person: Person): Row => {
    const submittedAt = d.submittedAt?.[r.id] ?? r.sentToHrAt;
    const day = submittedAt ? indiaDay(submittedAt) : r.reportDate;
    return { key: r.id, person, r, submittedAt, reviews: (d.reviews ?? []).filter(v => v.reportId === r.id), overdue: r.tasks.some(t => deadlineStatus(t, day) === 'Overdue') };
  };
  const rows = [
    ...d.leadReports.map(r => row(r, { id: r.leadId, name: r.leadName, role: 'Team Lead', leadId: r.leadId, leadName: r.leadName })),
    // the report keeps the Team Lead it was submitted to
    ...d.memberReports.map(r => row(r, { id: r.memberId, name: r.memberName, role: 'Team Member', leadId: r.leadId, leadName: r.leadName }))
  ];
  const sent = new Set(rows.map(x => x.person.id));
  for (const p of people.values()) if (!sent.has(p.id)) rows.push({ key: p.id, person: p, r: null, submittedAt: null, reviews: [], overdue: false });
  return rows.sort((a, b) => (b.r?.reportDate ?? '').localeCompare(a.r?.reportDate ?? '') || a.person.name.localeCompare(b.person.name));
};
const pdfOf = (x: Row, d: Data): HrReportPdfInput => ({
  name: x.person.name, role: x.person.role, team: x.r!.teamName, reportDate: x.r!.reportDate, status: AI_STUDIO_REPORT_STATUS_LABELS[x.r!.status], workCompleted: x.r!.workCompleted,
  pendingWork: x.r!.pendingWork, progressUpdate: x.r!.description, remarks: x.r!.remarks, tasks: x.r!.tasks, submittedAt: x.submittedAt, reviews: d.reviews ? x.reviews : undefined
});

const chip = 'inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap';
const smallBtn = `${ghostBtn} !h-10 !px-3 !text-[13px]`;

export const DailyReportReviews: React.FC<{ forward?: boolean }> = ({ forward = true }) => {
  const access = useLoad<AiStudioHrAccess>(() => aiStudioApi.hrAccess(), []);
  const allowed = !!access.data?.allowed;
  const today = todayIso();
  const [period, setPeriod] = useState<PeriodMode>('day');
  const [day, setDay] = useState(today);
  const [custom, setCustom] = useState({ from: today, to: today });
  const [from, to] = period === 'custom' ? [custom.from, custom.to] : rangeOf(period, day);
  const data = useLoad<Data | null>(() => (allowed ? aiStudioApi.hrPerformance(from, to) : Promise.resolve(null)), [allowed, from, to]);
  const [f, setF] = useState({ person: '', lead: '', role: '', review: '', overdue: false });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<{ kind: 'assign' | 'view' | 'review'; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const d = data.data;
  const all = useMemo(() => (d ? rowsOf(d) : []), [d]);
  const people = useMemo(() => [...new Map(all.map(x => [x.person.id, x.person])).values()].sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const rows = all.filter(x => (!f.person || x.person.id === f.person) && (!f.lead || x.person.leadId === f.lead) && (!f.role || x.person.role === f.role) && (!f.overdue || x.overdue)
    && (!f.review || (f.review === 'missing' ? !x.r : !!x.r && (f.review === 'reviewed') === x.reviews.length > 0)));
  const set = (patch: Partial<typeof f>) => { setF(v => ({ ...v, ...patch })); setPage(1); };
  const withReport = rows.filter(x => x.r);
  const forwarded = useMemo(() => (d ? withReport.map(x => pdfOf(x, d)) : []), [d, f, all]); // eslint-disable-line react-hooks/exhaustive-deps

  if (access.loading && !access.data) return <Spinner label="Opening the reports…" />;
  if (access.error) return <ErrorBanner message={access.error} onRetry={access.reload} />;
  if (!allowed) return <Card className="p-8 text-center text-sm text-slate-500" label="No access">Daily Reports – AI Studio is open only to the HR employees the Super Admin named, and the Super Admin.</Card>;

  // before migration 20270620000100 the reports are listed; assigning and reviewing wait for it
  const ready = !!d?.reviews;
  const current = open ? all.find(x => x.key === open.key) : undefined;
  const download = async (list: Row[], hint?: string) => {
    setBusy(true); setProblem('');
    try { await downloadHrReportPdf(list.map(x => pdfOf(x, d!)), hint); } catch (e) { setProblem(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <section className="space-y-4" aria-label="AI Studio daily reports" data-testid="daily-report-reviews">
      <div className="flex justify-end">
        <button type="button" className={ghostBtn} disabled={busy || withReport.length === 0} onClick={() => void download(withReport, `${from}-to-${to}`)}><Download className="w-4 h-4" aria-hidden="true" />{busy ? 'Preparing…' : 'Download PDF'}</button>
      </div>
      <Card className="p-3 sm:p-4">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <select aria-label="Period" className={fieldCls} value={period} onChange={e => { setPeriod(e.target.value as PeriodMode); setPage(1); }}>
            <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option><option value="custom">Custom dates</option>
          </select>
          {period === 'custom' ? (
            <>
              <input type="date" aria-label="From" className={fieldCls} value={custom.from} max={custom.to} onChange={e => { if (e.target.value) { setCustom(c => ({ ...c, from: e.target.value })); setPage(1); } }} />
              <input type="date" aria-label="To" className={fieldCls} value={custom.to} min={custom.from} max={today} onChange={e => { if (e.target.value) { setCustom(c => ({ ...c, to: e.target.value })); setPage(1); } }} />
            </>
          ) : <input type="date" aria-label="Report date" className={`${fieldCls} lg:col-span-2`} value={day} max={today} onChange={e => { if (e.target.value) { setDay(e.target.value); setPage(1); } }} />}
          <select aria-label="Employee name" className={fieldCls} value={f.person} onChange={e => set({ person: e.target.value })}>
            <option value="">All employees</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select aria-label="Team Lead" className={fieldCls} value={f.lead} onChange={e => set({ lead: e.target.value })}>
            <option value="">All Team Leads</option>{d?.teams.filter(t => t.leadId).map(t => <option key={t.leadId} value={t.leadId!}>{t.leadName}</option>)}
          </select>
          <select aria-label="Team Lead or Team Member" className={fieldCls} value={f.role} onChange={e => set({ role: e.target.value })}>
            <option value="">Team Leads and Team Members</option><option value="Team Lead">Team Leads</option><option value="Team Member">Team Members</option>
          </select>
          <select aria-label="Review status" className={fieldCls} value={f.review} onChange={e => set({ review: e.target.value })}>
            <option value="">All reports</option><option value="pending">Review pending</option><option value="reviewed">Reviewed</option><option value="missing">Not submitted</option>
          </select>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-slate-600">
          <label className="inline-flex items-center gap-2 cursor-pointer"><input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={f.overdue} onChange={e => set({ overdue: e.target.checked })} />Overdue tasks only</label>
          <span>{from === to ? dateText(from) : `${dateText(from)} to ${dateText(to)}`}</span>
        </div>
      </Card>
      {d && !ready && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{forward ? 'Deadlines' : 'Assigning tasks, deadlines'} and reviews start once the database update for this page has been run.</p>}
      {(data.error || problem) && <ErrorBanner message={data.error || problem} onRetry={data.error ? data.reload : undefined} />}
      {data.loading && !d && <Spinner label="Loading the reports…" />}
      {d && (
        <Card>
          {rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">Nobody matches these filters.</p> : (
            <ul className={`divide-y divide-slate-100 ${data.loading ? 'opacity-60' : ''}`} data-testid="review-rows">
              {rows.slice((page - 1) * PAGE, page * PAGE).map(x => (
                <li key={x.key} className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center" data-testid="review-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 break-words">{x.person.name}</p>
                    <p className="text-xs text-slate-500">{x.person.role === 'Team Lead' ? 'Team Lead' : x.person.leadName ? `Team Lead: ${x.person.leadName}` : 'No Team Lead'}</p>
                  </div>
                  <div className="flex flex-1 flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    {x.r ? (
                      <>
                        <span className={`${chip} bg-emerald-50 text-emerald-700`}>Submitted</span>
                        {x.overdue && <span className={`${chip} bg-rose-50 text-rose-700`}>Overdue task</span>}
                        {ready && <span className={`${chip} ${x.reviews.length ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{x.reviews.length ? 'Reviewed' : 'Review pending'}</span>}
                        <span className="basis-full sm:basis-auto">{from !== to ? `Report of ${dateText(x.r.reportDate)} · ` : ''}{dateTimeText(x.submittedAt)}</span>
                      </>
                    ) : <span className={`${chip} bg-amber-50 text-amber-800`}>Not submitted</span>}
                  </div>
                  <div className={`grid ${forward && x.reviews.length === 0 ? 'grid-cols-2' : 'grid-cols-3'} gap-2 sm:flex sm:flex-wrap`}>
                    {!forward && <button type="button" className={smallBtn} disabled={!ready} onClick={() => setOpen({ kind: 'assign', key: x.key })} aria-label={`Assign a task to ${x.person.name}`}><Plus className="w-4 h-4 -mr-1 max-sm:hidden" aria-hidden="true" />Assign</button>}
                    <button type="button" className={smallBtn} disabled={!x.r} onClick={() => setOpen({ kind: 'view', key: x.key })} aria-label={`View Report of ${x.person.name}`}>View Report</button>
                    {x.reviews.length > 0 && <button type="button" className={smallBtn} onClick={() => setOpen({ kind: 'view', key: x.key })} aria-label={`View Review of ${x.person.name}'s report`}>View Review</button>}
                    <button type="button" className={smallBtn} disabled={!x.r || !ready} onClick={() => setOpen({ kind: 'review', key: x.key })} aria-label={`Add Review for ${x.person.name}`}>Add Review</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {rows.length > PAGE && <div className="p-4 border-t border-slate-100"><Pager page={page} pageSize={PAGE} total={rows.length} noun="rows" onPage={setPage} /></div>}
        </Card>
      )}
      {d && forward && <SendToSuperAdmin reports={forwarded} from={from} to={to} disabled={data.loading} />}
      {current && open?.kind === 'assign' && <AssignDialog person={current.person} onClose={() => setOpen(null)} />}
      {current?.r && open?.kind === 'review' && <ReviewDialog x={current} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); data.reload(); }} />}
      {current?.r && open?.kind === 'view' && (
        <ReportView x={current} busy={busy} ready={ready} onClose={() => setOpen(null)} onReview={() => setOpen({ kind: 'review', key: current.key })} onDownload={() => void download([current], `${current.person.name}-${current.r!.reportDate}`)} />
      )}
    </section>
  );
};

const Part: React.FC<{ label: string; text: string | null }> = ({ label, text }) => (
  <div><h3 className="text-xs font-semibold text-slate-500">{label}</h3><p className="mt-0.5 text-sm text-slate-800 whitespace-pre-wrap break-words">{text?.trim() || 'Nothing written'}</p></div>
);

const ReportView: React.FC<{ x: Row; busy: boolean; ready: boolean; onClose: () => void; onReview: () => void; onDownload: () => void }> = ({ x, busy, ready, onClose, onReview, onDownload }) => (
  <Dialog size="xl" title={x.person.name} description={`Report of ${dateText(x.r!.reportDate)} · submitted ${dateTimeText(x.submittedAt)}`} onClose={onClose}>
    <div className="space-y-4" data-testid="review-report">
      <ReportTaskTable tasks={x.r!.tasks} day={x.submittedAt ? indiaDay(x.submittedAt) : x.r!.reportDate} />
      <Part label="Work Completed" text={x.r!.workCompleted} />
      <Part label="Work Pending" text={x.r!.pendingWork} />
      {x.r!.description?.trim() && <Part label="Progress Update" text={x.r!.description} />}
      {x.r!.remarks?.trim() && <Part label="Additional Note" text={x.r!.remarks} />}
      {x.r!.blockers?.trim() && <Part label="Challenges" text={x.r!.blockers} />}
      {ready && <section className="space-y-1.5" aria-label="HR reviews"><h3 className="text-xs font-semibold text-slate-500">HR review</h3>
        {x.reviews.length ? <HrReviewList reviews={x.reviews} /> : <p className="text-sm text-slate-500">Not reviewed yet.</p>}</section>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onClose}>Close</button>
        <button type="button" className={ghostBtn} disabled={busy} onClick={onDownload}><Download className="w-4 h-4" aria-hidden="true" />PDF</button>
        {ready && <button type="button" className={primaryBtn} onClick={onReview}>Add Review</button>}
      </div>
    </div>
  </Dialog>
);

const ReviewDialog: React.FC<{ x: Row; onClose: () => void; onSaved: () => void }> = ({ x, onClose, onSaved }) => {
  const [note, setNote] = useState('');
  const [clientRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioHrReviewSchema.safeParse({ note, clientRequestId });
    if (!parsed.success) { setProblem(parsed.error.issues[0].message); return; }
    setBusy(true); setProblem('');
    try { await aiStudioApi.addHrReview(x.r!.id, parsed.data.note, clientRequestId); toast.success(`Review saved. ${x.person.name} can see it.`); onSaved(); } catch (err) { setProblem(errorMessage(err)); setBusy(false); }
  };
  return (
    <Dialog size="lg" persistent title={`Review ${x.person.name}'s report`} description={dateText(x.r!.reportDate)} onClose={onClose}>
      <form onSubmit={save} noValidate className="space-y-4">
        <Field label="Review" htmlFor="hr-review-note" required>
          <textarea id="hr-review-note" className={textareaCls} rows={4} maxLength={2000} value={note} disabled={busy} onChange={e => setNote(e.target.value)} />
        </Field>
        {x.reviews.length > 0 && <div className="space-y-1.5"><h3 className="text-xs font-semibold text-slate-500">Earlier reviews</h3><HrReviewList reviews={x.reviews} /></div>}
        {problem && <ErrorBanner message={problem} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy ? 'Saving…' : 'Save Review'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const AssignDialog: React.FC<{ person: Person; onClose: () => void }> = ({ person, onClose }) => {
  const [t, setT] = useState({ title: '', description: '', dueDate: '' });
  const [clientRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { assigneeId: person.id, ...t, clientRequestId };
    const parsed = aiStudioHrAssignSchema.safeParse(body);
    if (!parsed.success) { setProblem(parsed.error.issues[0].message); return; }
    setBusy(true); setProblem('');
    try { await aiStudioApi.hrAssign(body); toast.success(`Task assigned to ${person.name}.`); onClose(); } catch (err) { setProblem(errorMessage(err)); setBusy(false); }
  };
  return (
    <Dialog size="lg" persistent title={`Assign a task to ${person.name}`} onClose={onClose}>
      <form onSubmit={save} noValidate className="space-y-3">
        <Field label="Title" htmlFor="hr-assign-title" required><input id="hr-assign-title" className={fieldCls} maxLength={200} value={t.title} disabled={busy} onChange={e => setT({ ...t, title: e.target.value })} /></Field>
        <Field label="Description" htmlFor="hr-assign-description"><textarea id="hr-assign-description" className={textareaCls} rows={3} maxLength={4000} value={t.description} disabled={busy} onChange={e => setT({ ...t, description: e.target.value })} /></Field>
        <Field label="Deadline" htmlFor="hr-assign-due" required><input id="hr-assign-due" type="date" className={fieldCls} min={todayIso()} value={t.dueDate} disabled={busy} onChange={e => setT({ ...t, dueDate: e.target.value })} /></Field>
        {problem && <ErrorBanner message={problem} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostBtn} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy ? 'Assigning…' : 'Assign Task'}</button>
        </div>
      </form>
    </Dialog>
  );
};
