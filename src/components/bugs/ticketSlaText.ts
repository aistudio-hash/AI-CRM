import type { DevBugSlaBrief, DevBugSlaState, DevBugSlaTargetKey } from '../../../shared/contracts';

/**
 * Phase 3c (20270414000800): the words for the reply targets. Every number is working time (the hours the Managing Director set,
 * 10:00 to 19:00 India time on working days to start with), never clock time: "2 h" can span a night.
 */
export const SLA_TARGET_LABEL: Record<DevBugSlaTargetKey, string> = {
  URGENT: 'Urgent', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', FEATURE_REQUEST: 'Feature request'
};

/** 45 → "45 min", 90 → "1 h 30 min", 120 → "2 h" (working time) */
export function slaMinutes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–';
  const m = Math.max(0, Math.round(n));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

export type SlaTone = 'ok' | 'warn' | 'late' | 'muted';

/** The reply clock on a row: what it says and how loud; null when nothing is measured */
export function slaReplyBadge(s: DevBugSlaBrief | null | undefined): { text: string; tone: SlaTone } | null {
  if (!s) return null;
  const left = s.responseTargetMinutes - s.responseMinutes;
  switch (s.responseState as DevBugSlaState) {
    case 'DUE': return { text: `Reply due in ${slaMinutes(left)}`, tone: 'ok' };
    case 'DUE_SOON': return { text: `Reply due in ${slaMinutes(left)}`, tone: 'warn' };
    case 'OVERDUE': return { text: `No reply: ${slaMinutes(-left)} past the target`, tone: 'late' };
    case 'MET': return { text: `Replied in ${slaMinutes(s.responseMinutes)}`, tone: 'muted' };
    case 'MISSED': return { text: `Replied late (${slaMinutes(s.responseMinutes)})`, tone: 'warn' };
    default: return null;
  }
}

export const SLA_TONE_CLASS: Record<SlaTone, string> = {
  ok: 'border-slate-200 bg-slate-50 text-slate-700',
  warn: 'border-amber-200 bg-amber-50 text-amber-800',
  late: 'border-rose-200 bg-rose-50 text-rose-800',
  muted: 'border-emerald-200 bg-emerald-50 text-emerald-800'
};

/** "10:00" + "19:00" → minutes in a working day (540) */
export function slaDayMinutes(start: string, end: string): number {
  const at = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  return Math.max(0, at(end) - at(start));
}
