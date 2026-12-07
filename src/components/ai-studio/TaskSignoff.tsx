import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CheckCircle2, Circle } from 'lucide-react';
import type { AiStudioSignoffRound, AiStudioTaskSignoff } from '../../../shared/contracts';
import { aiStudioCompletionDecisionSchema, aiStudioCompletionRequestSchema, aiStudioQaDecisionSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { DECISION_TONE } from './reviewText';
import {
  checksSummary, completionBody, completionDraft, completionMarksCriteria, criteriaMarks, decisionLabel, isSignoff, signoffRoundTitle, signoffStatus,
  type CompletionDraft
} from './signoffText';
import { newRequestId } from './taskFieldsDraft';
import { dateTimeText } from './ui';
import { noActions } from './taskCancelText';

/**
 * Phase 5d (20270414001600): the sign-off of a typed task in the task window. The definition of done for its type, item by item; the QA
 * decision (a QA reviewer on the task or its approver, in Testing); the completion request (the assignee, at the last stage) and its
 * approval (the approver). The database decides who may do which (canDecideQa, canRequest, canDecideCompletion) and refuses an approval
 * while something is missing; the screen shows its message. Before the migration the API answers null: nothing is shown.
 */

type Decision = 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';

const Criteria: React.FC<{ id: string; criteria: string[]; ticked: Set<number>; onChange: (s: Set<number>) => void; disabled: boolean }> =
  ({ id, criteria, ticked, onChange, disabled }) => (
    <fieldset className="space-y-1" data-testid={`${id}-criteria`}>
      <legend className="text-xs font-semibold text-slate-600">Acceptance criteria met</legend>
      {criteria.map((c, i) => (
        <label key={`${i}-${c}`} className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={ticked.has(i)} disabled={disabled}
            onChange={e => { const n = new Set(ticked); if (e.target.checked) n.add(i); else n.delete(i); onChange(n); }} />
          <span>{c}</span>
        </label>
      ))}
    </fieldset>
  );

const Checks: React.FC<{ s: AiStudioTaskSignoff }> = ({ s }) => (
  <div>
    <p className="text-xs font-semibold text-slate-500">Definition of done · {checksSummary(s.checks)}</p>
    <ul className="mt-1 space-y-1" data-testid="signoff-checks">
      {s.checks.map(c => (
        <li key={c.key} className="flex items-start gap-2 text-sm" data-testid="signoff-check" data-ok={c.ok}>
          {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />}
          <span><span className="font-medium text-slate-800">{c.label}</span><span className="sr-only">{c.ok ? ': met' : ': not met'}</span>
            <span className="block text-xs text-slate-500">{c.detail}</span></span>
        </li>
      ))}
    </ul>
  </div>
);

const QaForm: React.FC<{ s: AiStudioTaskSignoff; onDone: (v: AiStudioTaskSignoff) => void }> = ({ s, onDone }) => {
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [comments, setComments] = useState('');
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const decide = async (decision: Decision) => {
    const parsed = aiStudioQaDecisionSchema.safeParse({
      decision, comments: comments.trim() || undefined, criteria: s.criteria.length ? criteriaMarks(s.criteria, ticked) : undefined,
      expectedVersion: s.version, clientRequestId: `${requestId}-${decision.slice(0, 3)}`
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.decideQa(s.taskId, parsed.data);
      toast.success(decision === 'APPROVED' ? 'QA approved.' : decision === 'REJECTED' ? 'Returned to development.' : 'More testing asked for.');
      onDone(v);
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3" data-testid="qa-form">
      <p className="text-xs text-slate-600">Tests: {s.tests.settled} of {s.tests.required} required cases passed or not applicable · {s.tests.results} result{s.tests.results === 1 ? '' : 's'} recorded</p>
      {s.criteria.length > 0 && <Criteria id="qa" criteria={s.criteria} ticked={ticked} onChange={setTicked} disabled={saving} />}
      <Field label="QA remarks" htmlFor="qa-remarks">
        <textarea id="qa-remarks" className={textareaCls} rows={3} maxLength={4000} value={comments} onChange={e => setComments(e.target.value)} disabled={saving}
          placeholder="What failed, or what is still to test (needed unless you approve)" />
      </Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('REJECTED')}>Return to development</button>
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('CHANGES_REQUESTED')}>More testing</button>
        <button type="button" className={primaryBtn} disabled={saving} onClick={() => void decide('APPROVED')}>{saving ? 'Saving…' : 'Approve QA'}</button>
      </div>
    </div>
  );
};

const RequestForm: React.FC<{ s: AiStudioTaskSignoff; onCancel: () => void; onDone: (v: AiStudioTaskSignoff) => void }> = ({ s, onCancel, onDone }) => {
  const [draft, setDraft] = useState<CompletionDraft>(() => completionDraft(s));
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const marks = completionMarksCriteria(s, true);
  const set = <K extends keyof CompletionDraft>(k: K, v: CompletionDraft[K]) => setDraft(d => ({ ...d, [k]: v }));
  const save = async () => {
    const parsed = aiStudioCompletionRequestSchema.safeParse(completionBody(draft, requestId, s.version, marks ? criteriaMarks(s.criteria, ticked) : undefined));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.requestCompletion(s.taskId, parsed.data);
      toast.success(v.devStage === 'DONE' ? 'Done.' : 'Asked for the completion.');
      onDone(v);
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <form className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3" data-testid="completion-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <Field label="Implementation summary" htmlFor="completion-summary" required>
        <textarea id="completion-summary" className={textareaCls} rows={3} maxLength={4000} value={draft.summary} onChange={e => set('summary', e.target.value)} disabled={saving} required />
      </Field>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-slate-600">Was the documentation updated? <span className="text-rose-600">*</span></legend>
        <div className="flex gap-4 text-sm">
          {(['yes', 'no'] as const).map(v => (
            <label key={v} className="flex items-center gap-1.5">
              <input type="radio" name="completion-docs" value={v} checked={draft.documentationUpdated === v} onChange={() => set('documentationUpdated', v)} disabled={saving} />
              {v === 'yes' ? 'Yes' : 'No, or not needed'}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Known limitations" htmlFor="completion-limits" required>
        <input id="completion-limits" className={fieldCls} maxLength={4000} placeholder='Write "none" if there are none' value={draft.limitations}
          onChange={e => set('limitations', e.target.value)} disabled={saving} required />
      </Field>
      {marks && <Criteria id="completion" criteria={s.criteria} ticked={ticked} onChange={setTicked} disabled={saving} />}
      {!s.needsApproval && <p className="text-xs text-slate-500">This type needs no approver: the task is done as soon as the checks hold.</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Sending…' : s.needsApproval ? 'Ask for the completion' : 'Complete'}</button>
      </div>
    </form>
  );
};

const DecideForm: React.FC<{ s: AiStudioTaskSignoff; round: AiStudioSignoffRound; onDone: (v: AiStudioTaskSignoff) => void }> = ({ s, round, onDone }) => {
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [comments, setComments] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const marks = completionMarksCriteria(s, false);
  const decide = async (decision: Decision) => {
    const parsed = aiStudioCompletionDecisionSchema.safeParse({
      decision, comments: comments.trim() || undefined, criteria: marks ? criteriaMarks(s.criteria, ticked) : undefined, expectedVersion: s.version
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.decideCompletion(round.id, parsed.data);
      toast.success(decision === 'APPROVED' ? 'Signed off: the task is done.' : decision === 'REJECTED' ? 'Returned to development.' : 'Changes asked for.');
      onDone(v);
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3" data-testid="completion-decide-form">
      {marks && <Criteria id="decide" criteria={s.criteria} ticked={ticked} onChange={setTicked} disabled={saving} />}
      <Field label="Your sign-off" htmlFor="completion-comments">
        <textarea id="completion-comments" className={textareaCls} rows={2} maxLength={4000} value={comments} onChange={e => setComments(e.target.value)} disabled={saving}
          placeholder="Needed when you ask for changes or return it" />
      </Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('REJECTED')}>Return to development</button>
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('CHANGES_REQUESTED')}>Ask for changes</button>
        <button type="button" className={primaryBtn} disabled={saving} onClick={() => void decide('APPROVED')}>{saving ? 'Saving…' : 'Approve and complete'}</button>
      </div>
    </div>
  );
};

const Round: React.FC<{ r: AiStudioSignoffRound }> = ({ r }) => (
  <li className={`rounded-lg border p-3 text-sm ${r.current ? 'border-slate-200' : 'border-slate-100 bg-slate-50/60 opacity-80'}`} data-testid="signoff-round" data-kind={r.kind}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold text-slate-800">{signoffRoundTitle(r)}</p>
      <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${DECISION_TONE[r.decision]}`}>{decisionLabel(r)}</span>
    </div>
    <p className="mt-0.5 text-xs text-slate-500">{r.kind === 'QA' ? 'By' : 'Asked by'} {r.submittedByName ?? 'someone'} · {dateTimeText(r.submittedAt)}</p>
    {r.kind === 'COMPLETION' && (
      <dl className="mt-2 space-y-1">
        {r.summary && <div><dt className="text-[11px] font-semibold text-slate-500">Summary</dt><dd className="whitespace-pre-wrap break-words text-slate-700">{r.summary}</dd></div>}
        <div><dt className="text-[11px] font-semibold text-slate-500">Documentation</dt><dd className="text-slate-700">{r.documentationUpdated ? 'Updated' : 'Not updated or not needed'}</dd></div>
        {r.limitations && <div><dt className="text-[11px] font-semibold text-slate-500">Known limitations</dt><dd className="whitespace-pre-wrap break-words text-slate-700">{r.limitations}</dd></div>}
      </dl>
    )}
    {r.criteria.length > 0 && (
      <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
        {r.criteria.map((c, i) => <li key={`${i}-${c.text}`}>{c.met ? '✓' : '✗'} {c.text}<span className="sr-only">{c.met ? ' (met)' : ' (not met)'}</span></li>)}
      </ul>
    )}
    {r.kind === 'COMPLETION' && r.decision !== 'PENDING' && (
      <p className="mt-2 text-xs text-slate-600">{decisionLabel(r)}{r.reviewerName ? ` by ${r.reviewerName}` : ''} · {dateTimeText(r.decidedAt)}</p>
    )}
    {r.comments && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{r.comments}</p>}
  </li>
);

export const TaskSignoff: React.FC<{ taskId: string; version: number | null; onChanged?: () => void; readOnly?: boolean }> = ({ taskId, version, onChanged, readOnly }) => {
  const [s, setS] = useState<AiStudioTaskSignoff | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => {
    let live = true;
    aiStudioApi.taskSignoff(taskId).then(
      x => { if (live) { setS(isSignoff(x) ? (readOnly ? noActions(x) : x) : null); setError(''); } },
      err => { if (live) setError(userMessage(err)); });
    return () => { live = false; };
  }, [taskId, readOnly]);
  // read again when the task changes (a move, a review or a test result elsewhere in the window)
  useEffect(load, [load, version]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!s) return null;
  const pending = s.rounds.find(r => r.kind === 'COMPLETION' && r.current && r.decision === 'PENDING') ?? null;
  const done = (v: AiStudioTaskSignoff) => { setS(v); setAsking(false); onChanged?.(); };
  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="task-signoff" aria-label="Sign-off">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Sign-off</h3>
      <p className="text-sm text-slate-700" data-testid="signoff-status">{signoffStatus(s)}</p>
      <Checks s={s} />
      {s.canDecideQa && <QaForm s={s} onDone={done} />}
      {s.canDecideCompletion && pending && <DecideForm s={s} round={pending} onDone={done} />}
      {s.canRequest && !asking && (
        <button type="button" className={primaryBtn} onClick={() => setAsking(true)} data-testid="completion-ask">
          {!s.needsApproval ? 'Complete the task' : pending ? 'Ask again' : 'Ask for the completion'}
        </button>
      )}
      {asking && <RequestForm s={s} onCancel={() => setAsking(false)} onDone={done} />}
      {s.rounds.length > 0 && <ol className="space-y-2" aria-label="QA decisions and completion requests">{s.rounds.map(r => <Round key={r.id} r={r} />)}</ol>}
    </section>
  );
};
