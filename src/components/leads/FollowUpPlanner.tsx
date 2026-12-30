import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FOLLOW_UP_PURPOSE_LABELS, type LeadFollowUp, type LeadFollowUps } from '../../../shared/leadFollowUps';
import { ApiError } from '../../lib/api/client';
import { leadFollowUpsApi } from '../../lib/api/leadFollowUps';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner } from '../team-member/pipeline/shared';
import { FollowUpCancelForm, FollowUpPill, FollowUpPlanForm, FollowUpResultForm } from './FollowUpForms';

/**
 * The follow-ups of a lead (migration 20270711000100, docs/LEAD_FOLLOW_UPS.md): the planned ones with their purpose and notes, the form to plan another, and
 * the closed ones with what happened. The lead's follow-up date is always the earliest planned one; the database keeps the two in step.
 * `fallback`: what to show on a database without the follow-ups.
 */
export const FollowUpPlanner: React.FC<{ leadId: string; /** The lead's follow-up date: read again when another tab moved it. */ nextAt: string | null; start?: number; onSaved: () => void; fallback: React.ReactElement }> = ({ leadId, nextAt, start = 0, onSaved, fallback }) => {
  const [data, setData] = useState<LeadFollowUps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const [open, setOpen] = useState<{ id: string; what: 'result' | 'edit' | 'cancel' } | null>(null);
  const mine = useRef<string | null | undefined>(undefined);
  const load = useCallback(() => {
    leadFollowUpsApi.get(leadId).then(d => { setData(d); setError(null); }, e => (e instanceof ApiError && e.code === 'SERVICE_UNAVAILABLE' ? setOff(true) : setError(userMessage(e))));
  }, [leadId]);
  // (not after a save made here: its answer already is the new list)
  useEffect(() => { if (mine.current === undefined || mine.current !== nextAt) load(); mine.current = nextAt; }, [load, nextAt]);

  if (off) return fallback;
  if (!data) return error ? <ErrorBanner message={error} onRetry={load} /> : <p className="text-xs text-slate-500">Loading follow-ups...</p>;
  const done = (d: LeadFollowUps) => {
    setData(d);
    setOpen(null);
    mine.current = d.items.find(i => i.status === 'PLANNED')?.dueAt ?? null;
    onSaved();
  };
  const planned = data.items.filter(i => i.status === 'PLANNED');
  const closed = data.items.filter(i => i.status !== 'PLANNED');
  const row = (f: LeadFollowUp) => (
    <li key={f.id} className="p-3 text-xs space-y-1.5" data-testid={f.status === 'PLANNED' ? 'fu-planned' : 'fu-closed'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{fmtDateTime(f.dueAt)}</span>
        <FollowUpPill status={f.status} dueAt={f.dueAt} />
        <span className="font-semibold text-slate-700">{FOLLOW_UP_PURPOSE_LABELS[f.purpose]}</span>
        {f.by && <span className="text-slate-500">Planned by {f.by}</span>}
      </div>
      {f.notes && <p className="text-slate-700 whitespace-pre-line break-words">{f.notes}</p>}
      {f.outcome && <p className="text-slate-700 whitespace-pre-line break-words"><span className="font-semibold">{f.status === 'CANCELLED' ? 'Reason:' : 'Result:'}</span> {f.outcome}</p>}
      {f.closedAt && <p className="text-[11px] text-slate-500">{f.closedBy ?? 'Closed'} · {fmtDateTime(f.closedAt)}</p>}
      {f.status === 'PLANNED' && data.canEdit && (open?.id === f.id ? (
        <div className="pt-1">
          {open.what === 'result' ? <FollowUpResultForm leadId={leadId} followUpId={f.id} onDone={done} onCancel={() => setOpen(null)} />
            : open.what === 'edit' ? <FollowUpPlanForm leadId={leadId} item={f} onDone={done} onCancel={() => setOpen(null)} />
              : <FollowUpCancelForm leadId={leadId} followUpId={f.id} onDone={done} onCancel={() => setOpen(null)} />}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={btn.primary} onClick={() => setOpen({ id: f.id, what: 'result' })} data-testid="fu-result">Add result</button>
          <button type="button" className={btn.secondary} onClick={() => setOpen({ id: f.id, what: 'edit' })} data-testid="fu-change">Change</button>
          <button type="button" className={btn.secondary} onClick={() => setOpen({ id: f.id, what: 'cancel' })} data-testid="fu-cancel">Not needed</button>
        </div>
      ))}
    </li>
  );

  return (
    <div className="space-y-4" data-testid="followup-planner">
      <section aria-labelledby="fu-planned-h" className="space-y-2">
        <h3 id="fu-planned-h" className="text-xs font-bold text-slate-800">Planned</h3>
        {planned.length === 0
          ? <p className="text-xs text-slate-500" data-testid="fu-none">No follow-up is planned for this lead.</p>
          : <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{planned.map(row)}</ul>}
      </section>
      {data.canEdit ? (
        <section aria-labelledby="fu-new-h" className="rounded-xl border border-slate-200 p-3 space-y-3">
          <h3 id="fu-new-h" className="text-xs font-bold text-slate-800">Plan a follow-up</h3>
          <FollowUpPlanForm leadId={leadId} start={start} onDone={done} />
        </section>
      ) : <p className="text-xs text-slate-500" data-testid="fu-locked">Follow-ups of this lead cannot be changed by you now.</p>}
      {closed.length > 0 && (
        <section aria-labelledby="fu-closed-h" className="space-y-2">
          <h3 id="fu-closed-h" className="text-xs font-bold text-slate-800">Earlier follow-ups</h3>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{closed.map(row)}</ul>
        </section>
      )}
    </div>
  );
};
