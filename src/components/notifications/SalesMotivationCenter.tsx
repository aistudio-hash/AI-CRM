import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCheck, ChevronDown, ChevronUp, Flame, Target, Trophy } from 'lucide-react';
import type { Paginated, SalesMotivationMe, SalesMotivationNotice, SalesMotivationPointRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesMotivationApi } from '../../lib/api/endpoints';
import { useNotifications } from '../../context/NotificationContext';
import { fullTime } from '../../lib/notifications/notificationCategory';
import { Empty, ErrorBanner, Loading, Pager } from '../support-member/SupportParts';

export const MOTIVATION_PAGE_SIZE = 5;

type Filter = 'ALL' | 'UNREAD' | 'ACHIEVEMENT' | 'TARGET' | 'REMINDER';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: 'All' }, { id: 'UNREAD', label: 'Unread' }, { id: 'ACHIEVEMENT', label: 'Achievements' }, { id: 'TARGET', label: 'Targets' }, { id: 'REMINDER', label: 'Reminders' }
];
const KIND_STYLE: Record<string, string> = {
  ACHIEVEMENT: 'bg-emerald-100 text-emerald-700', TARGET: 'bg-blue-100 text-blue-700', REMINDER: 'bg-amber-100 text-amber-700'
};
const KIND_LABEL: Record<string, string> = { ACHIEVEMENT: 'Achievement', TARGET: 'Target', REMINDER: 'Reminder' };

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
const number = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);

/**
 * Sales Motivation for the Notification Center of a Telecaller, a Business Associate or a Sales Executive: the points they earned, their progress against
 * today's and this month's targets, and their motivation notices with the Achievements / Targets / Reminders filters. It shows nothing to anybody else, nothing
 * while the Super Admin has the system off, and nothing before the migration is run (the API then answers "not eligible"). Everything is about the signed-in person.
 */
