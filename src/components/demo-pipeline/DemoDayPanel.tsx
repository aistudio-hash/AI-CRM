import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Square, UserX, Undo2, AlertTriangle, Video, Copy } from 'lucide-react';
import type { DemoDay, DemoDayItem } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { Card, CardHead } from '../tasks/head/headParts';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { languageName } from './locales';

const timeIn = (iso: string, tz: string) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));
const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));

/** Copies the demo's Google Meet link; when the browser refuses the clipboard the link is shown to copy by hand. */
const CopyLink: React.FC<{ link: string }> = ({ link }) => {
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied('ok'); } catch { setCopied('failed'); }
  };
  return (
    <>
      <button type="button" className={tcBtn.secondary} onClick={() => void copy()} aria-label="Copy Link"><Copy className="w-4 h-4" aria-hidden="true" /> {copied === 'ok' ? 'Copied' : 'Copy Link'}</button>
      {copied === 'failed' && <span role="status" className="text-xs text-slate-600 break-all self-center">{link}</span>}
    </>
  );
};

/**
 * The Business Associate's demos today (in their time zone): Start, End with the outcome, client no-show, hand back before the start, and the
 * answer to "Running long?" when a demo runs into the next one. Refreshes every minute.
 *
 * The Google Meet link (made on the BA's own Google Calendar, 20270430000100): before the start "Start Demo & Join" starts the demo and opens the
 * Meet in a new tab. It is a real link (target _blank) whose click also starts the demo, because a tab opened after waiting for the server is
 * blocked as a popup. While running: Rejoin Google Meet, Copy Link, End Demo. A demo without a link keeps a plain Start demo.
 */
export const DemoDayPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [day, setDay] = useState<DemoDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ending, setEnding] = useState<DemoDayItem | null>(null);
  const [handing, setHanding] = useState<DemoDayItem | null>(null);
  const busy = useRef(false);
  const load = useCallback(() => { demoPipelineApi.day().then(setDay, err => setError(errorMessage(err))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  const act = async (fn: () => Promise<unknown>, said?: string | ((r: any) => string)) => {
    if (busy.current) return; // one action at a time (a double tap must not start or end twice)
    busy.current = true;
    setError(null); setNotice(null);
    try { const r = await fn(); if (said) setNotice(typeof said === 'function' ? said(r) : said); load(); onChanged?.(); }
    catch (err) { setError(errorMessage(err)); }
    finally { busy.current = false; }
  };
  const tz = day?.timezone || 'Asia/Kolkata';
  return (
    <Card>
      <CardHead title="Today's demos" hint={day ? `Times in your time zone (${tz.replace(/_/g, ' ')}).` : undefined} />
      <div className="px-5 pb-5 space-y-3" data-testid="demo-day">
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}
        {!day ? <Spinner label="Loading today's demos…" /> : day.items.length === 0 ? <p className="text-sm text-slate-500">No demo today.</p> : day.items.map(d => (
          <div key={d.id} className={`rounded-xl border p-3 space-y-2 ${d.running ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'}`} data-testid={`demo-${d.id}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-semibold text-slate-900">{timeIn(d.startsAt, tz)} · {d.client?.company || d.client?.name}</span>
              <span className="text-xs text-slate-500">{d.service} · {languageName(d.language)}{d.interpreter ? ` · ${d.interpreter.name} interprets` : ''}{d.handedBackFrom ? ` · handed over by ${d.handedBackFrom}` : ''}</span>
              {d.running && <span className="text-[11px] font-bold text-blue-700">Running</span>}
              {d.status === 'COMPLETED' && <span className="text-[11px] font-bold text-emerald-700">Completed</span>}
              {d.noShow === 'CLIENT' && <span className="text-[11px] font-bold text-rose-700">Client did not join</span>}
              {d.noShow === 'BA' && d.status !== 'COMPLETED' && <span className="text-[11px] font-bold text-amber-800">Not started yet</span>}
            </div>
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
            {d.status !== 'COMPLETED' && !d.running && !d.endedAt && (d.meetingLink
              ? <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1"><Video className="w-3.5 h-3.5" aria-hidden="true" /> Google Meet link available</p>
              : <p className="text-xs text-slate-500">No Google Meet link yet</p>)}
            {d.startedAt && d.endedAt && (
              <p className="text-xs text-slate-600">Started {timeIn(d.startedAt, tz)}, ended {timeIn(d.endedAt, tz)} ({minutesBetween(d.startedAt, d.endedAt)} min)</p>
            )}
            <div className="flex flex-wrap gap-2">
              {d.canStart && d.meetingLink && (
                <a className={tcBtn.primary} href={d.meetingLink} target="_blank" rel="noopener noreferrer" onClick={() => void act(() => demoPipelineApi.start(d.id), 'Demo started.')}>
                  <Play className="w-4 h-4" aria-hidden="true" /> Start Demo &amp; Join
                </a>
              )}
              {d.canStart && !d.meetingLink && <button type="button" className={tcBtn.primary} onClick={() => void act(() => demoPipelineApi.start(d.id), 'Demo started.')}><Play className="w-4 h-4" aria-hidden="true" /> Start demo</button>}
              {d.meetingLink && !d.running && !d.endedAt && d.status !== 'COMPLETED' && <a className={tcBtn.secondary} href={d.meetingLink} target="_blank" rel="noopener noreferrer"><Video className="w-4 h-4" aria-hidden="true" /> Join Google Meet</a>}
              {d.running && d.meetingLink && <a className={tcBtn.secondary} href={d.meetingLink} target="_blank" rel="noopener noreferrer"><Video className="w-4 h-4" aria-hidden="true" /> Rejoin Google Meet</a>}
              {d.running && d.meetingLink && <CopyLink link={d.meetingLink} />}
              {d.running && <button type="button" className={tcBtn.primary} onClick={() => setEnding(d)}><Square className="w-4 h-4" aria-hidden="true" /> End Demo</button>}
              {d.canStart && new Date(d.startsAt) <= new Date() && <button type="button" className={tcBtn.secondary} onClick={() => void act(() => demoPipelineApi.clientNoShow(d.id), 'Recorded: the client did not join. The telecaller is told.')}><UserX className="w-4 h-4" aria-hidden="true" /> Client didn't join</button>}
              {d.canHandBack && <button type="button" className={tcBtn.secondary} onClick={() => setHanding(d)}><Undo2 className="w-4 h-4" aria-hidden="true" /> Hand back</button>}
            </div>
          </div>
        ))}
      </div>
      {ending && <EndDialog demo={ending} onClose={() => setEnding(null)} onEnd={body => act(() => demoPipelineApi.end(ending.id, body), body.completed ? 'Demo completed.' : 'Demo closed as not completed.').then(() => setEnding(null))} />}
      {handing && <HandBackDialog demo={handing} onClose={() => setHanding(null)} onHandBack={reason => act(() => demoPipelineApi.handBack(handing.id, reason), (r: { businessAssociate?: { name: string } }) => `Handed over to ${r.businessAssociate?.name ?? 'another Business Associate'}.`).then(() => setHanding(null))} />}
    </Card>
  );
};

const EndDialog: React.FC<{ demo: DemoDayItem; onClose: () => void; onEnd: (b: { completed: boolean; authorisedPersonAttended: boolean; feedback?: string }) => Promise<void> }> = ({ demo, onClose, onEnd }) => {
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
