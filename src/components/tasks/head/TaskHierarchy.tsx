import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { listenToTables } from '../../../lib/realtimeShared';
import { isActiveTask, localDateKey, WORK_TASKS_CHANGED_EVENT, workTasksApi, type DirectAssignee, type OperationsAssignee, type TaskNode, type TaskPriority, type WorkTask, type WorkTaskData } from '../../../lib/workTasks';
import { fmtDate, PriorityPill, StatusPill, UpdateForm, nameOf } from '../TaskParts';
import { Card, CardHead, fieldCls, primaryBtn, textareaCls } from './headParts';
import { TaskTreeNode } from './TaskTreeNode';
import { OperationsTaskList } from './OperationsTaskList';

export { TaskTreeNode };

const FN: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support', ALL: 'Whole department' };
/** The picker's options: Team Leads, then Team Members with their own Team Lead (so the head sees whose member they are skipping to). */
export const DirectOptions: React.FC<{ people: DirectAssignee[] }> = ({ people }) => {
  const leads = people.filter(p => p.role === 'TEAM_HEAD');
  const members = people.filter(p => p.role === 'TEAM_MEMBER');
  const where = (p: DirectAssignee) => [p.team, p.department].filter(Boolean).join(', ');
  return (
    <>
      {leads.length > 0 && (
        <optgroup label="Team leads">
          {leads.map(p => <option key={p.id} value={p.id}>{p.name}{where(p) ? ` - ${where(p)}` : ''}</option>)}
        </optgroup>
      )}
      {members.length > 0 && (
        <optgroup label="Team members (straight to them)">
          {members.map(p => <option key={p.id} value={p.id}>{p.name}{where(p) ? ` - ${where(p)}` : ''}{p.teamLead ? ` (team lead: ${p.teamLead})` : ' (no team lead)'}</option>)}
        </optgroup>
      )}
    </>
  );
};

