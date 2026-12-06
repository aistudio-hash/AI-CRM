import { Bell, CheckSquare, Home, Target, Users, UsersRound } from 'lucide-react';
import type { MobileTabItem } from './MobileTabBar';
import type { UnifiedPage, UnifiedWho } from '../unified/unifiedNav';

/**
 * Five phone tabs for the dashboards whose desktop menu stays as it is (project 4,
 * docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner). Each tab opens a page the person already has;
 * the tab of the open page's area is marked. A Team Member of a unified team has no Team page, so their fifth tab is Me (Notifications), as
 * for the General team.
 */
const item = (id: string, label: string, icon: React.ElementType, active: boolean): MobileTabItem => ({ id, label, icon, active });

/** International / Reseller: Home · Leads · Customers · Tasks · Team (a Team Member: Me). */
export function unifiedPhoneTabs(who: UnifiedWho, page: UnifiedPage): MobileTabItem[] {
  const task = page === 'tasks' || page.startsWith('task-');
  const fifth = who === 'MEMBER' ? item('notifications', 'Me', Bell, page === 'notifications') : item('team', 'Team', UsersRound, page === 'team' || page === 'team-attendance');
  return [
    item('overview', 'Home', Home, page === 'overview'),
    item('sales-leads', 'Leads', Target, page.startsWith('sales-')),
    item('support-customers', 'Customers', Users, page.startsWith('support-')),
    item('tasks', 'Tasks', CheckSquare, task),
    fifth
  ];
}

const PIPELINE = ['leads', 'potential', 'onboarding', 'part-payments'];
/** The General team member: Home · Leads · Customers · Tasks · Me. */
export function generalMemberPhoneTabs(nav: string): MobileTabItem[] {
  return [
    item('home', 'Home', Home, nav === 'home'),
    item('leads', 'Leads', Target, PIPELINE.includes(nav)),
    item('customers', 'Customers', Users, nav === 'customers'),
    item('work-tasks', 'Tasks', CheckSquare, nav === 'work-tasks' || nav === 'tasks'),
    item('notifications', 'Me', Bell, nav === 'notifications')
  ];
}

/** The General Team Lead: Home · Leads · Customers · Tasks · Me. */
export function generalLeadPhoneTabs(nav: string): MobileTabItem[] {
  return [
    item('overview', 'Home', Home, nav === 'overview'),
    item('my-leads', 'Leads', Target, nav.startsWith('my-') && nav !== 'my-income'),
    item('customers', 'Customers', Users, nav === 'customers'),
    item('assigned-tasks', 'Tasks', CheckSquare, nav === 'assigned-tasks'),
    item('notifications', 'Me', Bell, nav === 'notifications')
  ];
}
