import { z } from 'zod';

/**
 * Intern management (docs/HR_INTERN_MANAGEMENT.md, migration 20270320000100): request validation, the shapes the database returns, and the date
 * rule the form shows. The database is the authority: only the HR members named for it may use any of this (private.is_intern_manager), and it
 * checks every date again.
 */

export type EmploymentType = 'INTERN' | 'EMPLOYEE';
export type InternshipStatus = 'NOT_SET' | 'UPCOMING' | 'ONGOING' | 'DUE' | 'OVERDUE' | 'COMPLETED' | 'WITHDRAWN';
export type InternReviewStatus = 'PENDING' | 'REVIEWED' | 'COMPLETED';

export const INTERNSHIP_STATUS_LABEL: Record<InternshipStatus, string> = {
  NOT_SET: 'Dates not set', UPCOMING: 'Upcoming', ONGOING: 'Ongoing', DUE: 'Due', OVERDUE: 'Overdue', COMPLETED: 'Completed', WITHDRAWN: 'Changed to Employee'
};
export const REVIEW_STATUS_LABEL: Record<InternReviewStatus, string> = { PENDING: 'Pending', REVIEWED: 'Reviewed', COMPLETED: 'Completed' };
/** The default internship length; the database uses the same (crm_settings hr.internship_months, or the person's own internshipMonths). */
export const DEFAULT_INTERNSHIP_MONTHS = 3;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.');
/** A person: their account id, or "HR:<record id>" for someone who has only an HR record. */
export const employeeKeySchema = z.string().trim().min(1).max(120).regex(/^([0-9a-f-]{36}|HR:[A-Za-z0-9._-]{1,100})$/i, 'Unknown team member.');

/**
 * The suggested due date: the joining date plus N calendar months, the last day of the month when that day does not exist
 * (30 Nov + 3 months = 28 Feb), exactly as PostgreSQL adds an interval.
 */
export function suggestDueDate(joining: string, months = DEFAULT_INTERNSHIP_MONTHS): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(joining);
  if (!m) return '';
  const y = Number(m[1]); const mo = Number(m[2]) - 1 + months; const d = Number(m[3]);
  const ty = y + Math.floor(mo / 12); const tm = ((mo % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Days from the joining date to the due date, and a short "3 months 2 days" label. */
export function internshipDuration(joining: string | null | undefined, due: string | null | undefined): string {
  if (!joining || !due) return '–';
  const a = new Date(`${joining}T00:00:00Z`); const b = new Date(`${due}T00:00:00Z`);
  const days = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  if (!Number.isFinite(days) || days < 0) return '–';
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  const rest = Math.round((b.getTime() - Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + months, Math.min(a.getUTCDate(), new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + months + 1, 0)).getUTCDate()))) / 86_400_000);
  const parts = [months > 0 ? `${months} month${months === 1 ? '' : 's'}` : '', rest > 0 ? `${rest} day${rest === 1 ? '' : 's'}` : ''].filter(Boolean);
  return `${parts.join(' ') || '0 days'} (${days} day${days === 1 ? '' : 's'})`;
}

export const internTypeSchema = z.object({ employeeKey: employeeKeySchema, type: z.enum(['INTERN', 'EMPLOYEE']) }).strict();

export const internshipDatesSchema = z
  .object({
    employeeKey: employeeKeySchema,
    joiningDate: isoDate,
    // left out: the default length (or the due date HR set by hand before)
    dueDate: isoDate.optional(),
    reason: z.string().trim().max(1000).optional()
  })
  .strict()
  .refine(v => !v.dueDate || v.dueDate >= v.joiningDate, { message: 'The due date cannot be earlier than the joining date.', path: ['dueDate'] });

export const internshipExtendSchema = z
  .object({ newDueDate: isoDate, reason: z.string().trim().min(3, 'Say why the internship is extended.').max(1000) })
  .strict();

export const internshipReviewSchema = z
  .object({ reviewStatus: z.enum(['PENDING', 'REVIEWED']), notes: z.string().trim().max(4000, 'Keep the review notes under 4000 characters.').optional() })
  .strict();

export const internshipCompleteSchema = z.object({ notes: z.string().trim().max(4000, 'Keep the review notes under 4000 characters.').optional() }).strict();

