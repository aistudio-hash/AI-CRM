import React, { useMemo, useState } from 'react';
import {
  AI_STUDIO_SCORECARD_KEYS, type AiStudioPerson, type AiStudioRole, type AiStudioScorecardKey, type AiStudioScorecardPolicies, type AiStudioScorecardPolicy,
  type AiStudioScorecardPreview
} from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { dateTimeText, todayIso, useLoad } from './ui';
import { summaryPeriodError } from './workSummaryText';
import { draftError, evidenceText, scoreDelta, scoreText, weightsForm, weightsTotal } from './scorecardText';

/**
 * Phase 8b (20270415002400, D7): the draft scorecard policy and, next to the current automatic score, the score the draft would give.
 * The Managing Director changes the draft (the database decides); a Team Lead reads their members, the Department Head and the Managing
 * Director every member or one Team Lead's. Nothing here changes a performance record or the current score.
 */
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export const ScorecardDraft: React.FC<{ role: AiStudioRole }> = ({ role }) => {
  const policies = useLoad<AiStudioScorecardPolicies | null>(() => aiStudioApi.scorecard(), []);
  const [editing, setEditing] = useState(false);
  if (policies.error) return <ErrorBanner message={policies.error} onRetry={policies.reload} />;
  if (policies.loading && !policies.data) return <Spinner label="Loading the scorecard…" />;
  if (!policies.data) return <p className="text-sm text-slate-500" data-testid="scorecard-off">The draft scorecard is not switched on yet.</p>;
  const draft = policies.data.policies.find(p => p.status === 'DRAFT') ?? null;
  return (
    <div className="space-y-5" data-testid="scorecard-draft">
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="scorecard-notice">
        A draft for comparison only: performance records and their scores are still calculated as today, until the Managing Director decides to
        switch over. Scores inform reviews; they do not set pay or discipline. No activity tracking, commit counts or lines of code.
      </p>
      {draft && (
        <Card label={`Draft policy, version ${draft.version}`} className="p-5 space-y-3">
          {editing && policies.data.canEdit
            ? <DraftForm draft={draft} data={policies.data} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); policies.reload(); }} />
            : <PolicyView draft={draft} data={policies.data} onEdit={policies.data.canEdit ? () => setEditing(true) : undefined} />}
        </Card>
      )}
      <Preview role={role} />
    </div>
  );
};

const PolicyView: React.FC<{ draft: AiStudioScorecardPolicy; data: AiStudioScorecardPolicies; onEdit?: () => void }> = ({ draft, data, onEdit }) => (
  <div className="space-y-3">
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="scorecard-weights">
      {data.categories.map(c => (
        <li key={c.key} className="rounded-lg border border-slate-200 px-3 py-2">
          <div className="flex items-baseline justify-between gap-2"><span className="text-sm font-bold text-slate-900">{c.label}</span><span className="text-base font-extrabold text-slate-900">{draft.weights[c.key]}</span></div>
          <p className="text-xs text-slate-500">{c.counts}{c.key === 'team' && draft.rubric.teamTargetPer30Days ? ` (target ${draft.rubric.teamTargetPer30Days} per 30 days)` : ''}</p>
        </li>
      ))}
    </ul>
    {draft.note && <p className="text-sm text-slate-600 whitespace-pre-wrap">{draft.note}</p>}
    <p className="text-xs text-slate-400">Last changed {dateTimeText(draft.updatedAt)}{draft.updatedByName ? ` by ${draft.updatedByName}` : ''}. A category without data is left out and the others re-weighted, never counted as zero.</p>
    {onEdit && <button type="button" className={ghostBtn} onClick={onEdit} data-testid="scorecard-edit">Change the draft</button>}
  </div>
);

const DraftForm: React.FC<{ draft: AiStudioScorecardPolicy; data: AiStudioScorecardPolicies; onCancel: () => void; onSaved: () => void }> = ({ draft, data, onCancel, onSaved }) => {
  const [weights, setWeights] = useState(() => weightsForm(draft.weights));
  const [target, setTarget] = useState(String(draft.rubric.teamTargetPer30Days ?? 8));
  const [note, setNote] = useState(draft.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const total = weightsTotal(weights);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = draftError(weights, target, note);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.saveScorecardDraft({
        weights: Object.fromEntries(AI_STUDIO_SCORECARD_KEYS.map(k => [k, Number(weights[k])])) as Record<AiStudioScorecardKey, number>,
        teamTarget: Number(target), note: note.trim() || null, expectedRevision: draft.revision
      });
      toast.success('The draft is saved.');
      onSaved();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3" data-testid="scorecard-form">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.categories.map(c => (
          <Field key={c.key} label={c.label} htmlFor={`sc-w-${c.key}`} required>
            <input id={`sc-w-${c.key}`} type="number" inputMode="numeric" min={0} max={100} step={1} className={fieldCls} value={weights[c.key]} disabled={saving}
              onChange={e => setWeights(w => ({ ...w, [c.key]: e.target.value }))} />
          </Field>
        ))}
      </div>
      <p className={`text-sm font-semibold ${total === 100 ? 'text-emerald-700' : 'text-rose-700'}`} data-testid="scorecard-total" aria-live="polite">
        Total {total} of 100
      </p>
      <Field label="Team contribution target per 30 days" htmlFor="sc-target" required>
        <input id="sc-target" type="number" inputMode="numeric" min={1} max={100} step={1} className={fieldCls} value={target} onChange={e => setTarget(e.target.value)} disabled={saving} />
      </Field>
      <Field label="Note" htmlFor="sc-note">
        <textarea id="sc-note" className={textareaCls} rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} disabled={saving} />
      </Field>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving} data-testid="scorecard-save">{saving ? 'Saving…' : 'Save the draft'}</button>
      </div>
    </form>
  );
};

