import type React from 'react';
import type { ShellNavGroup } from './shell';

/**
 * The phone bottom bar and the explained "More" menu (design 2026-12-04, section 5.4 Part A).
 *
 * Sales and Support staff are not technical: the menu tells them in one line what each page is for. The bar shows four of the pages the
 * dashboard's own menu already has (nothing is added or removed), chosen per role; a preferred page the person's menu lacks is skipped and
 * the slot is filled from the menu in order.
 */

/** One plain-English line per menu id (at most 90 characters). A menu item without a line shows only its name. */
export const NAV_DESCRIPTIONS: Readonly<Record<string, string>> = {
  // the shell's shared entries
  __attendance: 'Punch in when you start and punch out when you finish.',
  __meetings: 'Your meetings, and booking a time with someone.',
  __notices: 'Announcements from the company.',
  __wallet: 'Money the company holds for you, like reimbursements.',
  __bugs: 'Problems in the CRM reported to the developers.',
  __ceo_availability: 'When the Managing Director is free to meet.',
  // home pages
  home: 'Your day at a glance: what to do first.',
  dashboard: 'Your day at a glance: what to do first.',
  overview: 'Your team or department at a glance.',
  // leads and customers
  leads: 'People who may buy: call them and follow up.',
  'my-leads': 'The leads you own: call them and follow up.',
  'my-leads-group': 'The leads you own: call them and follow up.',
  'sales-leads': 'People who may buy: call them and follow up.',
  potential: 'Leads that showed real interest and may buy soon.',
  onboarding: 'Customers who paid and are being set up.',
  'part-payments': 'Customers who paid part of the amount; the rest is still due.',
  customers: 'Customers who already bought from us.',
  'my-clients': 'The customers you look after.',
  'assigned-leads': 'Leads your manager gave you to work on.',
  'add-customer': 'Add a new customer by hand.',
  import: 'Add many customers at once from an Excel sheet.',
  subscriptions: 'Which plan each customer has and when it ends.',
  // work
  tasks: 'Work your manager gave you, with due dates.',
  'work-tasks': 'Work your manager gave you, with due dates.',
  'assigned-tasks': 'Give work to your team and see if it is done.',
  'follow-ups': 'Calls and visits you promised to do, by date.',
  calendar: 'Your follow-ups and meetings on a calendar.',
  demos: 'Product demos you will show to customers.',
  'call-performance': 'How many calls you made and how many connected.',
  quotations: 'Price offers sent to customers.',
  scope: 'Write down exactly what the customer gets, before the work starts.',
  'demo-languages': 'Languages you can give a demo in.',
  invoices: 'Bills sent to customers.',
  delivery: 'Work to deliver to customers who paid.',
  tickets: 'Customer problems to solve.',
  recharges: 'Message credits customers bought.',
  'field-visits': 'Visits to shops and customers outside the office.',
  'work-reports': 'Tell your manager what you did today, before you leave.',
  income: 'The incentive you earned from customers who paid.',
  // team
  'team-members': 'Your people: add them and set what they can do.',
  team: 'Your people: add them and set what they can do.',
  performance: 'How well each person in your team is doing.',
  // Crocodial
  'crocodial-section': 'Your calls from the Crocodial app: how many, connected, talk time.',
  crocodial: 'Calls your team made in the Crocodial app.',
  'crocodial-me': 'Calls you made in the Crocodial app.',
  'crocodial-leads': 'The leads given to you in the Crocodial app.',
  // Field Visit (Telecaller, Business Associate, Sales Team Member)
  'fv-overview': 'Your field visits and field leads at a glance.',
  'fv-assigned': 'Leads your Department Head asked you to visit.',
  'fv-add': 'Add a lead you met on a field visit.',
  'fv-all': 'Every lead you can see: yours and your department\'s.',
  'fv-mine': 'The leads you own.',
  'fv-department': 'Leads of others in your department (view only).',
  'fv-accounts': 'Leads sent to Accounts, waiting for payment to be confirmed.',
  'fv-returned': 'Leads Accounts sent back: fix them and send again.',
  'fv-my-visits': 'Plan, start and finish your visits.',
  'fv-history': 'Visits you already finished.',
  // Business Associate
  quotation: 'Make a price offer for one of your contacts.',
  'demo-management': 'Demos booked for the leads Telecallers gave you.',
  // Support
  'client-documents': 'Documents customers sent: check and approve them.',
  'client-calendar': 'Meetings and reminders with your customers.',
  handovers: 'New customers handed to your team to look after.',
  // the unified department dashboards (Sales and Support together)
  'sales-my-leads': 'The leads you own: call them and follow up.',
  'sales-add-lead': 'Add a new lead.',
  'sales-dept-leads': 'Every lead of your department.',
  'sales-team-leads': 'The leads of your team.',
  'sales-assign': 'Give leads to your people.',
  'sales-follow-ups': 'Calls and visits you promised to do, by date.',
  'sales-performance': 'How well the Sales people are doing.',
  'sales-reports': 'Sales figures of your department.',
  'support-customers': 'Customers who already bought from us.',
  'support-tickets': 'Customer problems to solve.',
  'support-desk': 'Customer problems that need a manager.',
  'support-activity': 'What your Support team did today.',
  'daily-reports': 'Tell your manager what you did today, before you leave.',
  // the Sales Department Head and CEO
  'leads-list': 'Every lead of your department.',
  'leads-assign': 'Give leads to your people.',
  'sheet-upload': 'Add many leads at once from an Excel sheet.',
  'telecaller-sheets': 'Give Telecallers sheets of numbers to call.',
  'field-visit-leads': 'Leads from field visits waiting for a Telecaller.',
  'field-tracking': 'Where your field staff are right now.',
  'assign-task': 'Give work to your people and see if it is done.',
  'work-updates': 'Updates your people sent on their work.',
  // help and account
  notifications: 'Messages from the CRM about your work.',
  chat: 'Message your team.',
  'raise-issue': 'Something is wrong or you need help from HR.',
  settings: 'Your profile and password.'
};

