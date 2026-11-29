import React, { useCallback, useEffect, useState } from 'react';
import { Send, Undo2 } from 'lucide-react';
import { CLAIM_STATUS_LABEL, claimNoteError, incomeApi, rupees, type ClaimableRule, type IncentiveClaim } from '../../lib/income';
import { Paged } from '../common/Paged';
import { confirmAction } from '../feedback/AppFeedback';

/**
 * Claim an incentive (migration 20270314000100), in the Wallet: the custom incentives the MD defined that reach this person, a short form
 * (what you did, when), and their claims with status. The CEO of their department decides; an approved claim is credited to the Wallet like
 * any incentive. The database checks everything again (who may claim, dates, duplicates).
 */
const btn = {
  primary: 'inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50',
  secondary: 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50'
};
const input = 'w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dateText = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const TONE: Record<IncentiveClaim['status'], string> = {
  PENDING: 'bg-amber-50 text-amber-800', APPROVED: 'bg-emerald-50 text-emerald-800', REJECTED: 'bg-rose-50 text-rose-700',
  WITHDRAWN: 'bg-slate-100 text-slate-600', REVOKED: 'bg-slate-100 text-slate-600'
};

const ClaimForm: React.FC<{ rule: ClaimableRule; onCancel: () => void; onSent: () => void }> = ({ rule, onCancel, onSent }) => {
  const [note, setNote] = useState('');
  const [on, setOn] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const bad = claimNoteError(note);
    if (bad) { setError(bad); return; }
    setSaving(true); setError(null);
    try {
      await incomeApi.claimSubmit({ ruleId: rule.ruleId, note: note.trim(), occurredOn: on });
      onSent();
    } catch (err) {
      setError(msg(err)); setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} aria-label={`Claim ${rule.name}`} className="mt-3 space-y-3 rounded-xl border border-blue-100 bg-blue-50/40 p-3">
      <label className="block text-sm font-medium text-slate-700">What you did
        <textarea className={`${input} h-24 py-2`} aria-label="What you did" maxLength={2000} value={note} onChange={e => setNote(e.target.value)}
          placeholder="Who, what, and any proof (for example a link)" />
      </label>
      <label className="block text-sm font-medium text-slate-700">When it happened
        <input className={`${input} h-10 sm:w-48`} type="date" aria-label="When it happened" max={today()} value={on} onChange={e => setOn(e.target.value)} required />
      </label>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={btn.primary} disabled={saving}><Send className="w-4 h-4" aria-hidden="true" /> {saving ? 'Sending…' : 'Send claim'}</button>
      </div>
    </form>
  );
};

export const ClaimIncentive: React.FC = () => {
  const [rules, setRules] = useState<ClaimableRule[] | null>(null);
  const [mine, setMine] = useState<IncentiveClaim[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([incomeApi.claimable(), incomeApi.claimsMine()])
      .then(([r, m]) => { setRules(r); setMine(m); setError(null); })
      .catch(err => setError(msg(err)));
  }, []);
  useEffect(() => { load(); }, [load]);
  const withdraw = async (c: IncentiveClaim) => {
    const ok = await confirmAction({ title: `Withdraw your claim for "${c.rule.name}"?`, description: 'The CEO will not see it any more.', confirmLabel: 'Withdraw', cancelLabel: 'Keep it' });
    if (!ok) return;
    try { await incomeApi.claimWithdraw(c.id); setNotice('Claim withdrawn.'); load(); } catch (err) { setError(msg(err)); }
  };

  return (
    <div className="space-y-4">
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <section aria-label="Incentives you can claim" className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">Incentives you can claim</h2>
        <p className="text-xs text-slate-500 mt-0.5">Rewards the MD set up. Claim one when you have done it; the CEO of your department decides.</p>
        {!rules && !error && <p className="py-3 text-sm text-slate-500">Loading…</p>}
        {rules && rules.length === 0 && <p className="py-4 text-center text-sm text-slate-500">Nothing to claim right now.</p>}
        {rules && rules.length > 0 && (
          <ul className="mt-2 divide-y divide-slate-100">
            {rules.map(r => (
              <li key={r.ruleId} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 break-words">{r.name}</p>
                    {r.description && <p className="text-xs text-slate-600 break-words">{r.description}</p>}
                    <p className="text-xs text-slate-500">{rupees(r.myAmount)} per approved claim</p>
                  </div>
                  {open !== r.ruleId && <button type="button" className={btn.secondary} onClick={() => { setOpen(r.ruleId); setNotice(null); }}>Claim</button>}
                </div>
                {open === r.ruleId && (
                  <ClaimForm rule={r} onCancel={() => setOpen(null)} onSent={() => { setOpen(null); setNotice('Claim sent. The CEO of your department decides.'); load(); }} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="My claims" className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">My claims</h2>
        {mine.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">No claims yet.</p> : (
          <Paged items={mine} noun="claims">{rows => (
            <ul className="mt-2 divide-y divide-slate-100">
              {rows.map(c => (
                <li key={c.id} className="py-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 break-words">{c.rule.name} · {dateText(c.occurredOn)}</p>
                    <p className="text-xs text-slate-600 break-words">{c.note}</p>
                    {c.decisionNote && <p className="text-xs text-slate-500 break-words">Note: {c.decisionNote}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {c.status === 'APPROVED' && c.amount != null && <span className="text-sm font-bold tabular-nums text-slate-900">{rupees(c.amount)}</span>}
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[c.status]}`}>{CLAIM_STATUS_LABEL[c.status]}</span>
                    {c.status === 'PENDING' && (
                      <button type="button" className={btn.secondary} onClick={() => void withdraw(c)} aria-label={`Withdraw claim for ${c.rule.name}`}>
                        <Undo2 className="w-4 h-4" aria-hidden="true" /> Withdraw
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}</Paged>
        )}
      </section>
    </div>
  );
};

export default ClaimIncentive;
