import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react';
import type { AiStudioAssignees, AiStudioDevStage, AiStudioNextStage, AiStudioTaskDetail, AiStudioTypeRule } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS, AI_STUDIO_TASK_TYPE_LABELS, aiStudioTaskReassignSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { newRequestId } from './taskFieldsDraft';
import { useLoad } from './ui';

/**
 * Phase 2b (20270414000300): the development stage of a task, the moves the caller may make (worked out by the database), reassigning, and the
 * rules per task type. Nothing here decides who may do what: the buttons are the database's answer, and every move is checked there again.
 */

const STAGE_STYLE: Record<AiStudioDevStage, string> = {
  BACKLOG: 'bg-slate-50 text-slate-600 border-slate-200', ASSIGNED: 'bg-slate-100 text-slate-700 border-slate-200',
  PLANNING: 'bg-indigo-50 text-indigo-700 border-indigo-200', IN_DEVELOPMENT: 'bg-blue-50 text-blue-700 border-blue-200',
  CODE_REVIEW: 'bg-violet-50 text-violet-700 border-violet-200', TESTING: 'bg-amber-50 text-amber-800 border-amber-200',
  READY_FOR_RELEASE: 'bg-teal-50 text-teal-700 border-teal-200', DEPLOYED: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  DONE: 'bg-emerald-50 text-emerald-700 border-emerald-200', CANCELLED: 'bg-rose-50 text-rose-700 border-rose-200'
};
export const stageLabel = (s: AiStudioDevStage | null | undefined) => (s ? AI_STUDIO_DEV_STAGE_LABELS[s] ?? s : '');
export const StageBadge: React.FC<{ stage?: AiStudioDevStage | null; className?: string }> = ({ stage, className = '' }) =>
  stage ? <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STAGE_STYLE[stage] ?? ''} ${className}`} data-testid="stage-badge">{stageLabel(stage)}</span> : null;

/** The type's stages in a row, the current one marked (a stage the type skips is not shown). */
export const StageTrack: React.FC<{ path: AiStudioDevStage[]; current: AiStudioDevStage }> = ({ path, current }) => {
  const at = path.indexOf(current);
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[11px]" aria-label="Development stages" data-testid="stage-track">
      {path.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          <span aria-current={s === current ? 'step' : undefined}
            className={`rounded-full px-2 py-0.5 font-semibold ${s === current ? 'bg-blue-600 text-white' : i < at ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
            {i < at ? <Check className="inline h-3 w-3 -mt-px mr-0.5" aria-hidden="true" /> : null}{stageLabel(s)}
          </span>
          {i < path.length - 1 ? <span className="text-slate-300" aria-hidden="true">›</span> : null}
        </li>
      ))}
    </ol>
  );
};

const moveText = (o: AiStudioNextStage) =>
  o.reopen ? 'Reopen' : o.back ? 'Send back to development' : o.stage === 'DONE' ? 'Complete' : `Move to ${stageLabel(o.stage)}`;