export const internshipListQuerySchema = z
  .object({
    departmentId: z.string().uuid().optional(),
    internshipStatus: z.enum(['NOT_SET', 'UPCOMING', 'ONGOING', 'DUE', 'OVERDUE', 'COMPLETED', 'WITHDRAWN']).optional(),
    reviewStatus: z.enum(['PENDING', 'REVIEWED', 'COMPLETED']).optional(),
    joiningFrom: isoDate.optional(),
    joiningTo: isoDate.optional(),
    dueFrom: isoDate.optional(),
    dueTo: isoDate.optional(),
    q: z.string().trim().max(80).optional()
  })
  .strict();

export const internManagerSchema = z.object({ profileId: z.string().uuid(), allowed: z.boolean() }).strict();

export interface InternshipRow {
  employeeKey: string;
  cycleId: string | null;
  profileId: string | null;
  name: string;
  email: string | null;
  departmentId: string | null;
  department: string | null;
  designation: string | null;
  employmentType: EmploymentType;
  hrStatus: string;
  active: boolean;
  joiningDate: string | null;
  dueDate: string | null;
  originalDueDate: string | null;
  durationDays: number | null;
  datesConfirmed: boolean;
  dueDateManual: boolean;
  internshipStatus: InternshipStatus;
  reviewStatus: InternReviewStatus;
  reviewNotes: string | null;
  cycleStatus: string | null;
  round: number | null;
  completedOn: string | null;
  withdrawnAt: string | null;
  daysLeft: number | null;
  daysOverdue: number | null;
  // 20270324000100 (optional: absent until that migration runs)
  canConfirm?: boolean;
  emailStatus?: InternEmailStatus;
  emailKind?: string | null;
  emailSentAt?: string | null;
  emailFailed?: number;
  confirmedAt?: string | null;
  confirmedBy?: string | null;
  overdueDaysAtCompletion?: number | null;
}
export interface InternshipList {
  today: string;
  rows: InternshipRow[];
  counts: Partial<Record<InternshipStatus, number>>;
  departments: { id: string; name: string }[];
}
export interface InternshipDetail extends InternshipRow {
  suggestedDueDate: string | null;
  defaultMonths: number;
  history: { action: string; details: Record<string, unknown>; at: string; by: string | null }[];
  extensions: { oldDueDate: string; newDueDate: string; reason: string; at: string; by: string | null }[];
  emails: { kind: string; to: string | null; status: string; queuedAt: string; sentAt: string | null; error: string | null }[];
}
export interface InternTypeResult { employeeKey: string; employmentType: EmploymentType; hrStatus: string; internship: InternshipRow | null }
export interface InternManager { profileId: string; name: string; email: string | null; active: boolean; addedAt: string }

// ---------------------------------------------------------------------------
// Team Members and internship Confirm (migration 20270324000100)
// ---------------------------------------------------------------------------
/** The intern's internship e-mails: NONE (nothing yet), PENDING (queued / sending), SENT, FAILED (HR can send it again), PREPARED (sending is off). */
export type InternEmailStatus = 'NONE' | 'PENDING' | 'SENT' | 'FAILED' | 'PREPARED';
export const EMAIL_STATUS_LABEL: Record<InternEmailStatus, string> = {
  NONE: 'Not sent yet', PENDING: 'Pending', SENT: 'Sent', FAILED: 'Failed', PREPARED: 'Prepared (sending is off)'
};

export const teamMembersQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    departmentId: z.string().uuid().optional(),
    memberType: z.enum(['INTERN', 'EMPLOYEE']).optional(),
    page: z.coerce.number().int().min(1).max(100000).optional(),
    pageSize: z.coerce.number().int().min(1).max(200).optional()
  })
  .strict();

export const internshipConfirmSchema = z.object({ notes: z.string().trim().max(4000, 'Keep the notes under 4000 characters.').optional() }).strict();

export interface TeamMemberRow {
  employeeKey: string;
  profileId: string | null;
  name: string;
  email: string | null;
  departmentId: string | null;
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
  memberType: EmploymentType;
  internshipStatus: InternshipStatus | null;
  completionDate: string | null;
  isSelf: boolean;
}
export interface TeamMemberList {
  rows: TeamMemberRow[];
  total: number;
  counts: Record<EmploymentType, number>;
  page: number;
  pageSize: number;
  departments: { id: string; name: string }[];
}
