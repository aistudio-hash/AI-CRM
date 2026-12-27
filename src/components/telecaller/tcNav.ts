import type { FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import { FIELD_VISIT_ALIASES, fieldVisitsWorkspace } from '../field-visit/fieldVisitNav';
import type { NavWorkspace, RoleMenu } from '../layout/roleNav';

/**
 * The Telecaller's menu (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md Appendix A): calling, qualifying and
 * handing over. Phone tabs: Home · Calling · Leads · Demos · Crocodial. Hot, warm and cold, follow-up due and handed over are filters
 * inside My leads, not menu entries. Pure: the dashboard renders it; the database decides what a Telecaller may see.
 */
export type TcSection =
  | 'home' | 'tasks' | 'leads' | 'demos' | 'income' | 'call-performance' | 'raise-issue' | 'work-reports' | 'notifications' | FieldVisitPage
  | 'crocodial-calls' | 'crocodial-leads'
  // their Sales performance score (stage 5 of docs/SALES_PERFORMANCE_PLAN.md); call-performance is the calls against the call target
  | 'my-performance';

type W = NavWorkspace<TcSection>;
const one = (id: W['id'], page: TcSection): W => ({ id, tabs: [{ page, label: '', segment: '' }] });

export function tcMenu(): RoleMenu<TcSection> {
  return {
    groups: [
      { workspaces: [
        one('home', 'home'), one('calling-lists', 'tasks'), one('my-leads', 'leads'),
        { id: 'demos', tabs: [{ page: 'demos', label: 'My appointments', segment: '' }] },
        { id: 'crocodial', tabs: [{ page: 'crocodial-calls', label: 'My calls', segment: '' }, { page: 'crocodial-leads', label: 'Crocodial leads', segment: 'leads' }] }
      ] },
      { label: 'Field', workspaces: [fieldVisitsWorkspace<TcSection>() as W] },
      { label: 'Me', workspaces: [{ id: 'my-performance', tabs: [{ page: 'my-performance', label: 'My score', segment: '' }, { page: 'call-performance', label: 'My calls', segment: 'calls' }] }, one('daily-reports', 'work-reports')] },
      { label: 'Help', workspaces: [one('notifications', 'notifications'), one('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'calling-lists', label: 'Calling' }, { workspace: 'my-leads', label: 'Leads' }, { workspace: 'demos' }, { workspace: 'crocodial' }],
    aliases: { tasks: 'tasks', leads: 'leads', demos: 'demos', 'call-performance': 'call-performance', income: 'income', ...FIELD_VISIT_ALIASES },
    extraPages: [{ page: 'fv-add', segment: 'add-lead' }, { page: 'income', segment: 'income' }]
  };
}
