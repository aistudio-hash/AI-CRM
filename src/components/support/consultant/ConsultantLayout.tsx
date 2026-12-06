import React from 'react';
import { useNotifications } from '../../../context/NotificationContext';
import { DashboardShell } from '../../layout/shell';
import { mobileTabItems, pageOfNav, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../../layout/roleNav';
import { WorkspaceTabs } from '../../layout/WorkspaceTabs';
import { consultantMenu } from './consultantNav';
import { LeaveCenter } from '../../leave/LeaveCenter';
import { useChatNavBadge } from '../../chat/ChatRoute';
import { useReportsBadge } from '../../reports/reportEvents';

export const CONSULTANT_PAGES = ['customers', 'addons', 'followups', 'onboarding', 'client-documents', 'client-calendar', 'chat', 'raise-issue', 'work-reports', 'notifications'] as const;
export type ConsultantPage = (typeof CONSULTANT_PAGES)[number];

/** Shell of the Technical Consultant / Meta Verifier dashboard (sidebar + top bar), responsive. */
export const ConsultantLayout: React.FC<{
  userName: string;
  count?: number;
  /** Customers waiting in the Customers panel. */
  newCount?: number;
  /** Customers in Add-ons Services. */
  addonsCount?: number;
  /** Follow-ups due for consultation. */
  followUpsCount?: number;
  /** The Meta Verifier does the first verification only: no add-ons, no follow-ups. */
  mode?: 'consultant' | 'verifier';
  page: ConsultantPage;
  onSelectPage: (page: ConsultantPage) => void;
  onSignOut: () => void;
  children: React.ReactNode;
}> = ({ userName, count, newCount, addonsCount, followUpsCount, mode = 'consultant', page, onSelectPage, onSignOut, children }) => {
  const verifier = mode === 'verifier';
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  const reportsBadge = useReportsBadge();
  // the approved menu (project 4, consultantNav.ts): Customers and Client portal as workspaces with tabs, and five phone tabs
  const menu = consultantMenu({ verifier, newCount, onboardingCount: count, addonsCount, followUpsCount, reportsBadge, chatUnread, notificationsUnread: unreadCount });
  const current = workspaceOfPage(menu, page);
  return (
    <DashboardShell
      title="Amuwa"
      subtitle={verifier ? 'Meta Verification' : 'Technical Consulting'}
      ariaLabel={verifier ? 'Meta Verifier navigation' : 'Technical Consultant navigation'}
      groups={toShellGroups(menu)}
      active={current?.id ?? page}
      onSelect={id => onSelectPage(pageOfNav(menu, id, 'customers') as ConsultantPage)}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: userName, role: verifier ? 'Meta Verifier' : 'Technical Consultant' }}
      onSignOut={onSignOut}
      topActions={<LeaveCenter />}
      wide
      flush={page === 'chat'}
    >
      {current && current.tabs.length > 1 && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => onSelectPage(id as ConsultantPage)}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label, badge: t.badge }))} />
      )}
      {children}
    </DashboardShell>
  );
};
