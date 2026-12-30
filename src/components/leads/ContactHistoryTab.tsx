import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  INTERACTION_CHANNELS, INTERACTION_CHANNEL_LABELS, INTERACTION_OUTCOMES, INTERACTION_OUTCOME_LABELS,
  type InteractionChannel, type InteractionOutcome, type LeadInteractions
} from '../../../shared/leadInteraction';
import { leadInteractionsApi } from '../../lib/api/leadInteractions';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill, selectCls } from '../team-member/pipeline/shared';

const OUTCOME_TONE: Record<InteractionOutcome, 'slate' | 'indigo' | 'orange' | 'green' | 'red'> = {
  CONNECTED: 'green', REPLIED: 'green', MET: 'green', MESSAGE_SENT: 'indigo', CALL_BACK_LATER: 'orange', NO_ANSWER: 'slate', BUSY: 'slate', NOT_REACHABLE: 'slate', WRONG_NUMBER: 'red'
};
const inputCls = `${selectCls} w-full`;

/**
 * The contact history of a lead: how many times it was contacted, the last contact, a form to log the next one and the list. Entries are never edited
 * (a wrong one is answered by a new one); the database decides who may log and read.
 */
export const ContactHistoryTab: React.FC<{ leadId: string; onLogged?: () => void; /** Raised by "Add interaction": puts the cursor in the form. */ start?: number }> = ({ leadId, onLogged, start = 0 }) => {
  const [data, setData] = useState<LeadInteractions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<InteractionChannel>('CALL');
  const [outcome, setOutcome] = useState<InteractionOutcome | ''>('');
  const [summary, setSummary] = useState('');
  const [requirements, setRequirements] = useState('');
  const [objections, setObjections] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextAt, setNextAt] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    leadInteractionsApi.get(leadId).then(d => { setData(d); setError(null); }, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(load, [load]);
  const first = useRef<HTMLSelectElement>(null);
  const ready = !!data?.canLog;
  useEffect(() => { if (start && ready) first.current?.focus(); }, [start, ready]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outcome) return;
    setBusy(true);
    setError(null);
    try {
      setData(await leadInteractionsApi.add(leadId, {
        channel, outcome, summary: summary.trim(),
        requirements: requirements.trim() || undefined, objections: objections.trim() || undefined,
        nextAction: nextAction.trim() || undefined, nextActionAt: nextAt ? new Date(nextAt).toISOString() : undefined
      }));
      setOutcome(''); setSummary(''); setRequirements(''); setObjections(''); setNextAction(''); setNextAt('');
      onLogged?.();
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data && error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-xs text-slate-500">Loading contact history...</p>;

  return (
    <div className="space-y-4" data-testid="contact-history">
      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
          <dt className="text-slate-500">Times contacted</dt>
          <dd className="text-lg font-bold text-slate-900" data-testid="contact-count">{data.count}</dd>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
          <dt className="text-slate-500">Last contacted</dt>
          <dd className="font-bold text-slate-900" data-testid="contact-last">{data.lastContactedAt ? fmtDateTime(data.lastContactedAt) : 'Never'}</dd>
        </div>
      </dl>

      {data.canLog && (
        <form onSubmit={e => void save(e)} className="rounded-xl border border-slate-200 p-3 space-y-3" aria-label="Log a contact" data-testid="contact-form">
          <h3 className="text-xs font-bold text-slate-800">Log a contact</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>How *</span>
              <select ref={first} className={inputCls} value={channel} onChange={e => setChannel(e.target.value as InteractionChannel)} disabled={busy} data-testid="contact-channel">
                {INTERACTION_CHANNELS.map(c => <option key={c} value={c}>{INTERACTION_CHANNEL_LABELS[c]}</option>)}
              </select>
            </label>
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>What happened *</span>
              <select className={inputCls} value={outcome} onChange={e => setOutcome(e.target.value as InteractionOutcome | '')} disabled={busy} data-testid="contact-outcome">
                <option value="">Choose</option>
                {INTERACTION_OUTCOMES.map(o => <option key={o} value={o}>{INTERACTION_OUTCOME_LABELS[o]}</option>)}
              </select>
            </label>
          </div>
          <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
            <span>Notes: what was discussed *</span>
            <textarea className={`${inputCls} min-h-[4rem]`} value={summary} maxLength={2000} onChange={e => setSummary(e.target.value)} disabled={busy} data-testid="contact-summary" />
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>Customer requirements</span>
              <textarea className={`${inputCls} min-h-[3rem]`} value={requirements} maxLength={2000} onChange={e => setRequirements(e.target.value)} disabled={busy} data-testid="contact-requirements" />
            </label>
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>Objections</span>
              <textarea className={`${inputCls} min-h-[3rem]`} value={objections} maxLength={2000} onChange={e => setObjections(e.target.value)} disabled={busy} data-testid="contact-objections" />
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>Next action</span>
              <input className={inputCls} value={nextAction} maxLength={500} onChange={e => setNextAction(e.target.value)} disabled={busy} data-testid="contact-next-action" />
            </label>
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>Next action on (sets the follow-up)</span>
              <input type="datetime-local" className={inputCls} value={nextAt} onChange={e => setNextAt(e.target.value)} disabled={busy} data-testid="contact-next-at" />
            </label>
          </div>
          {error && <ErrorBanner message={error} />}
          <button type="submit" className={btn.primary} disabled={busy || !outcome || summary.trim().length < 3} data-testid="contact-save">
            {busy ? 'Saving...' : 'Save contact'}
          </button>
        </form>
      )}

      {data.items.length === 0 ? (
        <p className="text-xs text-slate-500" data-testid="contact-empty">No contact has been logged for this lead yet.</p>
      ) : (
        <ol className="space-y-3" data-testid="contact-list" aria-label="Contact history">
          {data.items.map(i => (
            <li key={i.id} className="rounded-xl border border-slate-200 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900">{INTERACTION_CHANNEL_LABELS[i.channel]}</span>
                <Pill tone={OUTCOME_TONE[i.outcome]}>{INTERACTION_OUTCOME_LABELS[i.outcome]}</Pill>
                <span className="text-slate-500">{i.by ?? 'Someone'} · {fmtDateTime(i.at)}</span>
              </div>
              <p className="text-xs text-slate-800 whitespace-pre-line break-words">{i.summary}</p>
              {i.requirements && <p className="text-[11px] text-slate-600 whitespace-pre-line break-words"><span className="font-semibold">Requirements:</span> {i.requirements}</p>}
              {i.objections && <p className="text-[11px] text-slate-600 whitespace-pre-line break-words"><span className="font-semibold">Objections:</span> {i.objections}</p>}
              {(i.nextAction || i.nextActionAt) && (
                <p className="text-[11px] text-slate-600 break-words"><span className="font-semibold">Next:</span> {i.nextAction ?? 'Follow up'}{i.nextActionAt ? ` · ${fmtDateTime(i.nextActionAt)}` : ''}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