export const describeNav = (id: string): string | undefined => NAV_DESCRIPTIONS[id];

export type BottomBarRole =
  | 'TELECALLER' | 'BUSINESS_ASSOCIATE' | 'SALES_MEMBER' | 'SUPPORT_MEMBER' | 'TEAM_LEAD' | 'SUPPORT_LEAD' | 'SALES_HEAD' | 'DEPARTMENT_HEAD' | 'UNIFIED';

/** The four pages each role reaches most (the owner can change them); ids the person's menu lacks fall back to the menu order. */
export const BOTTOM_BAR_PREFERENCES: Readonly<Record<BottomBarRole, readonly string[]>> = {
  TELECALLER: ['home', 'leads', 'crocodial-section', '__attendance'],
  BUSINESS_ASSOCIATE: ['home', 'leads', 'demos', '__attendance'],
  // a Sales Team Member with no Sales role works in the Business Associate dashboard
  SALES_MEMBER: ['home', 'leads', 'crocodial-section', '__attendance'],
  SUPPORT_MEMBER: ['customers', 'my-clients', 'tickets', '__attendance'],
  // after the first four, fall-backs: once someone is connected the Crocodial page gives way to the team's / the person's own
  TEAM_LEAD: ['overview', 'customers', 'my-leads-group', 'crocodial-section', 'crocodial', 'crocodial-me'],
  SUPPORT_LEAD: ['dashboard', 'customers', 'tickets', 'crocodial-section'],
  SALES_HEAD: ['overview', 'leads', 'my-leads-group', 'crocodial-section', 'crocodial', 'crocodial-me'],
  DEPARTMENT_HEAD: ['overview', 'leads', 'customers', 'crocodial-section'],
  UNIFIED: ['overview', 'sales-my-leads', 'support-customers', 'crocodial-section']
};

/** A bar button: always a page (a menu entry with sub-pages gives its first sub-page, under the entry's own name and icon). */
export interface BottomBarEntry { id: string; label: string; icon: React.ElementType }

export function pickBottomItems(groups: ShellNavGroup[], preferred: readonly string[], max = 4): BottomBarEntry[] {
  const pages: BottomBarEntry[] = [];
  const firstPageOf = new Map<string, BottomBarEntry>();
  for (const g of groups) {
    for (const it of g.items) {
      if (it.children?.length) {
        const kids = it.children.map(c => ({ id: c.id, label: c.label, icon: it.icon }));
        firstPageOf.set(it.id, { ...kids[0], label: it.label });
        pages.push(...kids);
      } else {
        pages.push({ id: it.id, label: it.label, icon: it.icon });
      }
    }
  }
  const byId = new Map(pages.map(p => [p.id, p]));
  const out: BottomBarEntry[] = [];
  const taken = new Set<string>();
  const take = (e: BottomBarEntry | undefined) => {
    if (!e || taken.has(e.id) || out.length >= max) return;
    taken.add(e.id);
    out.push(e);
  };
  for (const id of preferred) take(firstPageOf.get(id) ?? byId.get(id));
  for (const p of pages) take(p);
  return out;
}

/**
 * Whether a person's menu has the Crocodial entry (design 2026-12-04, 5.5): the Sales and Support functions only. Other departments do not
 * use the calling app, so an entry that could only say "not connected" would be noise there.
 */
export const offersCrocodial = (division: string | null | undefined): boolean => division === 'SALES' || division === 'SUPPORT';

/**
 * The bar of a dashboard that names no pages of its own: its own first three menu entries (an entry with sub-pages counts once and opens
 * its first page) and Attendance. Without this the shell's shared entries (Attendance, Meetings, Notice Board, Wallet) would fill the bar.
 */
export function defaultBottomPreferences(ownGroups: ShellNavGroup[]): string[] {
  return [...ownGroups.flatMap(g => g.items.map(i => i.id)).slice(0, 3), '__attendance'];
}
