import React, { useCallback, useEffect, useState } from 'react';
import { FileDown } from 'lucide-react';
import type { BaDemoReport, BaDemoReportSummary, ReportDemo } from '../../../shared/contracts';
import { demoOutcome, hasNotes, lengthText, NOTE_PARTS, notesPlaceholder, summaryFigures } from '../../../shared/baDemoReport';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { toast } from '../feedback/AppFeedback';
import { btn } from '../team-member/pipeline/shared';
import { dateLabel, timeLabel } from './reportUi';

const QUOTE: Record<string, string> = { DRAFT: 'Draft', FINAL: 'Prepared, not sent', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Rejected', EXPIRED: 'Expired' };
const chip = (o: string) => (o === 'Completed' ? 'bg-emerald-50 text-emerald-700' : o === 'Scheduled' ? 'bg-blue-50 text-blue-700' : o === 'Outcome to record' ? 'bg-amber-50 text-amber-800' : 'bg-rose-50 text-rose-700');
const COLS = 'md:grid md:grid-cols-[13rem_minmax(0,1fr)]';

/** Every demo with its complete meeting notes beside it: nothing to open. On a phone the notes stand under the demo. */
export const DemoMeetingSummaries: React.FC<{ items: ReportDemo[]; showAssociate?: boolean; renderNotes?: (d: ReportDemo, notes: React.ReactNode) => React.ReactNode }> = ({ items, showAssociate, renderNotes }) => (
  <div className="rounded-xl border border-slate-200 bg-white text-sm overflow-hidden" data-testid="demo-meeting-summaries">
    <div className={`hidden ${COLS} bg-slate-50 text-xs font-semibold text-slate-600`} aria-hidden="true">
      <span className="px-3 py-2">Demo details</span><span className="px-3 py-2">Meeting notes</span>
    </div>
    <ul className="divide-y divide-slate-200">
      {items.map(d => {
        const o = demoOutcome(d);
        const notes = (
          <div className="space-y-2">
            {hasNotes(d) ? NOTE_PARTS.map(p => d[p.key] ? (
              <div key={p.key}><h5 className="text-xs font-semibold text-slate-600">{p.label}</h5><p className="whitespace-pre-line break-words text-slate-800">{d[p.key]}</p></div>
            ) : null) : <p className="text-slate-500" data-testid="demo-no-notes">{notesPlaceholder(d)}</p>}
            {d.notesAddedLater ? <p className="text-xs text-slate-500">These notes became available after the report was submitted.</p> : null}
            {hasNotes(d) ? <p className="text-xs text-slate-500">{d.source === 'MANUAL' ? 'Written by the Business Associate' : d.edited ? 'Gemini, corrected by the Business Associate' : 'Gemini'}</p> : null}
          </div>
        );
        return (
          <li key={d.demoId} className={COLS} data-testid="demo-report-row">
            <div className="space-y-0.5 bg-slate-50/60 px-3 py-2.5 text-xs text-slate-600 md:border-r md:border-slate-200">
              <h4 className="text-sm font-bold text-slate-900 break-words">{d.businessName || d.clientName || 'Client'}</h4>
              {d.businessName && d.clientName ? <p className="break-words">{d.clientName}</p> : null}
              {d.service ? <p>{d.service}</p> : null}
              <p>{timeLabel(d.actualStart ?? d.scheduledStart)}</p>
              <p>{lengthText(d.durationSeconds)}</p>
              {showAssociate && d.businessAssociate ? <p>{d.businessAssociate.name}</p> : null}
              <p>Quotation: {d.quotation ? QUOTE[d.quotation.status] ?? d.quotation.status : 'Not prepared'}</p>
              {d.nextFollowUp ? <p>Next follow-up: {dateLabel(d.nextFollowUp)}</p> : null}
              <span className={`inline-block rounded-full px-2 py-0.5 font-semibold ${chip(o)}`}>{o}</span>
            </div>
            <div className="min-w-0 px-3 py-2.5">{renderNotes ? renderNotes(d, notes) : notes}</div>
          </li>
        );
      })}
    </ul>
  </div>
);

export const DemoFigures: React.FC<{ summary: BaDemoReportSummary }> = ({ summary }) => (
  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200" data-testid="demo-report-figures">
    {summaryFigures(summary).map(f => (
      <div key={f.label} className="bg-white px-3 py-2"><dt className="text-xs text-slate-500">{f.label}</dt><dd className="text-base font-bold tabular-nums text-slate-900">{f.value}</dd></div>
    ))}
  </dl>
);

export const DemoPdfButton: React.FC<{ load: () => ReturnType<typeof demoNotesApi.reportPdf>; disabled?: boolean }> = ({ load, disabled }) => {
  const [busy, setBusy] = useState(false);
  const get = async () => { setBusy(true); try { savePdf(await load()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); } };
  return <button type="button" className={btn.secondary} disabled={busy || disabled} onClick={() => void get()}><FileDown className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? 'Preparing...' : 'Download PDF'}</button>;
};

