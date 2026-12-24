import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Award, ChevronDown, ChevronUp, Medal, Trophy } from 'lucide-react';
import type {
  SalesMotivationBoard as Board,
  SalesMotivationDelivery,
  SalesMotivationDeliveries,
  SalesMotivationOverview,
  SalesMotivationPeriod,
  SalesMotivationPersonPoints,
  SalesMotivationRole
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesMotivationAdminApi } from '../../lib/api/endpoints';
import { Empty, ErrorBanner, Loading, Pager } from '../support-member/SupportParts';

export const BOARD_PAGE_SIZE = 10;
export const ROLE_LABEL: Record<SalesMotivationRole, string> = {
  TELECALLER: 'Telecaller', BUSINESS_ASSOCIATE: 'Business Associate', SALES_EXECUTIVE: 'Sales Executive', BUSINESS_PARTNER: 'Business Partner'
};
const PERIODS: { id: SalesMotivationPeriod; label: string }[] = [
  { id: 'TODAY', label: 'Today' }, { id: 'WEEK', label: 'This week' }, { id: 'MONTH', label: 'This month' }, { id: 'CUSTOM', label: 'Custom range' }
];
const SCOPE_LABEL = { COMPANY: 'Everybody in Sales', DEPARTMENT: 'Your department', TEAM: 'Your team' } as const;
const REASON_LABEL: Record<string, string> = { QUIET_HOURS: 'Quiet hours', DAILY_CAP: 'Daily limit reached', COOLDOWN: 'Cooldown' };
const DELIVERY_FILTERS = [{ id: 'ALL', label: 'All' }, { id: 'SENT', label: 'Sent' }, { id: 'SUPPRESSED', label: 'Held back' }, { id: 'UNREAD', label: 'Unread' }];

const number = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
const dayLabel = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
const selectCls = 'h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-300';

const Stat: React.FC<{ label: string; value: string; testId: string }> = ({ label, value, testId }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-3">
    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
    <div className="mt-1 text-xl font-extrabold text-slate-900" data-testid={testId}>{value}</div>
  </div>
);

/**
 * The Sales Motivation leaderboard and overview. The Managing Director sees everybody in Sales, a Department Head their department, a Team Lead their team:
 * the database decides (the screen only shows what it is sent) and returns only a name, a role, a department and numbers.
 */
/** What happened to the push of one notice, in words (a person with no phone gets the notice in the app only). */
function pushText(p: NonNullable<SalesMotivationDelivery['push']>): string {
  if (p.devices === 0) return 'Push: no device';
  const parts = [p.delivered > 0 ? `${p.delivered} delivered` : '', p.waiting > 0 ? `${p.waiting} waiting` : '', p.failed > 0 ? `${p.failed} failed` : ''].filter(Boolean);
  return `Push: ${parts.join(', ') || 'none sent'}`;
}

