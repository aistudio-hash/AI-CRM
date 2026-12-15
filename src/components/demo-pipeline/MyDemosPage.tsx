import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_WORKFLOW_LABEL, DEMO_WORKFLOW_STATUSES, type DemoPerformanceRow, type TelecallerAppointoMetrics, type TelecallerDemoList, type TelecallerDemoMetrics, type TelecallerDemoRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, demoPipelineApi } from '../../lib/api/endpoints';
import { FEED_PAGE_SIZE } from '../../lib/paging';
import { useLiveReload } from '../../lib/useLiveReload';
import { DemoWorkflowBadge, QualificationBadge, TelecallerDemoCards, clockText, dayText, stampText } from '../business-associate/SyncParts';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, StatCard, TELECALLER_CHANGED, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import { BookDemoDialog } from './BookDemo';
import { DemoMessages } from './DemoWhatsApp';
import { DemoMeetLink, useMeetLinkFollowUp, waitsForMeetLink } from './DemoMeetLink';
import { languageName } from './locales';
import { DemoReadyPanel } from './DemoReadyPanel';
import { SchedulingRequestsPanel } from './SchedulingRequestsPanel';

/**
 * My Demos (Telecaller): every lead of this Telecaller that has a demo status, read from the same lead / contact / demo rows the Business
 * Associate works on, so a schedule, a reschedule, a completion or a cancellation shows here as soon as the Business Associate saves it.
 */
// Appointo V1: the presenter can differ from the client's Business Associate (who keeps the client); show both when they do
const whoText = (d: TelecallerDemoRow) => {
  const ba = d.businessAssociate?.name, presenter = d.demo?.presenter?.name;
  if (presenter && d.demo?.presenter?.id !== d.businessAssociate?.id) return ba ? `${presenter} presents · client's BA ${ba}` : presenter;
  return ba ?? presenter ?? '';
};

