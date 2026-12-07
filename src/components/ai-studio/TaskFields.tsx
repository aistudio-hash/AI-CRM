import React, { useState } from 'react';
import type { AiStudioComplexity, AiStudioTaskDetail } from '../../../shared/contracts';
import { AI_STUDIO_COMPLEXITIES, AI_STUDIO_TASK_TYPES, AI_STUDIO_TASK_TYPE_LABELS, aiStudioTaskDetailsSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { TECH_TEXT, taskFieldsFrom, taskFieldsPayload, type TaskFieldsDraft } from './taskFieldsDraft';

export { emptyTaskFields, newRequestId, taskFieldsPayload, type TaskFieldsDraft } from './taskFieldsDraft';

/**
 * Phase 2a (20270414000200): the task ID, the task type, the complexity, the estimate and the structured fields (business objective, acceptance
 * criteria, the technical sections). Shared by the assign form, the task window and its "Edit details" form. The database checks every value again.
 */

export const COMPLEXITY_LABELS: Record<AiStudioComplexity, string> = { SMALL: 'Small', MEDIUM: 'Medium', LARGE: 'Large', COMPLEX: 'Complex' };
/** The task's ID (CRM-0142), when its project has a code. */
export const TaskKey: React.FC<{ value?: string | null; className?: string }> = ({ value, className = '' }) =>
  value ? <span className={`inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 ${className}`} data-testid="task-key">{value}</span> : null;

/** The type, complexity and estimate (always shown), then "Details" and "Technical details", folded until opened. */
export const TaskFieldsEditor: React.FC<{ value: TaskFieldsDraft; onChange: (v: TaskFieldsDraft) => void; idPrefix: string; disabled?: boolean; open?: boolean }> = ({
  value, onChange, idPrefix, disabled, open = false
}) => {
  const set = <K extends keyof TaskFieldsDraft>(k: K, v: TaskFieldsDraft[K]) => onChange({ ...value, [k]: v });
  const setTech = (k: keyof TaskFieldsDraft['tech'], v: string) => onChange({ ...value, tech: { ...value.tech, [k]: v } });
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Task type" htmlFor={id('type')}>
          <select id={id('type')} className={fieldCls} value={value.taskType} onChange={e => set('taskType', e.target.value)}>
            <option value="">Not set</option>
            {AI_STUDIO_TASK_TYPES.map(t => <option key={t} value={t}>{AI_STUDIO_TASK_TYPE_LABELS[t]}</option>)}
          </select>
        </Field>
        <Field label="Complexity" htmlFor={id('complexity')}>
          <select id={id('complexity')} className={fieldCls} value={value.complexity} onChange={e => set('complexity', e.target.value)}>
            <option value="">Not set</option>
            {AI_STUDIO_COMPLEXITIES.map(c => <option key={c} value={c}>{COMPLEXITY_LABELS[c]}</option>)}
          </select>
        </Field>
        <Field label="Estimate (hours)" htmlFor={id('estimate')}>
          <input id={id('estimate')} className={fieldCls} type="number" inputMode="decimal" min={0.5} max={999} step={0.5} value={value.estimateHours} onChange={e => set('estimateHours', e.target.value)} />
        </Field>
      </div>
      <details className="rounded-lg border border-slate-200 p-3" open={open || undefined} data-testid={id('details')}>
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Details: business objective and acceptance criteria</summary>
        <div className="mt-3 space-y-3">
          <Field label="Business objective" htmlFor={id('objective')}>
            <textarea id={id('objective')} className={textareaCls} rows={2} maxLength={2000} value={value.businessObjective} onChange={e => set('businessObjective', e.target.value)} placeholder="Why this task matters" />
          </Field>
          <Field label="Acceptance criteria (one per line, up to 20)" htmlFor={id('criteria')}>
            <textarea id={id('criteria')} className={textareaCls} rows={3} value={value.acceptanceCriteria} onChange={e => set('acceptanceCriteria', e.target.value)} placeholder={'The form shows an error for a wrong password\nThe page works on a phone'} />
          </Field>
        </div>
      </details>
      <details className="rounded-lg border border-slate-200 p-3" open={open || undefined} data-testid={id('tech')}>
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Technical details (optional)</summary>
        <div className="mt-3 space-y-3">
          {TECH_TEXT.map(({ key, label }) => (
            <Field key={key} label={label} htmlFor={id(key)}>
              <textarea id={id(key)} className={textareaCls} rows={2} maxLength={4000} value={value.tech[key]} onChange={e => setTech(key, e.target.value)} />
            </Field>
          ))}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Repository link" htmlFor={id('repo')}><input id={id('repo')} className={fieldCls} value={value.tech.repositoryUrl} placeholder="https://..." onChange={e => setTech('repositoryUrl', e.target.value)} /></Field>
            <Field label="Branch" htmlFor={id('branch')}><input id={id('branch')} className={fieldCls} value={value.tech.branch} placeholder="feature/login" onChange={e => setTech('branch', e.target.value)} /></Field>
          </div>
          <Field label="Pull request links (one per line)" htmlFor={id('prs')}><textarea id={id('prs')} className={textareaCls} rows={2} value={value.tech.pullRequestLinks} onChange={e => setTech('pullRequestLinks', e.target.value)} /></Field>
          <Field label="Documentation links (one per line)" htmlFor={id('docs')}><textarea id={id('docs')} className={textareaCls} rows={2} value={value.tech.documentationLinks} onChange={e => setTech('documentationLinks', e.target.value)} /></Field>
        </div>
      </details>
    </fieldset>
  );
};