/** The figures and demos of one submitted report. */
export const SubmittedDemos: React.FC<{ report: BaDemoReport; heading: string }> = ({ report: r, heading }) => (
  <section className="space-y-2" aria-label={heading} data-testid="submitted-demo-report">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-bold text-slate-800">{heading}</h4>
      {r.reportId && r.summary ? <DemoPdfButton load={() => demoNotesApi.reportPdf(r.reportId!)} /> : null}
    </div>
    {r.summary ? <DemoFigures summary={r.summary} /> : null}
    {r.demos.length ? <DemoMeetingSummaries items={r.demos} /> : <p className="text-sm text-slate-500">No demos on this day.</p>}
  </section>
);

/** Beside a submitted daily report: the Business Associate's demos and notes as they were sent. Nothing for anybody else's report. */
export const DemoReportSection: React.FC<{ reportId: string; refreshKey?: number }> = ({ reportId, refreshKey = 0 }) => {
  const [report, setReport] = useState<BaDemoReport | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    let live = true;
    setFailed(false);
    // before migration 20270611000100 there is no stored report: the day's demos as they are now
    demoNotesApi.report(reportId).then(async r => r ?? demoNotesApi.forReport(reportId).then((demos): BaDemoReport | null => demos.length
      ? { reportId, from: '', to: '', status: null, submittedAt: null, reviewComment: null, associate: { id: '', name: '' }, asSent: false, summary: null, demos } : null))
      .then(r => { if (live) setReport(r); }, () => { if (live) { setReport(null); setFailed(true); } });
    return () => { live = false; };
  }, [reportId]);
  useEffect(load, [load, refreshKey]);
  if (failed) return <p role="alert" className="text-sm text-amber-800">The demos of this report could not be read. <button type="button" className="font-semibold underline" onClick={load}>Try again</button></p>;
  return report ? <SubmittedDemos report={report} heading="Demos and meeting notes" /> : null;
};

/** HR > Employee Performance: the submitted reports of the period in full, and under them the demos no submitted report holds yet. */
export const PerfDemoReportsSection: React.FC<{ from: string; to: string; departmentId?: string; profileId?: string; meetings: ReportDemo[]; more: boolean }> = ({ from, to, departmentId, profileId, meetings, more }) => {
  const [data, setData] = useState<{ total: number; items: BaDemoReport[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setData(null); setFailed(false);
    demoNotesApi.submitted({ from, to, departmentId, profileId }).then(r => { if (live) setData(r); }, () => { if (live) { setFailed(true); setData({ total: 0, items: [] }); } });
    return () => { live = false; };
  }, [from, to, departmentId, profileId, meetings]);
  if (!data) return <p className="text-xs text-slate-500" role="status">Loading the submitted demo reports...</p>;
  const sent = new Set(data.items.flatMap(r => r.demos.map(d => d.demoId)));
  const rest = meetings.filter(d => !sent.has(d.demoId));
  return (
    <div className="space-y-4">
      {failed ? <p role="alert" className="text-xs text-amber-700">The submitted demo reports could not be read. View the report again.</p> : null}
      {data.items.map(r => <SubmittedDemos key={r.reportId} report={r} heading={`Daily Demo Report: ${r.associate.name}, ${dateLabel(r.from)}`} />)}
      {data.total > data.items.length ? <p className="text-[11px] text-amber-700">Only the latest {data.items.length} of {data.total} submitted reports are listed. Choose a shorter period for the others.</p> : null}
      {rest.length || !data.items.length ? (
        <section className="space-y-1" aria-label="Demo Meeting Summary" data-testid="perf-demo-meetings">
          <h3 className="text-sm font-bold text-slate-800">{data.items.length ? 'Demos not in a submitted report' : 'Demo Meeting Summary'} <span className="text-xs font-normal text-slate-500">· {rest.length} meeting{rest.length === 1 ? '' : 's'}</span></h3>
          {rest.length ? <DemoMeetingSummaries items={rest} showAssociate /> : <p className="text-xs text-slate-500">No demo meetings in this period.</p>}
        </section>
      ) : null}
      {more ? <p className="text-[11px] text-amber-700">Only the latest are listed. Choose a shorter period for the others.</p> : null}
    </div>
  );
};
