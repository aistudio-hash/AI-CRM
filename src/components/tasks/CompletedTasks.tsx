import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { CompletedTasksPage } from '../../../shared/contracts';
import { listenToTables } from '../../lib/realtimeShared';
import { WORK_TASKS_CHANGED_EVENT, workTasksApi, type CompletedTasksQueryParams, type TaskPriority } from '../../lib/workTasks';
import { EmptyState, fmtDate, fmtDateTime, PriorityPill, ProgressBar, StatusPill } from './TaskParts';
import { useTaskWorkspace } from './useTaskWorkspace';
import { fieldCls, LoadingLine } from './head/headParts';

const PAGE_SIZE = 10;
const PRIORITIES: [TaskPriority | '', string][] = [['', 'Any priority'], ['URGENT', 'Urgent'], ['HIGH', 'High'], ['MEDIUM', 'Medium'], ['LOW', 'Low']];

interface Filters { search: string; department: string; priority: TaskPriority | ''; from: string; to: string; sort: 'LATEST' | 'OLDEST' }
const NO_FILTERS: Filters = { search: '', department: '', priority: '', from: '', to: '', sort: 'LATEST' };

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
    <dd className="mt-0.5 break-words text-[13px] text-slate-800">{children}</dd>
  </div>
);

/**
 * The Completed tasks of a manager (Department Head, CEO, Team Lead): every task that is genuinely Completed and that the signed-in person may already read,
 * read from the database one page at a time (GET /work-tasks/completed): the search, the filters, the sort and the pages are all done there. A task a
 * manager reopens goes back to the Active lists by itself; the list follows the work live, so a task someone has just completed appears without a refresh.
 * Clicking a task opens its full details: every progress update and the whole activity history.
 */
