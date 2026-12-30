import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LeadPitch, PipelineCustomerDetail } from '../../../shared/contracts';
import type { LeadInteractions } from '../../../shared/leadInteraction';
import { leadInteractionsApi } from '../../lib/api/leadInteractions';
import { pipelineApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { FollowUpPlanner } from './FollowUpPlanner';
import { btn, ErrorBanner, formatFollowUp, notifyPipelineChanged, Pill, selectCls } from '../team-member/pipeline/shared';

interface Planned { key: string; at: string; what: string; by: string | null; from: 'Contact' | 'Pitch' }

/** Every follow-up date noted with a contact or a pitch, latest first. */
export const plannedFollowUps = (contacts: LeadInteractions | null, pitches: LeadPitch[]): Planned[] =>
  [
    ...(contacts?.items ?? []).filter(i => i.nextActionAt).map(i => ({ key: `c${i.id}`, at: i.nextActionAt as string, what: i.nextAction ?? 'Follow up', by: i.by ?? null, from: 'Contact' as const })),
    ...pitches.filter(p => p.followUpAt).map(p => ({ key: `p${p.id}`, at: p.followUpAt as string, what: p.nextAction ?? 'Follow up', by: p.author?.fullName ?? null, from: 'Pitch' as const }))
  ].sort((a, b) => b.at.localeCompare(a.at));

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** The follow-ups of a lead. On a database without them (20270711000100 not run yet) the tab keeps what it had: the one date. */
export const FollowUpsTab: React.FC<{ lead: PipelineCustomerDetail; start?: number; onSaved: () => void }> = props => (
  <FollowUpPlanner key={props.lead.id} leadId={props.lead.id} nextAt={props.lead.nextFollowUpAt} start={props.start} onSaved={props.onSaved} fallback={<FollowUpDate {...props} />} />
);

/**
 * Without the follow-ups: the next one (the lead's follow-up date, the one the lists and reminders use), a box to set or clear it, and the ones noted with
 * earlier contacts and pitches. Nothing new is stored: the date goes through the existing lead update, which the database allows or refuses.
 */
const FollowUpDate: React.FC<{ lead: PipelineCustomerDetail; start?: number; onSaved: () => void }> = ({ lead, start = 0, onSaved }) => {
  const [contacts, setContacts] = useState<LeadInteractions | null>(null);
  const [pitches, setPitches] = useState<LeadPitch[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [missing, setMissing] = useState(false);
  const [at, setAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const load = useCallback(() => {
    // one of the two may be closed to the role or not in the database yet: the other is still shown, and the gap is said
    void Promise.allSettled([leadInteractionsApi.get(lead.id), pipelineApi.leadPitches(lead.id)]).then(([c, p]) => {
      if (c.status === 'fulfilled') setContacts(c.value);
      if (p.status === 'fulfilled') setPitches(p.value);
      setMissing(c.status === 'rejected' || p.status === 'rejected');
      setLoaded(true);
    });
  }, [lead.id]);
  useEffect(load, [load]);
  useEffect(() => { if (start) box.current?.focus(); }, [start]);

  const locked = lead.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION';
  const next = formatFollowUp(lead.nextFollowUpAt);
  const overdue = !!lead.nextFollowUpAt && new Date(lead.nextFollowUpAt).getTime() < Date.now();
  const list = plannedFollowUps(contacts, pitches);

  const save = async (value: string | null) => {
    if (value && new Date(value).getTime() <= Date.now()) return setError('Choose a date and time in the future.');
    setBusy(true);
    setError(null);
    try {
      await pipelineApi.updateLead(lead.id, { nextFollowUpAt: value ? new Date(value).toISOString() : null });
      setAt('');
      notifyPipelineChanged();
      onSaved();
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="followups">
      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs">
        <div className="text-slate-500">Next follow-up</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-2" data-testid="followup-next">
          <span className="text-sm font-bold text-slate-900">{lead.nextFollowUpAt ? fmtDateTime(lead.nextFollowUpAt) : 'Not planned'}</span>
          {lead.nextFollowUpAt && <Pill tone={overdue ? 'red' : next.urgent ? 'orange' : 'indigo'}>{overdue ? 'Overdue' : next.urgent ? 'Today' : 'Planned'}</Pill>}
        </div>
      </div>

      {locked ? (
        <p className="text-xs text-slate-500">The lead is with Accounts for payment confirmation, so the follow-up cannot be changed now.</p>
      ) : (
        <form onSubmit={e => { e.preventDefault(); if (at) void save(at); }} className="rounded-xl border border-slate-200 p-3 space-y-3" aria-label="Plan the next follow-up">
          <label className="text-[11px] font-semibold text-slate-600 space-y-1 block sm:max-w-xs">
            <span>{lead.nextFollowUpAt ? 'Move the follow-up to' : 'Follow up on'}</span>
            <input ref={box} type="datetime-local" className={`${selectCls} w-full`} min={localNow()} value={at} onChange={e => { setAt(e.target.value); setError(null); }} disabled={busy} data-testid="followup-at" />
          </label>
          {error && <ErrorBanner message={error} />}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={btn.primary} disabled={busy || !at} data-testid="followup-save">{busy ? 'Saving...' : 'Save follow-up'}</button>
            {lead.nextFollowUpAt && <button type="button" className={btn.secondary} onClick={() => void save(null)} disabled={busy} data-testid="followup-clear">Remove the date</button>}
          </div>
          <p className="text-[11px] text-slate-500">To note what was said and what happens next, log the contact or the pitch: its next action and date are listed below.</p>
        </form>
      )}

      <section aria-labelledby="followups-h" className="space-y-2">
        <h3 id="followups-h" className="text-xs font-bold text-slate-800">Noted with contacts and pitches</h3>
        {!loaded ? (
          <p className="text-xs text-slate-500">Loading follow-ups...</p>
        ) : (
          <>
            {missing && <p className="text-xs text-amber-700" data-testid="followup-missing">Part of this list could not be read. Open Contact History or Product Pitch to see why.</p>}
            {list.length === 0 ? (
              !missing && <p className="text-xs text-slate-500" data-testid="followup-empty">No follow-up has been noted yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200" data-testid="followup-list">
                {list.map(f => (
                  <li key={f.key} className="px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{fmtDateTime(f.at)}</span>
                      <Pill tone="slate">{f.from}</Pill>
                      {f.by && <span className="text-slate-500">{f.by}</span>}
                    </div>
                    <p className="mt-0.5 text-slate-700 break-words">{f.what}</p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
};
