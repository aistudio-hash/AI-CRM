/**
 * Intern management (20270320000100), no database: the suggested due date (the same rule as PostgreSQL), the duration label, the request schemas
 * and the five internship e-mails (plus the internship wording of HR's weekly overdue reminder). Run: npm run test:unit
 */
import { internshipDatesSchema, internshipDuration, internshipExtendSchema, internshipListQuerySchema, internTypeSchema, employeeKeySchema, suggestDueDate,
  teamMembersQuerySchema, internshipConfirmSchema } from '../../shared/internships.js';
import { renderHrEmail } from '../../server/automations/hrTemplates.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

check(suggestDueDate('2026-12-01') === '2027-03-01', 'joining 1 Dec 2026: due 1 Mar 2027 (the brief\'s example)');
check(suggestDueDate('2026-11-30') === '2027-02-28' && suggestDueDate('2027-11-30') === '2028-02-29', 'a missing day is the last day of the month (as PostgreSQL adds months)');
check(suggestDueDate('2026-10-31', 1) === '2026-11-30' && suggestDueDate('2026-05-15', 12) === '2027-05-15', 'other lengths');
check(suggestDueDate('soon') === '', 'no date, no suggestion');
check(internshipDuration('2026-12-01', '2027-03-01') === '3 months (90 days)', 'duration label', internshipDuration('2026-12-01', '2027-03-01'));
check(internshipDuration('2026-12-01', '2027-03-11') === '3 months 10 days (100 days)' && internshipDuration('2026-12-01', '2026-11-30') === '–', 'with days; a due date before the joining date has none');

check(employeeKeySchema.safeParse('2b1f1c1e-1111-4111-8111-111111111111').success && employeeKeySchema.safeParse('HR:HR-EMP-9001').success
  && !employeeKeySchema.safeParse('HR:../x').success && !employeeKeySchema.safeParse('abc').success, 'a member is an account id or HR:<record id>');
check(internTypeSchema.safeParse({ employeeKey: 'HR:EMP-1', type: 'INTERN' }).success && !internTypeSchema.safeParse({ employeeKey: 'HR:EMP-1', type: 'TRAINEE' }).success, 'Intern or Employee only');
const dates = internshipDatesSchema.safeParse({ employeeKey: 'HR:EMP-1', joiningDate: '2026-12-01', dueDate: '2026-11-30' });
check(!dates.success && dates.error.issues[0].message === 'The due date cannot be earlier than the joining date.', 'a due date before the joining date is refused with the message');
check(internshipDatesSchema.safeParse({ employeeKey: 'HR:EMP-1', joiningDate: '2026-12-01' }).success
  && internshipDatesSchema.safeParse({ employeeKey: 'HR:EMP-1', joiningDate: '2026-12-01', dueDate: '2026-12-01' }).success, 'the due date may be left out (the default) or equal the joining date');
check(!internshipExtendSchema.safeParse({ newDueDate: '2027-04-01', reason: ' ' }).success, 'an extension needs a reason');
check(internshipListQuerySchema.safeParse({ internshipStatus: 'OVERDUE', reviewStatus: 'REVIEWED' }).success && !internshipListQuerySchema.safeParse({ internshipStatus: 'LATE' }).success, 'list filters');

const base = { employeeName: 'Riya <b>Sen</b>', department: 'Wabastore', joiningDate: '2026-12-01', probationEndDate: '2027-03-01', hrName: 'Payal Chinchghare', hrEmail: 'payal@amuwa.com' };
let m = renderHrEmail('INTERNSHIP_ASSIGNED', { ...base, recipientRole: 'INTERN' } as never);
check(m.subject === 'Your internship dates – Amuwa Corporation' && m.text.includes('1 December 2026') && m.text.includes('1 March 2027') && m.text.includes('Payal Chinchghare (payal@amuwa.com)'),
  'dates e-mail to the intern: both dates and the HR contact', m.text);
check(m.html.includes('Riya &lt;b&gt;Sen&lt;/b&gt;') && !m.html.includes('<b>Sen</b>'), 'names are escaped');
m = renderHrEmail('INTERNSHIP_ASSIGNED', { ...base, recipientRole: 'HR' } as never);
check(m.subject.startsWith('Internship dates set') && m.text.startsWith('Dear HR Team,'), 'HR\'s copy');
m = renderHrEmail('INTERNSHIP_DUE_SOON', { ...base, recipientRole: 'INTERN', daysLeft: 7 } as never);
check(m.subject === 'Internship Completion Confirmation – Riya <b>Sen</b>', 'due soon: the completion confirmation e-mail', m.subject);
check(/commenced on 1 December 2026 and is scheduled to complete on 1 March 2027/.test(m.text) && /duration is three months/.test(m.text)
  && /Internship Duration: three months/.test(m.text) && /Internship Status: Active \(completes in 7 days\)/.test(m.text) && /Department: Wabastore/.test(m.text)
  && /confirm the completion of your internship through the HR system/.test(m.text) && /still ongoing, please contact HR/.test(m.text),
  'due soon: name, department, both dates, three months, status and the confirmation instructions', m.text);
