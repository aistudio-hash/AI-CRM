/**
 * The HR Admin Head / HR Assistant menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the
 * owner): the HR entries of the department sidebar grouped as People, Recruitment, Letters, Reports and Help, and the five phone tabs
 * Home · People · Recruitment · Letters · Help. Every entry lands in exactly one section; the entries are not changed.
 */
import { HR_SECTIONS, hrPhoneTabs } from '../../src/components/layout/hrNav.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
// every entry the HR sidebar can show (Sidebar.tsx hrNav, the shared top entries, Chat and Notifications)
const ALL = ['my_attendance', 'my_meetings', 'my_notices', 'hr_ceo_availability', 'my_wallet', 'dashboard', 'hr_requests', 'staff_add', 'staff_access', 'hr_ops',
  'hr_recruitment', 'hr_recruitment_portal', 'hr_training', 'hr_probation', 'hr_team_members', 'hr_internships', 'hr_attendance_statement', 'hr_telecaller_performance',
  'hr_paid_leave', 'hr_issues', 'hr_raise_issue', 'hr_meetings', 'hr_field_tracking', 'hr_recharge_calls', 'hr_reviews', 'hr_ai_studio_performance', 'hr_department_weekly', 'hr_crocodial_activity', 'hr_employee_performance', 'hr_bug_reports', 'hr_daily_reports_sales', 'hr_daily_reports_support',
  'client_notices', 'hr_letter_nda', 'hr_letter_offer', 'hr_letter_experience', 'chat', 'notifications'];
const placed = HR_SECTIONS.flatMap(s => s.ids);
check(ALL.every(id => placed.filter(x => x === id).length === 1), 'every HR entry is in exactly one section', ALL.filter(id => placed.filter(x => x === id).length !== 1));
check(placed.every(id => ALL.includes(id)), 'no section names an entry HR does not have');
check(JSON.stringify(HR_SECTIONS.map(s => s.label ?? '')) === JSON.stringify(['', '', 'People', 'Recruitment', 'Letters', 'Reports', 'Daily Reports', 'Help']) && JSON.stringify(HR_SECTIONS[1].ids) === '["dashboard"]',
  'sections: the shared top, the Dashboard, People, Recruitment, Letters, Reports, Daily Reports, Help', HR_SECTIONS.map(s => s.label));
const sec = (label: string) => HR_SECTIONS.find(s => s.label === label)!.ids;
check(['hr_requests', 'hr_probation', 'hr_internships', 'hr_paid_leave', 'hr_issues', 'hr_team_members', 'hr_attendance_statement'].every(id => sec('People').includes(id)), 'People: Employee requests, Confirmations, Internship reviews, Paid leave, Issues, Team members, Attendance statement');
check(['hr_recruitment', 'hr_recruitment_portal', 'hr_training'].every(id => sec('Recruitment').includes(id)), 'Recruitment: Management, Portal, Training');
check(JSON.stringify(sec('Letters')) === JSON.stringify(['hr_letter_nda', 'hr_letter_offer', 'hr_letter_experience']), 'Letters: NDA, Offer, Experience');
check(['hr_ai_studio_performance', 'hr_department_weekly', 'hr_crocodial_activity', 'hr_employee_performance', 'hr_bug_reports', 'hr_telecaller_performance', 'hr_reviews'].every(id => sec('Reports').includes(id)), 'Reports: daily, weekly, Crocodial activity, Employee performance, Bugs, Telecaller performance, Performance reviews');
check(JSON.stringify(sec('Daily Reports')) === JSON.stringify(['hr_daily_reports_sales', 'hr_daily_reports_support']), 'Daily Reports: Sales and Support');
const tabs = hrPhoneTabs('hr_paid_leave', ALL);
check(JSON.stringify(tabs.map(t => t.label)) === JSON.stringify(['Home', 'People', 'Recruitment', 'Letters', 'Help']), 'phone tabs Home, People, Recruitment, Letters, Help', tabs.map(t => t.label));
check(tabs.find(t => t.label === 'People')?.active === true && tabs.filter(t => t.active).length === 1, 'the tab of the open page\'s section is marked');
check(hrPhoneTabs('hr_letter_offer', ALL).find(t => t.label === 'Letters')?.active === true, 'any letter marks Letters');
check(hrPhoneTabs('dashboard', ALL)[0].active === true && hrPhoneTabs('dashboard', ALL)[0].id === 'dashboard', 'Home opens and marks the Dashboard');
const recruiter = hrPhoneTabs('dashboard', ALL.filter(id => !id.startsWith('hr_letter')));
check(!recruiter.some(t => t.label === 'Letters') && recruiter.length === 4, 'a tab whose entries the person does not have is left out');
console.log(`=== ${passed} HR MENU CHECKS PASSED ===`);