export const SalesMotivationCenter: React.FC = () => {
  const { notifications } = useNotifications();
  const [me, setMe] = useState<SalesMotivationMe | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<SalesMotivationNotice> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPoints, setShowPoints] = useState(false);
  const [pointsPage, setPointsPage] = useState(1);
  const [points, setPoints] = useState<Paginated<SalesMotivationPointRow> | null>(null);
  const seq = useRef(0);
  const eligible = !!me?.eligible && !!me.enabled;

  const loadMe = useCallback(() => {
    salesMotivationApi.me().then(setMe, () => setMe(null));
  }, []);
  useEffect(loadMe, [loadMe, notifications]);

  const loadNotices = useCallback(() => {
    if (!eligible) return;
    const n = ++seq.current;
    salesMotivationApi.notices({ filter, page, pageSize: MOTIVATION_PAGE_SIZE }).then(
      r => {
        if (n !== seq.current) return;
        if (r.items.length === 0 && page > 1) return setPage(Math.max(1, Math.ceil(r.total / MOTIVATION_PAGE_SIZE)));
        setData(r);
        setError(null);
      },
      e => n === seq.current && setError(errorMessage(e))
    );
  }, [eligible, filter, page]);
  useEffect(loadNotices, [loadNotices, notifications]);
  useEffect(() => setPage(1), [filter]);

  useEffect(() => {
    if (!eligible || !showPoints) return;
    let live = true;
    salesMotivationApi.points({ page: pointsPage, pageSize: MOTIVATION_PAGE_SIZE }).then(r => live && setPoints(r), e => live && setError(errorMessage(e)));
    return () => { live = false; };
  }, [eligible, showPoints, pointsPage, me?.points?.total]);

  const read = (n: SalesMotivationNotice) => {
    if (n.readAt) return;
    setData(d => (d ? { ...d, items: d.items.map(i => (i.id === n.id ? { ...i, readAt: new Date().toISOString() } : i)) } : d));
    salesMotivationApi.markRead(n.id).then(() => { loadMe(); if (filter === 'UNREAD') loadNotices(); }, e => setError(errorMessage(e)));
  };
  const readAll = () => {
    salesMotivationApi.markAllRead().then(() => { loadMe(); loadNotices(); }, e => setError(errorMessage(e)));
  };

  if (!eligible || !me) return null;
  const unread = me.unread?.all ?? 0;
  const tabCount = (f: Filter): number | null =>
    f === 'UNREAD' ? unread : f === 'ACHIEVEMENT' ? me.unread?.achievements ?? 0 : f === 'TARGET' ? me.unread?.targets ?? 0 : f === 'REMINDER' ? me.unread?.reminders ?? 0 : null;

  return (
    <section aria-label="Sales motivation" data-testid="sales-motivation" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2"><Flame className="w-4 h-4 text-orange-500" aria-hidden="true" /> Sales motivation</h2>
          <p className="text-xs text-slate-500">Your points and progress. Points are recognition only: they are not salary, wallet or incentive money.</p>
        </div>
        {unread > 0 && (
          <button type="button" onClick={readAll} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <CheckCheck className="w-4 h-4" aria-hidden="true" /> Mark motivation notices read
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="motivation-points">
        {([['Today', me.points?.today], ['This week', me.points?.week], ['This month', me.points?.month], ['Total', me.points?.total]] as const).map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1"><Trophy className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" /> {label}</div>
            <div className="text-xl font-extrabold text-slate-900 tabular-nums" data-testid={`points-${label.toLowerCase().replace(' ', '-')}`}>{number(value ?? 0)}</div>
            <div className="text-[10px] text-slate-400">points</div>
          </div>
        ))}
      </div>

      {(me.progress?.length ?? 0) > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="motivation-progress">
          {me.progress!.map(p => (
            <div key={p.metric} className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700 flex items-center gap-1.5"><Target className="w-3.5 h-3.5 text-blue-500" aria-hidden="true" /> {p.label}</span>
                <span className="text-slate-400">{p.period === 'TODAY' ? 'Today' : 'This month'}</span>
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                {number(p.current)}{p.target != null ? <span className="text-slate-400 font-medium"> / {number(p.target)}</span> : null}
              </div>
              {p.percent != null ? (
                <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-label={`${p.label}: ${p.percent}% of the target`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, p.percent)}>
                  <div className={`h-full rounded-full ${p.percent >= 100 ? 'bg-emerald-500' : p.percent >= 80 ? 'bg-blue-500' : 'bg-blue-400'}`} style={{ width: `${Math.min(100, p.percent)}%` }} />
                </div>
              ) : (
                <div className="mt-1 text-[11px] text-slate-400">No target set</div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter motivation notifications">
        {FILTERS.map(f => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold ${filter === f.id ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {f.label}{tabCount(f.id) ? ` (${tabCount(f.id)})` : ''}
          </button>
        ))}
      </div>
      {error && <ErrorBanner message={error} onRetry={loadNotices} />}
      {!data && !error ? (
        <Loading label="Loading motivation notifications..." />
      ) : data && data.items.length === 0 ? (
        <Empty title={filter === 'UNREAD' ? 'No unread motivation notifications' : 'Nothing here yet'} hint="Your achievements, target progress and reminders show up here." />
      ) : (
        data && (
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <ul className="divide-y divide-slate-100" aria-label="Motivation notifications">
              {data.items.map(n => (
                <li key={n.id}>
                  <button type="button" onClick={() => read(n)} aria-label={`${n.readAt ? '' : 'Unread: '}${n.title}`}
                    className={`w-full text-left px-5 py-3.5 flex gap-3 hover:bg-slate-50 ${n.readAt ? '' : 'bg-blue-50/40'}`}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className={`text-sm truncate ${n.readAt ? 'font-medium text-slate-700' : 'font-bold text-slate-900'}`}>{n.title}</span>
                        <time dateTime={n.createdAt} title={fullTime(n.createdAt)} className="text-[11px] text-slate-400 shrink-0">{when(n.createdAt)}</time>
                      </span>
                      <span className="block text-xs text-slate-500 mt-0.5">{n.body}</span>
                      <span className="flex items-center gap-1.5 mt-1.5">
                        {n.category && <span data-testid="motivation-kind" className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${KIND_STYLE[n.category] ?? 'bg-slate-100 text-slate-600'}`}>{KIND_LABEL[n.category] ?? n.category}</span>}
                        {n.points > 0 && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-semibold">+{n.points} points</span>}
                      </span>
                    </span>
                    {!n.readAt && <span className="mt-2 w-2 h-2 rounded-full bg-blue-600 shrink-0" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={data.page ?? page} pageSize={MOTIVATION_PAGE_SIZE} total={data.total} onPage={setPage} />
          </div>
        )
      )}

      <div>
        <button type="button" onClick={() => setShowPoints(v => !v)} aria-expanded={showPoints}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline">
          {showPoints ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />} Points history
        </button>
        {showPoints && (
          <div className="mt-2 bg-white rounded-2xl border border-slate-200/80 overflow-hidden" data-testid="points-history">
            {!points ? <Loading label="Loading points..." /> : points.items.length === 0 ? (
              <div className="px-5 py-4 text-xs text-slate-500">No points yet.</div>
            ) : (
              <>
                <ul className="divide-y divide-slate-100" aria-label="Points history">
                  {points.items.map(r => (
                    <li key={r.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0">
                        <span className="block font-semibold text-slate-800 truncate">{r.reversal ? 'Reversed: ' : ''}{r.ruleName ?? r.rule}</span>
                        <span className="block text-slate-500 truncate">{r.reason}</span>
                      </span>
                      <span className="text-right shrink-0">
                        <span className={`block font-bold tabular-nums ${r.points < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{r.points > 0 ? '+' : ''}{r.points}</span>
                        <span className="block text-[10px] text-slate-400">{new Date(`${r.day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <Pager page={points.page ?? pointsPage} pageSize={MOTIVATION_PAGE_SIZE} total={points.total} onPage={setPointsPage} />
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
