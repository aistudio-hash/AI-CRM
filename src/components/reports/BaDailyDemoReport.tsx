import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Send } from 'lucide-react';
import type { BaDemoReport, ReportDemo } from '../../../shared/contracts';
import { demoOutcome, demoReportText, hasNotes, NOTE_PARTS, type NotePart } from '../../../shared/baDemoReport';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { workReportsApi, type WorkReportForm } from '../../lib/api/workReports';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from '../crocodial/reports/period';
import { toast } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, Spinner } from '../team-member/pipeline/shared';
import { DemoFigures, DemoMeetingSummaries, DemoPdfButton } from './DemoMeetingSummaries';
import { notifyReportsChanged } from './reportEvents';
import { dateLabel, timeLabel } from './reportUi';

const MODES: [PeriodMode, string][] = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['custom', 'Custom']];

/** Corrects one demo's notes in place. Gemini's original is kept by the database; the text goes into the report as it stands when it is sent. */
const NotesEditor: React.FC<{ demo: ReportDemo; onSaved: () => void; onClose: () => void }> = ({ demo, onSaved, onClose }) => {
  const uid = useId();
  const [text, setText] = useState(() => Object.fromEntries(NOTE_PARTS.map(p => [p.key, demo[p.key] ?? ''])) as Record<NotePart, string>);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await demoNotesApi.save(demo.demoId, text); onSaved(); } catch (x) { setError(errorMessage(x)); setBusy(false); }
  };
  return (
    <form className="space-y-2" onSubmit={e => void save(e)} data-testid="demo-notes-editor">
      {NOTE_PARTS.map(p => (
        <div key={p.key}>
          <label htmlFor={`${uid}-${p.key}`} className="text-xs font-semibold text-slate-600">{p.label}</label>
          <textarea id={`${uid}-${p.key}`} rows={p.key === 'summary' ? 4 : 2} maxLength={8000} className={inputCls} value={text[p.key]} onChange={e => setText(t => ({ ...t, [p.key]: e.target.value }))} />
        </div>
      ))}
      {error ? <ErrorBanner message={error} /> : null}
      <div className="flex gap-2">
        <button type="submit" className={btn.primary} disabled={busy || (!demo.source && !text.summary.trim())}>{busy ? 'Saving...' : 'Save notes'}</button>
        <button type="button" className={btn.secondary} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
};

/**
 * Daily Reports > Daily Demo Report (20270611000100): the Business Associate's demos of a day with their complete meeting notes beside them and the
 * day's figures, all from the records. "Send Today's Report" submits it as their daily report: one per day, to the same people as before.
 */