const Preview: React.FC<{ role: AiStudioRole }> = ({ role }) => {
  const today = todayIso();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [leadId, setLeadId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const wide = role === 'ADMIN' || role === 'HEAD';
  const people = useLoad<AiStudioPerson[]>(() => (wide ? aiStudioApi.people() : Promise.resolve([])), [wide]);
  const leads = useMemo(() => (people.data ?? []).filter(p => p.role === 'TEAM_HEAD').sort((a, b) => a.fullName.localeCompare(b.fullName)), [people.data]);
  const periodError = summaryPeriodError(from, to, today)?.replace('A summary', 'A preview') ?? null;
  const load = useLoad<AiStudioScorecardPreview | null>(
    () => (periodError ? Promise.resolve(null) : aiStudioApi.scorecardPreview({ from, to, leadId: leadId || undefined })),
    [from, to, leadId, periodError]
  );
  const s = periodError ? null : load.data;
  return (
    <div data-testid="scorecard-preview"><Card label="Side by side" className="p-5 space-y-4">
      <div className={`grid gap-3 ${wide ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        {wide && (
          <label className="block text-xs font-semibold text-slate-600">Team
            <select className={`${fieldCls} mt-1`} value={leadId} onChange={e => setLeadId(e.target.value)} aria-label="Team">
              <option value="">Every Team Member</option>
              {leads.map(l => <option key={l.id} value={l.id}>{l.fullName}'s team</option>)}
            </select>
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-600">From
          <input type="date" className={`${fieldCls} mt-1`} value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="From" />
        </label>
        <label className="block text-xs font-semibold text-slate-600">To
          <input type="date" className={`${fieldCls} mt-1`} value={to} min={from} max={today} onChange={e => setTo(e.target.value)} aria-label="To" />
        </label>
      </div>
      {periodError && <p className="text-sm font-semibold text-rose-700" role="alert" data-testid="scorecard-period-error">{periodError}</p>}
      {!periodError && load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
      {!periodError && load.loading && !load.data && <Spinner label="Working out the scores…" />}
      {s && s.people.length === 0 && <p className="text-sm text-slate-500" data-testid="scorecard-empty">No Team Member to show.</p>}
      {s && s.people.length > 0 && (
        // relative: the screen-reader-only text of a row is positioned in this box, not the page (it would widen the page on a phone)
        <div className="relative overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[46rem] text-sm" data-testid="scorecard-table">
            <caption className="sr-only">The current score and the draft score of each Team Member</caption>
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2">Team Member</th>
                <th scope="col" className="px-3 py-2 text-right">Current</th>
                <th scope="col" className="px-3 py-2 text-right">Draft</th>
                {s.categories.map(c => <th key={c.key} scope="col" className="px-3 py-2 text-right">{c.label} <span className="font-normal">({s.policy.weights[c.key]})</span></th>)}
                <th scope="col" className="px-3 py-2"><span className="sr-only">Evidence</span></th>
              </tr>
            </thead>
            {s.people.map(p => (
              <tbody key={p.profileId} className="border-t border-slate-100">
                <tr data-testid="scorecard-row">
                  <th scope="row" className="px-3 py-2 text-left font-semibold text-slate-900">{p.name}{wide && p.leadName ? <span className="block text-xs font-normal text-slate-500">{p.leadName}'s team</span> : null}</th>
                  <td className="px-3 py-2 text-right">{scoreText(p.currentScore)}</td>
                  <td className="px-3 py-2 text-right font-bold">{scoreText(p.draftScore)}{scoreDelta(p.currentScore, p.draftScore) && <span className="block text-[11px] font-normal text-slate-500">{scoreDelta(p.currentScore, p.draftScore)}</span>}</td>
                  {s.categories.map(c => <td key={c.key} className={`px-3 py-2 text-right ${p.values[c.key] === null ? 'text-slate-400' : ''}`}>{scoreText(p.values[c.key])}</td>)}
                  <td className="px-3 py-2 text-right">
                    <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" aria-expanded={open === p.profileId}
                      onClick={() => setOpen(o => (o === p.profileId ? null : p.profileId))} data-testid="scorecard-evidence-toggle">
                      {open === p.profileId ? 'Hide' : 'Evidence'}<span className="sr-only"> for {p.name}</span>
                    </button>
                  </td>
                </tr>
                {open === p.profileId && (
                  <tr><td colSpan={s.categories.length + 4} className="bg-slate-50/60 px-3 py-2">
                    <ul className="grid gap-1 text-xs text-slate-600 sm:grid-cols-2" data-testid="scorecard-evidence">
                      {s.categories.map(c => <li key={c.key}><span className="font-semibold text-slate-800">{c.label}:</span> {evidenceText(c.key, p.evidence)}</li>)}
                    </ul>
                  </td></tr>
                )}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-400">Current: the automatic score as today. Draft: the categories above with the draft's weights. Cancelled tasks are left out.</p>
    </Card></div>
  );
};

/** The performance page with the draft scorecard next to it (a Team Lead, the Department Head, the Managing Director). */
export const PerformanceWithScorecard: React.FC<{ role: AiStudioRole; children: React.ReactNode }> = ({ role, children }) => {
  const [view, setView] = useState<'records' | 'scorecard'>('records');
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Performance views" className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
        {([['records', 'Performance'], ['scorecard', 'Scorecard (draft)']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} data-testid={`perf-view-${id}`}
            className={`rounded-md px-3 py-1.5 text-sm font-semibold ${view === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
      </div>
      {view === 'records' ? children : <ScorecardDraft role={role} />}
    </div>
  );
};
