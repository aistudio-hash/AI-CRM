import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Square, UserX, Undo2, AlertTriangle, Video, Copy } from 'lucide-react';
import { meetJoinPressed } from '../../lib/meetAssistant';
import type { DemoDay, DemoDayItem } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { demoTime, heldOnOtherDay } from '../../lib/heldDay';
import { useLiveReload } from '../../lib/useLiveReload';
import { Card, CardHead } from '../tasks/head/headParts';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { languageName } from './locales';
import { openGoogleCalendarSettings } from '../meetings/meetingEvents';
import { confirmAction } from '../feedback/AppFeedback';
import { hostJoinLink, useMyGoogleCalendar } from './DemoMeetLink';

const dayIn = (iso: string, tz: string) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
const timeIn = (iso: string, tz: string) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));

/**
 * The Business Associate's demos today (in their time zone): Start Demo & Join (the demo becomes Running and its Google Meet opens in a new
 * tab), Rejoin / Copy Link while it runs, End with the outcome, client no-show, hand back before the start, and the answer to "Running
 * long?" when a demo runs into the next one. Refreshes every minute. Below them the demos of the coming days, with the same Start and End
 * (20270622000100): starting one well before its time asks first.
 *
 * The Meet link is the one made on this Business Associate's own Google Calendar (20270430000100); until it exists the card says so, and
 * says why when Google refused it or the calendar is not connected. Only an https link is ever made clickable.
 */
const joinableLink = (l: string | null | undefined) => (typeof l === 'string' && /^https:\/\/[^\s]+$/i.test(l.trim()) ? l.trim() : null);
/** Starting well before the booked time is allowed, but asked about: a tap on the wrong demo would close it for the client. */
export const confirmEarlyStart = async (d: { startsAt: string; client?: { name?: string | null; company?: string | null } | null }, when: string): Promise<boolean> =>
  new Date(d.startsAt).getTime() - Date.now() <= 15 * 60_000 || confirmAction({
    title: 'Start this demo now?',
    description: `${d.client?.company || d.client?.name || 'This demo'} is booked for ${when}. Ending it closes this booking, and the client is not told that you start early.`,
    confirmLabel: 'Start now', cancelLabel: 'Not yet'
  });
