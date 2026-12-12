import React, { useEffect, useRef, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { AppointoStatus, FieldLeadMyAddedItem, FieldLeadMyAddedList, SeAppointoList, SeAppointoRow } from '../../../shared/contracts';
import { ApiError, errorMessage } from '../../lib/api/client';
import { demoPipelineApi, fieldVisitApi } from '../../lib/api/endpoints';
import { listenToTables } from '../../lib/realtimeShared';
import { useLiveReload } from '../../lib/useLiveReload';
import { PageTitle } from '../layout/shell';
import { Card, ErrorBanner, Pager, Pill, Spinner, btn, inputCls, useDebounced } from '../team-member/pipeline/shared';
import { EmptyState, dateTimeText } from '../telecaller/ui';
import { BookDemoDialog } from './BookDemo';
import { RequestSourceBadge } from './DemoRequestSource';
import { AppointoStatusPill, SE_APPOINTO_CHANGED } from './SendToAppointo';

/**
 * Appointo › My appointments for a Sales Executive (Appointo V1, docs/superpowers/specs/2026-12-08-appointo-design.md): the demos booked for
 * the leads they added in the field, with the time, the presenter, the status and the meeting link. Read only: the Sales Executive is the
 * creator, never the presenter, and the database lists only the leads they created (field_lead_my_added, status DEMO).
 */
const LIFECYCLE: Record<string, string> = {
  SCHEDULED: 'Scheduled', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', FOLLOW_UP_REQUIRED: 'Done, follow-up required', CONVERTED: 'Done, converted',
  NOT_INTERESTED: 'Done, not interested', RESCHEDULED: 'Rescheduled', CANCELLED: 'Cancelled', CUSTOMER_DID_NOT_ATTEND: 'Missed by the customer'
};
const live = (r: FieldLeadMyAddedItem) => !!r.demo && (r.demo.status === 'SCHEDULED' || r.demo.status === 'RESCHEDULED');

const FieldLeadAppointments: React.FC = () => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<FieldLeadMyAddedList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick(t => t + 1);

  useEffect(() => {
    let gone = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        let res: FieldLeadMyAddedList;
        try {
          res = await fieldVisitApi.myAddedLeads({ status: 'DEMO', page, pageSize });
        } catch (err) {
          // before migration 20270423000100 the database does not know DEMO: show this page's leads that have a demo
          if (!(err instanceof ApiError) || !/Unknown status/i.test(err.message)) throw err;
          const all = await fieldVisitApi.myAddedLeads({ status: 'ALL', page, pageSize });
          res = { ...all, items: all.items.filter(r => r.demo) };
        }
        if (!gone) setData(res);
      } catch (err) {
        if (!gone) setError(errorMessage(err));
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => { gone = true; };
  }, [page, pageSize, tick]);
  useEffect(() => setPage(1), [pageSize]);
  // the presenter's outcome, a reschedule or a cancellation shows here without a refresh
  useEffect(() => { try { return listenToTables(['ba_demos', 'ba_contacts'], reload); } catch { return undefined; } }, []);

  return (
    <div className="space-y-5" data-testid="my-appointments-fallback">
      <Card className="overflow-hidden">
        {error && <div className="p-4"><ErrorBanner message={error} onRetry={reload} /></div>}
        {loading && !data ? (
          <Spinner />
        ) : data && data.items.length === 0 ? (
          <EmptyState title="No appointments yet">When a demo is booked for a lead you added, it appears here.</EmptyState>
        ) : data ? (
          <>
            <ul className="divide-y divide-slate-100">
              {data.items.map(r => (
                <li key={r.leadId} className="p-4 flex flex-wrap items-start justify-between gap-3" data-testid="my-appointment-row">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 break-words">{r.name}</span>
                      {r.demo && <Pill tone={r.demo.status === 'CANCELLED' ? 'slate' : r.demo.status === 'COMPLETED' ? 'green' : 'indigo'}>{LIFECYCLE[r.demo.lifecycle] ?? r.demo.lifecycle}</Pill>}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 break-words">{[r.company, r.phone].filter(Boolean).join(' · ') || '-'}</div>
                    {r.demo && (
                      <div className="text-xs text-slate-700 mt-1 space-y-0.5">
                        <div>{dateTimeText(r.demo.startsAt)}</div>
                        <div>Presenter: {r.demo.presenter ?? 'Not assigned yet'}{r.businessAssociate && r.businessAssociate !== r.demo.presenter ? ` · Client's Business Associate: ${r.businessAssociate}` : ''}</div>
                      </div>
                    )}
                  </div>
                  {live(r) && r.demo?.meetingLink && /^https?:\/\//i.test(r.demo.meetingLink) && (
                    <a href={r.demo.meetingLink} target="_blank" rel="noopener noreferrer" className="min-h-[44px] inline-flex items-center rounded-xl border border-slate-200 px-3 text-sm font-semibold text-indigo-700"
                      aria-label={`Open the meeting link for ${r.name}`}>
                      Meeting link
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={pageSize} total={data.total} noun="appointments" onPage={setPage} onPageSize={setPageSize} />
          </>
        ) : null}
      </Card>
    </div>
  );
};


/**
 * Appointo for a Sales Executive (migration 20270502000200): every lead of theirs in Appointo (the ones they sent, added in the field or
 * booked), filtered by the three Appointo statuses. A Demo Ready lead is scheduled here exactly as a Telecaller schedules one (date, slot,
 * product, language, requirements, notes); the Business Associate is chosen by the hybrid allocation. Before the migration is run the page
 * shows the demos of the leads added in the field, as before.
 */
const TABS: { key: 'ALL' | AppointoStatus; label: string; count: keyof SeAppointoList['counts'] }[] = [
  { key: 'ALL', label: 'All', count: 'all' },
  { key: 'DEMO_READY', label: 'Demo Ready', count: 'demoReady' },
  { key: 'DEMO_SCHEDULED', label: 'Demo Scheduled', count: 'demoScheduled' },
  { key: 'DEMO_DONE', label: 'Demo Done', count: 'demoDone' }
];
const liveDemo = (r: SeAppointoRow) => !!r.demo && (r.demo.status === 'SCHEDULED' || r.demo.status === 'RESCHEDULED');

export const MyAppointmentsPage: React.FC<{ initialLeadId?: string }> = ({ initialLeadId }) => {
  const [tab, setTab] = useState<'ALL' | AppointoStatus>('ALL');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<SeAppointoList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [booking, setBooking] = useState<SeAppointoRow | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick(t => t + 1);
  const seq = useRef(0);

  useEffect(() => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    demoPipelineApi.appointoMine({ status: tab === 'ALL' ? undefined : tab, search: q || undefined, page, pageSize }).then(
      r => { if (n === seq.current) setData(r); },
      err => { if (n === seq.current) setError(errorMessage(err)); }
    ).finally(() => { if (n === seq.current) setLoading(false); });
  }, [tab, q, page, pageSize, tick]);
  useEffect(() => setPage(1), [tab, q, pageSize]);
  // a Business Associate's booking, reschedule or outcome reaches the Sales Executive as a notification (they cannot read the BA's rows)
  useLiveReload(reload, ['notifications', 'customers', 'ba_demos', 'ba_contacts'], [SE_APPOINTO_CHANGED]);
  useEffect(() => {
    if (!initialLeadId || !data) return;
    document.querySelector(`[data-lead-id="${initialLeadId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [initialLeadId, data]);

  const title = <PageTitle title="Appointo" subtitle="Your leads in Appointo. Schedule a Demo Ready lead: the system assigns the best free Business Associate of your department." />;
  if (data?.unavailable) return <div className="space-y-5" data-testid="my-appointments">{title}<FieldLeadAppointments /></div>;

  return (
    <div className="space-y-5" data-testid="my-appointments">
      {title}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Appointo status">
        {TABS.map(t => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} data-testid={`appointo-tab-${t.key}`}
            className={`min-h-[40px] rounded-xl px-3 text-xs font-bold border transition-colors ${tab === t.key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}>
            {t.label}{data ? ` (${data.counts[t.count] ?? 0})` : ''}
          </button>
        ))}
        <input type="search" aria-label="Search your Appointo leads" placeholder="Search name, business or phone" className={`${inputCls} sm:max-w-xs sm:ml-auto`}
          value={search} maxLength={100} onChange={e => setSearch(e.target.value)} />
      </div>
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{notice}</div>}
      <Card className="overflow-hidden">
        {error && <div className="p-4"><ErrorBanner message={error} onRetry={reload} /></div>}
        {loading && !data ? (
          <Spinner />
        ) : data && data.items.length === 0 ? (
          <EmptyState title="Nothing here yet">Send a lead to Appointo from My Leads; it appears here as Demo Ready.</EmptyState>
        ) : data ? (
          <>
            <ul className="divide-y divide-slate-100">
              {data.items.map(r => (
                <li key={r.id} data-lead-id={r.leadId} data-testid="my-appointment-row"
                  className={`p-4 flex flex-wrap items-start justify-between gap-3 ${r.leadId === initialLeadId ? 'bg-indigo-50/60' : ''}`}>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 break-words">{r.clientName}</span>
                      <AppointoStatusPill status={r.appointoStatus} demoStatus={r.demoStatus} />
                      <RequestSourceBadge request={r.request} />
                    </div>
                    <div className="text-xs text-slate-500 break-words">{[r.businessName, r.phone].filter(Boolean).join(' · ') || '-'}</div>
                    <div className="text-xs text-slate-700 space-y-0.5">
                      {r.demo && r.demo.status !== 'CANCELLED' && (
                        <div>{dateTimeText(r.demo.startsAt)}{r.demo.service ? ` · ${r.demo.service}` : ''}{r.demo.language ? ` · ${r.demo.language}` : ''}</div>
                      )}
                      <div>Business Associate: {r.demo?.presenter?.name ?? r.businessAssociate?.name ?? 'Assigned when the demo is scheduled'}</div>
                      <div className="text-slate-500">
                        Lead source: {r.request.leadGeneration.channel}{r.request.leadGeneration.recorded && r.request.leadGeneration.recorded !== r.request.leadGeneration.channel ? ` (${r.request.leadGeneration.recorded})` : ''}
                        {r.request.requestedBy ? ` · Requested by ${r.request.requestedBy.name}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.canSchedule && (
                      <button type="button" className={btn.primary} onClick={() => setBooking(r)} data-testid="se-schedule-demo" aria-label={`Schedule a demo for ${r.clientName}`}>
                        <CalendarPlus className="w-4 h-4" aria-hidden="true" /> Schedule demo
                      </button>
                    )}
                    {liveDemo(r) && r.demo?.meetingLink && /^https?:\/\//i.test(r.demo.meetingLink) && (
                      <a href={r.demo.meetingLink} target="_blank" rel="noopener noreferrer" className={btn.secondary} aria-label={`Open the meeting link for ${r.clientName}`}>
                        Meeting link
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={pageSize} total={data.total} noun="leads" onPage={setPage} onPageSize={setPageSize} />
          </>
        ) : null}
      </Card>
      {booking && (
        <BookDemoDialog leadId={booking.leadId} salesExecutive onClose={() => setBooking(null)}
          onBooked={d => {
            setNotice(`Demo scheduled for ${booking.clientName} on ${dateTimeText(d.startsAt)}. The Business Associate has been notified.`);
            setBooking(null);
            window.dispatchEvent(new CustomEvent(SE_APPOINTO_CHANGED));
            reload();
          }} />
      )}
    </div>
  );
};

export default MyAppointmentsPage;
