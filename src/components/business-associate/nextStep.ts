import type { BaContactRow } from '../../../shared/contracts';

/** What a Business Associate does next with a client (Sales pipeline › My clients), from the row alone. `kind` picks the button's page. */
export type NextStepKind = 'demo' | 'mark-done' | 'research' | 'quotation' | 'contact' | 'schedule';
export interface NextStep { kind: NextStepKind; label: string }

const CLOSED = new Set(['CONVERSION_SUBMITTED', 'COMPLETED', 'LOST']);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

export function nextStep(c: BaContactRow, now = new Date()): NextStep | null {
  if (c.converted || CLOSED.has(c.stage)) return null;
  // nextDemo: a booked demo that has not ended yet (the database drops it once it ends); lastDemo: the latest demo, ended or not
  if (c.nextDemo) {
    const at = new Date(c.nextDemo.startsAt);
    if (at <= now || sameDay(at, now)) return { kind: 'demo', label: 'Join demo today' };
    return c.researchedAt ? { kind: 'demo', label: 'Demo booked' } : { kind: 'research', label: 'Research before the demo' };
  }
  if (c.lastDemo && (c.lastDemo.status === 'SCHEDULED' || c.lastDemo.status === 'RESCHEDULED')) return { kind: 'mark-done', label: 'Mark demo done' };
  // a follow-up date (the contact's, else the Telecaller's) that has come: the same rule as the Pending Follow-ups count
  if (c.nextFollowUp && c.nextFollowUp.slice(0, 10) <= ymd(now)) return { kind: 'contact', label: `Follow up (due ${dayLabel(c.nextFollowUp.slice(0, 10))})` };
  if (c.quotation) return { kind: 'quotation', label: 'Follow up the quotation' };
  if (c.lastDemo?.status === 'COMPLETED') return { kind: 'quotation', label: 'Send quotation' };
  if (!c.lastContactedAt) return { kind: 'contact', label: 'Call the client' };
  if (!c.researchedAt) return { kind: 'research', label: 'Do research' };
  return { kind: 'schedule', label: 'Schedule demo' };
}
