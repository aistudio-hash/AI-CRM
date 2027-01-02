import type { NavWorkspace, RoleMenu } from '../layout/roleNav';

/** The Super Admin's pages (remembered in the browser, as before). */
export const SUPER_ADMIN_PAGES = ['overview', 'departments', 'team', 'reports', 'income', 'incentives', 'payroll', 'wallet-admin', 'top-performers', 'report-performance', 'performance',
  'security', 'lead-whatsapp', 'demo-whatsapp', 'crocodial', 'crocodial-activity', 'lead-tags', 'ai-studio', 'chat', 'notifications', 'notification-health', 'email', 'dashboard-explorer',
  'quotations', 'demo-setup', 'demo-performance', 'support-mapping', 'employee-transfer', 'sales-automation', 'sales-motivation', 'sales-motivation-board', 'sales-performance-settings', 'sales-performance', 'packages', 'hr-ai-studio-reviews', 'design-invoices'] as const;
export type SuperAdminPage = (typeof SUPER_ADMIN_PAGES)[number];

type P = SuperAdminPage;
type W = NavWorkspace<P>;
const tab = (page: P, label: string) => ({ page, label, segment: '' });
const one = (id: W['id'], page: P): W => ({ id, tabs: [tab(page, '')] });

/**
 * The Super Admin's menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner): Company,
 * Money and reports, Demos, AI Studio, Automations, Governance, Communication. Phone tabs Home · Company · Reports · Automations · Help.
 * Exactly the old pages; the proposal did not place Reports & Performance (it joins Money as "Money and reports"), AI Studio (its own
 * entry, as before), Chat and Notifications (in Communication, Notifications first: the Chat page hides the tab row). Navigation only.
 */
export function superAdminMenu(o: { chatUnread?: number }): RoleMenu<P> {
  return {
    groups: [
      { workspaces: [
        one('home', 'overview'),
        { id: 'company', tabs: [tab('departments', 'Departments'), tab('support-mapping', 'Support mapping'), tab('team', 'Team members'), tab('employee-transfer', 'Employee transfer'), tab('wallet-admin', 'Wallet'), tab('performance', 'Performance'),
          tab('top-performers', 'Rankings'), tab('sales-motivation-board', 'Motivation leaderboard')] },
        { id: 'reports', label: 'Money and reports', tabs: [tab('income', 'Department income'), tab('payroll', 'Salary and payroll'), tab('incentives', 'Incentives'), tab('quotations', 'Quotations'), tab('packages', 'Packages and prices'), tab('design-invoices', 'Design Studio invoices'),
          tab('reports', 'Business reports'), tab('sales-performance', 'Sales performance'), tab('report-performance', 'Reports and performance')] },
        { id: 'demos', tabs: [tab('demo-setup', 'Setup'), tab('demo-performance', 'Performance')] }
      ] },
      { label: 'AI Studio', workspaces: [one('ai-studio', 'ai-studio'), one('hr-ai-studio-reviews', 'hr-ai-studio-reviews')] },
      { label: 'Management', workspaces: [
        { id: 'automations', tabs: [tab('lead-whatsapp', 'Lead WhatsApp'), tab('demo-whatsapp', 'Demo WhatsApp'), tab('lead-tags', 'Lead tags'), tab('crocodial', 'Crocodial'), tab('crocodial-activity', 'Crocodial activity'), tab('sales-automation', 'Sales API'), tab('sales-motivation', 'Sales motivation'), tab('sales-performance-settings', 'Sales performance settings')] },
        { id: 'governance', tabs: [tab('security', 'Audit logs'), tab('dashboard-explorer', 'Dashboard explorer')] },
        { id: 'communication', badge: o.chatUnread || undefined, tabs: [tab('notifications', 'Notifications'), tab('chat', 'Chat'), tab('notification-health', 'Notification health'),
          tab('email', 'E-mail')] }
      ] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'company' }, { workspace: 'reports', label: 'Reports' }, { workspace: 'automations' }, { workspace: 'communication', label: 'Help' }],
    aliases: {}
  };
}
