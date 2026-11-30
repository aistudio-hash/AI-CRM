import React, { useEffect, useState } from 'react';
import type { CrocodialActivity } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { incomeApi, rupees, units, type IncomeSummary } from '../../lib/income';

/** The office date (Asia/Kolkata), the calendar the database counts in. */
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const duration = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};
const Tile: React.FC<{ label: string; value: React.ReactNode; hint?: string }> = ({ label, value, hint }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-4">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900">{value}</p>
    {hint ? <p className="mt-0.5 text-xs text-slate-500">{hint}</p> : null}
  </div>
);

/**
 * Incentive targets and this month's activity (what "My Income" showed besides the earnings and the balance, which the Wallet already has).
 * Shown in the Wallet's Incentives tab. Someone without incentives (the summary is refused) sees nothing; calls only with a Crocodial mapping.
 */
export const IncentiveProgress: React.FC = () => {
  const [summary, setSummary] = useState<IncomeSummary | null>(null);
  const [calls, setCalls] = useState<CrocodialActivity['calls'] | null>(null);
  useEffect(() => {
    let alive = true;
    incomeApi.summary().then(s => { if (alive) setSummary(s); }, () => undefined);
    const now = new Date();
    crocodialApi.me()
      .then(s => (s.enabled ? crocodialApi.activity({ from: `${ymd(now).slice(0, 8)}01`, to: ymd(now) }) : null))
      .then(a => { if (alive) setCalls(a && a.enabled && a.calls ? a.calls : null); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!summary) return null;
  return (
    <div className="space-y-4" data-testid="incentive-progress">
      {summary.targets.length > 0 && (
        <section aria-label="Targets" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Targets</h2>
          {summary.targets.map(t => {
            const pct = Math.min(100, t.targetUnits ? (t.unitsDone / t.targetUnits) * 100 : 0);
            return (
              <div key={t.ruleId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold text-slate-800">{t.serviceName || t.name}</span>
                  <span className="tabular-nums text-slate-600" data-testid="target-progress">{units(t.unitsDone)} of {units(t.targetUnits)}</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-label={`${t.serviceName || t.name} target`} aria-valuemin={0} aria-valuemax={t.targetUnits} aria-valuenow={t.unitsDone}>
                  <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
          <p className="text-xs text-slate-500">A target is a goal: every sale earns from the first one.</p>
        </section>
      )}
      <section aria-label="Activity this month" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Business this month" value={rupees(summary.activity.businessThisMonth)} hint="Verified payments on your customers" />
        <Tile label="Demos completed" value={summary.activity.demosCompletedThisMonth} hint="This month" />
        <Tile label="Field visits completed" value={summary.activity.visitsCompletedThisMonth} hint="This month" />
        {calls && <Tile label="Calls this month" value={calls.made} hint={`${calls.connected} connected · ${duration(calls.talkSeconds)} talk time`} />}
      </section>
    </div>
  );
};

export default IncentiveProgress;
