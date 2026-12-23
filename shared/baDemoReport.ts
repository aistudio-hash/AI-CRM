import type { BaDailyFacts, BaDemoReportSummary, ReportDemo } from './contracts.js';
import { composeBaDailyReport } from './baDailyReport.js';
import { formatPerf } from './performanceMetrics.js';
import { countWords, DAILY_REPORT_FIELDS } from './validation.js';

/** The Daily Demo Report (20270611000100): the words the screen and the PDF share, so the two always say the same. */
export const NOTE_PARTS = [
  { key: 'summary', label: 'Summary' }, { key: 'discussion', label: 'Discussion points' }, { key: 'requirements', label: 'Client requirements' },
  { key: 'actionItems', label: 'Action items' }, { key: 'followUp', label: 'Follow-up' }
] as const;
export type NotePart = (typeof NOTE_PARTS)[number]['key'];

export const lengthText = (s: number | null): string => {
  if (s == null) return 'Duration not recorded';
  if (s > 0 && s < 60) return 'Under 1 min';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
export const demoOutcome = (d: ReportDemo, now = Date.now()): string =>
  d.demoStatus === 'COMPLETED' ? 'Completed'
    : d.noShow === 'CLIENT' ? 'Missed: client did not join'
    : d.demoStatus === 'CANCELLED' ? 'Cancelled'
    : d.noShow === 'BA' ? 'Missed'
    : new Date(d.actualEnd ?? d.scheduledEnd).getTime() <= now ? 'Outcome to record' : 'Scheduled';
export const hasNotes = (d: ReportDemo): boolean => NOTE_PARTS.some(p => d[p.key]);
/** What stands in place of the notes while there are none. */
export function notesPlaceholder(d: ReportDemo, now = Date.now()): string {
  const o = demoOutcome(d, now);
  if (o === 'Cancelled' || o.startsWith('Missed')) return 'No meeting took place.';
  if (o === 'Scheduled') return 'The demo has not taken place yet.';
  if (d.syncStatus === 'NOTES_UNAVAILABLE') return `Notes unavailable. ${d.syncNote ?? 'Google Meet has no notes for this demo.'}`;
  return `Awaiting Notes. ${d.syncStatus === 'PERMISSION_REQUIRED' || d.syncStatus === 'SYNC_FAILED' ? d.syncNote ?? '' : 'They are added here automatically once Google has them.'}`.trim();
}
export const summaryFigures = (s: BaDemoReportSummary): { label: string; value: string }[] => [
  { label: 'Demos scheduled', value: String(s.demosScheduled) }, { label: 'Demos conducted', value: String(s.demosConducted) },
  { label: 'Meeting duration', value: lengthText(s.durationSeconds) }, { label: 'Missed or cancelled', value: String(s.demosMissed) },
  { label: 'Proposals sent', value: String(s.proposalsSent) }, { label: 'Amount proposed', value: formatPerf('amount', s.amountProposed) },
  { label: 'Amount received', value: formatPerf('amount', s.amountReceived) }, { label: 'Follow-ups', value: String(s.followUps) }
];

/** The daily report's own text (Work Completed needs 10 words), so the Business Associate writes nothing. */
export function demoReportText(s: BaDemoReportSummary, facts: BaDailyFacts | null): { workCompleted: string; pendingWork: string } {
  const t = facts ? composeBaDailyReport(facts) : { workCompleted: '', pendingWork: '' };
  const min = DAILY_REPORT_FIELDS.find(f => f.key === 'workCompleted')!.minWords ?? 0;
  if (countWords(t.workCompleted) >= min) return t;
  return { ...t, workCompleted: `Daily demo report: ${s.demosScheduled} demos scheduled, ${s.demosConducted} conducted, ${s.demosMissed} missed or cancelled, ${s.proposalsSent} proposals sent, ${s.followUps} follow-ups completed.` };
}
