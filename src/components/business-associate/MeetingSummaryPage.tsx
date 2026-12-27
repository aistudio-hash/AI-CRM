import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCopy, FilePlus2, Pencil, RefreshCw, Save, Search, Sparkles } from 'lucide-react';
import type { DemoMeeting, MeetingSummaryDetails, MeetingSummaryFull, BaMeetingSummaryList } from '../../../shared/contracts';
import type { SummaryLanguage } from '../../../shared/meetingSummary/types';
import { MEETING_TRANSCRIPT_MAX } from '../../../shared/validation';
import { useAuth } from '../../context/AuthContext';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { meetingSummariesApi } from '../../lib/api/meetingSummaries';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { btn, ErrorBanner, Field, Pager, Spinner } from '../team-member/pipeline/shared';
import { dateTimeText, EmptyState, tcInput, tcSelect } from '../telecaller/ui';

/**
 * AI Meeting Summary (docs/MEETING_SUMMARY_ENGINE.md), a trial section of the Business Associate: a pasted transcript, the summary the CRM's own engine
 * writes from it, and the person's edited version. The three are kept apart. What the engine was unsure of stands beside the summary, and so
 * does the sentence of the meeting behind each statement: the summary is a draft until its reader marks it as reviewed.
 */
const LANGUAGES: Record<SummaryLanguage, string> = { AUTO: 'Detect automatically', ENGLISH: 'English', HINDI: 'Hindi', HINGLISH: 'Hinglish', MARATHI: 'Marathi', GUJARATI: 'Gujarati' };
const PAGE = 10;
const pad = (n: number) => String(n).padStart(2, '0');
/** The value of a date and time box, in this device's time. */
const localInput = (iso: string | Date) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
interface Form { demoId: string; clientName: string; businessName: string; meetingAt: string; minutes: string; language: SummaryLanguage; transcript: string }
const empty = (): Form => ({ demoId: '', clientName: '', businessName: '', meetingAt: localInput(new Date()), minutes: '', language: 'AUTO', transcript: '' });
/** What the generated text was made from; when it changes, the text is out of date. */
const madeFrom = (f: Form) => JSON.stringify([f.clientName.trim(), f.businessName.trim(), f.language, f.transcript]);
interface Output { generated: string; text: string; details: Partial<MeetingSummaryDetails>; from: string }

