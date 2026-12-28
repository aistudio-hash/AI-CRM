import type { NavWorkspace, RoleMenu } from '../../layout/roleNav';
import type { ConsultantPage } from './ConsultantLayout';

/**
 * The Technical Consultant / Meta Verifier menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the
 * owner): Customers (Customers, Add-ons and Follow-ups for the consultant, Onboarding or Verification) and Client portal (Documents, Calendar)
 * as workspaces with tabs. Phone tabs: Customers · Documents · Reports · Chat · Me (Notifications). The dashboard has no separate home page:
 * Customers is where it opens, so it takes the proposal's Home and Customers places in one tab. Exactly the old menu's pages.
 */
export interface ConsultantMenuOptions {
  verifier: boolean;
  newCount?: number;
  onboardingCount?: number;
  addonsCount?: number;
  followUpsCount?: number;
  reportsBadge?: number;
  chatUnread?: number;
  notificationsUnread?: number;
}
type P = ConsultantPage;
type W = NavWorkspace<P>;
const tab = (page: P, label: string, badge?: number) => ({ page, label, segment: '', ...(badge ? { badge } : {}) });
const one = (id: W['id'], page: P): W => ({ id, tabs: [tab(page, '')] });
const sum = (...n: (number | undefined)[]) => n.reduce<number>((a, b) => a + (b || 0), 0) || undefined;

export function consultantMenu(o: ConsultantMenuOptions): RoleMenu<P> {
  return {
    groups: [
      { workspaces: [
        { id: 'customers', badge: sum(o.newCount, o.onboardingCount, ...(o.verifier ? [] : [o.addonsCount, o.followUpsCount])), tabs: [
          tab('customers', 'Customers', o.newCount),
          ...(o.verifier ? [] : [tab('addons', 'Add-ons', o.addonsCount), tab('followups', 'Follow-ups', o.followUpsCount)]),
          tab('onboarding', o.verifier ? 'Verification' : 'Onboarding', o.onboardingCount)] },
        { id: 'client-portal', tabs: [tab('client-documents', 'Documents'), tab('client-calendar', 'Calendar & campaigns')] },
        { ...one('daily-reports', 'work-reports'), badge: o.reportsBadge || undefined }
      ] },
      { label: 'Help', workspaces: [{ ...one('chat', 'chat'), badge: o.chatUnread || undefined }, { ...one('notifications', 'notifications'), badge: o.notificationsUnread || undefined },
        one('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'customers' }, { workspace: 'client-portal', label: 'Documents' }, { workspace: 'daily-reports', label: 'Reports' }, { workspace: 'chat' },
      { workspace: 'notifications', label: 'Me' }],
    aliases: {}
  };
}
