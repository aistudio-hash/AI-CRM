import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { OnlinePayment, OnlinePaymentSettings } from '../../../shared/contracts';
import { api } from '../../lib/api/client';
import { userMessage } from '../../lib/feedback/errors';
import { rupees } from '../../lib/income';
import { toast } from '../feedback/AppFeedback';
import { PageTitle } from '../layout/shell';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcSelect } from '../telecaller/ui';

/**
 * Accounts > Payments > Online payments (20270628000300): what clients paid from their quotation link, each with its invoice, and what still needs a
 * person. The money, the invoice and the income are the usual Accounts records; this page only follows them. Retry never charges a client again.
 */
type Filter = 'ALL' | 'PAID' | 'ATTENTION' | 'OPEN';
const FILTERS: [Filter, string][] = [['ALL', 'All'], ['ATTENTION', 'Needs attention'], ['PAID', 'Paid'], ['OPEN', 'Not paid yet']];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-');
const EVENT: Record<string, string> = { ORDER_CREATED: 'Payment started', CAPTURED: 'Payment verified', PENDING: 'Waiting for the bank', FAILED: 'Payment failed', CANCELLED: 'Closed by the client',
  MISMATCH: 'Wrong amount', DUPLICATE: 'Paid twice', BOOKED: 'Booked', BOOK_FAILED: 'Could not be booked' };
const STATE = { PENDING: 'Waiting for the bank', FAILED: 'Last try failed', CANCELLED: 'Client closed the window' } as const;

/** The parts of the automatic invoice, in words. */
function delivery(p: OnlinePayment): { text: string; done: boolean } {
  if (p.bookStatus !== 'DONE') return { text: '', done: false };
  const mail = p.email === 'SENT' ? 'e-mailed' : p.email === 'FAILED' || p.email === 'NOT_SENT' ? 'e-mail not sent' : 'e-mail waiting';
  const wa = !p.whatsapp ? 'WhatsApp not requested' : ['ACCEPTED', 'DELIVERED', 'READ'].includes(p.whatsapp) ? 'WhatsApp sent' : p.whatsapp === 'DRY_RUN' ? 'WhatsApp in test mode' : p.whatsapp === 'FAILED' ? 'WhatsApp failed' : 'WhatsApp waiting';
  return { text: p.pdf === 'STORED' ? `PDF ready, ${mail}, ${wa}` : 'PDF not ready', done: p.pdf === 'STORED' && p.email === 'SENT' };
}

