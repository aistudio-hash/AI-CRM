import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Search, X } from 'lucide-react';
import type { CustomerLedgerPage, CustomerLedgerStatus, DeskCustomerHistory, DeskCustomersPage } from '../../../../shared/contracts';
import { useRevenueDepartments } from '../finance/AccountsIncome';
import { accountsDeskApi, pipelineApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, inputClass, Loading, PageHeader, Pager } from '../../support-member/SupportParts';
import { fmtDay, money } from '../finance/FinanceBits';
import { userMessage } from '../../../lib/feedback/errors';
import { toast } from '../../feedback/AppFeedback';
import { openGeneratedPdf } from '../../invoices/GeneratedInvoicePanel';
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
const INV_PAY: Record<DeskCustomerHistory['invoices'][number]['paymentStatus'], { label: string; tone: 'green' | 'slate' | 'amber' | 'orange' | 'red' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PARTIAL: { label: 'Partially Paid', tone: 'orange' },
  UNPAID: { label: 'Unpaid', tone: 'red' },
  ISSUED: { label: 'Issued, payment not confirmed', tone: 'amber' },
  CANCELLED: { label: 'Cancelled', tone: 'slate' }
};
const TX_TYPE: Record<string, string> = { INITIAL_SALE: 'First purchase', ADDON: 'Add-on', RENEWAL: 'Renewal', SUBSCRIPTION: 'Monthly plan', UNCLASSIFIED: 'Payment' };
const TX_STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'slate' | 'red' }> = {
  COLLECTED: { label: 'Received', tone: 'green' },
  PENDING: { label: 'Awaiting verification', tone: 'amber' },
  REFUNDED: { label: 'Refunded / reversed', tone: 'slate' },
  REJECTED: { label: 'Rejected', tone: 'red' }
};

/** The invoice's PDF: the paid copy once it is fully paid (the issued one if that is not ready), else the issued one. */
async function viewInvoice(invoiceId: string, paid: boolean): Promise<void> {
  try {
    await openGeneratedPdf(invoiceId, paid ? 'PAID' : 'UNPAID', 'view');
  } catch (e) {
    if (!paid) return void toast.error(userMessage(e));
    try {
      await openGeneratedPdf(invoiceId, 'UNPAID', 'view');
    } catch (e2) {
      toast.error(userMessage(e2));
    }
  }
}

/** Downloads the invoice PDF (the paid copy once fully paid, else the issued one). */
async function downloadInvoice(invoiceId: string, paid: boolean): Promise<void> {
  try {
    await openGeneratedPdf(invoiceId, paid ? 'PAID' : 'UNPAID', 'download');
  } catch (e) {
    if (!paid) return void toast.error(userMessage(e));
    try {
      await openGeneratedPdf(invoiceId, 'UNPAID', 'download');
    } catch (e2) {
      toast.error(userMessage(e2));
    }
  }
}

/** A payment receipt (the stored proof): a short-lived link, issued only if the database lets this person open it. */
async function openReceipt(id: string, action: 'view' | 'download'): Promise<void> {
  const win = action === 'view' ? window.open('', '_blank') : null;
  try {
    const { url } = await pipelineApi.paymentProofUrl(id, action);
    if (win) {
      win.opener = null;
      win.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      a.click();
    }
  } catch (e) {
    win?.close();
    toast.error(userMessage(e));
  }
}

const ADJUSTMENT: Record<string, string> = { PAYMENT_REVERSED: 'Payment refunded / reversed', PAYMENT_REJECTED: 'Payment rejected', INVOICE_CANCELLED: 'Invoice cancelled' };
const SIDE: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support' };

const SERVICE_STATUS: Record<string, string> = { LIVE: 'Live', SETTING_UP: 'Setting up', PAUSED: 'Paused', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };

