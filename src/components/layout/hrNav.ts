import { Bell, FileSignature, Home, Users, Briefcase } from 'lucide-react';
import type { MobileTabItem } from './MobileTabBar';

/**
 * The HR Admin Head / HR Assistant menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the
 * owner). HR still uses the department sidebar (Sidebar.tsx), whose entries do not change; they are grouped here into the proposal's sections
 * People, Recruitment, Letters, Reports and Help, and HR gets five phone tabs. An entry the person does not have is simply not shown (the
 * sidebar and the database decide that, as before). Entries the proposal did not place: HR & Operations, Add member, Access control and
 * Meeting requests go to People; Field visit tracking and Recharge reminder calls to Reports; Client notices and Raise an issue to Help.
 */
export const HR_SECTIONS: { label?: string; ids: string[] }[] = [
  { ids: ['my_attendance', 'my_meetings', 'my_notices', 'hr_ceo_availability', 'my_wallet'] },
  // the Dashboard alone: no heading (a one-entry section that could be folded away would only hide it)
  { ids: ['dashboard'] },
  { label: 'People', ids: ['hr_requests', 'hr_probation', 'hr_internships', 'hr_paid_leave', 'hr_issues', 'hr_team_members', 'hr_attendance_statement', 'hr_ops', 'staff_add',
    'staff_access', 'hr_meetings'] },
  { label: 'Recruitment', ids: ['hr_recruitment', 'hr_recruitment_portal', 'hr_training'] },
  { label: 'Letters', ids: ['hr_letter_nda', 'hr_letter_offer', 'hr_letter_experience'] },
  { label: 'Reports', ids: ['hr_ai_studio_performance', 'hr_department_weekly', 'hr_crocodial_activity', 'hr_employee_performance', 'hr_bug_reports', 'hr_telecaller_performance', 'hr_reviews', 'hr_field_tracking', 'hr_recharge_calls'] },
  // (20270509000100) HR reads the Sales and Support people's submitted daily reports
  { label: 'Daily Reports', ids: ['hr_daily_reports_sales', 'hr_daily_reports_support'] },
  { label: 'Help', ids: ['client_notices', 'hr_raise_issue', 'chat', 'notifications'] }
];

const PHONE: { label: string; section: string; icon: React.ElementType }[] = [
  { label: 'Home', section: '', icon: Home },
  { label: 'People', section: 'People', icon: Users },
  { label: 'Recruitment', section: 'Recruitment', icon: Briefcase },
  { label: 'Letters', section: 'Letters', icon: FileSignature },
  { label: 'Help', section: 'Help', icon: Bell }
];

/** The phone tabs: each opens the first entry of its section the person has (Help opens Notifications); the open page's section is marked. */
export function hrPhoneTabs(active: string, available: string[]): MobileTabItem[] {
  return PHONE.flatMap(p => {
    const ids = (p.section ? HR_SECTIONS.find(s => s.label === p.section)!.ids : ['dashboard']).filter(id => available.includes(id));
    if (!ids.length) return [];
    const first = p.section === 'Help' && ids.includes('notifications') ? 'notifications' : ids[0];
    return [{ id: first, label: p.label, icon: p.icon, active: ids.includes(active) }];
  });
}
