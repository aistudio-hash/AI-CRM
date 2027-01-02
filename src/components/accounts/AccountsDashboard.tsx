import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { addonsApi, pipelineApi, rechargesApi } from '../../lib/api/endpoints';
import type { AccountsPaymentCounts } from '../../../shared/contracts';
import { useNotifications } from '../../context/NotificationContext';
import { DashboardShell } from '../layout/shell';
import { mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { navigateTo } from '../../utils/router';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { accountsMenu, type AccountsPage } from './accountsNav';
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
const SalaryManagement = lazyPage(() => import('../payroll/SalaryManagement'), 'SalaryManagement');
const WalletAdmin = lazyPage(() => import('../wallet/WalletAdmin'), 'WalletAdmin');
const CustomerRevenue = lazyPage(() => import('./finance/CustomerRevenue'), 'CustomerRevenue');
const FinanceMails = lazyPage(() => import('./finance/FinanceMails'), 'FinanceMails');
const BusinessReports = lazyPage(() => import('../reports/BusinessReports'), 'BusinessReports');
const DepartmentIncome = lazyPage(() => import('../reports/DepartmentIncome'), 'DepartmentIncome');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const GstPage = lazyPage(() => import('./desk/GstDashboard'), 'GstPage');
const DeskCustomers = lazyPage(() => import('./desk/DeskCustomers'), 'DeskCustomers');

type Page = AccountsPage;

export const ACCOUNTS_BASE = (userId: string) => `/accounts/dashboard/${userId}`;
/** The page an address names (/accounts/dashboard/:id/finance/expenses): a workspace and its tab; an address that names nothing is Home. */
export function parseAccountsPage(path: string, desk = true): Page {
  return pageFromPath(accountsMenu({ desk }), path.replace(/\/+$/, '').split('/').slice(4).filter(Boolean), 'overview');
}

/**
 * Accounts department staff (members and leads): company finance overview, income,
 * payment confirmation, Business Verification of add-ons, invoices (Accounts is the only department
 * that issues them), part-payment follow-ups, department income, expenses, analytics.
 */
export const AccountsDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  // the page is the address (direct links, refresh, back and forward work); the address is read again whenever the browser moves
  const userId = user?.id || profile?.id || '';
  const [page, setPageState] = useState<Page>(() => parseAccountsPage(window.location.pathname));
  useEffect(() => {
    const onPop = () => setPageState(parseAccountsPage(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // the authorised accountant's desk (GST, Customers, manual income, expense sides, finance e-mail address): the database decides who has it
  const desk = useAccountsDesk();
  const menuForPaths = useMemo(() => accountsMenu({ desk: !!desk }), [desk]);
  const setPage = React.useCallback((next: Page) => {
    const target = resolvePage(menuForPaths, next, 'overview');
    setPageState(target);
    const path = pathOfPage(menuForPaths, target);
    const url = path ? `${ACCOUNTS_BASE(userId)}/${path}` : ACCOUNTS_BASE(userId);
    if (window.location.pathname !== url) navigateTo(url);
  }, [menuForPaths, userId]);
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
    payoutsApi.counts().then(c => setPayoutsWaiting(c?.requested ?? 0), () => setPayoutsWaiting(0));
    rechargesApi.list({ limit: 1, paymentStatus: 'PENDING_VERIFICATION' }).then(r => setRechargesWaiting(r.summary.pending), () => setRechargesWaiting(0));
  };
  useEffect(refreshCounts, []);
  // the recharge queue changes while Accounts work in it: its badge is read again whenever the page changes
  useEffect(() => { rechargesApi.list({ limit: 1, paymentStatus: 'PENDING_VERIFICATION' }).then(r => setRechargesWaiting(r.summary.pending), () => undefined); }, [page, pageKey]);
  useOpenChatRequest(React.useCallback(() => setPage('chat'), [setPage]));
  useOpenIssuesRequest(React.useCallback(() => setPage('raise-issue'), [setPage]));
  useOpenWalletAdminRequest(React.useCallback(() => setPage('wallet-admin'), [setPage]));
  const reportsBadge = useReportsBadge();
  useOpenReportsRequest(React.useCallback(() => setPage('work-reports'), [setPage]));
  usePipelineRealtime(refreshCounts);

  const displayName = profile?.fullName || user?.name || 'Accounts';
  // the approved menu (project 4, accountsNav.ts): Payments, Finance, Reports with tabs, and five phone tabs
  const menu = useMemo(() => accountsMenu({
    desk: !!desk, confirmations: (counts?.requestsPending ?? 0) + (counts?.onboardingPending ?? 0), verification: addonsWaiting, partPayments: counts?.followUpsDue ?? 0,
    recharges: rechargesWaiting, payouts: payoutsWaiting, reportsBadge, chatUnread, notificationsUnread: unreadCount
  }), [desk, counts, addonsWaiting, rechargesWaiting, payoutsWaiting, reportsBadge, chatUnread, unreadCount]);
  const current = workspaceOfPage(menu, page);
  // Finance is an expanding parent: its tabs are the sub-menu (the page ids, marked "page:" so they are told from workspaces); it stays open
  // while one of its pages is open, also when the page was opened by address
  const financeTabs = menu.groups.flatMap(g => g.workspaces).find(w => w.id === 'finance')?.tabs ?? [];
  const shellGroups = toShellGroups(menu).map(g => ({
    ...g,
    items: g.items.map(it => it.id === 'finance' ? { ...it, children: financeTabs.map(t => ({ id: `page:${t.page}`, label: t.label, badge: t.badge })) } : it)
  }));
  const activeNav = current?.id === 'finance' ? `page:${page}` : current?.id ?? page;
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
      groups={shellGroups}
      active={activeNav}
      onSelect={id => select(pageOfNav(menu, id, 'overview') as Page)}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu).filter(e => e.parent !== 'Finance')}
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
      {current && current.id !== 'finance' && current.tabs.length > 1 && (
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
      {page === 'salary' && <SalaryManagement key={pageKey} />}
      {page === 'wallet-admin' && <WalletAdmin title="Wallet credits & report" />}
      {page === 'chat' && <ChatRoute />}
      {page === 'raise-issue' && <IssuesRoute />}
      {page === 'work-reports' && <ReportsRoute />}
      {page === 'notifications' && <NotificationsPage />}
    </DashboardShell>
  );
};
