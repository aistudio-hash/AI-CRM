import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, FileDown, Pencil } from 'lucide-react';
import type { BaDemoFigures, BaDemoReport, CrocReportFile, ReportDemo } from '../../../shared/contracts';
import { demoState, hasNotes, lengthText, reportFigures } from '../../../shared/baDemoReport';
import { COMPACT_POINTS, demosByDay, heldAt, hiddenIn, noteSections, sameWords, type NoteSection } from '../../../shared/demoNotesView';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from '../crocodial/reports/period';
import { toast } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls } from '../team-member/pipeline/shared';
import { clockLabel, dateLabel } from './reportUi';

/**
 * The parts every demo report shares (Business Associate, HR, beside a submitted daily report): the period, the figures, and the demos date by date and client
 * by client with their notes as short points. Nothing here is typed in or sent by anybody.
 */
const MODES: [PeriodMode, string][] = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['custom', 'Custom']];
const dateCls = 'h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800';
const stepCls = 'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40';

export interface DemoPeriod { from: string; to: string; valid: boolean; picker: React.ReactNode }
/** Daily / Weekly / Monthly / Custom, in days of India whatever the browser's time zone. */
export function useDemoPeriod(first: PeriodMode = 'day'): DemoPeriod {
  const [mode, setMode] = useState<PeriodMode>(first);
  const [anchor, setAnchor] = useState(todayIst());
  const [custom, setCustom] = useState<[string, string]>([todayIst(), todayIst()]);
  const [from, to] = mode === 'custom' ? custom : rangeOf(mode, anchor);
  const valid = !!from && !!to && to >= from && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 92;
  const picker = (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Period">
          {MODES.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${mode === id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}
        </div>
        {mode === 'custom' ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <input type="date" aria-label="From" className={dateCls} value={custom[0]} onChange={e => setCustom(c => [e.target.value, c[1]])} />
            <input type="date" aria-label="To" className={dateCls} value={custom[1]} onChange={e => setCustom(c => [c[0], e.target.value])} />
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <button type="button" className={stepCls} aria-label="Previous period" onClick={() => setAnchor(a => stepAnchor(mode, a, -1))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            {mode === 'day' ? <input type="date" aria-label="Report day" className={dateCls} value={anchor} onChange={e => { if (e.target.value) setAnchor(e.target.value); }} />
              : <span className="px-1 text-sm font-semibold text-slate-700">{dateLabel(from)} - {dateLabel(to)}</span>}
            <button type="button" className={stepCls} aria-label="Next period" onClick={() => setAnchor(a => stepAnchor(mode, a, 1))}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </span>
        )}
      </div>
      {valid ? null : <p role="alert" className="text-sm text-rose-700">Choose an end date that is not before the start date, at most 93 days later.</p>}
    </div>
  );
  return { from, to, valid, picker };
}

const REFRESH_MS = 120_000;
/** Reads the report again when the person comes back to it and, only while a demo in it still waits for its outcome or notes, every two minutes. */
export function useDemoRefresh(load: () => void, items: ReportDemo[] | undefined) {
  const latest = useRef(load);
  latest.current = load;
  const waiting = !!items?.some(d => ['wait', 'plain'].includes(demoState(d).tone));
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') latest.current(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    const timer = waiting ? setInterval(again, REFRESH_MS) : undefined;
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); if (timer) clearInterval(timer); };
  }, [waiting]);
}

/** Three headline numbers, and the other figures small beneath them. */
export const DemoFigures: React.FC<{ figures: Partial<BaDemoFigures>; note?: string }> = ({ figures, note }) => {
  const all = reportFigures(figures), head = all.filter(f => ['demosConducted', 'durationSeconds', 'proposalsSent'].includes(f.key)), rest = all.filter(f => !head.includes(f));
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white" data-testid="demo-report-figures">
      <dl className={`grid divide-x divide-slate-100 ${head.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {head.map(f => <div key={f.key} className="px-3 py-2.5 sm:px-4"><dt className="text-xs text-slate-500">{f.label}</dt><dd className="text-lg font-bold leading-tight tabular-nums text-slate-900 sm:text-2xl">{f.value}</dd></div>)}
      </dl>
      {rest.length ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100 bg-slate-50/60 px-3 py-2.5 sm:grid-cols-4 sm:px-4 xl:grid-cols-7">
          {rest.map(f => <div key={f.key} className="min-w-0"><dt className="truncate text-[11px] text-slate-500">{f.label}</dt><dd className="text-sm font-semibold tabular-nums text-slate-800">{f.value}</dd></div>)}
        </dl>
      ) : null}
      {note ? <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500 sm:px-4">{note}</p> : null}
    </div>
  );
};

const CHIP: Record<string, string> = { good: 'bg-emerald-50 text-emerald-700', wait: 'bg-amber-50 text-amber-800', plain: 'bg-slate-100 text-slate-600', bad: 'bg-rose-50 text-rose-700' };
const Chip: React.FC<{ demo: ReportDemo; own: boolean }> = ({ demo, own }) => { const s = demoState(demo, own); return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP[s.tone]}`}>{s.label}</span>; };

