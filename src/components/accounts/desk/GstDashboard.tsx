import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import type { GstDashboardPage, GstDashboardRow, InvoicePayStatus } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, inputClass, Loading, PageHeader, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, useFinanceRefresh } from '../finance/FinanceBits';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { openGeneratedPdf } from '../../invoices/GeneratedInvoicePanel';
import { useDebounced } from './deskShared';
import { useDepartmentSides } from './ManualIncome';
import { GstTracker } from './GstTracker';

const PAGE = 25;
/** Paid green, Unpaid red, Partially paid orange (the colours the Accounts team asked for). */
export const PAY_STATUS: Record<InvoicePayStatus, { label: string; tone: 'green' | 'red' | 'orange' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PARTIAL: { label: 'Partially Paid', tone: 'orange' },
  UNPAID: { label: 'Unpaid', tone: 'red' }
};
const TABS: { id: '' | InvoicePayStatus; label: string }[] = [
  { id: '', label: 'All Invoices' },
  { id: 'PAID', label: 'Paid' },
  { id: 'UNPAID', label: 'Unpaid' },
  { id: 'PARTIAL', label: 'Partially Paid' }
];

/** Opens the invoice's PDF: the paid (stamped) copy once it is fully paid, else the issued one. */
async function viewInvoice(r: GstDashboardRow): Promise<void> {
  try {
    await openGeneratedPdf(r.invoiceId, r.status === 'PAID' ? 'PAID' : 'UNPAID', 'view');
  } catch (e) {
    if (r.status === 'PAID') {
      // the paid copy may still be being prepared: show the issued one
      try {
        await openGeneratedPdf(r.invoiceId, 'UNPAID', 'view');
        return;
      } catch (e2) {
        toast.error(userMessage(e2));
        return;
      }
    }
    toast.error(userMessage(e));
  }
}

/**
 * GST (authorised accountant, 20270420000100): every non-cancelled invoice with its taxable amount and CGST / SGST / IGST exactly as stored on
 * the invoice, and its payment status computed from the payment records each time (a payment recorded or confirmed anywhere in Accounts shows
 * here at once; nothing is copied). The cards cover every filter except the status.
 */
