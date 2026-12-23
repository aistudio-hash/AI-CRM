/**
 * The figures of the Employee Performance reports (migration 20270507000100): one list per designation, used by the screen and the PDFs so they cannot
 * differ. A value of null is "not available" (its source could not be read): it is shown as N/A, never as zero.
 */
export type PerfDesignation = 'TELECALLER' | 'BUSINESS_ASSOCIATE' | 'SALES_EXECUTIVE';
export type PerfKind = 'count' | 'duration' | 'amount';
export interface PerfMetricDef { key: string; label: string; kind: PerfKind; /** where it comes from and the date it is counted by */ source: string }

export const PERF_DESIGNATIONS: PerfDesignation[] = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'];
export const PERF_DESIGNATION_LABEL: Record<PerfDesignation, string> = { TELECALLER: 'Telecaller', BUSINESS_ASSOCIATE: 'Business Associate', SALES_EXECUTIVE: 'Sales Executive' };

export const PERF_METRICS: Record<PerfDesignation, PerfMetricDef[]> = {
  TELECALLER: [
    { key: 'calls', label: 'Total Calls', kind: 'count', source: 'Crocodial outgoing calls, by call time' },
    { key: 'callSeconds', label: 'Total Call Duration', kind: 'duration', source: 'Crocodial, talk time of connected calls' },
    { key: 'hotLeads', label: 'Total Hot Leads', kind: 'count', source: 'Crocodial leads with status Hot, updated in the period, each lead once' },
    { key: 'demosScheduled', label: 'Total Demos Scheduled', kind: 'count', source: 'Appointo, demos of their leads by demo time, not cancelled, a rescheduled demo once' },
    { key: 'demosAttempted', label: 'Total Demos Attempted', kind: 'count', source: 'Appointo, of those: completed, or the client did not attend' }
  ],
  BUSINESS_ASSOCIATE: [
    { key: 'connectedCalls', label: 'Total Connected Calls', kind: 'count', source: 'Crocodial connected outgoing calls, by call time' },
    { key: 'leads', label: 'Total Leads', kind: 'count', source: 'Sales Pipeline, leads assigned in the period, each once' },
    { key: 'callSeconds', label: 'Total Call Duration', kind: 'duration', source: 'Crocodial, talk time of connected calls' },
    { key: 'demosGiven', label: 'Total Demos Given', kind: 'count', source: 'Appointo, completed demos by demo time' },
    { key: 'proposalsSent', label: 'Total Proposals Sent', kind: 'count', source: 'Proposals, by sent date; a revised or re-sent proposal is one' },
    { key: 'followUps', label: 'Total Daily Follow-ups', kind: 'count', source: 'Sales Pipeline, contacts logged, one per lead per day' },
    { key: 'amountProposed', label: 'Total Amount Proposed', kind: 'amount', source: 'Proposals, latest sent revision' },
    { key: 'amountReceived', label: 'Total Amount Received', kind: 'amount', source: 'Accounts, verified payments by verification date' }
  ],
  SALES_EXECUTIVE: [
    { key: 'uniqueVisits', label: 'Total Unique Visits', kind: 'count', source: 'Field Visit, completed visits, one per shop per day' },
    { key: 'demos', label: 'Total Demos', kind: 'count', source: 'Appointo, demos of the leads they originated (kept after a transfer), not cancelled' },
    { key: 'shopsCovered', label: 'Total Shops Covered', kind: 'count', source: 'Field Visit, shops visited or captured, each once' },
    { key: 'proposalsSent', label: 'Total Proposals Sent', kind: 'count', source: 'Proposals on the leads they originated, by sent date' },
    { key: 'amountProposed', label: 'Total Amount Proposed', kind: 'amount', source: 'Proposals, latest sent revision' },
    { key: 'amountReceived', label: 'Total Amount Received', kind: 'amount', source: 'Accounts, verified payments on the leads they originated' }
  ]
};

/** "1h 05m", "Rs. 12,500", "42"; null is "N/A" (not available), never 0. */
export function formatPerf(kind: PerfKind, v: number | null | undefined): string {
  if (v === null || v === undefined) return 'N/A';
  if (kind === 'duration') {
    const s = Math.max(0, Math.round(v)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
  }
  if (kind === 'amount') return `Rs. ${Math.round(v).toLocaleString('en-IN')}`;
  return String(Math.round(v));
}

/**
 * The call summary of the daily report (Telecaller and Business Associate): the five lines HR asked for, from the same Crocodial call figures as every
 * Crocodial screen. Total Calls is every call the person made or received (outgoing + incoming + missed); Customers Approached is the number of different
 * phone numbers they called (a number called ten times is one customer). Not part of the role tables above it (whose "Total Calls" is outgoing calls only).
 */
export const PERF_CALL_SUMMARY_ROLES: PerfDesignation[] = ['TELECALLER', 'BUSINESS_ASSOCIATE'];
export interface PerfCallSummaryInput { made: number; incoming: number; missed: number; talkSeconds: number; uniqueNumbers: number }
export function callSummaryItems(c: PerfCallSummaryInput): { label: string; value: string }[] {
  return [
    { label: 'Total Calls', value: String(c.made + c.incoming + c.missed) },
    { label: 'Call Duration', value: formatPerf('duration', c.talkSeconds) },
    { label: 'Incoming', value: String(c.incoming) },
    { label: 'Outgoing', value: String(c.made) },
    { label: 'Customers Approached', value: String(c.uniqueNumbers) }
  ];
}
export const CALL_SUMMARY_NOTE = 'Total Calls = outgoing + incoming + missed. Customers Approached = different phone numbers called. Duration is talk time of connected calls.';