export const BaDailyDemoReport: React.FC<{ reportsTo: string[]; visibleTo: string[]; reloadKey: number; onSent: () => void }> = ({ reportsTo, visibleTo, reloadKey, onSent }) => {
  const [mode, setMode] = useState<PeriodMode>('day');
  const [anchor, setAnchor] = useState(todayIst());
  const [custom, setCustom] = useState<[string, string]>([todayIst(), todayIst()]);
  const [data, setData] = useState<BaDemoReport | null>(null);
  const [error, setError] = useState('');
  const [problem, setProblem] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  const [from, to] = mode === 'custom' ? custom : rangeOf(mode, anchor);
  const valid = !!from && !!to && to >= from;
  const latest = useRef('');

  const load = useCallback(() => {
    if (!valid) return;
    const key = latest.current = `${from}|${to}`;
    setError('');
    demoNotesApi.myReport(from, to).then(r => { if (latest.current === key) setData(r); }, e => { if (latest.current === key) { setData(null); setError(errorMessage(e)); } });
  }, [from, to, valid]);
  useEffect(() => { setData(null); setEditing(null); setProblem(''); load(); }, [load]);
  useEffect(() => { if (reloadKey) load(); }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // notes that arrived while the page was in the background
  useEffect(() => { window.addEventListener('focus', load); return () => window.removeEventListener('focus', load); }, [load]);

  const send = async () => {
    if (running.current || !data?.summary || !data.canSend) return;
    running.current = true; setSending(true); setProblem('');
    try {
      let id = data.reportId;
      if (data.status !== 'REVISION_REQUIRED') {
        const saved = id ? await workReportsApi.get(id) : null;
        const t = demoReportText(data.summary, await demoNotesApi.dailyDraft(data.from));
        // what the person wrote in a saved draft is sent as they wrote it
        const own = saved?.content as { workCompleted?: string; pendingWork?: string; remarks?: string; assignedTasks?: { id: string }[]; completedTasks?: { id: string }[] } | undefined;
        const form = {
          title: saved?.title ?? `Daily demo report - ${dateLabel(data.from)}`, reportDate: data.from, periodType: 'DAILY', periodStart: data.from, periodEnd: data.from,
          content: {
            assignedTasks: (own?.assignedTasks ?? []).map(x => x.id), completedTasks: (own?.completedTasks ?? []).map(x => x.id),
            workCompleted: own?.workCompleted?.trim() || t.workCompleted,
            ...(own?.pendingWork?.trim() || t.pendingWork ? { pendingWork: own?.pendingWork?.trim() || t.pendingWork } : {}),
            ...(own?.remarks?.trim() ? { remarks: own.remarks.trim() } : {})
          }
        } as unknown as WorkReportForm;
        id = (id ? await workReportsApi.update(id, form) : await workReportsApi.create(form)).id;
      }
      await workReportsApi.submit(id!);
      toast.success('Your report was sent.');
      notifyReportsChanged();
      onSent();
    } catch (e) { setProblem(errorMessage(e)); } finally { running.current = false; setSending(false); load(); }
  };

  const single = from === to;
  const waiting = data ? data.demos.filter(d => ['Completed', 'Outcome to record'].includes(demoOutcome(d)) && !hasNotes(d)).length : 0;
  const unrecorded = data ? data.demos.filter(d => demoOutcome(d) === 'Outcome to record').length : 0;
  const date = 'rounded-lg border border-slate-200 px-2 py-1.5 text-sm';
  return (
    <div className="space-y-3" data-testid="ba-demo-report">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Period">
          {MODES.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${mode === id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}
        </div>
        {mode === 'custom' ? (
          <>
            <input type="date" aria-label="From" className={date} value={custom[0]} max={todayIst()} onChange={e => setCustom(c => [e.target.value, c[1]])} />
            <input type="date" aria-label="To" className={date} value={custom[1]} onChange={e => setCustom(c => [c[0], e.target.value])} />
          </>
        ) : (
          <>
            <button type="button" className={btn.secondary} aria-label="Previous period" onClick={() => setAnchor(a => stepAnchor(mode, a, -1))}><ChevronLeft className="w-4 h-4" aria-hidden="true" /></button>
            {mode === 'day' ? <input type="date" aria-label="Report day" className={date} value={anchor} max={todayIst()} onChange={e => { if (e.target.value) setAnchor(e.target.value); }} />
              : <span className="text-sm font-semibold text-slate-700">{dateLabel(from)} - {dateLabel(to)}</span>}
            <button type="button" className={btn.secondary} aria-label="Next period" disabled={rangeOf(mode, stepAnchor(mode, anchor, 1))[0] > todayIst()} onClick={() => setAnchor(a => stepAnchor(mode, a, 1))}><ChevronRight className="w-4 h-4" aria-hidden="true" /></button>
          </>
        )}
      </div>

      {!valid ? <p role="alert" className="text-sm text-rose-700">Choose a start date and an end date that is not before it.</p> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {valid && !data && !error ? <Spinner label="Preparing your report..." /> : null}
      {data && data.summary ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">{single ? 'Daily Demo Report' : 'Demo Report'}</h2>
              <p className="text-sm text-slate-600">{data.associate.name} | {single ? dateLabel(data.from) : `${dateLabel(data.from)} - ${dateLabel(data.to)}`}</p>
            </div>
            <DemoPdfButton load={() => demoNotesApi.myReportPdf(data.from, data.to)} />
          </div>
          {data.submittedAt ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="demo-report-sent">Sent {timeLabel(data.submittedAt)}{visibleTo.length ? ` to ${visibleTo.join(', ')}` : ''}. HR sees it in Employee Performance. {data.asSent ? 'It stays as you sent it; notes that were still missing are added when Google has them.' : ''}</p> : null}
          {data.status === 'REVISION_REQUIRED' ? <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">This report was sent back{data.reviewComment ? `: ${data.reviewComment}` : '.'} Correct the notes and send it again.</p> : null}
          {data.status === 'DRAFT' ? <p role="note" className="text-sm text-slate-600">Your saved draft for this day is sent together with the demos.</p> : null}
          <DemoFigures summary={data.summary} />
          {!data.submittedAt && unrecorded ? <p role="note" className="text-sm text-amber-800">{unrecorded} demo{unrecorded === 1 ? ' has' : 's have'} no outcome yet. Record it in Appointo to count it as conducted.</p> : null}
          {data.google && data.google !== 'READY' ? <p role="note" className="text-sm text-amber-800">Google Meet notes are not allowed yet. Open Appointo, Meeting notes, and choose Allow meeting notes.</p> : null}
          {data.demos.length ? (
            <DemoMeetingSummaries items={data.demos} renderNotes={(d, notes) => editing === d.demoId
              ? <NotesEditor demo={d} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast.success('The notes were saved.'); load(); }} />
              : <>{notes}{!data.submittedAt && d.demoStatus !== 'CANCELLED' && new Date(d.scheduledStart) <= new Date() ? (
                <button type="button" className="mt-2 inline-flex items-center gap-1 py-1 text-xs font-semibold text-blue-700 hover:underline" disabled={sending} onClick={() => setEditing(d.demoId)}
                  aria-label={`${hasNotes(d) ? 'Correct' : 'Add'} the notes of ${d.businessName || d.clientName || 'this demo'}`}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> {hasNotes(d) ? 'Correct notes' : 'Add notes'}</button>) : null}</>} />
          ) : <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">No demos were booked with you {single ? 'on this day' : 'in this period'}.</p>}
          {data.demos.length >= 300 ? <p className="text-xs text-amber-700">Only the first 300 demos are listed. Choose a shorter period for the others.</p> : null}
          {problem ? <ErrorBanner message={problem} /> : null}
          {data.canSend ? (
            <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-600">{editing ? 'Save or cancel the notes you are correcting first.' : !reportsTo.length ? 'No Team Lead or Department Head is set for you yet. Ask HR, then send the report.'
                : `Goes to ${(visibleTo.length ? visibleTo : reportsTo).join(', ')} and HR.${waiting ? ` ${waiting} demo${waiting === 1 ? ' is' : 's are'} still without notes.` : ''}`}</p>
              <button type="button" className={btn.primary} disabled={sending || !!editing || !reportsTo.length} aria-busy={sending} onClick={() => void send()} data-testid="send-demo-report">
                <Send className="w-3.5 h-3.5" aria-hidden="true" /> {sending ? 'Sending...' : data.from === todayIst() ? "Send Today's Report" : `Send report for ${dateLabel(data.from)}`}
              </button>
            </div>
          ) : !single ? <p className="text-xs text-slate-600">Reports are sent one day at a time. Choose Daily to send a day.</p> : null}
        </>
      ) : null}
    </div>
  );
};