export const GstDashboard: React.FC = () => {
  const departments = useDepartmentSides();
  const [status, setStatus] = useState<'' | InvoicePayStatus>('');
  const [department, setDepartment] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<GstDashboardPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const seq = useRef(0);
  const badRange = !!from && !!to && to < from;

  const load = useCallback(() => {
    if (badRange) return;
    const n = ++seq.current;
    accountsDeskApi
      .gstInvoices({ status: status || undefined, search: term || undefined, departmentId: department || undefined, from: from || undefined, to: to || undefined, page, pageSize: PAGE })
      .then(
        r => {
          if (n !== seq.current) return;
          setData(r);
          setError(null);
        },
        e => n === seq.current && setError(userMessage(e))
      );
  }, [status, term, department, from, to, page, badRange]);
  useEffect(load, [load]);
  // a payment recorded or confirmed elsewhere in Accounts: read again
  useFinanceRefresh(load);
  useEffect(() => setPage(1), [status, term, department, from, to]);

  const s = data?.summary;
  const cards = [
    { label: 'Total taxable amount', value: s?.taxable, tone: 'text-slate-900' },
    { label: 'Total GST amount', value: s?.gst, tone: 'text-blue-700', note: s ? `CGST ${money(s.cgst)} · SGST ${money(s.sgst)} · IGST ${money(s.igst)}` : '' },
    { label: 'Total invoice amount', value: s?.invoiced, tone: 'text-slate-900' },
    { label: 'Total paid invoice amount', value: s?.paid, tone: 'text-emerald-700' },
    { label: 'Total unpaid invoice amount', value: s?.unpaid, tone: 'text-rose-700' }
  ];
  const clear = () => {
    setStatus('');
    setDepartment('');
    setFrom('');
    setTo('');
    setSearch('');
  };
  const filtered = !!(status || department || from || to || term);

  return (
    <div className="space-y-5" data-testid="gst-dashboard">
      <PageHeader
        title="GST"
        subtitle="Every issued invoice with its GST as stored on the invoice and its payment status from the recorded payments. A payment recorded or confirmed in Accounts shows here at once."
      />
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3" aria-label="GST summary">
        {cards.map(c => (
          <div key={c.label} className="bg-white rounded-2xl border border-slate-200/80 p-4" data-testid="gst-card">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</div>
            <div className={`mt-1 text-lg font-extrabold font-mono ${c.tone}`}>{c.value === undefined ? '…' : money(c.value)}</div>
            {c.note && <div className="text-[10px] text-slate-500 mt-0.5">{c.note}</div>}
          </div>
        ))}
      </section>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Payment status">
        {TABS.map(t => {
          const n = data ? (t.id ? data.counts[t.id] : data.counts.ALL) : undefined;
          const on = status === t.id;
          return (
            <button
              key={t.id || 'all'}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setStatus(t.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
              data-testid={`gst-tab-${t.id || 'ALL'}`}
            >
              {t.label}
              {n !== undefined && <span className={`ml-1.5 ${on ? 'text-white/80' : 'text-slate-400'}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-3 items-end">
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">Client name</span>
          <span className="relative block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input type="search" aria-label="Search by client, business, invoice number or GSTIN" placeholder="Client, business, invoice no. or GSTIN" className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </label>
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">Department</span>
          <select aria-label="Filter by department" className={inputClass} value={department} onChange={e => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {(departments ?? []).map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">From</span>
          <input type="date" aria-label="Invoice date from" className={inputClass} value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} />
        </label>
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">To</span>
          <input type="date" aria-label="Invoice date to" className={inputClass} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} />
        </label>
        <button type="button" onClick={clear} disabled={!filtered} className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40">
          Clear filters
        </button>
      </div>
      {badRange && <ErrorBanner message="The end date must be on or after the start date." />}
      {error && <ErrorBanner message={error} onRetry={load} />}

      {!data && !error ? (
        <Loading label="Loading invoices..." />
      ) : data && data.items.length === 0 ? (
        <Empty title={filtered ? 'No invoice matches these filters' : 'No invoices yet'} hint={filtered ? 'Change or clear the filters.' : 'Invoices appear here as soon as Accounts issues them.'} />
      ) : (
        data && (
          <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-sm min-w-[78rem]" aria-label="GST invoices">
              <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-2.5">Invoice number</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Client name</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Department</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Invoice date</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">GSTIN</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Taxable amount</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">CGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">SGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">IGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Total GST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Total invoice amount</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Payment status</th>
                  <th scope="col" className="text-right font-medium px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[13px]">
                {data.items.map(r => (
                  <tr key={r.invoiceId} data-testid="gst-row">
                    <td className="px-4 py-2.5 text-xs text-slate-800">{r.invoiceNumber}</td>
                    <td className="px-3 py-2.5 font-sans">
                      <span className="block font-semibold text-slate-900">{r.customerName}</span>
                      {r.businessName && r.businessName !== r.customerName && <span className="block text-[11px] text-slate-500">{r.businessName}</span>}
                    </td>
                    <td className="px-3 py-2.5 font-sans text-xs text-slate-700">{r.department ?? '-'}</td>
                    <td className="px-3 py-2.5 font-sans text-xs text-slate-600 whitespace-nowrap">{fmtDay(r.invoiceDate)}</td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-700">{r.gstin || <span className="font-sans text-slate-400">Not given</span>}</td>
                    <td className="px-3 py-2.5 text-right">{money(r.taxable)}</td>
                    <td className="px-3 py-2.5 text-right">{r.cgst ? money(r.cgst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right">{r.sgst ? money(r.sgst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right">{r.igst ? money(r.igst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-blue-700">{money(r.totalGst)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{money(r.total)}</td>
                    <td className="px-3 py-2.5 font-sans" data-testid="gst-status">
                      <Badge tone={PAY_STATUS[r.status].tone}>{PAY_STATUS[r.status].label}</Badge>
                      {r.status !== 'UNPAID' && <span className="block text-[11px] text-slate-500 mt-0.5">Paid {money(r.amountPaid)}</span>}
                      {r.status !== 'PAID' && r.balance > 0 && <span className="block text-[11px] text-rose-600">{money(r.balance)} due</span>}
                      {r.pending > 0 && <span className="block text-[11px] text-amber-700">{money(r.pending)} awaiting verification</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => void viewInvoice(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                        aria-label={`View invoice ${r.invoiceNumber}`}
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" /> View Invoice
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
  );
};

/**
 * The GST page: the invoice GST dashboard above, and (kept, unchanged) the earlier GST payment tracker, where an accountant records GST
 * received separately for an invoice. Both read the same invoices; neither copies them.
 */
export const GstPage: React.FC = () => {
  const [view, setView] = useState<'invoices' | 'tracker'>('invoices');
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5" role="tablist" aria-label="GST view">
        {[
          { id: 'invoices' as const, label: 'GST invoices' },
          { id: 'tracker' as const, label: 'GST payment tracker' }
        ].map(v => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            onClick={() => setView(v.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${view === v.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === 'invoices' ? <GstDashboard /> : <GstTracker />}
    </div>
  );
};