export const DemoDayPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [day, setDay] = useState<DemoDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ending, setEnding] = useState<DemoDayItem | null>(null);
  const [handing, setHanding] = useState<DemoDayItem | null>(null);
  const busy = useRef(false);
  // the Meet opens as the Google account the demo's event is on, so the Business Associate is its host (20270621000100)
  const google = useMyGoogleCalendar();
  const joinAs = (link: string) => (google?.connected ? hostJoinLink(link, google.googleEmail) : link);
  const load = useCallback(() => { demoPipelineApi.day().then(setDay, err => setError(errorMessage(err))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  // a demo the client moves from their own link stands at its new time at once (the presenter reads their demos' rows since 20270701000100)
  useLiveReload(load, ['ba_demos', 'ba_contacts']);
  const act = async (fn: () => Promise<unknown>, said?: string | ((r: any) => string)): Promise<boolean> => {
    if (busy.current) return false; // one action at a time (a double tap must not start or end twice)
    busy.current = true;
    setError(null); setNotice(null);
    try { const r = await fn(); if (said) setNotice(typeof said === 'function' ? said(r) : said); load(); onChanged?.(); return true; }
    catch (err) { setError(errorMessage(err)); return false; }
    finally { busy.current = false; }
  };
  const [copied, setCopied] = useState<string | null>(null);
  const copyLink = async (id: string, link: string) => {
    try { await navigator.clipboard.writeText(link); setCopied(id); setTimeout(() => setCopied(c => (c === id ? null : c)), 2500); }
    catch { setNotice(null); setError(`Copy it by hand: ${link}`); }
  };
  /**
   * Start the demo and open its Meet. The tab is opened inside the tap (a browser refuses one opened after waiting for the server) and
   * pointed at Meet only once the server has started the demo: a refused start leaves no tab behind and never shows Running.
   */
  const startAndJoin = async (d: DemoDayItem, link: string | null) => {
    if (busy.current || !(await confirmEarlyStart(d, `${dayIn(d.startsAt, tz)}, ${timeIn(d.startsAt, tz)}`))) return;
    const tab = link ? window.open('', '_blank') : null;
    if (tab) { try { tab.opener = null; } catch { /* the tab is ours: nothing to protect */ } }
    const started = await act(() => demoPipelineApi.start(d.id), 'Demo started.');
    if (!started) { tab?.close(); return; }
    if (!link) return;
    meetJoinPressed(d.id);
    if (tab) tab.location.href = joinAs(link);
    else setNotice('Demo started. Your browser blocked the new tab: use Rejoin Google Meet.');
  };
  const tz = day?.timezone || 'Asia/Kolkata';
  const card = (d: DemoDayItem, dated: boolean) => {
    const link = joinableLink(d.meetingLink);
    const online = d.mode !== 'IN_PERSON';
    const live = d.status === 'SCHEDULED' || d.status === 'RESCHEDULED';
    return (
    <div key={d.id} className={`rounded-xl border p-3 space-y-2 ${d.running ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'}`} data-testid={`demo-${d.id}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold text-slate-900">{dated ? `${dayIn(d.startsAt, tz)}, ` : ''}{timeIn(demoTime(d), tz)} · {d.client?.company || d.client?.name}</span>
        <span className="text-xs text-slate-500">{d.service} · {languageName(d.language)}{d.interpreter ? ` · ${d.interpreter.name} interprets` : ''}{d.handedBackFrom ? ` · handed over by ${d.handedBackFrom}` : ''}</span>
        {d.running && <span className="text-[11px] font-bold text-blue-700">Running</span>}
        {d.status === 'COMPLETED' && <span className="text-[11px] font-bold text-emerald-700">Completed</span>}
        {d.noShow === 'CLIENT' && <span className="text-[11px] font-bold text-rose-700">Client did not join</span>}
        {d.noShow === 'BA' && d.status !== 'COMPLETED' && <span className="text-[11px] font-bold text-amber-800">Not started yet</span>}
      </div>
      {online && (live || d.running) && <MeetStatus link={link} sync={d.meetSync} />}
      {online && (live || d.running) && link && <MeetHost host={d.meetHost} connected={!!google?.connected} email={google?.googleEmail ?? null} />}
      {!online && live && <p className="text-xs text-slate-600">In person</p>}
      {d.status === 'COMPLETED' && (
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-700 space-y-0.5" data-testid={`details-${d.id}`}>
          <p className="font-semibold text-slate-800">Meeting details</p>
          <p>{heldOnOtherDay(d) ? `Booked for ${dayIn(d.startsAt, tz)}, ` : ''}{timeIn(d.startsAt, tz)} · {d.service}{d.heldUntil && d.heldAt ? ` · started ${timeIn(d.heldAt, tz)} · ended ${timeIn(d.heldUntil, tz)}` : `${d.startedAt ? ` · started ${timeIn(d.startedAt, tz)}` : ''}${d.endedAt ? ` · ended ${timeIn(d.endedAt, tz)}` : ''}`}</p>
          {!online ? <p>In person</p> : link ? <p className="break-all">Google Meet: {link.replace(/^https:\/\//i, '')}</p> : <p>No Google Meet link was made for this demo.</p>}
        </div>
      )}
      {d.running && d.overrunPrompted && d.next && d.overrunAnswer === null && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" role="alert">
          <p className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" aria-hidden="true" /> Running long? Your next demo starts at {timeIn(d.next.startsAt, tz)}.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={tcBtn.primary} onClick={() => void act(() => demoPipelineApi.runningLong(d.id, 'HAND_OVER'),
              (r: { nextHandedTo: string | null; lateNotice: boolean }) => r.nextHandedTo ? `Your next demo now goes to ${r.nextHandedTo}.` : r.lateNotice ? 'Nobody else is free: the client was told it starts a little late.' : 'Done.')}>Hand over the next demo</button>
            <button type="button" className={tcBtn.secondary} onClick={() => void act(() => demoPipelineApi.runningLong(d.id, 'WILL_MAKE_IT'), 'Noted: you keep your next demo.')}>I'll make it</button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {d.canStart && <button type="button" className={tcBtn.primary} onClick={() => void startAndJoin(d, online ? link : null)}><Play className="w-4 h-4" aria-hidden="true" /> {online && link ? 'Start Demo & Join' : 'Start Demo'}</button>}
        {link && online && live && !d.running && <a className={tcBtn.secondary} href={joinAs(link)} target="_blank" rel="noopener noreferrer" onClick={() => meetJoinPressed(d.id)}><Video className="w-4 h-4" aria-hidden="true" /> Join Google Meet</a>}
        {link && online && d.running && <a className={tcBtn.secondary} href={joinAs(link)} target="_blank" rel="noopener noreferrer" onClick={() => meetJoinPressed(d.id)}><Video className="w-4 h-4" aria-hidden="true" /> Rejoin Google Meet</a>}
        {link && online && (live || d.running) && <button type="button" className={tcBtn.secondary} onClick={() => void copyLink(d.id, link)}><Copy className="w-4 h-4" aria-hidden="true" /> Copy Link</button>}
        {d.running && <button type="button" className={tcBtn.primary} onClick={() => setEnding(d)}><Square className="w-4 h-4" aria-hidden="true" /> End Demo</button>}
        {d.canStart && new Date(d.startsAt) <= new Date() && <button type="button" className={tcBtn.secondary} onClick={() => void act(() => demoPipelineApi.clientNoShow(d.id), 'Recorded: the client did not join. The telecaller is told.')}><UserX className="w-4 h-4" aria-hidden="true" /> Client didn't join</button>}
        {d.canHandBack && <button type="button" className={tcBtn.secondary} onClick={() => setHanding(d)}><Undo2 className="w-4 h-4" aria-hidden="true" /> Hand back</button>}
        {copied === d.id && <span role="status" className="self-center text-xs font-medium text-emerald-700">Copied</span>}
      </div>
    </div>
    );
  };
  return (
    <Card>
      <CardHead title="Today's demos" hint={day ? `Times in your time zone (${tz.replace(/_/g, ' ')}).` : undefined} />
      <div className="px-5 pb-5 space-y-3" data-testid="demo-day">
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}
        {!day ? <Spinner label="Loading today's demos…" /> : day.items.length === 0 ? <p className="text-sm text-slate-500">No demo today.</p> : day.items.map(d => card(d, false))}
        {!!day?.upcoming?.length && (
          <section className="space-y-3 pt-2" data-testid="demo-upcoming">
            <h3 className="text-sm font-bold text-slate-800">Coming days</h3>
            {day.upcoming.map(d => card(d, true))}
          </section>
        )}
      </div>
      {ending && <EndDialog demo={ending} onClose={() => setEnding(null)} onEnd={body => act(() => demoPipelineApi.end(ending.id, body), body.completed ? 'Demo completed.' : 'Demo closed as not completed.').then(() => setEnding(null))} />}
      {handing && <HandBackDialog demo={handing} onClose={() => setHanding(null)} onHandBack={reason => act(() => demoPipelineApi.handBack(handing.id, reason), (r: { businessAssociate?: { name: string } }) => `Handed over to ${r.businessAssociate?.name ?? 'another Business Associate'}.`).then(() => setHanding(null))} />}
    </Card>
  );
};

export const EndDialog: React.FC<{ demo: { client?: { name?: string | null; company?: string | null } | null }; onClose: () => void; onEnd: (b: { completed: boolean; authorisedPersonAttended: boolean; feedback?: string }) => Promise<void> }> = ({ demo, onClose, onEnd }) => {
  const [completed, setCompleted] = useState(true);
  const [authorised, setAuthorised] = useState(false);
  const [feedback, setFeedback] = useState('');
  return (
    <Dialog title="End the demo" description={demo.client?.company || demo.client?.name || undefined} onClose={onClose}>
      <div className="space-y-3">
        <fieldset className="space-y-1.5"><legend className="text-xs font-medium text-slate-600">How did it go?</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="end-done" checked={completed} onChange={() => setCompleted(true)} /> Completed</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="end-done" checked={!completed} onChange={() => setCompleted(false)} /> Not completed</label>
        </fieldset>
        {completed && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={authorised} onChange={e => setAuthorised(e.target.checked)} /> The client's authorised person attended (needed for the demo incentive)</label>}
        <Field label="Feedback" htmlFor="end-fb"><textarea id="end-fb" className={`${tcInput} min-h-[70px]`} maxLength={3000} value={feedback} onChange={e => setFeedback(e.target.value)} /></Field>
        <p className="text-xs text-slate-500">Write what was discussed. It is shown in your report when the meeting has no summary, for example after a very short meeting.</p>
        <div className="flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={tcBtn.primary} onClick={() => void onEnd({ completed, authorisedPersonAttended: completed && authorised, feedback: feedback.trim() || undefined })}>End demo</button></div>
      </div>
    </Dialog>
  );
};

const HandBackDialog: React.FC<{ demo: DemoDayItem; onClose: () => void; onHandBack: (reason?: string) => Promise<void> }> = ({ demo, onClose, onHandBack }) => {
  const [reason, setReason] = useState('');
  return (
    <Dialog title="Hand back this demo" description="Another free Business Associate takes it at the same time; the client is told the new name." onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-slate-700">{demo.client?.company || demo.client?.name} · {demo.service}</p>
        <Field label="Reason" htmlFor="hb-reason"><input id="hb-reason" className={tcInput} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="Optional" /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose}>Keep it</button>
          <button type="button" className={tcBtn.primary} onClick={() => void onHandBack(reason.trim() || undefined)}>Hand back</button></div>
      </div>
    </Dialog>
  );
};

/** What the card says about the Meet link of an online demo: there, being made, refused by Google, or the Google Calendar is not connected. */
/** Who Google makes the host of the Meet (20270621000100): the Business Associate only when the event is on their own Google Calendar. */
const MeetHost: React.FC<{ host: DemoDayItem['meetHost']; connected: boolean; email: string | null }> = ({ host, connected, email }) => {
  if (host === 'OTHER') {
    return connected
      ? <p role="status" className="text-xs font-medium text-amber-800">This Meet is still on another person's Google Calendar, so Google would ask you to wait for the host. It is being moved to your calendar: a new link appears here in a minute and the client is sent it.</p>
      : <button type="button" onClick={openGoogleCalendarSettings} className="text-xs font-medium text-amber-700 hover:underline text-left">This Meet is on another person's Google Calendar, so Google will ask you to wait for the host. Connect your Google Calendar: the demo moves to your calendar and you host it.</button>;
  }
  if (host === 'PRESENTER' && email) return <p className="text-xs text-slate-600">You host this Meet: it opens as {email}. Sign in to that Google account in this browser.</p>;
  return null;
};

const MeetStatus: React.FC<{ link: string | null; sync: DemoDayItem['meetSync'] }> = ({ link, sync }) => {
  if (link) return <p className="text-xs font-semibold text-emerald-700">Google Meet link available</p>;
  if (sync === 'FAILED') {
    return <p role="alert" className="text-xs font-medium text-rose-700">Google could not create the Meet link. It is tried again automatically; if it stays, add a link in Demo Management.</p>;
  }
  if (sync === 'NOT_CONNECTED') {
    return <button type="button" onClick={openGoogleCalendarSettings} className="text-xs font-medium text-amber-700 hover:underline text-left">No Meet link yet: connect your Google Calendar</button>;
  }
  return <p className="text-xs text-slate-500" title="The Google Meet link appears here a few seconds after the demo is booked.">Meet link pending</p>;
};
