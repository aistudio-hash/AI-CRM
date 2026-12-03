import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Eye, Send } from 'lucide-react';
import type { DswForward, DswForwardResult, DswPerson, DswReport, DswReportType, DswTarget, DswWeekly } from '../../../../shared/contracts';
import { errorMessage } from '../../../lib/api/client';
import { dswApi, savePdf } from '../../../lib/api/designStudioWeekly';
import { btn, Card, Dialog, ErrorBanner, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { Tabs } from '../reportUi';
import { DswForwardedReports, TARGET_LABEL, TYPE_LABEL } from './DswForwardedReports';
import { APPROVAL, Badge, DswReportBody, dswPeriod, dswTime, PersonWeek, SUBMISSION, SummaryCards } from './DswReportView';
import { DSW_OPEN_EVENT, peekDswForward } from './dswEvents';

/**
 * Daily Reports > Weekly Reports for the Department Head of Amuwa Design Studio (20270328000100). The week is built by the database from the
 * daily reports of the department's Team Leads and Team Members (nobody types it again). Individual, team and department reports can be viewed,
 * downloaded as PDF and, after a review, forwarded to HR, the Superadmin or both; the forwarding status and the history are kept.
 */
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monday = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export function weekRange(kind: 'CURRENT' | 'PREVIOUS', now = new Date()): { from: string; to: string } {
  const m = addDays(monday(now), kind === 'PREVIOUS' ? -7 : 0);
  return { from: iso(m), to: iso(addDays(m, 6)) };
}

type Period = 'CURRENT' | 'PREVIOUS' | 'CUSTOM';
type View = 'individual' | 'team' | 'department' | 'forwarded';
interface Subject { type: DswReportType; id: string | null; name: string }
interface Filters { team: string; lead: string; member: string; submission: string; approval: string; forwarding: string }
const NO_FILTERS: Filters = { team: '', lead: '', member: '', submission: '', approval: '', forwarding: '' };

/** The forwards of one subject (latest first) and the status they add up to. */
function forwardsOf(all: DswForward[], s: Pick<Subject, 'type' | 'id'>): DswForward[] {
  return all.filter(f => f.reportType === s.type && (s.type === 'INDIVIDUAL' ? f.subjectProfileId === s.id : s.type === 'TEAM' ? f.subjectTeamId === s.id : true));
}
const forwardingState = (fs: DswForward[]): 'NOT_FORWARDED' | 'FORWARDED' | 'REVIEWED' =>
  fs.length === 0 ? 'NOT_FORWARDED' : fs[0].targets.every(t => t.reviewStatus === 'REVIEWED') ? 'REVIEWED' : 'FORWARDED';

const ForwardStatus: React.FC<{ fs: DswForward[] }> = ({ fs }) => {
  if (!fs.length) return <Badge tone="grey">Not forwarded</Badge>;
  const sent = new Map<DswTarget, { at: string; reviewed: boolean }>();
  for (const f of fs) for (const t of f.targets) if (!sent.has(t.target)) sent.set(t.target, { at: f.sentAt, reviewed: t.reviewStatus === 'REVIEWED' });
  return (
    <div className="flex flex-col items-start gap-1" data-testid="dsw-forward-status">
      {[...sent.entries()].map(([t, v]) => <Badge key={t} tone={v.reviewed ? 'green' : 'blue'}>{TARGET_LABEL[t]}: {v.reviewed ? 'Reviewed' : 'Sent'} {dswTime(v.at)}</Badge>)}
    </div>
  );
};

/** Review the report, then Send to HR / Send to Superadmin / Send to Both. One request id per opening: a double click sends once. */
const ForwardDialog: React.FC<{ subject: Subject; from: string; to: string; onClose: () => void; onSent: (r: DswForwardResult) => void }> = ({ subject, from, to, onClose, onSent }) => {
  const [report, setReport] = useState<DswReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    dswApi.report(subject.type, from, to, subject.id).then(setReport, e => setError(errorMessage(e)));
  }, [subject, from, to]);
  const send = async (targets: DswTarget[], key: string) => {
    if (busy) return;
    setBusy(key); setError('');
    try { onSent(await dswApi.forward({ type: subject.type, subjectId: subject.id, from, to, targets, requestId })); }
    catch (e) { setError(errorMessage(e)); setBusy(null); }
  };
  return (
    <Dialog title={`Review and forward · ${TYPE_LABEL[subject.type]} report`} description={`${subject.name} · ${dswPeriod(from, to)}`} onClose={() => { if (!busy) onClose(); }} wide persistent>
      <div className="space-y-4" data-testid="dsw-forward-dialog">
        <p className="text-sm text-slate-600">Check the report below. It is saved exactly as shown when you send it, and the recipient finds it in their dashboard.</p>
        {error ? <div role="alert"><ErrorBanner message={error} /></div> : null}
        <div className="sticky top-0 z-10 flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:justify-end">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={!!busy}>Cancel</button>
          <button type="button" className={btn.secondary} onClick={() => void send(['HR'], 'hr')} disabled={!!busy || !report} data-testid="dsw-send-hr"><Send className="w-3.5 h-3.5" aria-hidden="true" /> {busy === 'hr' ? 'Sending…' : 'Send to HR'}</button>
          <button type="button" className={btn.secondary} onClick={() => void send(['SUPER_ADMIN'], 'sa')} disabled={!!busy || !report} data-testid="dsw-send-sa"><Send className="w-3.5 h-3.5" aria-hidden="true" /> {busy === 'sa' ? 'Sending…' : 'Send to Superadmin'}</button>
          <button type="button" className={btn.primary} onClick={() => void send(['HR', 'SUPER_ADMIN'], 'both')} disabled={!!busy || !report} data-testid="dsw-send-both"><Send className="w-3.5 h-3.5" aria-hidden="true" /> {busy === 'both' ? 'Sending…' : 'Send to Both'}</button>
        </div>
        {!report && !error ? <Spinner label="Building the report…" /> : null}
        {report ? <DswReportBody r={report} /> : null}
      </div>
    </Dialog>
  );
};

