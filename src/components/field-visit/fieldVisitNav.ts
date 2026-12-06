import type { FieldVisitPage } from './FieldVisitWorkspace';
import type { NavWorkspace } from '../layout/roleNav';

/**
 * The Field visits workspace every Sales dashboard shares (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.3):
 * Overview · Assigned · My visits · History. The old All / My / Department Leads, To Accounts and Returned by Accounts pages were the
 * Overview's own filters, so their old ids and addresses open Overview (the dashboard passes the filter: fieldVisitFilterOfPage).
 * `leadsIAdded`: the people who capture leads with the quick Add Lead (Sales Executives, Business Associates) also get "Leads I added"
 * (project 2, docs/superpowers/specs/2026-12-06-field-lead-quick-capture-design.md).
 */
export function fieldVisitsWorkspace<P extends string>(o: { leadsIAdded?: boolean } = {}): NavWorkspace<P | FieldVisitPage> {
  return { id: 'field-visits', tabs: [
    { page: 'fv-overview', label: 'Overview', segment: '' },
    ...(o.leadsIAdded ? [{ page: 'fv-added' as const, label: 'Leads I added', segment: 'added' }] : []),
    { page: 'fv-assigned', label: 'Assigned', segment: 'assigned' },
    { page: 'fv-my-visits', label: 'My visits', segment: 'my-visits' }, { page: 'fv-history', label: 'History', segment: 'history' }
  ] };
}

/** Old field-visit page ids and address segments -> the page that does that job now. */
export const FIELD_VISIT_ALIASES: Record<string, FieldVisitPage> = {
  'field-visit': 'fv-overview', 'field-visit-assigned-leads': 'fv-assigned', 'field-visit-add-lead': 'fv-add', 'field-visit-my-visits': 'fv-my-visits',
  'field-visit-history': 'fv-history',
  'field-visit-all-leads': 'fv-overview', 'field-visit-my-leads': 'fv-overview', 'field-visit-department-leads': 'fv-overview',
  'field-visit-to-accounts': 'fv-overview', 'field-visit-returned': 'fv-overview',
  'fv-all': 'fv-overview', 'fv-mine': 'fv-overview', 'fv-department': 'fv-overview', 'fv-accounts': 'fv-overview', 'fv-returned': 'fv-overview'
};
