import React, { useCallback, useEffect, useState } from 'react';
import { GitPullRequest } from 'lucide-react';
import type { AiStudioReviewRound, AiStudioTaskReviews } from '../../../shared/contracts';
import { aiStudioReviewDecisionSchema, aiStudioReviewSubmitSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { DECISION_LABEL, DECISION_TONE, REVIEW_EMPTY, isReviews, linkNote, reviewBody, reviewStatus, roundTitle, type ReviewDraft } from './reviewText';
import { newRequestId } from './taskFieldsDraft';
import { dateTimeText } from './ui';
import { noActions } from './taskCancelText';

/**
 * Phase 5a (20270414001300): manual code review in the task window. The assignee submits the work as a round (what was done, the links
 * as typed: never checked against GitHub); a reviewer on the task or its approver decides the latest round. The database decides who may
 * do which (canSubmit, canDecide) and moves the task: approved goes on, changes requested or rejected goes back to development. Earlier
 * rounds stay readable and are marked as no longer counting. Before the migration the API answers null: nothing is shown.
 */

const Text: React.FC<{ label: string; value: string | null }> = ({ label, value }) => value ? (
  <div><dt className="text-[11px] font-semibold text-slate-500">{label}</dt><dd className="whitespace-pre-wrap break-words text-slate-700">{value}</dd></div>
) : null;

const Round: React.FC<{ r: AiStudioReviewRound }> = ({ r }) => (
  <li className={`rounded-lg border p-3 ${r.current ? 'border-slate-200' : 'border-slate-100 bg-slate-50/60 opacity-80'}`} data-testid="review-round" data-current={r.current}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-slate-800">{roundTitle(r)}</p>
      <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${DECISION_TONE[r.decision]}`} data-testid="review-decision">{DECISION_LABEL[r.decision]}</span>
    </div>
    <p className="mt-0.5 text-xs text-slate-500">Submitted by {r.submittedByName ?? 'someone'} · {dateTimeText(r.submittedAt)}</p>
    <dl className="mt-2 space-y-1.5 text-sm">
      <Text label="What was done" value={r.summary} />
      <Text label="Files and areas" value={r.filesSummary} />
      <Text label="Decisions" value={r.decisions} />
      <Text label="Known limitations" value={r.limitations} />
    </dl>
    {(r.repositoryUrl || r.branch || r.commitRef || r.prUrls.length > 0) && (
      <div className="mt-2 rounded-md bg-slate-50 p-2 text-xs" data-testid="review-links">
        <p className="mb-1 font-semibold text-slate-500">{linkNote(r)}</p>
        {r.repositoryUrl && <p className="break-all">Repository: <a href={r.repositoryUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{r.repositoryUrl}</a></p>}
        {r.branch && <p>Branch: <span className="font-mono">{r.branch}</span></p>}
        {r.commitRef && <p>Commit: <span className="font-mono">{r.commitRef}</span></p>}
        {r.prUrls.map(u => <p key={u} className="break-all">Pull request: <a href={u} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{u}</a></p>)}
      </div>
    )}
    {r.decision !== 'PENDING' && (
      <p className="mt-2 text-xs text-slate-600" data-testid="review-verdict">
        {DECISION_LABEL[r.decision]} by {r.reviewerName ?? 'the reviewer'} · {dateTimeText(r.decidedAt)}{r.comments ? <span className="mt-0.5 block whitespace-pre-wrap text-slate-700">{r.comments}</span> : null}
      </p>
    )}
  </li>
);

const SubmitForm: React.FC<{ reviews: AiStudioTaskReviews; onCancel: () => void; onDone: (v: AiStudioTaskReviews) => void }> = ({ reviews, onCancel, onDone }) => {
  const [draft, setDraft] = useState<ReviewDraft>(REVIEW_EMPTY);
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof ReviewDraft>(k: K, v: string) => setDraft(d => ({ ...d, [k]: v }));
  const save = async () => {
    const parsed = aiStudioReviewSubmitSchema.safeParse(reviewBody(draft, requestId, reviews.version));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the fields.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.submitReview(reviews.taskId, parsed.data);
      toast.success('The work is submitted for code review.');
      onDone(v);
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <form className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3" data-testid="review-submit-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <Field label="What was done" htmlFor="review-summary" required>
        <textarea id="review-summary" className={textareaCls} rows={3} maxLength={4000} value={draft.summary} onChange={e => set('summary', e.target.value)} disabled={saving} required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Repository link" htmlFor="review-repo">
          <input id="review-repo" type="url" className={fieldCls} maxLength={500} placeholder="https://…" value={draft.repositoryUrl} onChange={e => set('repositoryUrl', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Branch" htmlFor="review-branch">
          <input id="review-branch" className={fieldCls} maxLength={200} value={draft.branch} onChange={e => set('branch', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Commit" htmlFor="review-commit">
          <input id="review-commit" className={fieldCls} maxLength={100} value={draft.commitRef} onChange={e => set('commitRef', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Pull request links (one per line)" htmlFor="review-prs">
          <textarea id="review-prs" className={textareaCls} rows={2} value={draft.prUrls} onChange={e => set('prUrls', e.target.value)} disabled={saving} />
        </Field>
      </div>
      <Field label="Files and areas changed" htmlFor="review-files">
        <textarea id="review-files" className={textareaCls} rows={2} maxLength={4000} value={draft.filesSummary} onChange={e => set('filesSummary', e.target.value)} disabled={saving} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Decisions made" htmlFor="review-decisions">
          <textarea id="review-decisions" className={textareaCls} rows={2} maxLength={4000} value={draft.decisions} onChange={e => set('decisions', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Known limitations" htmlFor="review-limits">
          <textarea id="review-limits" className={textareaCls} rows={2} maxLength={4000} value={draft.limitations} onChange={e => set('limitations', e.target.value)} disabled={saving} />
        </Field>
      </div>
      <p className="text-xs text-slate-500">The links are shown as you typed them, marked as not verified. Nothing is read from GitHub.</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Submitting…' : 'Submit for review'}</button>
      </div>
    </form>
  );
};

const DecideForm: React.FC<{ reviews: AiStudioTaskReviews; round: AiStudioReviewRound; onDone: (v: AiStudioTaskReviews) => void }> = ({ reviews, round, onDone }) => {
  const [comments, setComments] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const decide = async (decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED') => {
    const parsed = aiStudioReviewDecisionSchema.safeParse({ decision, comments: comments.trim() || undefined, expectedVersion: reviews.version });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the comments.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.decideReview(round.id, parsed.data);
      toast.success(decision === 'APPROVED' ? `Round ${round.round} approved.` : `Round ${round.round}: ${DECISION_LABEL[decision].toLowerCase()}.`);
      onDone(v);
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3" data-testid="review-decide-form">
      <Field label={`Your review of round ${round.round}`} htmlFor="review-comments">
        <textarea id="review-comments" className={textareaCls} rows={3} maxLength={4000} value={comments} onChange={e => setComments(e.target.value)} disabled={saving}
          placeholder="Needed when you request changes or reject" />
      </Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('REJECTED')}>Reject</button>
        <button type="button" className={ghostBtn} disabled={saving} onClick={() => void decide('CHANGES_REQUESTED')}>Request changes</button>
        <button type="button" className={primaryBtn} disabled={saving} onClick={() => void decide('APPROVED')}>{saving ? 'Saving…' : 'Approve'}</button>
      </div>
    </div>
  );
};

export const TaskReview: React.FC<{ taskId: string; version: number | null; onChanged?: () => void; readOnly?: boolean }> = ({ taskId, version, onChanged, readOnly }) => {
  const [reviews, setReviews] = useState<AiStudioTaskReviews | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const load = useCallback(() => {
    let live = true;
    aiStudioApi.taskReviews(taskId).then(
      x => { if (live) { setReviews(isReviews(x) ? (readOnly ? noActions(x) : x) : null); setError(''); } },
      err => { if (live) setError(userMessage(err)); });
    return () => { live = false; };
  }, [taskId, readOnly]);
  // read again when the task changes (a move elsewhere in the window)
  useEffect(load, [load, version]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!reviews) return null;
  const status = reviewStatus(reviews);
  if (status === null) return null;
  const current = reviews.rounds.find(r => r.current) ?? null;
  const done = (v: AiStudioTaskReviews) => { setReviews(v); setSubmitting(false); onChanged?.(); };
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="task-review" aria-label="Code review">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><GitPullRequest className="h-3.5 w-3.5" aria-hidden /> Code review</h3>
      <p className="text-sm text-slate-700" data-testid="review-status">{status}</p>
      {reviews.canDecide && current && <DecideForm reviews={reviews} round={current} onDone={done} />}
      {reviews.canSubmit && !submitting && (
        <button type="button" className={primaryBtn} onClick={() => setSubmitting(true)} data-testid="review-submit">
          {reviews.rounds.length ? 'Submit a new round' : 'Submit for code review'}
        </button>
      )}
      {submitting && <SubmitForm reviews={reviews} onCancel={() => setSubmitting(false)} onDone={done} />}
      {reviews.rounds.length > 0 && <ol className="space-y-2">{reviews.rounds.map(r => <Round key={r.id} r={r} />)}</ol>}
    </section>
  );
};
