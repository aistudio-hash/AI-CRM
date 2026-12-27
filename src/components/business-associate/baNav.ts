import type { FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import type { PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import type { NavGroup, NavWorkspace, RoleMenu } from '../layout/roleNav';
import { FIELD_VISIT_ALIASES, fieldVisitsWorkspace } from '../field-visit/fieldVisitNav';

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
  | 'demos-to-schedule' | 'demos-done' | 'crocodial-calls' | 'crocodial-leads'
  // demo allocation and availability (migration 20270419000100)
  | 'demo-board' | 'availability' | 'crocodial-assigned'
  // Gemini's meeting notes of their demos (migration 20270608000100)
  | 'meeting-notes'
  // Appointo V1: a Sales Executive's appointments for the leads they added
  | 'appointments'
  // their Sales performance score (stage 5 of docs/SALES_PERFORMANCE_PLAN.md)
  | 'my-performance'
  // web proposals of their quotations (migration 20270520000100)
  | 'proposals';

type W = NavWorkspace<BaSection>;
const one = (id: W['id'], page: BaSection): W => ({ id, tabs: [{ page, label: '', segment: '' }] });

const home = one('home', 'home');
const pipelineTabs = [ { page: 'potential', label: 'Potential customers', segment: 'potential-customers' },
  { page: 'onboarding', label: 'Onboarding', segment: 'onboarding' }, { page: 'part-payments', label: 'Payment status', segment: 'payment-status' }
] as const;
// a Business Associate opens Sales pipeline on their own handed-over clients (owner, 14 Dec 2026); a Sales Executive opens on Leads
const pipeline = (ba: boolean): W => ({ id: 'pipeline', tabs: ba
  ? [{ page: 'tasks', label: 'My clients', segment: '' }, { page: 'leads', label: 'Leads', segment: 'leads' }, ...pipelineTabs]
  : [{ page: 'leads', label: 'Leads', segment: '' }, ...pipelineTabs] });
const fieldVisits = fieldVisitsWorkspace<BaSection>({ leadsIAdded: true }) as W;
// Appointo (Appointo V1): the addresses of the tabs are unchanged; "Scheduled" reads "Upcoming" and "Done" reads "History"
const demos = (withScope: boolean, ba: boolean): W => ({ id: 'demos', tabs: [
  { page: 'demos-to-schedule', label: 'To schedule', segment: '' }, { page: 'demos', label: 'Upcoming', segment: 'scheduled' },
  { page: 'demos-done', label: 'History', segment: 'done' },
  // a Business Associate's handed-over leads are Sales pipeline › My clients; a Sales Executive who held a hand-over keeps these two tabs
  ...(!ba ? [{ page: 'assigned-leads' as const, label: 'All handovers', segment: 'all-handovers' }, { page: 'tasks' as const, label: 'Board', segment: 'board' }] : []),
  // Business Associate: every demo booked with them, with the lead's source and why it was given to them, and when they can be booked
  ...(ba ? [{ page: 'meeting-notes' as const, label: 'Meeting notes', segment: 'meeting-notes' }, { page: 'demo-board' as const, label: 'Dashboard', segment: 'dashboard' }, { page: 'availability' as const, label: 'My availability', segment: 'availability' }] : []),
  ...(withScope ? [{ page: 'scope' as const, label: 'Project scope', segment: 'project-scope' }] : []),
  // Sales Executive: the demos booked for the leads they added in the field
  ...(!ba ? [{ page: 'appointments' as const, label: 'My appointments', segment: 'my-appointments' }] : [])
] });
// a Sales Executive who never held a hand-over sees only their appointments
const appointments: W = { id: 'demos', tabs: [{ page: 'appointments', label: 'My appointments', segment: '' }] };
// a Business Associate also sees the calls made to the clients handed to them, apart from their own
const crocodial = (ba: boolean): W => ({ id: 'crocodial', tabs: [{ page: 'crocodial-calls', label: 'My calls', segment: '' }, { page: 'crocodial-leads', label: 'Crocodial leads', segment: 'leads' },
  ...(ba ? [{ page: 'crocodial-assigned' as const, label: 'Assigned clients', segment: 'assigned-clients' }] : [])] });
const quotations = (mine: boolean): W => mine
  ? { id: 'quotations', tabs: [{ page: 'quotation', label: 'Mine', segment: '' }, { page: 'proposals', label: 'Web proposals', segment: 'proposals' }, { page: 'quotations', label: 'All I can see', segment: 'all' }] }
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
  ...FIELD_VISIT_ALIASES
};

export function baMenu(o: { businessAssociate: boolean; showDemos: boolean }): RoleMenu<BaSection> {
  const withDemos = o.businessAssociate || o.showDemos;
  const groups: NavGroup<BaSection>[] = o.businessAssociate
    ? [
        { workspaces: [home, pipeline(true), demos(false, true), one('research', 'research'), crocodial(true), one('my-tasks', 'work-tasks')] },
        { label: 'Selling', workspaces: [quotations(true), one('customers', 'customers'), one('follow-ups', 'follow-ups'), fieldVisits, one('calendar', 'calendar')] },
        billing,
        { label: 'Me', workspaces: [one('my-performance', 'my-performance'), one('daily-reports', 'work-reports'), one('demo-languages', 'demo-languages')] },
        help
      ]
    : [
        { workspaces: [home, fieldVisits, pipeline(false), withDemos ? demos(true, false) : appointments, crocodial(false), one('my-tasks', 'work-tasks')] },
        { label: 'Customers', workspaces: [one('customers', 'customers'), one('follow-ups', 'follow-ups'), quotations(withDemos), one('calendar', 'calendar')] },
        billing,
        { label: 'Me', workspaces: [one('my-performance', 'my-performance'), one('daily-reports', 'work-reports')] },
        help
      ];
  return {
    groups,
    mobileTabs: o.businessAssociate
      ? [{ workspace: 'home' }, { workspace: 'pipeline', label: 'Leads' }, { workspace: 'demos' }, { workspace: 'crocodial' }, { workspace: 'my-tasks', label: 'Tasks' }]
      : [{ workspace: 'home' }, { workspace: 'field-visits', label: 'Visits' }, { workspace: 'add-lead', label: 'Add lead', page: 'fv-add' }, { workspace: 'crocodial' },
         { workspace: 'my-tasks', label: 'Tasks' }],
    // a Sales Executive's old "Quotation" (their hand-over quotations) is part of Quotations
    // a Business Associate has no Scope of Project (owner, 9 Dec 2026: the research report replaces it); old links open Business research
    aliases: o.businessAssociate ? { ...ALIASES, 'assigned-leads': 'tasks', scope: 'research', 'scope-of-project': 'research', 'project-scope': 'research' }
      : withDemos ? ALIASES : { ...ALIASES, quotation: 'quotations' },
    extraPages: [
      { page: 'fv-add', segment: 'add-lead' }, { page: 'digital-profile', segment: 'digital-profile' },
      // a Business Associate has Business research in the menu; a Sales Executive reaches it from a client
      ...(o.businessAssociate ? [] : [{ page: 'research' as const, segment: 'research' }]),
      { page: 'income', segment: 'income' }
    ]
  };
}