m = renderHrEmail('INTERNSHIP_DUE_SOON', { ...base, recipientRole: 'INTERN', daysLeft: 0 } as never);
check(/Internship Status: Due today/.test(m.text), 'on the completion day: Due today', m.text);
m = renderHrEmail('INTERNSHIP_DUE_SOON', { ...base, recipientRole: 'INTERN', probationEndDate: '2027-03-15', daysLeft: 3 } as never);
check(/duration is 3 months 14 days/.test(m.text), 'a hand-set completion date: the actual length', m.text);
m = renderHrEmail('INTERNSHIP_DUE_SOON', { ...base, recipientRole: 'INTERN', joiningDate: '2026-11-30', probationEndDate: '2027-02-28', daysLeft: 3 } as never);
check(/duration is three months/.test(m.text), 'month end: 30 Nov to 28 Feb is three months', m.text);
m = renderHrEmail('INTERNSHIP_OVERDUE', { ...base, recipientRole: 'INTERN', daysOverdue: 4 } as never);
check(m.subject === 'Internship Completion Confirmation – Riya <b>Sen</b> (Overdue)' && /Internship Status: Overdue/.test(m.text) && /1 December 2026/.test(m.text) && /1 March 2027/.test(m.text) && /4 days overdue/.test(m.text) && /Days Overdue: 4/.test(m.text) && /Wabastore/.test(m.text) && /HR contact: Payal Chinchghare/.test(m.text),
  'overdue: name, department, both dates, days overdue and the HR contact', m.text);
m = renderHrEmail('INTERNSHIP_EXTENDED', { ...base, recipientRole: 'INTERN', previousDueDate: '2027-03-01', probationEndDate: '2027-04-01', reason: 'More project time' } as never);
check(/from 1 March 2027 to 1 April 2027/.test(m.text) && /Reason: More project time/.test(m.text), 'extension: old and new date, reason', m.text);
m = renderHrEmail('INTERNSHIP_COMPLETED', { ...base, recipientRole: 'INTERN' } as never);
check(m.subject === 'Internship completed – Amuwa Corporation' && /Congratulations/.test(m.text), 'completion');
m = renderHrEmail('PROBATION_OVERDUE_HR', { ...base, cycleType: 'INTERNSHIP', daysOverdue: 3 } as never);
check(m.subject.startsWith('Overdue: Internship Review Pending') && /Internship Due Date: 1 March 2027/.test(m.text) && !/probation/i.test(m.text), 'HR\'s weekly overdue reminder speaks of the internship', m.text);
m = renderHrEmail('PROBATION_OVERDUE_HR', { ...base, cycleType: 'PROBATION', daysOverdue: 3 } as never);
check(m.subject.startsWith('Overdue: Probation Confirmation Pending'), 'and is unchanged for a probation');

// Team Members and Confirm (20270324000100)
check(teamMembersQuerySchema.safeParse({ memberType: 'INTERN', page: '2', pageSize: '50' }).success && !teamMembersQuerySchema.safeParse({ memberType: 'BOSS' }).success
  && !teamMembersQuerySchema.safeParse({ pageSize: '500' }).success && !teamMembersQuerySchema.safeParse({ role: 'x' }).success, 'team member filters');
check(internshipConfirmSchema.safeParse({}).success && internshipConfirmSchema.safeParse({ notes: 'Done' }).success
  && !internshipConfirmSchema.safeParse({ notes: 'x'.repeat(4001) }).success && !internshipConfirmSchema.safeParse({ employeeKey: 'x' }).success, 'confirm body');
check(suggestDueDate('2026-12-01') === '2027-03-01' && suggestDueDate('2026-12-15') === '2027-03-15' && suggestDueDate('2026-11-30') === '2027-02-28',
  'the three examples: 1 Dec -> 1 Mar, 15 Dec -> 15 Mar, 30 Nov -> 28 Feb');

console.log(`=== ${passed} INTERN MANAGEMENT UNIT CHECKS PASSED ===`);
