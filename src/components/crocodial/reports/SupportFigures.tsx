import React from 'react';
import type { CrocHrEmployeeDay, CrocReportCalls, CrocReportFollowups } from '../../../../shared/contracts';
import { supportFigures, SUPPORT_FIGURES_NOTE } from '../../../../shared/crocodialSupport';
import { dayText } from './format';

/** A Support employee's Crocodial figures (shared/crocodialSupport.ts): the standard report plus the Support parameters, N/A (never 0) when not available. */
export const SupportCards: React.FC<{ calls: CrocReportCalls; followups: CrocReportFollowups | null; testId?: string }> = ({ calls, followups, testId = 'hr-support-figures' }) => (
  <div className="grid grid-cols-2 gap-2 md:grid-cols-5" data-testid={testId}>
    {supportFigures(calls, followups).map(x => (
      <div key={x.key} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2" title={x.hint}>
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{x.label}</p>
        <p className={`mt-0.5 text-base font-extrabold tabular-nums ${x.value === 'N/A' ? 'text-amber-700' : 'text-slate-900'}`}>{x.value}</p>
      </div>
    ))}
  </div>
);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dateCell = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${dayText(ymd)}`; };

/** The Weekly report of a Support employee: one row for each date and the period's own totals (counted over the period, not added up from the days). */
export const SupportWeekTable: React.FC<{ days: CrocHrEmployeeDay[]; calls: CrocReportCalls; followups: CrocReportFollowups | null }> = ({ days, calls, followups }) => {
  const heads = supportFigures(calls, followups);
  return (
    <section className="space-y-1" aria-label="Support activity, date by date" data-testid="hr-support-week">
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr><th scope="col" className="px-2.5 py-2 font-semibold">Date</th>{heads.map(h => <th key={h.key} scope="col" className="px-2.5 py-2 text-right font-semibold" title={h.hint}>{h.label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {days.map(d => (
              <tr key={d.date} data-testid="hr-support-week-row">
                <td className="whitespace-nowrap px-2.5 py-2 font-semibold text-slate-800">{dateCell(d.date)}</td>
                {d.calls ? supportFigures(d.calls, d.followups).map(x => <td key={x.key} className={`whitespace-nowrap px-2.5 py-2 text-right tabular-nums ${x.value === 'N/A' ? 'text-amber-700' : ''}`}>{x.value}</td>)
                  : <td colSpan={heads.length} className="px-2.5 py-2 text-slate-500">No data for this date.</td>}
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold" data-testid="hr-support-week-total">
              <td className="px-2.5 py-2">Weekly Total</td>
              {heads.map(x => <td key={x.key} className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums">{x.value}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-500">{SUPPORT_FIGURES_NOTE}</p>
    </section>
  );
};
