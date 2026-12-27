import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, History, MapPin, Microscope, PhoneCall, Play, Search, Settings2, Square, User } from 'lucide-react';
import { meetJoinPressed } from '../../lib/meetAssistant';
import type { BaContactCrocodial, BaDemoBoard, BaDemoBoardFilter, BaDemoBoardItem, DemoLifecycle } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { heldOnOtherDay } from '../../lib/heldDay';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { Dialog, ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateTimeText, tcInput } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { BA_CHANGED, notifyBaChanged } from './ui';
import { confirmEarlyStart, EndDialog } from '../demo-pipeline/DemoDayPanel';
import { hostJoinLink, useMyGoogleCalendar } from '../demo-pipeline/DemoMeetLink';

/**
 * Demo dashboard of a Business Associate (docs/DEMO_ALLOCATION_AND_AVAILABILITY.md): every demo booked with them, by a Telecaller from a
 * Crocodial lead or by a Sales Executive from a field visit, with the lead's source, temperature, the Crocodial and field-visit history, and
 * why the demo was given to them. Every demo still to come can be started and ended here (20270622000100), as on Demos › Upcoming, which syncs to the
 * Telecaller's and the Sales Executive's dashboards. A status change by the lead's owner shows here without a refresh.
 */
const CARDS: { id: BaDemoBoardFilter; label: string; key: keyof BaDemoBoard['cards'] }[] = [
  { id: 'ALL', label: 'All demos', key: 'total' }, { id: 'TODAY', label: 'Today', key: 'today' }, { id: 'UPCOMING', label: 'Upcoming', key: 'upcoming' },
  { id: 'PENDING', label: 'Outcome pending', key: 'pending' }, { id: 'COMPLETED', label: 'Completed', key: 'completed' }, { id: 'RESCHEDULED', label: 'Rescheduled', key: 'rescheduled' },
  { id: 'CANCELLED', label: 'Cancelled', key: 'cancelled' }, { id: 'CONVERTED', label: 'Converted', key: 'converted' },
  { id: 'TELECALLER', label: 'From Telecallers', key: 'telecaller' }, { id: 'FIELD_VISIT', label: 'From field visits', key: 'fieldVisit' },
  { id: 'HOT', label: 'Hot leads', key: 'hot' }, { id: 'WARM', label: 'Mediocre leads', key: 'warm' }, { id: 'COLD', label: 'Cold leads', key: 'cold' }
];
const LIFECYCLE: Record<DemoLifecycle, { label: string; cls: string }> = {
  SCHEDULED: { label: 'Scheduled', cls: 'bg-blue-50 text-blue-700 ring-blue-200' },
  IN_PROGRESS: { label: 'In progress', cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  COMPLETED: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  FOLLOW_UP_REQUIRED: { label: 'Follow-up required', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  CONVERTED: { label: 'Converted', cls: 'bg-emerald-100 text-emerald-900 ring-emerald-300' },
  NOT_INTERESTED: { label: 'Not interested', cls: 'bg-slate-100 text-slate-700 ring-slate-200' },
  RESCHEDULED: { label: 'Rescheduled', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-600 ring-slate-200' },
  CUSTOMER_DID_NOT_ATTEND: { label: 'Customer did not attend', cls: 'bg-rose-50 text-rose-700 ring-rose-200' }
};
const TEMP: Record<'HOT' | 'WARM' | 'COLD', { label: string; cls: string }> = {
  HOT: { label: 'Hot', cls: 'bg-rose-50 text-rose-700 ring-rose-200' }, WARM: { label: 'Mediocre', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  COLD: { label: 'Cold', cls: 'bg-sky-50 text-sky-700 ring-sky-200' }
};
const pill = 'inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset';
export const talkTime = (s: number | null | undefined) => (!s ? '0m' : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60)}m`);
const PAGE = 20;

export const DemoBoardPage: React.FC<{ go: BaNavigate }> = ({ go }) => {
  // the Meet opens as the connected Google account, the demo's host (20270621000100)
  const google = useMyGoogleCalendar();
  const googleEmail = google?.connected ? google.googleEmail : null;
  // opens on every demo: opening on Upcoming showed an empty list beside full cards when nothing was upcoming
  const [filter, setFilter] = useState<BaDemoBoardFilter>('ALL');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BaDemoBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<BaDemoBoardItem | null>(null);
  const [ending, setEnding] = useState<BaDemoBoardItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => { const t = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [query]);
  const load = useCallback(() => {
    setError(null);
    demoPipelineApi.board({ filter, search: search || undefined, page, pageSize: PAGE }).then(setData, e => setError(errorMessage(e)));
  }, [filter, search, page]);
  useEffect(load, [load]);
  // the lead's owner changes Hot/Mediocre/Cold or the call status; a demo is booked or moved: shown without a refresh
  useLiveReload(load, ['ba_demos', 'ba_contacts'], [BA_CHANGED]);

  /** One action at a time; the answer is said, and the other Appointo screens read again. */
  const act = async (fn: () => Promise<unknown>, said: string): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setError(null); setNotice(null);
    try { await fn(); setNotice(said); load(); notifyBaChanged(); return true; }
    catch (e) { setError(errorMessage(e)); return false; }
    finally { busy.current = false; }
  };
  // as on Today's demos: the tab opens inside the tap and goes to Meet only once the demo is started
  const start = async (d: BaDemoBoardItem) => {
    if (busy.current || !(await confirmEarlyStart(d, dateTimeText(d.startsAt)))) return;
    const link = d.mode === 'ONLINE' && d.meetingLink && /^https:\/\/[^\s]+$/i.test(d.meetingLink) ? hostJoinLink(d.meetingLink, googleEmail) : null;
    const tab = link ? window.open('', '_blank') : null;
    if (tab) { try { tab.opener = null; } catch { /* the tab is ours */ } }
    if (!(await act(() => demoPipelineApi.start(d.id), 'Demo started.'))) { tab?.close(); return; }
    if (link) meetJoinPressed(d.id);
    if (tab && link) tab.location.href = link;
    else if (link) setNotice('Demo started. Your browser blocked the new tab: use Join.');
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  return (
    <div className="space-y-5">
      <PageTitle title="Demo dashboard" subtitle="Demos booked with you by Telecallers and Sales Executives, with where each lead came from and why it was given to you." />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2" role="group" aria-label="Filters">
        {CARDS.map(c => (
          <button key={c.id} type="button" aria-pressed={filter === c.id} onClick={() => { setFilter(c.id); setPage(1); }}
            className={`rounded-xl border p-3 text-left ${filter === c.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
            <span className="block text-[11px] font-semibold text-slate-500">{c.label}</span>
            <span className="block text-xl font-extrabold text-slate-900">{data ? data.cards[c.key] : '–'}</span>
          </button>
        ))}
      </div>
      <Card>
        <div className="p-4 border-b border-slate-100">
          <label className="relative block max-w-md">
            <span className="sr-only">Search demos</span>
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input className={`${tcInput} pl-9`} placeholder="Search client, company or phone" value={query} onChange={e => setQuery(e.target.value)} />
          </label>
        </div>
        {!data ? <Spinner /> : data.items.length === 0
          ? <EmptyState title="No demos here.">Demos that Telecallers and Sales Executives book with you appear here.</EmptyState>
          : <ul className="divide-y divide-slate-100">{data.items.map(d => <BoardItem key={d.id} d={d} go={go} googleEmail={googleEmail} onStart={() => void start(d)} onEnd={() => setEnding(d)} onHistory={() => setHistory(d)} />)}</ul>}
        {data && pages > 1 && (
          <div className="p-3 flex items-center justify-end gap-2 text-xs">
            <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
          </div>
        )}
      </Card>
      {ending && <EndDialog demo={ending} onClose={() => setEnding(null)}
        onEnd={body => act(() => demoPipelineApi.end(ending.id, body), body.completed ? 'Demo completed.' : 'Demo closed as not completed.').then(() => setEnding(null))} />}
      {history && <CallHistoryDialog item={history} onClose={() => setHistory(null)} />}
    </div>
  );
};

