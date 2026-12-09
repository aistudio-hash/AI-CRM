import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { addonsApi, pipelineApi, rechargesApi } from '../../lib/api/endpoints';
import type { AccountsPaymentCounts } from '../../../shared/contracts';
import { useNotifications } from '../../context/NotificationContext';
import { DashboardShell } from '../layout/shell';
import { mobileTabItems, pageOfNav, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { ACCOUNTS_PAGES, accountsMenu, type AccountsPage } from './accountsNav';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { useOpenChatRequest } from '../chat/chatEvents';
import { AccountsOverview } from './finance/AccountsOverview';
import { useOpenWalletAdminRequest } from '../wallet/walletEvents';
import { payoutsApi } from '../../lib/payouts';
import { usePipelineRealtime } from '../team-member/pipeline/shared';
import { LeaveCenter } from '../leave/LeaveCenter';
import { useRememberedPage } from '../../hooks/useRememberedPage';
import { useAccountsDesk } from './desk/deskShared';
import { ManualIncomeSection } from './desk/ManualIncome';
import { DeskDepartmentIncome } from './desk/DeskDepartmentIncome';
import { FinanceEmailCard } from './desk/FinanceEmailCard';
import { DeskExpenseSides } from './desk/DeskExpenseSides';
import { lazyPage } from '../../lib/lazyPage';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const PartPaymentsView = lazyPage(() => import('../payments/PartPaymentsView'), 'PartPaymentsView');
const AccountsConfirmations = lazyPage(() => import('./AccountsConfirmations'), 'AccountsConfirmations');
const ClientLogins = lazyPage(() => import('./ClientLogins'), 'ClientLogins');
const BusinessVerification = lazyPage(() => import('./BusinessVerification'), 'BusinessVerification');
const AccountsInvoices = lazyPage(() => import('./AccountsInvoices'), 'AccountsInvoices');
const AccountsPlans = lazyPage(() => import('./AccountsPlans'), 'AccountsPlans');
const RechargeVerification = lazyPage(() => import('../recharges/RechargeVerification'), 'RechargeVerification');
const AccountsIncome = lazyPage(() => import('./finance/AccountsIncome'), 'AccountsIncome');
const AccountsDepartmentIncome = lazyPage(() => import('./finance/AccountsDepartmentIncome'), 'AccountsDepartmentIncome');
const AccountsExpenses = lazyPage(() => import('./finance/AccountsExpenses'), 'AccountsExpenses');
const PayoutRequests = lazyPage(() => import('./finance/PayoutRequests'), 'PayoutRequests');
const WalletAdmin = lazyPage(() => import('../wallet/WalletAdmin'), 'WalletAdmin');
const CustomerRevenue = lazyPage(() => import('./finance/CustomerRevenue'), 'CustomerRevenue');
const FinanceMails = lazyPage(() => import('./finance/FinanceMails'), 'FinanceMails');
const BusinessReports = lazyPage(() => import('../reports/BusinessReports'), 'BusinessReports');
const DepartmentIncome = lazyPage(() => import('../reports/DepartmentIncome'), 'DepartmentIncome');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const GstPage = lazyPage(() => import('./desk/GstDashboard'), 'GstPage');
const DeskCustomers = lazyPage(() => import('./desk/DeskCustomers'), 'DeskCustomers');

type Page = AccountsPage;

/**
 * Accounts department staff (members and leads): company finance overview, income,
 * payment confirmation, Business Verification of add-ons, invoices (Accounts is the only department
 * that issues them), part-payment follow-ups, department income, expenses, analytics.
 */
export const AccountsDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  const [page, setPage] = useRememberedPage<Page>('accounts', 'overview', ACCOUNTS_PAGES);
  // choosing the page you are already on starts it afresh (Department Income goes back to its department cards)
  const [pageKey, setPageKey] = useState(0);
  const [counts, setCounts] = useState<AccountsPaymentCounts | null>(null);
  // Add-on requests that wait for Accounts: to verify, or approved and waiting for the invoice.
  const [addonsWaiting, setAddonsWaiting] = useState(0);
  // incentive withdrawals waiting for Accounts (20270123000100)
  const [payoutsWaiting, setPayoutsWaiting] = useState(0);
  // Panel / Message recharges waiting for the payment to be verified
  const [rechargesWaiting, setRechargesWaiting] = useState(0);
  const refreshCounts = () => {
    pipelineApi.accountsCounts().then(setCounts, () => setCounts(null));
    addonsApi.list({ pageSize: 1 }).then(
      r => setAddonsWaiting((r.counts.PENDING_VERIFICATION ?? 0) + (r.counts.APPROVED ?? 0)),
      () => setAddonsWaiting(0)
    );
    payoutsApi.counts().then(c => setPayoutsWaiting(c.requested), () => setPayoutsWaiting(0));
    rechargesApi.list({ limit: 1, paymentStatus: 'PENDING_VERIFICATION' }).then(r => setRechargesWaiting(r.summary.pending), () => setRechargesWaiting(0));
  };
  useEffect(refreshCounts, []);
  // the recharge queue changes while Accounts work in it: its badge is read again whenever the page changes
  useEffect(() => { rechargesApi.list({ limit: 1, paymentStatus: 'PENDING_VERIFICATION' }).then(r => setRechargesWaiting(r.summary.pending), () => undefined); }, [page, pageKey]);
  useOpenChatRequest(React.useCallback(() => setPage('chat'), []));
  useOpenIssuesRequest(React.useCallback(() => setPage('raise-issue'), []));
  useOpenWalletAdminRequest(React.useCallback(() => setPage('wallet-admin'), []));
  const reportsBadge = useReportsBadge();
  // the authorised accountant's desk (GST, Customers, manual income, expense sides, finance e-mail address): the database decides who has it
  const desk = useAccountsDesk();
  useOpenReportsRequest(React.useCallback(() => setPage('work-reports'), []));
  usePipelineRealtime(refreshCounts);

  const displayName = profile?.fullName || user?.name || 'Accounts';
  // the approved menu (project 4, accountsNav.ts): Payments, Finance, Reports with tabs, and five phone tabs
  const menu = useMemo(() => accountsMenu({
    desk: !!desk, confirmations: (counts?.requestsPending ?? 0) + (counts?.onboardingPending ?? 0), verification: addonsWaiting, partPayments: counts?.followUpsDue ?? 0,
    recharges: rechargesWaiting, payouts: payoutsWaiting, reportsBadge, chatUnread, notificationsUnread: unreadCount
  }), [desk, counts, addonsWaiting, rechargesWaiting, payoutsWaiting, reportsBadge, chatUnread, unreadCount]);
  const current = workspaceOfPage(menu, page);
  // choosing the page you are already on starts it afresh
  const select = (next: Page) => {
    if (next === page) setPageKey(k => k + 1);
    setPage(next);
  };

  return (
    <DashboardShell
      title="Amuwa Accounts"
      subtitle={profile?.department?.name || 'Accounts Department'}
      ariaLabel="Accounts navigation"
      groups={toShellGroups(menu)}
      active={current?.id ?? page}
      onSelect={id => select(pageOfNav(menu, id, 'overview') as Page)}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: displayName, role: 'Accounts' }}
      onSignOut={() => void logout()}
      topLeft={<div className="hidden lg:block text-sm text-slate-500">{profile?.department?.name || 'Accounts Department'}</div>}
      topActions={
        <>
          <LeaveCenter />
          <NotificationBell />
        </>
      }
      wide
      flush={page === 'chat'}
    >
      {current && current.tabs.length > 1 && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => select(id as Page)}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label, badge: t.badge }))} />
      )}
      {page === 'overview' && <AccountsOverview desk={desk} />}
      {page === 'income' && <AccountsIncome extra={desk ? <ManualIncomeSection /> : undefined} />}
      {page === 'confirmations' && <AccountsConfirmations onCountsChanged={refreshCounts} />}
      {page === 'client-logins' && <ClientLogins />}
      {page === 'business-verification' && <BusinessVerification onCountsChanged={refreshCounts} />}
      {page === 'invoices' && <AccountsInvoices />}
      {page === 'recharges' && <RechargeVerification key={pageKey} />}
      {page === 'plans' && <AccountsPlans />}
      {page === 'part-payments' && <PartPaymentsView mode="accounts" onCountsChanged={refreshCounts} />}
      {page === 'department-income' && <AccountsDepartmentIncome key={pageKey} desk={desk} extra={desk ? <DeskDepartmentIncome /> : undefined} />}
      {page === 'income-attribution' && <DepartmentIncome />}
      {page === 'customer-revenue' && <CustomerRevenue />}
      {page === 'finance-mails' && <FinanceMails extra={desk ? <FinanceEmailCard /> : undefined} />}
      {page === 'business-reports' && <BusinessReports />}
      {page === 'expenses' && <AccountsExpenses desk={desk} extra={desk ? <DeskExpenseSides /> : undefined} />}
      {page === 'gst' && (desk ? <GstPage /> : null)}
      {page === 'customers' && (desk ? <DeskCustomers key={pageKey} /> : null)}
      {page === 'payouts' && <PayoutRequests key={pageKey} />}
      {page === 'wallet-admin' && <WalletAdmin title="Wallet credits & report" />}
      {page === 'chat' && <ChatRoute />}
      {page === 'raise-issue' && <IssuesRoute />}
      {page === 'work-reports' && <ReportsRoute />}
      {page === 'notifications' && <NotificationsPage />}
    </DashboardShell>
  );
};
