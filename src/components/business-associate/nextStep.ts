import type { BaContactRow } from '../../../shared/contracts';

/** What a Business Associate does next with a client (Sales pipeline › My clients), from the row alone. `kind` picks the button's page. */
export type NextStepKind = 'demo' | 'research' | 'quotation' | 'contact' | 'schedule';
export interface NextStep { kind: NextStepKind; label: string }

const CLOSED = new Set(['CONVERSION_SUBMITTED', 'COMPLETED', 'LOST']);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function nextStep(c: BaContactRow, now = new Date()): NextStep | null {
  if (c.converted || CLOSED.has(c.stage)) return null;
  if (c.nextDemo) {
    const at = new Date(c.nextDemo.startsAt);
    if (at < now) return { kind: 'demo', label: 'Mark demo done' };
    if (sameDay(at, now)) return { kind: 'demo', label: 'Join demo today' };
    return c.researchedAt ? { kind: 'demo', label: 'Demo booked' } : { kind: 'research', label: 'Research before the demo' };
  }
  if (c.quotation) return { kind: 'quotation', label: 'Follow up the quotation' };
  if (c.lastDemo?.status === 'COMPLETED') return { kind: 'quotation', label: 'Send quotation' };
  if (!c.lastContactedAt) return { kind: 'contact', label: 'Call the client' };
  if (!c.researchedAt) return { kind: 'research', label: 'Do research' };
  return { kind: 'schedule', label: 'Schedule demo' };
}
