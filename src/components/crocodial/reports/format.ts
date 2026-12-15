import type { CrocReportFile } from '../../../../shared/contracts';

/** Formatting for the Crocodial activity report screens. Every time is shown in India time (the business time zone), whatever the browser's. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "06 Dec 2026" from a YYYY-MM-DD calendar day (no time zone applies to a day). */
export const dayText = (ymd: string): string => { const [y, m, d] = ymd.slice(0, 10).split('-').map(Number); return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`; };
export const periodText = (from: string, to: string): string => (from === to ? dayText(from) : `${dayText(from)} to ${dayText(to)}`);
/** "12 Dec 2026, 02:05 pm IST" */
export const istDateTime = (iso: string | null | undefined): string => {
  if (!iso) return 'Not available';
  const parts = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${g('day')} ${g('month')} ${g('year')}, ${g('hour')}:${g('minute')} ${g('dayPeriod').toLowerCase()} IST`;
};
/** Talk time as hours, minutes and seconds ("1h 25m 30s"): exact, never a rounded decimal. */
export const talkTime = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m ${String(r).padStart(2, '0')}s` : m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
};
export const percent = (v: number | null | undefined): string => (v === null || v === undefined ? 'N/A' : `${v.toFixed(1)}%`);
export const DIVISION_LABEL = { SALES: 'Sales', SUPPORT: 'Support' } as const;
/** The Operations Head is shown as "CEO" in this CRM (shared/roleNames.ts); both names are given so nobody has to guess. */
export const roleLabel = (designation: string): string => (designation === 'Operations Head' ? 'Operations Head (CEO)' : designation);
export const submitterRole = (d: 'OH' | 'DH'): string => (d === 'OH' ? 'Operations Head (CEO)' : 'Department Head');

/** A PDF (base64 in the API's answer) as a Blob URL for the viewer; the caller revokes it. */
export function pdfObjectUrl(f: CrocReportFile): string {
  const bytes = Uint8Array.from(atob(f.contentBase64), c => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}