const Notes: React.FC<{ sections: NoteSection[]; all: boolean }> = ({ sections, all }) => (
  <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
    {sections.map(s => (
      <section key={s.key} className={`min-w-0 ${sections.length === 1 ? 'md:col-span-2' : ''}`}>
        <h5 className="text-xs font-semibold text-slate-500">{s.label}</h5>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-sm leading-snug text-slate-800 marker:text-slate-300">
          {(all ? s.points : s.points.slice(0, COMPACT_POINTS[s.key])).map((p, i) => <li key={i} className="break-words">{p.topic ? <span className="font-semibold">{p.topic}: </span> : null}{p.text}{all && p.more ? ` ${p.more}` : ''}</li>)}
        </ul>
      </section>
    ))}
  </div>
);

const EDIT = [['summary', 'Meeting summary'], ['discussion', 'Discussion points'], ['requirements', 'Client requirements'], ['actionItems', 'Action items']] as const;
/** Corrects one demo's notes. Gemini's original is kept by the database; every report shows the corrected text at once. */
const NotesEditor: React.FC<{ demo: ReportDemo; onSaved: () => void; onClose: () => void }> = ({ demo, onSaved, onClose }) => {
  const uid = useId();
  const [text, setText] = useState(() => {
    // a follow-up is one of the action items: they are corrected together
    const actions = (demo.actionItems ?? '').split('\n').filter(Boolean);
    const follow = (demo.followUp ?? '').split('\n').filter(l => l && !actions.some(a => sameWords(a, l)));
    return { summary: demo.summary ?? '', discussion: demo.discussion ?? '', requirements: demo.requirements ?? '', actionItems: [...actions, ...follow].join('\n') };
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await demoNotesApi.save(demo.demoId, { ...text, followUp: '' }); onSaved(); } catch (x) { setError(errorMessage(x)); setBusy(false); }
  };
  return (
    <form className="space-y-2" onSubmit={e => void save(e)} data-testid="demo-notes-editor">
      <p className="text-xs text-slate-500">One point per line. Gemini's original notes are kept.</p>
      <div className="grid gap-2 md:grid-cols-2">
        {EDIT.map(([key, label]) => (
          <div key={key}>
            <label htmlFor={`${uid}-${key}`} className="text-xs font-semibold text-slate-600">{label}</label>
            <textarea id={`${uid}-${key}`} rows={4} maxLength={8000} className={inputCls} value={text[key]} onChange={e => setText(t => ({ ...t, [key]: e.target.value }))} />
          </div>
        ))}
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      <div className="flex gap-2">
        <button type="submit" className={btn.primary} disabled={busy || (!demo.source && !text.summary.trim())}>{busy ? 'Saving...' : 'Save notes'}</button>
        <button type="button" className={btn.secondary} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
};

const linkCls = 'inline-flex items-center gap-1 py-1 text-xs font-semibold text-blue-700 hover:underline';
/** One demo of a client: when, how long, and its notes. `onCorrected`: the reader is its Business Associate. */
const DemoEntry: React.FC<{ demo: ReportDemo; name: string; chip: boolean; showAssociate: boolean; onCorrected?: () => void }> = ({ demo: d, name, chip, showAssociate, onCorrected }) => {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const sections = noteSections(d), state = demoState(d, !!onCorrected), cut = hiddenIn(sections);
  const canCorrect = !!onCorrected && d.demoStatus !== 'CANCELLED' && new Date(d.scheduledStart) <= new Date();
  return (
    <div className="space-y-2" data-testid="demo-entry">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-slate-500">
          {[d.service, clockLabel(heldAt(d)), d.conducted || hasNotes(d) ? lengthText(d.durationSeconds) : null, showAssociate ? d.businessAssociate?.name : null].filter(Boolean).join(' · ')}
        </p>
        {chip ? <Chip demo={d} own={!!onCorrected} /> : null}
      </div>
      {editing ? <NotesEditor demo={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast.success('The notes were saved.'); onCorrected?.(); }} /> : (
        <>
          {sections.length ? <Notes sections={sections} all={all} /> : null}
          {state.message ? <p className="text-sm text-slate-500" data-testid="demo-no-notes">{state.message}</p> : null}
          {d.notesAddedLater ? <p className="text-xs text-slate-500">These notes became available after the daily report was submitted.</p> : null}
          {cut || canCorrect || d.documentUrl || d.edited ? (
            <div className="flex flex-wrap items-center gap-x-4">
              {cut ? <button type="button" className={linkCls} aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Show less' : 'Show all notes'}</button> : null}
              {canCorrect ? <button type="button" className={linkCls} onClick={() => setEditing(true)} aria-label={`${hasNotes(d) ? 'Correct' : 'Add'} the notes of ${name}`}><Pencil className="h-3 w-3" aria-hidden="true" /> {hasNotes(d) ? 'Correct notes' : 'Add notes'}</button> : null}
              {d.documentUrl ? <a className={linkCls} href={d.documentUrl} target="_blank" rel="noopener noreferrer">Original in Google Docs <ExternalLink className="h-3 w-3" aria-hidden="true" /></a> : null}
              {d.edited ? <span className="text-xs text-slate-500">{d.source === 'MANUAL' ? 'Written by the Business Associate' : 'Corrected by the Business Associate'}</span> : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

/** Date by date, and within a date client by client. */
export const DemoDays: React.FC<{ items: ReportDemo[]; showDates?: boolean; showAssociate?: boolean; onCorrected?: () => void }> = ({ items, showDates = true, showAssociate = false, onCorrected }) => (
  <div className="space-y-4" data-testid="demo-days">
    {demosByDay(items).map(({ day, clients }) => (
      <section key={day} className="space-y-2" aria-label={`Demos of ${dateLabel(day)}`}>
        {showDates ? <h3 className="text-sm font-bold text-slate-800">{dateLabel(day)} <span className="font-normal text-slate-500">· {clients.length} client{clients.length === 1 ? '' : 's'}</span></h3> : null}
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {clients.map(c => (
            <li key={c.key} className="space-y-2 p-3 sm:px-4" data-testid="demo-report-row">
              <div className="flex items-start justify-between gap-2">
                <h4 className="min-w-0 break-words text-sm font-bold text-slate-900">{c.name}{c.person && c.person !== c.name ? <span className="font-normal text-slate-500"> · {c.person}</span> : null}</h4>
                {c.demos.length === 1 ? <Chip demo={c.demos[0]} own={!!onCorrected} /> : null}
              </div>
              {c.demos.map(d => <DemoEntry key={d.demoId} demo={d} name={c.name} chip={c.demos.length > 1} showAssociate={showAssociate} onCorrected={onCorrected} />)}
            </li>
          ))}
        </ul>
      </section>
    ))}
  </div>
);

export const DemoPdfButton: React.FC<{ load: () => Promise<CrocReportFile>; disabled?: boolean }> = ({ load, disabled }) => {
  const [busy, setBusy] = useState(false);
  const get = async () => { setBusy(true); try { savePdf(await load()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); } };
  return <button type="button" className={btn.secondary} disabled={busy || disabled} onClick={() => void get()}><FileDown className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? 'Preparing...' : 'Download PDF'}</button>;
};

/** Beside a submitted daily report: the Business Associate's demos and notes as they were stored with it. Nothing for anybody else's report. */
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
  if (!report) return null;
  return (
    <section className="space-y-2" aria-label="Demos and meeting notes" data-testid="submitted-demo-report">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-800">Demos and meeting notes</h4>
        {report.reportId && report.summary ? <DemoPdfButton load={() => demoNotesApi.reportPdf(report.reportId!)} /> : null}
      </div>
      {report.summary ? <DemoFigures figures={report.summary} /> : null}
      {report.demos.length ? <DemoDays items={report.demos} showDates={false} /> : <p className="text-sm text-slate-500">No demos on this day.</p>}
    </section>
  );
};
