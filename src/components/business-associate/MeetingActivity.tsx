import React, { useCallback, useEffect, useId, useState } from 'react';
import { ArrowLeft, CheckCircle2, ClipboardCopy, Pencil, RefreshCw, RotateCcw, Save, Search } from 'lucide-react';
import type { MeetActivity, MeetActivityItem, MeetDiagnostic, MeetMeetingStatus, MeetSessionDetail, MeetSummaryStatus, MeetTranscriptStatus, MeetingSummaryFull } from '../../../shared/contracts';
import { languageLabel, MEETING_LANGUAGES } from '../../../shared/meetAssistant/languages';
import { CATALOGUE } from '../../../shared/meetAssistant/packs';
import { useAuth } from '../../context/AuthContext';
import { errorMessage } from '../../lib/api/client';
import { meetAssistantApi } from '../../lib/api/meetAssistant';
import { meetingSummariesApi } from '../../lib/api/meetingSummaries';
import { heldOnOtherDay } from '../../lib/heldDay';
import { disconnectMeetAssistant, reconnectMeetAssistant, useMeetAssistant } from '../../lib/meetAssistant';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { Card, StatCard, Tabs } from '../tasks/head/headParts';
import { btn, ErrorBanner, Field, Pager, Pill, Spinner, type Tone, useDebounced } from '../team-member/pipeline/shared';
import { EmptyState, tcInput, tcSelect } from '../telecaller/ui';
import { Checks } from './MeetingSummaryPage';

/** Meeting activity (docs/MEETING_ASSISTANT.md): the person's online demos with what the Chrome extension saved of them. Three separate states: meeting, transcript, summary. */
const MEETING: Record<MeetMeetingStatus, [string, Tone]> = {
  SCHEDULED: ['Scheduled', 'slate'], JOINING: ['Joining', 'slate'], WAITING: ['Waiting for client', 'orange'], IN_PROGRESS: ['In progress', 'indigo'], COMPLETED: ['Completed', 'green'],
  INTERRUPTED: ['Interrupted', 'orange'], MISSED: ['Missed', 'red'], CANCELLED: ['Cancelled', 'slate'], RESCHEDULED: ['Rescheduled', 'slate']
} as Record<MeetMeetingStatus, [string, Tone]>;
const TRANSCRIPT: Record<MeetTranscriptStatus, string> = { NOT_STARTED: 'Not started', CAPTURING: 'Capturing', PAUSED: 'Paused', CAPTURED: 'Captured', PARTIAL: 'Partial', SYNCHRONISING: 'Synchronising', SYNCHRONISED: 'Synchronised', SYNC_FAILED: 'Sync failed' };
const SUMMARY: Record<MeetSummaryStatus, string> = { PENDING: 'Pending', GENERATING: 'Generating', GENERATED: 'Generated', REVIEW_REQUIRED: 'Review required', REVIEWED: 'Reviewed', FAILED: 'Failed', NOT_CAPTURED: 'Not captured' };
const REASON = { CAPTIONS_OFF: 'Transcription was not running', DISCONNECTED: 'You were not connected', PAUSED: 'Transcription paused', STARTED_LATE: 'Transcription started later than the client joined', STOPPED_EARLY: 'Transcription stopped before the meeting ended',
  TOO_SLOW: 'Audio processing was too far behind', ENGINE_FAILED: 'Speech recognition was interrupted', AUDIO_LOST: 'Client audio was not available' } as const;
const DIAGNOSTIC: Record<MeetDiagnostic['code'], string> = { MIC_UNAVAILABLE: 'Microphone audio unavailable', CLIENT_UNAVAILABLE: 'Client audio unavailable', NO_SPEECH: 'No speech detected', DELAYED: 'Audio processing delayed', INTERRUPTED: 'Speech recognition interrupted',
  RECOVERED: 'Speech recognition went on again', LANGUAGE_MISSING: 'Language model unavailable', OTHER_LANGUAGE: 'Another language may have been spoken' };
