import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type LeadStage, type LeadStageInfo } from '../../../../shared/contracts';
import { leadStageSetSchema } from '../../../../shared/validation';
import { ApiError, errorMessage } from '../../../lib/api/client';
import { pipelineApi } from '../../../lib/api/endpoints';
import { fmtDateTime } from '../../payments/PaymentBits';
import { btn, Card, ErrorBanner, Field, inputCls, Pill, selectCls, Spinner, type Tone } from './shared';

export const STAGE_LABEL: Record<LeadStage, string> = {
  NEW_LEAD: 'New lead',
  ASSIGNED: 'Assigned',
  CONTACTED: 'Contacted',
  PITCH_IN_PROGRESS: 'Pitch in progress',
  INTERESTED: 'Interested',
  DEMO_SCHEDULED: 'Demo scheduled',
  DEMO_COMPLETED: 'Demo completed',
  QUOTATION_SENT: 'Quotation sent',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost'
};
export const STAGE_TONE: Record<LeadStage, Tone> = {
  NEW_LEAD: 'slate',
  ASSIGNED: 'slate',
  CONTACTED: 'indigo',
  PITCH_IN_PROGRESS: 'indigo',
  INTERESTED: 'orange',
  DEMO_SCHEDULED: 'orange',
  DEMO_COMPLETED: 'orange',
  QUOTATION_SENT: 'orange',
  NEGOTIATION: 'orange',
  WON: 'green',
  LOST: 'red'
};

/**
 * "Sales stage": where the lead is in the sales pipeline, the stages it may move to now, and the history of every change.
 * It loads on its own, so an older database (migration 20270529000100 not run yet) shows a note and the rest of the lead works.
 */
