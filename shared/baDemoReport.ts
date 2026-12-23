import type { BaDemoFigures, ReportDemo } from './contracts.js';

/** The Business Associate demo reports (20270612000100, 20270613000100): the words and rules the screens and the PDFs share, so they always say the same. */
export const lengthText = (s: number | null): string => {
  if (s == null) return 'Duration not recorded';
  if (s > 0 && s < 60) return 'Under 1 min';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
/** The length of one demo: "29 minutes". */
export const minutesText = (s: number | null): string => {
  const m = Math.round((s ?? 0) / 60);
  return s == null || m >= 60 ? lengthText(s) : m < 1 ? 'Under 1 minute' : `${m} minute${m === 1 ? '' : 's'}`;
};
export const hasNotes = (d: ReportDemo): boolean => !!(d.summary || d.discussion || d.requirements || d.actionItems || d.followUp);

/** The meeting took place: the database's answer; for demos stored with an older daily report, recorded as Completed or seen by Google. */
const tookPlace = (d: ReportDemo): boolean => d.conducted ?? (d.demoStatus === 'COMPLETED' || (d.demoStatus !== 'CANCELLED' && d.noShow !== 'CLIENT' && !!d.actualEnd));
/** The reports list and count only these: never a missed, cancelled, upcoming or not yet held demo. (Appointo keeps them all.) */
export const conductedOnly = (list: ReportDemo[]): ReportDemo[] => list.filter(tookPlace);

export interface DemoState { label: 'Completed' | 'Awaiting notes'; /** what stands in place of the notes while there are none */ message: string | null }
/** A demo that took place: with its notes, still waiting for them, or without any. `own`: the reader is its Business Associate, who can add notes. */
export function demoState(demo: ReportDemo, own = false): DemoState {
  if (hasNotes(demo)) return { label: 'Completed', message: null };
  const why = own ? demo.syncNote : demo.syncNote?.replace(/\s*(You can still a|A)dd (them|the notes|notes) yourself\.?/, '').trim() || null;
  if (demo.syncStatus === 'NOTES_UNAVAILABLE') return { label: 'Completed', message: `No meeting notes. ${why ?? 'Google Meet has none for this demo.'}` };
  return { label: 'Awaiting notes', message: (demo.syncStatus === 'PERMISSION_REQUIRED' || demo.syncStatus === 'SYNC_FAILED' ? why : null) ?? 'Meeting notes will appear automatically when available.' };
}

/** The two totals of every demo report. (Calls, leads, proposals and money are in Employee Performance.) */
export const reportFigures = (s: Partial<BaDemoFigures>): { key: string; label: string; value: string }[] => [
  { key: 'demosConducted', label: 'Total demos conducted', value: (s.demosConducted ?? 0).toLocaleString('en-IN') },
  { key: 'durationSeconds', label: 'Total meeting duration', value: lengthText(s.durationSeconds ?? 0) }
];
/** The same two of a list of demos. */
export function figuresOf(list: ReportDemo[]): Partial<BaDemoFigures> {
  const held = conductedOnly(list);
  return { demosConducted: held.length, durationSeconds: held.reduce((n, d) => n + (d.durationSeconds ?? 0), 0) };
}
