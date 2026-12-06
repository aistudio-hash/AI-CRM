import type { FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import type { PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import type { NavGroup, NavWorkspace, RoleMenu } from '../layout/roleNav';

/**
 * The menu of the Sales dashboard shared by the Sales Executive (Sales Team Member, no Sales role) and the Business Associate
 * (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.3 and Appendix A). Pure: the dashboard renders it.
 *
 * Only Business Associates give demos (owner, 6 December 2026; migration 20270410000100). A Sales Executive gets the Demos workspace only if
 * they have ever held a Telecaller hand-over (`showDemos`), so the hand-overs and demos they still hold stay reachable until a manager moves
 * them. Navigation only: every page asks the database, which decides what anyone may see.
 */
export type BaSection =
  | 'home' | 'tasks' | 'quotation' | 'demos' | 'scope' | 'assigned-leads' | 'demo-management' | 'digital-profile' | 'research'
  | PipelineSection | FieldVisitPage
  | 'customers' | 'follow-ups' | 'work-tasks' | 'calendar' | 'invoices' | 'delivery' | 'settings' | 'notifications'
  | 'subscriptions' | 'chat' | 'raise-issue' | 'work-reports' | 'income' | 'demo-languages' | 'quotations'
  | 'demos-to-schedule' | 'demos-done' | 'crocodial-calls' | 'crocodial-leads';

type W = NavWorkspace<BaSection>;
const one = (id: W['id'], page: BaSection): W => ({ id, tabs: [{ page, label: '', segment: '' }] });

const home = one('home', 'home');
const pipeline: W = { id: 'pipeline', tabs: [
  { page: 'leads', label: 'Leads', segment: '' }, { page: 'potential', label: 'Potential customers', segment: 'potential-customers' },
  { page: 'onboarding', label: 'Onboarding', segment: 'onboarding' }, { page: 'part-payments', label: 'Payment status', segment: 'payment-status' }
] };
const fieldVisits: W = { id: 'field-visits', tabs: [
  { page: 'fv-overview', label: 'Overview', segment: '' }, { page: 'fv-assigned', label: 'Assigned', segment: 'assigned' },
  { page: 'fv-my-visits', label: 'My visits', segment: 'my-visits' }, { page: 'fv-history', label: 'History', segment: 'history' }
] };
const demos = (withScope: boolean): W => ({ id: 'demos', tabs: [
  { page: 'demos-to-schedule', label: 'To schedule', segment: '' }, { page: 'demos', label: 'Scheduled', segment: 'scheduled' },
  { page: 'demos-done', label: 'Done', segment: 'done' }, { page: 'assigned-leads', label: 'All handovers', segment: 'all-handovers' },
  { page: 'tasks', label: 'Board', segment: 'board' },
  ...(withScope ? [{ page: 'scope' as const, label: 'Project scope', segment: 'project-scope' }] : [])
] });
const crocodial: W = { id: 'crocodial', tabs: [{ page: 'crocodial-calls', label: 'My calls', segment: '' }, { page: 'crocodial-leads', label: 'My leads', segment: 'leads' }] };
const quotations = (mine: boolean): W => mine
  ? { id: 'quotations', tabs: [{ page: 'quotation', label: 'Mine', segment: '' }, { page: 'quotations', label: 'All I can see', segment: 'all' }] }
  : one('quotations', 'quotations');
const billing: NavGroup<BaSection> = { label: 'Billing and delivery', workspaces: [one('subscriptions', 'subscriptions'), one('invoices', 'invoices'), one('service-delivery', 'delivery')] };
const help: NavGroup<BaSection> = { label: 'Help', workspaces: [one('chat', 'chat'), one('notifications', 'notifications'), one('raise-issue', 'raise-issue'), one('settings', 'settings')] };

/** Old page ids and old address segments (before the redesign) -> the page that does that job now. Pages a role lacks resolve to Home. */
const ALIASES: Record<string, BaSection> = {
  // old address segments
  'customer-onboarding': 'onboarding', 'demo-schedule': 'demos', 'scope-of-project': 'scope', 'delivery-queue': 'delivery', 'my-languages': 'demo-languages',
  'potential': 'potential', 'part-payments': 'part-payments', 'leads': 'leads', 'assigned-leads': 'assigned-leads', 'demo-management': 'demos-to-schedule',
  'tasks': 'tasks', 'quotation': 'quotation', 'customers': 'customers', 'follow-ups': 'follow-ups', 'my-tasks': 'work-tasks', 'calendar': 'calendar',
  'invoices': 'invoices', 'settings': 'settings', 'notifications': 'notifications', 'subscriptions': 'subscriptions', 'chat': 'chat', 'quotations': 'quotations',
  'field-visit': 'fv-overview', 'field-visit-assigned-leads': 'fv-assigned', 'field-visit-add-lead': 'fv-add', 'field-visit-my-visits': 'fv-my-visits',
  'field-visit-history': 'fv-history',
  // the field-visit lead lists are Overview's own filters now (the dashboard opens Overview with the filter)
  'field-visit-all-leads': 'fv-overview', 'field-visit-my-leads': 'fv-overview', 'field-visit-department-leads': 'fv-overview',
  'field-visit-to-accounts': 'fv-overview', 'field-visit-returned': 'fv-overview',
  // old page ids that are not pages any more (links, notifications and other pages' buttons may still use them)
  'fv-all': 'fv-overview', 'fv-mine': 'fv-overview', 'fv-department': 'fv-overview', 'fv-accounts': 'fv-overview', 'fv-returned': 'fv-overview'
};

export function baMenu(o: { businessAssociate: boolean; showDemos: boolean }): RoleMenu<BaSection> {
  const withDemos = o.businessAssociate || o.showDemos;
  const groups: NavGroup<BaSection>[] = o.businessAssociate
    ? [
        { workspaces: [home, pipeline, demos(false), crocodial, one('my-tasks', 'work-tasks')] },
        { label: 'Selling', workspaces: [quotations(true), one('project-scope', 'scope'), one('customers', 'customers'), one('follow-ups', 'follow-ups'), fieldVisits, one('calendar', 'calendar')] },
        billing,
        { label: 'Me', workspaces: [one('daily-reports', 'work-reports'), one('demo-languages', 'demo-languages')] },
        help
      ]
    : [
        { workspaces: [home, fieldVisits, pipeline, ...(withDemos ? [demos(true)] : []), crocodial, one('my-tasks', 'work-tasks')] },
        { label: 'Customers', workspaces: [one('customers', 'customers'), one('follow-ups', 'follow-ups'), quotations(withDemos), one('calendar', 'calendar')] },
        billing,
        { label: 'Me', workspaces: [one('daily-reports', 'work-reports')] },
        help
      ];
  return {
    groups,
    mobileTabs: o.businessAssociate
      ? [{ workspace: 'home' }, { workspace: 'pipeline', label: 'Leads' }, { workspace: 'demos' }, { workspace: 'crocodial' }, { workspace: 'my-tasks', label: 'Tasks' }]
      : [{ workspace: 'home' }, { workspace: 'field-visits', label: 'Visits' }, { workspace: 'add-lead', label: 'Add lead', page: 'fv-add' }, { workspace: 'crocodial' },
         { workspace: 'my-tasks', label: 'Tasks' }],
    // a Sales Executive's old "Quotation" (their hand-over quotations) is part of Quotations
    aliases: withDemos ? ALIASES : { ...ALIASES, quotation: 'quotations' },
    extraPages: [
      { page: 'fv-add', segment: 'add-lead' }, { page: 'digital-profile', segment: 'digital-profile' }, { page: 'research', segment: 'research' },
      { page: 'income', segment: 'income' }
    ]
  };
}
