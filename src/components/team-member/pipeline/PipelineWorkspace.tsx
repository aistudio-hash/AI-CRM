import React, { useEffect, useState } from 'react';
import type { PipelineCounts } from '../../../../shared/contracts';
import { AddLeadView, EditLeadView } from './LeadForms';
import { HeadOwnedAddLead } from './HeadOwnedAddLead';
import { useAuth } from '../../../context/AuthContext';
import { LeadsView } from './LeadsView';
import { OnboardingCustomerView, OnboardingListView } from './OnboardingViews';
import { PotentialView } from './PotentialView';
import { StageBoard } from './StageBoard';
import { FollowUpsView } from './FollowUpsView';
import { SalesReports } from './SalesReports';
import { PartPaymentsView } from '../../payments/PartPaymentsView';

export type PipelineSection = 'leads' | 'potential' | 'onboarding' | 'part-payments';

type Page =
  | { kind: 'list' }
  | { kind: 'add-lead' }
  | { kind: 'edit-lead'; id: string }
  | { kind: 'onboarding-customer'; id: string };

/**
 * My Leads → Leads / Potential / Onboarding. One customer record moves
 * through the three sections; every view reads from and writes to the API.
 */
export const PipelineWorkspace: React.FC<{
  section: PipelineSection;
  counts: PipelineCounts | null;
  /** Open the "Add lead" form directly (e.g. from the Home quick action). */
  startWithAdd?: boolean;
  /** Changes whenever the user re-selects a section in the sidebar. */
  resetKey?: number;
  /** Support staff: only their own records, no inbound enquiries strip. */
  ownOnly?: boolean;
  /** Business Associate: the Leads list has the five filters (All Leads, My Leads, Department Leads, To Accounts, Returned by Accounts). */
  leadFilters?: boolean;
  /** Show the "Pipeline board" (stages, Kanban, filters) next to the Leads list. Only where the caller's whole scope is what the page is about (the Sales Team Member's own leads). */
  board?: boolean;
  /** Sales Executive: "Send to Appointo" on each own lead opens the Telecaller's demo booking form (BookDemoDialog). */
  appointo?: boolean;
  onNavigate: (section: PipelineSection) => void;
  /** Told whether the list (true) or a form / record (false) is open, so a page can show list-only controls (the Operations Head's employee filter) only on the list. */
  onListChange?: (onList: boolean) => void;
}> = ({ section, counts, startWithAdd, resetKey, ownOnly, leadFilters, board, appointo, onNavigate, onListChange }) => {
  const [page, setPage] = useState<Page>(startWithAdd ? { kind: 'add-lead' } : { kind: 'list' });
  // a Department Head has no team: their lead form asks who owns the lead (Myself first)
  const isHead = useAuth().profile?.role === 'DEPARTMENT_HEAD';
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  // the Leads list, the follow-ups (20270711000100), the stage board (20270604000100) or the reports (20270606000100) over the same leads
  const [view, setView] = useState<'list' | 'follow-ups' | 'board' | 'reports'>('list');
  useEffect(() => onListChange?.(page.kind === 'list'), [page.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Switching section resets to its list unless a cross-section open is pending.
  useEffect(() => {
    if (pendingOpen && section === 'onboarding') {
      setPage({ kind: 'onboarding-customer', id: pendingOpen });
      setPendingOpen(null);
    } else if (!(startWithAdd && section === 'leads')) {
      setPage({ kind: 'list' });
    }
    window.scrollTo?.({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, resetKey]);
  useEffect(() => {
    if (startWithAdd) setPage({ kind: 'add-lead' });
  }, [startWithAdd]);

  if (section === 'leads') {
    if (page.kind === 'add-lead')
      return isHead
        ? <HeadOwnedAddLead onCancel={() => setPage({ kind: 'list' })} onSaved={id => setPage({ kind: 'edit-lead', id })} />
        : <AddLeadView onCancel={() => setPage({ kind: 'list' })} onSaved={id => setPage({ kind: 'edit-lead', id })} />;
    if (page.kind === 'edit-lead')
      return <EditLeadView id={page.id} onBack={() => setPage({ kind: 'list' })} onMovedToPotential={() => onNavigate('potential')} />;
    const list = <LeadsView counts={counts} showInbound={!ownOnly} mine={ownOnly} leadFilters={leadFilters} appointo={appointo} onAdd={() => setPage({ kind: 'add-lead' })} onEdit={id => setPage({ kind: 'edit-lead', id })} />;
    if (!board) return list;
    return (
      <div className="space-y-4">
        <div role="tablist" aria-label="Leads view" className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5">
          {([['list', 'Leads list'], ['follow-ups', 'Follow-ups'], ['board', 'Pipeline board'], ['reports', 'Reports']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${view === id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`} onClick={() => setView(id)}>{label}</button>
          ))}
        </div>
        {view === 'follow-ups' ? <FollowUpsView onOpen={id => setPage({ kind: 'edit-lead', id })} /> : view === 'board' ? <StageBoard onOpen={id => setPage({ kind: 'edit-lead', id })} /> : view === 'reports' ? <SalesReports /> : list}
      </div>
    );
  }
  if (section === 'potential') {
    return (
      <PotentialView
        counts={counts}
        ownOnly={ownOnly}
      />
    );
  }
  if (section === 'part-payments') {
    return (
      <PartPaymentsView
        mode="sales"
        onOpenOnboarding={id => {
          setPendingOpen(id);
          onNavigate('onboarding');
        }}
      />
    );
  }
  if (page.kind === 'onboarding-customer') return <OnboardingCustomerView id={page.id} onBack={() => setPage({ kind: 'list' })} />;
  return <OnboardingListView counts={counts} ownOnly={ownOnly} onOpen={id => setPage({ kind: 'onboarding-customer', id })} />;
};