const ViewDialog: React.FC<{ subject: Subject; from: string; to: string; onClose: () => void; onForward: () => void; onPdf: () => void; pdfBusy: boolean }> = ({ subject, from, to, onClose, onForward, onPdf, pdfBusy }) => {
  const [report, setReport] = useState<DswReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { dswApi.report(subject.type, from, to, subject.id).then(setReport, e => setError(errorMessage(e))); }, [subject, from, to]);
  return (
    <Dialog title={`${TYPE_LABEL[subject.type]} weekly report · ${subject.name}`} description={dswPeriod(from, to)} onClose={onClose} wide>
      <div className="space-y-4" data-testid="dsw-view">
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={onPdf} disabled={pdfBusy}><Download className="w-3.5 h-3.5" aria-hidden="true" /> {pdfBusy ? 'Preparing…' : 'Download PDF'}</button>
          <button type="button" className={btn.primary} onClick={onForward}><Send className="w-3.5 h-3.5" aria-hidden="true" /> Forward</button>
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        {!report && !error ? <Spinner label="Building the report…" /> : null}
        {report ? <DswReportBody r={report} /> : null}
      </div>
    </Dialog>
  );
};

export const DesignStudioWeekly: React.FC<{ reloadKey?: number }> = ({ reloadKey = 0 }) => {
  const [period, setPeriod] = useState<Period>('CURRENT');
  const [custom, setCustom] = useState(() => weekRange('CURRENT'));
  const range = period === 'CUSTOM' ? custom : weekRange(period);
  const [view, setView] = useState<View>(() => (peekDswForward() ? 'forwarded' : 'individual'));
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [data, setData] = useState<DswWeekly | null>(null);
  const [error, setError] = useState('');
  const [own, setOwn] = useState(0);
  const [viewing, setViewing] = useState<Subject | null>(null);
  const [forwarding, setForwarding] = useState<Subject | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState('');
  const rangeOk = range.from <= range.to && (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 <= 30;

  const load = useCallback(() => {
    if (!rangeOk) return undefined;
    let live = true;
    setError('');
    dswApi.weekly(range.from, range.to).then(d => { if (live) setData(d); }, e => { if (live) { setData(null); setError(errorMessage(e)); } });
    return () => { live = false; };
  }, [range.from, range.to, rangeOk]);
  useEffect(load, [load, reloadKey, own]);
  useEffect(() => {
    const on = () => setView('forwarded');
    window.addEventListener(DSW_OPEN_EVENT, on);
    return () => window.removeEventListener(DSW_OPEN_EVENT, on);
  }, []);

  const people = data?.people ?? [];
  const teams = useMemo(() => [...new Map(people.map(p => [p.teamId ?? '', p.team])).entries()], [people]);
  const leads = people.filter(p => p.kind === 'TEAM_LEAD');
  const members = people.filter(p => p.kind === 'MEMBER');
  const shown = people.filter(p =>
    (!f.team || (p.teamId ?? '') === f.team) && (!f.lead || p.leadId === f.lead || p.id === f.lead) && (!f.member || p.id === f.member)
    && (!f.submission || p.submission === f.submission) && (!f.approval || p.approval === f.approval)
    && (!f.forwarding || forwardingState(forwardsOf(data?.forwards ?? [], { type: 'INDIVIDUAL', id: p.id })) === f.forwarding));
  const filtered = Object.values(f).some(Boolean);

  const pdf = async (s: Subject) => {
    const key = `${s.type}-${s.id ?? ''}`;
    setPdfBusy(key); setError('');
    try { savePdf(await dswApi.reportPdf(s.type, range.from, range.to, s.id)); } catch (e) { setError(errorMessage(e)); } finally { setPdfBusy(null); }
  };
  const sent = (r: DswForwardResult) => {
    setForwarding(null);
    const to = r.forward.targets.map(t => TARGET_LABEL[t.target]).join(' and ');
    const skipped = r.skipped.map(s => `${TARGET_LABEL[s.target]} already has it (sent ${dswTime(s.sentAt)})`).join('; ');
    setBanner(r.repeated ? 'This report was already sent.' : `${TYPE_LABEL[r.forward.reportType]} report sent to ${to}${r.forward.version > 1 ? ` (version ${r.forward.version})` : ''}.${skipped ? ` ${skipped}.` : ''}`);
    setOwn(k => k + 1);
  };
  const deptSubject: Subject = { type: 'DEPARTMENT', id: null, name: data?.department ?? 'Amuwa Design Studio' };
  const actions = (s: Subject) => (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className={btn.secondary} onClick={() => setViewing(s)} aria-label={`View the ${TYPE_LABEL[s.type].toLowerCase()} report of ${s.name}`}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> View</button>
      <button type="button" className={btn.secondary} onClick={() => void pdf(s)} disabled={pdfBusy === `${s.type}-${s.id ?? ''}`} aria-label={`Download the ${TYPE_LABEL[s.type].toLowerCase()} report of ${s.name} as PDF`}>
        <Download className="w-3.5 h-3.5" aria-hidden="true" /> {pdfBusy === `${s.type}-${s.id ?? ''}` ? 'Preparing…' : 'PDF'}
      </button>
      <button type="button" className={btn.primary} onClick={() => setForwarding(s)} aria-label={`Forward the ${TYPE_LABEL[s.type].toLowerCase()} report of ${s.name}`}><Send className="w-3.5 h-3.5" aria-hidden="true" /> Forward</button>
    </div>
  );

  return (
    <div className="space-y-4" data-testid="dsw-weekly">
      <Card className="p-4 space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Weekly Reports · {data?.department ?? 'Amuwa Design Studio'}</h2>
          <p className="text-xs text-slate-500">Built from the daily reports your Team Leads and Team Members submitted (nobody writes them again). Missing reports are shown as missing and never counted as work.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div role="group" aria-label="Reporting week" className="inline-flex rounded-xl border border-slate-200 p-0.5">
            {(['CURRENT', 'PREVIOUS', 'CUSTOM'] as Period[]).map(p => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${period === p ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`} data-testid={`dsw-period-${p.toLowerCase()}`}>
                {p === 'CURRENT' ? 'Current Week' : p === 'PREVIOUS' ? 'Previous Week' : 'Custom Date Range'}
              </button>
            ))}
          </div>
          {period === 'CUSTOM' ? (
            <>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">From<input type="date" className={selectCls} value={custom.from} max={custom.to} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} data-testid="dsw-from" /></label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">To<input type="date" className={selectCls} value={custom.to} min={custom.from} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} data-testid="dsw-to" /></label>
            </>
          ) : <span className="text-sm font-medium text-slate-700" data-testid="dsw-range">{dswPeriod(range.from, range.to)}</span>}
        </div>
        {!rangeOk ? <p role="alert" className="text-xs text-rose-700">Choose a range of at most 31 days, starting before it ends.</p> : null}
        {data?.hrRecipients && data.hrRecipients.length === 0 ? <p className="text-xs text-amber-800">No HR member is named to receive weekly reports yet: Send to HR is refused until the Superadmin names one.</p> : null}
      </Card>

      {banner ? <div role="status" className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="dsw-banner">{banner}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!data && !error && rangeOk ? <Spinner label="Building the weekly reports…" /> : null}
      {data ? <SummaryCards s={data.summary} forwarded={data.forwards.length} /> : null}

      <Tabs tabs={[{ id: 'individual', label: 'Individual Reports' }, { id: 'team', label: 'Team Reports' }, { id: 'department', label: 'Department Reports' }, { id: 'forwarded', label: 'Forwarded Reports' }]}
        value={view} onChange={v => { setView(v as View); setBanner(''); }} />

      {data && view === 'individual' ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-4">
            {([
              ['team', 'Team', [['', 'All teams'], ...teams.map(([id, n]) => [id, n])]],
              ['lead', 'Team Lead', [['', 'All Team Leads'], ...leads.map(p => [p.id, p.name])]],
              ['member', 'Team Member', [['', 'All members'], ...members.map(p => [p.id, p.name])]],
              ['submission', 'Submission status', [['', 'All'], ['SUBMITTED', 'All submitted'], ['PARTIAL', 'Some missing'], ['MISSING', 'Missing'], ['NOT_EXPECTED', 'Not expected']]],
              ['approval', 'Approval status', [['', 'All'], ['APPROVED', 'Approved'], ['PENDING', 'Pending approval'], ['RETURNED', 'Returned'], ['REJECTED', 'Rejected'], ['MIXED', 'Partly approved'], ['NOT_SUBMITTED', 'No report']]],
              ['forwarding', 'Forwarding status', [['', 'All'], ['NOT_FORWARDED', 'Not forwarded'], ['FORWARDED', 'Forwarded'], ['REVIEWED', 'Reviewed']]]
            ] as [keyof Filters, string, string[][]][]).map(([key, label, opts]) => (
              <label key={key} className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">{label}
                <select className={selectCls} value={f[key]} onChange={e => setF(x => ({ ...x, [key]: e.target.value }))} data-testid={`dsw-filter-${key}`}>
                  {opts.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                </select>
              </label>
            ))}
            {filtered ? <button type="button" className={btn.secondary} onClick={() => setF(NO_FILTERS)}>Clear filters</button> : null}
          </div>
          {shown.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">{filtered ? 'Nobody matches these filters.' : 'Nobody in the department reported or was expected to report in this period.'}</p> : (
            <>
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full table-fixed text-xs" data-testid="dsw-individual-table">
                  <thead className="border-b border-slate-100 bg-slate-50/60 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="w-[11rem] px-2 py-2">Employee</th><th className="w-[8rem] px-2 py-2">Team / Team Lead</th><th className="w-[6rem] px-2 py-2">Week</th>
                      <th className="w-[5rem] px-2 py-2">Tasks</th><th className="px-2 py-2">Work completed / pending / note</th><th className="w-[7rem] px-2 py-2">Submission</th>
                      <th className="w-[7rem] px-2 py-2">Team Lead approval</th><th className="w-[8rem] px-2 py-2">Forwarding</th><th className="w-[6.5rem] px-2 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shown.map(p => <IndividualRow key={p.id} p={p} range={range} fs={forwardsOf(data.forwards, { type: 'INDIVIDUAL', id: p.id })} actions={actions({ type: 'INDIVIDUAL', id: p.id, name: p.name })} />)}
                  </tbody>
                </table>
              </div>
              <ul className="xl:hidden divide-y divide-slate-100">
                {shown.map(p => (
                  <li key={p.id} className="space-y-2 p-4" data-testid="dsw-individual-card" data-id={p.id}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div><p className="font-bold text-slate-900">{p.name}</p><p className="text-xs text-slate-500">{p.designation ?? (p.kind === 'TEAM_LEAD' ? 'Team Lead' : 'Team Member')} · {p.team}{p.kind === 'MEMBER' ? ` · ${p.lead ?? 'no Team Lead'}` : ''}</p></div>
                      <Badge tone={SUBMISSION[p.submission].tone}>{p.submittedDays}/{p.expectedDays} · {SUBMISSION[p.submission].label}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-1.5"><Badge tone={APPROVAL[p.approval].tone}>{p.approvalLevel === 'TEAM_LEAD' ? 'Team Lead' : 'Department Head'}: {APPROVAL[p.approval].label}</Badge><ForwardStatus fs={forwardsOf(data.forwards, { type: 'INDIVIDUAL', id: p.id })} /></div>
                    {p.days.length ? <p className="text-sm text-slate-700 line-clamp-2 break-words">{p.days[p.days.length - 1].workCompleted}</p> : null}
                    {actions({ type: 'INDIVIDUAL', id: p.id, name: p.name })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      ) : null}

      {data && view === 'team' ? (
        <div className="grid gap-3 lg:grid-cols-2" data-testid="dsw-teams">
          {data.teams.length === 0 ? <Card className="p-8 text-center text-sm text-slate-500">No team reported in this period.</Card> : null}
          {data.teams.map(t => {
            const s: Subject = { type: 'TEAM', id: t.teamId, name: t.team };
            const ppl = people.filter(p => (p.teamId ?? null) === (t.teamId ?? null));
            return (
              <Card key={t.teamId ?? 'none'} className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="text-sm font-bold text-slate-900">{t.team}</h3><p className="text-xs text-slate-500">Team Lead: {t.leads.join(', ') || 'none'} · {t.people} people</p></div>
                  <ForwardStatus fs={forwardsOf(data.forwards, s)} />
                </div>
                <p className="text-xs text-slate-600">{t.submitted} reports submitted · <span className={t.missing ? 'text-rose-700' : ''}>{t.missing} missing</span> · {t.approved} approved</p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 text-sm">
                  {ppl.map(p => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span>{p.name}<span className="text-xs text-slate-500"> · {p.kind === 'TEAM_LEAD' ? 'Team Lead' : p.designation ?? 'Team Member'}</span></span>
                      <span className="flex gap-1"><Badge tone={SUBMISSION[p.submission].tone}>{p.submittedDays}/{p.expectedDays}</Badge><Badge tone={APPROVAL[p.approval].tone}>{APPROVAL[p.approval].label}</Badge></span>
                    </li>
                  ))}
                </ul>
                {actions(s)}
              </Card>
            );
          })}
        </div>
      ) : null}

      {data && view === 'department' ? (
        <div data-testid="dsw-department"><Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="text-sm font-bold text-slate-900">{data.department}: every Team Lead and Team Member</h3><p className="text-xs text-slate-500">{dswPeriod(data.periodStart, data.periodEnd)}</p></div>
            <ForwardStatus fs={forwardsOf(data.forwards, deptSubject)} />
          </div>
          {actions(deptSubject)}
          <DswReportBody r={data} />
        </Card></div>
      ) : null}

      {view === 'forwarded' ? <DswForwardedReports viewer="HEAD" title="Forwarded reports" description="Every weekly report you sent, with each recipient's review and remarks." reloadKey={reloadKey + own} /> : null}

      {viewing ? <ViewDialog subject={viewing} from={range.from} to={range.to} onClose={() => setViewing(null)} onPdf={() => void pdf(viewing)} pdfBusy={pdfBusy === `${viewing.type}-${viewing.id ?? ''}`}
        onForward={() => { setForwarding(viewing); setViewing(null); }} /> : null}
      {forwarding ? <ForwardDialog subject={forwarding} from={range.from} to={range.to} onClose={() => setForwarding(null)} onSent={sent} /> : null}
    </div>
  );
};

const IndividualRow: React.FC<{ p: DswPerson; range: { from: string; to: string }; fs: DswForward[]; actions: React.ReactNode }> = ({ p, range, fs, actions }) => {
  const last = p.days[p.days.length - 1];
  return (
    <tr className="align-top" data-testid="dsw-individual-row" data-id={p.id}>
      <td className="px-2 py-2.5"><p className="font-semibold text-slate-900">{p.name}</p><p className="text-slate-500">{p.designation ?? (p.kind === 'TEAM_LEAD' ? 'Team Lead' : 'Team Member')}</p></td>
      <td className="px-2 py-2.5 text-slate-700">{p.team}<p className="text-slate-500">{p.kind === 'TEAM_LEAD' ? 'is the Team Lead' : p.lead ?? 'no Team Lead'}</p></td>
      <td className="px-2 py-2.5 text-slate-600">{dswPeriod(range.from, range.to)}</td>
      <td className="px-2 py-2.5 text-slate-700">{p.completedTasks.length}/{p.assignedTasks.length}<p className="text-slate-500">done / assigned</p></td>
      <td className="px-2 py-2.5 text-slate-700">
        {last ? (
          <div className="space-y-0.5">
            <p className="line-clamp-2 break-words"><b>Done:</b> {last.workCompleted ?? '-'}</p>
            <p className="line-clamp-1 break-words text-slate-500"><b>Pending:</b> {last.pendingWork ?? '-'}</p>
            <p className="line-clamp-1 break-words text-slate-500"><b>Note:</b> {last.remarks ?? '-'}</p>
            {p.days.length > 1 ? <p className="text-slate-400">latest of {p.days.length} days</p> : null}
          </div>
        ) : <span className="text-rose-700">No report this week</span>}
      </td>
      <td className="px-2 py-2.5"><Badge tone={SUBMISSION[p.submission].tone}>{p.submittedDays}/{p.expectedDays} · {SUBMISSION[p.submission].label}</Badge></td>
      <td className="px-2 py-2.5"><Badge tone={APPROVAL[p.approval].tone}>{p.approvalLevel === 'DEPARTMENT_HEAD' ? 'Dept. Head: ' : ''}{APPROVAL[p.approval].label}</Badge></td>
      <td className="px-2 py-2.5"><ForwardStatus fs={fs} /></td>
      <td className="px-2 py-2.5">{actions}</td>
    </tr>
  );
};

export { PersonWeek };