/** The Operations Head's Assign page: a task goes to a Department Head of a department and function they manage; the list shows each task's chain. */
export const OperationsAssign: React.FC = () => {
  const [heads, setHeads] = useState<OperationsAssignee[] | null>(null);
  const [tasks, setTasks] = useState<TaskNode[] | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [dueDate, setDueDate] = useState(localDateKey());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // skip a level when a Department Head (or Team Lead) is away: a Team Lead or Team Member of the departments and functions this Operations Head
  // manages (task_direct_assignees, 20270114000100). null = the database is older: only Department Heads are offered.
  const [to, setTo] = useState<'HEAD' | 'DIRECT'>('HEAD');
  const [direct, setDirect] = useState<DirectAssignee[] | null>(null);
  const [pickDirect, setPickDirect] = useState('');

  const load = useCallback(() => {
    workTasksApi.directAssignees().then(setDirect, () => setDirect(null));
    workTasksApi.operationsAssignees().then(setHeads, e => setError(e instanceof Error ? e.message : String(e)));
    workTasksApi.operationsTasksActive().then(setTasks, e => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  // the list follows the employees' updates live: only the tasks are fetched again (the pickers do not change), a burst of changes makes one reload,
  // and an older answer never replaces a newer one
  const seq = useRef(0);
  const reloadTasks = useCallback(() => {
    const mine = ++seq.current;
    workTasksApi.operationsTasksActive().then(rows => { if (mine === seq.current) setTasks(rows); }, () => undefined);
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(reloadTasks, 300); };
    const stop = listenToTables(['work_tasks', 'work_task_updates'], refresh);
    window.addEventListener(WORK_TASKS_CHANGED_EVENT, refresh);
    return () => { clearTimeout(timer); stop(); window.removeEventListener(WORK_TASKS_CHANGED_EVENT, refresh); };
  }, [reloadTasks]);

  // one option per Department Head AND department/function (a head may be offered for two departments)
  const key = (h: OperationsAssignee) => `${h.id}|${h.departmentId}|${h.function}`;
  const chosen = heads?.find(h => key(h) === pick);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const person = to === 'DIRECT' ? direct?.find(d => d.id === pickDirect) : undefined;
    if ((to === 'HEAD' ? !chosen : !person) || !title.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      if (person) {
        await workTasksApi.assignDirect({ assigneeId: person.id, title: title.trim(), description, priority, dueDate });
        setNotice({ ok: true, text: `Task assigned to ${person.name}${person.team ? ` (${person.team})` : ''}.` });
      } else if (chosen) {
        await workTasksApi.assignToDepartmentHead({ assigneeId: chosen.id, departmentId: chosen.departmentId, fn: chosen.function, title: title.trim(), description, priority, dueDate });
        setNotice({ ok: true, text: `Task assigned to ${chosen.name} (${chosen.department}).` });
      }
      setTitle('');
      setDescription('');
      load();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not assign the task.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-slate-900">Assign</h1>
        <p className="mt-1.5 text-[15px] text-slate-600 max-w-2xl">Give a task to a Department Head, who passes it to their Team Leads, or straight to a Team Lead or Team Member when the person above them is away. Every level shows below.</p>
      </div>
      {error ? <p role="alert" className="p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">{error}</p> : null}
      <Card label="Assign a task">
        <form onSubmit={submit} aria-label="Assign a task">
          <CardHead title="New task" hint="The person is notified right away. Given straight to a Team Member, their own Team Lead is told too." />
          <div className="px-5 pb-5 space-y-4">
            {notice && <p role={notice.ok ? 'status' : 'alert'} className={`p-3 rounded-xl text-sm font-semibold ${notice.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{notice.text}</p>}
            {direct && (
              <div role="radiogroup" aria-label="Give the task to" className="flex flex-wrap gap-2">
                {([['HEAD', 'A Department Head'], ['DIRECT', 'A Team Lead or Team Member']] as const).map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={to === id} onClick={() => setTo(id)} data-testid={`oh-to-${id}`}
                    className={`h-10 px-4 rounded-xl border text-sm font-bold ${to === id ? 'bg-blue-50 text-blue-700 border-blue-300' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1.4fr_180px] gap-4">
              {to === 'DIRECT' && direct ? (
                <label className="block text-[13px] font-bold text-slate-700">
                  Team Lead or Team Member *
                  <select className={`${fieldCls} mt-1.5 font-medium`} value={pickDirect} onChange={e => setPickDirect(e.target.value)} required data-testid="oh-direct-assignee">
                    <option value="">Choose a Team Lead or Team Member</option>
                    <DirectOptions people={direct} />
                  </select>
                  {direct.length === 0 ? <span className="block mt-1 text-xs font-medium text-amber-700">No active Team Lead or Team Member in the departments you manage.</span> : null}
                </label>
              ) : (
                <label className="block text-[13px] font-bold text-slate-700">
                  Department Head *
                  <select className={`${fieldCls} mt-1.5 font-medium`} value={pick} onChange={e => setPick(e.target.value)} required data-testid="oh-assignee">
                    <option value="">Choose a Department Head</option>
                    {(heads ?? []).map(h => <option key={key(h)} value={key(h)}>{h.name} - {h.department} ({FN[h.function]})</option>)}
                  </select>
                  {heads && heads.length === 0 ? <span className="block mt-1 text-xs font-medium text-amber-700">No active Department Head in the departments you manage.</span> : null}
                </label>
              )}
              <label className="block text-[13px] font-bold text-slate-700">
                Task *
                <input className={`${fieldCls} mt-1.5 font-medium`} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required placeholder="e.g. Review all pending customer escalations" />
              </label>
              <label className="block text-[13px] font-bold text-slate-700">
                Due date
                <input type="date" className={`${fieldCls} mt-1.5 font-medium`} value={dueDate} min={localDateKey()} onChange={e => setDueDate(e.target.value)} />
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-end">
              <label className="block text-[13px] font-bold text-slate-700">
                Details (optional)
                <textarea className={`${textareaCls} mt-1.5 font-medium`} rows={2} maxLength={4000} value={description} onChange={e => setDescription(e.target.value)} />
              </label>
              <label className="block text-[13px] font-bold text-slate-700">
                Priority
                <select className={`${fieldCls} mt-1.5 font-medium`} value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}>
                  <option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={busy || (to === 'HEAD' ? !chosen : !pickDirect) || !title.trim()} className={primaryBtn}><Plus className="w-4 h-4" aria-hidden="true" /> {busy ? 'Assigning…' : to === 'HEAD' ? 'Assign to Department Head' : 'Assign task'}</button>
            </div>
          </div>
        </form>
      </Card>
      <OperationsTaskList tasks={tasks} onChanged={reloadTasks} />
    </div>
  );
};

/**
 * A Department Head's tasks from the Operations Head: pass each to one or more of their Team Leads (instructions and a due date), follow the chain,
 * and send their own update up.
 */
export const ReceivedTasks: React.FC<{ data: WorkTaskData; meId: string; leads: { id: string; fullName: string; teamId: string | null }[] }> = ({ data, meId, leads }) => {
  // tasks from the CEO that are not completed yet: a completed one is in the Completed tab
  const received = data.tasks.filter(t => t.assigneeId === meId && t.parentId === null && t.assignedBy !== meId && isActiveTask(t));
  if (!received.length) return null;
  return (
    <section aria-label="From the CEO" className="space-y-3" data-testid="received-tasks">
      <h2 className="text-lg font-extrabold text-slate-900">From the CEO ({received.length})</h2>
      {received.map(t => <ReceivedTask key={t.id} task={t} data={data} leads={leads} />)}
    </section>
  );
};

const ReceivedTask: React.FC<{ task: WorkTask; data: WorkTaskData; leads: { id: string; fullName: string; teamId: string | null }[] }> = ({ task, data, leads }) => {
  const [tree, setTree] = useState<TaskNode | null>(null);
  const [lead, setLead] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState(task.dueDate ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const children = data.tasks.filter(c => c.parentId === task.id);
  const loadTree = useCallback(() => { workTasksApi.hierarchy(task.id).then(setTree, () => setTree(null)); }, [task.id]);
  useEffect(loadTree, [loadTree, data.tasks.length]);
  const available = leads.filter(l => !children.some(c => c.assigneeId === l.id));

  const pass = async () => {
    if (!lead) return;
    setBusy(true);
    setNotice(null);
    try {
      await workTasksApi.delegateToTeamLead(task.id, lead, note, due || null);
      setNotice({ ok: true, text: `Passed to ${nameOf(data.directory, lead)}.` });
      setLead('');
      setNote('');
      await data.reload();
      loadTree();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not pass the task on.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3" aria-label={task.title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h3 className="text-[15px] font-extrabold text-slate-900">{task.title}</h3><PriorityPill priority={task.priority} /></div>
          <p className="text-[13px] text-slate-500 mt-1">From <strong className="text-slate-700">{nameOf(data.directory, task.assignedBy)}</strong>{task.dueDate ? ` · due ${fmtDate(task.dueDate)}` : ''}</p>
          {task.description ? <p className="text-[13px] text-slate-600 mt-1 whitespace-pre-line">{task.description}</p> : null}
        </div>
        <StatusPill status={task.status} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3 rounded-xl border border-slate-200 space-y-2">
          <div className="text-[13px] font-extrabold text-slate-900">Pass to a Team Lead</div>
          {notice && <p role={notice.ok ? 'status' : 'alert'} className={`text-xs font-semibold ${notice.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{notice.text}</p>}
          {available.length === 0 ? <p className="text-xs text-slate-500">{leads.length === 0 ? 'No active Team Lead in your department.' : 'Every Team Lead already has this task.'}</p> : (
            <>
              <select className={fieldCls} value={lead} onChange={e => setLead(e.target.value)} aria-label="Team Lead" data-testid="dh-pass-lead">
                <option value="">Choose a Team Lead</option>
                {available.map(l => <option key={l.id} value={l.id}>{l.fullName}{l.teamId ? ` - ${data.teams.find(x => x.id === l.teamId)?.name ?? 'Team'}` : ''}</option>)}
              </select>
              <textarea className={textareaCls} rows={2} maxLength={500} placeholder="Instructions (optional)" aria-label="Instructions" value={note} onChange={e => setNote(e.target.value)} />
              <label className="block text-xs font-semibold text-slate-600">Due date<input type="date" className={`${fieldCls} mt-1`} value={due} min={localDateKey()} onChange={e => setDue(e.target.value)} /></label>
              <button type="button" className={primaryBtn} disabled={busy || !lead} onClick={() => void pass()}>{busy ? 'Passing…' : 'Pass to Team Lead'}</button>
            </>
          )}
        </div>
        <div className="p-3 rounded-xl border border-slate-200">
          <UpdateForm task={task} sendTo={nameOf(data.directory, task.assignedBy)} onSubmit={async input => { await workTasksApi.submitUpdate(task.id, input); await data.reload(); }} />
        </div>
      </div>
      {tree && tree.children.length ? <ul aria-label="Who has it">{tree.children.map(c => <TaskTreeNode key={c.id} node={c} depth={1} />)}</ul> : null}
    </article>
  );
};
