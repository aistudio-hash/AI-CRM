import React, { useState } from 'react';
import { Flag, Pencil, Play, Plus, Square } from 'lucide-react';
import type { AiStudioMilestone, AiStudioPlan, AiStudioPlanStats, AiStudioSprint } from '../../../shared/contracts';
import { aiStudioMilestoneSchema, aiStudioSprintCloseSchema, aiStudioSprintSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import {
  MILESTONE_STATUS_LABEL, PLAN_STATUS_CLASS, SPRINT_STATUS_LABEL, capacityText, daysBetween, estimateNote, nextSprintDates, planCounts, planProgress,
  sprintDatesText, sprintSummaryText, sprintTimeText
} from './planText';
import { ProgressBar, TaskStatusBadge, dateText, todayIso, useLoad } from './ui';

/**
 * Phase 4a (20270414000900): a project's milestones and sprints. Everyone who sees the project reads them; the Managing Director, the
 * Department Head and the project's lead plan (the database decides: `canPlan`). The tasks listed are only those the reader may open; the
 * others are counted. Before the migration the database has no plan: the panel says so and offers nothing.
 */
const Badge: React.FC<{ status: keyof typeof PLAN_STATUS_CLASS; label: string }> = ({ status, label }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PLAN_STATUS_CLASS[status]}`}>{label}</span>
);

const Stats: React.FC<{ stats: AiStudioPlanStats; name: string }> = ({ stats, name }) => {
  const [open, setOpen] = useState(false);
  const p = planProgress(stats);
  return (
    <div className="space-y-1.5">
      <ProgressBar value={p.value} label={`${name}: ${p.value}% complete ${p.basis === 'hours' ? 'by estimated hours' : 'by tasks'}`} />
      <p className="text-xs text-slate-600">{planCounts(stats)}</p>
      {estimateNote(stats) && <p className="text-xs text-slate-500">{estimateNote(stats)}</p>}
      {stats.items.length > 0 && (
        <>
          <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            {open ? 'Hide the tasks' : `Show the tasks (${stats.items.length})`}
          </button>
          {open && (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {stats.items.map(t => (
                <li key={t.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 text-sm ${t.cancelled ? 'opacity-60' : ''}`}>
                  {t.taskKey && <span className="font-mono text-xs font-semibold text-slate-500">{t.taskKey}</span>}
                  <span className={`min-w-0 flex-1 text-slate-800 ${t.cancelled ? 'line-through' : ''}`}>{t.title}</span>
                  <span className="text-xs text-slate-500">{t.assigneeName ?? ''}{t.dueDate ? ` · ${dateText(t.dueDate)}` : ''}</span>
                  {t.cancelled ? <span className="text-xs text-slate-500">Cancelled</span> : <TaskStatusBadge status={t.status} />}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

