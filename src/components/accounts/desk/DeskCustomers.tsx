import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import type { DeskCustomerHistory, DeskCustomersPage } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, inputClass, Loading, PageHeader, Pager } from '../../support-member/SupportParts';
import { fmtDay, money } from '../finance/FinanceBits';
import { userMessage } from '../../../lib/feedback/errors';
import { GST_STATUS } from './GstTracker';
import { secondaryBtn, useDebounced } from './deskShared';

const PAGE = 20;
const ORDER_TYPE: Record<string, string> = { INITIAL_SALE: 'First purchase', ADDON: 'Add-on', RENEWAL: 'Renewal', SUBSCRIPTION: 'Monthly plan' };
const ORDER_PAY: Record<DeskCustomerHistory['orders'][number]['paymentStatus'], { label: string; tone: 'green' | 'amber' | 'blue' | 'red' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PARTIAL: { label: 'Partially paid', tone: 'amber' },
  AWAITING_VERIFICATION: { label: 'Awaiting verification', tone: 'blue' },
  UNPAID: { label: 'Not paid', tone: 'red' }
};
const INV_PAY: Record<DeskCustomerHistory['invoices'][number]['paymentStatus'], { label: string; tone: 'green' | 'slate' | 'amber' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  ISSUED: { label: 'Issued, payment not confirmed', tone: 'amber' },
  CANCELLED: { label: 'Cancelled', tone: 'slate' }
};
const SERVICE_STATUS: Record<string, string> = { LIVE: 'Live', SETTING_UP: 'Setting up', PAUSED: 'Paused', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };

