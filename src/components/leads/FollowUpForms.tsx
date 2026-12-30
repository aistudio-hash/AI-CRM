import React, { useEffect, useRef, useState } from 'react';
import { FOLLOW_UP_PURPOSES, FOLLOW_UP_PURPOSE_LABELS, type FollowUpInput, type FollowUpPurpose, type FollowUpStatus, type LeadFollowUp, type LeadFollowUps } from '../../../shared/leadFollowUps';
import { INTERACTION_CHANNELS, INTERACTION_CHANNEL_LABELS, INTERACTION_OUTCOMES, INTERACTION_OUTCOME_LABELS, type InteractionChannel, type InteractionOutcome } from '../../../shared/leadInteraction';
import { leadFollowUpsApi } from '../../lib/api/leadFollowUps';
import { userMessage } from '../../lib/feedback/errors';
import { btn, dayDiff, ErrorBanner, notifyPipelineChanged, Pill, selectCls } from '../team-member/pipeline/shared';

const label = 'text-[11px] font-semibold text-slate-600 space-y-1 block';
const input = `${selectCls} w-full`;

/** A moment as a date-and-time box shows it (the person's own clock). */
export const localInput = (d: Date) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
};

export const FollowUpPill: React.FC<{ status: FollowUpStatus; dueAt: string }> = ({ status, dueAt }) => {
  if (status === 'DONE') return <Pill tone="green">Done</Pill>;
  if (status === 'NO_ANSWER') return <Pill tone="slate">Not reached</Pill>;
  if (status === 'CANCELLED') return <Pill tone="slate">Cancelled</Pill>;
  if (new Date(dueAt).getTime() < Date.now()) return <Pill tone="red">Overdue</Pill>;
  return dayDiff(dueAt) === 0 ? <Pill tone="orange">Today</Pill> : <Pill tone="indigo">Planned</Pill>;
};

interface PlanDraft { at: string; purpose: FollowUpPurpose; notes: string }
const PlanFields: React.FC<{ v: PlanDraft; set: (v: PlanDraft) => void; busy: boolean; testId: string; first?: React.Ref<HTMLInputElement>; prefix?: string }> = ({ v, set, busy, testId, first, prefix = '' }) => (
  <>
    <div className="grid sm:grid-cols-2 gap-3">
      <label className={label}>
        <span>{prefix}Date and time</span>
        <input ref={first} type="datetime-local" className={input} min={localInput(new Date())} value={v.at} onChange={e => set({ ...v, at: e.target.value })} disabled={busy} data-testid={`${testId}-at`} />
      </label>
      <label className={label}>
        <span>{prefix}Purpose</span>
        <select className={input} value={v.purpose} onChange={e => set({ ...v, purpose: e.target.value as FollowUpPurpose })} disabled={busy} data-testid={`${testId}-purpose`}>
          {FOLLOW_UP_PURPOSES.map(p => <option key={p} value={p}>{FOLLOW_UP_PURPOSE_LABELS[p]}</option>)}
        </select>
      </label>
    </div>
    <label className={label}>
      <span>{prefix}Notes</span>
      <textarea className={`${input} min-h-[3rem]`} value={v.notes} maxLength={2000} onChange={e => set({ ...v, notes: e.target.value })} disabled={busy} data-testid={`${testId}-notes`} />
    </label>
  </>
);
const toInput = (v: PlanDraft): FollowUpInput => ({ dueAt: new Date(v.at).toISOString(), purpose: v.purpose, notes: v.notes.trim() || null });

/** Runs one save: the button is off while it runs, the message of a refusal stays in the form. */
function useSave(onDone: (d: LeadFollowUps) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<LeadFollowUps>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const d = await fn();
      notifyPipelineChanged();
      onDone(d);
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** Plan a follow-up, or change a planned one (`item`). */
export const FollowUpPlanForm: React.FC<{ leadId: string; item?: LeadFollowUp; start?: number; onDone: (d: LeadFollowUps) => void; onCancel?: () => void }> = ({ leadId, item, start = 0, onDone, onCancel }) => {
  const empty: PlanDraft = { at: '', purpose: 'CALL_BACK', notes: '' };
  const was = item ? localInput(new Date(item.dueAt)) : '';
  const [v, setV] = useState<PlanDraft>(item ? { at: was, purpose: item.purpose, notes: item.notes ?? '' } : empty);
  const { busy, error, run } = useSave(d => { if (!item) setV(empty); onDone(d); });
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { if (start || item) first.current?.focus(); }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  const id = item ? 'fu-edit' : 'fu-new';
  const save = () => {
    const body = toInput(v);
    // an unchanged time is sent as it was stored: an overdue follow-up can have its notes corrected
    return item ? leadFollowUpsApi.update(leadId, item.id, { ...body, dueAt: v.at === was ? item.dueAt : body.dueAt }) : leadFollowUpsApi.add(leadId, body);
  };
  return (
    <form noValidate onSubmit={e => { e.preventDefault(); if (v.at) void run(save); }} className="space-y-3" aria-label={item ? 'Change the follow-up' : 'Plan a follow-up'} data-testid={`${id}-form`}>
      <PlanFields v={v} set={setV} busy={busy} testId={id} first={first} />
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btn.primary} disabled={busy || !v.at} data-testid={`${id}-save`}>{busy ? 'Saving...' : item ? 'Save changes' : 'Plan follow-up'}</button>
        {onCancel && <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Back</button>}
      </div>
    </form>
  );
};

