import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, FileDown, Pencil, X } from 'lucide-react';
import type { BaDemoFigures, BaDemoReport, CrocReportFile, ReportDemo } from '../../../shared/contracts';
import { conductedOnly, demoState, figuresOf, hasNotes, minutesText, reportFigures } from '../../../shared/baDemoReport';
import { allPoints, demosByDay, heldAt, mainPoints, noteSections, sameWords, type NotePoint, type NoteSection } from '../../../shared/demoNotesView';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from '../crocodial/reports/period';
import { toast } from '../feedback/AppFeedback';
import { btn, Dialog, ErrorBanner, inputCls } from '../team-member/pipeline/shared';
import { dateLabel, longDateLabel, timeLabel } from './reportUi';

/**
 * The parts every demo report shares (Business Associate, HR, beside a submitted daily report): the period, the two totals, and the demos that took place, date by
 * date and client by client, with their notes as short points. A missed, cancelled or coming demo is not listed (Appointo has it). Nothing here is typed in or sent by anybody.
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

const WAITING_MS = 120_000, TODAY_MS = 300_000;
/** Reads the report again when the person comes back to it; every two minutes while a demo in it waits for its notes, every five while today can still bring one. */
export function useDemoRefresh(load: () => void, items: ReportDemo[] | undefined, to: string) {
  const latest = useRef(load);
  latest.current = load;
  const every = !items ? 0 : conductedOnly(items).some(d => demoState(d).label === 'Awaiting notes') ? WAITING_MS : to >= todayIst() ? TODAY_MS : 0;
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') latest.current(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    const timer = every ? setInterval(again, every) : undefined;
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); if (timer) clearInterval(timer); };
  }, [every]);
}