/** One customer's purchases, invoices and services, fetched by the customer's id (never by name). */
const CustomerHistory: React.FC<{ customerId: string; onBack: () => void }> = ({ customerId, onBack }) => {
  const [data, setData] = useState<DeskCustomerHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setData(null);
    accountsDeskApi.customerHistory(customerId).then(
      r => {
        setData(r);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  }, [customerId]);
  useEffect(load, [load]);

  const current = data?.services.filter(s => s.current) ?? [];
  const previous = data?.services.filter(s => !s.current) ?? [];
  return (
    <div className="space-y-5" data-testid="customer-history">
      <button type="button" className={secondaryBtn} onClick={onBack}>
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Back to customers
      </button>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error ? (
        <Loading label="Loading purchase history..." />
      ) : (
        data && (
          <>
            <PageHeader
              title={data.customer.name}
              subtitle={[data.customer.company, data.customer.customerCode, data.customer.phone, data.customer.email].filter(Boolean).join(' · ')}
            />
            {!data.hasHistory ? (
              <Empty title="No previous purchase history available for this customer." />
            ) : (
              <>
                <section className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto" aria-label="Purchases">
                  <h2 className="px-5 pt-4 text-sm font-bold text-slate-900">Purchases ({data.orders.length})</h2>
                  {data.orders.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-slate-500">No orders recorded; see the invoices below.</p>
                  ) : (
                    <table className="w-full text-sm min-w-[44rem] mt-2">
                      <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                        <tr>
                          <th scope="col" className="text-left font-medium px-5 py-2">Date</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Purchase</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Department</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Amount</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Collected</th>
                          <th scope="col" className="text-left font-medium px-5 py-2">Payment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.orders.map(o => (
                          <tr key={o.orderKey} data-testid="history-order">
                            <td className="px-5 py-2.5 text-xs text-slate-600">{fmtDay(o.date)}</td>
                            <td className="px-3 py-2.5">
                              <span className="block font-semibold text-slate-900">{ORDER_TYPE[o.type] ?? o.type}</span>
                              {o.services && <span className="block text-[11px] text-slate-500">{o.services}</span>}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-slate-700">{o.department ?? '-'}</td>
                            <td className="px-3 py-2.5 text-right">{money(o.billed)}</td>
                            <td className="px-3 py-2.5 text-right">{money(o.collected)}</td>
                            <td className="px-5 py-2.5">
                              <Badge tone={ORDER_PAY[o.paymentStatus].tone}>{ORDER_PAY[o.paymentStatus].label}</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
                <section className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto" aria-label="Invoices">
                  <h2 className="px-5 pt-4 text-sm font-bold text-slate-900">Invoices ({data.invoices.length})</h2>
                  {data.invoices.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-slate-500">No invoice has been issued to this customer.</p>
                  ) : (
                    <table className="w-full text-sm min-w-[52rem] mt-2">
                      <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                        <tr>
                          <th scope="col" className="text-left font-medium px-5 py-2">Invoice</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Services / products</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Amount</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">GST</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Payment</th>
                          <th scope="col" className="text-left font-medium px-5 py-2">GST status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.invoices.map(i => (
                          <tr key={i.invoiceId} data-testid="history-invoice" className={i.cancelled ? 'opacity-60' : ''}>
                            <td className="px-5 py-2.5">
                              <span className="block font-mono text-xs text-slate-800">{i.invoiceNumber}</span>
                              <span className="block text-[11px] text-slate-500">{fmtDay(i.invoiceDate)}</span>
                            </td>
                            <td className="px-3 py-2.5 text-xs text-slate-700">{i.items.map(x => x.name).join(', ') || '-'}</td>
                            <td className="px-3 py-2.5 text-right">{money(i.amount)}</td>
                            <td className="px-3 py-2.5 text-right">{money(i.gst)}</td>
                            <td className="px-3 py-2.5">
                              <Badge tone={INV_PAY[i.paymentStatus].tone}>{INV_PAY[i.paymentStatus].label}</Badge>
                              {i.paidOn && <span className="block text-[11px] text-slate-500 mt-0.5">{fmtDay(i.paidOn)}</span>}
                            </td>
                            <td className="px-5 py-2.5">
                              {i.gstStatus ? (
                                <>
                                  <Badge tone={GST_STATUS[i.gstStatus].tone}>{GST_STATUS[i.gstStatus].label}</Badge>
                                  {i.gstRemaining ? <span className="block text-[11px] text-slate-500 mt-0.5">{money(i.gstRemaining)} due</span> : null}
                                </>
                              ) : (
                                <span className="text-[11px] text-slate-400">{i.cancelled ? '-' : 'No GST'}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              </>
            )}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-label="Services">
              {[
                { title: 'Current services', rows: current, empty: 'No current service.' },
                { title: 'Previous services', rows: previous, empty: 'No previous service.' }
              ].map(g => (
                <div key={g.title} className="bg-white rounded-2xl border border-slate-200/80 p-5">
                  <h2 className="text-sm font-bold text-slate-900 mb-2">{g.title}</h2>
                  {g.rows.length === 0 ? (
                    <p className="text-sm text-slate-500">{g.empty}</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {g.rows.map(s => (
                        <li key={s.serviceCode} className="py-2 text-sm" data-testid="history-service">
                          <span className="font-semibold text-slate-900">{s.name}</span>
                          {s.plan && <span className="text-slate-500"> · {s.plan}</span>}
                          <span className="block text-[11px] text-slate-500">
                            {s.status ? SERVICE_STATUS[s.status] ?? s.status : 'Live'}
                            {s.startedOn ? ` · since ${fmtDay(s.startedOn)}` : ''}
                            {s.renewsOn ? ` · renews ${fmtDay(s.renewsOn)}` : ''}
                            {s.price ? ` · ${money(s.price)}${s.billingCycle ? ` / ${s.billingCycle.toLowerCase()}` : ''}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </section>
          </>
        )
      )}
    </div>
  );
};

/** Customers (authorised accountant): every customer with their purchases; View History opens one customer. Search and page are kept on Back. */
export const DeskCustomers: React.FC = () => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'' | 'WITH_PURCHASES' | 'NO_PURCHASES'>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DeskCustomersPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const seq = useRef(0);
  const first = useRef(true);

  const load = useCallback(() => {
    const n = ++seq.current;
    accountsDeskApi.customers({ search: term || undefined, filter: filter || undefined, page, pageSize: PAGE }).then(
      r => {
        if (n !== seq.current) return;
        setData(r);
        setError(null);
      },
      e => n === seq.current && setError(userMessage(e))
    );
  }, [term, filter, page]);
  useEffect(load, [load]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPage(1);
  }, [term, filter]);

  // The table stays mounted (hidden) while one customer is open, so Back returns to the same search, filter and page.
  return (
    <>
      {open && <CustomerHistory customerId={open} onBack={() => setOpen(null)} />}
      <div className={`space-y-5 ${open ? 'hidden' : ''}`} data-testid="desk-customers">
        <PageHeader title="Customers" subtitle="Every customer and what they have bought from Amuwa. View History shows one customer's purchases, invoices, payments, GST and services." />
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input type="search" aria-label="Search customers" placeholder="Name, company, phone, e-mail or customer code..." className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select aria-label="Filter customers" className={inputClass} value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
            <option value="">All customers</option>
            <option value="WITH_PURCHASES">With purchases</option>
            <option value="NO_PURCHASES">No purchases yet</option>
          </select>
        </div>
        {error && <ErrorBanner message={error} onRetry={load} />}
        {!data && !error ? (
          <Loading label="Loading customers..." />
        ) : data && data.items.length === 0 ? (
          <Empty title="No customers found" hint={term || filter ? 'Nothing matches these filters.' : 'Customers appear here once Sales converts a lead.'} />
        ) : (
          data && (
            <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
              <table className="w-full text-sm min-w-[52rem]" aria-label="Customers">
                <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                  <tr>
                    <th scope="col" className="text-left font-medium px-5 py-2.5">Customer</th>
                    <th scope="col" className="text-left font-medium px-3 py-2.5">Company</th>
                    <th scope="col" className="text-left font-medium px-3 py-2.5">Contact</th>
                    <th scope="col" className="text-right font-medium px-3 py-2.5">Total purchases</th>
                    <th scope="col" className="text-left font-medium px-3 py-2.5">Last purchase</th>
                    <th scope="col" className="px-5 py-2.5"><span className="sr-only">Purchase history</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map(c => (
                    <tr key={c.customerId} data-testid="desk-customer-row">
                      <td className="px-5 py-3">
                        <span className="block font-semibold text-slate-900">{c.name}</span>
                        <span className="block text-[11px] text-slate-500">{[c.customerCode, c.department].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{c.company || '-'}</td>
                      <td className="px-3 py-3 text-xs text-slate-600">
                        {c.phone && <span className="block">{c.phone}</span>}
                        {c.email && <span className="block break-all">{c.email}</span>}
                        {!c.phone && !c.email && '-'}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span className="block font-semibold text-slate-900">{money(c.purchaseTotal)}</span>
                        <span className="block text-[11px] text-slate-500">{c.purchaseCount} purchase{c.purchaseCount === 1 ? '' : 's'}</span>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600">{c.lastPurchaseAt ? fmtDay(c.lastPurchaseAt) : 'None yet'}</td>
                      <td className="px-5 py-3 text-right">
                        <button type="button" className={secondaryBtn} onClick={() => setOpen(c.customerId)} aria-label={`View purchase history of ${c.name}`}>
                          View History
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
            </div>
          )
        )}
      </div>
    </>
  );
};