export const MeetingSummaryPage: React.FC = () => {
  const uid = useId();
  const { profile } = useAuth();
  const [form, setForm] = useState<Form>(empty);
  const [out, setOut] = useState<Output | null>(null);
  const [saved, setSaved] = useState<MeetingSummaryFull | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<'generate' | 'save' | 'open' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demos, setDemos] = useState<DemoMeeting[]>([]);
  const [refresh, setRefresh] = useState(0);
  const requestId = useRef(crypto.randomUUID());
  const output = useRef<HTMLDivElement>(null);

  // the demos are an offer to fill the fields in; without them everything can be typed
  useEffect(() => { demoNotesApi.list({ pageSize: 50 }).then(r => setDemos(r.items.filter(d => new Date(d.scheduledStart) <= new Date())), () => undefined); }, []);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }));
  const pickDemo = (id: string) => {
    const d = demos.find(x => x.demoId === id);
    setForm(f => (d ? { ...f, demoId: id, clientName: d.clientName ?? '', businessName: d.businessName ?? '', meetingAt: localInput(d.actualStart ?? d.demoStartedAt ?? d.scheduledStart), minutes: d.durationSeconds ? String(Math.max(1, Math.round(d.durationSeconds / 60))) : f.minutes } : { ...f, demoId: '' }));
  };
  const show = (s: MeetingSummaryFull) => {
    const f: Form = { demoId: s.demoId ?? '', clientName: s.clientName ?? '', businessName: s.businessName ?? '', meetingAt: localInput(s.meetingAt), minutes: s.durationMinutes ? String(s.durationMinutes) : '', language: s.language, transcript: s.transcript };
    setSaved(s); setForm(f); setEditing(false);
    setOut({ generated: s.generatedSummary ?? '', text: s.editedSummary ?? s.generatedSummary ?? '', details: s.details, from: madeFrom(f) });
  };
  const stale = !!out && !saved && out.from !== madeFrom(form);
  const storedText = saved ? saved.editedSummary ?? saved.generatedSummary ?? '' : null;
  const unsaved = !!out && (saved ? out.text.trim() !== storedText : true);
  const leave = async () => !unsaved || confirmAction({ title: 'Leave this summary?', description: 'It has changes that are not saved.', confirmLabel: 'Leave without saving', cancelLabel: 'Stay' });

  const run = async (what: 'generate' | 'save' | 'open', fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(what); setError(null);
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };
  const draft = () => ({ clientName: form.clientName.trim() || null, businessName: form.businessName.trim() || null, associateName: profile?.fullName ?? null, language: form.language, transcript: form.transcript });

  const generate = async () => {
    const edited = !!out && out.text.trim() !== out.generated;
    // a saved record keeps both texts; before that, a new text would replace the person's changes
    if (edited && !saved && !(await confirmAction({ title: 'Generate again?', description: 'Your changes to the summary will be replaced.', confirmLabel: 'Generate again' }))) return;
    await run('generate', async () => {
      if (saved) {
        const keep = edited ? out!.text : null;
        const s = await meetingSummariesApi.regenerate(saved.id, form.language);
        show(s);
        if (keep !== null) setOut(o => o && { ...o, text: keep });
        setRefresh(n => n + 1);
        toast.success(s.generatedSummary === saved.generatedSummary ? 'The engine wrote the same summary again.' : keep !== null || s.editedSummary ? 'Generated again. Your edited version is kept.' : 'The summary was generated again.');
      } else {
        const r = await meetingSummariesApi.generate(draft());
        const { summary, engineVersion: _version, ...details } = r;
        setOut({ generated: summary, text: summary, details, from: madeFrom(form) });
        setEditing(!summary);
        requestAnimationFrame(() => output.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
      }
    });
  };
  const save = () => run('save', async () => {
    if (!out) return;
    const text = out.text.trim();
    if (saved) show(await meetingSummariesApi.update(saved.id, { editedSummary: text && text !== out.generated ? text : null }));
    else {
      if (!form.meetingAt) throw new Error('Enter the date and time of the meeting.');
      show(await meetingSummariesApi.create({ ...draft(), requestId: requestId.current, demoId: form.demoId || null, meetingAt: new Date(form.meetingAt).toISOString(), durationMinutes: form.minutes ? Number(form.minutes) : null, editedSummary: text && text !== out.generated ? text : null }));
    }
    setRefresh(n => n + 1);
    toast.success('The meeting summary was saved.');
  });
  const review = (reviewed: boolean) => run('save', async () => { show(await meetingSummariesApi.update(saved!.id, { reviewed })); setRefresh(n => n + 1); });
  const copy = async () => { try { await navigator.clipboard.writeText(out!.text); toast.success('The summary was copied.'); } catch { toast.error('Your browser did not allow copying. Select the text and copy it.'); } };
  const startNew = async () => { if (!(await leave())) return; requestId.current = crypto.randomUUID(); setForm(empty()); setOut(null); setSaved(null); setEditing(false); setError(null); };
  const open = async (id: string) => { if (!(await leave())) return; await run('open', async () => { show(await meetingSummariesApi.get(id)); output.current?.scrollIntoView({ block: 'start' }); }); };

  const id = (k: string) => `${uid}-${k}`;
  const edited = !!out && out.text.trim() !== out.generated;
  return (
    <div className="space-y-5" data-testid="meeting-summary">
      <PageTitle title="AI Meeting Summary" subtitle="Trial: paste a Google Meet transcript and the CRM writes a summary with its own engine. Nothing is sent to an outside AI service." />
      {error && <ErrorBanner message={error} />}
      <div className="grid gap-5 lg:grid-cols-2 items-start">
        <Card>
          <form className="p-4 space-y-3" onSubmit={e => { e.preventDefault(); void generate(); }}>
            {demos.length > 0 && !saved && (
              <Field label="Fill in from one of my demos" htmlFor={id('demo')}>
                <select id={id('demo')} className={`${tcSelect} w-full`} value={form.demoId} onChange={e => pickDemo(e.target.value)}>
                  <option value="">Not linked to a demo</option>
                  {demos.map(d => <option key={d.demoId} value={d.demoId}>{d.businessName || d.clientName || 'Client'} · {dateTimeText(d.scheduledStart)}</option>)}
                </select>
              </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Client name" htmlFor={id('client')}><input id={id('client')} className={tcInput} maxLength={160} value={form.clientName} disabled={!!saved} onChange={e => set('clientName', e.target.value)} /></Field>
              <Field label="Business name" htmlFor={id('business')}><input id={id('business')} className={tcInput} maxLength={200} value={form.businessName} disabled={!!saved} onChange={e => set('businessName', e.target.value)} /></Field>
              <Field label="Meeting date and time" required htmlFor={id('at')}><input id={id('at')} type="datetime-local" required className={tcInput} value={form.meetingAt} disabled={!!saved} onChange={e => set('meetingAt', e.target.value)} /></Field>
              <Field label="Meeting duration (minutes)" htmlFor={id('min')}><input id={id('min')} type="number" inputMode="numeric" min={1} max={1440} step={1} className={tcInput} value={form.minutes} disabled={!!saved} onChange={e => set('minutes', e.target.value)} /></Field>
            </div>
            <Field label="Preferred language" htmlFor={id('lang')}>
              <select id={id('lang')} className={`${tcSelect} w-full`} value={form.language} onChange={e => set('language', e.target.value as SummaryLanguage)}>
                {(Object.keys(LANGUAGES) as SummaryLanguage[]).map(l => <option key={l} value={l}>{LANGUAGES[l]}</option>)}
              </select>
            </Field>
            <Field label="Original meeting transcript" required htmlFor={id('text')}>
              <textarea id={id('text')} required rows={14} className={`${tcInput} leading-relaxed`} maxLength={MEETING_TRANSCRIPT_MAX} value={form.transcript} readOnly={!!saved} onChange={e => set('transcript', e.target.value)}
                placeholder={'Speaker name: what they said\nAnother speaker: what they said'} aria-describedby={id('hint')} />
            </Field>
            <p id={id('hint')} className="text-xs text-slate-500">{saved ? 'The original transcript is kept as it was saved.' : 'Keep the speaker names if you have them, and enter the client\'s name as it stands in the transcript.'}</p>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={btn.primary} disabled={!!busy || !form.transcript.trim()}>
                {out ? <RefreshCw className={`w-4 h-4 ${busy === 'generate' ? 'animate-spin' : ''}`} aria-hidden="true" /> : <Sparkles className="w-4 h-4" aria-hidden="true" />}
                {busy === 'generate' ? 'Generating...' : out ? 'Regenerate' : 'Generate Summary'}
              </button>
              {(out || saved) && <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void startNew()}><FilePlus2 className="w-4 h-4" aria-hidden="true" /> New summary</button>}
            </div>
          </form>
        </Card>

        <div ref={output} className="space-y-5 scroll-mt-4">
          <Card>
            <div className="p-4 space-y-3" aria-live="polite">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">Meeting summary</h2>
                {out && <Badge cls="bg-slate-100 text-slate-700 ring-slate-200">{edited ? 'Edited by you' : 'Generated'}</Badge>}
                {saved && <Badge cls={saved.reviewStatus === 'REVIEWED' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}>{saved.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Not reviewed'}</Badge>}
                {unsaved && out && <span className="text-xs text-amber-800">Not saved</span>}
              </div>
              {!out ? (busy === 'open' ? <Spinner /> : <EmptyState title="No summary yet.">Paste a transcript and choose Generate Summary.</EmptyState>) : (
                <>
                  {stale && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">You changed the transcript, the names or the language. Regenerate before you save.</p>}
                  {editing ? (
                    <div>
                      <label htmlFor={id('sum')} className="block text-xs font-medium text-slate-600 mb-1">Your version of the summary</label>
                      <textarea id={id('sum')} rows={14} maxLength={20000} className={`${tcInput} leading-relaxed`} value={out.text} onChange={e => setOut({ ...out, text: e.target.value })} />
                    </div>
                  ) : out.text ? <div data-testid="summary-text" className="space-y-3 text-sm leading-relaxed text-slate-800">{out.text.split(/\n{2,}/).map((p, i) => <p key={i} className="break-words whitespace-pre-line">{p}</p>)}</div>
                    : <p className="text-sm text-slate-600">The transcript does not hold enough clear information. You can write the summary yourself.</p>}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => setEditing(e => !e)}><Pencil className="w-4 h-4" aria-hidden="true" /> {editing ? 'Done editing' : 'Edit'}</button>
                    {edited && out.generated && <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => { setOut({ ...out, text: out.generated }); setEditing(false); }}>Use the generated text</button>}
                    <button type="button" className={btn.secondary} disabled={!out.text.trim()} onClick={() => void copy()}><ClipboardCopy className="w-4 h-4" aria-hidden="true" /> Copy</button>
                    <button type="button" className={btn.primary} disabled={!!busy || stale || !unsaved} onClick={() => void save()}><Save className="w-4 h-4" aria-hidden="true" /> {busy === 'save' ? 'Saving...' : 'Save'}</button>
                    {saved && !unsaved && storedText && <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void review(saved.reviewStatus !== 'REVIEWED')}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> {saved.reviewStatus === 'REVIEWED' ? 'Mark as not reviewed' : 'Mark as reviewed'}</button>}
                  </div>
                </>
              )}
            </div>
          </Card>
          {out && <Checks details={out.details} />}
        </div>
      </div>
      <History refresh={refresh} openId={saved?.id ?? null} onOpen={i => void open(i)} />
    </div>
  );
};

const Badge: React.FC<{ cls: string; children: React.ReactNode }> = ({ cls, children }) => <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset ${cls}`}>{children}</span>;

/** What the engine was unsure of, what it read as a product name, and the words behind every sentence. */
/** Remarks stored by version 1.1.1 and earlier name Google Meet's captions, which are not used any more. */
const plainWording = (m: string) => m.replace('Google Meet showed no captions', 'the transcription was not running');
export const Checks: React.FC<{ details: Partial<MeetingSummaryDetails> }> = ({ details: { flags = [], corrections = [], evidence = [] } }) => {
  const groups = evidence.reduce<{ statement: string; quotes: { speaker: string | null; quote: string }[] }[]>((all, e) => { const g = all.find(x => x.statement === e.statement); if (g) g.quotes.push(e); else all.push({ statement: e.statement, quotes: [e] }); return all; }, []);
  if (!flags.length && !corrections.length && !groups.length) return null;
  return (
    <Card>
      <div className="p-4 space-y-3 text-sm">
        {flags.length > 0 && (
          <section data-testid="summary-flags">
            <h2 className="text-sm font-extrabold text-slate-900">Please check</h2>
            <ul className="mt-2 space-y-2">{flags.map((f, i) => <li key={i} className="text-slate-700"><span>{plainWording(f.message)}</span>{f.quote && <q className="block mt-0.5 text-xs text-slate-500 break-words">{f.quote}</q>}</li>)}</ul>
          </section>
        )}
        {corrections.length > 0 && <p className="text-xs text-slate-600">Read as Amuwa names: {corrections.map(c => `"${c.from}" as ${c.to}`).join(', ')}.</p>}
        {groups.length > 0 && (
          <details>
            <summary className="cursor-pointer text-xs font-bold text-slate-700">What each sentence is based on</summary>
            <dl className="mt-2 space-y-3 text-xs">{groups.map((g, i) => <div key={i}><dt className="font-semibold text-slate-800">{g.statement}</dt>{g.quotes.map((q, j) => <dd key={j} className="mt-0.5 text-slate-600 break-words">{q.speaker ? `${q.speaker}: ` : ''}<q>{q.quote}</q></dd>)}</div>)}</dl>
          </details>
        )}
      </div>
    </Card>
  );
};

const History: React.FC<{ refresh: number; openId: string | null; onOpen: (id: string) => void }> = ({ refresh, openId, onOpen }) => {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BaMeetingSummaryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  useEffect(() => { const t = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [query]);
  const load = useCallback(() => {
    const n = ++latest.current;
    setError(null);
    meetingSummariesApi.list({ search: search || undefined, page, pageSize: PAGE }).then(r => { if (n === latest.current) setData(r); }, e => { if (n === latest.current) setError(errorMessage(e)); });
  }, [search, page]);
  useEffect(load, [load, refresh]);
  return (
    <Card>
      <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-extrabold text-slate-900 mr-auto">Meeting history</h2>
        <label className="relative block w-full sm:w-72">
          <span className="sr-only">Search client or business in the history</span>
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input className={`${tcInput} pl-9`} placeholder="Search client or business" maxLength={100} value={query} onChange={e => setQuery(e.target.value)} />
        </label>
      </div>
      {error ? <div className="p-4"><ErrorBanner message={error} onRetry={load} /></div> : !data ? <Spinner /> : data.items.length === 0
        ? <EmptyState title={search ? 'Nothing matches your search.' : 'No saved summaries yet.'}>{search ? 'Try another name.' : 'Summaries you save are listed here.'}</EmptyState>
        : <ul className="divide-y divide-slate-100">{data.items.map(s => (
            <li key={s.id}>
              <button type="button" data-testid="history-item" aria-current={s.id === openId || undefined} onClick={() => onOpen(s.id)} className={`w-full text-left p-4 space-y-1 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 ${s.id === openId ? 'bg-slate-50' : ''}`}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{s.businessName || s.clientName || 'Meeting without a name'}</span>
                  <span className="text-xs text-slate-500">{dateTimeText(s.meetingAt)}{s.durationMinutes ? ` · ${s.durationMinutes} min` : ''}</span>
                  <Badge cls={s.reviewStatus === 'REVIEWED' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}>{s.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Not reviewed'}</Badge>
                </span>
                <span className="block text-xs text-slate-600 line-clamp-2 break-words">{s.preview || 'No summary was written.'}</span>
              </button>
            </li>))}
          </ul>}
      {data && data.total > PAGE && <div className="p-3"><Pager page={page} pageSize={PAGE} total={data.total} noun="summaries" onPage={setPage} /></div>}
    </Card>
  );
};
export default MeetingSummaryPage;