const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="text-xs font-semibold text-slate-500 mb-1">{children}</div>;
const LinkList: React.FC<{ links?: string[] }> = ({ links }) =>
  links && links.length ? <ul className="space-y-0.5">{links.map(l => <li key={l}><a href={l} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline break-all">{l}</a></li>)}</ul> : null;

/** The fields in the task window (nothing when the task has none, or the database has not run 20270414000200). */
export const TaskFieldsView: React.FC<{ task: AiStudioTaskDetail }> = ({ task }) => {
  const tech = task.tech ?? {};
  const criteria = task.acceptanceCriteria ?? [];
  const hasTop = task.taskType || task.complexity || task.estimateHours != null;
  const techText = TECH_TEXT.filter(({ key }) => tech[key]);
  if (!hasTop && !task.businessObjective && !criteria.length && !techText.length && !tech.repositoryUrl && !tech.branch && !tech.pullRequestLinks?.length && !tech.documentationLinks?.length) return null;
  return (
    <div className="space-y-4" data-testid="task-fields">
      {hasTop ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <div><Label>Task type</Label><div className="text-slate-800">{task.taskType ? AI_STUDIO_TASK_TYPE_LABELS[task.taskType] : '-'}</div></div>
          <div><Label>Complexity</Label><div className="text-slate-800">{task.complexity ? COMPLEXITY_LABELS[task.complexity] : '-'}</div></div>
          <div><Label>Estimate</Label><div className="text-slate-800">{task.estimateHours != null ? `${task.estimateHours} h` : '-'}</div></div>
        </div>
      ) : null}
      {task.businessObjective && <div><Label>Business objective</Label><p className="text-sm text-slate-700 whitespace-pre-wrap">{task.businessObjective}</p></div>}
      {criteria.length > 0 && (
        <div><Label>Acceptance criteria</Label><ul className="list-disc pl-5 space-y-0.5 text-sm text-slate-700">{criteria.map((c, i) => <li key={i}>{c.text}</li>)}</ul></div>
      )}
      {techText.map(({ key, label }) => <div key={key}><Label>{label}</Label><p className="text-sm text-slate-700 whitespace-pre-wrap">{tech[key]}</p></div>)}
      {(tech.repositoryUrl || tech.branch) && (
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          {tech.repositoryUrl && <div><Label>Repository</Label><LinkList links={[tech.repositoryUrl]} /></div>}
          {tech.branch && <div><Label>Branch</Label><code className="text-xs bg-slate-100 rounded px-1.5 py-0.5">{tech.branch}</code></div>}
        </div>
      )}
      {tech.pullRequestLinks?.length ? <div><Label>Pull requests</Label><LinkList links={tech.pullRequestLinks} /></div> : null}
      {tech.documentationLinks?.length ? <div><Label>Documentation</Label><LinkList links={tech.documentationLinks} /></div> : null}
    </div>
  );
};

/** "Edit details" in the task window: the whole set is sent with the version the window loaded (someone else's change is not overwritten). */
export const TaskDetailsForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [draft, setDraft] = useState<TaskFieldsDraft>(() => taskFieldsFrom(task));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskDetailsSchema.safeParse({ ...taskFieldsPayload(draft), expectedVersion: task.version });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.saveTaskDetails(task.id, parsed.data);
      onDone();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4" data-testid="task-details-form">
      <h3 className="text-sm font-extrabold text-slate-900">Edit details</h3>
      <TaskFieldsEditor value={draft} onChange={setDraft} idPrefix="ai-td" disabled={saving} open />
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save details'}</button>
      </div>
    </form>
  );
};