const Settings: React.FC<{ s: OnlinePaymentSettings; onSaved: (s: OnlinePaymentSettings) => void }> = ({ s, onSaved }) => {
  const [enabled, setEnabled] = useState(s.enabled);
  const [actor, setActor] = useState(s.actorId ?? '');
  const [busy, setBusy] = useState(false);
  const live = s.ready && s.server.ready;
  const save = async () => {
    setBusy(true);
    try { onSaved(await api.post<OnlinePaymentSettings>('/accounts/online-payments/settings', { enabled, actorId: actor || null })); toast.success('Saved.'); }
    catch (e) { toast.error(userMessage(e, 'The settings could not be saved.')); } finally { setBusy(false); }
  };
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-label="Online payment settings">
      <p className="text-sm text-slate-700" data-testid="online-payment-status">
        <b className={live ? 'text-emerald-700' : 'text-amber-800'}>{live ? (s.server.mode === 'TEST' ? 'On, in Razorpay Test Mode' : 'On, real payments') : 'Clients cannot pay online yet'}</b>
        {!s.server.ready && s.server.problem ? ` ${s.server.problem}` : ''}{s.server.ready && !s.ready ? ' Choose who automatic payments are booked under and switch it on.' : ''}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[14rem] flex-1 text-xs font-semibold text-slate-600">Automatic payments are booked under
          <select className={`${tcSelect} mt-1 w-full`} value={actor} disabled={!s.canEdit || busy} onChange={e => setActor(e.target.value)}>
            <option value="">Choose an Accounts member</option>{s.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <label className="flex h-11 items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="rounded border-slate-300" checked={enabled} disabled={!s.canEdit || busy} onChange={e => setEnabled(e.target.checked)} /> Clients can pay online</label>
        {s.canEdit && <button type="button" className={tcBtn.primary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>}
      </div>
      {!s.canEdit && <p className="text-xs text-slate-500">The Accounts Department Head or the Super Admin can change this.</p>}
    </section>
  );
};

export const OnlinePayments: React.FC = () => {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; items: OnlinePayment[] } | null>(null);
  const [settings, setSettings] = useState<OnlinePaymentSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await api.get<{ total: number; items: OnlinePayment[] }>(`/accounts/online-payments?filter=${filter}&page=${page}&pageSize=20`)); }
    catch (e) { setError(userMessage(e, 'The online payments could not be loaded.')); }
  }, [filter, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.get<OnlinePaymentSettings>('/accounts/online-payments/settings').then(setSettings, () => undefined); }, []);
  const retry = async (p: OnlinePayment) => {
    setBusy(p.id);
    try {
      const r = await api.post<{ steps: { step: string; status: string; message: string | null }[] }>(`/accounts/online-payments/${p.id}/retry`, {});
      const left = r.steps.filter(s => s.status !== 'DONE');
      if (left.length) toast.error(left.map(s => s.message ?? `${s.step} is not done yet.`).join(' ')); else toast.success('Everything of this payment is done.');
    } catch (e) { toast.error(userMessage(e, 'It could not be finished. Please try again.')); }
    finally { setBusy(null); await load(); }
  };
  return (
    <div className="space-y-4">
      <PageTitle title="Online payments" subtitle="Quotations clients paid from their proposal link." />
      {settings && <Settings key={`${settings.actorId}-${settings.enabled}`} s={settings} onSaved={setSettings} />}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter payments">
        {FILTERS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(1); }}
          className={`h-9 rounded-full border px-3.5 text-[13px] font-semibold ${filter === id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>{label}</button>)}
      </div>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {!data && !error && <Spinner />}
      {data && data.items.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">{filter === 'ATTENTION' ? 'Nothing needs attention.' : 'No online payment here yet.'}</p>}
      <ul className="space-y-2.5">
        {data?.items.map(p => {
          const d = delivery(p);
          const paid = p.status === 'PAID';
          const problem = p.bookStatus === 'FAILED' || p.bookStatus === 'DUPLICATE' ? p.bookError : !paid && p.lastError ? p.lastError : null;
          return (
            <li key={p.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1"><p className="break-words text-sm font-bold text-slate-900">{p.customer}</p>
                  <p className="text-xs text-slate-600">{p.quotationNo}{p.associate ? `, ${p.associate}` : ''}{p.mode === 'TEST' ? ', test payment' : ''}</p></div>
                <div className="text-right"><p className="text-base font-extrabold tabular-nums text-slate-900">{rupees(p.amount)}</p>
                  <p className={`text-xs font-semibold ${p.bookStatus === 'DUPLICATE' || p.bookStatus === 'FAILED' ? 'text-rose-700' : paid ? 'text-emerald-700' : 'text-slate-600'}`}>
                    {p.bookStatus === 'DUPLICATE' ? 'Paid twice, refund it' : paid ? `Paid ${when(p.paidAt)}` : p.lastState ? STATE[p.lastState] : 'Not paid yet'}</p></div>
              </div>
              {problem && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{problem}</p>}
              {paid && <p className="mt-2 text-xs text-slate-700">{p.invoiceNumber ? <b>Invoice {p.invoiceNumber}</b> : p.bookStatus === 'DUPLICATE' ? null : <b>No invoice yet</b>}{d.text ? `. ${d.text}.` : ''}
                {p.onboarding === 'STARTED' ? ' Onboarding started.' : p.onboarding && p.onboarding !== 'NOT_NEEDED' ? ` Onboarding waits: ${p.onboarding}` : ''}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <details className="min-w-0 flex-1 text-xs text-slate-600"><summary className="cursor-pointer font-semibold text-slate-700">History</summary>
                  <ul className="mt-1.5 space-y-1">{p.events.map((e, i) => <li key={i} className="break-words">{when(e.at)}: {EVENT[e.kind] ?? e.kind}{e.detail ? ` (${e.detail})` : ''}</li>)}{p.reference && <li className="break-all">Razorpay {p.reference}</li>}</ul></details>
                {paid && p.bookStatus !== 'DUPLICATE' && !d.done && <button type="button" className={tcBtn.row} disabled={busy !== null} onClick={() => void retry(p)}><RefreshCw className={`h-3.5 w-3.5 ${busy === p.id ? 'animate-spin' : ''}`} aria-hidden="true" /> {busy === p.id ? 'Working…' : 'Retry'}</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {data && data.total > 20 && <Pager page={page} pageSize={20} total={data.total} noun="payments" onPage={setPage} />}
    </div>
  );
};
