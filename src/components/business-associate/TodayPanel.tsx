import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckSquare, MapPinned, Plus } from 'lucide-react';
import type { BaDashboardMetrics } from '../../../shared/contracts';
import { fieldVisitApi } from '../../lib/api/endpoints';

/**
 * "Today" at the top of the Sales dashboard's Home (pull request 1.5; mockups "Sales Executive on a phone" and "Business Associate and
 * Telecaller on a phone"): the one action and the two or three things that need the person today, each opening its workspace.
 * A Sales Executive: Add a lead, today's visits, my tasks. A Business Associate: leads waiting for a demo slot, today's demos, my tasks.
 * Figures come from calls Home already makes (/ba/metrics) and, for a Sales Executive only, the field-visit overview (one request).
 */
export const TodayPanel: React.FC<{
  businessAssociate: boolean;
  metrics: BaDashboardMetrics | null;
  onOpen: (page: 'fv-add' | 'fv-my-visits' | 'work-tasks' | 'demo-management' | 'demos') => void;
}> = ({ businessAssociate, metrics, onOpen }) => {
  const [visitsToday, setVisitsToday] = useState<number | null>(null);
  useEffect(() => {
    if (businessAssociate) return;
    let live = true;
    fieldVisitApi.overview().then(o => { if (live) setVisitsToday(o.todayScheduled); }, () => undefined);
    return () => { live = false; };
  }, [businessAssociate]);

  const card = 'flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300';
  const figure = (n: number | null | undefined) => (n === null || n === undefined ? '–' : String(n));
  return (
    <section aria-label="Today" className="space-y-3">
      {!businessAssociate && (
        <button type="button" onClick={() => onOpen('fv-add')}
          className="flex w-full min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 text-base font-bold text-white shadow-sm hover:bg-blue-700 sm:w-auto">
          <Plus className="h-5 w-5" aria-hidden="true" /> Add a lead
        </button>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {businessAssociate ? (
          <>
            <button type="button" className={`${card} ${metrics?.pendingDemos ? 'border-blue-400' : ''}`} onClick={() => onOpen('demo-management')}>
              <CalendarClock className="h-6 w-6 text-blue-600" aria-hidden="true" />
              <span><span className="block text-sm font-semibold text-slate-900">Waiting for a demo slot</span>
                <span className="block text-xs text-slate-500">{figure(metrics?.pendingDemos)} leads to schedule</span></span>
            </button>
            <button type="button" className={card} onClick={() => onOpen('demos')}>
              <CalendarClock className="h-6 w-6 text-emerald-600" aria-hidden="true" />
              <span><span className="block text-sm font-semibold text-slate-900">Today's demos</span>
                <span className="block text-xs text-slate-500">{figure(metrics?.todaysDemos)} today</span></span>
            </button>
          </>
        ) : (
          <button type="button" className={card} onClick={() => onOpen('fv-my-visits')}>
            <MapPinned className="h-6 w-6 text-blue-600" aria-hidden="true" />
            <span><span className="block text-sm font-semibold text-slate-900">Today's visits</span>
              <span className="block text-xs text-slate-500">{figure(visitsToday)} scheduled today</span></span>
          </button>
        )}
        <button type="button" className={card} onClick={() => onOpen('work-tasks')}>
          <CheckSquare className="h-6 w-6 text-slate-600" aria-hidden="true" />
          <span><span className="block text-sm font-semibold text-slate-900">My tasks</span>
            <span className="block text-xs text-slate-500">Work from your manager</span></span>
        </button>
      </div>
    </section>
  );
};
