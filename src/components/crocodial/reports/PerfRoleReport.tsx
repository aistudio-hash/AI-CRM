import React, { useEffect, useState } from 'react';
import type { PerfDaily, PerfEmployee } from '../../../../shared/contracts';
import { formatPerf, PERF_DESIGNATION_LABEL, PERF_METRICS } from '../../../../shared/performanceMetrics';
import { perfApi } from '../../../lib/api/employeePerformance';
import { errorMessage } from '../../../lib/api/client';
import { dayText } from './format';

/**
 * The role-specific figures of ONE employee, the same on HR > Employee Performance and HR > Crocodial Activity (and in the PDFs, which are drawn from the same
 * database answer): a Telecaller, a Business Associate and a Sales Executive each get their own parameters (shared/performanceMetrics.ts) and nothing else.
 * A figure that could not be read says N/A, never 0.
 */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dateCell = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${dayText(ymd)}`; };

/** The Weekly report: one row for each date and the period's own totals at the bottom (counted over the period, not added up from the days). */
export const PerfDailyTable: React.FC<{ d: PerfDaily }> = ({ d }) => {
  const e = d.employee;
  if (!e) return null;
  const defs = PERF_METRICS[e.designation];
  return (
    <section className="space-y-1" aria-label={`${PERF_DESIGNATION_LABEL[e.designation]} weekly performance`} data-testid="perf-daily">
      <h3 className="text-sm font-bold text-slate-800">{PERF_DESIGNATION_LABEL[e.designation]} performance, date by date <span className="text-xs font-normal text-slate-500">· {e.name} · {e.departmentName}</span></h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs" data-testid="perf-daily-table">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2 font-semibold">Date</th>{defs.map(m => <th key={m.key} scope="col" className="px-3 py-2 text-right font-semibold" title={m.source}>{m.label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {d.days.map(x => (
              <tr key={x.date} data-testid="perf-daily-row">
                <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">{dateCell(x.date)}</td>
                {defs.map(m => <td key={m.key} className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${x.metrics[m.key] == null ? 'text-amber-700' : ''}`}>{formatPerf(m.kind, x.metrics[m.key])}</td>)}
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold" data-testid="perf-daily-total">
              <td className="px-3 py-2">Weekly Total</td>
              {defs.map(m => <td key={m.key} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatPerf(m.kind, e.metrics[m.key])}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-500">Totals are counted over the whole period, not added up from the days (a lead, shop or proposal seen on two days is one). N/A: the figure could not be read.</p>
    </section>
  );
};

/** The figures of one period (Daily, Monthly, Custom) as cards: only the parameters of the employee's job role. */
export const PerfRoleCards: React.FC<{ e: PerfEmployee }> = ({ e }) => (
  <div className="space-y-1" data-testid="perf-role-figures">
    <h3 className="text-sm font-bold text-slate-800">{PERF_DESIGNATION_LABEL[e.designation]} performance</h3>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {PERF_METRICS[e.designation].map(m => (
        <div key={m.key} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2" title={m.source}>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{m.label}</p>
          <p className={`mt-0.5 text-base font-extrabold tabular-nums ${e.metrics[m.key] == null ? 'text-amber-700' : 'text-slate-900'}`}>{formatPerf(m.kind, e.metrics[m.key])}</p>
        </div>
      ))}
    </div>
  </div>
);

/** What HR > Crocodial Activity shows for a Sales employee with a job role, in place of the generic call figures: read through the Employee Performance report. */
export const PerfRoleView: React.FC<{ profileId: string; from: string; to: string; byDay: boolean }> = ({ profileId, from, to, byDay }) => {
  const [state, setState] = useState<{ daily?: PerfDaily; one?: PerfEmployee | null } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setState(null); setError('');
    const job = byDay ? perfApi.daily({ from, to, profileId }).then(daily => ({ daily })) : perfApi.report({ from, to, profileId }).then(r => ({ one: r.sections.flatMap(s => s.employees)[0] ?? null }));
    job.then(s => { if (live) setState(s); }).catch(e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [profileId, from, to, byDay]);
  if (error) return <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p>;
  if (!state) return <p className="text-xs text-slate-500" role="status">Loading…</p>;
  if (state.daily) return state.daily.hasData ? <PerfDailyTable d={state.daily} /> : <p className="text-xs text-slate-500" data-testid="perf-role-none">No role performance to show for this employee.</p>;
  return state.one ? <PerfRoleCards e={state.one} /> : <p className="text-xs text-slate-500" data-testid="perf-role-none">No role performance to show for this employee.</p>;
};