/** One customer's purchases, invoices and services, fetched by the customer's id (never by name). */
const CustomerHistory: React.FC<{ customerId: string }> = ({ customerId }) => {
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
            {data.summary && data.hasHistory && (
              <section className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Customer totals" data-testid="history-summary">
                {[
                  { label: 'Total purchases', value: String(data.summary.purchases), note: `${money(data.summary.billed)} billed` },
                  { label: 'Total invoiced', value: money(data.summary.invoiced), note: `${data.summary.invoiceCount} invoice${data.summary.invoiceCount === 1 ? '' : 's'}` },
                  { label: 'Total paid', value: money(data.summary.paid), note: 'Verified payments', tone: 'text-emerald-700' },
                  { label: 'Total outstanding', value: money(data.summary.outstanding), note: 'Billed less paid', tone: data.summary.outstanding > 0 ? 'text-rose-700' : 'text-slate-900' },
                  // from the recorded invoices and services only: a service whose status is not recorded is counted in neither package card
                  { label: 'Total GST', value: money(data.invoices.filter(i => !i.cancelled).reduce((a, i) => a + (i.gst || 0), 0)), note: 'On the issued invoices' },
                  { label: 'Active packages', value: String(data.services.filter(s => s.status === 'LIVE').length), note: 'Status Live' },
                  { label: 'Expired packages', value: String(data.services.filter(s => s.status === 'EXPIRED' || s.status === 'CANCELLED').length), note: 'Expired or cancelled' },
                  { label: 'Upcoming renewals', value: String(data.services.filter(s => s.status !== 'EXPIRED' && s.status !== 'CANCELLED' && !!s.renewsOn && s.renewsOn.slice(0, 10) >= new Date().toISOString().slice(0, 10)).length), note: 'With a recorded renewal date' }
                ].map(c => (
                  <div key={c.label} className="bg-white rounded-2xl border border-slate-200/80 p-4">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</div>
                    <div className={`mt-1 text-lg font-extrabold font-mono ${c.tone ?? 'text-slate-900'}`}>{c.value}</div>
                    <div className="text-[11px] text-slate-500">{c.note}</div>
                  </div>
                ))}
              </section>
            )}
            <section className="bg-white rounded-2xl border border-slate-200/80 p-5" aria-label="Customer and business details" data-testid="history-details">
              <h2 className="text-sm font-bold text-slate-900 mb-2">Customer and business details</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2 text-xs">
                {[
                  ['Company', data.customer.company],
                  ['Customer code', data.customer.customerCode],
                  ['Phone', data.customer.phone],
                  ['Address', [data.customer.address, data.customer.city].filter(Boolean).join(', ')],
                  ['E-mail', data.customer.email],
                  ['Customer since', data.customer.customerSince ? fmtDay(data.customer.customerSince) : null],
                  ['Departments', [...new Set(data.invoices.map(i => i.department).concat(data.orders.map(o => o.department)).filter(Boolean))].join(', ')],
                  ['Sales / Support', [...new Set(data.invoices.map(i => (i.division ? SIDE[i.division] : null)).filter(Boolean))].join(', ')],
                  ['GSTIN', [...new Set(data.invoices.map(i => i.gstin).filter(Boolean))].join(', ')]
                ].map(([k, v]) => (
                  <div key={k as string}>
                    <dt className="text-[10px] font-bold uppercase text-slate-400">{k}</dt>
                    <dd className="text-slate-800 break-words">{v || '-'}</dd>
                  </div>
                ))}
              </dl>
            </section>
            {!data.hasHistory ? (
              <Empty title="No previous service history found." />
            ) : (
              <>
                <section className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto" aria-label="Purchases">
                  <h2 className="px-5 pt-4 text-sm font-bold text-slate-900">Purchases ({data.orders.length})</h2>
                  {data.orders.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-slate-500">No orders recorded; see the invoices below.</p>
                  ) : (
                    <table className="w-full text-sm min-w-[50rem] mt-2">
                      <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                        <tr>
                          <th scope="col" className="text-left font-medium px-5 py-2">Date</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Purchase</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Department</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Amount</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Paid</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Outstanding</th>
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
                            <td className="px-3 py-2.5 text-right">{money(o.outstanding ?? Math.max(o.billed - o.collected, 0))}</td>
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
                    <table className="w-full text-sm min-w-[76rem] mt-2">
                      <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                        <tr>
                          <th scope="col" className="text-left font-medium px-5 py-2">Invoice</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Department</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Services / products</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Invoice amount</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">GST</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Amount paid</th>
                          <th scope="col" className="text-right font-medium px-3 py-2">Outstanding</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">Payment status</th>
                          <th scope="col" className="text-left font-medium px-3 py-2">GST status</th>
                          <th scope="col" className="text-right font-medium px-5 py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.invoices.map(i => (
                          <tr key={i.invoiceId} data-testid="history-invoice" className={i.cancelled ? 'opacity-60' : ''}>
                            <td className="px-5 py-2.5">
                              <span className="block font-mono text-xs text-slate-800">{i.invoiceNumber}</span>
                              <span className="block text-[11px] text-slate-500">{fmtDay(i.invoiceDate)}</span>
                              {(i.division || i.gstin || i.taxTreatment) && (
                                <span className="block text-[10px] text-slate-500">
                                  {[i.division ? SIDE[i.division] : null, i.gstin ? `GSTIN ${i.gstin}` : null, i.taxTreatment === 'INTER_STATE' ? 'Inter-state' : i.taxTreatment === 'INTRA_STATE' ? 'Intra-state' : null]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-slate-700">{i.department ?? '-'}</td>
                            <td className="px-3 py-2.5 text-xs text-slate-700">{i.items.map(x => x.name).join(', ') || '-'}</td>
                            <td className="px-3 py-2.5 text-right">{money(i.amount)}</td>
                            <td className="px-3 py-2.5 text-right">
                              {money(i.gst)}
                              {(i.cgst || i.sgst || i.igst) ? (
                                <span className="block text-[10px] text-slate-500">
                                  {i.igst ? `IGST ${money(i.igst)}` : `CGST ${money(i.cgst ?? 0)} · SGST ${money(i.sgst ?? 0)}`}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2.5 text-right">{i.amountPaid === undefined ? '-' : money(i.amountPaid)}</td>
                            <td className="px-3 py-2.5 text-right">{i.outstanding === undefined ? '-' : money(i.outstanding)}</td>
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
                            <td className="px-5 py-2.5 text-right">
                              {!i.cancelled && (
                                <button
                                  type="button"
                                  onClick={() => void viewInvoice(i.invoiceId, i.paymentStatus === 'PAID')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                                  aria-label={`View invoice ${i.invoiceNumber}`}
                                >
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" /> View Invoice
                                </button>
                              )}
                              {!i.cancelled && (
                                <button
                                  type="button"
                                  onClick={() => void downloadInvoice(i.invoiceId, i.paymentStatus === 'PAID')}
                                  className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                                  aria-label={`Download invoice ${i.invoiceNumber}`}
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
                {data.transactions && (
                  <section className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto" aria-label="Transactions">
                    <h2 className="px-5 pt-4 text-sm font-bold text-slate-900">Transaction history ({data.transactions.length})</h2>
                    {data.transactions.length === 0 ? (
                      <p className="px-5 py-4 text-sm text-slate-500">No payment has been recorded for this customer.</p>
                    ) : (
                      <table className="w-full text-sm min-w-[52rem] mt-2">
                        <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                          <tr>
                            <th scope="col" className="text-left font-medium px-5 py-2">Date</th>
                            <th scope="col" className="text-left font-medium px-3 py-2">Payment for</th>
                            <th scope="col" className="text-left font-medium px-3 py-2">Department</th>
                            <th scope="col" className="text-left font-medium px-3 py-2">Method / reference</th>
                            <th scope="col" className="text-right font-medium px-3 py-2">Amount</th>
                            <th scope="col" className="text-left font-medium px-5 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.transactions.map(t => {
                            const st = TX_STATUS[t.status] ?? { label: t.status, tone: 'slate' as const };
                            return (
                              <tr key={t.key} data-testid="history-transaction">
                                <td className="px-5 py-2.5 text-xs text-slate-600">{fmtDay(t.date)}</td>
                                <td className="px-3 py-2.5">
                                  <span className="block font-semibold text-slate-900">{TX_TYPE[t.type] ?? t.type}</span>
                                  {t.service && <span className="block text-[11px] text-slate-500">{t.service}</span>}
                                </td>
                                <td className="px-3 py-2.5 text-xs text-slate-700">{t.department ?? '-'}</td>
                                <td className="px-3 py-2.5 text-xs text-slate-700">{[t.method, t.reference].filter(Boolean).join(' · ') || '-'}</td>
                                <td className="px-3 py-2.5 text-right font-mono">{money(t.amount)}</td>
                                <td className="px-5 py-2.5">
                                  <Badge tone={st.tone}>{st.label}</Badge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </section>
                )}
                {data.receipts && (
                  <section className="bg-white rounded-2xl border border-slate-200/80 p-5" aria-label="Payment receipts" data-testid="history-receipts">
                    <h2 className="text-sm font-bold text-slate-900 mb-2">Payment receipts ({data.receipts.length})</h2>
                    {data.receipts.length === 0 ? (
                      <p className="text-sm text-slate-500">No payment receipt has been uploaded for this customer.</p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {data.receipts.map(r => (
                          <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="history-receipt">
                            <span className="min-w-0">
                              <FileText className="inline w-3.5 h-3.5 mr-1 text-slate-400" aria-hidden="true" />
                              <span className="font-semibold text-slate-900 break-all">{r.name}</span>
                              <span className="block text-[11px] text-slate-500">Uploaded {fmtDay(r.uploadedAt)}</span>
                            </span>
                            <span className="flex gap-1">
                              <button type="button" className={secondaryBtn} onClick={() => void openReceipt(r.id, 'view')} aria-label={`View receipt ${r.name}`}>
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" /> View
                              </button>
                              <button type="button" className={secondaryBtn} onClick={() => void openReceipt(r.id, 'download')} aria-label={`Download receipt ${r.name}`}>
                                <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download
                              </button>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
                {data.adjustments && (
                  <section className="bg-white rounded-2xl border border-slate-200/80 p-5" aria-label="Discounts and adjustments" data-testid="history-adjustments">
                    <h2 className="text-sm font-bold text-slate-900 mb-1">Discounts and adjustments ({data.adjustments.length})</h2>
                    {data.discountsRecorded === false && <p className="text-[11px] text-slate-500 mb-2">The CRM does not record discounts on invoices or payments, so none can be listed.</p>}
                    {data.adjustments.length === 0 ? (
                      <p className="text-sm text-slate-500">No refund, rejected payment or cancelled invoice.</p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {data.adjustments.map((a, n) => (
                          <li key={n} className="py-2 flex flex-wrap justify-between gap-2 text-sm" data-testid="history-adjustment">
                            <span>
                              <span className="font-semibold text-slate-900">{ADJUSTMENT[a.kind] ?? a.kind}</span>
                              <span className="block text-[11px] text-slate-500">
                                {fmtDay(a.date)}
                                {a.reference ? ` · ${a.reference}` : ''}
                                {a.method ? ` · ${a.method}` : ''}
                                {a.note ? ` · ${a.note}` : ''}
                              </span>
                            </span>
                            <span className="font-mono text-slate-800">{money(a.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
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

/** The list as it was before 20270422000100 (the Customers ledger) is run: every customer with their purchases. */
const LegacyCustomers: React.FC<{ onOpen: (id: string) => void }> = ({ onOpen }) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'' | 'WITH_PURCHASES' | 'NO_PURCHASES'>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DeskCustomersPage | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  return (
    <>
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          The invoice totals, payment status and filters by department and Sales / Support appear once the latest database update (20270422000100) is run.
        </p>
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
                        <button type="button" className={secondaryBtn} onClick={() => onOpen(c.customerId)} aria-label={`View purchase history of ${c.name}`}>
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
    </>
  );
};

const LEDGER_STATUS: Record<CustomerLedgerStatus, { label: string; tone: 'green' | 'orange' | 'red' | 'slate' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PARTIAL: { label: 'Partially Paid', tone: 'orange' },
  UNPAID: { label: 'Unpaid', tone: 'red' },
  NO_INVOICE: { label: 'No invoice', tone: 'slate' }
};
const BUSINESS_TYPE: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support', BOTH: 'Sales and Support' };
/** The database has not had 20270422000100 yet: the repository says so with the migration's name. */
const needsUpdate = (e: unknown) => e instanceof Error && e.message.includes('20270422000100');

/**
 * The Customers ledger (20270422000100): every CRM customer of every department, one row per customer record, with what was invoiced, paid
 * and is outstanding (the same payment rule as the GST page), the payment status and Sales / Support. Filters and paging run in the database.
 */
const CustomerLedger: React.FC<{ onOpen: (id: string) => void; onMissing: () => void }> = ({ onOpen, onMissing }) => {
  const departments = useRevenueDepartments();
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [division, setDivision] = useState<'' | 'SALES' | 'SUPPORT'>('');
  const [status, setStatus] = useState<'' | CustomerLedgerStatus>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CustomerLedgerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const seq = useRef(0);
  const badRange = !!from && !!to && to < from;
  const filtered = !!(term || departmentId || division || status || from || to);

  const load = useCallback(() => {
    if (badRange) return;
    const n = ++seq.current;
    accountsDeskApi
      .customerLedger({ search: term || undefined, departmentId: departmentId || undefined, division: division || undefined, status: status || undefined, from: from || undefined, to: to || undefined, page, pageSize: PAGE })
      .then(
        r => {
          if (n !== seq.current) return;
          setData(r);
          setError(null);
        },
        e => {
          if (n !== seq.current) return;
          if (needsUpdate(e)) return onMissing();
          setError(userMessage(e));
        }
      );
  }, [term, departmentId, division, status, from, to, page, badRange, onMissing]);
  useEffect(load, [load]);
  const firstFilter = useRef(true);
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    setPage(1);
  }, [term, departmentId, division, status, from, to]);
  const clear = () => {
    setSearch('');
    setDepartmentId('');
    setDivision('');
    setStatus('');
    setFrom('');
    setTo('');
  };

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-2 lg:grid-cols-6 gap-3 items-end" data-testid="ledger-filters">
        <label className="col-span-2 text-[11px] font-semibold text-slate-600">
          Search
          <span className="relative block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input type="search" aria-label="Search customers" placeholder="Name, company, phone, e-mail or code" className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </label>
        <label className="text-[11px] font-semibold text-slate-600">
          Department
          <select className={inputClass} value={departmentId} onChange={e => setDepartmentId(e.target.value)} data-testid="ledger-department">
            <option value="">All departments</option>
            {departments.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-600">
          Sales / Support
          <select className={inputClass} value={division} onChange={e => setDivision(e.target.value as typeof division)} data-testid="ledger-division">
            <option value="">Both</option>
            <option value="SALES">Sales</option>
            <option value="SUPPORT">Support</option>
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-600">
          Payment status
          <select className={inputClass} value={status} onChange={e => setStatus(e.target.value as typeof status)} data-testid="ledger-status">
            <option value="">All</option>
            <option value="PAID">Paid</option>
            <option value="PARTIAL">Partially Paid</option>
            <option value="UNPAID">Unpaid</option>
            <option value="NO_INVOICE">No invoice</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] font-semibold text-slate-600">
            From
            <input type="date" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} aria-label="Invoices from" />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            To
            <input type="date" className={inputClass} value={to} onChange={e => setTo(e.target.value)} aria-label="Invoices to" />
          </label>
        </div>
        {filtered && (
          <div className="col-span-2 lg:col-span-6">
            <button type="button" className={secondaryBtn} onClick={clear}>
              Clear filters
            </button>
          </div>
        )}
      </div>
      {badRange && <ErrorBanner message="The end date must be on or after the start date." />}
      {data && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Customer totals" data-testid="ledger-summary">
          {[
            { label: 'Customers', value: String(data.summary.customers) },
            { label: 'Total invoiced', value: money(data.summary.invoiced) },
            { label: 'Amount paid', value: money(data.summary.paid), tone: 'text-emerald-700' },
            { label: 'Outstanding', value: money(data.summary.outstanding), tone: data.summary.outstanding > 0 ? 'text-rose-700' : 'text-slate-900' }
          ].map(c => (
            <div key={c.label} className="bg-white rounded-2xl border border-slate-200/80 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</div>
              <div className={`mt-1 text-lg font-extrabold font-mono ${c.tone ?? 'text-slate-900'}`}>{c.value}</div>
            </div>
          ))}
        </section>
      )}
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error ? (
        <Loading label="Loading customers..." />
      ) : data && data.items.length === 0 ? (
        <Empty title="No customers found" hint={filtered ? 'Nothing matches these filters.' : 'Customers appear here once Sales converts a lead.'} />
      ) : (
        data && (
          <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-sm min-w-[72rem]" aria-label="Customers">
              <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                <tr>
                  <th scope="col" className="text-left font-medium px-5 py-2.5">Customer name</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Company</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Department</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Business type</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Contact details</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Total invoice amount</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Amount paid</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Outstanding</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Payment status</th>
                  <th scope="col" className="px-5 py-2.5">
                    <span className="sr-only">History</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(c => (
                  <tr key={c.customerId} data-testid="ledger-row">
                    <td className="px-5 py-3">
                      <button type="button" onClick={() => onOpen(c.customerId)} className="font-semibold text-blue-700 hover:underline text-left" data-testid="ledger-name">
                        {c.name}
                      </button>
                      {c.customerCode && <span className="block text-[11px] text-slate-500">{c.customerCode}</span>}
                    </td>
                    <td className="px-3 py-3 text-slate-700">{c.company || '-'}</td>
                    <td className="px-3 py-3 text-xs text-slate-700">{c.department ?? '-'}</td>
                    <td className="px-3 py-3 text-xs text-slate-700">{c.businessType ? BUSINESS_TYPE[c.businessType] : '-'}</td>
                    <td className="px-3 py-3 text-xs text-slate-700" data-testid="ledger-contact">
                      {c.phone && <span className="block">{c.phone}</span>}
                      {c.email && <span className="block break-all">{c.email}</span>}
                      {!c.phone && !c.email && '-'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono">
                      {money(c.invoiced)}
                      <span className="block text-[10px] text-slate-500 font-sans">
                        {c.invoiceCount} invoice{c.invoiceCount === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-emerald-700">{money(c.paid)}</td>
                    <td className={`px-3 py-3 text-right font-mono ${c.outstanding > 0 ? 'text-rose-700' : 'text-slate-700'}`}>{money(c.outstanding)}</td>
                    <td className="px-3 py-3">
                      <Badge tone={LEDGER_STATUS[c.status].tone}>{LEDGER_STATUS[c.status].label}</Badge>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button type="button" className={secondaryBtn} onClick={() => onOpen(c.customerId)} aria-label={`View history of ${c.name}`}>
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
    </>
  );
};

/**
 * The customer's details and history in a dialog (the customer's name and View History open the same one; nothing leaves the Customers
 * page, so its search, filters and page stay as they were). Fade and scale in (not with "reduce motion"), Escape and the Close button
 * close it, the background does not scroll, Tab stays inside it and the focus goes back to what opened it.
 */
const CustomerHistoryModal: React.FC<{ customerId: string; onClose: () => void }> = ({ customerId, onClose }) => {
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const scrollLock = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.current.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !panel.current.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = scrollLock;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-start sm:items-center justify-center p-0 sm:p-4" data-testid="customer-modal">
      <div className="absolute inset-0 bg-slate-900/50 acc-modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Customer details and history"
        className="acc-modal-panel relative bg-slate-50 w-full sm:max-w-6xl h-full sm:h-auto max-h-full sm:max-h-[92vh] sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-white border-b border-slate-200 shrink-0">
          <h2 className="text-sm font-bold text-slate-900">Customer details</h2>
          <button ref={closeBtn} type="button" onClick={onClose} className={secondaryBtn} aria-label="Close customer details" data-testid="customer-modal-close">
            <X className="w-4 h-4" aria-hidden="true" /> Close
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-4 sm:p-5 flex-1">
          <CustomerHistory customerId={customerId} />
        </div>
      </div>
    </div>
  );
};

/** Customers (authorised accountant, its own sidebar entry): the ledger; a name or View History opens one customer's details in a dialog. */
export const DeskCustomers: React.FC = () => {
  const [open, setOpen] = useState<string | null>(null);
  const [legacy, setLegacy] = useState(false);
  const missing = useCallback(() => setLegacy(true), []);
  return (
    <>
      <div className="space-y-5" data-testid="desk-customers">
        <PageHeader
          title="Customers"
          subtitle="Every CRM customer of every department (Sales and Support) with what was invoiced, paid and is outstanding. Open a customer for the complete history."
        />
        {legacy ? <LegacyCustomers onOpen={setOpen} /> : <CustomerLedger onOpen={setOpen} onMissing={missing} />}
      </div>
      {open && <CustomerHistoryModal customerId={open} onClose={() => setOpen(null)} />}
    </>
  );
};