const ASSIGNMENT_LABEL: Record<string, string> = { PENDING_ASSIGNMENT: 'Pending assignment', ASSIGNED: 'Assigned' };
const AssignmentBadge: React.FC<{ value?: string }> = ({ value }) => !value ? <span className="text-slate-400">-</span> : (
  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${value === 'ASSIGNED' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{ASSIGNMENT_LABEL[value] ?? value}</span>
);
const APPOINTO_QUICK: [string, string][] = [['All', ''], ['Demo Ready', 'DEMO_REQUIRED'], ['Demo Scheduled', 'DEMO_SCHEDULED'], ['Demo Done', 'DEMO_COMPLETED']];
const remarkOf = (d: TelecallerDemoRow) => d.crocodial?.lastRemark || d.handoverNote || '';
const shortId = (id: string) => id.slice(0, 8).toUpperCase();
// the table is wider than a laptop screen: the Action column (Assign Business Associate, View details) stays pinned to the right edge
const stickyAction = 'sticky right-0 z-10 shadow-[-6px_0_6px_-6px_rgba(15,23,42,0.18)]';

/**
 * Appointo, the Telecaller's workspace (20270426000300): the Demo Ready leads with the Crocodial call status and remarks, whether a Business
 * Associate is assigned yet, and "Assign Business Associate" (the usual booking: same department, free slot reserved atomically by the
 * database). Before that migration is run the server answers the older list and the older cards, so the extra columns show "-".
 */
export const MyDemosPage: React.FC<{ highlightLeadId?: string }> = ({ highlightLeadId }) => {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [assignment, setAssignment] = useState('');
  const [baId, setBaId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [appointo, setAppointo] = useState<TelecallerAppointoMetrics | null>(null);
  const [assigning, setAssigning] = useState<TelecallerDemoRow | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [data, setData] = useState<TelecallerDemoList | null>(null);
  const [metrics, setMetrics] = useState<TelecallerDemoMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => {
    const n = ++seq.current;
    setError(null);
    businessAssociateApi.telecallerDemos({ status: status || undefined, assignment: assignment || undefined, baId: baId || undefined, from: from || undefined, to: to || undefined, search: query || undefined, page, pageSize: FEED_PAGE_SIZE }).then(
      r => { if (alive.current && n === seq.current) setData(r); },
      err => { if (alive.current && n === seq.current) { setError(errorMessage(err)); setData(d => d ?? { total: 0, page: 1, pageSize: FEED_PAGE_SIZE, items: [] }); } }
    );
    businessAssociateApi.telecallerDemoMetrics().then(m => { if (alive.current) setMetrics(m); }, () => undefined);
    // null (or a failure) before 20270426000300 is run: the older cards stay
    businessAssociateApi.telecallerAppointoMetrics().then(m => { if (alive.current) setAppointo(m); }, () => undefined);
  }, [status, assignment, baId, from, to, query, page]);
  useEffect(() => { setPage(1); }, [status, assignment, baId, from, to, query]);
  useEffect(() => { const t = setTimeout(() => setQuery(search.trim()), 350); return () => clearTimeout(t); }, [search]);
  const filtered = !!(status || assignment || baId || from || to || query);
  const clear = () => { setStatus(''); setAssignment(''); setBaId(''); setFrom(''); setTo(''); setSearch(''); setQuery(''); };
  const pick = (a: string, st: string) => { clear(); setAssignment(a); setStatus(st); };
  const canAssign = (d: TelecallerDemoRow) => d.assignmentStatus === 'PENDING_ASSIGNMENT' && d.demoStatus !== 'DEMO_CANCELLED' && d.demoStatus !== 'DEMO_COMPLETED';
  useEffect(load, [load]);
  // the Meet link arrives a few seconds after a booking, on the meeting (which the live reload does not watch)
  useMeetLinkFollowUp(!!data?.items.some(d => waitsForMeetLink(d.demo, liveDemo(d))), load, data);
  // the Business Associate's changes reach this Telecaller as notifications (their own row of the notifications table), their own lead edits as customers rows
  useLiveReload(load, ['notifications', 'customers'], [TELECALLER_CHANGED]);

  // this week's own figures (20270318000100): the MD's headline metric first
  const [mine, setMine] = useState<{ row: DemoPerformanceRow | null; metric: string } | null>(null);
  useEffect(() => { demoPipelineApi.performance({ role: 'TELECALLER' }).then(r => setMine({ row: r.rows[0] ?? null, metric: r.headlineMetric }), () => setMine(null)); }, []);

  return (
    <div className="space-y-5">
      <PageTitle title="My Demos" subtitle="The demos of your leads. The Business Associate schedules and runs them; every status change appears here. The demo incentive counts when the demo is completed with the authorised person present." />
      {appointo ? (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3" data-testid="tc-appointo-metrics">
          <StatCard label="Demo Ready Leads" value={appointo.demoReady} onClick={clear} />
          <StatCard label="Pending Assignment" value={appointo.pendingAssignment} tone="amber" onClick={() => pick('PENDING_ASSIGNMENT', '')} />
          <StatCard label="Assigned" value={appointo.assigned} tone="blue" onClick={() => pick('ASSIGNED', '')} />
          <StatCard label="Scheduled" value={appointo.scheduled} tone="blue" onClick={() => pick('', 'DEMO_SCHEDULED')} />
          <StatCard label="Completed" value={appointo.completed} tone="green" onClick={() => pick('', 'DEMO_COMPLETED')} />
          <StatCard label="Cancelled" value={appointo.cancelled} tone="red" onClick={() => pick('', 'DEMO_CANCELLED')} />
        </div>
      ) : <TelecallerDemoCards metrics={metrics} />}
      <DemoReadyPanel onBooked={load} />
      <SchedulingRequestsPanel onBooked={load} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {mine?.row && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-testid="my-demo-week">
          {[['Completed this week', String(mine.row.completed)], ['Booked this week', String(mine.row.booked ?? 0)], ['Show rate', mine.row.showRate === null ? '–' : `${mine.row.showRate}%`],
            ['Rank in your group', mine.row.peerRank ? `${mine.row.peerRank} of ${mine.row.peerSize}` : 'Not evaluated yet']].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-[11px] text-slate-500">{k}</div><div className="text-lg font-extrabold text-slate-900">{v}</div></div>
          ))}
        </div>
      )}
      <Card>
        {/* the three Appointo statuses shared with the Sales Executive's and the Business Associate's Appointo (20270505000100); the detailed
            statuses (pending, proposed, rescheduled, cancelled, no-show, follow-up) stay in the select beside them */}
        <div className="px-4 pt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Appointo status">
          {APPOINTO_QUICK.map(([label, st]) => (
            <button key={label} type="button" aria-pressed={status === st} onClick={() => setStatus(st)} data-testid={`tc-appointo-${label.toLowerCase().replace(/ /g, '-')}`}
              className={`min-h-[36px] rounded-xl px-3 text-xs font-bold border ${status === st ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <label htmlFor="md-status" className="sr-only">Demo status</label>
          <select id="md-status" className={tcSelect} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All demo statuses</option>
            {DEMO_WORKFLOW_STATUSES.map(s => <option key={s} value={s}>{DEMO_WORKFLOW_LABEL[s]}</option>)}
          </select>
          {appointo && (
            <>
              <label htmlFor="md-assign" className="sr-only">Assignment status</label>
              <select id="md-assign" className={tcSelect} value={assignment} onChange={e => setAssignment(e.target.value)}>
                <option value="">All assignment statuses</option>
                {Object.entries(ASSIGNMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <label htmlFor="md-ba" className="sr-only">Business Associate</label>
              <select id="md-ba" className={tcSelect} value={baId} onChange={e => setBaId(e.target.value)}>
                <option value="">All Business Associates</option>
                {(data?.businessAssociates ?? []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <label className="flex items-center gap-1 text-xs text-slate-600">From <input type="date" aria-label="From date" className={tcInput} value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label>
              <label className="flex items-center gap-1 text-xs text-slate-600">To <input type="date" aria-label="To date" className={tcInput} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
              <label htmlFor="md-search" className="sr-only">Search</label>
              <input id="md-search" type="search" className={tcInput} placeholder="Search name, business, phone or lead ID" maxLength={100} value={search} onChange={e => setSearch(e.target.value)} />
              {filtered && <button type="button" className={tcBtn.secondary} onClick={clear}>Clear filters</button>}
            </>
          )}
        </div>
        {data === null ? <Spinner label="Loading demos…" /> : data.items.length === 0 ? (
          filtered ? <EmptyState title="Nothing matches these filters">Change or clear the filters.</EmptyState>
            : <EmptyState title="No demo yet">Open a lead and press Demo required, or Book demo while the client is on the call.</EmptyState>
        ) : (
          <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-[13px] min-w-[1520px]" data-testid="my-demos-table">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">
                {['Lead ID', 'Customer', 'Business', 'Contact', 'Department', 'Call status', 'Demo Ready date', 'Call remarks', 'Business Associate', 'Demo date', 'Demo time', 'Meeting link', 'Assignment status', 'Demo status', 'Action'].map(h => <th key={h} scope="col" className={`px-3 py-2.5 font-medium whitespace-nowrap${h === 'Action' ? ` ${stickyAction} bg-slate-50` : ''}`}>{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(d => (
                  <React.Fragment key={d.id}>
                  <tr data-lead-id={d.leadId} className={`hover:bg-slate-50/60 ${highlightLeadId === d.leadId ? 'bg-blue-50/40' : ''}`}>
                    <td className="px-3 py-3 font-mono text-[11px] text-slate-500" title={d.leadId}>{shortId(d.leadId)}</td>
                    <td className="px-3 py-3 font-semibold text-slate-900"><div>{d.clientName}</div><QualificationBadge value={d.leadTemperature} /></td>
                    <td className="px-3 py-3 text-slate-600">{d.businessName || '-'}</td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{d.phone || d.email || '-'}</td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{d.department?.name || '-'}</td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{d.crocodial?.status || '-'}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{d.demoReadyAt ? stampText(d.demoReadyAt) : '-'}</td>
                    <td className="px-3 py-3 text-slate-600 max-w-[220px]"><span className="line-clamp-2" title={remarkOf(d)}>{remarkOf(d) || '-'}</span></td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{whoText(d) || '-'}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{dayText(d.demo?.startsAt)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{d.demo ? `${clockText(d.demo.startsAt)} – ${clockText(d.demo.endsAt)}` : '-'}</td>
                    <td className="px-3 py-3"><DemoMeetLink demo={d.demo} live={liveDemo(d)} viewer="telecaller" compact /></td>
                    <td className="px-3 py-3"><AssignmentBadge value={d.assignmentStatus} /></td>
                    <td className="px-3 py-3"><DemoWorkflowBadge status={d.demoStatus} /></td>
                    <td className={`px-3 py-3 whitespace-nowrap ${stickyAction} bg-white`}>
                      <div className="flex gap-2">
                        {canAssign(d) && <button type="button" className={`${tcBtn.row} !border-blue-600 !text-blue-700`} onClick={() => setAssigning(d)} aria-label={`Assign a Business Associate for ${d.businessName || d.clientName}`}>Assign Business Associate</button>}
                        <button type="button" className={tcBtn.row} aria-expanded={open === d.id} onClick={() => setOpen(o => o === d.id ? null : d.id)} aria-label={`View details of ${d.businessName || d.clientName}`}>{open === d.id ? 'Hide details' : 'View details'}</button>
                      </div>
                    </td>
                  </tr>
                  {open === d.id && <tr className="bg-slate-50/60"><td colSpan={15} className="p-0"><div className="sticky left-0 w-[min(calc(100vw-6rem),1100px)] px-4 py-3"><Details d={d} /></div></td></tr>}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="md:hidden divide-y divide-slate-100" data-testid="my-demos-list">
            {data.items.map(d => (
              <li key={d.id} data-lead-id={d.leadId} className="px-4 py-3 space-y-1">
                <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="font-semibold text-slate-900 text-sm truncate">{d.businessName || d.clientName}{d.demo?.service ? ` · ${d.demo.service}` : ''}</div><div className="text-xs text-slate-500">{d.clientName}</div></div><DemoWorkflowBadge status={d.demoStatus} /></div>
                <div className="text-xs text-slate-500">
                  {d.demo ? `${d.demo.clientLocalStart ? `${d.demo.clientLocalStart} (client time)` : `${dayText(d.demo.startsAt)}, ${clockText(d.demo.startsAt)}`}` : 'Not scheduled yet'}
                  {d.demo?.language ? ` · ${languageName(d.demo.language)}` : ''} · with {whoText(d) || 'a Business Associate'}{d.demo?.youInterpret ? ' · you interpret' : ''}
                </div>
                {(d.assignmentStatus || d.crocodial?.status) && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><AssignmentBadge value={d.assignmentStatus} />{d.crocodial?.status && <span>Call: {d.crocodial.status}</span>}</div>}
                {canAssign(d) && <button type="button" className={tcBtn.primary} onClick={() => setAssigning(d)} aria-label={`Assign a Business Associate for ${d.businessName || d.clientName}`}>Assign Business Associate</button>}
                <div className="flex items-center gap-2"><QualificationBadge value={d.leadTemperature} />{liveDemo(d) && <span className="text-xs"><DemoMeetLink demo={d.demo} live viewer="telecaller" /></span>}</div>
              </li>
            ))}
          </ul>
          </>
        )}
      </Card>
      {data && data.total > FEED_PAGE_SIZE && <Pager page={page} pageSize={FEED_PAGE_SIZE} total={data.total} noun="demos" onPage={setPage} />}
      {assigning && <BookDemoDialog leadId={assigning.leadId} assign={{ remarks: remarkOf(assigning), department: assigning.department?.name }} onClose={() => { setAssigning(null); load(); }} onBooked={() => load()} />}
    </div>
  );
};

/** A demo still to happen: the one whose joining link matters. */
const liveDemo = (d: TelecallerDemoRow) => d.demo?.status === 'SCHEDULED' || d.demo?.status === 'RESCHEDULED';

const Details: React.FC<{ d: TelecallerDemoRow }> = ({ d }) => (
  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 text-[13px]" data-testid="my-demo-details">
    <div><dt className="text-[11px] text-slate-500">Lead ID</dt><dd className="font-mono text-xs break-all">{d.leadId}</dd></div>
    <div><dt className="text-[11px] text-slate-500">E-mail</dt><dd>{d.email || '-'}</dd></div>
    <div><dt className="text-[11px] text-slate-500">Demo status changed</dt><dd>{d.demoStatusChangedAt ? stampText(d.demoStatusChangedAt) : '-'}</dd></div>
    <div className="sm:col-span-3"><dt className="text-[11px] text-slate-500">Last Crocodial remark</dt><dd className="whitespace-pre-wrap">{d.crocodial?.lastRemark || '-'}</dd></div>
    <div className="sm:col-span-3"><dt className="text-[11px] text-slate-500">Hand-over note</dt><dd className="whitespace-pre-wrap">{d.handoverNote || '-'}</dd></div>
    {d.demo && <div><dt className="text-[11px] text-slate-500">Product · language</dt><dd>{d.demo.service || '-'}{d.demo.language ? ` · ${languageName(d.demo.language)}` : ''}</dd></div>}
    {d.demo && <div><dt className="text-[11px] text-slate-500">Mode</dt><dd>{d.demo.mode === 'IN_PERSON' ? 'In person' : 'Online'}{d.demo.location ? ` · ${d.demo.location}` : ''}</dd></div>}
    {liveDemo(d) && <div><dt className="text-[11px] text-slate-500">Meeting</dt><dd><DemoMeetLink demo={d.demo} live viewer="telecaller" /></dd></div>}
    {d.demo && <div className="sm:col-span-2"><dt className="text-[11px] text-slate-500">Messages to the client</dt><dd><DemoMessages demoId={d.demo.id} viewer="telecaller" /></dd></div>}
    <div><dt className="text-[11px] text-slate-500">Last updated</dt><dd>{stampText(d.lastUpdated)}</dd></div>
  </dl>
);
