import React, { useState } from 'react';
import { LeadsView } from '../../../team-member/pipeline/LeadsView';
import { PotentialView } from '../../../team-member/pipeline/PotentialView';
import { OnboardingListView } from '../../../team-member/pipeline/OnboardingViews';
import { PartPaymentsView } from '../../../payments/PartPaymentsView';
import { CustomerQuickView } from '../../../team-member/pipeline/CustomerQuickView';
import { StageBoard } from '../../../team-member/pipeline/StageBoard';
import { FollowUpsView } from '../../../team-member/pipeline/FollowUpsView';
import { SalesReports } from '../../../team-member/pipeline/SalesReports';
import { useSalesOverview } from './useSalesOverview';

/**
 * Wabastore Sales - Leads for the Super Admin. The same lead list as the Sales Team
 * Member dashboard (search, service / source / follow-up filters, status tabs, paging),
 * showing every lead the sub-department's team added. View only: leads are still
 * created and worked by the Sales Team Members.
 */
export const SalesLeads: React.FC<{ departmentId: string | undefined; initialOwnerId?: string }> = ({ departmentId, initialOwnerId }) => {
  const { data } = useSalesOverview(departmentId);
  const [openId, setOpenId] = useState<string | null>(null);
  // the list, the follow-ups (20270711000100), the stage board (20270604000100) or the reports (20270606000100) over the same department's leads
  const [view, setView] = useState<'list' | 'follow-ups' | 'board' | 'reports'>('list');
  if (!departmentId) return null;
  const tab = (on: boolean) => `shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${on ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`;
  return (
    <>
      <div role="tablist" aria-label="Leads view" className="mb-4 inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5">
        {([['list', 'Leads list'], ['follow-ups', 'Follow-ups'], ['board', 'Pipeline board'], ['reports', 'Reports']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} className={tab(view === id)} onClick={() => setView(id)}>{label}</button>
        ))}
      </div>
      {view === 'follow-ups' ? <FollowUpsView departmentId={departmentId} onOpen={setOpenId} readOnly /> : view === 'board' ? <StageBoard departmentId={departmentId} onOpen={setOpenId} /> : view === 'reports' ? <SalesReports departmentId={departmentId} /> : <LeadsView
        key={initialOwnerId || 'all'}
        counts={data?.leads ? { leads: data.leads } : null}
        showInbound={false}
        onAdd={() => undefined}
        onEdit={setOpenId}
        scope={{
          departmentId,
          division: 'SALES',
          initialOwnerId,
          members: (data?.members || []).map(m => ({ id: m.id, fullName: m.fullName })),
          title: 'Leads',
          subtitle: 'Every lead added by the Wabastore Sales team. Open one to see its details; the team members keep working them.'
        }}
      />}
      {openId && <CustomerQuickView id={openId} title="Lead details" onClose={() => setOpenId(null)} />}
    </>
  );
};

/** Wabastore Sales - Potential for the Super Admin: the Sales Team Member's Potential list, view only. */
export const SalesPotential: React.FC<{ departmentId: string | undefined; initialOwnerId?: string }> = ({ departmentId, initialOwnerId }) => {
  const { data } = useSalesOverview(departmentId);
  if (!departmentId) return null;
  return (
    <PotentialView
      key={initialOwnerId || 'all'}
      counts={data?.potential ? { potential: data.potential } : null}
      scope={{
        departmentId,
        division: 'SALES',
        initialOwnerId,
        members: (data?.members || []).map(m => ({ id: m.id, fullName: m.fullName }))
      }}
    />
  );
};

/** Wabastore Sales - Customer onboarding for the Super Admin: the Sales Team Member's onboarding list, view only. */
export const SalesOnboarding: React.FC<{ departmentId: string | undefined; initialOwnerId?: string }> = ({ departmentId, initialOwnerId }) => {
  const { data } = useSalesOverview(departmentId);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!departmentId) return null;
  return (
    <>
      <OnboardingListView
        key={initialOwnerId || 'all'}
        counts={data?.onboarding ? { onboarding: data.onboarding } : null}
        onOpen={setOpenId}
        scope={{
          departmentId,
          division: 'SALES',
          initialOwnerId,
          members: (data?.members || []).map(m => ({ id: m.id, fullName: m.fullName }))
        }}
      />
      {openId && <CustomerQuickView id={openId} title="Customer onboarding" onClose={() => setOpenId(null)} />}
    </>
  );
};

/** Wabastore Sales - Part payments for the Super Admin: the Sales Team Member's part-payments list, read only. */
export const SalesPartPayments: React.FC<{ departmentId: string | undefined }> = ({ departmentId }) => {
  if (!departmentId) return null;
  return <PartPaymentsView mode="sales" scope={{ departmentId, division: 'SALES' }} />;
};
