import type { HrEmailKind } from '../../shared/contracts.js';
import { toText, type RenderedEmail } from './templates.js';
import { DEFAULT_INTERNSHIP_MONTHS, internshipDuration, suggestDueDate } from '../../shared/internships.js';

/**
 * The HR e-mails (birthday, work anniversary, probation reminders, employment confirmation). Wording follows the approved
 * templates; the values come from the queued event's payload (written by the database), never from the browser.
 */
export interface HrMailPayload {
  employeeName?: string;
  employeeCode?: string;
  department?: string;
  joiningDate?: string;
  probationEndDate?: string;
  confirmationEffectiveDate?: string;
  approvalStatus?: string;
  years?: number;
  /** The birthday / anniversary itself, in HR's day-before reminder (20270714000100); never the date of birth. */
  occasionDate?: string;
  daysLeft?: number;
  daysOverdue?: number;
  designation?: string;
  reportingManager?: string;
  // confirmation / internship reviews (REVIEW_FIRST / REVIEW_SECOND, 20270312000100)
  cycleType?: 'PROBATION' | 'INTERNSHIP';
  recipientRole?: 'HR' | 'DH' | 'CEO';
  recipientName?: string;
  employmentType?: string;
  periodMonths?: number;
  dhStatus?: string;
  ceoStatus?: string;
  hrStatus?: string;
  ownStatus?: string;
  configIssue?: string | null;
  reviewPath?: string;
  // the performance review meeting invitation (20270312000300)
  meetingAt?: string;
  meetingStatus?: string;
  hrName?: string;
  weekStart?: string;
  weekEnd?: string;
  minutes?: number;
  // intern management (20270320000100)
  durationDays?: number;
  previousDueDate?: string;
  reason?: string;
  hrEmail?: string;
}

export interface HrRenderOptions { appUrl?: string | null }

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: 'Pending', DRAFT: 'In progress (draft)', SUBMITTED: 'Submitted', RETURNED: 'Returned for revision', OVERDUE: 'Overdue',
  NOT_SUBMITTED: 'Not submitted', CANCELLED: 'Cancelled'
};
export const reviewStatusLabel = (s: string | undefined) => STATUS_LABEL[s ?? ''] ?? (s ? s.replace(/_/g, ' ').toLowerCase() : 'Pending');

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const wrap = (inner: string) => '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#222">' + inner + '</div>';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 2027-01-05 -> 5 January 2027 (what an employee reads); anything else is shown as given. */
export function longDate(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : String(iso ?? '');
}

const hrSignature = `<p>Best regards,<br>HR Team<br>Amuwa Corporation</p>`;
const hrSignatureRegards = `<p>Regards,<br>HR Team<br>Amuwa Corporation</p>`;
const companySignature = `<p>Regards,<br>Amuwa Corporation</p>`;
const automationSignature = `<p>Regards,<br>AI CRM – HR Automation</p>`;
const details = (rows: [string, string][]) => `<ul>${rows.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('')}</ul>`;

function days(n: number | undefined): string {
  const v = Math.max(0, Number(n ?? 7));
  return v === 0 ? 'today' : `in ${v} day${v === 1 ? '' : 's'}`;
}

