import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, IndianRupee, Search, Send, Undo2 } from 'lucide-react';
import type { Paginated, PaymentFilter, PaymentMethod, PipelineCounts, PipelineCustomer } from '../../../../shared/contracts';
import { PAYMENT_METHODS } from '../../../../shared/contracts';
import { errorMessage } from '../../../lib/api/client';
import { pipelineApi, type PipelineQuery } from '../../../lib/api/endpoints';
import { rowOpen } from '../../../lib/rowClick';
import { CustomerQuickView } from './CustomerQuickView';
import { SendToAccountsDialog } from './SendToAccountsDialog';
import type { LeadsViewScope } from './LeadsView';
import {
  Avatar,
  blockDecimals,
  btn,
  Card,
  dayDiff,
  Dialog,
  ErrorBanner,
  Field,
  inputCls,
  money,
  notifyPipelineChanged,
  PAYMENT_METHOD_LABEL,
  Pager,
  Pill,
  relativeDays,
  selectCls,
  ServiceChips,
  shortDate,
  Spinner,
  todayIso,
  useDebounced,
  usePipelineRealtime,
  useServiceCatalog
} from './shared';

/** Same rules as the database (customers.fully_paid, customer_pipeline_counts). */
const isFullyPaid = (c: PipelineCustomer) => !!c.dealAmount && c.dealAmount > 0 && c.amountReceived >= c.dealAmount;
const paymentState = (c: PipelineCustomer): PaymentFilter => {
  if (isFullyPaid(c)) return 'PAID';
  if (c.paymentDueDate && dayDiff(c.paymentDueDate) < 0) return 'OVERDUE';
  return c.amountReceived > 0 ? 'PART_PAID' : 'AWAITING';
};
const PAYMENT_PILL = {
  AWAITING: { tone: 'orange', label: 'Awaiting' },
  PART_PAID: { tone: 'indigo', label: 'Part paid' },
  OVERDUE: { tone: 'red', label: 'Overdue' },
  PAID: { tone: 'green', label: 'Paid in full' }
} as const;

