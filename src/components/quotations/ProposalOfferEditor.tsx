import React, { useEffect, useRef, useState } from 'react';
import { Gift } from 'lucide-react';
import type { ProposalOfferSettings } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { proposalsApi } from '../../lib/api/proposals';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';

/** A datetime-local value (the browser's own time zone) from an ISO time, and back. */
const toLocal = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * The client's offer on the proposal: a percentage and a deadline. The database allows it only within the approved discount limits of the quoted
 * services (catalogue package or Department Head price list), never on a line that has its own discount, and stops it at the deadline. Shown on the
 * client's link at once, without publishing again.
 */
export const ProposalOfferEditor: React.FC<{ proposalId: string; editable: boolean }> = ({ proposalId, editable }) => {
  const [info, setInfo] = useState<ProposalOfferSettings | null | undefined>(undefined);
  const [pct, setPct] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);

  const take = (o: ProposalOfferSettings) => { setInfo(o); setPct(o.pct ? String(o.pct) : ''); setUntil(toLocal(o.until)); };
  useEffect(() => { proposalsApi.offer(proposalId).then(take, () => setInfo(null)); }, [proposalId]);

  const save = async (remove: boolean) => {
    if (lock.current) return;
    const n = Number(pct);
    if (!remove && !(n > 0 && n <= 100)) { setError('Enter the offer between 1 and 100 %.'); return; }
    if (!remove && !until) { setError('Choose the offer deadline.'); return; }
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      take(await proposalsApi.setOffer(proposalId, remove ? null : n, remove ? null : new Date(until).toISOString()));
      setNotice(remove ? 'Offer removed from the client page.' : 'Offer saved. The client sees it on the same link now.');
    } catch (e) { setError(errorMessage(e)); } finally { lock.current = false; setBusy(false); }
  };

  // the older database (before 20270604000300) has no offer: nothing to show
  if (info === null) return null;
  return (
    <div className="rounded-xl border border-slate-200 p-4" data-testid="proposal-offer">
      <p className="flex items-center gap-2 font-semibold text-slate-800"><Gift className="w-4 h-4 text-amber-600" aria-hidden="true" /> Client offer</p>
      <p className="mt-0.5 text-sm text-slate-600">
        When the client first opens the link, an automatic 5–10 % offer starts on every product, valid until the end of the third day. Change or remove it
        here; up to 10 % needs no approval, more needs an approved discount limit{info?.maxPct != null ? ` (highest allowed here: ${info.maxPct} %)` : ''}. It stops at the deadline.
      </p>
      {info?.active && info.pct && info.until && <p className="mt-2 text-sm font-semibold text-emerald-700">Live: {info.pct} % until {when(info.until)} · applies to {info.eligibleLines} of {info.lines} quoted services.</p>}
      {info?.pct && !info.active && info.until && <p className="mt-2 text-sm font-semibold text-slate-500">Ended on {when(info.until)}.</p>}
      {editable && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm font-medium text-slate-700">Offer %
            <input className={`${tcInput} mt-1 w-28`} inputMode="decimal" value={pct} onChange={e => setPct(e.target.value)} placeholder="10" aria-label="Offer percentage" /></label>
          <label className="text-sm font-medium text-slate-700">Deadline
            <input className={`${tcInput} mt-1`} type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} aria-label="Offer deadline" /></label>
          <button type="button" className={tcBtn.primary} disabled={busy} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save offer'}</button>
          {info?.pct ? <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => void save(true)}>Remove</button> : null}
        </div>
      )}
      {error && <div className="mt-2"><ErrorBanner message={error} /></div>}
      {notice && <p className="mt-2 text-sm text-emerald-700" role="status">{notice}</p>}
    </div>
  );
};