export const SalesMotivationBoard: React.FC = () => {
  const [period, setPeriod] = useState<SalesMotivationPeriod>('TODAY');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);   // the custom range that was applied
  const [departmentId, setDepartmentId] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [board, setBoard] = useState<Board | null>(null);
  const [overview, setOverview] = useState<SalesMotivationOverview | null>(null);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<SalesMotivationPersonPoints | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [showDeliveries, setShowDeliveries] = useState(false);
  const [deliveryStatus, setDeliveryStatus] = useState('ALL');
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [deliveries, setDeliveries] = useState<SalesMotivationDeliveries | null>(null);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  const seq = useRef(0);

  const query = useCallback(
    () => ({ period, ...(period === 'CUSTOM' && range ? range : {}), ...(departmentId ? { departmentId } : {}), ...(role ? { role } : {}) }),
    [period, range, departmentId, role]
  );
  const ready = period !== 'CUSTOM' || !!range;

  const load = useCallback(() => {
    if (!ready) return;
    const n = ++seq.current;
    const q = query();
    setError(null);
    Promise.all([salesMotivationAdminApi.leaderboard({ ...q, page, pageSize: BOARD_PAGE_SIZE }), salesMotivationAdminApi.overview(q)]).then(
      ([b, o]) => {
        if (n !== seq.current) return;
        setBoard(b);
        setOverview(o);
        // the department list comes from the unfiltered overview (a Super Admin only: the others have one department)
        if (!departmentId && b.scope === 'COMPANY') setDepartments(o.departments.map(d => ({ id: d.departmentId, name: d.department })).sort((x, y) => x.name.localeCompare(y.name)));
      },
      e => {
        if (n === seq.current) setError(errorMessage(e));
      }
    );
  }, [ready, query, page, departmentId]);
  useEffect(load, [load]);

  const loadHistory = useCallback(() => {
    if (!open) return;
    setHistoryError(null);
    salesMotivationAdminApi.personPoints(open, { page: historyPage, pageSize: 5 }).then(setHistory, e => setHistoryError(errorMessage(e)));
  }, [open, historyPage]);
  useEffect(loadHistory, [loadHistory]);

  const loadDeliveries = useCallback(() => {
    if (!showDeliveries) return;
    setDeliveriesError(null);
    salesMotivationAdminApi.deliveries({ status: deliveryStatus, page: deliveryPage, pageSize: 10 }).then(setDeliveries, e => setDeliveriesError(errorMessage(e)));
  }, [showDeliveries, deliveryStatus, deliveryPage]);
  useEffect(loadDeliveries, [loadDeliveries]);

  const choosePeriod = (p: SalesMotivationPeriod) => {
    setPeriod(p);
    setPage(1);
    setOpen(null);
  };
  const dayBars = overview?.achievementsByDay ?? [];
  const barMax = Math.max(1, ...dayBars.map(d => d.achievements));

  return (
    <div className="space-y-5" data-testid="motivation-board">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2"><Trophy className="w-5 h-5 text-amber-500" aria-hidden="true" /> Sales motivation leaderboard</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Points are recognition only. They are not salary, wallet or incentive money. {board && <span data-testid="board-scope">Showing: {SCOPE_LABEL[board.scope]}.</span>}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Leaderboard filters">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Period">
          {PERIODS.map(p => (
            <button key={p.id} type="button" role="tab" aria-selected={period === p.id} onClick={() => choosePeriod(p.id)}
              className={`h-10 px-3 rounded-xl text-xs font-bold border ${period === p.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}>
              {p.label}
            </button>
          ))}
        </div>
        {period === 'CUSTOM' && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); if (from && to) { setRange({ from, to }); setPage(1); } }}>
            <label className="text-xs text-slate-600">From <input type="date" className={`${selectCls} block`} value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} required /></label>
            <label className="text-xs text-slate-600">To <input type="date" className={`${selectCls} block`} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} required /></label>
            <button type="submit" className="h-10 px-3 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50" disabled={!from || !to}>Show</button>
          </form>
        )}
        {board?.scope === 'COMPANY' && departments.length > 0 && (
          <label className="text-xs text-slate-600">Department
            <select aria-label="Department filter" className={`${selectCls} block`} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setPage(1); setOpen(null); }}>
              <option value="">All departments</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        )}
        <label className="text-xs text-slate-600">Role
          <select aria-label="Role filter" className={`${selectCls} block`} value={role} onChange={e => { setRole(e.target.value); setPage(1); setOpen(null); }}>
            <option value="">All roles</option>
            {(Object.keys(ROLE_LABEL) as SalesMotivationRole[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
      </div>

      {period === 'CUSTOM' && !range && <Empty title="Choose the first and the last day" hint="Pick up to 93 days, then press Show." />}
      {error && <ErrorBanner message={error} onRetry={load} />}
      {ready && !error && (!board || !overview) && <Loading label="Loading the leaderboard…" />}

      {ready && !error && board && overview && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="board-totals" aria-label="Totals for the period">
            <Stat label="Employees" value={number(overview.totals.employees)} testId="total-employees" />
            <Stat label="Points" value={number(overview.totals.points)} testId="total-points" />
            <Stat label="Calls" value={number(overview.totals.calls)} testId="total-calls" />
            <Stat label="Demos" value={number(overview.totals.demos)} testId="total-demos" />
            <Stat label="Customers won" value={number(overview.totals.conversions)} testId="total-conversions" />
          </div>
          <p className="text-xs text-slate-500" data-testid="board-range">{dayLabel(board.from)}{board.from !== board.to ? ` to ${dayLabel(board.to)}` : ''} (India time)</p>

          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden" aria-label="Leaderboard">
            {board.items.length === 0 ? (
              <Empty title="Nobody to show" hint="No Telecaller, Business Associate or Sales Executive matches these filters." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="board-table">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
                      <th className="px-3 py-2">#</th><th className="px-3 py-2">Employee</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Department</th>
                      <th className="px-3 py-2 text-right">Points</th><th className="px-3 py-2 text-right">Calls</th><th className="px-3 py-2 text-right">Demos</th>
                      <th className="px-3 py-2 text-right">Customers won</th><th className="px-3 py-2 text-right">Target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.items.map(r => (
                      <React.Fragment key={r.profileId}>
                        <tr className="border-b border-slate-50" data-testid={`board-row-${r.name}`}>
                          <td className="px-3 py-2 font-bold text-slate-700">{r.rank <= 3 && r.points > 0 ? <Medal className={`inline w-4 h-4 ${r.rank === 1 ? 'text-amber-500' : r.rank === 2 ? 'text-slate-400' : 'text-orange-500'}`} aria-label={`Rank ${r.rank}`} /> : r.rank}</td>
                          <td className="px-3 py-2">
                            <button type="button" className="font-semibold text-indigo-700 hover:underline text-left" aria-expanded={open === r.profileId}
                              aria-label={`Points history of ${r.name}`} onClick={() => { setOpen(open === r.profileId ? null : r.profileId); setHistory(null); setHistoryPage(1); }}>
                              {r.name}
                            </button>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{ROLE_LABEL[r.role]}</td>
                          <td className="px-3 py-2 text-slate-700">{r.department}</td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900">{number(r.points)}</td>
                          <td className="px-3 py-2 text-right">{number(r.calls)}</td>
                          <td className="px-3 py-2 text-right">{number(r.demos)}</td>
                          <td className="px-3 py-2 text-right">{number(r.conversions)}</td>
                          <td className="px-3 py-2 text-right" data-testid={`target-${r.name}`}>{r.targetPercent === null ? <span className="text-slate-400" title="No target set">–</span> : `${number(r.targetPercent)}%`}</td>
                        </tr>
                        {open === r.profileId && (
                          <tr><td colSpan={9} className="px-3 py-3 bg-slate-50" data-testid="board-history">
                            {historyError && <ErrorBanner message={historyError} onRetry={loadHistory} />}
                            {!historyError && !history && <Loading label="Loading points history…" />}
                            {history && history.items.length === 0 && <p className="text-xs text-slate-500">No points yet.</p>}
                            {history && history.items.length > 0 && (
                              <ul className="space-y-1" aria-label={`Points history of ${history.name}`}>
                                {history.items.map(h => (
                                  <li key={h.id} className="flex flex-wrap justify-between gap-2 text-xs text-slate-700">
                                    <span>{dayLabel(h.day)} · {h.reversal ? 'Reversed: ' : ''}{h.reason ?? h.ruleName}</span>
                                    <span className={`font-bold ${h.points < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{h.points > 0 ? '+' : ''}{h.points}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {history && <Pager page={historyPage} pageSize={5} total={history.total} onPage={setHistoryPage} />}
                          </td></tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={page} pageSize={BOARD_PAGE_SIZE} total={board.total} onPage={p => { setPage(p); setOpen(null); }} />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Top performers">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Award className="w-4 h-4 text-amber-500" aria-hidden="true" /> Top performers</h3>
              {overview.topPerformers.length === 0 ? <p className="text-xs text-slate-500 mt-2">No points earned in this period yet.</p> : (
                <ol className="mt-2 space-y-1" data-testid="top-performers">
                  {overview.topPerformers.map((t, i) => (
                    <li key={t.profileId} className="flex justify-between gap-2 text-sm"><span>{i + 1}. {t.name} <span className="text-xs text-slate-500">({ROLE_LABEL[t.role]}, {t.department})</span></span><span className="font-bold">{number(t.points)}</span></li>
                  ))}
                </ol>
              )}
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Department performance">
              <h3 className="text-sm font-bold text-slate-900">Department performance</h3>
              {overview.departments.length === 0 ? <p className="text-xs text-slate-500 mt-2">No department to show.</p> : (
                <ul className="mt-2 space-y-1" data-testid="department-performance">
                  {overview.departments.map(d => (
                    <li key={d.departmentId} className="text-sm flex flex-wrap justify-between gap-x-3">
                      <span className="font-semibold text-slate-800">{d.department} <span className="text-xs font-normal text-slate-500">({d.employees} employees)</span></span>
                      <span className="text-xs text-slate-600">{number(d.points)} points · {number(d.calls)} calls · {number(d.demos)} demos · {number(d.conversions)} won</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Achievements">
            <h3 className="text-sm font-bold text-slate-900">Achievements</h3>
            <p className="text-xs text-slate-600 mt-1" data-testid="achievements">Today {overview.achievements.today} · This week {overview.achievements.week} · This month {overview.achievements.month}</p>
            <div className="mt-3 flex items-end gap-1 h-16" role="img" aria-label={`Achievements by day, the last ${dayBars.length} days`}>
              {dayBars.map(d => (
                <div key={d.day} className="flex-1 bg-emerald-200 rounded-t" style={{ height: `${Math.max(6, (d.achievements / barMax) * 100)}%` }} title={`${dayLabel(d.day)}: ${d.achievements}`} />
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-600" data-testid="notice-counts">Notices in this period: {overview.notices.sent} sent, {overview.notices.suppressed} held back, {overview.notices.unread} unread.</p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white" aria-label="Notice delivery">
            <button type="button" className="w-full flex items-center justify-between gap-2 px-4 py-3 text-sm font-bold text-slate-900" aria-expanded={showDeliveries} onClick={() => setShowDeliveries(v => !v)}>
              Notice delivery status {showDeliveries ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
            </button>
            {showDeliveries && (
              <div className="px-4 pb-4 space-y-3" data-testid="deliveries">
                <div className="flex flex-wrap gap-1" role="tablist" aria-label="Delivery status">
                  {DELIVERY_FILTERS.map(f => (
                    <button key={f.id} type="button" role="tab" aria-selected={deliveryStatus === f.id} onClick={() => { setDeliveryStatus(f.id); setDeliveryPage(1); }}
                      className={`h-9 px-3 rounded-xl text-xs font-bold border ${deliveryStatus === f.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'}`}>{f.label}</button>
                  ))}
                </div>
                <p className="text-xs text-slate-500">The last 7 days, with what happened to each push on the person&apos;s devices.</p>
                {deliveriesError && <ErrorBanner message={deliveriesError} onRetry={loadDeliveries} />}
                {!deliveriesError && !deliveries && <Loading label="Loading…" />}
                {deliveries && deliveries.items.length === 0 && <p className="text-xs text-slate-500">No notices in this period.</p>}
                {deliveries && deliveries.items.length > 0 && (
                  <ul className="divide-y divide-slate-100" aria-label="Notices">
                    {deliveries.items.map(d => (
                      <li key={d.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-800"><strong>{d.name}</strong> · {d.title ?? d.kind}</span>
                        <span className="flex items-center gap-2 text-slate-600">
                          <span className={`px-2 py-0.5 rounded-full font-semibold ${d.status === 'SENT' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                            {d.status === 'SENT' ? (d.readAt ? 'Sent · read' : 'Sent · unread') : `Held back: ${d.reason ? REASON_LABEL[d.reason] : ''}`}
                          </span>
                          {d.status === 'SENT' && d.push && <span data-testid="push-status" className="text-slate-500">{pushText(d.push)}</span>}
                          {when(d.occurredAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {deliveries && <Pager page={deliveryPage} pageSize={10} total={deliveries.total} onPage={setDeliveryPage} />}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