export const CompletedTasks: React.FC<{ title?: string; hint?: string }> = ({
  title = 'Completed',
  hint = 'Tasks that are finished. Open one to read its full history: every update, the completion and what was said about it.'
}) => {
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CompletedTasksPage | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  // typing in the search box asks the server once the person pauses
  useEffect(() => {
    const t = setTimeout(() => { setF(cur => (cur.search === search ? cur : { ...cur, search })); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(() => {
    const mine = ++seq.current;
    const q: CompletedTasksQueryParams = {
      search: f.search.trim() || undefined, department: f.department || undefined, priority: f.priority || undefined,
      from: f.from || undefined, to: f.to || undefined, sort: f.sort, page, pageSize: PAGE_SIZE
    };
    workTasksApi.completed(q).then(
      r => {
        if (mine !== seq.current) return; // an older answer never replaces a newer one
        setUnavailable(r === null);
        setData(r);
        setError('');
        setLoading(false);
      },
      e => {
        if (mine !== seq.current) return;
        setError(e instanceof Error ? e.message : 'Could not load the completed tasks.');
        setLoading(false);
      });
  }, [f, page]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  // follow the work live: one reload for a burst of changes
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
    const stop = listenToTables(['work_tasks', 'work_task_updates'], refresh);
    window.addEventListener(WORK_TASKS_CHANGED_EVENT, refresh);
    return () => { clearTimeout(timer); stop(); window.removeEventListener(WORK_TASKS_CHANGED_EVENT, refresh); };
  }, [load]);

  // the last task of the last page was reopened (or deleted): show the new last page instead of an empty one
  useEffect(() => { if (data && page > 1 && data.rows.length === 0) setPage(Math.max(1, Math.ceil(data.total / PAGE_SIZE))); }, [data, page]);

  const ws = useTaskWorkspace(load);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => { setF(cur => ({ ...cur, [k]: v })); setPage(1); };
  const filtered = JSON.stringify({ ...f, search: search.trim() }) !== JSON.stringify(NO_FILTERS);
  const clear = () => { setSearch(''); setF(NO_FILTERS); setPage(1); };
  const sel = `${fieldCls} h-10 text-[13px] font-medium`;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(total, page * PAGE_SIZE);

  return (
    <section aria-label="Completed tasks" className="space-y-4" data-testid="completed-tasks">
      <div>
        <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-slate-900">{title}{data && !unavailable ? ` (${total})` : ''}</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] text-slate-600">{hint}</p>
      </div>

      {unavailable ? (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" data-testid="completed-unavailable">
          The Completed list needs a database update that has not been applied yet. Ask an administrator to run the latest migrations. Completed tasks are not lost.
        </p>
      ) : (
        <>
          <div className="space-y-2" role="search" aria-label="Find a completed task">
            <label className="relative block">
              <span className="sr-only">Search by task title or employee name</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" className={`${fieldCls} h-10 pl-9 text-[13px] font-medium`} placeholder="Search by task title or employee name" value={search}
                maxLength={100} onChange={e => setSearch(e.target.value)} data-testid="completed-search" />
            </label>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
              <select className={sel} aria-label="Department" value={f.department} onChange={e => set('department', e.target.value)} data-testid="completed-department">
                <option value="">All departments</option>
                {(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <select className={sel} aria-label="Priority" value={f.priority} onChange={e => set('priority', e.target.value as Filters['priority'])} data-testid="completed-priority">
                {PRIORITIES.map(([v, l]) => <option key={v || 'any'} value={v}>{l}</option>)}
              </select>
              <label className="block text-[11px] font-semibold text-slate-500">Completed from
                <input type="date" className={`${sel} mt-0.5`} value={f.from} max={f.to || undefined} onChange={e => set('from', e.target.value)} data-testid="completed-from" />
              </label>
              <label className="block text-[11px] font-semibold text-slate-500">Completed to
                <input type="date" className={`${sel} mt-0.5`} value={f.to} min={f.from || undefined} onChange={e => set('to', e.target.value)} data-testid="completed-to" />
              </label>
              <label className="block text-[11px] font-semibold text-slate-500">Sort
                <select className={`${sel} mt-0.5`} value={f.sort} onChange={e => set('sort', e.target.value as Filters['sort'])} data-testid="completed-sort">
                  <option value="LATEST">Latest completed</option>
                  <option value="OLDEST">Oldest completed</option>
                </select>
              </label>
            </div>
            <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500" role="status" data-testid="completed-count">
              {data ? `Showing ${first}-${last} of ${total}` : ''}
              {filtered && <button type="button" className="font-bold text-blue-700 hover:underline" onClick={clear} data-testid="completed-clear">Clear filters</button>}
            </p>
          </div>

          {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error} <button type="button" className="font-bold underline" onClick={load}>Try again</button></p>}
          {loading && !data ? <LoadingLine /> : data && data.rows.length === 0 ? (
            <EmptyState title={filtered ? 'No completed task matches' : 'No completed tasks yet'}
              hint={filtered ? 'Change or clear the search and filters.' : 'A task appears here as soon as the person it is assigned to marks it Completed.'} />
          ) : (
            <ul className="space-y-3">
              {(data?.rows ?? []).map(t => (
                <li key={t.id}>
                  <article {...ws.cardProps(t.id)} aria-label={`${t.title}, ${t.assigneeName ?? 'employee'}`} data-testid="completed-task"
                    className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <h3 className="min-w-0 break-words text-[15px] font-extrabold text-slate-900">{t.title}</h3>
                        <PriorityPill priority={t.priority} />
                      </div>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {t.reopenCount > 0 && <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700" data-testid="completed-reopened">Reopened {t.reopenCount}×</span>}
                        {t.completedLate && <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">Completed late</span>}
                        <StatusPill status="COMPLETED" />
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="Assigned employee">{t.assigneeName ?? '-'}</Field>
                      <Field label="Department">{t.department ?? '-'}{t.team ? ` · ${t.team}` : ''}</Field>
                      <Field label="Delegated by">{t.assignedByName ?? '-'}</Field>
                      <Field label="Original deadline">{t.dueDate ? fmtDate(t.dueDate) : 'No deadline'}</Field>
                      <Field label="Completed on"><span data-testid="completed-at">{fmtDateTime(t.completedAt)}</span></Field>
                      <Field label="Final progress">
                        <span className="flex items-center gap-2"><span className="min-w-0 flex-1"><ProgressBar value={t.progress} label={`Final progress of ${t.title}`} /></span><strong>{t.progress}%</strong></span>
                      </Field>
                    </dl>
                    <p className="mt-3 break-words rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
                      <strong>Completion remarks:</strong> {t.latestRemark || <span className="text-slate-500">No remarks were written.</span>}
                    </p>
                    <p className="mt-2 text-right text-[11px] font-bold text-blue-700" aria-hidden="true">View details and history</p>
                  </article>
                </li>
              ))}
            </ul>
          )}

          {data && total > PAGE_SIZE && (
            <nav className="flex items-center justify-between gap-3" aria-label="Completed tasks pages">
              <button type="button" className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} data-testid="completed-prev"><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous</button>
              <span className="text-xs text-slate-500" data-testid="completed-page">Page {page} of {pages}</span>
              <button type="button" className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                disabled={page >= pages} onClick={() => setPage(p => Math.min(pages, p + 1))} data-testid="completed-next">Next <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            </nav>
          )}
        </>
      )}
      {ws.node}
    </section>
  );
};

export default CompletedTasks;