const engineLabel = (id: string) => CATALOGUE.packs.find(p => p.id === id)?.label ?? id;
const IST = 'Asia/Kolkata';
const format = (o: Intl.DateTimeFormatOptions) => (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-IN', { ...o, timeZone: IST }).format(new Date(iso)) : '-');
const dayText = format({ day: 'numeric', month: 'short' }), timeText = format({ hour: 'numeric', minute: '2-digit' }), fullText = format({ day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const minutesText = (s: number | null | undefined) => { if (s === null || s === undefined) return '-'; const m = Math.round(s / 60); return s < 60 ? `${s} sec` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
/** The list follows the day a meeting took place (20270627000100): that day and time, with the booked one beside it when it was another day. */
const otherDay = (i: MeetActivityItem) => heldOnOtherDay({ startsAt: i.scheduledStart, heldAt: i.joinedAt });
const whenText = (i: MeetActivityItem) => { const at = otherDay(i) ?? i.scheduledStart; return `${dayText(at)}, ${timeText(at)}`; };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date());
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
type Period = 'today' | 'yesterday' | 'day' | 'week' | 'month' | 'custom';
const PERIODS: { id: Period; label: string }[] = [{ id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' }, { id: 'day', label: 'One day' }, { id: 'week', label: 'This week' }, { id: 'month', label: 'This month' }, { id: 'custom', label: 'Custom' }];
function rangeOf(p: Period, from: string, to: string): { from: string; to: string } {
  const t = today();
  if (p === 'today') return { from: t, to: t };
  if (p === 'yesterday') return { from: shift(t, -1), to: shift(t, -1) };
  if (p === 'day') return { from, to: from };
  if (p === 'week') { const monday = shift(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7)); return { from: monday, to: shift(monday, 6) }; }
  if (p === 'month') { const first = `${t.slice(0, 7)}-01`, next = shift(first, 32); return { from: first, to: shift(`${next.slice(0, 7)}-01`, -1) }; }
  return { from, to };
}

export const MeetingActivity: React.FC = () => {
  const uid = useId(), id = (k: string) => `${uid}-${k}`;
  const [period, setPeriod] = useState<Period>('today');
  const [from, setFrom] = useState(today), [to, setTo] = useState(today);
  const [f, setF] = useState({ client: '', business: '', meetingStatus: '', summaryStatus: '', language: '' });
  const [page, setPage] = useState(1), [size, setSize] = useState(20);
  const [data, setData] = useState<MeetActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<MeetActivityItem | null>(null);
  const client = useDebounced(f.client), business = useDebounced(f.business);
  const range = rangeOf(period, from, to);
  const load = useCallback(() => {
    let live = true;
    if (range.to < range.from) { setError('The last day is before the first day.'); return () => { live = false; }; }
    meetAssistantApi.activity({ ...range, client: client.trim() || undefined, business: business.trim() || undefined, meetingStatus: f.meetingStatus || undefined, summaryStatus: f.summaryStatus || undefined, language: f.language || undefined, page, pageSize: size })
      .then(d => { if (live) { setData(d); setError(null); } }, e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [range.from, range.to, client, business, f.meetingStatus, f.summaryStatus, f.language, page, size]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  // back from a Google Meet tab: what the extension sent in the meantime
  useEffect(() => { const seen = () => { if (document.visibilityState === 'visible') load(); }; document.addEventListener('visibilitychange', seen); return () => document.removeEventListener('visibilitychange', seen); }, [load]);
  const set = (k: keyof typeof f, v: string) => { setF(x => ({ ...x, [k]: v })); setPage(1); };
  if (open) return <MeetingDetails item={open} onBack={() => { setOpen(null); load(); }} />;
  const c = data?.cards;
  const pick = (k: 'meetingStatus' | 'summaryStatus' | 'language', label: string, options: [string, string][]) => (
    <Field label={label} htmlFor={id(k)}><select id={id(k)} className={`${tcSelect} w-full`} value={f[k]} onChange={e => set(k, e.target.value)}><option value="">All</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
  );
  return (
    <div className="space-y-5" data-testid="meeting-activity">
      <Assistant known={data?.connected ?? null} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Scheduled today" value={c?.scheduledToday ?? '-'} testId="card-today" />
        <StatCard label="Completed" value={c?.completed ?? '-'} testId="card-completed" />
        <StatCard label="Missed" value={c?.missed ?? '-'} testId="card-missed" />
        <StatCard label="Total duration" value={!c ? '-' : c.measured === 0 ? '-' : minutesText(c.totalSeconds)} testId="card-total" />
        <StatCard label="Average duration" value={c ? minutesText(c.averageSeconds) : '-'} testId="card-average" />
        <StatCard label="Pending summaries" value={c?.pendingSummaries ?? '-'} testId="card-pending" />
      </div>
      <Card>
        <div className="p-4 space-y-3">
          <Tabs label="Period" value={period} options={PERIODS} onChange={p => { setPeriod(p); setPage(1); }} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {(period === 'custom' || period === 'day') && <Field label={period === 'day' ? 'Day' : 'From'} htmlFor={id('from')}><input id={id('from')} type="date" className={tcInput} value={from} onChange={e => { if (e.target.value) { setFrom(e.target.value); setPage(1); } }} /></Field>}
            {period === 'custom' && <Field label="To" htmlFor={id('to')}><input id={id('to')} type="date" className={tcInput} value={to} onChange={e => { if (e.target.value) { setTo(e.target.value); setPage(1); } }} /></Field>}
            <Field label="Client name" htmlFor={id('client')}><input id={id('client')} className={tcInput} maxLength={100} value={f.client} onChange={e => set('client', e.target.value)} /></Field>
            <Field label="Business name" htmlFor={id('business')}><input id={id('business')} className={tcInput} maxLength={100} value={f.business} onChange={e => set('business', e.target.value)} /></Field>
            {pick('meetingStatus', 'Meeting status', Object.entries(MEETING).map(([v, [l]]) => [v, l]))}
            {pick('summaryStatus', 'Summary status', Object.entries(SUMMARY))}
            {pick('language', 'Language', MEETING_LANGUAGES.map(l => [l.code, l.label]))}
          </div>
        </div>
        {!data ? !error && <Spinner /> : data.items.length === 0 ? <EmptyState title="No meetings in this period.">Your online demos appear here. Choose another period or clear the filters.</EmptyState> : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-500 border-y border-slate-100">{['Client', 'Business', 'Date', 'Duration', 'Status', 'Transcript', 'Summary', ''].map(h => <th key={h} scope="col" className="px-4 py-2.5 font-semibold whitespace-nowrap">{h || <span className="sr-only">Open</span>}</th>)}</tr></thead>
                <tbody>{data.items.map(i => (
                  <tr key={`${i.demoId}${i.scheduledStart}`} className="border-b border-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{i.clientName || '-'}</td><td className="px-4 py-3">{i.businessName || '-'}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{whenText(i)}{otherDay(i) && <span className="block text-xs text-slate-500">Booked for {dayText(i.scheduledStart)}, {timeText(i.scheduledStart)}</span>}</td><td className="px-4 py-3 whitespace-nowrap">{i.seconds === null ? (i.meetingStatus === 'COMPLETED' ? 'Not available' : '-') : minutesText(i.seconds)}</td>
                    <td className="px-4 py-3"><Pill tone={MEETING[i.meetingStatus][1]}>{MEETING[i.meetingStatus][0]}</Pill></td>
                    <td className="px-4 py-3 whitespace-nowrap">{TRANSCRIPT[i.transcriptStatus]}</td><td className="px-4 py-3 whitespace-nowrap">{SUMMARY[i.summaryStatus]}</td>
                    <td className="px-4 py-3 text-right"><ViewButton i={i} onOpen={setOpen} /></td>
                  </tr>))}</tbody>
              </table>
            </div>
            <ul className="md:hidden divide-y divide-slate-100">{data.items.map(i => (
              <li key={`${i.demoId}${i.scheduledStart}`} className="p-4 space-y-2 text-sm">
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="font-semibold text-slate-900 break-words">{i.clientName || '-'}</p><p className="text-slate-600 break-words">{i.businessName || '-'}</p></div><Pill tone={MEETING[i.meetingStatus][1]}>{MEETING[i.meetingStatus][0]}</Pill></div>
                <p className="text-xs text-slate-500">{whenText(i)}{otherDay(i) ? ` (booked for ${dayText(i.scheduledStart)}, ${timeText(i.scheduledStart)})` : ''} · {i.seconds === null ? (i.meetingStatus === 'COMPLETED' ? 'Not available' : '-') : minutesText(i.seconds)} · Transcript: {TRANSCRIPT[i.transcriptStatus]} · Summary: {SUMMARY[i.summaryStatus]}</p>
                <ViewButton i={i} onOpen={setOpen} />
              </li>))}</ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} noun="meetings" onPage={setPage} onPageSize={n => { setSize(n); setPage(1); }} />
          </>
        )}
      </Card>
    </div>
  );
};
const ViewButton: React.FC<{ i: MeetActivityItem; onOpen: (i: MeetActivityItem) => void }> = ({ i, onOpen }) => (i.sessionId || i.summaryId ? <button type="button" className={btn.secondary} aria-label={`View the meeting with ${i.clientName || i.businessName || 'the client'}`} onClick={() => onOpen(i)}>View</button> : null);

/** Is the extension in this browser, and is it connected? */
const Assistant: React.FC<{ known: boolean | null }> = ({ known }) => {
  const a = useMeetAssistant(), { profile } = useAuth();
  const [busy, setBusy] = useState(false);
  if (a.installed && a.connected) return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" data-testid="assistant-on">
      <span className="flex-1 min-w-[14rem]"><b>Meeting Assistant is connected.</b> Join a demo, confirm that everyone agrees, and the transcript and summary arrive here by themselves.</span>
      <button type="button" className={btn.secondary} disabled={busy} onClick={async () => {
        if (!profile || !(await confirmAction({ title: 'Disconnect the Meeting Assistant?', description: 'It stops saving your demos in every browser you connected. You can connect it again here.', confirmLabel: 'Disconnect' }))) return;
        setBusy(true); try { await disconnectMeetAssistant(profile.id); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
      }}>Disconnect</button>
    </div>
  );
  if (a.installed) return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <span className="flex-1 min-w-[14rem]"><b>Meeting Assistant is installed but not connected.</b> {a.error}</span><button type="button" className={btn.primary} onClick={reconnectMeetAssistant}>Connect</button>
    </div>
  );
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700" data-testid="assistant-off">
      <p><b className="text-slate-900">{known ? 'The Meeting Assistant is not in this browser.' : 'Get your transcripts and summaries automatically.'}</b> Install the Amuwa Meeting Assistant in Google Chrome on your computer:</p>
      <ol className="mt-2 list-decimal pl-5 space-y-1"><li>Get the ZIP file from your team lead and extract it into a folder you will keep.</li><li>In Chrome open Extensions, then Manage Extensions, and switch on Developer mode.</li><li>Choose Load unpacked and select the folder <b>amuwa-meeting-assistant</b>.</li><li>Come back to this page and reload it. It connects by itself.</li></ol>
    </div>
  );
};

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => <div><dt className="text-xs text-slate-500">{label}</dt><dd className="text-sm font-semibold text-slate-900 break-words">{children}</dd></div>;
const MeetingDetails: React.FC<{ item: MeetActivityItem; onBack: () => void }> = ({ item, onBack }) => {
  const uid = useId();
  const [s, setS] = useState<MeetSessionDetail | null>(null);
  const [sum, setSum] = useState<MeetingSummaryFull | null>(null);
  const [text, setText] = useState<string | null>(null); // being edited
  const [q, setQ] = useState(''), [raw, setRaw] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    const d = item.sessionId ? await meetAssistantApi.session(item.sessionId) : null, sid = d?.summaryId ?? item.summaryId;
    setS(d); setSum(sid ? await meetingSummariesApi.get(sid) : null); setReady(true);
  }, [item]);
  useEffect(() => { load().catch(e => setError(errorMessage(e))); }, [load]);
  const run = async (fn: () => Promise<unknown>, said?: string) => { if (busy) return; setBusy(true); setError(null); try { await fn(); if (said) toast.success(said); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } };
  const shown = sum ? sum.editedSummary ?? sum.generatedSummary ?? '' : '';
  const dirty = text !== null && text.trim() !== shown;
  const leave = async () => { if (!dirty || await confirmAction({ title: 'Leave without saving?', description: 'Your changes to the summary are not saved.', confirmLabel: 'Leave without saving', cancelLabel: 'Stay' })) onBack(); };
  const regenerate = async () => {
    if (!sum) return;
    if ((sum.editedSummary || sum.reviewStatus === 'REVIEWED' || dirty) && !(await confirmAction({ title: 'Generate the summary again?', description: 'The generated text is written again. Your edited version is kept beside it and stays the one that is shown.', confirmLabel: 'Generate again' }))) return;
    await run(async () => { setSum(await meetingSummariesApi.regenerate(sum.id)); }, 'The summary was generated again.');
  };
  const lines = raw ? s?.captions.map(c => ({ id: c.id, speaker: c.speaker ?? 'Unknown speaker', at: c.startedAt, text: c.text })) : s?.lines;
  const needle = q.trim().toLowerCase(), found = lines?.filter(l => !needle || l.text.toLowerCase().includes(needle) || l.speaker.toLowerCase().includes(needle));
  const unknown = (v: number | null | undefined) => (v === null || v === undefined ? <span className="font-normal text-slate-500">Not available</span> : minutesText(v));
  const status = s?.meetingStatus ?? item.meetingStatus;
  return (
    <div className="space-y-5" data-testid="meeting-details">
      <button type="button" className={btn.secondary} onClick={() => void leave()}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to meetings</button>
      {error && <ErrorBanner message={error} />}
      {!ready ? !error && <Spinner /> : (
        <>
          <Card><div className="p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-extrabold text-slate-900 break-words">{item.clientName || 'Client'}{item.businessName ? ` · ${item.businessName}` : ''}</h2><Pill tone={MEETING[status][1]}>{MEETING[status][0]}</Pill></div>
            <dl className="grid gap-3 grid-cols-2 md:grid-cols-4">
              <Fact label="Scheduled">{fullText(item.scheduledStart)}</Fact><Fact label="You joined">{fullText(s?.joinedAt ?? item.joinedAt)}</Fact>
              <Fact label="Client joined">{s?.clientJoinedAt ? timeText(s.clientJoinedAt) : s?.waitingSeconds != null ? 'Did not join' : <span className="font-normal text-slate-500">Not available</span>}</Fact><Fact label="Ended">{timeText(s?.endedAt ?? item.endedAt)}</Fact>
              <Fact label="Your time in the meeting">{unknown(s?.connectedSeconds ?? item.seconds)}</Fact><Fact label="Waiting for the client">{unknown(s?.waitingSeconds)}</Fact><Fact label="With the client">{unknown(s?.interactionSeconds)}</Fact>
              <Fact label="Disconnected">{s?.disconnectedSeconds ? `${minutesText(s.disconnectedSeconds)}, came back ${s.rejoins} ${s.rejoins === 1 ? 'time' : 'times'}` : 'No'}</Fact>
              <Fact label="Transcription">{s?.engine?.method === 'SPEECH' ? 'Speech recognition' : s?.captions.length ? 'Google Meet captions (older version)' : 'None'}</Fact>
              <Fact label="Transcribed">{unknown(s?.captureSeconds)}</Fact>
              {s?.engine?.method === 'SPEECH' && <><Fact label="Speech found">You {minutesText(Math.round(s.engine.micSpeechMs / 1000))}, client {minutesText(Math.round(s.engine.tabSpeechMs / 1000))}</Fact>
                <Fact label="Heard">Microphone: {s.engine.mic === 'ON' ? 'yes' : s.engine.mic === 'NOT_ALLOWED' ? 'not allowed' : 'not available'}. Client: {s.engine.tab === 'ON' ? 'yes' : 'lost'}</Fact>
                <Fact label="Recognition">{s.engine.state === 'DONE' ? 'Finished' : 'Not finished'}{s.engine.unclear ? `, ${s.engine.unclear} unclear` : ''}{s.engine.unsure ? `, ${s.engine.unsure} not sure` : ''}</Fact>
                <Fact label="Speech engine">{(s.engine.packs?.length ? s.engine.packs : s.engine.model ? [s.engine.model] : []).map(engineLabel).join(', ') || 'Not available'}</Fact></>}
              <Fact label="Language">{languageLabel(s?.language ?? item.language)}</Fact><Fact label="Transcript">{TRANSCRIPT[s?.transcriptStatus ?? item.transcriptStatus]}</Fact>
              <Fact label="Permission">{s?.consentAt ? `Confirmed at ${timeText(s.consentAt)}${s.consentWithdrawnAt ? `, withdrawn at ${timeText(s.consentWithdrawnAt)}` : ''}` : 'Not recorded'}</Fact><Fact label="Next follow-up">{s?.nextFollowUp ? dayText(s.nextFollowUp) : 'Not set'}</Fact>
            </dl>
            {!!s?.incomplete.length && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="incomplete"><p className="font-semibold">The transcript is incomplete</p><ul className="list-disc pl-5">{s.incomplete.map((p, i) => <li key={i}>{timeText(p.from)} to {timeText(p.to)}: {REASON[p.reason]}</li>)}</ul></div>}
            {!!s?.languageChanges.length && <p className="text-xs text-slate-500">Language: {s.languageChanges.map(l => `${languageLabel(l.to)}${l.also ? ` and ${languageLabel(l.also)}` : ''} from ${timeText(l.at)}`).join(', ')}</p>}
            {!!s?.engine?.diagnostics?.length && <details className="text-xs text-slate-600" data-testid="diagnostics"><summary className="cursor-pointer font-semibold">Speech engine messages ({s.engine.diagnostics.length})</summary><ul className="mt-1 list-disc pl-5">{s.engine.diagnostics.map((d, i) => <li key={i}>{timeText(d.at)}: {DIAGNOSTIC[d.code]}{d.detail ? ` (${d.detail})` : ''}</li>)}</ul></details>}
          </div></Card>
          <div className="grid gap-5 lg:grid-cols-2 items-start">
            <div className="space-y-5">
              <Card><div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-extrabold text-slate-900">Meeting summary</h2>{sum && <Pill tone={sum.reviewStatus === 'REVIEWED' ? 'green' : 'orange'}>{sum.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Not reviewed'}</Pill>}{sum?.editedSummary && <Pill tone="slate">Edited by you</Pill>}</div>
                {!sum ? (
                  <><p className="text-sm text-slate-600">{s?.summaryStatus === 'FAILED' ? s.summaryError ?? 'The summary could not be written.' : s?.captions.length ? 'The summary is written when the meeting ends.' : 'Nothing was transcribed in this meeting, so there is no summary.'}</p>
                    {s && !!s.captions.length && <button type="button" className={btn.primary} disabled={busy} onClick={() => void run(async () => { await meetAssistantApi.retry(s.sessionId); await load(); })}><RotateCcw className="w-4 h-4" aria-hidden="true" /> {busy ? 'Trying...' : 'Try again'}</button>}</>
                ) : text !== null ? (
                  <div><label htmlFor={`${uid}-t`} className="block text-xs font-medium text-slate-600 mb-1">Your version of the summary</label><textarea id={`${uid}-t`} rows={14} maxLength={20000} className={`${tcInput} leading-relaxed`} value={text} onChange={e => setText(e.target.value)} /></div>
                ) : shown ? <div className="space-y-3 text-sm leading-relaxed text-slate-800" data-testid="summary-text">{shown.split(/\n{2,}/).map((p, i) => <p key={i} className="break-words whitespace-pre-line">{p}</p>)}</div>
                  : <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">Insufficient transcript data — Review required</p>}
                {sum && <div className="flex flex-wrap gap-2">
                  {text === null ? <button type="button" className={btn.secondary} onClick={() => setText(shown)}><Pencil className="w-4 h-4" aria-hidden="true" /> Edit</button> : <button type="button" className={btn.secondary} onClick={() => setText(null)}>Cancel</button>}
                  {text !== null && <button type="button" className={btn.primary} disabled={busy || !dirty} onClick={() => void run(async () => { setSum(await meetingSummariesApi.update(sum.id, { editedSummary: text.trim() && text.trim() !== sum.generatedSummary ? text.trim() : null })); setText(null); }, 'Your changes were saved.')}><Save className="w-4 h-4" aria-hidden="true" /> Save changes</button>}
                  {text === null && shown && <button type="button" className={btn.secondary} onClick={async () => { try { await navigator.clipboard.writeText(shown); toast.success('The summary was copied.'); } catch { toast.error('Your browser did not allow copying. Select the text and copy it.'); } }}><ClipboardCopy className="w-4 h-4" aria-hidden="true" /> Copy</button>}
                  {text === null && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void regenerate()}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Regenerate</button>}
                  {text === null && shown && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void run(async () => setSum(await meetingSummariesApi.update(sum.id, { reviewed: sum.reviewStatus !== 'REVIEWED' })))}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> {sum.reviewStatus === 'REVIEWED' ? 'Mark as not reviewed' : 'Mark as reviewed'}</button>}
                </div>}
                {sum?.editedSummary && sum.generatedSummary && text === null && <details className="text-sm text-slate-600"><summary className="cursor-pointer font-semibold">The generated text</summary><p className="mt-2 whitespace-pre-line break-words">{sum.generatedSummary}</p></details>}
              </div></Card>
              {sum && <Checks details={sum.details} />}
            </div>
            <Card><div className="p-4 space-y-3">
              <h2 className="text-sm font-extrabold text-slate-900">Transcript</h2>
              {!s ? <p className="whitespace-pre-line break-words text-sm text-slate-700">{sum?.transcript ?? 'No transcript.'}</p> : !s.captions.length ? <p className="text-sm text-slate-600">Nothing was transcribed in this meeting.</p> : (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="relative flex-1 min-w-[12rem]"><span className="sr-only">Search the transcript</span><Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" aria-hidden="true" /><input type="search" className={`${tcInput} pl-9`} placeholder="Search the transcript" value={q} onChange={e => setQ(e.target.value)} /></label>
                    <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={raw} onChange={e => setRaw(e.target.checked)} /> As it was recognised</label>
                  </div>
                  <ol className="max-h-[32rem] overflow-y-auto space-y-2 text-sm" tabIndex={0} aria-label="Transcript">{found!.map(l => <li key={l.id}><span className="text-xs text-slate-500">{timeText(l.at)}</span> <b className="text-slate-900">{l.speaker}</b><p dir="auto" className="break-words text-slate-700">{l.text}</p></li>)}</ol>
                  {!found!.length && <p className="text-sm text-slate-600" role="status">Nothing found.</p>}
                </>
              )}
            </div></Card>
          </div>
        </>
      )}
    </div>
  );
};
