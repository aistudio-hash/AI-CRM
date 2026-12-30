import React, { Suspense, lazy, useState } from 'react';
import { Spinner } from './shared';

const FollowUpsView = lazy(() => import('./FollowUpsView').then(m => ({ default: m.FollowUpsView })));
const SalesReports = lazy(() => import('./SalesReports').then(m => ({ default: m.SalesReports })));
const CustomerQuickView = lazy(() => import('./CustomerQuickView').then(m => ({ default: m.CustomerQuickView })));

/**
 * A leads page of a Team Lead or a Department Head, with the follow-ups (docs/LEAD_FOLLOW_UPS.md) and the reports (docs/SALES_PIPELINE_REPORTS.md) over the
 * same people's leads next to it. The page itself is not changed; whose leads they are is decided by the database.
 */
export const LeadsWithFollowUps: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [view, setView] = useState<'list' | 'follow-ups' | 'reports'>('list');
  const [openId, setOpenId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Leads view" className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5">
        {([['list', 'Leads list'], ['follow-ups', 'Follow-ups'], ['reports', 'Reports']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${view === id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`} onClick={() => setView(id)}>{label}</button>
        ))}
      </div>
      {view === 'list' ? children : view === 'reports' ? <Suspense fallback={<Spinner label="Loading reports…" />}><SalesReports /></Suspense> : (
        <Suspense fallback={<Spinner label="Loading follow-ups…" />}>
          <FollowUpsView onOpen={setOpenId} version={version} />
          {openId && <CustomerQuickView id={openId} title="Lead details" onClose={() => { setOpenId(null); setVersion(v => v + 1); }} />}
        </Suspense>
      )}
    </div>
  );
};