function dueText(iso: string | null): { text: string; cls: string } {
  if (!iso) return { text: '', cls: '' };
  const d = dayDiff(iso);
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} overdue`, cls: 'text-rose-700 font-semibold' };
  if (d === 0) return { text: 'Today', cls: 'text-orange-700 font-semibold' };
  if (d === 1) return { text: 'Tomorrow', cls: 'text-orange-700' };
  return { text: `In ${d} days`, cls: 'text-slate-500' };
}

export const PotentialView: React.FC<{
  counts: Pick<PipelineCounts, 'potential'> | null;
  ownOnly?: boolean;
  /** Super Admin / Department Head: a sub-department's potential customers, read only, with who added each. */
  scope?: LeadsViewScope;
}> = ({ counts, ownOnly, scope }) => {
  const [owner, setOwner] = useState(scope?.initialOwnerId || '');
  const { items: services, byCode } = useServiceCatalog();
  const [filter, setFilter] = useState<'' | PaymentFilter>('');
  const [search, setSearch] = useState('');
  const [service, setService] = useState('');
  const [sort, setSort] = useState<PipelineQuery['sort']>('dueDate');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [data, setData] = useState<Paginated<PipelineCustomer> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState<PipelineCustomer | null>(null);
  const [reasonFor, setReasonFor] = useState<PipelineCustomer | null>(null);
  const [paying, setPaying] = useState<PipelineCustomer | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [backingOut, setBackingOut] = useState<PipelineCustomer | null>(null);
  const debounced = useDebounced(search.trim());
  const seqRef = useRef(0);

  const load = useCallback(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    pipelineApi
      .list({ stage: 'POTENTIAL', ...(scope ? { departmentId: scope.departmentId, division: scope.division, ownerId: owner || undefined } : {}), mine: ownOnly || undefined, page, pageSize, search: debounced || undefined, service: service || undefined, payment: filter || undefined, sort })
      .then(
        r => seq === seqRef.current && setData(r),
        e => seq === seqRef.current && setError(errorMessage(e))
      )
      .finally(() => seq === seqRef.current && setLoading(false));
  }, [page, pageSize, debounced, service, filter, sort, ownOnly, scope?.departmentId, scope?.division, owner]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [debounced, service, filter, sort, pageSize, owner]);
  usePipelineRealtime(load);

  const cards: { key: '' | PaymentFilter; label: string; hint: string; dot: string }[] = [
    { key: '', label: 'All potential', hint: 'Every potential customer', dot: 'bg-slate-900' },
    { key: 'AWAITING', label: 'Awaiting payment', hint: 'No payment yet', dot: 'bg-orange-500' },
    { key: 'PART_PAID', label: 'Part paid', hint: 'Balance still due', dot: 'bg-indigo-500' },
    { key: 'OVERDUE', label: 'Overdue', hint: 'Past the due date', dot: 'bg-rose-500' },
    { key: 'PAID', label: 'Paid in full', hint: 'Ready to send to Accounts', dot: 'bg-emerald-500' }
  ];
  const items = data?.items || [];
  const allChecked = items.length > 0 && items.every(i => selected.has(i.id));
  const reminderTargets = items.filter(i => selected.has(i.id) && (i.whatsapp || i.phone));

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs text-slate-500">Pipeline / Potential</p>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">Potential customers</h1>
        <p className="text-sm text-slate-500 mt-0.5">{scope ? 'Every potential customer of this team. View only: the team members record the payments and send the customer to Accounts.' : 'Ready to buy. Record the payment the customer made, then send the customer to Accounts with the proof. Onboarding starts when Accounts confirms.'}</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" role="group" aria-label="Payment filter">
        {cards.map(c => {
          const active = filter === c.key;
          const n = counts ? (c.key ? counts.potential[c.key] : counts.potential.all) : null;
          return (
            <button
              key={c.key || 'ALL'}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(c.key)}
              className={`text-left p-4 rounded-2xl bg-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                active ? 'border-2 border-slate-900' : 'border border-slate-200/80 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
                {c.label}
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{n === null ? '-' : n.toLocaleString('en-IN')}</div>
              <div className="text-[11px] text-slate-500">{c.hint}</div>
            </button>
          );
        })}
      </div>

      <Card className="overflow-hidden">
        <div className="p-4 flex flex-col lg:flex-row gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search potential customers</span>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search customer, business, phone or service"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
          </label>
          <select aria-label="Filter by service" className={selectCls} value={service} onChange={e => setService(e.target.value)}>
            <option value="">All services</option>
            {services.map(s => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
          {scope?.members && (
            <select aria-label="Filter by team member" className={selectCls} value={owner} onChange={e => setOwner(e.target.value)}>
              <option value="">All team members</option>
              {scope.members.map(m => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Sort" className={selectCls} value={sort} onChange={e => setSort(e.target.value as PipelineQuery['sort'])}>
            <option value="dueDate">Due date (soonest)</option>
            <option value="newest">Recently moved</option>
            <option value="amount">Amount (highest)</option>
            <option value="name">Business name</option>
          </select>
          {!scope && selected.size > 0 && (
            <button
              type="button"
              className={btn.secondary}
              disabled={reminderTargets.length === 0}
              onClick={() => {
                // Opens one WhatsApp chat per selected customer (no messages are sent automatically).
                for (const c of reminderTargets) {
                  const due = c.dealAmount !== null ? money(c.dealAmount - c.amountReceived) : '';
                  const text = `Hello ${c.name}, a gentle reminder about the pending payment of ${due} due on ${shortDate(c.paymentDueDate)}. Thank you!`;
                  window.open(`https://wa.me/${(c.whatsapp || c.phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
                }
              }}
            >
              Send reminder ({reminderTargets.length})
            </button>
          )}
        </div>
        {error && (
          <div className="px-4 pb-4">
            <ErrorBanner message={error} onRetry={load} />
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[900px]">
            <thead className="text-[11px] text-slate-500 bg-slate-50/60">
              <tr>
                {!scope && (
                  <th scope="col" className="px-4 py-2.5 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      className="w-4 h-4 accent-indigo-600"
                      checked={allChecked}
                      onChange={() => setSelected(allChecked ? new Set() : new Set(items.map(i => i.id)))}
                    />
                  </th>
                )}
                <th scope="col" className="px-2 py-2.5 font-medium">Customer</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Services</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Amount</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Due date</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Payment</th>
                {scope && <th scope="col" className="px-4 py-2.5 font-medium">Added by / Owner</th>}
                <th scope="col" className="px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100" aria-busy={loading}>
              {loading && !data ? (
                <tr>
                  <td colSpan={scope ? 7 : 7}>
                    <Spinner label="Loading potential customers…" />
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                    {filter || debounced || service || owner ? 'No potential customers match these filters.' : scope ? 'No potential customers in this team yet.' : 'No potential customers yet. Move a lead here once they are ready to buy.'}
                  </td>
                </tr>
              ) : (
                items.map(c => {
                  const st = paymentState(c);
                  const withAccounts = c.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION';
                  const due = dueText(c.paymentDueDate);
                  const pct = c.dealAmount ? Math.min(100, Math.round((c.amountReceived / c.dealAmount) * 100)) : 0;
                  const fresh = dayDiff(c.stageChangedAt) === 0 && Date.now() - new Date(c.stageChangedAt).getTime() < 10 * 60000;
                  return (
                    <tr key={c.id} {...rowOpen(() => setViewing(c.id))} className={`${fresh ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'} focus-visible:bg-indigo-50/50 focus-visible:outline-none ${loading ? 'opacity-60' : ''}`}>
                      {!scope && <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.company || c.name}`}
                          className="w-4 h-4 accent-indigo-600"
                          checked={selected.has(c.id)}
                          onChange={() =>
                            setSelected(s => {
                              const n = new Set(s);
                              n.has(c.id) ? n.delete(c.id) : n.add(c.id);
                              return n;
                            })
                          }
                        />
                      </td>}
                      <td className="px-2 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={c.company || c.name} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 text-[13px]">{c.company || c.name}</div>
                            <div className="text-xs text-slate-500">
                              {c.name} · moved {fresh ? 'just now from Leads' : relativeDays(c.stageChangedAt)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <ServiceChips codes={c.services} catalog={byCode} />
                      </td>
                      <td className="px-4 py-3 min-w-[170px]">
                        <div className="font-bold text-slate-900">{money(c.dealAmount)}</div>
                        <div
                          className="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"
                          role="progressbar"
                          aria-label="Amount received"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {isFullyPaid(c)
                            ? `${money(c.amountReceived)} received · nothing due`
                            : c.amountReceived > 0
                              ? `${money(c.amountReceived)} received · ${money((c.dealAmount || 0) - c.amountReceived)} due`
                              : 'Nothing received yet'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{shortDate(c.paymentDueDate)}</div>
                        {!isFullyPaid(c) && <div className={due.cls}>{due.text}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Pill tone={PAYMENT_PILL[st].tone}>{PAYMENT_PILL[st].label}</Pill>
                          {c.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION' && <Pill tone="orange">With Accounts</Pill>}
                          {c.paymentWorkflow === 'RETURNED_FROM_ACCOUNTS' && (
                            <button type="button" className="text-[11px] font-semibold text-rose-700 underline underline-offset-2" onClick={e => { e.stopPropagation(); setReasonFor(c); }}>
                              Returned by Accounts - see why
                            </button>
                          )}
                        </div>
                      </td>
                      {scope && (
                        <td className="px-4 py-3 text-xs text-slate-700">
                          <div className="font-semibold">{c.createdBy?.fullName || '-'}</div>
                          {c.owner && c.owner.id !== c.createdBy?.id && <div className="text-slate-500">Owner: {c.owner.fullName}</div>}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        {scope ? (
                          <button type="button" className={btn.secondary} onClick={() => setViewing(c.id)} aria-label={`View potential customer ${c.company || c.name}`}>
                            <Eye className="w-3.5 h-3.5" /> {scope.actionLabel || 'View'}
                          </button>
                        ) : (
                        <div className="flex items-center gap-1.5">
                          {/* Onboarding is started by Accounts when it confirms the payment, never from here */}
                          <button
                            type="button"
                            className={`${btn.green} whitespace-nowrap`}
                            onClick={() => setSending(c)}
                            disabled={withAccounts || c.amountReceived <= 0}
                            title={withAccounts ? 'Already with Accounts' : c.amountReceived <= 0 ? 'Record the payment the customer made first' : 'Send to Accounts with the payment proof'}
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" /> {withAccounts ? 'With Accounts' : 'Send to Accounts'}
                          </button>
                          {!isFullyPaid(c) && !withAccounts && (
                            <button
                              type="button"
                              className={`${btn.secondary} px-2`}
                              onClick={() => setPaying(c)}
                              aria-label={`Record a payment for ${c.company || c.name}`}
                              title="Record a payment the customer made"
                            >
                              <IndianRupee className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {c.amountReceived === 0 && !withAccounts && (
                            <button
                              type="button"
                              className={`${btn.secondary} px-2`}
                              onClick={() => setBackingOut(c)}
                              aria-label={`Customer backed out: ${c.company || c.name}`}
                              title="Customer backed out - move back to Leads"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {data && (
          <Pager page={page} pageSize={pageSize} total={data.total} noun="" onPage={setPage} onPageSize={setPageSize} sizes={[10, 20, 50]} />
        )}
      </Card>

      {sending && (
        <SendToAccountsDialog
          customerId={sending.id}
          leadName={sending.company || sending.name}
          defaultAmount={sending.dealAmount}
          hasServices={sending.services.length > 0}
          onClose={() => setSending(null)}
          onConfirm={async (amount, note) => {
            await pipelineApi.sendToAccounts(sending.id, { amount, note });
            setSending(null);
            notifyPipelineChanged();
            load();
            return true;
          }}
        />
      )}
      {reasonFor && <ReturnedReasonDialog customer={reasonFor} onClose={() => setReasonFor(null)} />}
      {viewing && <CustomerQuickView id={viewing} onClose={() => setViewing(null)} />}
      {paying && (
        <PaymentDialog
          mode="part"
          customer={paying}
          onClose={() => setPaying(null)}
          onDone={() => {
            // Recording a payment does not start onboarding: Accounts does, once the customer is sent to it with the proof.
            setPaying(null);
            notifyPipelineChanged();
            load();
          }}
        />
      )}
      {backingOut && (
        <BackOutDialog
          customer={backingOut}
          onClose={() => setBackingOut(null)}
          onDone={() => {
            setBackingOut(null);
            notifyPipelineChanged();
            load();
          }}
        />
      )}
    </div>
  );
};

export const PaymentDialog: React.FC<{
  mode: 'part';
  customer: PipelineCustomer;
  onClose: () => void;
  onDone: (c: PipelineCustomer) => void;
}> = ({ mode, customer, onClose, onDone }) => {
  const deal = customer.dealAmount || 0;
  const already = customer.amountReceived;
  const balance = Math.max(0, deal - already);
  const firstPayment = customer.lifecycleStage === 'POTENTIAL';
  // A payment asks for the amount the customer paid now.
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount || 0);
    if (!Number.isFinite(n) || n < 0) return setError('Enter the amount in rupees.');
    if (!Number.isInteger(n)) return setError('Enter whole rupees only (no paise), e.g. 15000.');
    if (n <= 0) return setError('Enter the amount received.');
    if (n > balance) return setError(`Only ${money(balance)} is still due on this deal.`);
    setBusy(true);
    setError(null);
    try {
      // Waits for the server to confirm before the customer moves (no optimistic update).
      const c = await pipelineApi.recordPayment(customer.id, { amount: n, method });
      onDone(c);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={firstPayment ? 'Record the payment the customer made' : 'Record payment'}
      description={`${customer.company || customer.name} · deal ${money(customer.dealAmount)} · ${money(customer.amountReceived)} received so far`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Amount received now (₹)" required htmlFor="pay-amount">
          <input id="pay-amount" type="number" min={0} step={1} inputMode="numeric" className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} onKeyDown={blockDecimals} />
        </Field>
        <p className="text-[11px] text-slate-500 -mt-1">
          {`${money(balance)} still due.`}{firstPayment ? ' Recording a payment does not start onboarding: send the customer to Accounts with the payment proof next.' : ''}
        </p>
        <Field label="Payment method" required htmlFor="pay-method">
          <select id="pay-method" className={inputCls} value={method} onChange={e => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map(m => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={btn.primary} disabled={busy}>
            {busy ? 'Saving…' : 'Record payment'}
          </button>
        </div>
      </form>
    </Dialog>
  );
};

const BackOutDialog: React.FC<{ customer: PipelineCustomer; onClose: () => void; onDone: () => void }> = ({ customer, onClose, onDone }) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await pipelineApi.backOut(customer.id, reason.trim() || null);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Customer backed out"
      description={`${customer.company || customer.name} goes back to Leads (deal ${money(customer.dealAmount)} is cleared) so you can follow up again.`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Reason (optional)" htmlFor="back-out-reason">
          <textarea id="back-out-reason" rows={2} maxLength={500} className={inputCls} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Found a cheaper option" />
        </Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={btn.danger} disabled={busy}>
            {busy ? 'Moving…' : 'Move back to Leads'}
          </button>
        </div>
      </form>
    </Dialog>
  );
};

/** Why Accounts returned the customer to Sales (the reason it wrote, who and when), read from the customer's payment request. */
const ReturnedReasonDialog: React.FC<{ customer: PipelineCustomer; onClose: () => void }> = ({ customer, onClose }) => {
  const [state, setState] = useState<{ note: string | null; by: string | null; at: string | null } | 'loading' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    pipelineApi
      .paymentOverview(customer.id)
      .then(o => live && setState({ note: o.request?.resolutionNote ?? null, by: o.request?.resolvedBy ?? null, at: o.request?.resolvedAt ?? null }))
      .catch(() => live && setState('error'));
    return () => {
      live = false;
    };
  }, [customer.id]);
  return (
    <Dialog title="Returned by Accounts" description={`${customer.company || customer.name}`} onClose={onClose}>
      {state === 'loading' ? (
        <Spinner label="Loading…" />
      ) : state === 'error' ? (
        <ErrorBanner message="Could not load the reason. Please try again." />
      ) : (
        <div className="space-y-2 text-sm text-slate-800">
          <p className="rounded-xl bg-rose-50 border border-rose-200 p-3">{state.note || 'Accounts did not write a reason.'}</p>
          <p className="text-xs text-slate-500">{state.by ? `Returned by ${state.by}` : 'Returned by Accounts'}{state.at ? ` on ${shortDate(state.at)}` : ''}. Fix what they asked for (record or correct the payment, upload a new proof), then send the customer to Accounts again.</p>
        </div>
      )}
      <div className="flex justify-end pt-3">
        <button type="button" className={btn.secondary} onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
};
