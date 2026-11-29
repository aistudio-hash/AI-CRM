import React, { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { CLAIM_STATUS_LABEL, FUNCTION_LABEL, incomeApi, rupees, type IncentiveClaim } from '../../lib/income';
import { Pager } from '../team-member/pipeline/shared';
import { confirmAction } from '../feedback/AppFeedback';

/**
 * Claims to decide (migration 20270314000100): a CEO (Operations Head) sees the custom-incentive claims of the people in the departments
 * they own; the MD sees all. Approve credits each level its share in the Wallet; a rejection needs a note for the employee. The database
 * checks who may decide (never one's own claim) and refuses a second decision.
 */
const PAGE = 10;
const btn = {
  primary: 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50',
  secondary: 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50'
};
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
const dateText = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const ClaimRow: React.FC<{ c: IncentiveClaim; onDone: (text: string) => void }> = ({ c, onDone }) => {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean) => {
    if (busy) return;
    setError(null);
    if (!approve && !note.trim()) { setError('Add a note for the employee'); return; }
    if (approve) {
      const ok = await confirmAction({
        title: `Approve ${c.claimant.name}'s claim?`,
        description: `"${c.rule.name}" will be credited to everyone in their chain, in their Wallets.`,
        confirmLabel: 'Approve', cancelLabel: 'Cancel'
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await incomeApi.claimDecide(c.id, approve, note.trim());
      onDone(approve ? `${c.claimant.name}'s claim approved.` : `${c.claimant.name}'s claim rejected.`);
    } catch (err) {
      setError(msg(err)); setBusy(false);
    }
  };
  return (
    <li className="py-3" data-testid="claim-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 break-words">{c.claimant.name} · {c.rule.name}</p>
          <p className="text-xs text-slate-500">
            {FUNCTION_LABEL[c.rule.departmentFunction]}{c.claimant.department ? ` · ${c.claimant.department}` : ''} · happened {dateText(c.occurredOn)}
            {c.amount != null && c.status === 'PENDING' ? ` · ${rupees(c.amount)} to them if approved` : ''}
          </p>
          <p className="mt-1 text-sm text-slate-800 whitespace-pre-wrap break-words">{c.note}</p>
          {c.status !== 'PENDING' && (
            <p className="mt-1 text-xs text-slate-600">{CLAIM_STATUS_LABEL[c.status]}{c.decidedBy ? ` by ${c.decidedBy}` : ''}{c.decisionNote ? `: ${c.decisionNote}` : ''}</p>
          )}
        </div>
      </div>
      {c.status === 'PENDING' && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[12rem] text-xs font-medium text-slate-600">Note for the employee (needed to reject)
            <input className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm" value={note} maxLength={2000} onChange={e => setNote(e.target.value)}
              aria-label={`Note for ${c.claimant.name}`} />
          </label>
          <button type="button" className={btn.primary} onClick={() => void decide(true)} disabled={busy}><Check className="w-4 h-4" aria-hidden="true" /> Approve</button>
          <button type="button" className={btn.secondary} onClick={() => void decide(false)} disabled={busy}><X className="w-4 h-4" aria-hidden="true" /> Reject</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </li>
  );
};

export const IncentiveClaimsToDecide: React.FC = () => {
  const [tab, setTab] = useState<'PENDING' | 'DECIDED'>('PENDING');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; items: IncentiveClaim[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    incomeApi.claimsToDecide(tab, (page - 1) * PAGE, PAGE).then(d => { setData(d); setError(null); }).catch(err => setError(msg(err)));
  }, [tab, page]);
  useEffect(() => { load(); }, [load]);

  return (
    <section aria-label="Claims to decide" className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Claims to decide</h2>
          <p className="text-xs text-slate-500 mt-0.5">Custom incentives your people claim. Approving credits everyone in their chain.</p>
        </div>
        <div className="inline-flex rounded-xl border border-slate-200 p-1" role="group" aria-label="Which claims">
          {(['PENDING', 'DECIDED'] as const).map(k => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => { setTab(k); setPage(1); setData(null); }}
              className={`h-8 px-3 rounded-lg text-xs font-semibold ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-700'}`}>{k === 'PENDING' ? 'Waiting' : 'Decided'}</button>
          ))}
        </div>
      </div>
      <div className="px-4">
        {done && <p role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{done}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
        {!data && !error && <p className="py-4 text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && (
          <p className="py-6 text-center text-sm text-slate-500">{tab === 'PENDING' ? 'No claims are waiting for you.' : 'No decided claims yet.'}</p>
        )}
        {data && data.items.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {data.items.map(c => <ClaimRow key={c.id} c={c} onDone={text => { setDone(text); load(); }} />)}
          </ul>
        )}
      </div>
      {data && data.total > PAGE && <Pager page={page} pageSize={PAGE} total={data.total} noun="claims" onPage={setPage} />}
    </section>
  );
};

export default IncentiveClaimsToDecide;