/** The follow-up was made: how, what happened, what was said (this goes into the contact history) and, if wanted, the next one. */
export const FollowUpResultForm: React.FC<{ leadId: string; followUpId: string; onDone: (d: LeadFollowUps) => void; onCancel: () => void }> = ({ leadId, followUpId, onDone, onCancel }) => {
  const [channel, setChannel] = useState<InteractionChannel>('CALL');
  const [outcome, setOutcome] = useState<InteractionOutcome | ''>('');
  const [summary, setSummary] = useState('');
  const [next, setNext] = useState<PlanDraft>({ at: '', purpose: 'CALL_BACK', notes: '' });
  const { busy, error, run } = useSave(onDone);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  const ready = !!outcome && summary.trim().length >= 3 && (!!next.at || !next.notes.trim());
  return (
    <form noValidate onSubmit={e => {
      e.preventDefault();
      if (ready) void run(() => leadFollowUpsApi.close(leadId, followUpId, { channel, outcome: outcome as InteractionOutcome, summary: summary.trim(), next: next.at ? toInput(next) : undefined }));
    }} className="space-y-3" aria-label="Result of the follow-up" data-testid="fu-close-form">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className={label}>
          <span>How *</span>
          <select ref={first} className={input} value={channel} onChange={e => setChannel(e.target.value as InteractionChannel)} disabled={busy} data-testid="fu-close-channel">
            {INTERACTION_CHANNELS.map(c => <option key={c} value={c}>{INTERACTION_CHANNEL_LABELS[c]}</option>)}
          </select>
        </label>
        <label className={label}>
          <span>What happened *</span>
          <select className={input} value={outcome} onChange={e => setOutcome(e.target.value as InteractionOutcome | '')} disabled={busy} data-testid="fu-close-outcome">
            <option value="">Choose</option>
            {INTERACTION_OUTCOMES.map(o => <option key={o} value={o}>{INTERACTION_OUTCOME_LABELS[o]}</option>)}
          </select>
        </label>
      </div>
      <label className={label}>
        <span>Conversation notes *</span>
        <textarea className={`${input} min-h-[4rem]`} value={summary} maxLength={2000} onChange={e => setSummary(e.target.value)} disabled={busy} data-testid="fu-close-summary" />
      </label>
      <fieldset className="rounded-xl border border-slate-200 p-3 space-y-3">
        <legend className="px-1 text-[11px] font-bold text-slate-700">Next follow-up (optional)</legend>
        <PlanFields v={next} set={setNext} busy={busy} testId="fu-next" />
        {!next.at && next.notes.trim() && <p className="text-[11px] text-amber-700">Choose the date and time of the next follow-up, or clear its notes.</p>}
      </fieldset>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btn.primary} disabled={busy || !ready} data-testid="fu-close-save">{busy ? 'Saving...' : 'Save result'}</button>
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Back</button>
      </div>
    </form>
  );
};

/** Not needed any more, with an optional reason. */
export const FollowUpCancelForm: React.FC<{ leadId: string; followUpId: string; onDone: (d: LeadFollowUps) => void; onCancel: () => void }> = ({ leadId, followUpId, onDone, onCancel }) => {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useSave(onDone);
  return (
    <form onSubmit={e => { e.preventDefault(); void run(() => leadFollowUpsApi.cancel(leadId, followUpId, reason.trim())); }} className="space-y-3" aria-label="Cancel the follow-up">
      <label className={label}>
        <span>Why is it not needed any more? (optional)</span>
        <input className={input} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} disabled={busy} data-testid="fu-cancel-reason" autoFocus />
      </label>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btn.primary} disabled={busy} data-testid="fu-cancel-save">{busy ? 'Saving...' : 'Cancel this follow-up'}</button>
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Keep it</button>
      </div>
    </form>
  );
};
