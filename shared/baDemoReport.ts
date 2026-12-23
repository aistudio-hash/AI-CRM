import type { BaDemoFigures, ReportDemo } from './contracts.js';
import { formatPerf } from './performanceMetrics.js';

/** The Business Associate demo reports (20270611000100, 20270612000100): the words the screens and the PDFs share, so they always say the same. */
export const lengthText = (s: number | null): string => {
  if (s == null) return 'Duration not recorded';
  if (s > 0 && s < 60) return 'Under 1 min';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
/** Took place: the database's answer; in a report stored before 20270612000100, the recorded outcome. */
const held = (d: ReportDemo): boolean => d.conducted ?? d.demoStatus === 'COMPLETED';
export const hasNotes = (d: ReportDemo): boolean => !!(d.summary || d.discussion || d.requirements || d.actionItems || d.followUp);

export interface DemoState { label: string; tone: 'good' | 'wait' | 'plain' | 'bad'; /** what stands in place of the notes while there are none */ message: string | null }
/** One demo in one word, and the line that stands in for missing notes. `own`: the reader is its Business Associate, who can add notes. */
export function demoState(demo: ReportDemo, own = false, now = Date.now()): DemoState {
  const d = own || !demo.syncNote ? demo : { ...demo, syncNote: demo.syncNote.replace(/\s*(You can still a|A)dd (them|the notes|notes) yourself\.?/, '').trim() || null };
  if (hasNotes(d)) return { label: 'Completed', tone: 'good', message: null };
  if (!held(d)) {
    if (d.noShow === 'CLIENT') return { label: 'Client did not join', tone: 'bad', message: 'No meeting took place.' };
    if (d.demoStatus === 'CANCELLED') return { label: 'Cancelled', tone: 'bad', message: 'No meeting took place.' };
    if (new Date(d.scheduledStart).getTime() > now) return { label: 'Scheduled', tone: 'plain', message: null };
    if (d.syncStatus === 'IN_PROGRESS') return { label: 'In progress', tone: 'plain', message: 'Meeting notes will appear automatically when available.' };
    if (d.noShow === 'BA') return { label: 'Missed', tone: 'bad', message: 'No meeting took place.' };
    // over by the calendar, with neither a record at Google nor an outcome in Appointo
    if (d.syncStatus === 'NOTES_UNAVAILABLE') return { label: 'Not held', tone: 'bad', message: d.syncNote ?? 'There is no record of this meeting.' };
    return { label: new Date(d.scheduledEnd).getTime() <= now ? 'Not confirmed yet' : 'In progress', tone: 'wait', message: d.syncNote ?? 'Meeting notes will appear automatically when available.' };
  }
  if (d.syncStatus === 'NOTES_UNAVAILABLE') return { label: 'Completed', tone: 'good', message: `No meeting notes. ${d.syncNote ?? 'Google Meet has none for this demo.'}` };
  const why = d.syncStatus === 'PERMISSION_REQUIRED' || d.syncStatus === 'SYNC_FAILED' ? d.syncNote : null;
  return { label: 'Awaiting notes', tone: 'wait', message: why ?? 'Meeting notes will appear automatically when available.' };
}

/** The ten figures of a report, in one order everywhere. A figure that is not part of the answer is left out; one that could not be read is N/A, never 0. */
export function reportFigures(s: Partial<BaDemoFigures>): { key: string; label: string; value: string }[] {
  const n = (v: number | null) => (v == null ? 'N/A' : v.toLocaleString('en-IN'));
  const all: [keyof BaDemoFigures, string, (v: number | null) => string][] = [
    ['demosConducted', 'Demos conducted', n], ['durationSeconds', 'Total duration', lengthText], ['proposalsSent', 'Proposals sent', n],
    ['demosScheduled', 'Demos scheduled', n], ['connectedCalls', 'Connected calls', n], ['leads', 'Leads', n], ['callSeconds', 'Call duration', v => formatPerf('duration', v)],
    ['followUps', 'Follow-ups', n], ['amountProposed', 'Amount proposed', v => formatPerf('amount', v)], ['amountReceived', 'Amount received', v => formatPerf('amount', v)]
  ];
  return all.filter(([key]) => s[key] !== undefined).map(([key, label, show]) => ({ key, label, value: show(s[key] ?? null) }));
}
