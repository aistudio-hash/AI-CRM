import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, FileDown, FileSpreadsheet, Search } from 'lucide-react';
import type { GstDashboardPage, GstDashboardRow, GstRegisterPage, InvoicePayStatus } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, inputClass, Loading, PageHeader, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, useFinanceRefresh } from '../finance/FinanceBits';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { openGeneratedPdf } from '../../invoices/GeneratedInvoicePanel';
import { secondaryBtn, useDebounced } from './deskShared';
import { exportGstExcel, exportGstPdf } from './gstExport';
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

/** The database has not had 20270422000100 yet: the repository says so with the migration's name. */
const needsUpdate = (e: unknown) => e instanceof Error && e.message.includes('20270422000100');
/** The round-2 list (before 20270422000100) has no side and no GST received: those show as not available. */
const fromLegacy = (p: GstDashboardPage): GstRegisterPage => ({
  ...p,
  items: p.items.map(r => ({ ...r, division: null, gstPaid: NaN, gstOutstanding: NaN })),
  summary: { ...p.summary, gstReceived: NaN, gstOutstanding: NaN, invoiceCount: p.counts.ALL }
});

type Period = 'ALL' | 'MONTH' | 'FY' | 'CUSTOM';
const pad = (n: number) => String(n).padStart(2, '0');
/** India's financial year starts on 1 April: FY 2026-27 is 2026-04-01 to 2027-03-31. */
const fyOf = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyLabel = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(y, m, 0).getDate())}`;
};
const fmtNA = (n: number | undefined) => (n === undefined ? '…' : Number.isNaN(n) ? 'Needs update' : money(n));

/**
 * GST (authorised accountant; 20270421000100, register 20270422000100): every non-cancelled invoice with its taxable amount and CGST / SGST /
 * IGST exactly as stored on the invoice, and the customer's payment status computed from the payment records each time (a payment recorded or
 * confirmed anywhere in Accounts shows here at once; nothing is copied). GST received is the invoice's GST in proportion to what is paid. This
 * is the customer's invoice payment, not a GST return or a remittance. The cards cover every filter except the status. Excel and PDF hold
 * exactly the filtered records.
 */
export const GstDashboard: React.FC = () => {
  const departments = useDepartmentSides();
  const [status, setStatus] = useState<'' | InvoicePayStatus>('');
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState<'' | 'SALES' | 'SUPPORT'>('');
  const [period, setPeriod] = useState<Period>('ALL');
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  });
  const [fy, setFy] = useState(() => fyOf(new Date()));
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<GstRegisterPage | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'' | 'xlsx' | 'pdf'>('');
  const term = useDebounced(search.trim());
  const seq = useRef(0);

  const [from, to] =
    period === 'MONTH' && month ? [`${month}-01`, monthEnd(month)] : period === 'FY' ? [`${fy}-04-01`, `${fy + 1}-03-31`] : period === 'CUSTOM' ? [cFrom, cTo] : ['', ''];
  const badRange = !!from && !!to && to < from;
  const filters = { status: status || undefined, search: term || undefined, departmentId: department || undefined, division: division || undefined, from: from || undefined, to: to || undefined };

  const load = useCallback(() => {
    if (badRange) return;
    const n = ++seq.current;
    const q = { ...filters, page, pageSize: PAGE };
    // before 20270422000100: the round-2 list, which has no Sales / Support filter
    const { division: _side, ...old } = q;
    const legacyCall = () => accountsDeskApi.gstInvoices(old).then(fromLegacy);
    (legacy ? legacyCall() : accountsDeskApi.gstRegister(q))
      .then(
        r => {
          if (n !== seq.current) return;
          setData(r);
          setError(null);
        },
        e => {
          if (n !== seq.current) return;
          if (!legacy && needsUpdate(e)) return setLegacy(true);
          setError(userMessage(e));
        }
      );
  }, [status, term, department, division, from, to, page, badRange, legacy]);
  useEffect(load, [load]);
  // a payment recorded or confirmed elsewhere in Accounts: read again
  useFinanceRefresh(load);
  useEffect(() => setPage(1), [status, term, department, division, from, to]);

  const s = data?.summary;
  const cards = [
    { label: 'Total taxable amount', value: s?.taxable, tone: 'text-slate-900' },
    { label: 'Total GST', value: s?.gst, tone: 'text-blue-700', note: s ? `CGST ${money(s.cgst)} · SGST ${money(s.sgst)} · IGST ${money(s.igst)}` : '' },
    { label: 'GST received from customers', value: s?.gstReceived, tone: 'text-emerald-700', note: 'GST share of the amounts paid' },
    { label: 'Outstanding customer GST', value: s?.gstOutstanding, tone: 'text-rose-700', note: 'GST share of the amounts not yet paid' },
    { label: 'Total GST invoices', count: s?.invoiceCount, tone: 'text-slate-900', note: s ? `${money(s.invoiced)} invoiced · ${money(s.paid)} paid · ${money(s.unpaid)} outstanding` : '' }
  ];
  const clear = () => {
    setStatus('');
    setDepartment('');
    setDivision('');
    setPeriod('ALL');
    setCFrom('');
    setCTo('');
    setSearch('');
  };
  const filtered = !!(status || department || division || period !== 'ALL' || term);
  const describe = [
    status ? PAY_STATUS[status].label : 'All statuses',
    department ? departments?.find(d => d.id === department)?.name ?? 'One department' : 'All departments',
    division ? (division === 'SALES' ? 'Sales' : 'Support') : 'Sales and Support',
    from || to ? `${from ? fmtDay(from) : 'start'} to ${to ? fmtDay(to) : 'today'}` : 'All dates',
    term ? `Search "${term}"` : null
  ]
    .filter(Boolean)
    .join(' · ');
  const doExport = async (kind: 'xlsx' | 'pdf') => {
    if (exporting || badRange) return;
    setExporting(kind);
    try {
      const base = `gst-register${from ? `-${from}` : ''}${to ? `-to-${to}` : ''}`;
      const n = kind === 'xlsx' ? await exportGstExcel(filters, describe, base) : await exportGstPdf(filters, describe, base);
      toast.success(`${n} invoice${n === 1 ? '' : 's'} exported.`);
    } catch (e) {
      toast.error(userMessage(e));
    } finally {
      setExporting('');
    }
  };
  const fyNow = fyOf(new Date());

  return (
    <div className="space-y-5" data-testid="gst-dashboard">
      <PageHeader
        title="GST"
        subtitle="Every issued invoice with its GST as stored on the invoice and the customer's payment status from the recorded payments (not the GST return or remittance status). A payment recorded or confirmed in Accounts shows here at once."
        action={
          <div className="flex gap-2">
            <button type="button" className={secondaryBtn} onClick={() => void doExport('xlsx')} disabled={!!exporting || legacy || !data} data-testid="gst-export-xlsx">
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> {exporting === 'xlsx' ? 'Exporting...' : 'Excel'}
            </button>
            <button type="button" className={secondaryBtn} onClick={() => void doExport('pdf')} disabled={!!exporting || legacy || !data} data-testid="gst-export-pdf">
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> {exporting === 'pdf' ? 'Exporting...' : 'PDF'}
            </button>
          </div>
        }
      />
      {legacy && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          GST received, outstanding GST, the Sales / Support filter and the exports appear once the latest database update (20270422000100) is run.
        </p>
      )}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3" aria-label="GST summary">
        {cards.map(c => (
          <div key={c.label} className="bg-white rounded-2xl border border-slate-200/80 p-4" data-testid="gst-card">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</div>
            <div className={`mt-1 text-lg font-extrabold font-mono ${c.tone}`}>{'count' in c ? (c.count === undefined ? '…' : String(c.count)) : fmtNA(c.value)}</div>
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

      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto] gap-3 items-end">
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">Customer name</span>
          <span className="relative block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input type="search" aria-label="Search by client, business, invoice number or GSTIN" placeholder="Customer, company, invoice no. or GSTIN" className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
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
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">Sales / Support</span>
          <select aria-label="Filter by Sales or Support" className={inputClass} value={division} onChange={e => setDivision(e.target.value as typeof division)} disabled={legacy} data-testid="gst-division">
            <option value="">Both</option>
            <option value="SALES">Sales</option>
            <option value="SUPPORT">Support</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-[11px] font-semibold text-slate-600 mb-1">Period</span>
          <select aria-label="Period" className={inputClass} value={period} onChange={e => setPeriod(e.target.value as Period)} data-testid="gst-period">
            <option value="ALL">All dates</option>
            <option value="MONTH">Month</option>
            <option value="FY">Financial year</option>
            <option value="CUSTOM">Custom range</option>
          </select>
        </label>
        <div className="block">
          {period === 'MONTH' && (
            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">Month</span>
              <input type="month" aria-label="Month" className={inputClass} value={month} onChange={e => setMonth(e.target.value)} data-testid="gst-month" />
            </label>
          )}
          {period === 'FY' && (
            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">Financial year</span>
              <select aria-label="Financial year" className={inputClass} value={fy} onChange={e => setFy(Number(e.target.value))} data-testid="gst-fy">
                {Array.from({ length: 6 }, (_, i) => fyNow - i).map(y => (
                  <option key={y} value={y}>
                    {fyLabel(y)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {period === 'CUSTOM' && (
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">From</span>
                <input type="date" aria-label="Invoice date from" className={inputClass} value={cFrom} max={cTo || undefined} onChange={e => setCFrom(e.target.value)} />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">To</span>
                <input type="date" aria-label="Invoice date to" className={inputClass} value={cTo} min={cFrom || undefined} onChange={e => setCTo(e.target.value)} />
              </label>
            </div>
          )}
        </div>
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
            <table className="w-full text-sm min-w-[96rem]" aria-label="GST invoices">
              <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-2.5">Customer</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Company</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Department</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">GSTIN</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Invoice No</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Invoice date</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Taxable</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">CGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">SGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">IGST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Total GST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Invoice amount</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Amount paid</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Outstanding</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Payment status</th>
                  <th scope="col" className="text-right font-medium px-4 py-2.5">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[13px]">
                {data.items.map(r => (
                  <tr key={r.invoiceId} data-testid="gst-row">
                    <td className="px-4 py-2.5 font-sans font-semibold text-slate-900">{r.customerName}</td>
                    <td className="px-3 py-2.5 font-sans text-xs text-slate-700">{r.businessName && r.businessName !== r.customerName ? r.businessName : '-'}</td>
                    <td className="px-3 py-2.5 font-sans text-xs text-slate-700">
                      {r.department ?? '-'}
                      {r.division && <span className="block text-[10px] text-slate-500">{r.division === 'SALES' ? 'Sales' : 'Support'}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-700">{r.gstin || <span className="font-sans text-slate-400">Not given</span>}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-800">{r.invoiceNumber}</td>
                    <td className="px-3 py-2.5 font-sans text-xs text-slate-600 whitespace-nowrap">{fmtDay(r.invoiceDate)}</td>
                    <td className="px-3 py-2.5 text-right">{money(r.taxable)}</td>
                    <td className="px-3 py-2.5 text-right">{r.cgst ? money(r.cgst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right">{r.sgst ? money(r.sgst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right">{r.igst ? money(r.igst) : '-'}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-blue-700">{money(r.totalGst)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{money(r.total)}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700">{money(r.amountPaid)}</td>
                    <td className={`px-3 py-2.5 text-right ${r.balance > 0 ? 'text-rose-700' : 'text-slate-600'}`}>{money(r.balance)}</td>
                    <td className="px-3 py-2.5 font-sans" data-testid="gst-status">
                      <Badge tone={PAY_STATUS[r.status].tone}>{PAY_STATUS[r.status].label}</Badge>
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
