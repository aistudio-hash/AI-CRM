import React, { useCallback, useEffect, useState } from 'react';
import { SALES_STAGES, SALES_STAGES_SETTABLE, SALES_STAGE_LABELS, type LeadStageInfo, type SalesStage } from '../../../shared/leadStage';
import { leadStageApi } from '../../lib/api/leadStage';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill, selectCls } from '../team-member/pipeline/shared';

const TONE: Record<SalesStage, 'slate' | 'indigo' | 'orange' | 'green' | 'red'> = {
  NEW: 'slate', ASSIGNED: 'slate', CONTACTED: 'indigo', PITCH_IN_PROGRESS: 'indigo', INTERESTED: 'indigo', DEMO_SCHEDULED: 'orange',
  DEMO_COMPLETED: 'orange', QUOTATION_SENT: 'orange', NEGOTIATION: 'orange', WON: 'green', LOST: 'red'
};

/**
 * The lead's stage in the 11-stage Sales pipeline, with its history. The person who works on the lead moves it here; WON is never offered
 * (it follows Accounts verifying the payment) and LOST asks for a reason. The database repeats every one of these rules.
 */
export const LeadStageCard: React.FC<{ leadId: string }> = ({ leadId }) => {
  const [info, setInfo] = useState<LeadStageInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [next, setNext] = useState<SalesStage | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    leadStageApi.get(leadId).then(i => { setInfo(i); setError(null); }, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(load, [load]);

  if (error && !info) return <ErrorBanner message={error} />;
  if (!info) return null;

  const needsReason = next === 'LOST';
  const save = async () => {
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      setInfo(await leadStageApi.set(leadId, next, reason.trim() || undefined));
      setNext('');
      setReason('');
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Sales stage" data-testid="lead-stage-card" className="rounded-xl border border-slate-200 p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-bold text-slate-800">Sales stage</h3>
        <Pill tone={TONE[info.stage]}><span data-testid="lead-stage-current">{SALES_STAGE_LABELS[info.stage]}</span></Pill>
        {info.since && <span className="text-[11px] text-slate-500">since {fmtDateTime(info.since)}</span>}
      </div>
      <ol className="flex flex-wrap gap-1" aria-label="Pipeline">
        {SALES_STAGES.map(s => (
          <li key={s} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${s === info.stage ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-200'}`} aria-current={s === info.stage ? 'step' : undefined}>
            {SALES_STAGE_LABELS[s]}
          </li>
        ))}
      </ol>
      {info.stage === 'LOST' && info.lossReason && <p className="text-xs text-rose-700">Lost because: {info.lossReason}</p>}
      {info.canChange ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>Move to</span>
              <select className={selectCls} value={next} onChange={e => setNext(e.target.value as SalesStage | '')} disabled={busy} data-testid="lead-stage-select">
                <option value="">Choose a stage</option>
                {SALES_STAGES_SETTABLE.filter(s => s !== info.stage).map(s => <option key={s} value={s}>{SALES_STAGE_LABELS[s]}</option>)}
              </select>
            </label>
            {next && (
              <label className="text-[11px] font-semibold text-slate-600 space-y-1 block flex-1 min-w-[12rem]">
                <span>{needsReason ? 'Why was it lost? *' : 'Note (optional)'}</span>
                <input className={`${selectCls} w-full`} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} disabled={busy} data-testid="lead-stage-reason" />
              </label>
            )}
            <button type="button" className={btn.primary} disabled={busy || !next || (needsReason && reason.trim().length < 3)} onClick={() => void save()} data-testid="lead-stage-save">
              {busy ? 'Saving...' : 'Save stage'}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">Won is set automatically once Accounts has verified the payment.</p>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500">This customer is past the lead stage: the stage follows the payment and onboarding steps.</p>
      )}
      {error && <ErrorBanner message={error} />}
      {info.history.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Stage history ({info.history.length})</summary>
          <ul className="mt-2 space-y-1.5" data-testid="lead-stage-history">
            {info.history.map(h => (
              <li key={h.id} className="text-[11px] text-slate-700">
                <span className="font-semibold">{h.from ? `${SALES_STAGE_LABELS[h.from]} → ` : ''}{SALES_STAGE_LABELS[h.to]}</span>
                <span className="text-slate-500"> · {h.source === 'AUTO' ? 'automatic' : h.by ?? 'someone'} · {fmtDateTime(h.at)}</span>
                {h.reason && <span className="block text-slate-600">{h.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};
