import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight, Search } from 'lucide-react';
import { localDateKey, type TaskNode } from '../../../lib/workTasks';
import { EmptyState, fmtDateTime, PriorityPill, STATUS_UI } from '../TaskParts';
import { useTaskWorkspace } from '../useTaskWorkspace';
import { ago } from '../taskView';
import {
  lastActivityAt, matchesOps, nodeOverdue, NO_OPS_FILTERS, OPS_SORT_LABEL, opsDepartments, peopleBelow, sortOps,
  type OpsDeadlineFilter, type OpsFilters, type OpsSort, type OpsStatusFilter
} from '../teamTaskView';
import { LoadingLine, fieldCls } from './headParts';
import { TaskTreeNode } from './TaskTreeNode';

const FN: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support', ALL: 'Whole department' };
const DEADLINES: [OpsDeadlineFilter, string][] = [['ALL', 'Any deadline'], ['OVERDUE', 'Overdue'], ['TODAY', 'Due today'], ['WEEK', 'Due in 7 days'], ['NONE', 'No due date']];
const STATUSES: [OpsStatusFilter, string][] = [['ALL', 'All statuses'], ['ASSIGNED', STATUS_UI.ASSIGNED.label], ['IN_PROGRESS', STATUS_UI.IN_PROGRESS.label], ['BLOCKED', STATUS_UI.BLOCKED.label],
  ['NOT_COMPLETED', STATUS_UI.NOT_COMPLETED.label], ['OVERDUE', 'Overdue']];

/**
 * "Tasks you assigned": the tasks the signed-in CEO gave out that are not completed, each with its chain (the list comes from operations_tasks_active, which returns
 * only what this person gave; a completed task is in the Completed tab). Search, filters and sorting work on what was loaded (at most 200 tasks). Clicking a card opens the task's full details and update history.
 */
export const OperationsTaskList: React.FC<{ tasks: TaskNode[] | null; onChanged: () => void }> = ({ tasks, onChanged }) => {
  const ws = useTaskWorkspace(onChanged);
  const [f, setF] = useState<OpsFilters>(NO_OPS_FILTERS);
  const [sort, setSort] = useState<OpsSort>('LATEST_UPDATE');
  const today = localDateKey();
  const set = <K extends keyof OpsFilters>(k: K, v: OpsFilters[K]) => setF(cur => ({ ...cur, [k]: v }));
  const departments = useMemo(() => opsDepartments(tasks ?? []), [tasks]);
  const shown = useMemo(() => sortOps((tasks ?? []).filter(t => matchesOps(t, f, today)), sort, today), [tasks, f, sort, today]);
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_OPS_FILTERS);
  const sel = `${fieldCls} h-10 text-[13px] font-medium`;

  return (
    <section aria-label="Tasks you assigned" className="space-y-3">
      <h2 className="text-lg font-extrabold text-slate-900">Tasks you assigned ({tasks?.length ?? 0})</h2>
      {tasks !== null && tasks.length > 0 && (
        <div className="space-y-2" role="search" aria-label="Find a task">
          <label className="relative block">
            <span className="sr-only">Search by employee name or task title</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input type="search" className={`${fieldCls} h-10 pl-9 text-[13px] font-medium`} placeholder="Search by employee name or task title" value={f.search}
              onChange={e => set('search', e.target.value)} data-testid="ops-search" />
          </label>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <select className={sel} aria-label="Status" value={f.status} onChange={e => set('status', e.target.value as OpsStatusFilter)} data-testid="ops-status">
              {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select className={sel} aria-label="Department" value={f.department} onChange={e => set('department', e.target.value)} data-testid="ops-department">
              <option value="ALL">All departments</option>
              {departments.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <select className={sel} aria-label="Priority" value={f.priority} onChange={e => set('priority', e.target.value as OpsFilters['priority'])} data-testid="ops-priority">
              <option value="ALL">Any priority</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
            </select>
            <select className={sel} aria-label="Deadline" value={f.deadline} onChange={e => set('deadline', e.target.value as OpsDeadlineFilter)} data-testid="ops-deadline">
              {DEADLINES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select className={sel} aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as OpsSort)} data-testid="ops-sort">
              {(Object.keys(OPS_SORT_LABEL) as OpsSort[]).map(k => <option key={k} value={k}>Sort: {OPS_SORT_LABEL[k]}</option>)}
            </select>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500" role="status" data-testid="ops-count">
            Showing {shown.length} of {tasks.length}
            {filtered && <button type="button" className="font-bold text-blue-700 hover:underline" onClick={() => setF(NO_OPS_FILTERS)}>Clear filters</button>}
          </p>
        </div>
      )}
      {tasks === null ? <LoadingLine /> : tasks.length === 0 ? <EmptyState title="No active tasks" hint="Tasks you give to Department Heads appear here with everyone they reached, until they are completed. Finished tasks are in the Completed tab." />
        : shown.length === 0 ? <EmptyState title="No task matches" hint="Change or clear the search and filters." /> : (
          shown.map(t => {
            const late = nodeOverdue(t, today);
            const last = lastActivityAt(t);
            const below = peopleBelow(t);
            return (
              <article key={t.id} {...ws.cardProps(t.id)} aria-label={`${t.title}, ${t.assignee.name}`}
                className="group cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <PriorityPill priority={t.priority} />
                  <span className="text-[11px] text-slate-500">{t.department}{t.function !== 'ALL' ? ` · ${FN[t.function]}` : ''}</span>
                  {late && <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-700" data-testid="ops-overdue"><AlertTriangle className="h-3 w-3" aria-hidden="true" /> Overdue</span>}
                  <span className="ml-auto inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-700 opacity-80 group-hover:opacity-100" aria-hidden="true">View details <ChevronRight className="h-3.5 w-3.5" /></span>
                </div>
                <ul><TaskTreeNode node={t} onOpen={ws.open} /></ul>
                <p className="mt-1 text-[11px] text-slate-400" data-testid="ops-last-activity">
                  Last activity {ago(last)} ({fmtDateTime(last)}){below ? ` · ${below} ${below === 1 ? 'person' : 'people'} below` : ''}
                </p>
              </article>
            );
          })
        )}
      {ws.node}
    </section>
  );
};
