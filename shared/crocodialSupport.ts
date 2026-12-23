import type { CrocReportCalls, CrocReportFollowups } from './contracts.js';

/**
 * The Crocodial Activity figures of a SUPPORT employee (HR > Crocodial Activity, the screen and every PDF read this one list, so they cannot differ). Sales
 * employees keep their job-role parameters (shared/performanceMetrics.ts). Every figure is one Crocodial already gives; Customers Approached is the only new one
 * (migration 20270603000100) and reads N/A, never 0, until that migration has run or when the data was not read.
 */
export interface SupportFigure { key: string; label: string; value: string; hint?: string }

const duration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
};
const n = (v: number | null | undefined): string => (v === null || v === undefined ? 'N/A' : String(v));

export function supportFigures(c: CrocReportCalls, f: CrocReportFollowups | null): SupportFigure[] {
  return [
    { key: 'made', label: 'Total Outgoing Calls', value: n(c.made) },
    { key: 'incoming', label: 'Total Incoming Calls', value: n(c.incoming) },
    { key: 'connected', label: 'Connected Calls', value: n(c.connected), hint: 'outgoing' },
    { key: 'notConnected', label: 'Not Connected Calls', value: n(c.notConnected), hint: 'outgoing' },
    { key: 'connectRate', label: 'Connection %', value: c.connectRate === null || c.connectRate === undefined ? 'N/A' : `${c.connectRate.toFixed(1)}%`, hint: 'connected / outgoing' },
    { key: 'talkSeconds', label: 'Total Call Duration', value: duration(c.talkSeconds), hint: 'connected outgoing calls' },
    { key: 'uniqueNumbers', label: 'Unique Numbers', value: n(c.uniqueNumbers), hint: 'numbers called, each once' },
    { key: 'customersApproached', label: 'Customers Approached', value: n(c.customersApproached), hint: 'CRM customers, each once' },
    { key: 'followups', label: 'Follow-ups', value: f ? `${f.completed} / ${f.scheduled}` : 'N/A', hint: 'completed / scheduled' },
    { key: 'missed', label: 'Missed Calls', value: n(c.missed) }
  ];
}

export const SUPPORT_FIGURES_NOTE = 'Connected, Not Connected and Connection % are of outgoing calls; Total Call Duration is the talk time of connected outgoing calls. '
  + 'Unique Numbers counts each phone number called once; Customers Approached counts each CRM customer (a Crocodial lead linked to a customer) called or answered once, '
  + 'however many times. Weekly totals are counted over the whole period, not added up from the days. N/A: not available, never counted as zero.';