/** The moves the caller may make now. A move that needs a reason asks for it first. */
export const StageActions: React.FC<{ task: AiStudioTaskDetail; onDone: () => void }> = ({ task, onDone }) => {
  const [asking, setAsking] = useState<AiStudioNextStage | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // one key per attempt: a double click or a retry after a lost answer is answered once by the database
  const [requestId, setRequestId] = useState(newRequestId);
  const options = task.nextStages ?? [];
  if (!options.length) return null;
  const run = async (o: AiStudioNextStage, withNote?: string) => {
    if (o.needsNote && (withNote ?? '').trim().length < 3) { setError('Say why (at least 3 characters).'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.moveTask(task.id, { stage: o.stage, note: withNote?.trim() || undefined, expectedVersion: task.version, clientRequestId: requestId });
      toast.success(o.reopen ? 'Task reopened.' : o.stage === 'DONE' ? 'Task completed.' : `Moved to ${stageLabel(o.stage)}.`);
      setAsking(null);
      setNote('');
      setRequestId(newRequestId());
      onDone();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-2" data-testid="stage-actions">
      <div className="flex flex-wrap gap-2">
        {options.map(o => (
          <button key={`${o.stage}-${o.back}`} type="button" disabled={saving}
            className={o.back || o.reopen ? ghostBtn : primaryBtn}
            onClick={() => { setError(''); if (o.needsNote) setAsking(o); else void run(o); }}
            data-testid={`stage-move-${o.stage}`}>
            {o.reopen ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : o.back ? <ArrowLeft className="h-4 w-4" aria-hidden="true" /> : o.stage === 'DONE' ? <Check className="h-4 w-4" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            {moveText(o)}
          </button>
        ))}
      </div>
      {asking && (
        <form className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3" onSubmit={e => { e.preventDefault(); void run(asking, note); }}>
          <Field label={asking.reopen ? 'Why is it reopened?' : 'What needs to change?'} htmlFor="ai-stage-note" required>
            <textarea id="ai-stage-note" className={textareaCls} rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostBtn} onClick={() => { setAsking(null); setNote(''); }} disabled={saving}>Cancel</button>
            <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : moveText(asking)}</button>
          </div>
        </form>
      )}
      {error && <ErrorBanner message={error} />}
    </div>
  );
};

/** Reassign: the people the database offers for this project (the rules of giving a task), and a reason. */
export const ReassignForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const offered = useLoad<AiStudioAssignees>(() => aiStudioApi.assignees(task.projectId), [task.projectId]);
  const people = (offered.data?.people ?? []).filter(p => p.eligible && p.id !== task.assigneeId);
  const [assigneeId, setAssigneeId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskReassignSchema.safeParse({ assigneeId, reason, expectedVersion: task.version });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const done = await aiStudioApi.reassignTask(task.id, parsed.data);
      toast.success(`Reassigned to ${done.assigneeName}.`);
      onDone();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4" data-testid="reassign-form">
      <h3 className="text-sm font-extrabold text-slate-900">Reassign</h3>
      {offered.error && <ErrorBanner message={offered.error} onRetry={offered.reload} />}
      {offered.loading && !offered.data ? <Spinner label="Loading people…" /> : (
        <Field label="New assignee" htmlFor="ai-ra-who" required>
          <select id="ai-ra-who" className={fieldCls} value={assigneeId} onChange={e => setAssigneeId(e.target.value)} disabled={saving}>
            <option value="">{people.length ? 'Choose a person' : 'Nobody else can take this task'}</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.fullName} · {p.team}{p.assignmentType === 'CROSS_TEAM' ? ' (cross-team)' : ''}</option>)}
          </select>
        </Field>
      )}
      <Field label="Reason" htmlFor="ai-ra-reason" required>
        <textarea id="ai-ra-reason" className={textareaCls} rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} disabled={saving} />
      </Field>
      <p className="text-xs text-slate-500">{task.assigneeName} and the new assignee are told. The history stays with the task.</p>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving || !assigneeId}>{saving ? 'Reassigning…' : 'Reassign'}</button>
      </div>
    </form>
  );
};

/** The rules per task type: what each type goes through. The Managing Director changes them; others read them. Hidden on an older database. */
export const TypeRulesCard: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const rules = useLoad<AiStudioTypeRule[] | null>(() => aiStudioApi.typeRules(), []);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  if (rules.data === null && !rules.error) return null;
  const toggle = async (r: AiStudioTypeRule, key: 'needsReview' | 'needsQa' | 'needsRelease' | 'needsApproval') => {
    setSaving(`${r.taskType}-${key}`);
    setError('');
    try {
      await aiStudioApi.saveTypeRule(r.taskType, { [key]: !r[key] });
      rules.reload();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(''); }
  };
  const cols: { key: 'needsReview' | 'needsQa' | 'needsRelease' | 'needsApproval'; label: string }[] = [
    { key: 'needsReview', label: 'Code review' }, { key: 'needsQa', label: 'Testing' }, { key: 'needsRelease', label: 'Release' }, { key: 'needsApproval', label: 'Approver completes' }
  ];
  return (
    <Card label="Stages per task type">
      <CardHead title="Stages per task type" hint={canEdit ? 'What each type of task goes through. A change applies to the next move of every task of that type.' : 'What each type of task goes through (set by the Managing Director).'} />
      {rules.error && <div className="p-4"><ErrorBanner message={rules.error} onRetry={rules.reload} /></div>}
      {error && <div className="px-4 pt-3"><ErrorBanner message={error} /></div>}
      {rules.loading && !rules.data && <Spinner label="Loading the rules…" />}
      {rules.data && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-[12px] uppercase tracking-[0.04em] text-slate-500">
              <th className="px-4 py-2">Type</th>{cols.map(c => <th key={c.key} className="px-4 py-2">{c.label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rules.data.map(r => (
                <tr key={r.taskType}>
                  <td className="px-4 py-2 font-semibold text-slate-800">{AI_STUDIO_TASK_TYPE_LABELS[r.taskType] ?? r.taskType}</td>
                  {cols.map(c => (
                    <td key={c.key} className="px-4 py-2">
                      <input type="checkbox" checked={r[c.key]} disabled={!canEdit || !!saving} onChange={() => void toggle(r, c.key)}
                        aria-label={`${AI_STUDIO_TASK_TYPE_LABELS[r.taskType] ?? r.taskType}: ${c.label}`} className="h-4 w-4" />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};
