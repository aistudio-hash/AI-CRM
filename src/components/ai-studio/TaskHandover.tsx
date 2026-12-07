import React, { useMemo, useState } from 'react';
import { ClipboardCopy, Sparkles } from 'lucide-react';
import type { AiStudioTaskDetail } from '../../../shared/contracts';
import { aiStudioHandoverSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { emptyHandover, HANDOVER_FIELDS, handoverLines, handoverPayload, taskPrompt, type HandoverForm } from './handoverText';
import { newRequestId } from './taskFieldsDraft';

/**
 * Phase 10a (20270415002800, plan §25): for the people working on a task, a starting prompt for an AI coding agent (made here from the task,
 * editable, copied by the person: no AI service is called) and the handover at the end of a work session. The database checks again who may leave
 * one (private.ai_studio_can_work_on) and accepts only the handover's own fields.
 */

const sectionCls = 'space-y-2 rounded-lg border border-slate-200 p-3';
const smallBtn = 'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

export const TaskHandover: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  const [open, setOpen] = useState<'none' | 'prompt' | 'handover'>('none');
  if (!task.canWorkOn || task.status === 'COMPLETED' || task.status === 'CANCELLED') return null;
  return (
    <div className={sectionCls} data-testid="task-handover">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-500">Working with an AI agent</span>
        <button type="button" className={smallBtn} aria-expanded={open === 'prompt'} onClick={() => setOpen(open === 'prompt' ? 'none' : 'prompt')}>
          <Sparkles className="h-3 w-3" aria-hidden="true" /> Prompt from this task
        </button>
        <button type="button" className={smallBtn} aria-expanded={open === 'handover'} onClick={() => setOpen(open === 'handover' ? 'none' : 'handover')}>
          Leave a handover
        </button>
      </div>
      {open === 'prompt' && <PromptPanel task={task} />}
      {open === 'handover' && <HandoverFormView task={task} onCancel={() => setOpen('none')} onDone={() => { setOpen('none'); onChanged(); }} />}
    </div>
  );
};

const PromptPanel: React.FC<{ task: AiStudioTaskDetail }> = ({ task }) => {
  const initial = useMemo(() => taskPrompt(task), [task]);
  const [text, setText] = useState(initial);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Prompt copied');
    } catch {
      toast.error('Could not copy: select the text and copy it yourself.');
    }
  };
  return (
    <div className="space-y-2" data-testid="task-prompt">
      <p className="text-xs text-slate-500">
        Made from this task, here in your browser: nothing is sent to an AI service. Edit it, copy it into your tool, and review every change it makes.
        You stay responsible for what is merged.
      </p>
      <label htmlFor="ai-prompt-text" className="sr-only">Prompt for the AI agent</label>
      <textarea id="ai-prompt-text" className={`${textareaCls} font-mono text-xs`} rows={12} value={text} onChange={e => setText(e.target.value)} />
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={() => setText(initial)} disabled={text === initial}>Reset</button>
        <button type="button" className={primaryBtn} onClick={copy}><ClipboardCopy className="h-4 w-4" aria-hidden="true" /> Copy prompt</button>
      </div>
    </div>
  );
};

const HandoverFormView: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [form, setForm] = useState<HandoverForm>(emptyHandover);
  // one key per handover: a double click or a retry after a lost answer leaves it once
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof HandoverForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioHandoverSchema.safeParse(handoverPayload(form, requestId));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the handover.'); return; }
    setSaving(true);
    setError('');
    try {
      const r = await aiStudioApi.addHandover(task.id, parsed.data);
      toast.success(r.duplicate ? 'The handover was already saved' : 'Handover saved');
      setSaving(false);
      onDone();
      return;
    } catch (err) { setError(userMessage(err)); }
    setSaving(false);
  };
  return (
    <form onSubmit={submit} className="space-y-2" data-testid="task-handover-form">
      <p className="text-xs text-slate-500">What was done and what comes next, so the next person (or the next session) can carry on. Not the agent's private reasoning.</p>
      {HANDOVER_FIELDS.map(f => (
        <Field key={f.key} label={f.label} htmlFor={`ai-ho-${f.key}`}>
          {f.rows === 1
            ? <input id={`ai-ho-${f.key}`} className={fieldCls} maxLength={f.max} value={form[f.key]} onChange={set(f.key)} disabled={saving} />
            : <textarea id={`ai-ho-${f.key}`} className={textareaCls} rows={f.rows} maxLength={f.max} value={form[f.key]} onChange={set(f.key)} disabled={saving} />}
        </Field>
      ))}
      <Field label="Links, one per line (optional, at most 10)" htmlFor="ai-ho-links">
        <textarea id="ai-ho-links" className={textareaCls} rows={2} value={form.links} onChange={set('links')} disabled={saving} placeholder="https://…" />
      </Field>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save handover'}</button>
      </div>
    </form>
  );
};

/** Phase 10a: a handover's fields in the history (the summary is its note). Links are shown as text, not opened from here. */
export const HandoverDetails: React.FC<{ details?: Record<string, unknown> | null }> = ({ details }) => {
  const lines = handoverLines(details);
  if (!lines.length) return null;
  return (
    <dl className="mt-1 space-y-1 text-xs" data-testid="handover-details">
      {lines.map(l => (
        <div key={l.label}>
          <dt className="font-semibold text-slate-500">{l.label}</dt>
          <dd className="text-slate-700 whitespace-pre-wrap break-words">{l.text}</dd>
        </div>
      ))}
    </dl>
  );
};
