import React, { useEffect, useState } from 'react';
import { Flag } from 'lucide-react';
import type { AiStudioTaskPlan } from '../../../shared/contracts';
import { aiStudioTaskPlanSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { fieldCls } from '../tasks/head/headParts';
import { MILESTONE_STATUS_LABEL, SPRINT_STATUS_LABEL } from './planText';
import { dateText } from './ui';
import { noActions } from './taskCancelText';

/**
 * Phase 4a (20270414000900): the task's milestone and sprint in the task window. Everyone who opens the task reads them; the planners
 * (the Managing Director, the Department Head, the project's lead) choose them here. The database answers null before the migration:
 * then nothing is shown. An unexpected answer shows nothing rather than breaking the window.
 */
export const TaskPlan: React.FC<{ taskId: string; onChanged?: () => void; readOnly?: boolean }> = ({ taskId, onChanged, readOnly }) => {
  const [plan, setPlan] = useState<AiStudioTaskPlan | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    aiStudioApi.taskPlan(taskId).then(
      x => { if (live) setPlan(x && typeof x === 'object' && 'canPlan' in x && Array.isArray(x.milestones) && Array.isArray(x.sprints) ? (readOnly ? noActions(x) : x) : null); },
      () => { if (live) setPlan(null); });
    return () => { live = false; };
  }, [taskId, readOnly]);
  if (!plan || (!plan.canPlan && !plan.milestone && !plan.sprint)) return null;
  const save = async (change: { milestoneId?: string | null; sprintId?: string | null }) => {
    const parsed = aiStudioTaskPlanSchema.safeParse(change);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the choice.'); return; }
    setSaving(true);
    setError('');
    try {
      setPlan(await aiStudioApi.setTaskPlan(taskId, parsed.data));
      toast.success('The plan is saved.');
      onChanged?.();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  // a milestone or sprint the task is in stays a choice even when it no longer is open
  const milestones = plan.milestone && !plan.milestones.some(m => m.id === plan.milestone?.id) ? [{ ...plan.milestone }, ...plan.milestones] : plan.milestones;
  const sprints = plan.sprint && !plan.sprints.some(s => s.id === plan.sprint?.id) ? [{ ...plan.sprint }, ...plan.sprints] : plan.sprints;
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="task-plan" aria-label="Milestone and sprint">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Flag className="w-3.5 h-3.5" aria-hidden /> Plan</h3>
      {plan.canPlan ? (
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Milestone
            <select className={`${fieldCls} mt-1`} value={plan.milestone?.id ?? ''} disabled={saving}
              onChange={e => void save({ milestoneId: e.target.value || null })} data-testid="task-plan-milestone">
              <option value="">No milestone</option>
              {milestones.map(m => <option key={m.id} value={m.id}>{m.title}{m.targetDate ? ` (by ${dateText(m.targetDate)})` : ''}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Sprint
            <select className={`${fieldCls} mt-1`} value={plan.sprint?.id ?? ''} disabled={saving}
              onChange={e => void save({ sprintId: e.target.value || null })} data-testid="task-plan-sprint">
              <option value="">No sprint</option>
              {sprints.map(s => <option key={s.id} value={s.id}>{s.name} · {SPRINT_STATUS_LABEL[s.status] ?? s.status}</option>)}
            </select>
          </label>
        </div>
      ) : (
        <dl className="grid sm:grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-slate-500">Milestone</dt><dd className="text-slate-800">{plan.milestone
            ? `${plan.milestone.title}${plan.milestone.status !== 'OPEN' ? ` (${MILESTONE_STATUS_LABEL[plan.milestone.status].toLowerCase()})` : ''}` : 'None'}</dd></div>
          <div><dt className="text-xs text-slate-500">Sprint</dt><dd className="text-slate-800">{plan.sprint
            ? `${plan.sprint.name} · ${dateText(plan.sprint.startDate)} to ${dateText(plan.sprint.endDate)}` : 'None'}</dd></div>
        </dl>
      )}
      {plan.carriedOverFrom && <p className="text-xs text-amber-700">Carried over from {plan.carriedOverFrom}.</p>}
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    </section>
  );
};
