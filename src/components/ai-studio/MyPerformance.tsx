import React, { useState } from 'react';
import type { AiStudioMyPerformance, AiStudioMyPerformanceRecord } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { PageTitle } from '../layout/shell';
import { dateText, useLoad } from './ui';
import { answerError, answerText, periodText, ratingWords } from './myPerformanceText';

/**
 * Phase 8c (20270415002500, D12): an AI Studio Team Member's own approved performance records. They acknowledge each one, or ask for a
 * correction with remarks (their reviewer is told). The database shows only the caller's own approved records; other departments unchanged.
 */
export const MyPerformance: React.FC = () => {
  const load = useLoad<AiStudioMyPerformance | null>(() => aiStudioApi.myPerformance(), []);
  return (
    <div className="space-y-5" data-testid="my-performance">
      <PageTitle title="My Performance" subtitle="Your performance records once they are approved. Read each one, then acknowledge it or ask for a correction." />
      {load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
      {load.loading && !load.data && <Spinner label="Loading your records…" />}
      {!load.loading && !load.error && load.data === null && <p className="text-sm text-slate-500" data-testid="my-performance-off">My Performance is not switched on yet.</p>}
      {load.data && load.data.records.length === 0 && (
        <p className="text-sm text-slate-500" data-testid="my-performance-empty">No approved performance record yet. A record shows here once your reviewer approves it.</p>
      )}
      {load.data?.records.map(r => <RecordCard key={`${r.id}-${r.version}`} rec={r} onAnswered={load.reload} />)}
      <p className="text-[11px] text-slate-400">Scores inform reviews; they do not set pay or discipline. Figures are counted from your tasks and daily reports.</p>
    </div>
  );
};

const RecordCard: React.FC<{ rec: AiStudioMyPerformanceRecord; onAnswered: () => void }> = ({ rec, onAnswered }) => {
  const [asking, setAsking] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const send = async (decision: 'ACKNOWLEDGED' | 'CORRECTION_REQUESTED') => {
    const problem = answerError(decision, decision === 'CORRECTION_REQUESTED' ? remarks : '');
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.answerPerformance(rec.id, { decision, remarks: decision === 'CORRECTION_REQUESTED' ? remarks.trim() : null, version: rec.version });
      toast.success(decision === 'ACKNOWLEDGED' ? 'Acknowledged.' : 'Your reviewer was asked for a correction.');
      onAnswered();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <div data-testid="my-performance-record"><Card label={`Performance ${periodText(rec.periodStart, rec.periodEnd, dateText)}`} className="p-5 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-extrabold text-slate-900">{periodText(rec.periodStart, rec.periodEnd, dateText)}</h3>
        <span className="text-xs text-slate-500">Approved {rec.reviewedAt ? dateText(rec.reviewedAt) : ''}{rec.reviewedByName ? ` by ${rec.reviewedByName}` : ''}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 px-2.5 py-2"><dt className="text-[11px] text-slate-500">Score</dt><dd className="text-base font-extrabold text-slate-900">{rec.score ?? '-'}</dd></div>
        <div className="col-span-1 sm:col-span-3 rounded-lg border border-slate-200 px-2.5 py-2"><dt className="text-[11px] text-slate-500">Rating</dt><dd className="text-sm font-bold text-slate-900">{ratingWords(rec.rating)}</dd></div>
      </dl>
      {rec.parts.length > 0 && (
        <ul className="grid gap-1 text-xs text-slate-600 sm:grid-cols-2" data-testid="my-performance-parts">
          {rec.parts.map(p => <li key={p.key}><span className="font-semibold text-slate-800">{p.label}</span> ({p.weight}): {p.value === null ? 'no data' : p.value}</li>)}
        </ul>
      )}
      {rec.remarks && <p className="text-sm text-slate-700 whitespace-pre-wrap" data-testid="my-performance-remarks">“{rec.remarks}”</p>}
      <p className={`text-sm font-semibold ${rec.answer ? 'text-slate-600' : 'text-amber-700'}`} data-testid="my-performance-answer">{answerText(rec, dateText)}</p>
      {rec.answer?.remarks && <p className="text-xs text-slate-500 whitespace-pre-wrap">Your remarks: {rec.answer.remarks}</p>}
      {!rec.answer && !asking && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryBtn} onClick={() => void send('ACKNOWLEDGED')} disabled={saving} data-testid="my-performance-ack">{saving ? 'Saving…' : 'Acknowledge'}</button>
          <button type="button" className={ghostBtn} onClick={() => { setAsking(true); setError(''); }} disabled={saving} data-testid="my-performance-ask">Ask for a correction</button>
        </div>
      )}
      {!rec.answer && asking && (
        <form onSubmit={e => { e.preventDefault(); void send('CORRECTION_REQUESTED'); }} className="space-y-2" data-testid="my-performance-correction">
          <Field label="What should be corrected?" htmlFor={`mp-${rec.id}`} required>
            <textarea id={`mp-${rec.id}`} className={textareaCls} rows={3} maxLength={2000} value={remarks} onChange={e => setRemarks(e.target.value)} disabled={saving} />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostBtn} onClick={() => { setAsking(false); setError(''); }} disabled={saving}>Back</button>
            <button type="submit" className={primaryBtn} disabled={saving} data-testid="my-performance-send">{saving ? 'Sending…' : 'Send to my reviewer'}</button>
          </div>
        </form>
      )}
      {error && <ErrorBanner message={error} />}
    </Card></div>
  );
};