export function renderHrEmail(kind: HrEmailKind, p: HrMailPayload, opts: HrRenderOptions = {}): RenderedEmail {
  const name = p.employeeName?.trim() || 'Employee';
  let subject: string;
  let html: string;
  switch (kind) {
    case 'BIRTHDAY':
      subject = `Happy Birthday, ${name}! 🎂`;
      html = `<p>Dear ${esc(name)},</p>
<p>Wishing you a very Happy Birthday!</p>
<p>May your special day bring you happiness, success, good health, and wonderful opportunities in the year ahead.</p>
<p>Thank you for being a valued member of our team. We wish you continued growth and success in both your personal and professional journey.</p>
<p>Have a wonderful birthday!</p>
${hrSignature}`;
      break;
    case 'ANNIVERSARY': {
      const y = Math.max(1, Number(p.years) || 1);
      subject = `Happy Work Anniversary, ${name}! 🎉`;
      html = `<p>Dear ${esc(name)},</p>
<p>Congratulations on your work anniversary with Amuwa Corporation!</p>
<p>Today marks ${y} year${y === 1 ? '' : 's'} of your professional journey with us. We sincerely appreciate your dedication, commitment, and valuable contributions to the organization.</p>
<p>Thank you for being an important part of our team. We look forward to many more years of collaboration, growth, and success together.</p>
<p>Wishing you continued achievements and a successful journey ahead!</p>
${hrSignature}`;
      break;
    }
    case 'BIRTHDAY_REMINDER_HR':
      subject = `Birthday Reminder – ${name}`;
      html = `<p>Dear HR Team,</p>
<p>This is a gentle reminder that tomorrow, ${esc(longDate(p.occasionDate))}, is ${esc(name)}'s birthday. Kindly make the necessary arrangements.</p>
${companySignature}`;
      break;
    case 'ANNIVERSARY_REMINDER_HR': {
      const y = Math.max(1, Number(p.years) || 1);
      subject = `Work Anniversary Reminder – ${name}`;
      html = `<p>Dear HR Team,</p>
<p>This is a gentle reminder that ${esc(name)} will complete ${y} year${y === 1 ? '' : 's'} with Amuwa Corporation tomorrow, ${esc(longDate(p.occasionDate))}.</p>
${companySignature}`;
      break;
    }
    case 'PROBATION_REMINDER_EMPLOYEE':
      subject = `Employee Confirmation Reminder — ${name} — Due ${longDate(p.probationEndDate)}`;
      html = `<p>Dear ${esc(name)},</p>
<p>This is a reminder that your six-month probation period at Amuwa Corporation is scheduled to be completed on ${esc(longDate(p.probationEndDate))}.</p>
<p>Your employment confirmation is approaching ${esc(p.daysLeft === undefined || p.daysLeft === 7 ? 'in seven days' : days(p.daysLeft))}. Please connect with your reporting manager and the HR team to complete any required performance review, feedback, documentation, or confirmation formalities.</p>
<p>We appreciate your contributions and look forward to your continued growth with the organization.</p>
${hrSignature}`;
      break;
    case 'PROBATION_REMINDER_HR':
      {
        const left = p.daysLeft === undefined ? 7 : Math.max(0, Number(p.daysLeft));
        subject = `Action Required: Confirmation Due ${left === 0 ? 'Today' : `in ${left} Day${left === 1 ? '' : 's'}`} — ${name}`;
      }
      html = `<p>Dear HR Team,</p>
<p>This is an automated reminder that ${esc(name)}, who joined on ${esc(longDate(p.joiningDate))}, is approaching the completion of their six-month probation period.</p>
<p>Employee details:</p>
${details([['Employee Name', name], ['Employee ID', p.employeeCode ?? ''], ['Department', p.department ?? ''], ['Designation', p.designation ?? 'Not recorded'], ['Joining Date', longDate(p.joiningDate)], ['Confirmation Due Date', longDate(p.probationEndDate)], ['Reporting Manager', p.reportingManager ?? 'Not assigned']])}
<p>The confirmation date is ${esc(p.daysLeft === undefined || p.daysLeft === 7 ? 'seven days away' : p.daysLeft <= 0 ? 'today' : `${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} away`)}. Please coordinate with the reporting manager, review the employee's performance, and complete the required confirmation formalities before the due date.</p>
<p>This email is an advance reminder only. It does not automatically confirm employment or change the employee's employment status.</p>
<p>Best regards,<br>Automated HR System<br>Amuwa Corporation</p>`;
      break;
    case 'PROBATION_OVERDUE_HR':
      if (p.cycleType === 'INTERNSHIP') {
        // (20270320000100) the same weekly reminder for an internship, in internship words
        subject = `Overdue: Internship Review Pending – ${name}`;
        html = `<p>Dear HR Team,</p>
<p>The internship of the following intern reached its due date ${esc(p.daysOverdue ?? '')} day${p.daysOverdue === 1 ? '' : 's'} ago and has <b>not</b> been completed yet.</p>
${details([['Intern Name', name], ['Employee ID', p.employeeCode ?? ''], ['Department', p.department ?? ''], ['Internship Joining Date', longDate(p.joiningDate)], ['Internship Due Date', longDate(p.probationEndDate)], ['Days Overdue', String(p.daysOverdue ?? '')]])}
<p>Please review the internship and complete or extend it in the CRM.</p>
${automationSignature}`;
        break;
      }
      subject = `Overdue: Probation Confirmation Pending – ${name}`;
      html = `<p>Dear HR Team,</p>
<p>The probation period of the following employee ended ${esc(p.daysOverdue ?? '')} day${p.daysOverdue === 1 ? '' : 's'} ago and the confirmation has <b>not</b> been approved yet.</p>
${details([['Employee Name', name], ['Employee ID', p.employeeCode ?? ''], ['Department', p.department ?? ''], ['Date of Joining', longDate(p.joiningDate)], ['Probation Completion Date', longDate(p.probationEndDate)]])}
<p>Please complete the confirmation review. The employee has <b>not</b> been confirmed: permanent employment is confirmed only after HR / management approval in the CRM, and the confirmation e-mails are sent after that approval.</p>
${automationSignature}`;
      break;
    case 'CONFIRMATION_EMPLOYEE':
      subject = 'Employment Confirmation – Amuwa Corporation';
      html = `<p>Dear ${esc(name)},</p>
<p>We are pleased to inform you that, following the successful completion of your probation period, your employment with Amuwa Corporation has been confirmed as permanent, effective ${esc(longDate(p.confirmationEffectiveDate))}.</p>
<p>Thank you for your dedication and contributions. We look forward to your continued growth and success with the company.</p>
<p>Please contact the HR team if you have any questions regarding your confirmation.</p>
<p>Congratulations, and best wishes for your continued journey with Amuwa Corporation!</p>
${hrSignatureRegards}`;
      break;
    case 'CONFIRMATION_HR':
      subject = `Employee Confirmation Completed – ${name}`;
      html = `<p>Dear HR Team,</p>
<p>The employment confirmation for ${esc(name)} (${esc(p.employeeCode ?? '')}), Department: ${esc(p.department ?? '')}, has been approved and processed.</p>
${details([['Date of Joining', longDate(p.joiningDate)], ['Probation Completion Date', longDate(p.probationEndDate)], ['Confirmation Effective Date', longDate(p.confirmationEffectiveDate)], ['Approval Status', p.approvalStatus || 'Approved']])}
<p>Please ensure the employee's HR records are updated accordingly.</p>
${automationSignature}`;
      break;
    case 'PERFORMANCE_REVIEW_MEETING': {
      // private and neutral: no performance label, no figures (they are discussed in the meeting)
      const at = p.meetingAt ? new Date(p.meetingAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      const cancelled = p.meetingStatus === 'CANCELLED';
      subject = cancelled ? `Meeting cancelled — Performance Review Meeting — ${name}` : `Performance Review Meeting — ${name}`;
      html = `<p>Dear ${esc(name)},</p>
${cancelled ? `<p>Your performance review meeting with ${esc(p.hrName ?? 'HR')} planned for ${esc(at)} has been cancelled. HR will contact you if a new time is needed.</p>`
  : `<p>A performance review meeting has been scheduled with ${esc(p.hrName ?? 'HR')} to discuss your work for the week of ${esc(longDate(p.weekStart))} to ${esc(longDate(p.weekEnd))}, any challenges you faced and the support you may need.</p>
${details([['Date and time', at], ['Duration', `${p.minutes ?? 30} minutes`], ['With', p.hrName ?? 'HR']])}
<p>You can see the meeting under Meetings in the CRM. If this time does not suit you, please reply to this e-mail or contact HR to reschedule.</p>`}
${hrSignatureRegards}`;
      break;
    }
    case 'REVIEW_FIRST':
    case 'REVIEW_SECOND':
      ({ subject, html } = renderReviewReminder(kind, name, p, opts));
      break;
    case 'INTERNSHIP_ASSIGNED':
    case 'INTERNSHIP_DUE_SOON':
    case 'INTERNSHIP_OVERDUE':
    case 'INTERNSHIP_EXTENDED':
    case 'INTERNSHIP_COMPLETED':
      ({ subject, html } = renderInternshipEmail(kind, name, p));
      break;
    // HR extended the probation (20270423000300): to the employee only, with the revised date; the reason stays inside HR
    case 'PROBATION_EXTENDED_EMPLOYEE': {
      const contact = p.hrEmail ? `${p.hrName || 'HR Team'} (${p.hrEmail})` : (p.hrName || 'the HR Team');
      subject = 'Your probation period has been extended – Amuwa Corporation';
      html = `<p>Dear ${esc(name)},</p>
<p>Your probation period at Amuwa Corporation has been extended. Your revised probation end date is <b>${esc(longDate(p.probationEndDate))}</b> (previously ${esc(longDate(p.previousDueDate))}).</p>
${details([['Employee Name', name], ['Department', p.department || 'Not recorded'], ['Date of Joining', longDate(p.joiningDate)], ['Previous Probation End Date', longDate(p.previousDueDate)], ['Revised Probation End Date', longDate(p.probationEndDate)]])}
<p>Your employment will be reviewed for confirmation again on or after the revised date. For any questions, please contact ${esc(contact)}.</p>
${hrSignatureRegards}`;
      break;
    }
    default:
      throw new Error(`Unknown HR e-mail kind ${String(kind)}`);
  }
  const wrapped = wrap(html);
  return { subject, html: wrapped, text: toText(wrapped.replace(/<li>/g, '- ').replace(/<\/li>/g, '<br>')) };
}

/** The confirmation / internship review reminders (T-10 and T-4): role-specific wording; the link opens the review in the CRM. */
function renderReviewReminder(kind: 'REVIEW_FIRST' | 'REVIEW_SECOND', name: string, p: HrMailPayload, opts: HrRenderOptions): { subject: string; html: string } {
  const intern = p.cycleType === 'INTERNSHIP';
  const left = Math.max(0, Number(p.daysLeft ?? 0));
  const leftText = left === 0 ? 'Due Today' : `${left} Day${left === 1 ? '' : 's'} Remaining`;
  const role = p.recipientRole ?? 'HR';
  const dear = role === 'HR' ? 'HR Team' : (p.recipientName?.trim() || 'Sir / Madam');
  const due = longDate(p.probationEndDate);
  const subject = kind === 'REVIEW_FIRST'
    ? `${intern ? 'Internship Completion Review Required' : 'Employee Confirmation Review Required'} — ${name} | ${leftText}`
    : `${intern ? 'Internship Evaluation Reminder' : 'Employee Confirmation Reminder'} — ${name} | ${leftText}`;
  const link = opts.appUrl && p.reviewPath ? `${opts.appUrl.replace(/\/+$/, '')}${p.reviewPath}` : null;
  const button = link
    ? `<p><a href="${esc(link)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none;font-weight:bold">${kind === 'REVIEW_FIRST' ? (intern ? 'Review Intern' : 'Review Employee') : 'Open Confirmation Review'}</a></p>`
    : '<p>Open the CRM: Employee Confirmations.</p>';
  const facts = details([
    [intern ? 'Intern Name' : 'Employee Name', name], ['Employee ID', p.employeeCode ?? ''], ['Department', p.department ?? ''],
    ['Designation', p.designation ?? 'Not recorded'], ['Employment Type', p.employmentType ?? (intern ? 'Intern' : 'Full-Time')],
    ['Date of Joining', longDate(p.joiningDate)], [intern ? 'Internship Duration' : 'Probation Duration', `${p.periodMonths ?? (intern ? 3 : 6)} months`],
    [intern ? 'Internship Completion Date' : 'Expected Confirmation Date', due], ['Days Remaining', String(left)]
  ]);
  // employee confirmations are approved by HR only (20270321000100); internships keep the three reports
  const status = intern
    ? details([['Department Head', reviewStatusLabel(p.dhStatus)], ['CEO', reviewStatusLabel(p.ceoStatus)], ['HR Final Evaluation', reviewStatusLabel(p.hrStatus)]])
    : details([['HR Approval', reviewStatusLabel(p.hrStatus)]]);
  const period = intern ? 'internship' : 'probation period';
  let action: string;
  if (role === 'HR' && !intern) {
    action = `<p><b>Action required:</b> please review the employee and press <b>Confirm</b> in Employee Confirmations before ${esc(due)}. No Department Head or CEO report is needed.</p>`;
  } else if (role === 'HR') {
    if (p.configIssue) action = `<p><b>Action required:</b> a reviewer is missing (${esc(p.configIssue.replace('NO_DEPARTMENT_HEAD', 'no Department Head').replace('NO_CEO', 'no CEO').replace(',', ', '))}). Please assign one in the review.</p>`;
    else if (p.dhStatus === 'SUBMITTED' && p.ceoStatus === 'SUBMITTED') action = '<p><b>Action required:</b> both management reports are in. Please complete the HR evaluation and record the final decision.</p>';
    else action = kind === 'REVIEW_FIRST'
      ? `<p>The ${intern ? 'internship' : 'confirmation'} review has started. The Department Head and the CEO have been asked for their evaluations; please coordinate and follow up on pending reports.</p>`
      : '<p>Please follow up on the pending management reports so the final decision can be made on time.</p>';
  } else if (p.ownStatus === 'SUBMITTED') {
    action = '<p>Thank you: your evaluation report has been submitted. No further action is needed from you.</p>';
  } else {
    action = `<p><b>Action required:</b> please ${p.ownStatus === 'RETURNED' ? 'revise and resubmit' : 'submit'} your evaluation and recommendation in the CRM before ${esc(due)}.</p>`;
  }
  const intro = kind === 'REVIEW_FIRST'
    ? `<p>${esc(name)}, working as ${esc(p.designation ?? 'an employee')} in the ${esc(p.department ?? '')} department, is approaching the completion of their ${period}.</p>`
    : `<p>This is a reminder that ${esc(name)} is scheduled to complete their ${period} on ${esc(due)}. The ${intern ? 'internship evaluation' : 'confirmation review'} is due ${left === 0 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`}.</p>`;
  const ask = role === 'HR' ? '' : `<p>Please review the ${intern ? "intern's learning, work quality" : "employee's performance"}, attendance, conduct, work responsibilities and overall suitability${intern ? ' for continuation' : ' for confirmation'}.</p>`;
  const html = `<p>Dear ${esc(dear)},</p>
${intro}
${facts}
${kind === 'REVIEW_SECOND' || role === 'HR' ? `<p>Current review status:</p>${status}` : ''}
${ask}
${action}
${button}
<p>This e-mail does not confirm, extend or end anyone's employment: HR records the final decision in the CRM.</p>
<p>Regards,<br>HR Management System<br>Team Amuwa</p>`;
  return { subject, html };
}

/** "three months" for the standard internship (3 calendar months), else the actual length, e.g. "3 months 14 days". */
function internshipLength(joining: unknown, due: unknown): string {
  const j = typeof joining === 'string' ? joining.slice(0, 10) : '';
  const d = typeof due === 'string' ? due.slice(0, 10) : '';
  if (!j || !d) return 'three months';
  if (suggestDueDate(j, DEFAULT_INTERNSHIP_MONTHS) === d) return 'three months';
  return internshipDuration(j, d).replace(/\s*\(.*\)$/, '');
}

/**
 * Intern management (20270320000100): the intern's e-mails (dates, due soon, overdue, extension, completion) and HR's copies of the dates,
 * extension and completion. The values come from the queued event (written by the database); the HR contact is the HR member who acted.
 */
function renderInternshipEmail(kind: 'INTERNSHIP_ASSIGNED' | 'INTERNSHIP_DUE_SOON' | 'INTERNSHIP_OVERDUE' | 'INTERNSHIP_EXTENDED' | 'INTERNSHIP_COMPLETED',
  name: string, p: HrMailPayload): { subject: string; html: string } {
  const toHr = p.recipientRole === 'HR';
  const contact = p.hrEmail ? `${p.hrName || 'HR Team'} (${p.hrEmail})` : (p.hrName || 'the HR Team');
  const rows: [string, string][] = [['Intern Name', name], ['Department', p.department || 'Not recorded'], ['Internship Joining Date', longDate(p.joiningDate)],
    ['Internship Due Date', longDate(p.probationEndDate)]];
  const greet = toHr ? '<p>Dear HR Team,</p>' : `<p>Dear ${esc(name)},</p>`;
  const sign = toHr ? automationSignature : hrSignatureRegards;
  const contactLine = toHr ? '' : `<p>For any questions, please contact ${esc(contact)}.</p>`;
  switch (kind) {
    case 'INTERNSHIP_ASSIGNED':
      return {
        subject: toHr ? `Internship dates set – ${name}` : 'Your internship dates – Amuwa Corporation',
        html: `${greet}
<p>${toHr ? `The internship dates of ${esc(name)} have been set.` : 'Your internship at Amuwa Corporation has been scheduled with the following dates.'}</p>
${details(rows)}
${contactLine}${sign}`
      };
    // the completion confirmation e-mail (20270324000100): before / on the completion date, and once overdue
    case 'INTERNSHIP_DUE_SOON':
    case 'INTERNSHIP_OVERDUE': {
      const overdue = kind === 'INTERNSHIP_OVERDUE';
      const left = Math.max(0, Number(p.daysLeft ?? 0));
      const late = Math.max(1, Number(p.daysOverdue ?? 1));
      const status = overdue ? `Overdue (${late} day${late === 1 ? '' : 's'} overdue)` : left === 0 ? 'Due today' : `Active (completes ${days(left)})`;
      const joined = longDate(p.joiningDate);
      const completes = longDate(p.probationEndDate);
      return {
        subject: `Internship Completion Confirmation – ${name}${overdue ? ' (Overdue)' : ''}`,
        html: `${greet}
<p>Your internship with Amuwa Corporation commenced on ${esc(joined)} and ${overdue ? `was scheduled to complete on ${esc(completes)}. It is now ${late} day${late === 1 ? '' : 's'} overdue and has not yet been confirmed as completed.` : `is scheduled to complete on ${esc(completes)}.`}</p>
<p>Your internship duration is ${esc(internshipLength(p.joiningDate, p.probationEndDate))}.</p>
${details([...rows.slice(0, 3), ['Internship Completion Date', completes], ['Internship Duration', internshipLength(p.joiningDate, p.probationEndDate)],
    ['Internship Status', status], ...(overdue ? [['Days Overdue', String(late)] as [string, string]] : [])])}
<p>Please confirm the completion of your internship through the HR system after the internship has been completed.</p>
<p>If your internship is still ongoing, please contact HR for further instructions.</p>
<p>HR contact: ${esc(contact)}</p>
${sign}`
      };
    }
    case 'INTERNSHIP_EXTENDED':
      return {
        subject: toHr ? `Internship extended – ${name}` : 'Your internship has been extended – Amuwa Corporation',
        html: `${greet}
<p>${toHr ? `The internship of ${esc(name)} has been extended` : 'Your internship has been extended'} from ${esc(longDate(p.previousDueDate))} to ${esc(longDate(p.probationEndDate))}.</p>
${details([...rows, ...(p.reason ? [['Reason', p.reason] as [string, string]] : [])])}
${contactLine}${sign}`
      };
    case 'INTERNSHIP_COMPLETED':
    default:
      return {
        subject: toHr ? `Internship completed – ${name}` : 'Internship completed – Amuwa Corporation',
        html: `${greet}
<p>${toHr ? `The internship of ${esc(name)} has been marked completed by HR.` : 'Congratulations! Your internship at Amuwa Corporation has been marked as completed.'}</p>
${details(rows)}
${toHr ? '' : '<p>Thank you for your contributions during the internship. We wish you every success ahead.</p>'}
${contactLine}${sign}`
      };
  }
}