/** The two totals. */
export const DemoFigures: React.FC<{ figures: Partial<BaDemoFigures>; note?: string }> = ({ figures, note }) => (
  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white" data-testid="demo-report-figures">
    <dl className="grid grid-cols-2 divide-x divide-slate-100">
      {reportFigures(figures).map(f => <div key={f.key} className="px-3 py-2.5 sm:px-4"><dt className="text-xs text-slate-500">{f.label}</dt><dd className="text-xl font-bold leading-tight tabular-nums text-slate-900 sm:text-2xl">{f.value}</dd></div>)}
    </dl>
    {note ? <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500 sm:px-4">{note}</p> : null}
  </div>
);

const Chip: React.FC<{ demo: ReportDemo }> = ({ demo }) => {
  const { label } = demoState(demo);
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${label === 'Completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{label}</span>;
};

const Points: React.FC<{ points: NotePoint[]; all: boolean }> = ({ points, all }) => (
  <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-sm leading-snug text-slate-800 marker:text-slate-300">
    {points.map((p, i) => <li key={i} className="break-words">{p.topic ? <span className="font-semibold">{p.topic}: </span> : null}{p.text}{all && p.more ? ` ${p.more}` : ''}</li>)}
  </ul>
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
/** One demo of a client: the product, how long it took, and its notes. `onCorrected`: the reader is its Business Associate. */
const DemoEntry: React.FC<{ demo: ReportDemo; name: string; chip: boolean; showAssociate: boolean; onCorrected?: () => void }> = ({ demo: d, name, chip, showAssociate, onCorrected }) => {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const sections = noteSections(d), every = allPoints(sections), main = mainPoints(sections), { message } = demoState(d, !!onCorrected);
  const cut = every.length > main.length || every.some(p => p.more);
  return (
    <div className="space-y-1.5" data-testid="demo-entry">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-slate-500">{[d.service, minutesText(d.durationSeconds), showAssociate ? d.businessAssociate?.name : null].filter(Boolean).join(' · ')}</p>
        {chip ? <Chip demo={d} /> : null}
      </div>
      {editing ? <NotesEditor demo={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast.success('The notes were saved.'); onCorrected?.(); }} /> : (
        <>
          {sections.length ? (
            <div>
              <h5 className="text-xs font-semibold text-slate-500">Meeting notes</h5>
              {all ? sections.map(s => <div key={s.key} className="mt-1"><h6 className="text-xs text-slate-500">{s.label}</h6><Points points={s.points} all /></div>) : <Points points={main} all={false} />}
            </div>
          ) : null}
          {message ? <p className="text-sm text-slate-500" data-testid="demo-no-notes">{message}</p> : null}
          {d.notesAddedLater ? <p className="text-xs text-slate-500">These notes became available after the daily report was submitted.</p> : null}
          {cut || onCorrected || d.documentUrl || d.edited ? (
            <div className="flex flex-wrap items-center gap-x-4">
              {cut ? <button type="button" className={linkCls} aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Show less' : 'Show all notes'}</button> : null}
              {onCorrected ? <button type="button" className={linkCls} onClick={() => setEditing(true)} aria-label={`${hasNotes(d) ? 'Correct' : 'Add'} the notes of ${name}`}><Pencil className="h-3 w-3" aria-hidden="true" /> {hasNotes(d) ? 'Correct notes' : 'Add notes'}</button> : null}
              {d.documentUrl ? <a className={linkCls} href={d.documentUrl} target="_blank" rel="noopener noreferrer">Original in Google Docs <ExternalLink className="h-3 w-3" aria-hidden="true" /></a> : null}
              {d.edited ? <span className="text-xs text-slate-500">{d.source === 'MANUAL' ? 'Written by the Business Associate' : 'Corrected by the Business Associate'}</span> : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

const clientLabel = (d: ReportDemo) => d.businessName || d.clientName || 'Client';
const clockIst = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const clock = (iso: string) => clockIst.format(new Date(iso)).toUpperCase();
const DETAIL_PARTS: [NoteSection['key'], string][] = [['summary', 'Meeting summary'], ['discussion', 'Discussion points'], ['requirements', 'Client requirements'], ['actions', 'Action items']];

/** HR: everything about one demo, in a pop-up. Gemini's complete notes part by part; the Google Docs original only when the database gave it to this reader. */
const DemoDetailsDialog: React.FC<{ demo: ReportDemo; onClose: () => void }> = ({ demo: d, onClose }) => {
  const sections = noteSections(d), { message } = demoState(d);
  const facts: [string, string | null][] = [
    ['Business', d.businessName], ['Contact person', d.clientName], ['Service', d.service], ['Business Associate', d.businessAssociate?.name ?? null],
    ['Mode', d.mode === 'IN_PERSON' ? 'In person' : 'Online'],
    ['Date and time', timeLabel(heldAt(d))],
    ['Meeting duration', `${minutesText(d.durationSeconds)}${d.actualStart && d.actualEnd ? ` (${clock(d.actualStart)} - ${clock(d.actualEnd)})` : ''}`]
  ];
  return (
    <Dialog title={clientLabel(d)} description={d.businessName && d.clientName && d.clientName !== d.businessName ? d.clientName : undefined} onClose={onClose} size="xl">
      <div className="space-y-4" data-testid="demo-details">
        <div className="flex items-center justify-between gap-2">
          <Chip demo={d} />
          <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Close meeting details" onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></button>
        </div>
        <section aria-label="Client and meeting">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
            {facts.filter((f): f is [string, string] => !!f[1]).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words font-medium text-slate-900">{v}</dd></div>)}
          </dl>
        </section>
        <section aria-label="Meeting notes" className="space-y-3">
          <h3 className="text-sm font-bold text-slate-800">Meeting notes</h3>
          {message ? <p className="text-sm text-slate-500">{message}</p> : null}
          {sections.length ? DETAIL_PARTS.map(([key, label]) => {
            const part = sections.find(x => x.key === key);
            if (!part && (key === 'summary' || key === 'requirements')) return null;
            return (
              <div key={key}>
                <h4 className="text-xs font-semibold text-slate-500">{label}</h4>
                {part ? <Points points={part.points} all /> : <p className="mt-0.5 text-sm text-slate-500">None recorded.</p>}
              </div>
            );
          }) : null}
          {d.edited ? <p className="text-xs text-slate-500">{d.source === 'MANUAL' ? 'Written by the Business Associate' : 'Corrected by the Business Associate'}</p> : null}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          {d.documentUrl ? <a className={linkCls} href={d.documentUrl} target="_blank" rel="noopener noreferrer">Original in Google Docs <ExternalLink className="h-3 w-3" aria-hidden="true" /></a> : <span />}
          <button type="button" className={btn.secondary} onClick={onClose}>Close</button>
        </div>
      </div>
    </Dialog>
  );
};

/** HR: one demo kept short (service, length, who, status, a line of the notes); the rest is behind View Meeting Details. */
const CompactDemoEntry: React.FC<{ demo: ReportDemo; chip: boolean; showAssociate: boolean }> = ({ demo: d, chip, showAssociate }) => {
  const [open, setOpen] = useState(false);
  const preview = mainPoints(noteSections(d)).slice(0, 2).map(p => p.text).join(' '), { message } = demoState(d);
  return (
    <div className="space-y-1.5" data-testid="demo-entry">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-slate-500">{[d.service, minutesText(d.durationSeconds), showAssociate ? d.businessAssociate?.name : null].filter(Boolean).join(' · ')}</p>
        {chip ? <Chip demo={d} /> : null}
      </div>
      <p className={`line-clamp-2 break-words text-sm leading-snug ${preview ? 'text-slate-700' : 'text-slate-500'}`} data-testid="demo-notes-preview">{preview || message}</p>
      <button type="button" className={btn.secondary} onClick={() => setOpen(true)} aria-label={`View meeting details of ${clientLabel(d)}`}>View Meeting Details</button>
      {open ? <DemoDetailsDialog demo={d} onClose={() => setOpen(false)} /> : null}
    </div>
  );
};

/** The demos that took place, date by date, and within a date client by client. */
export const DemoDays: React.FC<{ items: ReportDemo[]; showDates?: boolean; showAssociate?: boolean; onCorrected?: () => void; /** HR: longest meeting first, short entries with a details pop-up */ compact?: boolean }> = ({ items, showDates = true, showAssociate = false, onCorrected, compact = false }) => (
  <div className="space-y-4" data-testid="demo-days">
    {demosByDay(conductedOnly(items), { order: compact ? 'duration' : 'time' }).map(({ day, clients }) => (
      <section key={day} className="space-y-2" aria-label={`Demos of ${dateLabel(day)}`}>
        {showDates ? <h3 className="text-sm font-bold text-slate-800">{longDateLabel(day)} <span className="font-normal text-slate-500">· {clients.length} client{clients.length === 1 ? '' : 's'}</span></h3> : null}
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {clients.map(c => (
            <li key={c.key} className="space-y-2 p-3 sm:px-4" data-testid="demo-report-row">
              <div className="flex items-start justify-between gap-2">
                <h4 className="min-w-0 break-words text-sm font-bold text-slate-900">{c.name}{c.person && c.person !== c.name ? <span className="font-normal text-slate-500"> · {c.person}</span> : null}</h4>
                {c.demos.length === 1 ? <Chip demo={c.demos[0]} /> : null}
              </div>
              {c.demos.map(d => compact ? <CompactDemoEntry key={d.demoId} demo={d} chip={c.demos.length > 1} showAssociate={showAssociate} />
                : <DemoEntry key={d.demoId} demo={d} name={c.name} chip={c.demos.length > 1} showAssociate={showAssociate} onCorrected={onCorrected} />)}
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
  const demos = conductedOnly(report.demos);
  return (
    <section className="space-y-2" aria-label="Demos and meeting notes" data-testid="submitted-demo-report">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-800">Demos and meeting notes</h4>
        {report.reportId && report.summary && demos.length ? <DemoPdfButton load={() => demoNotesApi.reportPdf(report.reportId!)} /> : null}
      </div>
      {demos.length ? <><DemoFigures figures={figuresOf(demos)} /><DemoDays items={demos} showDates={false} /></> : <p className="text-sm text-slate-500">No demos were conducted on this day.</p>}
    </section>
  );
};
