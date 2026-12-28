import { openHrTab } from '../hr/hrTabEvents';

/**
 * The Sales performance report that HR is sent (20270704000100): its notice in the bell, or a tapped push (public/sw.js opens /?open=sales-report&kind=WEEK&from=2026-12-21,
 * or posts "open-sales-report" to a CRM window that is open), shows HR's Sales performance page on that week or month.
 */
export interface SalesReportPeriod { kind: 'WEEK' | 'MONTH'; from: string }
export const OPEN_SALES_REPORT_EVENT = 'crm:open-sales-report';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Null for anything that is not a week or a month with its first day: the page then opens on the running month. */
export const salesReportPeriod = (kind: unknown, from: unknown): SalesReportPeriod | null =>
  (kind === 'WEEK' || kind === 'MONTH') && typeof from === 'string' && DAY.test(from) && !Number.isNaN(Date.parse(from)) ? { kind, from } : null;

export const salesReportFromAddress = (search: string): { period: SalesReportPeriod | null } | null => {
  const q = new URLSearchParams(search);
  return q.get('open') === 'sales-report' ? { period: salesReportPeriod(q.get('kind'), q.get('from')) } : null;
};

let pending: SalesReportPeriod | null = null;
/** The page looks when it opens, and forgets it once it has shown it. */
export const pendingSalesReport = () => pending;
export const clearPendingSalesReport = () => { pending = null; };

export const openSalesReport = (period: SalesReportPeriod | null) => {
  pending = period;
  openHrTab('hr_sales_performance');
  window.dispatchEvent(new CustomEvent(OPEN_SALES_REPORT_EVENT));
};

/** A message of the service worker. True when it was this one's. */
export const handleSalesReportWorkerMessage = (data: unknown): boolean => {
  const d = data as { type?: string; kind?: unknown; from?: unknown } | null;
  if (d?.type !== 'open-sales-report') return false;
  openSalesReport(salesReportPeriod(d.kind, d.from));
  return true;
};

// read when the CRM loads: signing in and the first page change the address before HR's dashboard is there
let address = typeof window === 'undefined' || !window.location ? null : salesReportFromAddress(window.location.search);
export const takeSalesReportFromAddress = () => { const a = address; address = null; return a; };
