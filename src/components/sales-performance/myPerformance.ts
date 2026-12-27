import type {
  SalesPerformanceCategory, SalesPerformanceCategoryKey, SalesPerformanceFigure, SalesPerformanceFigures, SalesPerformanceKind, SalesPerformancePeriod, SalesPerformanceRating
} from '../../../shared/contracts';
import { SALES_PERFORMANCE_MAX_DAYS } from '../../../shared/validation';
import { addDays, mondayOf, monthRange } from '../performance/periods';

/**
 * What the report of one person says, in words and in the order it is shown. Nothing is calculated here: the score, the targets and the figures come from
 * the database (private.sp_evaluate). Pure, so that it can be tested without a browser.
 */
export type FixedKind = Exclude<SalesPerformanceKind, 'CUSTOM'>;
/** `day`: any day of the period, null for the one that is running. */
export type Choice = { kind: FixedKind; day: string | null } | { kind: 'CUSTOM'; from: string; to: string };
export const choiceKey = (c: Choice) => (c.kind === 'CUSTOM' ? `CUSTOM:${c.from}:${c.to}` : `${c.kind}:${c.day ?? 'now'}`);

export const RATING_LABEL: Record<SalesPerformanceRating, string> = {
  OUTSTANDING: 'Outstanding', EXCELLENT: 'Excellent', GOOD: 'Good', NEEDS_IMPROVEMENT: 'Needs improvement', REQUIRES_ATTENTION: 'Requires attention', NOT_ENOUGH_DATA: 'Not enough data'
};
export const CATEGORY_LABEL: Record<SalesPerformanceCategoryKey, string> = {
  LEAD_CONTACT: 'Lead contact', FOLLOW_UPS: 'Follow-ups', DEMOS: 'Demos', PITCHES: 'Pitches and quotations', CONVERSIONS: 'Customers won', REVENUE: 'Verified revenue'
};
export const METRIC_LABEL: Record<string, string> = {
  LEADS_CONTACTED: 'Leads contacted', CALLS: 'Calls made', FOLLOW_UPS: 'Follow-ups done', DEMOS_COMPLETED: 'Demos completed', LEADS_PITCHED: 'Leads pitched',
  QUOTATIONS: 'Quotations sent', CONVERSIONS: 'Customers won', REVENUE: 'Verified revenue'
};
const LEFT_OUT: Record<NonNullable<SalesPerformanceCategory['reason']>, string> = {
  NO_WEIGHT: 'It carries no points at the moment.',
  NO_TARGET: 'No target is set for it.',
  DAY_OFF: 'Nothing was asked for: no working day, approved leave, or before you joined.',
  SOURCE_UNAVAILABLE: 'The calls could not be read from Crocodial.',
  NOTHING_DUE: 'No follow-up was due.'
};
/** Why a category has no points, or null when it counts. */
export const leftOut = (c: SalesPerformanceCategory, own = true): string | null =>
  (c.applicable ? null : !c.reason ? 'It does not apply.' : own ? LEFT_OUT[c.reason] : LEFT_OUT[c.reason].replace('before you joined', 'before this person joined'));

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
export const dayText = (iso: string) => fmt(iso, { day: 'numeric', month: 'short', year: 'numeric' });
/** "Wed, 23 Dec 2026", "21 Dec 2026 – 27 Dec 2026", "December 2026". */
export function periodText(kind: SalesPerformanceKind, from: string, to: string): string {
  if (kind === 'DAY') return fmt(from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (kind === 'MONTH') return fmt(from, { month: 'long', year: 'numeric' });
  return from === to ? dayText(from) : `${dayText(from)} – ${dayText(to)}`;
}
/** The short name under a column of the chart. */
export const shortPeriod = (kind: FixedKind, from: string) => (kind === 'MONTH' ? fmt(from, { month: 'short', year: '2-digit' }) : fmt(from, { day: 'numeric', month: 'short' }));

/** The days of the period that holds `day`. */
export function periodOf(kind: FixedKind, day: string): { from: string; to: string } {
  if (kind === 'DAY') return { from: day, to: day };
  if (kind === 'WEEK') { const from = mondayOf(day); return { from, to: addDays(from, 6) }; }
  const m = monthRange(day.slice(0, 7));
  return { from: m.start, to: m.end };
}
/** The period before (-1) or after (+1); null when it has not started yet. The running one is asked for without a day, so it stays the running one after midnight. */
export function step(c: Extract<Choice, { kind: FixedKind }>, by: -1 | 1, today: string): Choice | null {
  const now = periodOf(c.kind, c.day ?? today);
  const day = by < 0 ? addDays(now.from, -1) : addDays(now.to, 1);
  if (day > today) return null;
  const next = periodOf(c.kind, day);
  return { kind: c.kind, day: next.from <= today && today <= next.to ? null : next.from };
}
/** What is wrong with two chosen dates, or null. The server and the database check it again. */
export function rangeProblem(from: string, to: string, today: string): string | null {
  if (!from || !to) return 'Choose both dates.';
  if (to < from) return 'The last day is before the first day.';
  if (from > today) return 'That period has not started yet.';
  if (addDays(from, SALES_PERFORMANCE_MAX_DAYS - 1) < to) return `At most ${SALES_PERFORMANCE_MAX_DAYS} days.`;
  return null;
}

type Unit = 'count' | 'percent' | 'time';
export interface FigureRow { key: SalesPerformanceFigure; label: string; unit: Unit; /** more of it is worse */ lowerIsBetter?: boolean; /** neither good nor bad */ neutral?: boolean }
/** The table of everything that was counted, this period beside the one before. Money has its own list. */
export const FIGURE_ROWS: FigureRow[] = [
  { key: 'leadsAssigned', label: 'New leads assigned', unit: 'count', neutral: true },
  { key: 'leadsContacted', label: 'Leads contacted', unit: 'count' },
  { key: 'contactRate', label: 'Contact rate of the new leads', unit: 'percent' },
  { key: 'callsMade', label: 'Calls attempted', unit: 'count' },
  { key: 'callsConnected', label: 'Calls connected', unit: 'count' },
  { key: 'talkSeconds', label: 'Talk time', unit: 'time' },
  { key: 'followUpsDone', label: 'Follow-ups completed', unit: 'count' },
  { key: 'followUpsOverdue', label: 'Follow-ups overdue', unit: 'count', lowerIsBetter: true },
  { key: 'followUpRate', label: 'Follow-up completion', unit: 'percent' },
  { key: 'demosScheduled', label: 'Demos scheduled', unit: 'count' },
  { key: 'demosCompleted', label: 'Demos completed', unit: 'count' },
  { key: 'demosMissed', label: 'Demos missed', unit: 'count', lowerIsBetter: true },
  { key: 'demoConversionRate', label: 'Demos that became a sale', unit: 'percent' },
  { key: 'productsPitched', label: 'Products pitched', unit: 'count' },
  { key: 'quotationsSent', label: 'Quotations sent', unit: 'count' },
  { key: 'conversions', label: 'Customers won', unit: 'count' },
  { key: 'leadsLost', label: 'Leads lost', unit: 'count', lowerIsBetter: true },
  { key: 'conversionRate', label: 'Conversion rate', unit: 'percent' }
];
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const count = (n: number | null | undefined) => (n === null || n === undefined ? '–' : num.format(n));
export function figureText(v: number | null | undefined, unit: Unit): string {
  if (v === null || v === undefined) return '–';
  if (unit === 'percent') return `${num.format(v)}%`;
  if (unit === 'time') { const m = Math.round(v / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }
  return num.format(v);
}
/** The difference with the period before: its text and whether it is good news. null: one of the two is not known. */
export function figureChange(row: FigureRow, now: number | null | undefined, before: number | null | undefined): { text: string; tone: 'good' | 'bad' | 'same' } | null {
  if (now === null || now === undefined || before === null || before === undefined) return null;
  const d = Math.round((now - before) * 100) / 100;
  if (d === 0) return { text: 'same', tone: 'same' };
  const size = row.unit === 'percent' ? `${num.format(Math.abs(d))} points` : figureText(Math.abs(d), row.unit);
  return { text: `${d > 0 ? '+' : '−'}${size}`, tone: row.neutral ? 'same' : d > 0 === !row.lowerIsBetter ? 'good' : 'bad' };
}

/** From a lead to a customer, counted in the days of the report (not one group of leads followed to the end). */
export const FUNNEL: { key: SalesPerformanceFigure; label: string }[] = [
  { key: 'leadsHandled', label: 'Leads worked on' }, { key: 'leadsContacted', label: 'Contacted' }, { key: 'leadsPitched', label: 'Pitched' },
  { key: 'demosCompleted', label: 'Demo completed' }, { key: 'quotationsSent', label: 'Quotation sent' }, { key: 'conversions', label: 'Customer won' }
];
export function funnelRows(f: SalesPerformanceFigures) {
  const rows = FUNNEL.map(s => ({ ...s, value: Math.max(0, f[s.key] ?? 0) }));
  const max = Math.max(...rows.map(r => r.value));
  return rows.map(r => ({ ...r, share: max > 0 ? (r.value / max) * 100 : 0 }));
}

/** Each kind of money on its own: a quotation is not a sale, and a sale is not money received. */
export const MONEY: { key: SalesPerformanceFigure; label: string; hint: string }[] = [
  { key: 'quotationValue', label: 'Quotations sent', hint: 'What was offered' },
  { key: 'approvedSalesValue', label: 'Sales sent to Accounts', hint: 'Agreed, waiting or confirmed' },
  { key: 'verifiedSalesValue', label: 'Verified sales', hint: 'Agreed value of the customers won' },
  { key: 'amountCollected', label: 'Payments verified', hint: 'Received, checked by Accounts' },
  { key: 'amountReversed', label: 'Reversals', hint: 'Payments taken back' },
  { key: 'verifiedRevenue', label: 'Verified revenue', hint: 'Payments less reversals; this counts for the score' }
];

export const kindWord: Record<SalesPerformanceKind, string> = { DAY: 'day', WEEK: 'week', MONTH: 'month', CUSTOM: 'period' };
/** "Final report", or until when it counts. */
export const stateText = (p: SalesPerformancePeriod) => (p.complete ? 'This period is over' : `So far, until ${dayText(p.until)}`);
