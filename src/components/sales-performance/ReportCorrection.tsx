import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { SalesPerformanceCorrectionPreview, SalesPerformanceStoredReport } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesPerformanceApi } from '../../lib/api/endpoints';
import { toast } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, longDateTime, Spinner } from '../team-member/pipeline/shared';
import { count } from './myPerformance';
import { RatingBadge, Section } from './PersonReport';
import { changedFigures } from './teamPerformance';

/**
 * A stored report: its versions, and for the Managing Director its correction. A figure or a score cannot be typed in: the database calculates the report again from
 * what the CRM knows now, shows what would change, and stores a new version with the reason. The older version stays.
 */
export const ReportCorrection: React.FC<{ reportId: string; canCorrect: boolean; onCorrected: () => void }> = ({ reportId, canCorrect, onCorrected }) => {
  const [report, setReport] = useState<SalesPerformanceStoredReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<SalesPerformanceCorrectionPreview | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const live = useRef(reportId);
  live.current = reportId;

  const load = useCallback(() => {
    setError(null); setReport(null); setPreview(null); setReason('');
    salesPerformanceApi.report(reportId).then(r => { if (live.current === reportId) setReport(r); }, e => { if (live.current === reportId) setError(errorMessage(e)); });
  }, [reportId]);
  useEffect(load, [load]);

  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    try { await what(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const check = () => run(async () => { const p = await salesPerformanceApi.previewCorrection(reportId); if (live.current === reportId) setPreview(p); });
  const save = () => run(async () => {
    await salesPerformanceApi.correct(reportId, reason.trim());
    toast.success('The corrected report is stored. The earlier version is kept.');
    onCorrected();
  });

  const current = report?.versions.find(v => v.current);
  const rows = preview?.changed ? changedFigures(preview.before.figures, preview.after.figures) : [];
  return (
    <Section title="Stored report" hint="Made when the period was over. It changes only by a correction, and every version is kept.">
      {error ? <ErrorBanner message={error} onRetry={load} /> : !report ? <Spinner /> : <>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="versions">
            <thead><tr className="text-left text-slate-500">{['Version', 'Stored', 'Score', 'Rating', 'Reason', 'By'].map(h => <th key={h} scope="col" className="py-1.5 pr-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {report.versions.map(v => (
                <tr key={v.id} className="align-top text-slate-700">
                  <th scope="row" className="py-1.5 pr-3 text-left font-semibold whitespace-nowrap">{v.version}{v.current ? ' (in force)' : ''}</th>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{longDateTime(v.createdAt)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{count(v.score)}</td>
                  <td className="py-1.5 pr-3"><RatingBadge rating={v.rating} /></td>
                  <td className="py-1.5 pr-3 min-w-[10rem] break-words">{v.reason ?? (v.version === 1 ? 'Made automatically' : '–')}</td>
                  <td className="py-1.5 pr-3">{v.by ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canCorrect && current?.id === reportId && (
          <div className="mt-4 border-t border-slate-100 pt-3" data-testid="correction">
            {!preview ? <>
              <p className="text-xs text-slate-600">Something was recorded late, for example a leave or a demo? The report can be calculated again from what the CRM knows now. You see the result before anything is stored.</p>
              <button type="button" className={`${btn.secondary} mt-2`} disabled={busy} onClick={() => void check()}>{busy ? 'Calculating…' : 'Calculate again'}</button>
            </> : !preview.changed ? (
              <p role="status" className="text-xs text-slate-700" data-testid="no-change">Calculated again, the report is the same. There is nothing to correct.</p>
            ) : (
              <form onSubmit={e => { e.preventDefault(); void save(); }} data-testid="correction-form">
                <p className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <span>Score <strong>{count(preview.before.score)}</strong></span><RatingBadge rating={preview.before.rating} />
                  <span>becomes <strong>{count(preview.after.score)}</strong></span><RatingBadge rating={preview.after.rating} />
                </p>
                {rows.length ? (
                  <table className="mt-2 text-xs"><thead><tr className="text-left text-slate-500"><th scope="col" className="py-1 pr-4 font-semibold">What changes</th><th scope="col" className="py-1 pr-4 text-right font-semibold">Stored</th><th scope="col" className="py-1 text-right font-semibold">New</th></tr></thead>
                    <tbody>{rows.map(x => <tr key={x.key} data-testid={`changed-${x.key}`}><th scope="row" className="py-1 pr-4 text-left font-normal text-slate-700">{x.label}</th><td className="py-1 pr-4 text-right tabular-nums text-slate-600">{x.before}</td><td className="py-1 text-right font-semibold tabular-nums text-slate-900">{x.after}</td></tr>)}</tbody></table>
                ) : <p className="mt-2 text-xs text-slate-600">What was counted stays the same; the targets, the working days or the points change.</p>}
                <label className="mt-3 block text-xs font-semibold text-slate-700">Why is it corrected? The employee reads this.
                  <textarea className={`${inputCls} mt-1`} rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="submit" className={btn.primary} disabled={busy || reason.trim().length < 5}>{busy ? 'Saving…' : 'Store the corrected report'}</button>
                  <button type="button" className={btn.secondary} disabled={busy} onClick={() => { setPreview(null); setReason(''); }}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        )}
      </>}
    </Section>
  );
};