const BoardItem: React.FC<{ d: BaDemoBoardItem; go: BaNavigate; googleEmail: string | null; onStart: () => void; onEnd: () => void; onHistory: () => void }> = ({ d, go, googleEmail, onStart, onEnd, onHistory }) => {
  // the same rule as the Appointo lists: a booked demo whose time is over and whose outcome nobody recorded
  const over = (d.lifecycle === 'SCHEDULED' || d.lifecycle === 'RESCHEDULED') && new Date(d.endsAt) < new Date();
  const lc = over ? { label: 'Outcome pending', cls: 'bg-amber-50 text-amber-800 ring-amber-200' } : LIFECYCLE[d.lifecycle] ?? LIFECYCLE.SCHEDULED;
  const live = d.status === 'SCHEDULED' || d.status === 'RESCHEDULED';
  const act = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50';
  const main = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700';
  return (
    <li className="p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-extrabold text-slate-900">{d.client.company || d.client.name}</span>
        {d.client.company && <span className="text-xs text-slate-500">{d.client.name}</span>}
        <span className={`${pill} ${lc.cls}`}>{lc.label}</span>
        {d.client.temperature && <span className={`${pill} ${TEMP[d.client.temperature].cls}`}>{TEMP[d.client.temperature].label}</span>}
        <span className={`${pill} ${d.origin.kind === 'FIELD_VISIT' ? 'bg-teal-50 text-teal-800 ring-teal-200' : d.origin.kind === 'TELECALLER' ? 'bg-violet-50 text-violet-800 ring-violet-200' : 'bg-slate-50 text-slate-600 ring-slate-200'}`}>
          {d.origin.label}{d.origin.by ? ` · ${d.origin.by.name}` : ''}
        </span>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-1 text-xs text-slate-600">
        <div><dt className="inline font-semibold">When: </dt><dd className="inline">{heldOnOtherDay(d) ? `${dateTimeText(d.heldAt!)}, booked for ${dateTimeText(d.startsAt)}` : dateTimeText(d.startsAt)}{d.rescheduleCount > 0 ? ` (moved ${d.rescheduleCount}×)` : ''}</dd></div>
        <div><dt className="inline font-semibold">How: </dt><dd className="inline">{d.mode === 'IN_PERSON' ? `In person${d.location ? ` · ${d.location}` : ''}` : 'Online'}</dd></div>
        <div><dt className="inline font-semibold">Service: </dt><dd className="inline">{d.service ?? '-'}{d.language ? ` · ${d.language}` : ''}</dd></div>
        <div><dt className="inline font-semibold">Phone: </dt><dd className="inline">{d.client.phone ?? '-'}{d.client.category ? ` · ${d.client.category}` : ''}</dd></div>
        {d.client.callStatus && <div><dt className="inline font-semibold">Call status: </dt><dd className="inline">{d.client.callStatus}</dd></div>}
        {d.client.nextFollowUpAt && <div><dt className="inline font-semibold">Next follow-up: </dt><dd className="inline">{dateTimeText(d.client.nextFollowUpAt)}</dd></div>}
        {d.crocodial && <div><dt className="inline font-semibold">Crocodial: </dt><dd className="inline">{d.crocodial.calls} calls, {d.crocodial.connected} connected, {talkTime(d.crocodial.talkSeconds)}{d.crocodial.externalStatus ? ` · ${d.crocodial.externalStatus}` : ''}</dd></div>}
        {d.fieldVisit && <div><dt className="inline font-semibold">Field visits: </dt><dd className="inline">{d.fieldVisit.count}{d.fieldVisit.lastOutcome ? ` · last: ${d.fieldVisit.lastOutcome}` : ''}</dd></div>}
      </dl>
      {d.requirements && <p className="text-xs text-slate-700"><span className="font-semibold">Requirements: </span>{d.requirements}</p>}
      {d.fieldVisit?.lastNotes && <p className="text-xs text-slate-700"><span className="font-semibold">Field visit notes: </span>{d.fieldVisit.lastNotes}</p>}
      {d.feedback && <p className="text-xs text-slate-700"><span className="font-semibold">Outcome: </span>{d.feedback}</p>}
      {d.allocationReason && <p className="text-[11px] text-slate-500"><span className="font-semibold">Why you: </span>{d.allocationReason}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {live && !over && !d.startedAt && <button type="button" className={main} onClick={onStart}><Play className="w-3.5 h-3.5" aria-hidden="true" /> {d.mode === 'ONLINE' && d.meetingLink ? 'Start Demo & Join' : 'Start Demo'}</button>}
        {live && d.startedAt && !d.endedAt && <button type="button" className={main} onClick={onEnd}><Square className="w-3.5 h-3.5" aria-hidden="true" /> End Demo</button>}
        <button type="button" className={act} onClick={() => go('assigned-leads', { contactId: d.contactId })}><User className="w-3.5 h-3.5" aria-hidden="true" /> View lead</button>
        <button type="button" className={act} onClick={onHistory}><History className="w-3.5 h-3.5" aria-hidden="true" /> Call history</button>
        {d.fieldVisit && <button type="button" className={act} onClick={() => go('assigned-leads', { contactId: d.contactId })}><MapPin className="w-3.5 h-3.5" aria-hidden="true" /> Field visit</button>}
        <button type="button" className={act} onClick={() => go('research', { contactId: d.contactId })}><Microscope className="w-3.5 h-3.5" aria-hidden="true" /> Business research</button>
        {live && d.meetingLink && <a className={act} href={hostJoinLink(d.meetingLink, googleEmail)} target="_blank" rel="noopener noreferrer" onClick={() => meetJoinPressed(d.id)}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Join</a>}
        <button type="button" className={act} onClick={() => go('demos', { contactId: d.contactId })}><Settings2 className="w-3.5 h-3.5" aria-hidden="true" /> Manage</button>
      </div>
    </li>
  );
};

export const CallHistoryDialog: React.FC<{ item: { contactId: string; client: { name: string; company: string | null } }; onClose: () => void }> = ({ item, onClose }) => {
  const [data, setData] = useState<BaContactCrocodial | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { demoPipelineApi.contactCrocodial(item.contactId).then(setData, e => setError(errorMessage(e))); }, [item.contactId]);
  return (
    <Dialog title={`Crocodial history · ${item.client.company || item.client.name}`} description="Calls made to this client in Crocodial, by anyone. Your own calls are marked." onClose={onClose} wide>
      {error ? <ErrorBanner message={error} /> : !data ? <Spinner /> : !data.linked
        ? <EmptyState title="This client is not linked to a Crocodial lead.">Calls appear here once the client's Crocodial lead is synced to the CRM.</EmptyState>
        : <div className="space-y-4 text-sm">
            {data.calls && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[['Calls', data.calls.total], ['Connected', data.calls.connected], ['Missed', data.calls.missed], ['Talk time', talkTime(data.calls.talkSeconds)]].map(([l, v]) => (
                <div key={String(l)} className="rounded-xl border border-slate-200 p-2"><span className="block text-[11px] text-slate-500">{l}</span><span className="font-extrabold">{v}</span></div>
              ))}
            </div>}
            <p className="text-xs text-slate-500">Crocodial status: {data.externalStatus ?? '-'} · last synced {dateTimeText(data.lastSyncAt ?? null)}</p>
            <section>
              <h3 className="text-xs font-bold text-slate-700 mb-1 inline-flex items-center gap-1"><PhoneCall className="w-3.5 h-3.5" aria-hidden="true" /> Calls</h3>
              {(data.callHistory ?? []).length === 0 ? <p className="text-xs text-slate-500">No calls yet.</p> : (
                <ul className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                  {data.callHistory!.map((c, i) => (
                    <li key={i} className="px-3 py-2 flex flex-wrap gap-2 text-xs">
                      <span className="font-semibold">{dateTimeText(c.at)}</span>
                      <span>{c.type ?? 'Call'}</span>
                      <span className={c.connected ? 'text-emerald-700' : 'text-rose-700'}>{c.connected ? `Connected · ${talkTime(c.seconds)}` : 'Not connected'}</span>
                      <span className="text-slate-500">by {c.byMe ? 'you' : c.by}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {(data.remarks ?? []).length > 0 && <section>
              <h3 className="text-xs font-bold text-slate-700 mb-1">Remarks</h3>
              <ul className="space-y-1 text-xs">{data.remarks!.map((r, i) => <li key={i}><span className="text-slate-500">{dateTimeText(r.at)} · {r.by}: </span>{r.text}</li>)}</ul>
            </section>}
            {(data.followups ?? []).length > 0 && <section>
              <h3 className="text-xs font-bold text-slate-700 mb-1">Follow-ups</h3>
              <ul className="space-y-1 text-xs">{data.followups!.map((f, i) => <li key={i}>{dateTimeText(f.scheduledAt)} · {f.done ? 'done' : 'open'}{f.note ? ` · ${f.note}` : ''}</li>)}</ul>
            </section>}
          </div>}
    </Dialog>
  );
};