type MilestoneDraft = { title: string; description: string; targetDate: string; responsibleId: string; criteria: string; dependsOnId: string; position: string };
const MilestoneDialog: React.FC<{ plan: AiStudioPlan; milestone?: AiStudioMilestone; onClose: () => void; onSaved: () => void }> = ({ plan, milestone, onClose, onSaved }) => {
  const [d, setD] = useState<MilestoneDraft>({
    title: milestone?.title ?? '', description: milestone?.description ?? '', targetDate: milestone?.targetDate ?? '',
    responsibleId: milestone?.responsible?.id ?? '', criteria: milestone?.criteria ?? '', dependsOnId: milestone?.dependsOnId ?? '',
    position: String(milestone?.position ?? plan.milestones.length + 1)
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof MilestoneDraft, v: string) => setD(x => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioMilestoneSchema.safeParse({
      version: milestone?.version, title: d.title, description: d.description.trim() || null, targetDate: d.targetDate || null,
      responsibleId: d.responsibleId || null, criteria: d.criteria.trim() || null, dependsOnId: d.dependsOnId || null,
      position: d.position.trim() === '' ? undefined : Number(d.position)
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      if (milestone) await aiStudioApi.updateMilestone(milestone.id, parsed.data);
      else await aiStudioApi.createMilestone(plan.projectId, parsed.data);
      toast.success(milestone ? 'The milestone is saved.' : 'The milestone is added.');
      onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  const others = plan.milestones.filter(m => m.id !== milestone?.id && m.status !== 'CANCELLED');
  return (
    <Dialog title={milestone ? 'Edit milestone' : 'Add milestone'} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="milestone-form">
        <Field label="Title" htmlFor="ms-title" required><input id="ms-title" className={fieldCls} maxLength={200} value={d.title} onChange={e => set('title', e.target.value)} autoComplete="off" /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Target date (optional)" htmlFor="ms-target"><input id="ms-target" type="date" className={fieldCls} value={d.targetDate} onChange={e => set('targetDate', e.target.value)} /></Field>
          <Field label="Order" htmlFor="ms-pos"><input id="ms-pos" type="number" min={0} max={10000} step={1} className={fieldCls} value={d.position} onChange={e => set('position', e.target.value)} /></Field>
        </div>
        <Field label="Responsible (optional)" htmlFor="ms-resp">
          <select id="ms-resp" className={fieldCls} value={d.responsibleId} onChange={e => set('responsibleId', e.target.value)}>
            <option value="">Nobody yet</option>
            {plan.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Waits for (optional)" htmlFor="ms-dep">
          <select id="ms-dep" className={fieldCls} value={d.dependsOnId} onChange={e => set('dependsOnId', e.target.value)}>
            <option value="">No other milestone</option>
            {others.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </Field>
        <Field label="What done means (optional)" htmlFor="ms-criteria"><textarea id="ms-criteria" className={textareaCls} rows={3} maxLength={4000} value={d.criteria} onChange={e => set('criteria', e.target.value)} /></Field>
        <Field label="Description (optional)" htmlFor="ms-desc"><textarea id="ms-desc" className={textareaCls} rows={2} maxLength={4000} value={d.description} onChange={e => set('description', e.target.value)} /></Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save the milestone'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const MilestoneStatusDialog: React.FC<{ milestone: AiStudioMilestone; status: 'DONE' | 'CANCELLED' | 'OPEN'; onClose: () => void; onSaved: () => void }> = ({ milestone, status, onClose, onSaved }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const open = milestone.tasks.total - milestone.tasks.done;
  const waits = milestone.dependsOnStatus === 'OPEN';
  const needsReason = status === 'DONE' && (open > 0 || waits);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsReason && reason.trim().length < 10) { setError('Write why it is done anyway (at least 10 characters).'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.setMilestoneStatus(milestone.id, { status, version: milestone.version, reason: reason.trim() || null });
      toast.success(status === 'DONE' ? 'The milestone is done.' : status === 'OPEN' ? 'The milestone is open again.' : 'The milestone is cancelled.');
      onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  const title = status === 'DONE' ? 'Mark the milestone done' : status === 'OPEN' ? 'Reopen the milestone' : 'Cancel the milestone';
  return (
    <Dialog title={title} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="milestone-status-form">
        <p className="text-sm text-slate-700"><b>{milestone.title}</b></p>
        {needsReason && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="milestone-override">
            {open > 0 ? `${open} of its tasks ${open === 1 ? 'is' : 'are'} not finished. ` : ''}{waits ? `It waits for "${milestone.dependsOnTitle}", which is not done. ` : ''}
            Marking it done anyway is recorded with your reason.
          </p>
        )}
        {(needsReason || status !== 'DONE') && (
          <Field label={needsReason ? 'Why it is done anyway' : 'Note (optional)'} htmlFor="ms-reason" required={needsReason}>
            <textarea id="ms-reason" className={textareaCls} rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} />
          </Field>
        )}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Back</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : title}</button>
        </div>
      </form>
    </Dialog>
  );
};

type SprintDraft = { name: string; goal: string; startDate: string; endDate: string; capacityHours: string; retroNotes: string };
const SprintDialog: React.FC<{ plan: AiStudioPlan; sprint?: AiStudioSprint; onClose: () => void; onSaved: () => void }> = ({ plan, sprint, onClose, onSaved }) => {
  const suggested = nextSprintDates(plan.sprints, todayIso());
  const [d, setD] = useState<SprintDraft>({
    name: sprint?.name ?? `Sprint ${plan.sprints.length + 1}`, goal: sprint?.goal ?? '', startDate: sprint?.startDate ?? suggested.startDate,
    endDate: sprint?.endDate ?? suggested.endDate, capacityHours: sprint?.capacityHours == null ? '' : String(sprint.capacityHours), retroNotes: sprint?.retroNotes ?? ''
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const closed = sprint?.status === 'CLOSED';
  const set = (k: keyof SprintDraft, v: string) => setD(x => ({ ...x, [k]: v }));
  const length = daysBetween(d.startDate, d.endDate);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioSprintSchema.safeParse({
      version: sprint?.version, name: d.name, goal: d.goal.trim() || null, startDate: d.startDate, endDate: d.endDate,
      capacityHours: d.capacityHours.trim() === '' ? null : Number(d.capacityHours), retroNotes: d.retroNotes.trim() || null
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      if (sprint) await aiStudioApi.updateSprint(sprint.id, parsed.data);
      else await aiStudioApi.createSprint(plan.projectId, parsed.data);
      toast.success(sprint ? 'The sprint is saved.' : 'The sprint is added.');
      onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  return (
    <Dialog title={closed ? 'Retrospective notes' : sprint ? 'Edit sprint' : 'Add sprint'} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="sprint-form">
        {!closed && (
          <>
            <Field label="Name" htmlFor="sp-name" required><input id="sp-name" className={fieldCls} maxLength={120} value={d.name} onChange={e => set('name', e.target.value)} autoComplete="off" /></Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Starts" htmlFor="sp-start" required><input id="sp-start" type="date" className={fieldCls} value={d.startDate} onChange={e => set('startDate', e.target.value)} /></Field>
              <Field label="Ends" htmlFor="sp-end" required><input id="sp-end" type="date" className={fieldCls} value={d.endDate} onChange={e => set('endDate', e.target.value)} /></Field>
            </div>
            {length != null && length >= 0 && <p className="text-xs text-slate-500">{length + 1} days{length > 55 ? ': a sprint lasts at most 8 weeks.' : '.'}</p>}
            <Field label="Capacity in hours (optional)" htmlFor="sp-cap"><input id="sp-cap" type="number" min={0} max={20000} step={0.5} className={fieldCls} value={d.capacityHours} onChange={e => set('capacityHours', e.target.value)} /></Field>
            <Field label="Goal (optional)" htmlFor="sp-goal"><textarea id="sp-goal" className={textareaCls} rows={2} maxLength={2000} value={d.goal} onChange={e => set('goal', e.target.value)} /></Field>
          </>
        )}
        {(closed || sprint) && (
          <Field label="Retrospective notes (optional)" htmlFor="sp-retro"><textarea id="sp-retro" className={textareaCls} rows={3} maxLength={4000} value={d.retroNotes} onChange={e => set('retroNotes', e.target.value)} /></Field>
        )}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : closed ? 'Save the notes' : 'Save the sprint'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const CloseSprintDialog: React.FC<{ plan: AiStudioPlan; sprint: AiStudioSprint; onClose: () => void; onSaved: () => void }> = ({ plan, sprint, onClose, onSaved }) => {
  const next = plan.sprints.filter(s => s.status === 'PLANNED');
  const [nextId, setNextId] = useState(next[0]?.id ?? '');
  const [retro, setRetro] = useState(sprint.retroNotes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const unfinished = sprint.tasks.total - sprint.tasks.done;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioSprintCloseSchema.safeParse({ version: sprint.version, nextSprintId: nextId || null, retroNotes: retro.trim() || null });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.closeSprint(sprint.id, parsed.data);
      toast.success('The sprint is closed.');
      onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  return (
    <Dialog title={`Close ${sprint.name}`} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="sprint-close-form">
        <p className="text-sm text-slate-700">Its numbers are kept as they are now: {planCounts(sprint.tasks).toLowerCase()}.</p>
        {unfinished > 0 ? (
          <Field label={`The ${unfinished} unfinished task${unfinished === 1 ? '' : 's'} move to`} htmlFor="sp-next">
            <select id="sp-next" className={fieldCls} value={nextId} onChange={e => setNextId(e.target.value)}>
              {next.map(s => <option key={s.id} value={s.id}>{s.name} ({dateText(s.startDate)})</option>)}
              <option value="">No sprint (the backlog)</option>
            </select>
          </Field>
        ) : <p className="text-sm text-emerald-700">Every task of the sprint is finished.</p>}
        <Field label="Retrospective notes (optional)" htmlFor="sp-close-retro"><textarea id="sp-close-retro" className={textareaCls} rows={3} maxLength={4000} value={retro} onChange={e => setRetro(e.target.value)} /></Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Back</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Closing…' : 'Close the sprint'}</button>
        </div>
      </form>
    </Dialog>
  );
};

type Editing =
  | { kind: 'milestone'; milestone?: AiStudioMilestone }
  | { kind: 'milestone-status'; milestone: AiStudioMilestone; status: 'DONE' | 'CANCELLED' | 'OPEN' }
  | { kind: 'sprint'; sprint?: AiStudioSprint }
  | { kind: 'close'; sprint: AiStudioSprint };

export const ProjectPlan: React.FC<{ projectId: string; onClose?: () => void }> = ({ projectId, onClose }) => {
  const plan = useLoad<AiStudioPlan | null>(() => aiStudioApi.plan(projectId), [projectId]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const data = plan.data && Array.isArray(plan.data.milestones) && Array.isArray(plan.data.sprints) ? plan.data : null;
  const saved = () => { setEditing(null); plan.reload(); };
  const start = async (s: AiStudioSprint) => {
    setBusy(s.id);
    setError('');
    try { await aiStudioApi.startSprint(s.id, s.version); toast.success(`${s.name} is running.`); plan.reload(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(''); }
  };
  const can = !!data?.canPlan;
  return (
    <Card label="Milestones and sprints">
      <CardHead title={data ? `Plan · ${data.projectName}` : 'Plan'}
        hint={can ? 'Milestones, sprints and the tasks in them. Put a task in a milestone or a sprint from its window.' : 'The milestones and sprints of this project.'}
        right={(
          <div className="flex flex-wrap gap-2">
            {can && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'milestone' })}><Flag className="w-4 h-4" aria-hidden /> Add milestone</button>}
            {can && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'sprint' })}><Plus className="w-4 h-4" aria-hidden /> Add sprint</button>}
            {onClose && <button type="button" className={ghostBtn} onClick={onClose}>Hide the plan</button>}
          </div>
        )} />
      <div className="space-y-5 p-4" data-testid="project-plan">
        {plan.error && <ErrorBanner message={plan.error} onRetry={plan.reload} />}
        {error && <ErrorBanner message={error} />}
        {plan.loading && !plan.data && <Spinner label="Loading the plan…" />}
        {!plan.loading && !plan.error && !data && <p className="text-sm text-slate-500" data-testid="plan-unavailable">Milestones and sprints are not switched on yet.</p>}
        {data && (
          <>
            {data.unplanned > 0 && <p className="text-xs text-slate-500" data-testid="plan-unplanned">{data.unplanned} open task{data.unplanned === 1 ? ' is' : 's are'} in no sprint.</p>}
            <section className="space-y-3" aria-label="Sprints">
              <h3 className="text-sm font-bold text-slate-800">Sprints</h3>
              {data.sprints.length === 0 && <p className="text-sm text-slate-500">No sprint yet.{can ? ' Add one to plan the next two weeks.' : ''}</p>}
              {data.sprints.map(s => {
                const cap = capacityText(s.tasks.estimateHours, s.capacityHours);
                return (
                  <article key={s.id} className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="plan-sprint">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-bold text-slate-900">{s.name}</h4>
                      <Badge status={s.status} label={SPRINT_STATUS_LABEL[s.status]} />
                      <span className="text-xs text-slate-500">{sprintDatesText(s, dateText)}</span>
                      {sprintTimeText(s) && <span className={`text-xs font-semibold ${s.pastEnd ? 'text-rose-700' : 'text-slate-600'}`}>{sprintTimeText(s)}</span>}
                    </div>
                    {s.goal && <p className="text-sm text-slate-700">{s.goal}</p>}
                    {s.status === 'CLOSED' && s.summary
                      ? <p className="text-xs text-slate-600" data-testid="sprint-summary">{sprintSummaryText(s.summary)}</p>
                      : (
                        <>
                          <Stats stats={s.tasks} name={s.name} />
                          <p className={`text-xs ${cap.over ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>{cap.text}{cap.over ? ': more than the capacity' : ''}{s.carriedIn ? ` · ${s.carriedIn} carried in` : ''}</p>
                        </>
                      )}
                    {s.retroNotes && <p className="text-xs text-slate-600"><b>Retrospective:</b> {s.retroNotes}</p>}
                    {can && (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'sprint', sprint: s })}><Pencil className="w-4 h-4" aria-hidden /> {s.status === 'CLOSED' ? 'Notes' : 'Edit'}</button>
                        {s.status === 'PLANNED' && <button type="button" className={ghostBtn} disabled={!!busy || data.sprints.some(x => x.status === 'ACTIVE')}
                          title={data.sprints.some(x => x.status === 'ACTIVE') ? 'Close the running sprint first' : undefined} onClick={() => void start(s)}><Play className="w-4 h-4" aria-hidden /> {busy === s.id ? 'Starting…' : 'Start'}</button>}
                        {s.status === 'ACTIVE' && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'close', sprint: s })}><Square className="w-4 h-4" aria-hidden /> Close</button>}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
            <section className="space-y-3" aria-label="Milestones">
              <h3 className="text-sm font-bold text-slate-800">Milestones</h3>
              {data.milestones.length === 0 && <p className="text-sm text-slate-500">No milestone yet.</p>}
              {data.milestones.map(m => (
                <article key={m.id} className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="plan-milestone">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-bold text-slate-900">{m.title}</h4>
                    <Badge status={m.status} label={MILESTONE_STATUS_LABEL[m.status]} />
                    {m.targetDate && <span className={`text-xs ${m.late ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>{m.late ? 'Late · was due ' : 'By '}{dateText(m.targetDate)}</span>}
                  </div>
                  <p className="text-xs text-slate-600">
                    {m.responsible ? `Responsible: ${m.responsible.name}` : 'Nobody responsible yet'}
                    {m.dependsOnTitle ? ` · waits for ${m.dependsOnTitle}${m.dependsOnStatus === 'OPEN' ? ' (not done)' : ''}` : ''}
                  </p>
                  {m.criteria && <p className="text-sm text-slate-700"><b>Done means:</b> {m.criteria}</p>}
                  {m.status !== 'CANCELLED' && <Stats stats={m.tasks} name={m.title} />}
                  {m.status === 'DONE' && <p className="text-xs text-emerald-700">Done {dateText(m.doneAt)}{m.doneByName ? ` by ${m.doneByName}` : ''}{m.overrideReason ? `, with tasks open: ${m.overrideReason}` : ''}</p>}
                  {can && (
                    <div className="flex flex-wrap gap-2">
                      {m.status === 'OPEN' && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'milestone', milestone: m })}><Pencil className="w-4 h-4" aria-hidden /> Edit</button>}
                      {m.status === 'OPEN' && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'milestone-status', milestone: m, status: 'DONE' })}>Mark done</button>}
                      {m.status === 'OPEN' && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'milestone-status', milestone: m, status: 'CANCELLED' })}>Cancel</button>}
                      {m.status !== 'OPEN' && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'milestone-status', milestone: m, status: 'OPEN' })}>Reopen</button>}
                    </div>
                  )}
                </article>
              ))}
            </section>
          </>
        )}
      </div>
      {data && editing?.kind === 'milestone' && <MilestoneDialog plan={data} milestone={editing.milestone} onClose={() => setEditing(null)} onSaved={saved} />}
      {data && editing?.kind === 'milestone-status' && <MilestoneStatusDialog milestone={editing.milestone} status={editing.status} onClose={() => setEditing(null)} onSaved={saved} />}
      {data && editing?.kind === 'sprint' && <SprintDialog plan={data} sprint={editing.sprint} onClose={() => setEditing(null)} onSaved={saved} />}
      {data && editing?.kind === 'close' && <CloseSprintDialog plan={data} sprint={editing.sprint} onClose={() => setEditing(null)} onSaved={saved} />}
    </Card>
  );
};