export const LeadStageSection: React.FC<{
  customerId: string;
  onSaved?: () => void;
  /** Told the stage each time it is read or changed (the lead's header shows it). */
  onInfo?: (info: LeadStageInfo) => void;
  /** Raised by "Update stage": puts the cursor in the stage box. */
  start?: number;
}> = ({ customerId, onSaved, onInfo, start = 0 }) => {
  const [info, setInfo] = useState<LeadStageInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [stage, setStage] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setInfo(await pipelineApi.leadStage(customerId));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setHidden(true); // roles that do not work the lead
      else if (e instanceof ApiError && e.status === 503) setNeedsUpdate(true);
      else setLoadError(errorMessage(e));
    }
  }, [customerId]);
  useEffect(() => {
    void load();
  }, [load]);
  const tell = useRef(onInfo);
  tell.current = onInfo;
  useEffect(() => {
    if (info) tell.current?.(info);
  }, [info]);
  const box = useRef<HTMLSelectElement>(null);
  const ready = !!info;
  useEffect(() => {
    if (start && ready) box.current?.focus();
  }, [start, ready]);

  if (hidden) return null;
  if (needsUpdate) {
    return (
      <Card className="p-5">
        <h2 className="text-sm font-bold text-slate-900">Sales stage</h2>
        <p className="mt-2 text-xs text-slate-500" data-testid="stage-needs-update">This section needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.</p>
      </Card>
    );
  }
  if (loadError) return <ErrorBanner message={loadError} onRetry={load} />;
  if (!info) return <Spinner label="Loading the sales stage…" />;

  const goingLost = stage === 'LOST';
  const reopening = info.stage === 'LOST' && stage !== '';
  const reasonNeedsNote = goingLost && reason === 'OTHER';
  const noteRequired = reasonNeedsNote || reopening;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stage) return setError('Choose the stage to move to.');
    if (goingLost && !reason) return setError('Choose why the lead was lost.');
    if (noteRequired && !note.trim()) return setError(reopening ? 'Say why the lead is being reopened.' : 'Say why the lead was lost.');
    const parsed = leadStageSetSchema.safeParse({ stage, reasonCode: goingLost ? reason : null, note: note.trim() || null });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details.');
    setBusy(true);
    setError(null);
    try {
      setInfo(await pipelineApi.setLeadStage(customerId, parsed.data));
      setStage('');
      setReason('');
      setNote('');
      setNotice('Stage saved.');
      onSaved?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <section aria-labelledby="stage-heading">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="stage-heading" className="text-sm font-bold text-slate-900">Sales stage</h2>
          <span data-testid="stage-current"><Pill tone={STAGE_TONE[info.stage]}>{STAGE_LABEL[info.stage]}</Pill></span>
        </div>
        {notice && <p role="status" className="mt-2 text-xs text-emerald-700">{notice}</p>}

        {info.canChange && info.next.length > 0 ? (
          <form onSubmit={e => void submit(e)} className="mt-3 grid gap-3 sm:grid-cols-2" noValidate aria-label="Change the sales stage">
            <Field label="Move to" htmlFor="stage-next">
              <select ref={box} id="stage-next" className={`${selectCls} w-full`} value={stage} onChange={e => { setStage(e.target.value); setError(null); setNotice(null); }}>
                <option value="">Choose a stage</option>
                {info.next.map(s => (
                  <option key={s} value={s}>{STAGE_LABEL[s]}</option>
                ))}
              </select>
            </Field>
            {goingLost && (
              <Field label="Why was the lead lost?" htmlFor="stage-reason">
                <select id="stage-reason" className={`${selectCls} w-full`} value={reason} onChange={e => setReason(e.target.value)}>
                  <option value="">Choose a reason</option>
                  {info.lostReasons.map(r => (
                    <option key={r.code} value={r.code}>{r.label}</option>
                  ))}
                </select>
              </Field>
            )}
            <div className="sm:col-span-2">
              <Field label={noteRequired ? (reopening ? 'Why is it being reopened?' : 'Say why') : 'Note (optional)'} htmlFor="stage-note">
                <textarea id="stage-note" rows={2} maxLength={1000} className={inputCls} value={note} onChange={e => setNote(e.target.value)} />
              </Field>
            </div>
            {error && <p role="alert" className="sm:col-span-2 text-[11px] text-rose-600">{error}</p>}
            <div className="sm:col-span-2 flex justify-end">
              <button type="submit" className={btn.primary} disabled={busy || !stage}>{busy ? 'Saving…' : 'Save stage'}</button>
            </div>
          </form>
        ) : (
          <p className="mt-2 text-xs text-slate-500" data-testid="stage-locked">
            {info.stage === 'WON' ? 'This customer follows Accounts and Support now, so the sales stage no longer changes.' : 'The stage cannot be changed right now (the lead is with Accounts for payment confirmation).'}
          </p>
        )}

        <h3 className="mt-5 text-xs font-bold uppercase tracking-wide text-slate-500">Stage history</h3>
        <ol className="mt-3 space-y-3 border-l border-slate-200 ml-1.5" data-testid="stage-history">
          {info.history.map((h, idx) => (
            <li key={h.id} className="relative pl-5" data-testid="stage-entry">
              <span className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${idx === 0 ? 'bg-indigo-600' : 'bg-slate-300'}`} aria-hidden="true" />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900">{h.fromStage ? `${STAGE_LABEL[h.fromStage]} → ${STAGE_LABEL[h.toStage]}` : STAGE_LABEL[h.toStage]}</span>
                <span className="text-slate-500">{fmtDateTime(h.changedAt)}</span>
                <span className="text-slate-500">{h.source === 'AUTO' ? '· automatic' : h.author ? `· ${h.author.fullName}` : ''}</span>
              </div>
              {h.reasonLabel && <p className="mt-0.5 text-xs text-rose-700">Reason: {h.reasonLabel}</p>}
              {h.note && <p className="mt-0.5 text-xs text-slate-600 whitespace-pre-line break-words">{h.note}</p>}
            </li>
          ))}
        </ol>
      </section>
    </Card>
  );
};
