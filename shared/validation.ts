/**
 * Validation schemas shared by the API (authoritative) and the UI (early
 * feedback). The database enforces the same rules again with constraints.
 */
import { z } from 'zod';
import { OFFER_FIELD_KEY, OFFER_MAX_AMOUNT, offerTemplateProblems, type OfferTemplateContent } from './offerTemplates.js';
import { computeIncrement, incrementWordingProblems, INCREMENT_REMARKS_MAX } from './hrIncrement.js';
import { mobileProblem, normalizeWebsite } from './contactValidation.js';
import { businessProfileSchema, quotationContentSchema, scopeContentSchema, SCOPE_SECTIONS } from './baContent.js';
import { isValidGstinFormat, normalizeGstin } from './gst.js';
import { checkPanelUrl } from './panelUrl.js';
import { unknownPlaceholders, type HrExperienceContent, type HrLetterType, type HrOfferContent } from './hrLetters.js';
import { ALL_REPORT_FIELD_KEYS, REPORT_PERIOD_TYPES, REPORT_REMARKS_MAX, REPORT_STATUSES, type ReportFieldKey } from './reportFields.js';
import { MAX_LINES, paiseToDecimal, toPaise, toRateBp } from './invoiceCalc.js';
import {
  ACCOUNT_STATUSES,
  ADDON_REQUEST_STATUSES,
  AI_STUDIO_PRIORITIES,
  AI_STUDIO_PROJECT_STATUSES,
  AI_STUDIO_REPORT_STATUSES,
  AI_STUDIO_TASK_STATUSES,
  CUSTOMER_DOCUMENT_MAX_BYTES,
  HR_EMPLOYEE_FILE_KINDS,
  HR_EMPLOYEE_FILE_MAX_BYTES,
  HR_EMPLOYEE_FILE_MAX_LABEL,
  HR_EMPLOYEE_FILE_MIME_TYPES,
  type HrEmployeeFileMimeType,
  SUBSCRIPTION_DURATIONS,
  CUSTOMER_DOCUMENT_MAX_LABEL,
  INVOICE_PDF_MAX_BYTES,
  INVOICE_PDF_MAX_LABEL,
  INVOICE_PURPOSES,
  INVOICE_STAGES,
  TAX_TREATMENTS,
  LEAD_STATUSES,
  LEAD_TAG_COLOURS,
  LEAD_SCOPES,
  FIELD_VISIT_FILTERS,
  LEAD_VISIT_STATUSES,
  VISIT_PRIORITIES,
  ONBOARDING_FILTERS,
  HANDOVER_STAGES,
  REVIEW_FILTERS,
  PAYMENT_FILTERS,
  PAYMENT_METHODS,
  PAYMENT_TYPES,
  FOLLOWUP_OUTCOMES,
  PIPELINE_STAGES,
  APPROVAL_STATUSES,
  CUSTOMER_SEGMENTS,
  CUSTOMER_STATUSES,
  NOTIFICATION_PRIORITIES,
  ROLES,
  SALES_SUB_ROLES,
  HEAD_DIVISIONS,
  SALES_LEAD_FILTERS,
  SALES_TASK_FILTERS,
  BA_STAGES,
  BA_LEAD_FILTERS,
  BA_CONTACT_CHANNELS,
  DEMO_MODES,
  DEMO_STATUSES,
  DEMO_WORKFLOW_STATUSES,
  BA_SETTABLE_DEMO_STATUSES,
  CALL_STATUSES,
  LEAD_TEMPERATURES,
  TEAM_DIVISIONS,
  ISSUE_CATEGORIES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  MEETING_ACTIONS,
  MEETING_CATEGORIES,
  MEETING_MODES,
  MEETING_STATUSES,
  TC_WORKFLOW_STATUSES,
  META_WORKFLOW_STATUSES,
  ADS_PRIORITIES,
  ADS_NOTICE_CATEGORIES,
  ADS_NOTICE_STATUSES,
  ADS_ASSIGNMENT_STATUSES,
  ADS_REPORT_STATUSES,
  ADS_ISSUE_CATEGORIES,
  ADS_ISSUE_STATUSES
} from './contracts.js';

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), trimmed(max).nullable().optional());

export const uuidSchema = z.string().uuid('Must be a valid identifier.');
export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254);
const phoneSchema = z.string().trim().regex(/^[0-9+()\-\s.]{5,25}$/, 'Enter a valid phone number.');
/** A real Indian mobile number: what the WhatsApp automation can send to. */
const mobileSchema = z.string().trim().superRefine((v, ctx) => {
  const problem = mobileProblem(v);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

const pageParams = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
};
const booleanParam = z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean());

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------
const customerFields = {
  name: trimmed(200).min(1, 'Customer name is required.'),
  email: z.preprocess(v => (v === '' ? null : v), emailSchema.nullable().optional()),
  phone: z.preprocess(v => (v === '' ? null : v), phoneSchema.nullable().optional()),
  company: optionalText(200),
  segment: z.enum(CUSTOMER_SEGMENTS).optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  notes: optionalText(5000),
  lastOrderDate: isoDate.nullable().optional(),
  lastOrderAmount: z.coerce.number().min(0).max(1e12).nullable().optional(),
  totalSpent: z.coerce.number().min(0).max(1e12).optional(),
  orderCount: z.coerce.number().int().min(0).optional(),
  ownerId: uuidSchema.optional()
};

export const customerCreateSchema = z
  .object(customerFields)
  .strict()
  .refine(c => !!c.email || !!c.phone, { message: 'Provide an e-mail address or a phone number.', path: ['email'] });
export type CustomerCreateInput = z.infer<typeof customerCreateSchema>;

export const customerUpdateSchema = z
  .object(customerFields)
  .partial()
  .strict()
  .refine(c => Object.keys(c).length > 0, { message: 'Nothing to update.' });
export type CustomerUpdateInput = z.infer<typeof customerUpdateSchema>;

export const customerListQuerySchema = z.object({
  ...pageParams,
  search: trimmed(100).optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  segment: z.enum(CUSTOMER_SEGMENTS).optional(),
  ownerId: uuidSchema.optional(),
  teamId: uuidSchema.optional(),
  departmentId: uuidSchema.optional(),
  sort: z.enum(['createdAt', 'name', 'lastOrderAmount']).default('createdAt'),
  /** Comma-separated lifecycle stages, e.g. "ONBOARDING,CUSTOMER" for My Customers. */
  lifecycle: z
    .string()
    .regex(/^(LEAD|POTENTIAL|ONBOARDING|CUSTOMER|LOST)(,(LEAD|POTENTIAL|ONBOARDING|CUSTOMER|LOST))*$/)
    .optional(),
  order: z.enum(['asc', 'desc']).default('desc')
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export const customerImportSchema = z.object({
  customers: z.array(z.unknown()).min(1).max(500)
});

/** One cell of the Excel import: text, number or empty. The database checks what each cell means. */
const importCell = z.union([z.string().max(2000), z.number().finite(), z.null()]).optional();
const importRow = z.object({ row: z.number().int().min(1).max(100000) }).catchall(importCell);
const importSheet = (max: number) => z.array(importRow).max(max).optional();
export const customerDataImportSchema = z
  .object({
    commit: z.boolean().default(false),
    data: z
      .object({
        customers: importSheet(500),
        services: importSheet(3000),
        whatsapp: importSheet(500),
        campaigns: importSheet(3000),
        aiCalling: importSheet(500),
        rcsVoice: importSheet(1000),
        monthly: importSheet(3000)
      })
      .strict()
  })
  .strict();

export const clientForgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254) }).strict();
/** Staff "Forgot password?" on the CRM sign-in page: the same rules as the client one. */
export const staffForgotPasswordSchema = clientForgotPasswordSchema;

// ---- Support: "Create login" on the customer's Client login card (20270218000100) ----
/** The e-mail the client will sign in with; empty = the customer's own e-mail. */
export const supportClientLoginSchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254).optional() }).strict();

export const customerActivityCreateSchema = z
  .object({
    type: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Invalid activity type.'),
    note: optionalText(5000),
    occurredAt: z.string().datetime().optional()
  })
  .strict();

// ---------------------------------------------------------------------------
// Users / profiles
// ---------------------------------------------------------------------------
export const assignableRoleSchema = z.enum(['DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER']);

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export const DESIGNATIONS = ['Operations Head', 'Department Head', 'Team Lead', 'Team Member', 'HR Assistant', 'HR Recruiter', 'HR Admin Head', 'Department HR'] as const;
/**
 * Department HR ("HR (Digitree)", migration 20270223000100): the HR of ONE business department. Stored as a Team Member placed in that department's
 * General HR team; their HR scope is that department only (the database filters every HR function it opens for them). Only the Super Admin creates one.
 */
export const DEPARTMENT_HR_DESIGNATION = 'Department HR' as const;
/** The departments the Super Admin's form offers a Department HR for, with the team the member is placed in (created by the migration). */
export const DEPARTMENT_HR_OPTIONS = [{ departmentSlug: 'digitree', label: 'HR (Digitree)', teamName: 'Digitree HR' }] as const;
/**
 * The three designations of the HR department, and the existing role each one is (no new role system): HR Assistant and HR Recruiter are Team Members of HR,
 * HR Admin Head is the Department Head of HR. The database enforces the same rule (private.designation_problem); this copy lets the forms and the server say it first.
 */
export const HR_DESIGNATIONS = ['HR Assistant', 'HR Recruiter', 'HR Admin Head'] as const;
export type HrDesignation = (typeof HR_DESIGNATIONS)[number];
export const HR_DESIGNATION_ROLE: Record<HrDesignation, 'TEAM_MEMBER' | 'DEPARTMENT_HEAD'> = {
  'HR Assistant': 'TEAM_MEMBER', 'HR Recruiter': 'TEAM_MEMBER', 'HR Admin Head': 'DEPARTMENT_HEAD'
};
/**
 * Whether a designation fits a department and role. Mirrors private.designation_problem in the database (which is the authority): an HR employee is an HR Assistant,
 * an HR Recruiter or an HR Admin Head (the Department Head of HR) and nothing else, and those three exist in no other department. Returns the message, or null.
 */
export function designationProblem(a: { departmentSlug?: string | null; role: string; designation?: string | null; operationsHead?: boolean }): string | null {
  const { departmentSlug, role, designation, operationsHead } = a;
  if (designation === DEPARTMENT_HR_DESIGNATION) {
    if (!departmentSlug || departmentSlug === 'hr' || departmentSlug === 'accounts') return 'HR (department) is for an HR employee placed in one business department (for example Digitree), not in HR or Accounts.';
    return role === 'TEAM_MEMBER' && !operationsHead ? null : 'HR (department) is a designation of a Team Member.';
  }
  if (!designation) return departmentSlug === 'hr' && !operationsHead ? 'Choose HR Assistant, HR Recruiter or HR Admin Head for an HR employee.' : null;
  if (isHrDesignation(designation)) {
    if (departmentSlug !== 'hr') return 'HR Assistant, HR Recruiter and HR Admin Head are designations of the HR department only.';
    if (designation === 'HR Admin Head') return role === 'DEPARTMENT_HEAD' && !operationsHead ? null : 'HR Admin Head is the designation of the Department Head of the HR department.';
    return role === 'TEAM_MEMBER' ? null : `${designation} is a designation of a Team Member of the HR department.`;
  }
  return departmentSlug === 'hr' && !operationsHead ? 'Choose HR Assistant, HR Recruiter or HR Admin Head for an HR employee.' : null;
}
export const isHrDesignation = (d: string | null | undefined): d is HrDesignation => !!d && (HR_DESIGNATIONS as readonly string[]).includes(d);

/** A real calendar date (YYYY-MM-DD) as days since 1970, or null. */
function dayNumber(v: string): number | null {
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v ? null : Math.floor(t / 86_400_000);
}
const today = () => Math.floor(Date.now() / 86_400_000);

/**
 * A person's own phone number, as one international number: '+' and the country code and the number ('+919876543210').
 *  - '+' followed by 8 to 15 digits (E.164), whatever the country; an Indian number (+91) must have a 10 digit mobile number starting 6-9
 *  - without a '+': an Indian mobile number of 10 digits (optionally with a leading 0, or 91) is taken as +91
 *  - spaces, dashes and brackets are allowed for typing and removed. Returns null when it is not a phone number.
 */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim();
  if (!/^\+?[0-9 ()-]{7,24}$/.test(s) || (s.includes('+') && !s.startsWith('+'))) return null;
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('+') || digits.startsWith('00')) {
    if (digits.startsWith('00')) digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `91${digits}`;
  } else if (!(digits.length === 12 && digits.startsWith('91'))) {
    return null;
  }
  if (!/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  if (digits.startsWith('91') && !/^91[6-9][0-9]{9}$/.test(digits)) return null;
  return `+${digits}`;
}
const sameNumber = (a: string, b: string) => a.replace(/\D/g, '').slice(-10) === b.replace(/\D/g, '').slice(-10);

/** The team member's own contact number (country code allowed, +91 by default), stored normalised. */
export const contactNumberSchema = z
  .string()
  .trim()
  .min(1, 'Enter the team member\'s contact number.')
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid contact number with its country code (for example +91 98765 43210).' });
      return z.NEVER;
    }
    return n;
  });

/** Employee details collected when a member is added (all required once sent). */
export const memberDetailsSchema = z
  .object({
    designation: z.enum(DESIGNATIONS, { errorMap: () => ({ message: 'Choose a designation.' }) }),
    joiningDate: isoDate.refine(v => {
      const d = dayNumber(v);
      return d !== null && d <= today() + 366 && d >= today() - 365 * 60;
    }, 'Enter a valid joining date.'),
    dateOfBirth: isoDate.refine(v => {
      const d = dayNumber(v);
      return d !== null && d <= today() - 365 * 14 && d >= today() - 365 * 100;
    }, 'Enter a valid date of birth (age 14 to 100).'),
    bloodGroup: z.enum(BLOOD_GROUPS, { errorMap: () => ({ message: 'Choose a blood group.' }) }),
    emergencyContact: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid emergency contact number.')
      .refine(v => v.replace(/\D/g, '').length >= 10 && v.replace(/\D/g, '').length <= 15, 'Enter a valid emergency contact number (10 to 15 digits).'),
    /** The member's own number: a different person's number from the emergency contact. */
    contactNumber: contactNumberSchema
  })
  .strict()
  .refine(d => typeof d.contactNumber !== 'string' || typeof d.emergencyContact !== 'string' || !sameNumber(d.contactNumber, d.emergencyContact), {
    message: 'The emergency contact must be a different number from the team member\'s own number.',
    path: ['emergencyContact']
  });
export type MemberDetailsInput = z.infer<typeof memberDetailsSchema>;

export const userCreateSchema = z
  .object({
    email: emailSchema,
    fullName: trimmed(160).min(1, 'Full name is required.'),
    /** Not asked for by the screens: the server makes a random password nobody knows and the employee chooses their own from the e-mailed link. */
    password: z.string().min(10, 'Temporary password must be at least 10 characters.').max(72).optional(),
    role: assignableRoleSchema,
    departmentId: uuidSchema.optional(),
    teamId: uuidSchema.optional(),
    position: optionalText(120),
    /** Team member of a support team who opens the Technical Consultant dashboard. */
    technicalConsultant: z.boolean().optional(),
    /** Team member of a support team who does the first verification of WhatsApp customers (not also a Technical Consultant). */
    metaVerifier: z.boolean().optional(),
    /** Sales role of a Sales team member (Telecaller, ...). Only a Team Member of a Sales team has one. */
    salesSubRole: z.enum(SALES_SUB_ROLES).optional(),
    /** Sales or Support side of a Department Head (a department has one head for each). */
    headDivision: z.enum(HEAD_DIVISIONS).optional(),
    /** An Operations Head oversees several departments (the Super Admin makes one; a plain Department Head works in one department). */
    operationsHead: z.boolean().optional(),
    /** The departments a NEW Operations Head supervises (one account, several departments; the first is where the person is placed). Operations Head only. */
    departmentIds: z.array(uuidSchema).min(1, 'Choose at least one department.').max(40).optional(),
    /** A Meta Verifier: the OTHER departments they verify for, besides the department they are placed in (Super Admin or the owning Operations Head). */
    verifierDepartmentIds: z.array(uuidSchema).max(40, 'Choose at most 40 departments.').optional(),
    /** More (department, function) pairs the head works in, besides their own department and side. Another DEPARTMENT is for an Operations Head only. Super Admin only. */
    additionalAccess: z.array(z.object({ departmentId: uuidSchema, division: z.enum(HEAD_DIVISIONS) }).strict()).max(40).optional(),
    /** AI Studio only: the project(s) of a new Team Lead / Team Member, and (when a Department Head or the Super Admin adds a Team Member) their Team Lead. */
    aiStudioProjectIds: z.array(uuidSchema).max(30).optional(),
    aiStudioLeadId: uuidSchema.optional(),
    /** The Team Lead a new Team Member reports to (any department; the Managing Director, a CEO or the Department Head choose it). Must lead the chosen team. */
    teamLeadId: uuidSchema.optional(),
    /** Joining date, date of birth, blood group, emergency contact, designation. */
    details: memberDetailsSchema.optional()
  })
  .strict()
  .refine(u => !u.departmentIds?.length || u.operationsHead === true, {
    message: 'Only an Operations Head is given several departments in one step.',
    path: ['departmentIds']
  })
  .refine(u => (u.role === 'DEPARTMENT_HEAD' ? (!!u.departmentId || (u.operationsHead === true && !!u.departmentIds?.length)) && !u.teamId : !!u.teamId), {
    message: 'Department heads need a department; team heads and members need a team.',
    path: ['teamId']
  })
  .refine(u => !u.technicalConsultant || u.role === 'TEAM_MEMBER', {
    message: 'A Technical Consultant is created as a team member of a support team.',
    path: ['role']
  })
  .refine(u => !u.additionalAccess?.length || u.role === 'DEPARTMENT_HEAD', {
    message: 'Only a Department Head can work in more than one department or function.',
    path: ['additionalAccess']
  })
  .refine(u => !u.metaVerifier || u.role === 'TEAM_MEMBER', {
    message: 'A Meta Verifier is created as a team member of a support team.',
    path: ['role']
  })
  .refine(u => !u.verifierDepartmentIds?.length || u.metaVerifier === true, {
    message: 'Only a Meta Verifier verifies for other departments.',
    path: ['verifierDepartmentIds']
  })
  .refine(u => !(u.metaVerifier && u.technicalConsultant), {
    message: 'A person is either a Meta Verifier or a Technical Consultant.',
    path: ['metaVerifier']
  })
  .refine(u => !u.operationsHead || u.role === 'DEPARTMENT_HEAD', {
    message: 'Only a Department Head can be an Operations Head.',
    path: ['operationsHead']
  })
  .refine(u => !u.headDivision || u.role === 'DEPARTMENT_HEAD', {
    message: 'Only a Department Head is a Sales or Support head.',
    path: ['headDivision']
  })
  .refine(u => !u.salesSubRole || u.role === 'TEAM_MEMBER', {
    message: 'A Sales role is given to a team member of a Sales team.',
    path: ['salesSubRole']
  })
  .refine(u => !(u.salesSubRole && u.technicalConsultant), {
    message: 'A person is either a Technical Consultant or has a Sales role.',
    path: ['salesSubRole']
  })
  .refine(u => !u.aiStudioLeadId || u.role === 'TEAM_MEMBER', {
    message: 'Only a Team Member has a Team Lead to choose.',
    path: ['aiStudioLeadId']
  })
  .refine(u => !u.teamLeadId || u.role === 'TEAM_MEMBER', {
    message: 'Only a Team Member reports to a Team Lead.',
    path: ['teamLeadId']
  })
  .refine(u => !u.aiStudioProjectIds?.length || u.role === 'TEAM_HEAD' || u.role === 'TEAM_MEMBER', {
    message: 'Projects are given to Team Leads and Team Members.',
    path: ['aiStudioProjectIds']
  });
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userListQuerySchema = z.object({
  ...pageParams,
  search: trimmed(100).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  role: z.enum(ROLES).optional(),
  departmentId: uuidSchema.optional(),
  teamId: uuidSchema.optional(),
  /** With departmentId: every team of that division (e.g. all Sales teams of Wabastore). */
  division: z.enum(TEAM_DIVISIONS).optional()
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const userStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']),
    reason: optionalText(500)
  })
  .strict();

export const userAssignSchema = z
  .object({
    role: assignableRoleSchema,
    departmentId: uuidSchema.optional(),
    teamId: uuidSchema.optional()
  })
  .strict();

export const technicalConsultantSchema = z.object({ value: z.boolean() }).strict();
export const metaVerifierSchema = z.object({ value: z.boolean() }).strict();
export const operationsHeadSchema = z.object({ value: z.boolean(), note: optionalText(500) }).strict();

export const profileSelfUpdateSchema = z
  .object({
    fullName: trimmed(160).min(1).optional(),
    phone: z.preprocess(v => (v === '' ? null : v), phoneSchema.nullable().optional()),
    position: optionalText(120),
    avatarUrl: z.string().url().max(1000).nullable().optional()
  })
  .strict()
  .refine(p => Object.keys(p).length > 0, { message: 'Nothing to update.' });

/** Client-side sign-up form (Supabase Auth performs the actual sign-up). */
export const registrationSchema = z
  .object({
    fullName: trimmed(160).min(1, 'Please enter your full name.'),
    email: emailSchema,
    password: z.string().min(10, 'Password must be at least 10 characters.').max(72),
    confirmPassword: z.string(),
    departmentId: uuidSchema,
    teamId: uuidSchema.optional()
  })
  .refine(r => r.password === r.confirmPassword, { message: 'Passwords do not match.', path: ['confirmPassword'] });

// ---------------------------------------------------------------------------
// Approvals, notifications, organisation, audit
// ---------------------------------------------------------------------------
export const approvalListQuerySchema = z.object({
  ...pageParams,
  status: z.enum(APPROVAL_STATUSES).default('PENDING')
});

export const approvalDecisionSchema = z
  .object({
    teamId: uuidSchema.optional(),
    note: optionalText(500)
  })
  .strict();

export const notificationListQuerySchema = z.object({
  ...pageParams,
  unreadOnly: booleanParam.default(false)
});

export const announcementSchema = z
  .object({
    title: trimmed(200).min(1, 'Title is required.'),
    body: trimmed(2000).default(''),
    priority: z.enum(NOTIFICATION_PRIORITIES).default('announcement'),
    departmentId: uuidSchema.optional(),
    division: z.enum(TEAM_DIVISIONS).optional()
  })
  .strict();

const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes.');
const colorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a hex colour like #3B82F6.');

export const departmentCreateSchema = z
  .object({
    name: trimmed(120).min(2, 'Department name is required.'),
    slug: slugSchema.optional(),
    description: trimmed(1000).default(''),
    category: optionalText(120),
    iconName: trimmed(40).optional(),
    accentColor: colorSchema.optional(),
    logoUrl: optionalText(1000)
  })
  .strict();

/** A refused sign-in reported by the sign-in page: only what was typed in the e-mail box (it is never trusted as who someone is). */
export const loginFailureReportSchema = z
  .object({ identifier: z.string().max(254).optional() })
  .strict();

export const departmentUpdateSchema = z
  .object({
    name: trimmed(120).min(2).optional(),
    description: trimmed(1000).optional(),
    category: optionalText(120),
    iconName: trimmed(40).optional(),
    accentColor: colorSchema.optional(),
    logoUrl: optionalText(1000)
  })
  .strict()
  .refine(d => Object.keys(d).length > 0, { message: 'Nothing to update.' });

export const teamCreateSchema = z
  .object({
    departmentId: uuidSchema,
    name: trimmed(120).min(2, 'Team name is required.'),
    division: z.enum(TEAM_DIVISIONS).default('GENERAL')
  })
  .strict();

export const teamUpdateSchema = z
  .object({
    name: trimmed(120).min(2).optional(),
    division: z.enum(TEAM_DIVISIONS).optional()
  })
  .strict()
  .refine(t => Object.keys(t).length > 0, { message: 'Nothing to update.' });

export const teamListQuerySchema = z.object({ departmentId: uuidSchema.optional() });

/** The security and audit log viewer: search, filters and pages (read-only). */
export const AUDIT_OUTCOMES = ['SUCCESS', 'FAILURE', 'DENIED'] as const;
export const auditSearchQuerySchema = z.object({
  ...pageParams,
  q: z.string().trim().max(100).optional(),
  action: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,63}$/).optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  entityType: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  from: isoDate.optional(),
  to: isoDate.optional()
});

/** A scoped dashboard overview: only the Super Admin may name a department (everyone else gets their own scope). */
export const dashboardScopeQuerySchema = z.object({ departmentId: uuidSchema.optional() });

// --- Super Admin Overview by department: attendance today (or a chosen day) and each department's business in a period ---
export const overviewDepartmentsQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional(), attendanceDate: isoDate.optional() })
  .refine(q => !q.from || !q.to || q.from <= q.to, { message: 'Choose a period that ends on or after its start.', path: ['to'] });
export type OverviewDepartmentsQuery = z.infer<typeof overviewDepartmentsQuerySchema>;

/** A browser-side export (CSV and the like) is recorded: what it was and how many rows. */
export const dataExportSchema = z
  .object({
    dataset: z.string().trim().regex(/^[a-z_]{1,40}$/, 'Unknown dataset.'),
    rows: z.coerce.number().int().min(0).max(10_000_000),
    note: z.string().trim().max(200).optional()
  })
  .strict();

export const auditListQuerySchema = z.object({
  ...pageParams,
  action: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,63}$/).optional(),
  entityType: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  entityId: uuidSchema.optional(),
  departmentId: uuidSchema.optional(),
  teamId: uuidSchema.optional()
});

// ---------------------------------------------------------------------------
// Sales pipeline
// ---------------------------------------------------------------------------
const serviceCodes = z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/)).max(40);
const datetime = z.string().datetime({ offset: true });

// ---- Subscription terms: Sales names the plan, the duration, the amount and the credits. There is no field for a start or an expiry date. ----
const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);
const subscriptionTermsBase = z
  .object({
    plan: trimmed(120).min(1, 'Enter the subscription plan.'),
    durationCode: z.enum(SUBSCRIPTION_DURATIONS, { errorMap: () => ({ message: 'Choose the subscription duration.' }) }),
    customMonths: z.preprocess(blankToUndefined, z.coerce.number({ invalid_type_error: 'Enter a whole number of months.' }).int('Enter a whole number of months.').min(1, 'At least 1 month.').max(120, 'At most 120 months.').optional()),
    customDays: z.preprocess(blankToUndefined, z.coerce.number({ invalid_type_error: 'Enter a whole number of days.' }).int('Enter a whole number of days.').min(1, 'At least 1 day.').max(3650, 'At most 3650 days.').optional()),
    amount: z.preprocess(blankToUndefined, z.coerce.number({ required_error: 'Enter the subscription amount.', invalid_type_error: 'Enter the subscription amount.' }).min(0, 'The amount cannot be negative.').max(99999999, 'That amount is too large.')),
    messageCredits: z.preprocess(blankToUndefined, z.coerce.number({ invalid_type_error: 'Enter the message credits as a whole number.' }).int('Enter the message credits as a whole number.').min(0, 'The credits cannot be negative.').max(2000000000, 'That is too many credits.').optional()),
    panel: optionalText(120)
  })
  .strict();
const refineTerms = (v: { durationCode: string; customMonths?: number; customDays?: number }, ctx: z.RefinementCtx) => {
  if (v.durationCode === 'CUSTOM') {
    if ((v.customMonths === undefined) === (v.customDays === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['customMonths'], message: 'Enter the custom duration in months or in days (one of them).' });
    }
  } else if (v.customMonths !== undefined || v.customDays !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['customMonths'], message: 'Custom months or days are for the Custom duration only.' });
  }
};
export const subscriptionTermsSchema = subscriptionTermsBase.superRefine(refineTerms);
export type SubscriptionTermsInput = z.infer<typeof subscriptionTermsSchema>;
const serviceCodeOne = z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown service.');
export const leadSubscriptionsSchema = z
  .array(subscriptionTermsBase.extend({ service: serviceCodeOne }).superRefine(refineTerms))
  .max(40)
  .refine(a => new Set(a.map(x => x.service)).size === a.length, { message: 'Each service can have only one subscription.' });

const leadFields = {
  name: trimmed(200).min(1, 'Customer name is required.'),
  company: trimmed(200).min(1, 'Business name is required.'),
  phone: mobileSchema,
  whatsapp: z.preprocess(v => (v === '' ? null : v), mobileSchema.nullable().optional()),
  email: z.preprocess(v => (v === '' ? null : v), emailSchema.nullable().optional()),
  city: optionalText(120),
  address: optionalText(500),
  businessCategory: optionalText(120),
  leadSource: trimmed(60).min(1, 'Lead source is required.'),
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  nextFollowUpAt: z.preprocess(v => (v === '' ? null : v), datetime.nullable().optional()),
  expectedBudget: z.preprocess(v => (v === '' || v === null ? null : v), z.coerce.number().min(0).max(1e12).nullable().optional()),
  notes: optionalText(5000),
  // 20270711000100; a second number may be a landline, so it is not held to the mobile rule
  alternatePhone: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().regex(/^[0-9+()/.\s-]{5,25}$/, 'Enter a phone number.').nullable().optional()),
  website: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v),
    trimmed(300).regex(/^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i, 'Enter a web address such as www.example.com.').nullable().optional()),
  state: optionalText(100)
};

// ---- AI Website client onboarding (migration 20270113000200) ----------------------------------------------------------------------------
/** The service whose leads carry the AI Website onboarding details. */
export const AI_WEBSITE_SERVICE = 'AI_WEBSITE';
/** The types of business offered (the CRM's business categories; the database holds the same list: private.ai_website_business_types). */
export const AI_WEBSITE_BUSINESS_TYPES = [
  'Jewellery / Gold', 'Retail', 'Restaurant / Food', 'Healthcare', 'Education', 'Real Estate',
  'Beauty / Salon', 'Fitness', 'Manufacturing', 'Services', 'Other'
] as const;
/** A 10-digit Indian mobile number; spaces and dashes, and a leading +91 / 91 / 0, are removed. */
const aiWebsiteMobile = z.preprocess(
  v => (typeof v === 'string' ? v.replace(/[\s\-()]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '') : v),
  z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number.')
);
export const aiWebsiteOnboardingSchema = z
  .object({
    clientName: trimmed(160).min(1, 'Client name is required.'),
    mobile: aiWebsiteMobile,
    email: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v), emailSchema.optional()).refine(v => !!v, 'Email is required.'),
    businessName: trimmed(200).min(1, 'Business name is required.'),
    onGoogleMaps: z.boolean({ required_error: 'Choose whether the business is on Google Maps.', invalid_type_error: 'Choose whether the business is on Google Maps.' }),
    googleMapsLink: z.preprocess(
      v => (typeof v === 'string' && v.trim() === '' ? null : v),
      trimmed(500).regex(/^https?:\/\/\S+$/i, 'Enter the Google Maps link as a web address (https://...).').nullable().optional()
    ),
    city: trimmed(80).min(1, 'City is required.'),
    businessType: z.enum(AI_WEBSITE_BUSINESS_TYPES, { errorMap: () => ({ message: 'Choose the type of business.' }) }),
    businessTypeOther: optionalText(120)
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.businessType === 'Other' && !v.businessTypeOther) ctx.addIssue({ code: 'custom', path: ['businessTypeOther'], message: 'Type the type of business.' });
  })
  // a link belongs to a business that is on Google Maps; another type than "Other" needs no typed type
  .transform(v => ({ ...v, googleMapsLink: v.onGoogleMaps ? v.googleMapsLink ?? null : null, businessTypeOther: v.businessType === 'Other' ? v.businessTypeOther ?? null : null }));
export type AiWebsiteOnboardingInput = z.infer<typeof aiWebsiteOnboardingSchema>;
/** What a form sends (before the schema trims and normalises it). */
export type AiWebsiteOnboardingBody = z.input<typeof aiWebsiteOnboardingSchema>;

export const leadCreateSchema = z
  .object({ ...leadFields, services: serviceCodes.min(1, 'Select at least one service.'), ownerId: uuidSchema.optional(), subscriptions: leadSubscriptionsSchema.optional(), aiWebsiteOnboarding: aiWebsiteOnboardingSchema.optional() })
  .strict();
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;

export const leadUpdateSchema = z
  .object(leadFields)
  .partial()
  .extend({
    services: serviceCodes.min(1, 'Select at least one service.').optional(),
    subscriptions: leadSubscriptionsSchema.optional(),
    activityNote: optionalText(500),
    aiWebsiteOnboarding: aiWebsiteOnboardingSchema.optional()
  })
  .strict()
  .refine(v => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>;

/** A comma-separated list in a query string (?tags=a,b), also accepted as an array; empty entries dropped; at most `max`. */
const csvOf = <T extends z.ZodTypeAny>(item: T, max = 50) =>
  z.preprocess(v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : v), z.array(z.string().trim()).transform(a => a.filter(Boolean)).pipe(z.array(item).max(max)));
export const pipelineListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  stage: z.enum(PIPELINE_STAGES),
  search: trimmed(100).optional(),
  service: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).optional(),
  source: trimmed(60).optional(),
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  /** Leads with this tag (migration 20270308000100). */
  leadTagId: uuidSchema.optional(),
  /** (20270322000100) Leads with ANY of these tags (OR), by tag id; retired tags included (history). */
  leadTagIds: csvOf(uuidSchema).optional(),
  /** (20270322000100) "Counts as": leads whose tag counts as ANY of these stages. */
  leadStatuses: csvOf(z.enum(LEAD_STATUSES), 4).optional(),
  /** (20270322000100) The lead's original Crocodial status (lower case, as Crocodial sends it); ANY of these. */
  crocStatuses: csvOf(z.string().min(1).max(80)).optional(),
  /** (20270322000100) Created between these India days (both included). */
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  /** (20270402000100) Leads carried by this Crocodial Admin account (connection) / owned by a Crocodial user of this branch of it. */
  crocConnectionId: uuidSchema.optional(),
  crocBranchId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  /** (20270322000100) One team's leads (the RLS still decides whether the caller may see them). */
  teamId: uuidSchema.optional(),
  /** Follow-up window computed by the client in the user's timezone. */
  followUpFrom: datetime.optional(),
  followUpTo: datetime.optional(),
  noFollowUp: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  payment: z.enum(PAYMENT_FILTERS).optional(),
  /** Leads tabs: with Accounts for payment confirmation / returned by Accounts. */
  accounts: z.enum(['WITH_ACCOUNTS', 'RETURNED']).optional(),
  onboarding: z.enum(ONBOARDING_FILTERS).optional(),
  /** Technical Consultant queue: customers sent to support (or sent back and waiting for sales). */
  review: z.enum(REVIEW_FILTERS).optional(),
  /** Hand-over stage (Department Head / Team Lead / Team Member inboxes). */
  handover: z.enum(HANDOVER_STAGES).optional(),
  /** Only customers handed to the caller as Team Lead / as Team Member. */
  handoverMine: z.enum(['TEAM_LEAD', 'TEAM_MEMBER']).optional(),
  forwarded: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  /** Technical Consultant Customers panel: sent to them, not yet sent for onboarding or to Add-ons. */
  intake: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  /** Technical Consultant Add-ons Services section: customers sent to Add-ons. */
  addons: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  /** Super Admin / Department Head: every team of this division in the department (the sub-department), and optionally one owner. */
  departmentId: uuidSchema.optional(),
  division: z.enum(TEAM_DIVISIONS).optional(),
  ownerId: uuidSchema.optional(),
  /** Only records owned by the caller (e.g. a support member's own pipeline). */
  mine: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  sort: z.enum(['newest', 'oldest', 'followUp', 'dueDate', 'amount', 'name', 'updated', 'tagOrder', 'tagName', 'owner', 'lastCall']).default('newest')
});
export type PipelineListQuery = z.infer<typeof pipelineListQuerySchema>;
/** (20270322000100) the tags to count, with the same filters as the list (the tag filters themselves are ignored) */
export const pipelineTagCountsQuerySchema = pipelineListQuerySchema.omit({ leadTagId: true, leadTagIds: true, page: true, pageSize: true }).extend({ countTags: csvOf(uuidSchema, 60) });

export const divisionOverviewQuerySchema = z.object({
  departmentId: uuidSchema,
  division: z.enum(TEAM_DIVISIONS)
});
export type DivisionOverviewQuery = z.infer<typeof divisionOverviewQuerySchema>;

export const moveToPotentialSchema = z
  .object({
    dealAmount: z.coerce.number().positive('Enter the deal amount.').int('Enter the deal amount in whole rupees (no paise).').max(1e12),
    paymentDueDate: isoDate
  })
  .strict();

export const recordPaymentSchema = z
  .object({
    amount: z.coerce.number().positive('Enter the amount received.').int('Enter the amount received in whole rupees (no paise).').max(1e12),
    method: z.enum(PAYMENT_METHODS).optional()
  })
  .strict();

export const onboardingUpdateSchema = z.object({ targetHandoverDate: isoDate.nullable() }).strict();

/** File types the private document bucket accepts (checked again by content on the server). */
export const UPLOAD_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4'
] as const;
export type UploadMimeType = (typeof UPLOAD_MIME_TYPES)[number];

export const checklistSaveSchema = z.object({ value: z.string().trim().min(1, 'Enter a value.').max(4000) }).strict();
export const checklistReviewSchema = z
  .object({
    decision: z.enum(['VERIFIED', 'REJECTED']),
    note: z.string().trim().max(1000).optional().nullable()
  })
  .strict()
  .refine(v => v.decision === 'VERIFIED' || !!v.note, { message: 'Tell the sales team what needs fixing.', path: ['note'] });
export const backOutSchema = z.object({ reason: z.string().trim().max(500).optional().nullable() }).strict();
export const returnToSalesSchema = z.object({ note: z.string().trim().max(1000).optional().nullable() }).strict();
export const checklistItemCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown item.');

export const documentUploadSchema = z
  .object({
    documentType: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown document type.'),
    fileName: trimmed(255).min(1),
    mimeType: z.enum(UPLOAD_MIME_TYPES, { errorMap: () => ({ message: 'This file type is not accepted.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(CUSTOMER_DOCUMENT_MAX_BYTES, `File size exceeds the ${CUSTOMER_DOCUMENT_MAX_LABEL} limit.`)
  })
  .strict();

export const consultantWebsiteSchema = z
  .object({
    url: z.string().superRefine((v, ctx) => {
      const r = normalizeWebsite(v);
      if (r.error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.error });
    })
  })
  .strict()
  .transform(b => ({ url: normalizeWebsite(b.url).url as string }));

export const clientAccountSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254),
    password: z.string().min(10, 'The password must be at least 10 characters.').max(72)
  })
  .strict();

export const accountsQuerySchema = z
  .object({
    status: z.enum(['PENDING', 'CONFIRMED']).default('PENDING'),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  });
export const consultantContractSchema = z.object({ signed: z.boolean() }).strict();
export const consultantAddonsRequiredSchema = z.object({ required: z.boolean() }).strict();
export const consultantNoteSchema = z
  .object({ body: z.string().trim().min(1, 'Write the note first.').max(4000, 'Keep the note under 4000 characters.'), serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).nullish() })
  .strict();
export const consultantNoteUpdateSchema = z.object({ body: z.string().trim().min(1, 'Write the note first.').max(4000, 'Keep the note under 4000 characters.') }).strict();
export const consultantDetailsSchema = z
  .object({
    name: trimmed(200).min(2, 'Enter the customer\'s name.'),
    company: trimmed(200).optional().nullable(),
    phone: z.preprocess(v => (v === '' ? null : v), mobileSchema.nullable().optional()),
    email: trimmed(254).optional().nullable(),
    /** updated_at the form was loaded with: a save from a stale form is refused. */
    expectedUpdatedAt: z.string().max(40).optional().nullable()
  })
  .strict();
export const handoverNoteSchema = z.object({ note: z.string().trim().max(1000).optional().nullable() }).strict();
export const passToTeamLeadSchema = z.object({ teamLeadId: uuidSchema, note: z.string().trim().max(1000).optional().nullable() }).strict();
export const assignToMemberSchema = z.object({ memberId: uuidSchema, note: z.string().trim().max(1000).optional().nullable() }).strict();


// ---------------------------------------------------------------------------
// Conversations, Sales → Accounts payments, Part Payments
// ---------------------------------------------------------------------------
export const conversationSchema = z.object({ note: trimmed(5000).min(1, 'Write what was discussed.') }).strict();

const wholeRupees = (message: string) => z.coerce.number().positive(message).int('Enter the amount in whole rupees (no paise).').max(1e12);

/**
 * Creating the login takes no e-mail: it is the one on the customer record. The only choice is HOW the client gets in:
 * LINK (an e-mailed one-time set-password link, the default) or TEMPORARY (a server-made temporary password in the e-mail; the client
 * must choose their own at the first sign-in). The password itself is never part of a request.
 */
export const accountsClientLoginSchema = z.object({ method: z.enum(['LINK', 'TEMPORARY']).default('LINK') }).strict();
/** The client's own new password (forced change after a temporary one, or after the recovery link). The same rules as the set-password page. */
export const clientNewPasswordSchema = z
  .object({ password: z.string().min(10, 'Use at least 10 characters.').max(72, 'Use at most 72 characters.') })
  .strict();
/**
 * Meta Verifier: the password they set on the customer's WhatsApp panel, to be e-mailed to the customer. `requestId` is made by the screen
 * once per click-intent, so a retried request is not sent twice. The password is encrypted by the API before it reaches the database.
 */
export const panelCredentialsSchema = z
  .object({ password: z.string().min(8, 'Use at least 8 characters.').max(128, 'Use at most 128 characters.'), requestId: uuidSchema })
  .strict();
/** Accounts' client-login queue. The login's e-mail is never part of a request: it is the one on the customer record. */
export const provisioningQuerySchema = z.object({
  status: z.enum(['ALL', 'NOT_STARTED', 'PENDING', 'FAILED', 'CREATED']).default('ALL'),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
/** Accounts corrects a wrong or missing e-mail on the customer record before a login is made (audited). */
export const customerEmailCorrectionSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254),
    reason: z.string().trim().min(3, 'Give the reason for changing the e-mail.').max(300)
  })
  .strict();
export const sendToDeliverySchema = z.object({ note: optionalText(1000) }).strict();
export const deliveryQueueQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const serviceJourneySchema = z
  .object({ requiresTechnicalConsultant: z.boolean(), deliveryDepartmentId: uuidSchema.nullable().optional() })
  .strict()
  .refine(v => v.requiresTechnicalConsultant || !!v.deliveryDepartmentId, { path: ['deliveryDepartmentId'], message: 'Choose the department that delivers this service.' });

export const AGREEMENT_TAX_BASES = ['INCLUSIVE', 'EXCLUSIVE'] as const;
export const sendToAccountsSchema = z
  .object({
    amount: wholeRupees('Enter the agreed amount.'),
    note: optionalText(1000),
    /** Ignored: Sales no longer decides about GST (Accounts adds it, line by line, on the invoice). Kept so older callers still work. */
    taxBasis: z.enum(AGREEMENT_TAX_BASES, { errorMap: () => ({ message: 'Say whether the agreed amount includes or excludes GST.' }) }).default('EXCLUSIVE')
  })
  .strict();
export const agreementBasisSchema = z
  .object({
    basis: z.enum(AGREEMENT_TAX_BASES, { errorMap: () => ({ message: 'Say whether the agreed amount includes or excludes GST.' }) }),
    reason: z.string().trim().min(5, 'Say why the agreement is being changed (at least 5 characters).').max(500)
  })
  .strict();

const paymentFields = {
  type: z.enum(PAYMENT_TYPES, { errorMap: () => ({ message: 'Choose part payment or full payment.' }) }),
  /** The money actually received, in whole rupees. It is checked against the total payable including GST; GST is chosen for the order, never on a payment. */
  amount: wholeRupees('Enter the amount received.'),
  method: z.enum(PAYMENT_METHODS, { errorMap: () => ({ message: 'Select the payment method.' }) }),
  reference: optionalText(120),
  paidAt: z.preprocess(v => (v === '' ? null : v), datetime.nullable().optional()),
  note: optionalText(1000)
};
export const accountsRecordPaymentSchema = z
  .object({ ...paymentFields, verify: z.boolean().default(false), invoice: z.boolean().default(true) })
  .strict()
  .refine(v => ['CASH', 'OTHER'].includes(v.method) || !!v.reference, { message: 'Enter the transaction / reference number.', path: ['reference'] });
export const accountsUpdatePaymentSchema = z.object(paymentFields).strict();
/** The GST rate of the order (one of the configured rates; the database checks the list). */
export const orderGstSchema = z.object({ rate: z.coerce.number({ invalid_type_error: 'Choose the GST rate.' }).min(0, 'Choose the GST rate.').max(28, 'Choose the GST rate.') }).strict();
/** `invoice`: also make and send the paid invoice of the payment (the default). */
export const paymentDecisionSchema = z.object({ note: optionalText(500), invoice: z.boolean().default(true) }).strict();
export const paymentReasonSchema = z.object({ reason: trimmed(500).min(1, 'Give the reason.') }).strict();
export const accountsConfirmReturnSchema = z.object({ note: optionalText(1000) }).strict();
/** Accounts must say why the customer goes back to Sales (the database checks it again). */
export const accountsBackOffSchema = z.object({ reason: z.string().trim().min(1, 'Tell Sales why the customer is returned (what is wrong with the payment or its proof).').max(1000) }).strict();
export const assignPaymentOwnerSchema = z.object({ ownerId: uuidSchema.nullable() }).strict();
export const paymentFollowUpSchema = z
  .object({
    outcome: z.enum(FOLLOWUP_OUTCOMES, { errorMap: () => ({ message: 'Choose the outcome of the follow-up.' }) }),
    note: trimmed(2000).min(1, 'Write a note about the follow-up.'),
    nextFollowUpAt: z.preprocess(v => (v === '' ? null : v), datetime.nullable().optional())
  })
  .strict();

export const paymentRequestsQuerySchema = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'RETURNED']).default('PENDING'),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

export const partPaymentsQuerySchema = z.object({
  status: z.enum(['PARTIAL', 'PAID', 'RETURNED', 'ALL']).default('PARTIAL'),
  search: z.string().trim().max(100).optional(),
  salesperson: uuidSchema.optional(),
  accountsOwner: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  followUp: z.enum(['FOLLOW_UP_REQUIRED', 'CONTACTED', 'AWAITING_PAYMENT', 'FULLY_PAID']).optional(),
  sort: z.enum(['recent', 'balance', 'name', 'followUp']).default('recent'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** Super Admin / Department Head: one sub-department (department + team division). */
  departmentId: uuidSchema.optional(),
  division: z.enum(TEAM_DIVISIONS).optional()
});
export type PartPaymentsQuery = z.infer<typeof partPaymentsQuerySchema>;

// ---------------------------------------------------------------------------
// Accounts finance
// ---------------------------------------------------------------------------
const money2 = z.coerce.number().positive('Enter the amount.').max(1e12).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Use at most 2 decimal places.');

export const expenseAllocationSchema = z.object({ departmentId: uuidSchema, amount: money2 }).strict();
export const expenseSchema = z
  .object({
    date: isoDate,
    description: trimmed(300).min(1, 'Describe the expense.'),
    /** The older way: one department (or none = company-wide). Not together with `allocations`. */
    departmentId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    category: trimmed(80).min(1, 'Enter the category.'),
    amount: money2,
    status: z.enum(['PAID', 'PENDING']).default('PAID'),
    notes: optionalText(1000),
    /** One expense, several departments: who bears how much. The parts must add up to `amount` (checked here and again by the database). No rows = company-wide. */
    allocations: z.array(expenseAllocationSchema).max(30, 'At most 30 department rows.').optional(),
    /** One per click of "Add expense": a retry with the same id returns the same expense. */
    requestId: uuidSchema.optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.allocations || v.allocations.length === 0) return;
    if (v.departmentId) ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'Send one department or a list of department amounts, not both.' });
    if (new Set(v.allocations.map(a => a.departmentId)).size !== v.allocations.length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'Each department can appear only once.' });
    }
    // exact: in paise, so 33.33 + 33.33 + 33.34 is 100.00 and nothing is lost to floating point
    const sum = v.allocations.reduce((a, r) => a + Math.round(r.amount * 100), 0);
    if (sum !== Math.round(v.amount * 100)) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'The department amounts must add up to the expense amount.' });
    }
  });
export type ExpenseInput = z.infer<typeof expenseSchema>;

export const financeSummaryQuerySchema = z.object({ departmentId: uuidSchema.optional(), from: isoDate.optional(), to: isoDate.optional() });
// (20270504000100) Department and Sales / Support summary of income and expenses
export const divisionSummaryQuerySchema = z.object({
  departmentId: uuidSchema.optional(),
  division: z.enum(['SALES', 'SUPPORT', 'UNCLASSIFIED'], { errorMap: () => ({ message: 'Choose Sales, Support or Not classified.' }) }).optional(),
  from: isoDate.optional(),
  to: isoDate.optional()
});
export const incomeQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  departmentId: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const expensesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  departmentId: uuidSchema.optional(),
  companyWide: booleanParam.optional(),
  category: z.string().trim().max(80).optional(),
  status: z.enum(['PAID', 'PENDING']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const customerRevenueQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  serviceCode: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown service.').optional(),
  departmentId: uuidSchema.optional(),
  sort: z.enum(['PURCHASED', 'INVOICED', 'COLLECTED', 'PENDING', 'OUTSTANDING', 'ORDERS', 'NAME']).default('PURCHASED'),
  dir: z.enum(['ASC', 'DESC']).default('DESC'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
});
export const financeMailQuerySchema = z.object({
  status: z.enum(['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'NO_RECIPIENT', 'CANCELLED']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
});
export const trendQuerySchema = z.object({ months: z.coerce.number().int().min(1).max(36).default(12) });
export const expenseImportSchema = z
  .object({
    source: z.enum(['GOOGLE_SHEET', 'IMPORT']).default('IMPORT'),
    rows: z
      .array(
        z
          .object({
            externalId: trimmed(200).min(1),
            date: isoDate,
            description: trimmed(300).min(1),
            departmentSlug: trimmed(80).optional().nullable(),
            category: trimmed(80).min(1),
            amount: money2,
            status: z.enum(['PAID', 'PENDING']).optional(),
            notes: optionalText(1000)
          })
          .strict()
      )
      .min(1)
      .max(1000)
  })
  .strict();


// ---------------------------------------------------------------------------
// Add-on requests and invoices
// ---------------------------------------------------------------------------
const amount2 = (msg: string) =>
  z.coerce.number().min(0, msg).max(1e8, msg).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Use at most 2 decimal places.');
export const pricedLineSchema = z
  .object({
    serviceCode: z.preprocess(v => (v === '' ? null : v), z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).nullable().optional()),
    name: trimmed(120).optional(),
    quantity: z.coerce.number().int('Use a whole number.').min(1, 'At least 1.').max(1000).default(1),
    unitPrice: amount2('Enter the agreed price.'),
    discount: amount2('Enter the discount.').default(0),
    taxPercent: z.coerce.number().min(0, 'Tax is 0 to 100 %.').max(100, 'Tax is 0 to 100 %.').default(0)
  })
  .strict()
  .refine(l => !!l.serviceCode || (l.name ?? '').length >= 2, { message: 'Choose a service or type its name.', path: ['name'] });
export type PricedLineInput = z.infer<typeof pricedLineSchema>;
const pricedLines = z.array(pricedLineSchema).min(1, 'Add at least one service.').max(30, 'Add at most 30 lines.');

export const addonRequestSaveSchema = z
  .object({
    items: pricedLines,
    notes: optionalText(2000),
    submit: z.boolean().optional(),
    expectedVersion: z.number().int().positive().optional()
  })
  .strict();
export type AddonRequestSaveInput = z.infer<typeof addonRequestSaveSchema>;

export const addonDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT', 'CHANGES']),
    note: optionalText(1000),
    expectedVersion: z.number().int().positive().optional()
  })
  .strict()
  .refine(d => d.decision === 'APPROVE' || !!(d.note && d.note.trim()), { message: 'Give the reason, so the consultant knows what to do.', path: ['note'] });

export const addonPaymentSchema = z
  .object({
    amount: money2,
    method: z.enum(PAYMENT_METHODS, { errorMap: () => ({ message: 'Select the payment method.' }) }),
    reference: optionalText(120),
    paidAt: z.string().datetime({ offset: true }).optional().nullable(),
    note: optionalText(1000),
    verify: z.boolean().optional()
  })
  .strict();

export const addonPaymentDecisionSchema = z
  .object({ decision: z.enum(['VERIFY', 'REJECT']), reason: optionalText(500) })
  .strict()
  .refine(d => d.decision === 'VERIFY' || !!(d.reason && d.reason.trim()), { message: 'Give the reason for rejecting this payment.', path: ['reason'] });

export const noteBodySchema = z.object({ note: optionalText(1000) }).strict();

/** The PDF of an uploaded invoice: PDF only, at most 500 KB (the database and the bucket check it again). */
const invoicePdfFields = {
  fileName: trimmed(255).min(1, 'Choose the invoice PDF.'),
  mimeType: z.literal('application/pdf', { errorMap: () => ({ message: 'Only PDF files are accepted for invoices.' }) }),
  sizeBytes: z.coerce
    .number({ invalid_type_error: 'The file size is missing.' })
    .int()
    .positive('This file is empty.')
    .max(INVOICE_PDF_MAX_BYTES, `File size exceeds the ${INVOICE_PDF_MAX_LABEL} limit. Please upload a smaller PDF.`)
};
/** Optional: the accountant only chooses the PDF, a blank number is numbered by the database. */
const invoiceNumber = z
  .string()
  .trim()
  .max(60, 'The invoice number is too long.')
  .regex(/^([A-Za-z0-9][A-Za-z0-9 ./#_-]*)?$/, 'The invoice number can use letters, numbers, spaces and - / . # _')
  .optional()
  .nullable();
export const invoiceUploadSchema = z
  .object({
    customerId: uuidSchema,
    invoiceNumber,
    issueDate: isoDate.optional().nullable(),
    dueDate: isoDate.optional().nullable(),
    amount: z.coerce.number().min(0).max(9999999999.99).refine(n => Math.round(n * 100) / 100 === n, 'Use at most 2 decimals.').optional().nullable(),
    reference: optionalText(120),
    note: optionalText(1000),
    ...invoicePdfFields
  })
  .strict();
export const addonInvoiceUploadSchema = z
  .object({
    invoiceNumber,
    issueDate: isoDate.optional().nullable(),
    dueDate: isoDate.optional().nullable(),
    reference: optionalText(120),
    note: optionalText(1000),
    ...invoicePdfFields
  })
  .strict();
export const invoiceReplaceSchema = z.object({ ...invoicePdfFields }).strict();
export const invoiceDetailsSchema = z
  .object({
    issueDate: isoDate.optional().nullable(),
    dueDate: isoDate.optional().nullable(),
    amount: z.coerce.number().min(0).max(9999999999.99).refine(n => Math.round(n * 100) / 100 === n, 'Use at most 2 decimals.').optional().nullable(),
    reference: optionalText(120),
    note: optionalText(1000)
  })
  .strict();
export const invoiceStatusSchema = z.object({ status: z.enum(['Paid', 'Pending']) }).strict();

// ---------------------------------------------------------------------------
// Generated invoices (the Accounts invoice builder). Only what the person types is accepted: no total, GST amount or
// amount in words - the database recalculates every figure. Unknown fields are refused, not ignored.
// ---------------------------------------------------------------------------
/** Rupees typed as a number or text; kept as an exact decimal string for the database (up to 2 decimals, more than zero). */
const moneyField = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v, ctx) => {
      const p = toPaise(v);
      if (p === null || p <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Enter ${label} in rupees (more than zero, up to 2 decimals).` });
        return z.NEVER;
      }
      return paiseToDecimal(p);
    });
const taxRateField = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const bp = toRateBp(v);
  if (bp === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose the GST rate for the line (a percentage from 0 to 100; 0 when there is no GST).' });
    return z.NEVER;
  }
  return bp / 100;
});
export const invoiceLineSchema = z
  .object({
    serviceCode: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown service.').nullable().optional()),
    particulars: z.string().trim().min(2, 'Enter the particulars (the service description).').max(500, 'Keep the particulars under 500 characters.'),
    hsnSac: z.string().trim().regex(/^[0-9]{4,8}$/, 'The HSN/SAC code is 4 to 8 digits.').default('998313'),
    taxRate: taxRateField,
    quantity: z.string().trim().min(1, 'Enter the quantity (for example 1 Nos, 1 Year or 30K Msg).').max(30, 'Keep the quantity under 30 characters.'),
    baseAmount: moneyField('the invoice amount')
  })
  .strict();
export const generatedInvoiceIssueSchema = z
  .object({
    /** One per click of "Generate & Send Invoice": a retry with the same id returns the same invoice. */
    requestId: uuidSchema,
    customerId: uuidSchema,
    purpose: z.enum(INVOICE_PURPOSES),
    addonRequestId: uuidSchema.nullable().optional(),
    /** Always empty: the number is assigned by the database when the invoice is issued (GST/26-27/001 or Amuwa/26-27/001). A typed number is refused there. */
    invoiceNumber: z.preprocess(
      v => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(60).nullable().optional()
    ),
    invoiceDate: isoDate,
    orderNumber: z.string().trim().min(1).max(60).default('Verbal'),
    customer: z
      .object({
        name: z.string().trim().max(200).default(''),
        businessName: optionalText(200),
        address: z.string().trim().min(1, 'Enter the business address.').max(500, 'Keep the address under 500 characters.'),
        contactPerson: optionalText(200),
        contactNumber: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), phoneSchema.nullable().optional()),
        gstin: z.preprocess(
          v => (typeof v === 'string' ? normalizeGstin(v) || null : v),
          z.string().nullable().optional().refine(v => !v || isValidGstinFormat(v), 'The GSTIN is not valid. Check it against the customer\'s GST certificate.')
        ),
        stateCode: z.string().trim().regex(/^[0-9]{2}$/, 'Choose the customer\'s state.')
      })
      .strict(),
    taxTreatment: z.enum(TAX_TREATMENTS),
    taxOverrideReason: optionalText(300),
    acknowledgeStateMismatch: z.boolean().default(false),
    reverseCharge: z.boolean().default(false),
    terms: z.string().trim().max(2000).default('100% Payment Against supply.'),
    lines: z.array(invoiceLineSchema).min(1, 'Add at least one service line.').max(MAX_LINES, `An invoice can have at most ${MAX_LINES} lines.`)
  })
  .strict()
  .refine(v => !!(v.customer.name || v.customer.businessName), { path: ['customer', 'name'], message: 'Enter the customer or business name.' })
  .refine(v => v.purpose !== 'ADDON' || !!v.addonRequestId, { path: ['addonRequestId'], message: 'Choose the add-on request.' });
export type GeneratedInvoiceIssueInput = z.infer<typeof generatedInvoiceIssueSchema>;
export const invoicePrefillQuerySchema = z.object({ purpose: z.enum(INVOICE_PURPOSES).default('SERVICES'), addonRequestId: uuidSchema.optional() });
export const invoiceConfirmPaymentSchema = z
  .object({
    /** Needed only when a payment is recorded on the invoice itself; otherwise the verified payments on record decide. */
    method: z.preprocess(v => (v === '' ? null : v), z.enum(PAYMENT_METHODS, { errorMap: () => ({ message: 'Choose how the payment was received.' }) }).nullable().optional()),
    reference: optionalText(120),
    note: optionalText(1000),
    paidOn: isoDate.nullable().optional(),
    /** Rupees received now (up to 2 decimals); blank: the whole remaining balance. */
    amount: z.preprocess(
      v => (v === '' || v === null ? undefined : v),
      z.union([z.string(), z.number()]).optional().transform((v, ctx) => {
        if (v === undefined) return undefined;
        const paise = toPaise(v);
        if (paise === null || paise <= 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter the amount received in rupees (more than zero, up to 2 decimals).' });
          return z.NEVER;
        }
        return paiseToDecimal(paise);
      })
    ),
    /** One per click: a retry with the same id records the payment once. */
    requestId: uuidSchema.optional()
  })
  .strict();
export const invoiceDeliverSchema = z.object({ stage: z.enum(INVOICE_STAGES) }).strict();
/** "Generate invoice" on a payment: the billing details the customer record lacks (address, state ...) typed by Accounts with the click. Nothing else rides along. */
export const paymentInvoiceInputSchema = z
  .object({
    customer: z
      .object({
        name: z.string().trim().max(200).optional(),
        businessName: z.string().trim().max(200).optional(),
        address: z.string().trim().max(500, 'Keep the address under 500 characters.').optional(),
        contactPerson: z.string().trim().max(200).optional(),
        contactNumber: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v), phoneSchema.optional()),
        gstin: z.preprocess(
          v => (typeof v === 'string' ? normalizeGstin(v) || undefined : v),
          z.string().optional().refine(v => !v || isValidGstinFormat(v), 'The GSTIN is not valid. Check it against the customer\'s GST certificate.')
        ),
        stateCode: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().regex(/^[0-9]{2}$/, 'Choose the customer\'s state.').optional())
      })
      .strict()
      .optional()
  })
  .strict();
/** "Create Invoice" from the recorded payments: one or several verified payments of one customer on ONE invoice (the database checks every one of them again). */
export const paymentsInvoiceInputSchema = paymentInvoiceInputSchema.extend({
  paymentIds: z.array(uuidSchema, { required_error: 'Select the payment (or payments) this invoice is for.' }).min(1, 'Select the payment (or payments) this invoice is for.').max(20, 'Select at most 20 payments for one invoice.')
});
/** Cancelling a wrongly made invoice of the agreed services: a reason is always given (the database checks it again). */
export const invoiceCancelSchema = z.object({ reason: trimmed(500).min(5, 'Give the reason for cancelling this invoice (at least 5 characters).') }).strict();
export const invoiceWhatsAppRequestSchema = z.object({ resend: z.boolean().default(false) }).strict();
export const invoiceWhatsAppSettingsSchema = z
  .object({
    enabled: z.boolean(),
    autoSend: z.boolean(),
    templateName: z.string().trim().max(255).nullable().optional(),
    templateLanguage: z.string().trim().max(10).optional(),
    templateApproved: z.boolean()
  })
  .strict();
/** The lead welcome WhatsApp (docs/LEAD_WHATSAPP.md): which CRM value fills each of the template's variables, in order. */
export const LEAD_WHATSAPP_VARIABLES = ['LEAD_NAME', 'LEAD_COMPANY', 'SALES_PERSON_NAME', 'SALES_PERSON_PHONE'] as const;
export const leadWhatsAppSettingsSchema = z
  .object({
    enabled: z.boolean(),
    templateName: z.string().trim().max(255).nullable().optional(),
    templateLanguage: z.string().trim().max(10).optional(),
    templateApproved: z.boolean(),
    variables: z.array(z.enum(LEAD_WHATSAPP_VARIABLES)).max(10, 'At most 10 template variables.')
  })
  .strict();
export const invoiceFileQuerySchema = z.object({ stage: z.enum(INVOICE_STAGES), action: z.enum(['view', 'download']).default('view') });

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
};
export const addonRequestsQuerySchema = z.object({
  status: z.enum(ADDON_REQUEST_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  consultant: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  ...pageQuery
});
export const invoicesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  kind: z.enum(['MANUAL', 'SERVICE', 'ADDON', 'UPLOADED', 'GENERATED']).optional(),
  status: z.enum(['Paid', 'Pending', 'Overdue']).optional(),
  ...pageQuery
});
export const invoiceCustomersQuerySchema = z.object({ search: z.string().trim().max(100).optional() });

// ---------------------------------------------------------------------------
// Client dashboard
// ---------------------------------------------------------------------------
const serviceCodeSchema = z.string().trim().regex(/^[A-Z0-9_]{2,60}$/, 'Choose a service.');
const clientNote = z.string().trim().max(1000, 'Keep the note under 1000 characters.').optional().nullable().transform(v => v || null);

export const clientServiceRequestSchema = z.object({ serviceCode: serviceCodeSchema, note: clientNote }).strict();
export const clientPlanRequestSchema = z.object({ planId: uuidSchema, note: clientNote }).strict();
/** Files already uploaded for this message (see ticketUploadSchema); the database re-checks every one. */
export const ticketAttachmentIdsSchema = z.array(uuidSchema).max(5, 'You can attach up to 5 files at a time.').default([]);
export const clientTicketCreateSchema = z
  .object({
    subject: z.string().trim().min(3, 'Enter a subject (at least 3 characters).').max(200, 'The subject is too long.'),
    description: z.string().trim().min(5, 'Describe the problem (at least 5 characters).').max(4000, 'The description is too long.'),
    category: z.enum(['GENERAL', 'BILLING', 'TECHNICAL', 'ONBOARDING', 'COMPLAINT', 'SERVICE_REQUEST', 'OTHER']).default('GENERAL'),
    serviceCode: serviceCodeSchema.optional().nullable().transform(v => v || null),
    attachmentIds: ticketAttachmentIdsSchema
  })
  .strict();
export const clientTicketReplySchema = z.object({ message: z.string().trim().min(1, 'Write your reply.').max(4000, 'The reply is too long.') }).strict();
/** A chat message in a ticket. clientMsgId makes a retry / double click store the message once. */
export const clientTicketMessageSchema = z
  .object({
    message: z.string().trim().min(1, 'Write your message.').max(4000, 'The message is too long.'),
    clientMsgId: uuidSchema.optional().nullable().transform(v => v || null),
    attachmentIds: ticketAttachmentIdsSchema
  })
  .strict();
export const clientNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0)
});
export const clientMarkReadSchema = z.object({ ids: z.array(uuidSchema).min(1).max(100).optional() }).strict();
export const clientDismissSchema = z.object({ occurrence: z.string().trim().max(20).optional() }).strict();
export const clientFileQuerySchema = z.object({ action: z.enum(['view', 'download']).default('view') });

export const serviceRequestDecisionSchema = z
  .object({ decision: z.enum(['IN_REVIEW', 'REJECTED']), note: z.string().trim().max(1000).optional().nullable().transform(v => v || null) })
  .strict();
export const planSaveSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,40}$/, 'The code can use letters, numbers and _ (2 to 40 characters).').optional(),
    name: z.string().trim().min(2, 'Enter the plan name.').max(120),
    description: z.string().trim().max(1000).optional().nullable().transform(v => v || null),
    monthlyPrice: z.number().min(0, 'Enter the monthly price.').max(10_000_000),
    features: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    services: z.array(serviceCodeSchema).max(30).default([]),
    isActive: z.boolean().default(true)
  })
  .strict();
export const planRequestDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT', 'ACTIVATE']),
    note: z.string().trim().max(1000).optional().nullable().transform(v => v || null),
    paymentConfirmed: z.boolean().default(false),
    renewsOn: isoDate.optional().nullable().transform(v => v || null)
  })
  .strict();

// ---------------------------------------------------------------------------
// HR: attendance and leave
// ---------------------------------------------------------------------------
export const attendanceQuerySchema = z.object({ date: isoDate.optional() }).strict();
export const manualPunchSchema = z
  .object({ profileId: uuidSchema, kind: z.enum(['RM', 'BIOMETRIC']), at: z.string().datetime({ offset: true, message: 'Enter a valid time.' }) })
  .strict();
/** A punch from the biometric device gateway. */
export const biometricPunchSchema = z
  .object({ email: emailSchema, punchedAt: z.string().datetime({ offset: true, message: 'punchedAt must be an ISO date-time with an offset.' }) })
  .strict();

// ---- Business Associate research from n8n (server/ba/n8nResearch.ts): the callback n8n sends when a research job ends
export const n8nResearchCallbackSchema = z
  .object({
    crmJobId: uuidSchema,
    ok: z.boolean(),
    report: z.record(z.unknown()).optional(),
    error: z.string().max(500).optional(),
    job: z.object({ businessName: z.string().max(200), city: z.string().max(200), website: z.string().max(300), category: z.string().max(200) }).partial().optional()
  });

export const leaveSubmitSchema = z
  .object({
    leaveType: z.enum(['FULL_DAY', 'HALF_DAY']),
    startDate: isoDate,
    endDate: isoDate.optional(),
    halfDayShift: z.enum(['MORNING', 'AFTERNOON']).optional(),
    reason: trimmed(1000).min(3, 'Enter the reason for the leave.')
  })
  .strict()
  .refine(v => dayNumber(v.startDate) !== null && (!v.endDate || dayNumber(v.endDate) !== null), { message: 'Enter valid dates.', path: ['startDate'] })
  .refine(v => v.leaveType !== 'HALF_DAY' || !!v.halfDayShift, { message: 'Choose the morning or the afternoon for a half day.', path: ['halfDayShift'] })
  .refine(v => !v.endDate || v.endDate >= v.startDate, { message: 'The end date cannot be before the start date.', path: ['endDate'] });
export type LeaveSubmitInput = z.infer<typeof leaveSubmitSchema>;

export const leaveDecisionSchema = z
  .object({ approve: z.boolean(), note: optionalText(1000) })
  .strict()
  .refine(v => v.approve || (!!v.note && v.note.length >= 3), { message: 'Give a reason for rejecting the request.', path: ['note'] });
export const leaveMonthQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM.').optional() }).strict();

// ---- HR e-mail automation ----
export const hrEmailHistoryQuerySchema = z
  .object({
    status: z.enum(['PENDING', 'SENDING', 'RETRY', 'SENT', 'FAILED', 'SKIPPED', 'DRY_RUN']).optional(),
    kind: z.enum(['BIRTHDAY', 'ANNIVERSARY', 'PROBATION_REMINDER_EMPLOYEE', 'PROBATION_REMINDER_HR', 'PROBATION_OVERDUE_HR', 'CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).max(100000).default(0)
  })
  .strict();
export const hrConfirmProbationSchema = z.object({ effectiveDate: isoDate.optional(), note: optionalText(500) }).strict();
export const hrDismissProbationSchema = z.object({ note: z.string().trim().min(3, 'Say why the confirmation is closed.').max(500) }).strict();
export const hrEmployeeDatesSchema = z
  .object({ employeeKey: z.string().trim().min(3).max(80), dateOfBirth: isoDate.optional(), joiningDate: isoDate.optional() })
  .strict()
  .refine(v => !!v.dateOfBirth || !!v.joiningDate, { message: 'Enter a date of birth or a joining date.', path: ['dateOfBirth'] });

// ---- Performance Management ----
const perfPeriod = {
  kind: z.enum(['WEEK', 'MONTH', 'CUSTOM']),
  start: isoDate,
  end: isoDate
};
export const performancePeopleQuerySchema = z.object({ ...perfPeriod, departmentId: uuidSchema.optional() }).strict();
export const performanceReportQuerySchema = z
  .object({
    scope: z.enum(['MEMBER', 'TEAM', 'DEPARTMENT']),
    subjectId: uuidSchema.optional(),
    teamId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    ...perfPeriod
  })
  .strict()
  .refine(v => (v.scope === 'MEMBER' ? !!v.subjectId : v.scope === 'TEAM' ? !!v.teamId : !!v.departmentId), { message: 'Choose who the report is about.', path: ['scope'] });
export const performanceReportBodySchema = performanceReportQuerySchema;

// ---- HR Recruitment ----
const CONFIRMATIONS = ['NOT_STARTED', 'OFFER_PENDING', 'OFFERED', 'CONFIRMED', 'DECLINED', 'ON_HOLD'] as const;
export const recruitmentListQuerySchema = z
  .object({
    search: trimmed(120).optional(),
    positionId: uuidSchema.optional(),
    confirmation: z.enum(CONFIRMATIONS).optional(),
    pending: z.enum(['OPEN', 'OVERDUE', 'NONE']).optional(),
    call: z.enum(['SCHEDULED', 'FOLLOW_UP_OVERDUE', 'NONE']).optional(),
    ownerKey: trimmed(80).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(100000).default(0)
  })
  .strict();
export const recruitmentCandidateSchema = z
  .object({
    name: trimmed(160).min(2, 'Enter the candidate\'s name.'),
    email: emailSchema,
    phone: optionalText(40),
    positionId: uuidSchema.nullable().optional(),
    /** A designation from the employee records that is not a position yet: it becomes one. */
    positionTitle: optionalText(120),
    ownerKey: optionalText(80),
    source: optionalText(80),
    notes: optionalText(2000)
  })
  .strict()
  .refine(v => !!v.positionId || !!v.positionTitle, { message: 'Choose the position the candidate applied for.', path: ['positionId'] });
export const recruitmentPositionSchema = z
  .object({ id: uuidSchema.optional(), title: trimmed(120).min(2, 'Enter the position title.'), departmentId: uuidSchema.nullable().optional(), isOpen: z.boolean().default(true) })
  .strict();
export const recruitmentActionSchema = z
  .object({
    kind: z.enum(['INTERVIEW', 'DOCUMENTS', 'ASSESSMENT', 'BACKGROUND_CHECK', 'REFERENCE_CHECK', 'OTHER']),
    title: trimmed(200).min(2, 'Describe what is pending.'),
    dueDate: isoDate.nullable().optional(),
    assigneeKey: optionalText(80)
  })
  .strict();
export const recruitmentActionCloseSchema = z.object({ done: z.boolean(), note: optionalText(500) }).strict();
export const recruitmentCallScheduleSchema = z.object({ at: z.string().datetime({ offset: true }) }).strict();
export const recruitmentCallRecordSchema = z
  .object({
    callId: uuidSchema.nullable().optional(),
    outcome: z.enum(['ANSWERED', 'NO_ANSWER', 'CALL_BACK', 'NOT_INTERESTED', 'WRONG_NUMBER']),
    note: optionalText(1000),
    followUpDate: isoDate.nullable().optional()
  })
  .strict();
export const recruitmentConfirmationSchema = z
  .object({ status: z.enum(CONFIRMATIONS), date: isoDate.nullable().optional(), note: optionalText(500) })
  .strict();

// ---- HR Training ----
export const trainingProgramSchema = z
  .object({ id: uuidSchema.optional(), name: trimmed(160).min(2, 'Enter the program name.'), description: optionalText(2000), startDate: isoDate, ownerId: uuidSchema.nullable().optional() })
  .strict();
export const trainingDaySchema = z
  .object({
    title: trimmed(160).min(2, 'Enter the title of the day.'),
    topics: z.array(trimmed(200).min(1)).max(30).default([]),
    trainerName: optionalText(160),
    trainerId: uuidSchema.nullable().optional(),
    criteria: z.array(z.object({ name: trimmed(120).min(1, 'Name the criterion.'), max: z.number().positive().max(1000) }).strict()).max(20).default([]),
    passPercent: z.number().int().min(1).max(100).nullable().optional()
  })
  .strict();
export const trainingEnrollSchema = z.object({ employeeKeys: z.array(trimmed(80).min(3)).min(1, 'Choose at least one employee.').max(200) }).strict();
export const trainingReportSchema = z
  .object({
    attendance: z.enum(['PRESENT', 'LATE', 'ABSENT', 'EXCUSED']).nullable().optional(),
    topicsCompleted: z.array(trimmed(200).min(1)).max(30).default([]),
    tasks: z.array(z.object({ title: trimmed(200).min(1), done: z.boolean() }).strict()).max(30).default([]),
    scores: z.array(z.object({ criterion: trimmed(120).min(1), score: z.number().min(0).max(1000) }).strict()).max(20).default([]),
    feedback: optionalText(2000),
    trainerRemarks: optionalText(2000),
    report: optionalText(4000)
  })
  .strict();
export const trainingReviewSchema = z.object({ strengths: optionalText(2000), improvements: optionalText(2000), trainerRemarks: optionalText(2000) }).strict();
export const trainingRecordsQuerySchema = z
  .object({
    search: trimmed(120).optional(),
    status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'INCOMPLETE']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).max(100000).default(0)
  })
  .strict();
export const trainingCancelSchema = z.object({ cancel: z.boolean().default(true) }).strict();

// ---- Client calendar and documents ----
export const clientCalendarQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .strict()
  .refine(v => v.to >= v.from, { message: 'The end date must be on or after the start date.', path: ['to'] });

export const clientDocumentUploadSchema = z
  .object({
    itemCode: checklistItemCodeSchema,
    fileName: trimmed(255).min(1),
    mimeType: z.enum(UPLOAD_MIME_TYPES, { errorMap: () => ({ message: 'This file type is not accepted.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(CUSTOMER_DOCUMENT_MAX_BYTES, `File size exceeds the ${CUSTOMER_DOCUMENT_MAX_LABEL} limit.`)
  })
  .strict();

export const clientDetailSchema = z.object({ itemCode: checklistItemCodeSchema, value: trimmed(4000).min(1, 'Enter a value.') }).strict();

export const clientActivitySchema = z
  .object({
    serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown service.').nullable().optional(),
    date: isoDate,
    kind: z.enum(['CAMPAIGN', 'CALL_CAMPAIGN', 'POST', 'AD', 'SETUP', 'REPORT', 'MEETING', 'OTHER']),
    title: trimmed(160).min(3, 'Enter a title (at least 3 characters).'),
    summary: trimmed(2000).nullable().optional(),
    metrics: z
      .array(z.object({ label: z.string().trim().max(60), value: z.string().trim().max(60) }).strict())
      .max(12, 'Add at most 12 insights.')
      .default([])
  })
  .strict();

const campaignCount = z.number().int('Use whole numbers.').min(0, 'Use numbers of 0 or more.').max(1_000_000_000, 'This number is too large.').nullable();
/** A campaign the support team adds or corrects; the client sees it on Campaigns. */
export const clientCampaignSchema = z
  .object({
    serviceCode: z.string({ required_error: 'Choose a service.' }).regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose a service.'),
    name: trimmed(200).min(1, 'Enter the campaign name.'),
    template: trimmed(200).nullable(),
    sentOn: isoDate,
    audienceType: trimmed(60).nullable(),
    audienceSize: campaignCount,
    sent: campaignCount,
    delivered: campaignCount,
    read: campaignCount,
    replied: campaignCount,
    failed: campaignCount,
    status: trimmed(40).nullable()
  })
  .strict()
  .refine(v => v.sent === null || [v.delivered, v.read, v.replied].every(n => n === null || n <= v.sent!), {
    // failed is not part of sent: the panel counts sent + failed = everyone
    message: 'Delivered, read and replied cannot be more than sent.', path: ['sent']
  });

export const clientDocumentReviewSchema = z
  .object({
    decision: z.enum(['VERIFIED', 'REJECTED']),
    note: trimmed(1000).nullable().optional()
  })
  .strict();

export const clientDocumentQueueQuerySchema = z.object({ status: z.enum(['PENDING', 'REVIEWED']).default('PENDING') });

export const clientActivityCustomersQuerySchema = z.object({ search: trimmed(100).optional() });


// ---------------------------------------------------------------------------
// Business reports (HR / Super Admin)
// ---------------------------------------------------------------------------
const businessFilters = {
  from: isoDate.optional(),
  to: isoDate.optional(),
  departmentId: uuidSchema.optional(),
  division: z.enum(['SALES', 'SUPPORT']).optional(),
  employeeId: uuidSchema.optional(),
  type: z.enum(['INITIAL_SALE', 'ADDON', 'RENEWAL', 'SUBSCRIPTION', 'UNCLASSIFIED']).optional(),
  status: z.enum(['COLLECTED', 'PENDING', 'REFUNDED']).optional()
};
const businessRange = (v: { from?: string; to?: string }) => !v.from || !v.to || v.to >= v.from;
export const businessReportQuerySchema = z.object(businessFilters).refine(businessRange, { message: 'The end date is before the start date.', path: ['to'] });
export type BusinessReportQuery = z.infer<typeof businessReportQuerySchema>;
export const businessTransactionsQuerySchema = z
  .object({
    ...businessFilters,
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .refine(businessRange, { message: 'The end date is before the start date.', path: ['to'] });
export type BusinessTransactionsQuery = z.infer<typeof businessTransactionsQuerySchema>;

export const invoiceBusinessTagSchema = z
  .object({
    kind: z.enum(['RENEWAL', 'ADDON', 'OTHER']),
    serviceCode: z.preprocess(v => (v === '' ? null : v), z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).nullable().optional()),
    invoiceRequestId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    note: optionalText(500)
  })
  .strict();
export type InvoiceBusinessTagInput = z.infer<typeof invoiceBusinessTagSchema>;

export const businessOrdersQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    departmentId: uuidSchema.optional(),
    division: z.enum(['SALES', 'SUPPORT']).optional(),
    employeeId: uuidSchema.optional(),
    type: z.enum(['INITIAL_SALE', 'ADDON', 'RENEWAL']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .refine(v => !v.from || !v.to || v.to >= v.from, { message: 'The end date is before the start date.', path: ['to'] });
export type BusinessOrdersQuery = z.infer<typeof businessOrdersQuerySchema>;

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
export const CHAT_MAX_BODY = 4000;
export const CHAT_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const CHAT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
] as const;

export const chatSendSchema = z
  .object({
    body: z.string().max(CHAT_MAX_BODY, `A message can have at most ${CHAT_MAX_BODY} characters.`).default(''),
    clientMsgId: uuidSchema,
    replyTo: uuidSchema.optional(),
    attachmentIds: z.array(uuidSchema).max(5, 'You can attach up to 5 files to one message.').default([]),
    /** @mentions in a group (migration 20270116000300): the members tagged; the database refuses anyone outside the group. */
    mentions: z.array(uuidSchema).max(50, 'Tag at most 50 people in one message.').default([])
  })
  .strict()
  .refine(v => v.body.trim().length > 0 || v.attachmentIds.length > 0, { message: 'Write a message first.', path: ['body'] });

const base64 = (min: number, max: number) => z.string().min(min).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Not valid base64.');
/** The envelope of an end-to-end encrypted message. The server checks its SHAPE; it cannot read it. */
export const chatE2eeSchema = z
  .object({
    v: z.literal(1),
    sv: z.number().int().min(1).max(1_000_000),
    iv: base64(16, 16),
    ct: base64(8, 90_000),
    wraps: z
      .array(z.object({ to: uuidSchema, kv: z.number().int().min(1).max(1_000_000), enc: base64(88, 88), w: base64(16, 400) }).strict())
      .min(1)
      .max(200)
  })
  .strict();
export const chatSendEncryptedSchema = z
  .object({
    clientMsgId: uuidSchema,
    replyTo: uuidSchema.optional(),
    attachmentIds: z.array(uuidSchema).max(5, 'You can attach up to 5 files to one message.').default([]),
    e2ee: chatE2eeSchema,
    mentions: z.array(uuidSchema).max(50, 'Tag at most 50 people in one message.').default([])
  })
  .strict();

// ---- Chat: Delete Inbox, reactions (migration 20270116000300) ----
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type ChatReactionEmoji = (typeof CHAT_REACTIONS)[number];
/** Add / change (another emoji) / remove (null) my reaction to a message: one per person and message. */
export const chatReactSchema = z.object({ emoji: z.enum(CHAT_REACTIONS, { errorMap: () => ({ message: 'Choose one of the offered reactions.' }) }).nullable() }).strict();
export const chatReactionsQuerySchema = z.object({
  ids: z.string().max(12000).transform(v => v.split(',').map(x => x.trim()).filter(Boolean)).pipe(z.array(uuidSchema).max(300))
}).strict();
/** The Super Admin types this to delete every internal chat (the database checks it again). */
export const CHAT_PURGE_CONFIRMATION = 'DELETE ALL CHATS';
export const chatPurgeSchema = z.object({ confirm: z.literal(CHAT_PURGE_CONFIRMATION, { errorMap: () => ({ message: `Type ${CHAT_PURGE_CONFIRMATION} to confirm.` }) }) }).strict();
const chatKeyBackupBlobSchema = z
  .object({
    v: z.literal(1),
    kdf: z.literal('PBKDF2-SHA256'),
    iter: z.number().int().min(100_000).max(10_000_000),
    salt: base64(16, 64),
    iv: base64(16, 16),
    ct: base64(32, 50_000)
  })
  .strict();
export const chatKeySetupSchema = z.object({ publicKey: base64(88, 88), backup: chatKeyBackupBlobSchema }).strict();
/** The automatic first key (and a new key on a device without the old one): the public key only, no backup and no passphrase. */
export const chatKeyRegisterSchema = z.object({ publicKey: base64(88, 88) }).strict();
export const chatKeyBackupSetSchema = z.object({ backup: chatKeyBackupBlobSchema, version: z.number().int().min(1).max(1_000_000) }).strict();
export const chatKeyLookupQuerySchema = z.object({ profileId: uuidSchema, version: z.coerce.number().int().min(1).max(1_000_000) }).strict();

export const chatMessagesQuerySchema = z
  .object({
    before: z.coerce.number().int().min(0).optional(),
    after: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30)
  })
  .refine(v => v.before === undefined || v.after === undefined, { message: 'Use either "before" or "after", not both.' });
export const chatReadSchema = z.object({ seq: z.coerce.number().int().min(0).optional() }).strict();
/** Offboarding: the colleague who takes the work (optional: without one the items wait in the Reassignment Required queue) and how the account is closed. */
export const offboardSchema = z
  .object({
    replacementId: uuidSchema.nullish(),
    status: z.enum(['SUSPENDED', 'REVOKED']).default('REVOKED'),
    reason: z.string().trim().max(500, 'The reason can have at most 500 characters.').nullish()
  })
  .strict();
export const reassignResolveSchema = z.object({ toId: uuidSchema.nullish() }).strict();
/** The EXTRA departments a Meta Verifier verifies for (the home department is implicit). The database checks who may and that the person is a Meta Verifier. */
export const verifierDepartmentsSchema = z.object({ departmentIds: z.array(uuidSchema).max(40, 'Choose at most 40 departments.') }).strict();
/** Share a client message with the client's own Team Member, Team Lead or Meta Verifier (the database decides who is allowed). */
export const chatEscalateSchema = z
  .object({ messageId: uuidSchema.nullish(), targetId: uuidSchema, note: z.string().trim().max(500, 'The note can have at most 500 characters.').nullish() })
  .strict();
/** Take over or release "currently handling" on a client conversation (information only; the database checks who may). */
export const chatHandlingSchema = z.object({ action: z.enum(['TAKE', 'RELEASE']) }).strict();
export const chatSearchQuerySchema = z.object({ q: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) });
export const chatReviewQuerySchema = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(30) });
export const chatDirectSchema = z.object({ profileId: uuidSchema }).strict();
export const chatGroupCreateSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the group a name.').max(80, 'The group name can have at most 80 characters.'),
    memberIds: z.array(uuidSchema).min(1, 'Add at least one other person.').max(99, 'A group can have at most 100 people.')
  })
  .strict();
export const chatGroupRenameSchema = z.object({ title: z.string().trim().min(1, 'Give the group a name.').max(80, 'The group name can have at most 80 characters.') }).strict();
export const chatMembersSchema = z.object({ profileIds: z.array(uuidSchema).min(1, 'Pick at least one person.').max(99) }).strict();
export const chatAdminSchema = z.object({ profileId: uuidSchema, admin: z.boolean() }).strict();
export const chatUploadSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200),
    // 'application/x-amuwa-e2ee' is a file encrypted in the browser (internal chats): the server only ever sees the envelope
    mimeType: z.enum([...CHAT_MIME_TYPES, 'application/x-amuwa-e2ee'], { errorMap: () => ({ message: 'This file type cannot be sent. Use an image, PDF, text, CSV, Word or Excel file.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(CHAT_MAX_FILE_BYTES + 64, 'Files can be at most 5 MB.')
  })
  .strict();

// ---------------------------------------------------------------------------
// Ticket attachments (same limits as chat: 5 files per message, 5 MB each, the same file types)
// ---------------------------------------------------------------------------
/** A ticket (an existing one) or, for staff starting a new ticket, the customer it is for. A client never names a customer. */
export const ticketUploadSchema = z
  .object({
    ticketId: uuidSchema.optional(),
    customerId: uuidSchema.optional(),
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200),
    mimeType: z.enum(CHAT_MIME_TYPES, { errorMap: () => ({ message: 'This file type cannot be attached. Use an image, PDF, text, CSV, Word or Excel file.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(CHAT_MAX_FILE_BYTES, 'Files can be at most 5 MB.')
  })
  .strict();

// ---------------------------------------------------------------------------
// Department income attribution (Super Admin, Accounts, Department Heads: the database decides who may do what)
// ---------------------------------------------------------------------------
export const departmentIncomeQuerySchema = z
  .object({ departmentId: uuidSchema.optional(), from: isoDate.optional(), to: isoDate.optional() })
  .refine(businessRange, { message: 'The end date is before the start date.', path: ['to'] });
export type DepartmentIncomeQuery = z.infer<typeof departmentIncomeQuerySchema>;
const attributionReason = z.string().trim().min(3, 'Say why (at least 3 characters).').max(500, 'Keep the reason under 500 characters.');
export const orderAttributionSchema = z
  .object({
    orderKey: z.string().trim().regex(/^(SALE|ADDON|INV|PLAN):[0-9a-fA-F-]{36}$/, 'Choose an order from the list.'),
    division: z.enum(['SALES', 'SUPPORT']),
    departmentId: uuidSchema.optional().nullable().transform(v => v || null),
    reason: attributionReason
  })
  .strict();
export type OrderAttributionInput = z.infer<typeof orderAttributionSchema>;
export const customerAcquisitionSchema = z.object({ division: z.enum(['SALES', 'SUPPORT']), reason: attributionReason }).strict();
export const revenueSettingsSchema = z.object({ clientPurchaseAttribution: z.enum(['SUPPORT', 'ACQUISITION', 'SALES']) }).strict();


// ---- Telecaller ----
export const headDivisionSchema = z.object({ division: z.enum(HEAD_DIVISIONS).nullable() }).strict();
/** The Super Admin authorises (or withdraws) one department and function for a Department Head. */
export const departmentAccessSchema = z.object({ departmentId: uuidSchema, division: z.enum(HEAD_DIVISIONS), granted: z.boolean() }).strict();
/** The Access Control tab's Save: the WHOLE set of extra (department, function) pairs the head should hold. */
export const departmentAccessApplySchema = z
  .object({ pairs: z.array(z.object({ departmentId: uuidSchema, division: z.enum(HEAD_DIVISIONS) }).strict()).max(60) })
  .strict();
export const salesSubRoleSchema = z.object({ role: z.enum(SALES_SUB_ROLES).nullable() }).strict();

/** One row of a contact sheet, read in the browser: the database checks every value again. */
export const telecallerSheetRowSchema = z
  .object({
    row: z.coerce.number().int().min(1).max(100000),
    name: z.string().max(400).default(''),
    company: z.string().max(400).nullish(),
    phone: z.string().max(60).default(''),
    email: z.string().max(400).nullish(),
    remarks: z.string().max(2000).nullish()
  })
  .strict();
export const telecallerSheetSchema = z
  .object({
    assigneeId: uuidSchema,
    fileName: trimmed(200).min(1, 'The file name is missing.'),
    note: optionalText(500),
    /** SHA-256 of the file (hex): the same file is not assigned twice to one person. */
    hash: z.string().regex(/^[a-f0-9]{64}$/, 'The sheet could not be identified.'),
    rows: z.array(telecallerSheetRowSchema).min(1, 'The sheet has no contact rows.').max(2000, 'A sheet can have at most 2,000 contacts.'),
    commit: z.boolean().default(false)
  })
  .strict();
export const TELECALLER_SHEET_MAX_BYTES = 700 * 1024;
export const telecallerSheetSourceSchema = z.object({ data: z.string().min(8).max(1_000_000) }).strict();
export const telecallerAssignableQuerySchema = z.object({ departmentId: uuidSchema.optional() });

export const telecallerContactsQuerySchema = z
  .object({
    listId: uuidSchema.optional(),
    search: trimmed(120).optional(),
    status: z.enum(CALL_STATUSES).optional(),
    ...pageParams
  })
  .strict();
export const telecallerContactUpdateSchema = z
  .object({
    callStatus: z.enum(CALL_STATUSES),
    remarks: optionalText(1000),
    followUpDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    /** false: only the remarks / follow-up changed, no call took place */
    called: z.boolean().optional()
  })
  .strict()
  .refine(v => v.callStatus !== 'FOLLOW_UP_REQUIRED' || !!v.followUpDate, { message: 'Enter the follow-up date.', path: ['followUpDate'] });

// ---------------------------------------------------------------------------
// Field Visit
// ---------------------------------------------------------------------------
const visitTime = z.preprocess(v => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.').nullable().optional());
const visitDate = isoDate;
export const fieldVisitLeadsQuerySchema = z
  .object({
    filter: z.enum(FIELD_VISIT_FILTERS).default('ALL'),
    search: trimmed(120).optional(),
    sort: z.enum(['visitDate', 'name', 'newest', 'followUp']).default('visitDate'),
    ...pageParams
  })
  .strict();
export const fieldVisitAssignedQuerySchema = z.object({ search: trimmed(120).optional(), ...pageParams }).strict();
export const fieldVisitListQuerySchema = z
  .object({
    scope: z.enum(['OPEN', 'HISTORY', 'ALL']).default('OPEN'),
    status: z.enum(LEAD_VISIT_STATUSES).optional(),
    leadId: uuidSchema.optional(),
    search: trimmed(120).optional(),
    ...pageParams
  })
  .strict();
export const fieldVisitScheduleSchema = z
  .object({
    leadId: uuidSchema,
    visitDate,
    plannedTime: visitTime,
    address: optionalText(500),
    purpose: trimmed(300).min(1, 'Enter the purpose of the visit.'),
    notes: optionalText(2000),
    clientRequestId: uuidSchema.optional(),
    taskId: uuidSchema.optional()
  })
  .strict();
export const fieldVisitUpdateSchema = z
  .object({ visitDate, plannedTime: visitTime, address: optionalText(500), purpose: trimmed(300).min(1, 'Enter the purpose of the visit.'), notes: optionalText(2000) })
  .strict();
export const fieldVisitStartSchema = z
  .object({
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    accuracyMeters: z.number().int().min(0).max(1_000_000).nullable().optional(),
    locationNote: optionalText(200)
  })
  .strict();
export const fieldVisitCompleteSchema = z
  .object({
    status: z.enum(['COMPLETED', 'FOLLOW_UP_REQUIRED']),
    outcome: trimmed(2000).min(1, 'Enter the outcome of the visit.'),
    notes: optionalText(2000),
    requirements: optionalText(2000),
    nextSteps: optionalText(1000),
    followUpDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional())
  })
  .strict()
  .refine(v => v.status !== 'FOLLOW_UP_REQUIRED' || !!v.followUpDate, { message: 'Enter the next follow-up date.', path: ['followUpDate'] });
/** The location added to a visit that was started without one, and the photo of a visit (SALES-006, migration 20270404000100). */
export const FIELD_VISIT_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const FIELD_VISIT_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const fieldVisitLocationSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().int().min(0).max(1_000_000).nullable().optional()
  })
  .strict();
export const fieldVisitPhotoSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The photo needs a name.').max(200),
    mimeType: z.enum(FIELD_VISIT_PHOTO_TYPES, { errorMap: () => ({ message: 'The visit photo must be a PNG, JPEG or WebP image.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(FIELD_VISIT_PHOTO_MAX_BYTES, 'Photos can be at most 5 MB.')
  })
  .strict();
export const fieldVisitCancelSchema = z.object({ reason: optionalText(500) }).strict();
export const salesVisitAssignSchema = z
  .object({ leadId: uuidSchema, assigneeId: uuidSchema, priority: z.enum(VISIT_PRIORITIES).default('NORMAL'), instructions: optionalText(1000) })
  .strict();

export const leadScopeQuerySchema = z
  .object({
    scope: z.enum(LEAD_SCOPES),
    search: trimmed(120).optional(),
    source: trimmed(60).optional(),
    status: z.enum(LEAD_STATUSES).optional(),
    temperature: z.enum(LEAD_TEMPERATURES).optional(),
    callStatus: z.enum(CALL_STATUSES).optional(),
    service: trimmed(60).optional(),
    followUpFrom: z.string().datetime({ offset: true }).optional(),
    followUpTo: z.string().datetime({ offset: true }).optional(),
    noFollowUp: booleanParam.optional(),
    sort: z.enum(['newest', 'followUp']).default('newest'),
    ...pageParams
  })
  .strict();

export const telecallerLeadsQuerySchema = z
  .object({
    search: trimmed(120).optional(),
    temperature: z.enum(LEAD_TEMPERATURES).optional(),
    callStatus: z.enum(CALL_STATUSES).optional(),
    source: trimmed(60).optional(),
    ...pageParams
  })
  .strict();
/** Add / edit a lead: the Sales lead fields plus the temperature and the call status. The follow-up is a date. */
export const telecallerLeadSchema = z
  .object({
    name: leadCreateSchema.shape.name,
    company: leadCreateSchema.shape.company,
    phone: leadCreateSchema.shape.phone,
    email: leadCreateSchema.shape.email,
    address: leadCreateSchema.shape.address,
    /** where the business is and what it does: the Business Associate's research reads both (20270425000100) */
    city: leadCreateSchema.shape.city,
    businessCategory: z.preprocess(
      v => (v === '' ? null : v),
      z.enum(AI_WEBSITE_BUSINESS_TYPES, { errorMap: () => ({ message: 'Choose the type of business.' }) }).nullable().optional()
    ),
    leadSource: leadCreateSchema.shape.leadSource,
    notes: leadCreateSchema.shape.notes,
    services: serviceCodes.min(1, 'Select the service the customer is interested in.'),
    leadTemperature: z.enum(LEAD_TEMPERATURES, { errorMap: () => ({ message: 'Choose Hot, Mediocre or Cold.' }) }),
    callStatus: z.enum(CALL_STATUSES, { errorMap: () => ({ message: 'Choose the call status.' }) }),
    followUpDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional())
  })
  .strict();
export type TelecallerLeadInput = z.infer<typeof telecallerLeadSchema>;
export const telecallerLeadUpdateSchema = telecallerLeadSchema.partial().extend({
  leadTemperature: telecallerLeadSchema.shape.leadTemperature,
  callStatus: telecallerLeadSchema.shape.callStatus
}).strict();


// ---- Business Associate ----
export const baContactsQuerySchema = z.object({ search: trimmed(120).optional(), stage: z.enum(BA_STAGES).optional(), filter: z.enum(BA_LEAD_FILTERS).optional(), ...pageParams }).strict();
/** "Log contact" on an assigned lead (20270403000100). */
export const baContactLogSchema = z.object({ channel: z.enum(BA_CONTACT_CHANNELS), note: optionalText(2000) }).strict();
/** The Business Associate's edited sales pitch (20270403000500). reportId: the research report it was written from. */
export const baResearchPitchSchema = z.object({ reportId: z.string().uuid().nullable(), body: z.string().trim().min(1, 'The pitch is empty. Write it or rebuild it from the research.').max(20000, 'The pitch is too long (at most 20,000 characters).') }).strict();
/** A saved "Business Journey Video" prompt (20270420000100): the text, its language and the settings it was generated with. */
export const baVideoPromptSchema = z.object({
  reportId: z.string().uuid().nullable(),
  language: z.string().trim().min(1, 'Choose the language of the video.').max(40),
  settings: z.record(z.string(), z.unknown()).refine(s => JSON.stringify(s).length <= 20000, 'The video settings are too long.'),
  body: z.string().trim().min(1, 'The video prompt is empty. Generate it from the research first.').max(40000, 'The video prompt is too long (at most 40,000 characters).'),
  /** one key per prompt text (20270420000200): a retried save with the same key returns the saved version instead of adding another */
  requestKey: z.string().uuid().optional()
}).strict();
/** The Business Associate's edited business research, downloaded as a PDF. Nothing is stored; the database still checks the client is theirs. */
export const baResearchPdfSchema = z.object({
  title: z.string().trim().min(1, 'Give the document a title.').max(200),
  subtitle: z.string().trim().max(300).nullable().optional(),
  sections: z.array(z.object({ heading: z.string().max(200), body: z.string().max(20000, 'A section is too long (at most 20,000 characters).') }).strict()).min(1).max(30)
}).strict().refine(d => d.sections.reduce((n, x) => n + x.heading.length + x.body.length, 0) <= 100000, 'The document is too long (at most 100,000 characters in all).');
export const baContactUpdateSchema = z
  .object({
    requirements: optionalText(5000),
    profile: businessProfileSchema.optional(),
    nextFollowUp: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    stage: z.enum(BA_STAGES).optional()
  })
  .strict()
  .refine(v => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export const baNoteSchema = z.object({ note: trimmed(2000).min(1, 'Write the note.') }).strict();
export const baConvertSchema = z.object({ assigneeId: uuidSchema.nullish(), note: optionalText(1000) }).strict();
export const baReassignSchema = z.object({ assigneeId: uuidSchema, reason: optionalText(500) }).strict();

// ---- Telecaller hand-over details (20270425000100): the website, Instagram link and requirements the Business Associate's research needs ----
/** A website typed without https:// gets it; an empty field is "not given". */
const handoverWebsite = z.preprocess(
  v => {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (t === '') return null;
    return /^https?:\/\//i.test(t) ? t : `https://${t}`;
  },
  z.string().max(2000, 'The website address is too long.').regex(/^https?:\/\/[^\s/]+\.[^\s]+$/i, 'Enter the website, for example https://example.com.').nullable().optional()
);
/** An Instagram link, instagram.com/name or @name; all become https://instagram.com/name. */
const handoverInstagram = z.preprocess(
  v => {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (t === '') return null;
    const handle = /^@?([A-Za-z0-9._]{1,30})$/.exec(t);
    if (handle) return `https://instagram.com/${handle[1]}`;
    if (/^(www\.)?instagram\.com\//i.test(t)) return `https://${t}`;
    return t;
  },
  z.string().max(500, 'The Instagram link is too long.').regex(/^https?:\/\/(www\.)?instagram\.com\/[^\s]+$/i, 'Enter the Instagram link (instagram.com/…) or the @name.').nullable().optional()
);
export const telecallerHandoverDetailsSchema = z
  .object({ website: handoverWebsite, instagram: handoverInstagram, requirements: optionalText(5000) })
  .strict()
  .refine(v => !!(v.website || v.instagram || v.requirements), { message: 'Add the website, the Instagram link or the client\'s requirements.' });
export type TelecallerHandoverDetailsInput = z.infer<typeof telecallerHandoverDetailsSchema>;

// ---- Appointo booking form: the business details Business Research reads (20270502000200). Website and Instagram follow the hand-over rules above. ----
// The database requires the category and city (what the research looks the business up by) and fills only what the lead has empty.
export const demoBusinessDetailsSchema = z
  .object({
    company: optionalText(200),
    category: optionalText(120),
    city: optionalText(120),
    address: optionalText(500),
    website: handoverWebsite,
    instagram: handoverInstagram,
    requirements: optionalText(5000),
    // migration 20270520000100: saved by its own function (fill-only-if-empty)
    pincode: z.preprocess(v => (typeof v === 'string' ? v.replace(/\s/g, '') || undefined : v), z.string().regex(/^[1-9][0-9]{5}$/, 'Enter the 6-digit pincode.').optional())
  })
  .strict();
export type DemoBusinessDetailsInput = z.infer<typeof demoBusinessDetailsSchema>;

const money = (max: number) => z.coerce.number().min(0).max(max);
export const baQuotationLineSchema = z
  .object({
    serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose a service.').optional(),
    // a catalogue (cart) line: the database takes the service, price, plan and GST from the catalogue (migration 20270520000100)
    packageId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/, 'Choose a package.').optional(),
    description: optionalText(1500),
    quantity: z.coerce.number().gt(0, 'Enter a quantity above 0.').max(100000),
    unitPrice: money(1_000_000_000).optional(),
    discountPct: money(100).default(0),
    gstRate: money(100).default(0)
  })
  .strict()
  .refine(l => !!l.packageId || (!!l.serviceCode && l.unitPrice !== undefined), { message: 'Choose a service and enter its price.', path: ['serviceCode'] });
export const baQuotationSchema = z
  .object({
    items: z.array(baQuotationLineSchema).min(1, 'Add at least one service.').max(30),
    gstApplicable: z.boolean().optional(),
    validityDays: z.preprocess(v => (v === '' ? null : v), z.coerce.number().int().min(1).max(365).nullable().optional()),
    paymentTerms: optionalText(2000),
    timeline: optionalText(1000),
    notes: optionalText(3000),
    content: quotationContentSchema.partial().optional(),
    reviewed: z.boolean().optional()
  })
  .partial()
  .strict();
export const baQuotationCreateSchema = baQuotationSchema.extend({ contactId: uuidSchema });
// Standard quotations (every sales role): a lead / customer instead of a Business Associate contact; paged lists; the CEO's decision.
export const quotationCreateSchema = baQuotationSchema.extend({ customerId: uuidSchema });
export const quotationListQuerySchema = z
  .object({
    status: z.enum(['DRAFT', 'FINAL', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED']).optional(),
    approval: z.enum(['NONE', 'PENDING', 'APPROVED', 'REJECTED']).optional(),
    ownerId: uuidSchema.optional(),
    customerId: uuidSchema.optional(),
    q: optionalText(100),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();
export const quotationDecideSchema = z
  .object({ approve: z.boolean(), note: optionalText(2000) })
  .strict()
  .refine(v => v.approve || !!v.note?.trim(), { message: 'Add a note for the person who made it.', path: ['note'] });
export const quotationOutcomeSchema = z.object({ outcome: z.enum(['ACCEPTED', 'REJECTED']), note: optionalText(2000) }).strict();
export const quotationSendSchema = z.object({ channels: z.array(z.enum(['EMAIL'])).min(1).max(1).optional() }).strict();
export const baAiExtraSchema = z.object({ instructions: optionalText(600) }).strict();
export const baQuotationAiSchema = baAiExtraSchema;
export const baScopeAiSchema = baAiExtraSchema.extend({ section: z.enum(SCOPE_SECTIONS).optional() });
// Business Associate: client research (web). force = search again even when a result of the last 30 days is stored.
// Business Associate: Digital Profile. website = the address to check; left out, the Scope profile's (or a verified research) website is used.
export const baDigitalProfileSchema = z.object({ website: trimmed(300).optional() }).strict();

const instant = z.string().datetime({ offset: true, message: 'Enter a valid date and time.' });
const baDemoFields = z.object({
  title: trimmed(200).min(1, 'Enter the demo title.'),
  description: optionalText(3000),
  startsAt: instant,
  endsAt: instant,
  mode: z.enum(DEMO_MODES),
  location: optionalText(300),
  meetingLink: z.preprocess(v => (v === '' ? null : v), z.string().trim().url('Enter a valid link.').max(500).nullable().optional()),
  internalNotes: optionalText(3000)
});
const endAfterStart = { message: 'The end time must be after the start time.', path: ['endsAt'] };
export const baDemoSchema = baDemoFields.strict().refine(v => new Date(v.endsAt) > new Date(v.startsAt), endAfterStart);
export const baDemoCreateSchema = baDemoFields.extend({ contactId: uuidSchema }).strict().refine(v => new Date(v.endsAt) > new Date(v.startsAt), endAfterStart);
export const baDemoUpdateSchema = z.object({
  title: trimmed(200).min(1).optional(), description: optionalText(3000), startsAt: instant.optional(), endsAt: instant.optional(), mode: z.enum(DEMO_MODES).optional(),
  location: optionalText(300), meetingLink: z.preprocess(v => (v === '' ? null : v), z.string().trim().url().max(500).nullable().optional()), internalNotes: optionalText(3000)
}).strict().refine(v => !(v.startsAt && v.endsAt) || new Date(v.endsAt) > new Date(v.startsAt), { message: 'The end time must be after the start time.', path: ['endsAt'] });
export const baDemoStatusSchema = z.object({ status: z.enum(['COMPLETED', 'CANCELLED']), feedback: optionalText(3000), followUpNotes: optionalText(3000) }).strict();
export const baDemosQuerySchema = z.object({ from: instant.optional(), to: instant.optional(), status: z.enum(DEMO_STATUSES).optional(), contactId: uuidSchema.optional() }).strict();

export const baScopeSchema = z
  .object({ title: trimmed(200).min(1).optional(), inputs: businessProfileSchema.optional(), content: scopeContentSchema.optional(), reviewed: z.boolean().optional() })
  .strict();
export const baScopeCreateSchema = baScopeSchema.extend({ contactId: uuidSchema });
export const servicePriceSchema = z
  .object({
    unitLabel: trimmed(40).min(1).default('one time'),
    unitPrice: z.coerce.number().min(0).max(1_000_000_000),
    gstRate: z.coerce.number().min(0).max(100),
    maxDiscountPct: z.coerce.number().min(0).max(100),
    isActive: z.boolean().default(true)
  })
  .strict();
export const baDocumentFileQuerySchema = z.object({ action: z.enum(['view', 'download']).default('view') });

// ---- Sales Department Head ----
/** One row of a lead sheet (name, company, phone, e-mail, remarks), read in the browser: the database checks every value again. */
export const salesLeadRowSchema = z
  .object({
    row: z.coerce.number().int().min(1).max(100000),
    name: z.string().max(400).default(''),
    company: z.string().max(400).nullish(),
    phone: z.string().max(60).default(''),
    email: z.string().max(400).nullish(),
    remarks: z.string().max(2000).nullish()
  })
  .strict();
export const salesLeadSheetSchema = z
  .object({
    assigneeId: uuidSchema,
    fileName: trimmed(200).min(1, 'The file name is missing.'),
    note: optionalText(500),
    /** SHA-256 of the file (hex): the same file is not uploaded twice. */
    hash: z.string().regex(/^[a-f0-9]{64}$/, 'The sheet could not be identified.'),
    rows: z.array(salesLeadRowSchema).min(1, 'The sheet has no lead rows.').max(2000, 'A sheet can have at most 2,000 leads.'),
    commit: z.boolean().default(false)
  })
  .strict();
// Sales CEO -> Department Head (20270303000100): forward the open leads of a received sheet (count: the oldest first; none = all)
export const salesSheetForwardSchema = z
  .object({ assigneeId: uuidSchema, count: z.number().int().min(1, 'Choose at least one lead.').max(2000).optional() })
  .strict();
export const salesLeadsQuerySchema = z
  .object({
    search: trimmed(120).optional(),
    filter: z.enum(SALES_LEAD_FILTERS).default('ALL'),
    assigneeId: uuidSchema.optional(),
    sort: z.enum(['assignedAt', 'name', 'company', 'temperature', 'callStatus', 'lastContacted', 'followUp', 'assignee']).default('assignedAt'),
    dir: z.enum(['asc', 'desc']).default('desc'),
    ...pageParams
  })
  .strict();
export const salesInboundAssignSchema = z.object({ assigneeId: uuidSchema }).strict();

// ---- Sales Operations Head: leads by employee (migration 20270423000200) ----
/** The employee view of the Operations Head's Lead List: My Leads, All Department Leads, or a designation (with the person chosen, or all of that designation). */
export const SALES_OH_LEAD_SCOPES = ['ALL', 'MINE', 'DEPARTMENT_HEAD', 'TEAM_LEAD', 'TEAM_MEMBER'] as const;
export const salesOhLeadsQuerySchema = z
  .object({
    /** The Sales department to read (one the Operations Head supervises; the database refuses any other). Omitted: the one open in the header. */
    departmentId: uuidSchema.optional(),
    scope: z.enum(SALES_OH_LEAD_SCOPES).default('ALL'),
    /** One person of that designation (not with ALL / MINE). */
    personId: uuidSchema.optional(),
    search: trimmed(120).optional(),
    filter: z.enum(SALES_LEAD_FILTERS).default('ALL'),
    sort: z.enum(['assignedAt', 'name', 'company', 'temperature', 'callStatus', 'lastContacted', 'followUp', 'assignee']).default('assignedAt'),
    dir: z.enum(['asc', 'desc']).default('desc'),
    ...pageParams
  })
  .strict()
  .refine(q => !q.personId || (q.scope !== 'ALL' && q.scope !== 'MINE'), { message: 'Choose Department Head, Team Lead or Team Member to pick a person.', path: ['personId'] });
export const salesTasksQuerySchema = z
  .object({ filter: z.enum(SALES_TASK_FILTERS).default('ALL'), search: trimmed(120).optional(), assigneeId: uuidSchema.optional(), ...pageParams })
  .strict();
export const salesTaskCreateSchema = z
  .object({
    assigneeId: uuidSchema,
    title: trimmed(200).min(1, 'Enter a task title.'),
    description: optionalText(4000),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
    dueDate: isoDate.nullish()
  })
  .strict();
export const salesReportsQuerySchema = z
  .object({
    who: z.enum(['TEAM_LEAD', 'TEAM_MEMBER']).default('TEAM_MEMBER'),
    from: isoDate.optional(),
    to: isoDate.optional(),
    taskStatus: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE']).optional()
  })
  .strict();
export const salesIncomeQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() }).strict();

// ---------------------------------------------------------------------------
// Onboarding journey
// ---------------------------------------------------------------------------
/** The Meta verification status the Meta Verifier (or the Technical Consultant on the other route) sets (PENDING is only the starting state). */
export const metaVerificationSchema = z
  .object({
    status: z.enum(['IN_PROGRESS', 'DOCUMENTS_REQUIRED', 'REJECTED', 'COMPLETED']),
    feedback: z.string().trim().max(1000, 'The feedback can have at most 1000 characters.').nullish()
  })
  .strict();
/** No verifier given: the signed-in verifier takes the verification. */
export const journeyVerifierSchema = z.object({ verifierId: uuidSchema.nullish() }).strict();
export const serviceSetupSchema = z
  .object({ status: z.enum(['IN_PROGRESS', 'READY']), note: z.string().trim().max(500, 'The note can have at most 500 characters.').nullish() })
  .strict();
export const chatChannelSchema = z.enum(['META', 'RM']);

// ---- Service-specific journeys: existing Blue Tick, the authoritative Meta decision --------------------------------------------------
export const EXISTING_BLUE_TICK_STATUSES = ['NOT_PROVIDED', 'CUSTOMER_REPORTED', 'CONFIRMED', 'COULD_NOT_CONFIRM'] as const;
export const existingBlueTickSchema = z
  .object({
    status: z.enum(EXISTING_BLUE_TICK_STATUSES),
    reference: z.string().trim().max(300, 'The reference can have at most 300 characters.').nullish(),
    note: z.string().trim().max(500, 'The note can have at most 500 characters.').nullish()
  })
  .strict();
/** The Meta decision. The event key makes a retry (or a replayed message) change nothing; Approved needs the Meta reference. */
export const metaOutcomeSchema = z
  .object({
    outcome: z.enum(['APPROVED', 'REJECTED', 'NEEDS_INFO']),
    eventKey: z.string().trim().min(8, 'The event key must be 8 to 100 characters.').max(100, 'The event key must be 8 to 100 characters.'),
    reference: z.string().trim().max(300, 'The reference can have at most 300 characters.').nullish(),
    note: z.string().trim().max(1000, 'The note can have at most 1000 characters.').nullish()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.outcome === 'APPROVED' && !v.reference) ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Enter the Meta reference that shows the approval.' });
    if (v.outcome !== 'APPROVED' && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Tell the client what is needed or why it was rejected.' });
  });

// ---- Meta Verifier workflow -----------------------------------------------------------------------------------------------------------
export const verificationNoteSchema = z
  .object({ body: trimmed(2000).min(1, 'Write the note.'), outcome: z.enum(['NOTE', 'PENDING', 'NEEDS_CORRECTION', 'VERIFIED']).default('NOTE') })
  .strict();
// The account / user ID of a customer's WhatsApp panel. The database enforces the exact format and refuses anything that looks like a password.
export const panelDetailsSchema = z.object({ platform: trimmed(120).nullish(), account: trimmed(200).nullish() }).strict();
// The Client Panel URL of one service: HTTPS, a public host, no credentials in the link (the database applies the same rules). Empty clears it.
export const panelUrlSchema = z
  .object({ url: z.string().max(600).nullish() })
  .strict()
  .superRefine((b, ctx) => {
    const r = checkPanelUrl(b.url);
    if (!r.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.message, path: ['url'] });
  });
export const panelLinkSendSchema = z.object({ requestId: uuidSchema, resend: z.boolean().optional() }).strict();
export const rerouteVerificationSchema = z.object({ route: z.enum(['META', 'TECHNICAL']), reason: trimmed(500).min(1, 'Give the reason.') }).strict();
export const serviceMetaVerificationSchema = z.object({ value: z.boolean() }).strict();
export const followUpListQuerySchema = z.object({ scope: z.enum(['OPEN', 'DONE', 'ALL']).default('OPEN') }).strict();
export const followUpContactSchema = z
  .object({
    channel: z.enum(['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'OTHER'], { errorMap: () => ({ message: 'Choose how you contacted the customer.' }) }),
    outcome: z.enum(['NO_ANSWER', 'CALL_BACK', 'CONTACTED', 'ADDON_INTERESTED', 'NOT_INTERESTED', 'COMPLETED'], { errorMap: () => ({ message: 'Choose the outcome.' }) }),
    note: optionalText(2000),
    nextFollowUpAt: z.preprocess(v => (v === '' ? null : v), z.string().datetime({ offset: true }).nullable().optional())
  })
  .strict()
  .refine(b => !['NO_ANSWER', 'CALL_BACK'].includes(b.outcome) || !!b.nextFollowUpAt, { message: 'Give the date of the next follow-up.', path: ['nextFollowUpAt'] });
export const followUpAssignSchema = z.object({ profileId: uuidSchema }).strict();
export const tcFollowupDelaySchema = z.object({ days: z.number().int().min(1, 'Enter 1 to 365 days.').max(365, 'Enter 1 to 365 days.').nullable() }).strict();

// ---------------------------------------------------------------------------
// Employee issues and HR meeting requests
// ---------------------------------------------------------------------------
const caseAttachmentIds = z.array(uuidSchema).max(5, 'You can attach up to 5 files at a time.').default([]);
const caseTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Choose a time (HH:MM).');
const casePaging = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0)
};
/** The employee's own form: nothing about the employee is sent, it is read from their profile. */
export const issueSubmitSchema = z
  .object({
    clientRequestId: uuidSchema,
    title: trimmed(200).min(3, 'Enter an issue title (at least 3 characters).'),
    category: z.enum(ISSUE_CATEGORIES, { errorMap: () => ({ message: 'Choose an issue category.' }) }),
    description: trimmed(5000).min(10, 'Describe the issue (at least 10 characters).'),
    priority: z.enum(ISSUE_PRIORITIES, { errorMap: () => ({ message: 'Choose a priority.' }) }),
    preferredResolution: optionalText(2000),
    attachmentIds: caseAttachmentIds
  })
  .strict();
export const issueReplySchema = z
  .object({ message: trimmed(4000).min(2, 'Write your reply.'), attachmentIds: caseAttachmentIds })
  .strict();
export const caseMyListQuerySchema = z
  .object({ status: z.enum(['ALL', ...ISSUE_STATUSES, ...MEETING_STATUSES]).optional(), ...casePaging })
  .strict();
const caseDateTime = z.string().datetime({ offset: true });
export const issueHrListQuerySchema = z
  .object({
    status: z.enum(['ALL', ...ISSUE_STATUSES]).optional(),
    departmentId: uuidSchema.optional(),
    priority: z.enum(['ALL', ...ISSUE_PRIORITIES]).optional(),
    category: z.enum(['ALL', ...ISSUE_CATEGORIES]).optional(),
    assigneeId: uuidSchema.optional(),
    unassigned: booleanParam.optional(),
    from: caseDateTime.optional(),
    to: caseDateTime.optional(),
    search: trimmed(120).optional(),
    // issue routing (20270128000200): the order, and whether HR escalated it to the Developer Team
    sort: z.enum(['NEWEST', 'OLDEST', 'PRIORITY', 'STATUS', 'DEPARTMENT', 'EMPLOYEE']).optional(),
    routing: z.enum(['ALL', 'WITH_HR', 'ESCALATED_TO_DEVELOPERS']).optional(),
    ...casePaging
  })
  .strict();
export const issueAssignSchema = z.object({ hrId: uuidSchema.nullable() }).strict();
export const issueStatusSchema = z
  .object({
    status: z.enum(ISSUE_STATUSES, { errorMap: () => ({ message: 'Choose a status.' }) }),
    message: optionalText(4000)
  })
  .strict();
export const issueRespondSchema = z
  .object({ message: trimmed(4000).min(2, 'Write the response.'), requestInfo: z.boolean().default(false) })
  .strict();
export const caseNoteSchema = z.object({ note: trimmed(4000).min(2, 'Write the note.') }).strict();
export const issueUploadSchema = z
  .object({
    fileName: trimmed(200).min(1, 'The file needs a name.'),
    mimeType: z.enum(CHAT_MIME_TYPES, { errorMap: () => ({ message: 'This file type cannot be attached. Use an image, PDF, text, CSV, Word or Excel file.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(CHAT_MAX_FILE_BYTES, 'Files can be at most 5 MB.')
  })
  .strict();

export const meetingSubmitSchema = z
  .object({
    clientRequestId: uuidSchema,
    subject: trimmed(200).min(3, 'Enter a meeting subject (at least 3 characters).'),
    category: z.enum(MEETING_CATEGORIES, { errorMap: () => ({ message: 'Choose a meeting category.' }) }),
    description: trimmed(5000).min(10, 'Describe the purpose of the meeting (at least 10 characters).'),
    preferredDate: isoDate,
    preferredTime: caseTime,
    mode: z.enum(MEETING_MODES, { errorMap: () => ({ message: 'Choose In Person or Online.' }) }),
    notes: optionalText(2000)
  })
  .strict();
export const meetingHrListQuerySchema = z
  .object({
    status: z.enum(['ALL', ...MEETING_STATUSES]).optional(),
    departmentId: uuidSchema.optional(),
    category: z.enum(['ALL', ...MEETING_CATEGORIES]).optional(),
    assigneeId: uuidSchema.optional(),
    unassigned: booleanParam.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    search: trimmed(120).optional(),
    ...casePaging
  })
  .strict();
const httpsLink = z.preprocess(
  v => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'The meeting link must start with https://').nullable().optional()
);
/** HR's decision on a meeting request. The database checks the request's current status for each action. */
export const meetingDecideSchema = z
  .object({
    action: z.enum(MEETING_ACTIONS, { errorMap: () => ({ message: 'Choose what to do with this request.' }) }),
    date: isoDate.nullable().optional(),
    time: caseTime.nullable().optional(),
    mode: z.enum(MEETING_MODES).nullable().optional(),
    location: optionalText(300),
    link: httpsLink,
    instructions: optionalText(2000),
    message: optionalText(4000),
    reason: optionalText(2000),
    outcome: optionalText(4000),
    followUp: optionalText(4000)
  })
  .strict()
  .superRefine((b, ctx) => {
    if (['APPROVE', 'PROPOSE', 'RESCHEDULE'].includes(b.action) && (!b.date || !b.time)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose the meeting date and time.', path: ['date'] });
    }
    if (['DECLINE', 'CANCEL', 'RESCHEDULE'].includes(b.action) && (!b.reason || b.reason.length < 3)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Give a reason (the employee will read it).', path: ['reason'] });
    }
  });
export const meetingCancelSchema = z.object({ reason: optionalText(2000) }).strict();
export const meetingAlternativeSchema = z.object({ accept: z.boolean(), message: optionalText(2000) }).strict();

// Subscription activation, correction and renewal (the team; never Sales)
// ---------------------------------------------------------------------------
export const subscriptionActivationSchema = z
  .object({ activationDate: isoDate, panelCreatedOn: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()), note: optionalText(500) })
  .strict();
export const subscriptionCorrectionSchema = z
  .object({
    activationDate: isoDate,
    panelCreatedOn: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    reason: trimmed(500).min(5, 'Give the reason for the correction.')
  })
  .strict();
export const subscriptionRenewalSchema = z
  .object({
    paymentId: uuidSchema,
    startDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    terms: subscriptionTermsBase.partial().nullish(),
    note: optionalText(500)
  })
  .strict();
export const usageAlertSettingsSchema = z
  .object({ enabled: z.boolean(), thresholds: z.array(z.number().int().min(1).max(100)).min(1).max(8) })
  .strict();
// Accounts profile corrections deliberately exclude all financial and assignment fields.
export const accountsCustomerDetailsSchema = z.object({
  name: leadFields.name, company: leadFields.company, phone: leadFields.phone,
  whatsapp: leadFields.whatsapp, email: leadFields.email, city: leadFields.city,
  address: leadFields.address, businessCategory: leadFields.businessCategory
}).strict();

// ---- Employee approval hierarchy ---------------------------------------------------------------------------------------------------------
export const EMPLOYEE_REQUEST_ROLES = ['OPERATIONS_HEAD', 'DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER'] as const;
export type EmployeeRequestRole = (typeof EMPLOYEE_REQUEST_ROLES)[number];
const DESIGNATION_OF_ROLE: Record<EmployeeRequestRole, (typeof DESIGNATIONS)[number]> = {
  OPERATIONS_HEAD: 'Operations Head', DEPARTMENT_HEAD: 'Department Head', TEAM_HEAD: 'Team Lead', TEAM_MEMBER: 'Team Member'
};
/** HR (or a Team Lead, for a Team Member) asks for an employee. The approver is decided by the database from the role and department, never sent. */
export const employeeRequestSchema = z
  .object({
    email: emailSchema,
    fullName: trimmed(160).min(1, 'Full name is required.'),
    /** Not asked for by the screens (see userCreateSchema): HR never knows an employee's password. */
    password: z.string().min(10, 'Temporary password must be at least 10 characters.').max(72).optional(),
    role: z.enum(EMPLOYEE_REQUEST_ROLES, { errorMap: () => ({ message: 'Choose the designation.' }) }),
    departmentId: uuidSchema,
    /** Sales or Support side (a Department Head's side; the side of a Team Lead's team and of a Team Member). */
    division: z.enum(['SALES', 'SUPPORT', 'GENERAL']).optional(),
    employeeCode: optionalText(40),
    details: memberDetailsSchema
  })
  .strict()
  .refine(
    r => (isHrDesignation(r.details.designation)
      ? HR_DESIGNATION_ROLE[r.details.designation] === r.role
      : r.details.designation === DESIGNATION_OF_ROLE[r.role]),
    { message: 'The designation must match the role.', path: ['details', 'designation'] }
  );
export type EmployeeRequestInput = z.infer<typeof employeeRequestSchema>;

// ---- Welcome e-mail of a new employee (status list for HR / administrators, resend) and the employee's own first password ----
export const WELCOME_EMAIL_STATUSES = ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'FAILED', 'SKIPPED', 'DRY_RUN'] as const;
export const welcomeEmailListQuerySchema = z.object({ status: z.enum(WELCOME_EMAIL_STATUSES).optional(), employee: uuidSchema.optional() }).strict();
/** The employee chooses their own password (from the e-mailed link). The same rules as the client's set-password page. */
export const ownPasswordSchema = z
  .object({ password: z.string().min(10, 'Use at least 10 characters.').max(72, 'Use at most 72 characters.') })
  .strict();

export const employeeRequestListQuerySchema = z
  .object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), toDecide: z.enum(['true', 'false']).optional() })
  .strict();

export const employeeDecisionSchema = z
  .object({
    approve: z.boolean(),
    note: optionalText(500),
    /** Operations Head approval only: the departments they manage, and the ones they approve Department Heads for. */
    departmentIds: z.array(uuidSchema).max(40).optional(),
    primaryDepartmentIds: z.array(uuidSchema).max(40).optional()
  })
  .strict()
  .refine(d => d.approve || (typeof d.note === 'string' && d.note.trim().length >= 3), { message: 'Give the reason for rejecting.', path: ['note'] });

export const employeeResubmitSchema = z
  .object({
    role: z.enum(EMPLOYEE_REQUEST_ROLES),
    departmentId: uuidSchema,
    division: z.enum(['SALES', 'SUPPORT', 'GENERAL']).optional(),
    position: optionalText(120),
    employeeCode: optionalText(40)
  })
  .strict();

export const operationsScopeSchema = z
  .object({ departmentIds: z.array(uuidSchema).max(40), primaryDepartmentIds: z.array(uuidSchema).max(40).optional() })
  .strict()
  .refine(s => (s.primaryDepartmentIds ?? []).every(id => s.departmentIds.includes(id)), {
    message: 'A department you approve for must be one of the departments they manage.', path: ['primaryDepartmentIds']
  });

export const assignLeadSchema = z.object({ leadId: uuidSchema, note: optionalText(500) }).strict();

// ---- Subscriptions list (Sales / Business Associate dashboard) ----
export const subscriptionListQuerySchema = z
  .object({
    search: trimmed(100).optional(),
    status: z.enum(['NOT_STARTED', 'ACTIVE', 'EXPIRED', 'PAUSED', 'CANCELLED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();

// ---- Work reports (Team Member -> Team Lead -> Department Head -> Operations Head) ----
const reportText = z.string().trim().max(5000, 'Keep each section under 5000 characters.');
const reportAttachmentSchema = z.object({
  name: z.string().trim().max(120).optional(),
  url: z.string().trim().max(500).regex(/^https?:\/\/\S+$/i, 'An attachment link must be a web address starting with http:// or https://.')
});
const reportContentShape = Object.fromEntries(ALL_REPORT_FIELD_KEYS.map(k => [k, reportText.optional()])) as Record<ReportFieldKey, z.ZodOptional<typeof reportText>>;
const reportPeriodRefine = <T extends { periodStart: string; periodEnd: string }>(d: T) => d.periodEnd >= d.periodStart;

export const reportSaveSchema = z
  .object({
    title: z.string().trim().min(3, 'Enter a report title.').max(200),
    reportDate: isoDate,
    periodType: z.enum(REPORT_PERIOD_TYPES).default('DAILY'),
    periodStart: isoDate,
    periodEnd: isoDate,
    content: z
      .object({
        ...reportContentShape,
        // the one short remark of the standard report form
        // (20270319000100) the Additional Note: 50 words (below), and like the other fields at most REPORT_REMARKS_MAX characters
        remarks: z.string().trim().max(REPORT_REMARKS_MAX, `Keep each field under ${REPORT_REMARKS_MAX} characters.`).optional(),
        attachments: z.array(reportAttachmentSchema).max(5, 'Add at most 5 attachment links.').optional(),
        // Team Member report: ids of the member's own tasks (the database checks they were assigned to the author and are really completed)
        assignedTasks: z.array(uuidSchema).max(100, 'Choose at most 100 tasks.').optional(),
        completedTasks: z.array(uuidSchema).max(100, 'Choose at most 100 tasks.').optional(),
        // (20270312000100) the daily report's Work Pending (Work Completed and the Additional Note (remarks) are keys above)
        pendingWork: z.string().trim().max(4000).optional()
      })
      .default({})
  })
  .strict()
  .refine(reportPeriodRefine, { message: 'The reporting period must end on or after its start.', path: ['periodEnd'] })
  // (20270312000100) the three fields' maximums on every save; Work Completed's minimum (10 words) is checked on submission (reportSubmitReady, and the database)
  .superRefine((d, ctx) => addReportWordMaxIssues(ctx, { workCompleted: d.content.workCompleted, pendingWork: d.content.pendingWork, remarks: d.content.remarks }, ['content']));
/** (20270312000100) A work report can be submitted when its three fields are within their limits (Work Completed: 10 to 150 words). */
export const reportSubmitProblems = (content: { workCompleted?: string; pendingWork?: string; remarks?: string } | null | undefined) =>
  dailyReportProblems({ workCompleted: content?.workCompleted, pendingWork: content?.pendingWork, remarks: content?.remarks });

export const reportReviewSchema = z
  .object({ decision: z.enum(['APPROVED', 'REJECTED', 'REVISION_REQUIRED']), comment: optionalText(2000) })
  .strict()
  .refine(d => d.decision === 'APPROVED' || (d.comment ?? '').trim().length >= 3, { message: 'Write a comment so the author knows what to do.', path: ['comment'] });

export const reportListQuerySchema = z
  .object({ status: z.enum([...REPORT_STATUSES, 'PENDING']).optional(), from: isoDate.optional(), to: isoDate.optional(), author: uuidSchema.optional() })
  .strict();

// Team Member reports waiting for (or decided by) the Department Head
export const reportMemberApprovalsQuerySchema = z
  .object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED', 'ALL']).optional(), from: isoDate.optional(), to: isoDate.optional() })
  .strict();

export const reportRangeQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .strict()
  .refine(d => d.to >= d.from, { message: 'The period must end on or after its start.', path: ['to'] });

export const reportPackageSchema = z
  .object({ from: isoDate, to: isoDate, periodType: z.enum(REPORT_PERIOD_TYPES).default('WEEKLY'), note: optionalText(4000) })
  .strict()
  .refine(d => d.to >= d.from, { message: 'The period must end on or after its start.', path: ['to'] });

// ---------------------------------------------------------------------------
// Technical Consultant / Meta Verifier workflow statuses
// ---------------------------------------------------------------------------
export const tcWorkflowStatusSchema = z.object({ status: z.enum(TC_WORKFLOW_STATUSES), note: optionalText(500) }).strict();
export const metaWorkflowStatusSchema = z.object({ status: z.enum(META_WORKFLOW_STATUSES), note: optionalText(500) }).strict();
export const workflowStatusesQuerySchema = z.object({
  ids: z.string().regex(/^[0-9a-fA-F-]{36}(,[0-9a-fA-F-]{36}){0,199}$/, 'Give up to 200 customer ids, separated by commas.')
}).strict();

// Top Performers & Rankings
// ---------------------------------------------------------------------------
/** A month as YYYY-MM or YYYY-MM-01, always handed on as the first day of the month. */
const performerMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])(-01)?$/, 'Choose a month.')
  .transform(v => (v.length === 7 ? `${v}-01` : v));
export const performersQuerySchema = z.object({ month: performerMonth.optional(), departmentId: uuidSchema.optional() }).strict();
export const performersEvaluateSchema = performersQuerySchema;
export const performerDecisionSchema = z
  .object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(500, 'Keep the note under 500 characters.').optional() })
  .strict()
  .refine(v => v.decision === 'APPROVE' || (v.note?.length ?? 0) >= 3, { message: 'Give the reason for rejecting.', path: ['note'] });

// Candidate careers portal. No staff role, ownership or workflow fields are accepted here.
export const careerProfileSchema = z.object({
  name: trimmed(160).min(2), phone: mobileSchema, city: trimmed(120), state: trimmed(120),
  education: trimmed(2000), experience: trimmed(2000), skills: trimmed(2000), bio: trimmed(2000), version: z.number().int().positive()
}).strict();
export const careerJobQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1), search: trimmed(120).default(''),
  // catalogue filters (public list); empty = no filter
  team: trimmed(80).default(''), mode: z.enum(['', 'REMOTE', 'HYBRID', 'ONSITE']).default(''), location: trimmed(200).default('')
});
export const careerPostingSchema = z.object({
  id: uuidSchema.optional(), position_id: uuidSchema, title: trimmed(160).min(2), description: trimmed(15000).min(20),
  location: trimmed(200).min(1), employment_type: z.enum(['FULL_TIME','PART_TIME','INTERNSHIP','CONTRACT']),
  published: z.boolean(), closes_at: z.string().datetime({ offset: true }).nullable(), version: z.number().int().positive().optional(),
  // vacancy fields of the HR Recruiter workspace (all optional: an older form still saves)
  openings: z.number().int().min(1).max(500).optional(),
  vacancy_status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'OPEN', 'ON_HOLD', 'CLOSED', 'FILLED']).optional(),
  responsible_id: uuidSchema.nullable().optional(),
  qualifications: trimmed(4000).nullable().optional(), skills: trimmed(4000).nullable().optional(), experience: trimmed(2000).nullable().optional(),
  required_steps: z.array(z.enum(['CALL', 'ASSESSMENT', 'INTERVIEW'])).max(3).optional(),
  // catalogue fields (all optional: an older form still saves; an empty value clears the field)
  team: trimmed(80).nullable().optional(), work_mode: z.enum(['REMOTE', 'HYBRID', 'ONSITE']).nullable().optional(),
  salary_text: trimmed(120).nullable().optional(), responsibilities: trimmed(4000).nullable().optional(), benefits: trimmed(4000).nullable().optional()
}).strict();
export const careerUploadSchema = z.object({ file_name: trimmed(180).regex(/\.pdf$/i, 'Upload a PDF resume.'), size_bytes: z.number().int().min(1).max(10485760) }).strict();
export const careerApplySchema = z.object({ posting_id: uuidSchema, resume_id: uuidSchema }).strict();
export const careerTestSchema = z.object({ title:trimmed(160).min(2),duration_minutes:z.number().int().min(1).max(180),pass_percent:z.number().int().min(1).max(100),
 questions:z.array(z.object({prompt:trimmed(2000).min(1),options:z.array(trimmed(500).min(1)).min(2).max(8),correct:z.number().int().min(0).max(7)}).strict().refine(q=>q.correct<q.options.length,'Choose a valid answer.')).min(1).max(100)
}).strict();
export const careerInviteSchema=z.object({application_id:uuidSchema,test_id:uuidSchema,available_until:z.string().datetime({offset:true})}).strict();
export const careerAttemptSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('START')}).strict(),
 z.object({action:z.literal('FLAG'),kind:z.enum(['LEFT_FULLSCREEN','TAB_HIDDEN','WINDOW_BLUR','NO_FULLSCREEN','BLOCKED_KEY'])}).strict(),
 z.object({action:z.enum(['SAVE','SUBMIT']),version:z.number().int().positive(),answers:z.record(z.string().regex(/^(0|[1-9][0-9]{0,2})$/),z.number().int().min(0).max(7))}).strict()
]);
export const careerStageSchema=z.object({application_id:uuidSchema,stage:z.enum(['SCREENING','INTERVIEW','SELECTED','ON_HOLD','REJECTED']),version:z.number().int().positive(),message:trimmed(1000).nullable()}).strict();
export const careerInterviewSchema=z.union([
 z.object({application_id:uuidSchema,round:z.enum(['HR','DEPARTMENT_HEAD','MANAGEMENT']),scheduled_at:z.string().datetime({offset:true}),location:trimmed(1000).min(1)}).strict(),
 z.object({application_id:uuidSchema,id:uuidSchema,version:z.number().int().positive(),status:z.enum(['COMPLETED','CANCELLED']),recommendation:z.enum(['PROCEED','REJECT','HOLD']).nullable(),internal_feedback:trimmed(3000)}).strict()
]);
export const careerOfferSchema=z.union([
 z.object({application_id:uuidSchema,title:trimmed(160).min(2),terms:trimmed(15000).min(20),expires_at:z.string().datetime({offset:true}),joining_date:isoDate}).strict(),
 z.object({application_id:uuidSchema,id:uuidSchema,version:z.number().int().positive(),action:z.enum(['RELEASE','WITHDRAW'])}).strict()
]);
export const careerOfferReplySchema=z.object({response:z.enum(['ACCEPTED','DECLINED']),version:z.number().int().positive()}).strict();
export const careerDocumentRequestSchema=z.union([
 z.object({application_id:uuidSchema,title:trimmed(160).min(2),message:trimmed(1000)}).strict(),
 z.object({application_id:uuidSchema,id:uuidSchema,version:z.number().int().positive(),status:z.enum(['APPROVED','REJECTED']),message:trimmed(1000)}).strict()
]);
export const careerDocumentLinkSchema=z.object({file_id:uuidSchema}).strict();
export const careerTrainingSchema=z.object({application_id:uuidSchema,program_id:uuidSchema.nullable(),complete:z.boolean()}).strict();
export const careerTrainingInviteSchema=z.object({application_id:uuidSchema,test_id:uuidSchema,available_until:z.string().datetime({offset:true}),day:z.number().int().min(1).max(3)}).strict();

// ---------------------------------------------------------------------------
// Company reporting: daily summary, weekly cycle, HR reviews, leaderboard, analysis
// ---------------------------------------------------------------------------
const reportMonday = isoDate.refine(d => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, { message: 'Choose a week that starts on a Monday.' });

// The weekly report's function: a Department Head of both functions in a department with separate Sales / Support Operations Heads chooses.
export const reportWeeklyFunctionSchema = z.enum(['SALES', 'SUPPORT', 'ALL']);
export const reportWeekQuerySchema = z.object({ weekStart: reportMonday, function: reportWeeklyFunctionSchema.optional() }).strict();
export const reportDailySummaryQuerySchema = z.object({ date: isoDate.optional(), department: uuidSchema.optional() }).strict();
export const reportWeeklySaveSchema = z
  .object({
    weekStart: reportMonday,
    title: z.string().trim().max(200, 'Keep the title under 200 characters.').default(''),
    assignedOverview: optionalText(2000),
    completedOverview: optionalText(2000),
    remarks: optionalText(2000),
    // (20270308000100) the weekly report also says what is pending, what was achieved and what got in the way
    pendingOverview: optionalText(2000),
    achievements: optionalText(2000),
    challenges: optionalText(2000),
    submit: z.boolean().default(false),
    function: reportWeeklyFunctionSchema.optional()
  })
  .strict()
  .refine(d => !d.submit || d.title.trim().length >= 3, { message: 'Enter the weekly report title before submitting.', path: ['title'] });
export const reportWeeklyReviewSchema = z
  .object({ decision: z.enum(['APPROVED', 'REVISION_REQUIRED']), comment: optionalText(2000) })
  .strict()
  .refine(d => d.decision === 'APPROVED' || (d.comment ?? '').trim().length >= 3, { message: 'Write a comment so the Department Head knows what to correct.', path: ['comment'] });

export const hrReviewsQuerySchema = z.object({ weekStart: reportMonday.optional() }).strict();
export const hrReviewSaveSchema = z
  .object({
    packageId: uuidSchema,
    subjectId: uuidSchema,
    rating: z.number().int().min(1).max(10).nullable().default(null),
    consistencyNote: optionalText(1000),
    workAssessment: optionalText(2000),
    comments: optionalText(2000),
    recommendations: optionalText(2000),
    submit: z.boolean().default(false)
  })
  .strict()
  .refine(d => !d.submit || (d.rating !== null && ((d.workAssessment ?? '').trim() !== '' || (d.comments ?? '').trim() !== '')), {
    message: 'Give a rating and write the work assessment or your comments before submitting the review.',
    path: ['rating']
  });
export const hrConsolidatedSaveSchema = z.object({ weekStart: reportMonday, note: optionalText(4000), submit: z.boolean().default(false) }).strict();
export const hrReviewLogQuerySchema = z
  .object({ department: uuidSchema.optional(), search: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).default(1) })
  .strict();

const numberFilter = (max: number) => z.coerce.number().min(0).max(max).optional();
export const reportLeaderboardQuerySchema = z
  .object({
    periodType: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM']).default('WEEKLY'),
    from: isoDate.optional(),
    to: isoDate.optional(),
    category: z.enum(['TOP10', 'BOTTOM10', 'TOP_MEMBERS', 'LOWEST_MEMBERS', 'TOP_LEADS', 'LOWEST_LEADS', 'TOP_DEPARTMENTS', 'LOWEST_DEPARTMENTS', 'ALL']).default('TOP10'),
    department: uuidSchema.optional(),
    team: uuidSchema.optional(),
    designation: z.string().trim().max(120).optional(),
    role: z.enum(['TEAM_MEMBER', 'TEAM_LEAD', 'DEPARTMENT_HEAD']).optional(),
    person: uuidSchema.optional(),
    teamLead: uuidSchema.optional(),
    departmentHead: uuidSchema.optional(),
    operationsHead: uuidSchema.optional(),
    performance: z.enum(['STRONG', 'AVERAGE', 'NEEDS_ATTENTION', 'INSUFFICIENT_DATA']).optional(),
    ratingMin: numberFilter(10),
    ratingMax: numberFilter(10),
    complianceMin: numberFilter(100),
    complianceMax: numberFilter(100),
    completionMin: numberFilter(100),
    completionMax: numberFilter(100),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional()
  })
  .strict();
export const reportEmployeeProfileQuerySchema = z
  .object({ periodType: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM']).default('MONTHLY'), from: isoDate.optional(), to: isoDate.optional() })
  .strict();
export const reportAnalysisQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .strict()
  .refine(d => d.to >= d.from, { message: 'The period must end on or after its start.', path: ['to'] });
export const reportSettingsSchema = z
  .object({
    weights: z.object({
      taskCompletion: z.number().min(0).max(100), compliance: z.number().min(0).max(100), onTime: z.number().min(0).max(100),
      approvalQuality: z.number().min(0).max(100), hrRating: z.number().min(0).max(100)
    }).strict().refine(w => Object.values(w).some(v => v > 0), { message: 'At least one measure needs a weight above 0.' }),
    minTasks: z.number().int().min(1).max(100),
    minExpectedReports: z.number().int().min(1).max(100),
    workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7)
  })
  .strict();


// ---- HR Recruiter workspace ----------------------------------------------------------------------------------------------------------
export const RECRUITER_STAGES = [
  'NEW_APPLICATION', 'INITIAL_SCREENING', 'CALL_SCHEDULED', 'CALL_COMPLETED', 'TEST_PENDING', 'TEST_COMPLETED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED',
  'SELECTION_REVIEW', 'SELECTED', 'REJECTED', 'ON_HOLD'
] as const;
export const VACANCY_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'OPEN', 'ON_HOLD', 'CLOSED', 'FILLED'] as const;
export const CALL_OUTCOMES = ['ANSWERED', 'NO_ANSWER', 'CALL_BACK', 'NOT_INTERESTED', 'WRONG_NUMBER', 'INTERESTED', 'UNREACHABLE'] as const;
export const INTERVIEW_ROUNDS = ['HR', 'DEPARTMENT_HEAD', 'MANAGEMENT'] as const;
export const INTERVIEW_MODES = ['IN_PERSON', 'PHONE', 'VIDEO', 'OTHER'] as const;
export const INTERVIEW_RESULTS = ['PROCEED', 'SHORTLIST', 'REJECT', 'HOLD', 'FURTHER_EVALUATION'] as const;
export const REJECTION_CATEGORIES = ['SKILLS_MISMATCH', 'EXPERIENCE', 'ASSESSMENT', 'INTERVIEW', 'NOT_INTERESTED', 'POSITION_FILLED', 'OTHER'] as const;

const recruiterText = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters.`);
/** The filters every recruiter list shares; the database applies them (and the caller's own scope). */
export const recruiterFiltersSchema = z
  .object({
    posting: uuidSchema.optional(),
    department: uuidSchema.optional(),
    designation: recruiterText(120).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    search: recruiterText(120).optional(),
    stage: z.enum(RECRUITER_STAGES).optional(),
    status: z.enum(['SUBMITTED', 'SCREENING', 'ASSESSMENT', 'INTERVIEW', 'ON_HOLD', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'JOINING', 'TRAINING', 'COMPLETED']).optional(),
    assessment: z.enum(['NONE', 'PENDING', 'PASSED', 'FAILED']).optional(),
    interview: z.enum(['NONE', 'SCHEDULED', 'COMPLETED', 'CANCELLED']).optional(),
    recruiter: uuidSchema.optional(),
    result: z.enum(['SELECTED', 'REJECTED', 'ON_HOLD', 'PENDING']).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();
export type RecruiterFilters = z.infer<typeof recruiterFiltersSchema>;
export const recruiterVacanciesQuerySchema = z.object({ status: z.enum(VACANCY_STATUSES).optional(), department: uuidSchema.optional() }).strict();
export const recruiterPipelineQuerySchema = z.object({ posting: uuidSchema.optional() }).strict();
export const recruiterDecisionsQuerySchema = z.object({ view: z.enum(['READY', 'DECIDED']).default('READY') }).strict();
export const recruiterVacancyAssignSchema = z.object({ recruiter: uuidSchema.nullable() }).strict();
export const recruiterVacancyStatusSchema = z.object({ status: z.enum(VACANCY_STATUSES), note: recruiterText(500).optional() }).strict();
export const recruiterNoteSchema = z
  .object({ kind: z.enum(['NOTE', 'EVALUATION']).default('NOTE'), body: recruiterText(2000).min(1, 'Write the note.') })
  .strict();
export const recruiterStageSchema = z
  .object({ action: z.enum(['SCREEN', 'HOLD', 'RESUME', 'REQUEST_REVIEW', 'CLEAR_REVIEW']), comment: recruiterText(1000).optional() })
  .strict()
  .refine(v => v.action !== 'HOLD' || (v.comment ?? '').length >= 3, { message: 'Write the reason for putting the application on hold.', path: ['comment'] });
export const recruiterCallSchema = z
  .discriminatedUnion('action', [
    z.object({ action: z.literal('SCHEDULE'), scheduledAt: z.string().datetime({ offset: true }), note: recruiterText(1000).optional() }).strict(),
    z
      .object({
        action: z.literal('RECORD'),
        callId: uuidSchema.optional(),
        outcome: z.enum(CALL_OUTCOMES, { errorMap: () => ({ message: 'A call is completed only with its outcome. Choose one.' }) }),
        note: recruiterText(1000).optional(),
        followUpDate: isoDate.optional()
      })
      .strict()
  ])
  .superRefine((v, ctx) => {
    if (v.action === 'RECORD' && v.outcome === 'CALL_BACK' && !v.followUpDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose the follow-up date for a call-back.', path: ['followUpDate'] });
    }
  });
export const recruiterInterviewSchema = z
  .discriminatedUnion('action', [
    z
      .object({
        action: z.enum(['SCHEDULE', 'RESCHEDULE']),
        id: uuidSchema.optional(),
        round: z.enum(INTERVIEW_ROUNDS),
        scheduledAt: z.string().datetime({ offset: true }),
        location: recruiterText(1000).min(1, 'Enter where or how the interview takes place.'),
        mode: z.enum(INTERVIEW_MODES).optional(),
        interviewer: recruiterText(120).optional(),
        interviewerId: uuidSchema.optional()
      })
      .strict(),
    z.object({ action: z.enum(['CONFIRM', 'CANCEL']), id: uuidSchema, version: z.number().int().min(1) }).strict(),
    z
      .object({
        action: z.literal('COMPLETE'),
        id: uuidSchema,
        version: z.number().int().min(1),
        result: z.enum(INTERVIEW_RESULTS, { errorMap: () => ({ message: 'Record the interview result.' }) }),
        feedback: recruiterText(3000).optional()
      })
      .strict()
  ])
  .superRefine((v, ctx) => {
    if (v.action === 'RESCHEDULE' && !v.id) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose the interview to reschedule.', path: ['id'] });
  });
export const recruiterInviteSchema = z.object({ testId: uuidSchema, until: z.string().datetime({ offset: true }) }).strict();
export const recruiterDecisionSchema = z
  .object({ decision: z.enum(['SELECTED', 'REJECTED']), category: z.enum(REJECTION_CATEGORIES).optional(), reason: recruiterText(1000).optional() })
  .strict()
  .refine(v => v.decision !== 'REJECTED' || !!v.category || !!v.reason, { message: 'Choose a rejection category or write the reason.', path: ['category'] });
export const recruiterDecisionCorrectionSchema = z
  .object({ decision: z.enum(['SELECTED', 'REJECTED']), reason: recruiterText(1000).min(5, 'Write why the decision is corrected (at least 5 characters).') })
  .strict();
export const recruitmentEmailAdminQuerySchema = z
  .object({ status: z.enum(['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED', 'FAILED', 'SKIPPED', 'DRY_RUN']).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
  .strict();

// --- Department x function scopes, company-readable internal chat, delegated task detail (migrations 20261224000100-300) ---------------
/** How new internal (direct / group) chat messages are stored. Super Admin only. */
export const chatInternalModeSchema = z.object({ mode: z.enum(['STANDARD', 'E2EE'], { errorMap: () => ({ message: 'Choose STANDARD or E2EE.' }) }) }).strict();
const opsDivision = z.enum(['SALES', 'SUPPORT']).nullable();
/** An Operations Head's whole scope in one save: the operations function, the departments, a narrower function per department, who approves. */
export const operationsScopeApplySchema = z
  .object({
    function: opsDivision,
    departments: z
      .array(z.object({ departmentId: z.string().uuid(), division: opsDivision.default(null), primary: z.boolean().default(false) }).strict())
      .min(1, 'An Operations Head needs at least one department.')
      .max(40, 'Too many departments.')
  })
  .strict();
/** A Team Lead hands a Department Head's task to their own Team Members, each with their own share of the work (optional). */
export const taskDelegateSchema = z
  .object({
    assignments: z
      .array(z.object({ memberId: z.string().uuid(), work: z.string().trim().max(500, 'Keep each member’s share under 500 characters.').optional() }).strict())
      .min(1, 'Choose at least one team member.')
      .max(50, 'Too many team members at once.')
  })
  .strict();

// --- Team Lead direct scope and the multi-level leave chain (migrations 20261225000100-200) -----------------------------------
/** One step of a leave request: approve, reject (a reason is required) or send back for changes (a reason is required). */
export const leaveStageDecisionSchema = z
  .object({ decision: z.enum(['APPROVE', 'REJECT', 'REVISE']), note: optionalText(1000) })
  .strict()
  .refine(v => v.decision === 'APPROVE' || (!!v.note && v.note.length >= 3), { message: 'Give a reason.', path: ['note'] });
export const leaveResubmitSchema = z.object({ reason: trimmed(1000).min(3, 'Enter the reason for the leave.') }).strict();
/** Super Admin only: new requests follow the multi-level chain or the earlier two-step flow. */
export const leaveWorkflowSchema = z.object({ workflow: z.enum(['MULTI_LEVEL', 'TWO_STEP']) }).strict();
/** Super Admin only: the department-wide Support desk read of post-sale customers (off by default). */
export const supportDeskSchema = z.object({ departmentWide: z.boolean() }).strict();

// --- HR Recruiter: create / edit a vacancy (migration 20261227000200) ----------------------------------------------------------------
export const VACANCY_EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'INTERNSHIP', 'CONTRACT'] as const;
export const VACANCY_WORK_MODES = ['ONSITE', 'HYBRID', 'REMOTE'] as const;
const vacancyOptional = (max: number) => recruiterText(max).optional().transform(v => (v ? v : undefined));
/** The vacancy form of the HR Recruiter page; the database checks the same rules again (and the department, the caller and the version). */
export const recruiterVacancySaveSchema = z
  .object({
    title: recruiterText(120).min(2, 'Enter the job title / designation.'),
    departmentId: uuidSchema,
    openings: z.coerce.number().int('Enter a whole number of openings.').min(1, 'At least one opening.').max(500, 'At most 500 openings.'),
    description: recruiterText(15000).min(20, 'Describe the job in at least 20 characters.'),
    responsibilities: vacancyOptional(4000),
    skills: vacancyOptional(4000),
    qualifications: vacancyOptional(4000),
    experience: vacancyOptional(2000),
    employmentType: z.enum(VACANCY_EMPLOYMENT_TYPES, { message: 'Choose the employment type.' }),
    workMode: z.enum(VACANCY_WORK_MODES).optional(),
    location: recruiterText(200).min(1, 'Enter the job location.'),
    closesAt: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the application deadline as a date.').optional(),
    status: z.enum(['DRAFT', 'OPEN']).optional(),
    responsibleId: uuidSchema.optional(),
    version: z.coerce.number().int().min(1).optional()
  })
  .strict();
export type RecruiterVacancySaveInput = z.infer<typeof recruiterVacancySaveSchema>;

// --- Field Visit: live location, Field Visit leads -> Department Head -> Telecaller, retry-safe lead create (migration 20261228000100) ------
/** The existing lead create, with an optional id the browser makes once per form: sending the same id again returns the first lead. */
export const leadCreateRequestSchema = leadCreateSchema.extend({ clientRequestId: uuidSchema.optional() }).strict();
export type LeadCreateRequestInput = z.infer<typeof leadCreateRequestSchema>;
const trackPoint = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().int().min(0).max(100_000),
    recordedAt: z.string().datetime({ offset: true })
  })
  .strict();
export const fieldVisitTrackingStartSchema = trackPoint;
export const fieldVisitTrackingPointsSchema = z.object({ points: z.array(trackPoint).min(1).max(50) }).strict();
export const fieldVisitTrackingIssueSchema = z.object({ issue: z.enum(['PERMISSION_DENIED', 'POSITION_UNAVAILABLE', 'TIMEOUT']) }).strict();
export const fieldVisitTrackingBoardQuerySchema = z.object({ date: isoDate.optional() }).strict();
export const fieldVisitLeadQueueQuerySchema = z
  .object({ status: z.enum(['PENDING', 'ASSIGNED', 'ALL']).default('PENDING'), search: trimmed(120).optional(), ...pageParams })
  .strict();
export const fieldVisitLeadAssignSchema = z.object({ telecallerId: uuidSchema, note: optionalText(500) }).strict();

// --- Company chat directory: department filter (migration 20261228000300) ----------------------------------------------------------------
export const chatDirectoryQuerySchema = chatSearchQuerySchema.extend({ department: uuidSchema.optional() });

// ---------------------------------------------------------------------------
// Candidate portal: direct registration (no e-mail verification) - POST /candidate-auth/register
// ---------------------------------------------------------------------------
/** The same rules as the portal's sign-up form: the password is 10-72 characters, the mobile number a real Indian mobile. */
export const candidateRegisterSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your full name.').max(160, 'Use at most 160 characters.'),
    email: emailSchema,
    phone: mobileSchema,
    password: z.string().min(10, 'Use at least 10 characters.').max(72, 'Use at most 72 characters.')
  })
  .strict();
export type CandidateRegisterInput = z.infer<typeof candidateRegisterSchema>;

// --- Business partner requests from the careers website (migration 20270608000200) ---------------------------------------------------------
export const PARTNER_WHO = ['AGENCY', 'BUSINESS_OWNER', 'NETWORK', 'OTHER'] as const;
export const PARTNER_WAYS = ['REFER', 'SELL_SETUP', 'NOT_SURE'] as const;
export const PARTNER_STATUSES = ['NEW', 'CALLED', 'AGREED', 'CLOSED'] as const;
const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
export const partnerRequestSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name.').max(120, 'Use at most 120 characters.'),
    mobile: mobileSchema,
    email: z.preprocess(blankToNull, emailSchema.nullable().optional()),
    city: z.string().trim().max(80, 'Use at most 80 characters.').optional(),
    who: z.enum(PARTNER_WHO).nullable().optional(),
    way: z.enum(PARTNER_WAYS).nullable().optional()
  })
  .strict();
export const partnerRequestsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PARTNER_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1)
});
export const partnerRequestUpdateSchema = z.object({ status: z.enum(PARTNER_STATUSES), note: z.string().trim().max(2000, 'Keep the note under 2000 characters.').optional() }).strict();

// --- HR documents: NDA and Experience Letter (migration 20261229000200) -------------------------------------------------------------------
// The letters are drawn on the official templates by the server (server/hrDocuments). The browser sends only the values HR may edit; the
// employee, the joining date and the employee code always come from the HR record in the database.
export const HR_DOC_TYPES = ['NDA', 'EXPERIENCE', 'OFFER', 'INCREMENT'] as const;
export const HR_DOC_TITLES = ['Mr.', 'Miss', 'Mrs.', 'Ms.'] as const;
const hrDocDate = (label: string) =>
  isoDate.refine(v => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, `Enter a real date for ${label}.`);
/** Letters only (the documents are printed in a standard Latin font), so a name that cannot be printed is refused here, not silently changed. */
const hrDocName = (label: string) =>
  z.string().trim().min(2, `Enter ${label}.`).max(100, `${label} is too long.`)
    .transform(v => v.replace(/\s+/g, ' '))
    .refine(v => /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ .'\-]*$/.test(v), `${label} may contain letters, spaces, full stops, apostrophes and hyphens only.`);
const hrDocLine = (label: string, max: number) =>
  z.string().trim().min(2, `Enter ${label}.`).max(max, `${label} is too long.`)
    .transform(v => v.replace(/\s+/g, ' '))
    .refine(v => /^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,'&()/\-]*$/.test(v), `${label} contains a character that cannot be printed.`);
export const hrDocTypeSchema = z.enum(HR_DOC_TYPES);
export const hrDocEmployeeKeySchema = z.string().trim().min(3).max(80).regex(/^(HR:[A-Za-z0-9_.\-]+|[0-9a-fA-F-]{36})$/, 'Choose an employee from the list.');
export const hrDocPrefillQuerySchema = z.object({ employeeKey: hrDocEmployeeKeySchema, type: hrDocTypeSchema }).strict();
export const hrNdaFieldsSchema = z.object({ letterDate: hrDocDate('the agreement date'), employeeName: hrDocName('the employee name') }).strict();
export const hrExperienceFieldsSchema = z
  .object({
    letterDate: hrDocDate('the letter date'),
    title: z.enum(HR_DOC_TITLES, { errorMap: () => ({ message: 'Choose Mr., Miss, Mrs. or Ms.' }) }),
    employeeName: hrDocName('the employee name'),
    designation: hrDocLine('the designation', 80),
    lastWorkingDate: hrDocDate('the last working date'),
    signatoryName: hrDocName('the signatory name'),
    signatoryTitle: hrDocLine('the signatory title', 60)
  })
  .strict();
export const hrDocRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('NDA'), employeeKey: hrDocEmployeeKeySchema, fields: hrNdaFieldsSchema }).strict(),
  // the Experience Letter may carry its edited wording and the Offer Letter always does (block "HR letters" below, migration 20261231000700)
  z.object({ type: z.literal('EXPERIENCE'), employeeKey: hrDocEmployeeKeySchema, fields: z.lazy(() => hrExperienceLetterFieldsSchema) }).strict(),
  // the Offer Letter: a role-based template (20270206000100: the template, its version and the values) or the earlier master template
  z.object({ type: z.literal('OFFER'), employeeKey: hrDocEmployeeKeySchema, fields: z.lazy(() => z.union([hrRoleOfferFieldsSchema, hrOfferFieldsSchema])) }).strict(),
  // the Increment Letter (20270517000100): the salary amounts are checked and added up by the server (shared/hrIncrement.ts)
  z.object({ type: z.literal('INCREMENT'), employeeKey: hrDocEmployeeKeySchema, fields: z.lazy(() => hrIncrementFieldsSchema) }).strict()
]);
export const hrDocListQuerySchema = z.object({ employeeKey: hrDocEmployeeKeySchema.optional(), type: hrDocTypeSchema.optional() }).strict();

// ---- The Operations Head's daily drill-down by person (20261230000300): a department and a period of up to three months ----
export const operationsPeopleQuerySchema = z.object({ department: uuidSchema, from: isoDate, to: isoDate }).strict()
  .refine(q => q.to >= q.from, { message: 'The end date cannot be before the start date.', path: ['to'] });

// ---- Client support groups and message status (20261230000500) ----
export const chatReceiptsQuerySchema = z.object({ after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() }).strict();
export const clientSupportGroupSaveSchema = z.object({
  name: z.string().trim().max(80, 'Keep the group name under 80 characters.').optional().nullable(),
  add: z.array(uuidSchema).max(25, 'Add at most 25 people at once.').optional(),
  remove: z.array(uuidSchema).max(25, 'Remove at most 25 people at once.').optional()
}).strict();

// --- Paid leave after probation: balance, HR corrections, policy (migration 20261231000200) --------------------------------------------------
const halfDays = (min: number, max: number) => z.coerce.number().min(min).max(max).refine(n => Number.isInteger(n * 2), 'Use whole or half days.');
export const paidLeaveAdjustSchema = z
  .object({ kind: z.enum(['OPENING_BALANCE', 'CORRECTION']), days: halfDays(-400, 400).refine(n => n !== 0, 'Not zero.'), note: trimmed(500).min(5, 'Give the reason.') })
  .strict();
export const paidLeavePolicySchema = z
  .object({
    enabled: z.boolean(),
    monthlyDays: halfDays(0.5, 10),
    creditDay: z.coerce.number().int().min(1).max(28),
    partialMonthRule: z.enum(['NEXT_FULL_MONTH', 'EFFECTIVE_MONTH']),
    startMonth: isoDate.nullable().optional()
  })
  .strict()
  .refine(v => !v.enabled || !!v.startMonth, { message: 'Choose the first month to credit.', path: ['startMonth'] });
export const confirmationDateSchema = z.object({ effectiveDate: isoDate, note: trimmed(500).min(5, 'Give the reason for the change.') }).strict();
export const paidLeaveListQuerySchema = z.object({ search: trimmed(120).optional() }).strict();

// --- HR letters: the Offer Letter, editable wording, versioned master templates (migration 20261231000700) ----------------------------------
// The wording is the official letters' (shared/hrLetters.ts). HR may edit it per letter, and HR leadership may save new master versions; the
// placeholders must be ones the letter knows, and everything must be printable (the renderer refuses what the PDF font cannot print).
const letterText = (label: string, max: number, min = 1) =>
  z.string().transform(v => v.replace(/\s+/g, ' ').trim()).pipe(z.string().min(min, `Enter ${label}.`).max(max, `${label} is too long (at most ${max} characters).`));
const letterList = (label: string, max: number, maxItems: number, minItems = 0) =>
  z.array(letterText(label, max)).min(minItems, `Add at least ${minItems} ${label}.`).max(maxItems, `At most ${maxItems} ${label}.`);
const withKnownPlaceholders = <T extends HrOfferContent | HrExperienceContent>(type: HrLetterType) => (c: T, ctx: z.RefinementCtx) => {
  const bad = unknownPlaceholders(type, c);
  if (bad.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown placeholder${bad.length > 1 ? 's' : ''}: ${bad.map(b => `{${b}}`).join(', ')}.` });
};
export const hrOfferContentSchema = z
  .object({
    subject: letterText('the subject', 200),
    salutation: letterText('the salutation', 120),
    paragraphs: letterList('paragraphs', 1500, 6, 1),
    responsibilitiesHeading: letterText('the responsibilities heading', 60),
    responsibilities: letterList('responsibilities', 300, 15),
    termsHeading: letterText('the terms heading', 60),
    terms: z.array(z.object({ label: letterText('the term name', 60), value: letterText('the term value', 200) }).strict()).min(1, 'Add at least one employment term.').max(15, 'At most 15 employment terms.'),
    closing: letterList('closing paragraphs', 600, 4),
    signOff: letterText('the sign-off', 80),
    acceptanceHeading: letterText('the acceptance heading', 60),
    acceptance: letterText('the acceptance text', 800)
  })
  .strict()
  .superRefine(withKnownPlaceholders<HrOfferContent>('OFFER'));
export const hrExperienceContentSchema = z
  .object({
    greeting: letterText('the greeting', 120),
    paragraphs: letterList('paragraphs', 1500, 6, 1),
    signOff: letterText('the closing word', 60)
  })
  .strict()
  .superRefine(withKnownPlaceholders<HrExperienceContent>('EXPERIENCE'));
const hrDocMoney = (label: string) =>
  z.string().trim().min(1, `Enter ${label}.`).max(80, `${label} is too long.`).transform(v => v.replace(/\s+/g, ' '))
    .refine(v => /^[A-Za-z0-9₹ .,'&()/\-+]+$/.test(v), `${label} may contain letters, digits, ₹ and . , / - ( ) only.`);
export const hrOfferFieldsSchema = z
  .object({
    letterDate: hrDocDate('the letter date'),
    employeeName: hrDocName('the employee name'),
    designation: hrDocLine('the designation', 80),
    department: hrDocLine('the department', 80),
    employmentType: hrDocLine('the employment type', 40),
    joiningDate: hrDocDate('the date of joining'),
    salary: hrDocMoney('the salary'),
    probation: hrDocLine('the probation period', 40),
    reportingTo: hrDocLine('the reporting manager', 80),
    signatoryName: hrDocName('the signatory name'),
    content: hrOfferContentSchema,
    templateVersion: z.number().int().min(1)
  })
  .strict();
export const hrExperienceLetterFieldsSchema = hrExperienceFieldsSchema.extend({
  content: hrExperienceContentSchema.optional(),
  templateVersion: z.number().int().min(1).optional()
}).strict();
// --- HR letters: the Increment Letter (migration 20270517000100) --------------------------------------------------------------------------
const hrIncrementText = (label: string, max: number) =>
  z.string().transform(v => v.replace(/\s+/g, ' ').trim()).pipe(z.string().min(1, `Enter ${label}.`).max(max, `${label} is too long (at most ${max} characters).`));
export const hrIncrementContentSchema = z
  .object({
    subject: hrIncrementText('the subject', 120),
    salutation: hrIncrementText('the salutation', 120),
    paragraphs: z.array(hrIncrementText('the paragraph', 800)).min(1, 'Add at least one paragraph.').max(4, 'At most 4 paragraphs.'),
    closing: z.array(hrIncrementText('the closing paragraph', 800)).max(4, 'At most 4 closing paragraphs.'),
    signOff: hrIncrementText('the sign-off', 80),
    signedBy: hrIncrementText('the signed-by line', 80)
  })
  .strict()
  .superRefine((c, ctx) => { for (const m of incrementWordingProblems(c)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: m }); });
const hrIncrementAmount = (label: string) =>
  z.number({ invalid_type_error: `Enter ${label} in whole rupees.`, required_error: `Enter ${label}.` }).int(`Enter ${label} in whole rupees.`)
    .min(1, `${label[0].toUpperCase()}${label.slice(1)} must be more than zero.`).max(OFFER_MAX_AMOUNT, `${label[0].toUpperCase()}${label.slice(1)} is too large.`);
export const hrIncrementFieldsSchema = z
  .object({
    letterDate: hrDocDate('the letter date'),
    incrementEffectiveDate: hrDocDate('the increment effective date'),
    previousMonthlySalary: hrIncrementAmount('the previous monthly salary'),
    incrementAmount: hrIncrementAmount('the increment amount'),
    remarks: z.string().transform(v => v.replace(/\s+/g, ' ').trim()).pipe(
      z.string().max(INCREMENT_REMARKS_MAX, `The remarks are too long (at most ${INCREMENT_REMARKS_MAX} characters).`).refine(v => !/[{}*]/.test(v), 'The remarks cannot contain { } or *.')
    ).optional(),
    content: z.lazy(() => hrIncrementContentSchema).optional()
  })
  .strict()
  .superRefine((f, ctx) => {
    const r = computeIncrement(f.previousMonthlySalary, f.incrementAmount);
    if (!r.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.message, path: ['incrementAmount'] });
  });
export const hrLetterTypeSchema = z.enum(['OFFER', 'EXPERIENCE']);
export const hrLetterTemplateSaveSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('OFFER'), content: hrOfferContentSchema, baseVersion: z.number().int().min(1), note: z.string().trim().max(200).optional() }).strict(),
  z.object({ type: z.literal('EXPERIENCE'), content: hrExperienceContentSchema, baseVersion: z.number().int().min(1), note: z.string().trim().max(200).optional() }).strict()
]);
export const hrLetterTemplateVersionParamSchema = z.coerce.number().int().min(1).max(100000);

// --- HR employee files (migration 20261231000800_hr_employee_files.sql); the database enforces the same rules again ------------------------
export const hrEmployeeFileKindSchema = z.enum(HR_EMPLOYEE_FILE_KINDS, { errorMap: () => ({ message: 'Choose what kind of document this is.' }) });
export const hrEmployeeFileUploadSchema = z
  .object({
    employeeKey: hrDocEmployeeKeySchema,
    kind: hrEmployeeFileKindSchema,
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200, 'The file name is too long (up to 200 characters).'),
    mimeType: z.enum(HR_EMPLOYEE_FILE_MIME_TYPES, { errorMap: () => ({ message: 'Upload a PDF, JPG, PNG, Word (.docx) or e-mail (.eml) file.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(HR_EMPLOYEE_FILE_MAX_BYTES, `Files can be at most ${HR_EMPLOYEE_FILE_MAX_LABEL}.`),
    leaveRef: z.string().trim().max(100).optional().nullable().transform(v => v || null),
    note: z.string().trim().max(500, 'The note can be at most 500 characters.').optional().nullable().transform(v => v || null)
  })
  .strict()
  .refine(v => !(v.kind === 'LEAVE_MAIL' || v.kind === 'LEAVE_CANCELLATION_MAIL') || !!v.leaveRef, {
    message: 'A leave mail must name the leave it belongs to.',
    path: ['leaveRef']
  });
export const hrEmployeeFileListQuerySchema = z.object({ employeeKey: hrDocEmployeeKeySchema }).strict();

/** The type to declare for a file the browser picked: its own type, or (empty / generic, common for .eml and .docx) from the extension. */
export function hrEmployeeFileMimeOf(fileName: string, browserType: string): HrEmployeeFileMimeType | null {
  const t = (browserType || '').toLowerCase();
  if ((HR_EMPLOYEE_FILE_MIME_TYPES as readonly string[]).includes(t)) return t as HrEmployeeFileMimeType;
  const ext = fileName.toLowerCase().split('.').pop() || '';
  const byExt: Record<string, HrEmployeeFileMimeType> = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', eml: 'message/rfc822'
  };
  return byExt[ext] ?? null;
}

// ---------------------------------------------------------------------------
// Meetings (Google Calendar, booking links, CEO approval)
// ---------------------------------------------------------------------------
const isoInstant = z.string().trim().max(40).refine(v => !Number.isNaN(Date.parse(v)) && /T/.test(v), 'Use a date and time (ISO 8601).');
export const CALENDAR_MEETING_KINDS = ['APPOINTMENT', 'DEMO', 'MEETING', 'INTERVIEW', 'CEO_MEETING'] as const;
export const CALENDAR_MEETING_MODES = ['GOOGLE_MEET', 'ONLINE_LINK', 'IN_PERSON', 'PHONE'] as const;
const meetingGuestSchema = z.object({
  name: optionalText(200),
  email: emailSchema,
  phone: z.preprocess(v => (v === '' ? null : v), phoneSchema.nullable().optional())
}).strict();

export const meetingCreateSchema = z.object({
  title: trimmed(200).min(2, 'Give the meeting a title.'),
  description: optionalText(4000),
  /** Extra message to the CEO with a request for their time (the agenda is the description). */
  message: optionalText(2000),
  kind: z.enum(CALENDAR_MEETING_KINDS).default('MEETING'),
  hostId: uuidSchema.optional().nullable(),
  startsAt: isoInstant,
  endsAt: isoInstant,
  timezone: optionalText(64),
  mode: z.enum(CALENDAR_MEETING_MODES).default('GOOGLE_MEET'),
  location: optionalText(500),
  meetLink: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'Use an https:// link.').nullable().optional()),
  customerId: uuidSchema.optional().nullable(),
  attendeeIds: z.array(uuidSchema).max(30, 'Invite at most 30 colleagues.').default([]),
  guests: z.array(meetingGuestSchema).max(30, 'Invite at most 30 guests.').default([]),
  allowOverlap: z.boolean().default(false)
}).strict()
  .refine(v => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: 'The meeting must end after it starts.', path: ['endsAt'] })
  .refine(v => v.mode !== 'ONLINE_LINK' || !!v.meetLink, { message: 'Give the meeting link.', path: ['meetLink'] });

export const meetingListQuerySchema = z.object({
  from: isoInstant,
  to: isoInstant,
  hostId: uuidSchema.optional()
}).strict().refine(v => Date.parse(v.to) > Date.parse(v.from), { message: '"to" must be after "from".', path: ['to'] });

export const meetingRescheduleSchema = z.object({
  startsAt: isoInstant,
  endsAt: isoInstant,
  note: optionalText(1000),
  version: z.number().int().min(1).optional()
}).strict().refine(v => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: 'The meeting must end after it starts.', path: ['endsAt'] });

export const calendarMeetingCancelSchema = z.object({ reason: optionalText(1000), version: z.number().int().min(1).optional() }).strict();
export const meetingCompleteSchema = z.object({ note: optionalText(1000) }).strict();
export const meetingDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'DECLINE', 'PROPOSE']),
  note: optionalText(1000),
  startsAt: isoInstant.optional().nullable(),
  endsAt: isoInstant.optional().nullable(),
  version: z.number().int().min(1).optional()
}).strict().refine(v => v.decision !== 'PROPOSE' || (!!v.startsAt && !!v.endsAt && Date.parse(v.endsAt) > Date.parse(v.startsAt)),
  { message: 'Propose a start and an end time.', path: ['startsAt'] });
export const meetingProposalAnswerSchema = z.object({ accept: z.boolean() }).strict();
export const meetingResponseSchema = z.object({ response: z.enum(['ACCEPTED', 'DECLINED', 'TENTATIVE']) }).strict();
/** The dashboard sections of the meeting requests with the CEO. */
export const ceoRequestsQuerySchema = z.object({
  section: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'RESCHEDULED', 'ALL']).default('ALL'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();
export const meetingDirectoryQuerySchema = z.object({ search: optionalText(100) }).strict();
// ---- Live meeting availability (migration 20270116000400): Enter Meeting may name the meeting being entered ----
export const meetingPresenceEnterSchema = z.object({ meetingId: uuidSchema.nullable().optional() }).strict();
/** The Super Admin's fixed meeting-room link (20270128000100): https, or empty to remove it. */
/** HR marks (or undoes) the CEO's office arrival; ceoId only when there is more than one CEO (20270128000300) */
export const ceoArrivalSchema = z.object({ ceoId: uuidSchema.optional() }).strict();
export const meetingRoomLinkSchema = z.object({ roomLink: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'Use an https:// link.').nullable()) }).strict();
/** GET /meetings/presence?ids=a,b,c: the live status of up to 100 colleagues (20270122000100); without ids, one's own. */
export const meetingPresenceQuerySchema = z.object({
  ids: z.preprocess(v => (typeof v === 'string' ? v.split(',').map(x => x.trim()).filter(Boolean) : v), z.array(uuidSchema).min(1).max(100)).optional()
}).strict();
export const meetingBusySchema = z.object({
  profileIds: z.array(uuidSchema).min(1).max(30),
  from: isoInstant,
  to: isoInstant
}).strict().refine(v => Date.parse(v.to) > Date.parse(v.from) && Date.parse(v.to) - Date.parse(v.from) <= 62 * 86_400_000,
  { message: 'Ask for at most 62 days.', path: ['to'] });

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
export const meetingAvailabilitySchema = z.object({
  timezone: trimmed(64).min(1),
  availability: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: hhmm, end: hhmm }).strict()
    .refine(w => w.end > w.start, { message: 'Each window must end after it starts.' })).max(50)
}).strict();

export const meetingBookingLinkSchema = z.object({
  id: uuidSchema.optional().nullable(),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/, 'Use 4-64 lowercase letters, digits or dashes.'),
  title: trimmed(120).min(2, 'Give the link a title.'),
  description: optionalText(2000),
  kind: z.enum(CALENDAR_MEETING_KINDS).optional(),
  durationMinutes: z.number().int().min(10).max(480).default(30),
  bufferMinutes: z.number().int().min(0).max(120).default(0),
  minNoticeMinutes: z.number().int().min(0).max(20160).default(120),
  maxDaysAhead: z.number().int().min(1).max(180).default(30),
  mode: z.enum(['GOOGLE_MEET', 'IN_PERSON', 'PHONE']).default('GOOGLE_MEET'),
  location: optionalText(300),
  requiresApproval: z.boolean().default(false),
  isActive: z.boolean().default(true)
}).strict();

export const meetingDelegatesSchema = z.object({ delegateIds: z.array(uuidSchema).max(10, 'Name at most 10 delegates.') }).strict();

/** A guest booking through a public link. `website` is a honeypot: people never fill it in, bots do. */
export const publicBookingSchema = z.object({
  startsAt: isoInstant,
  name: trimmed(200).min(2, 'Give your name.'),
  email: emailSchema,
  phone: z.preprocess(v => (v === '' ? null : v), phoneSchema.nullable().optional()),
  notes: optionalText(2000),
  website: z.string().max(200).optional()
}).strict();
export const publicBookingCancelSchema = z.object({ reason: optionalText(1000) }).strict();
// the client's own demo (/book/demo/<token>, docs/DEMO_WHATSAPP.md)
export const publicDemoSlotsQuerySchema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.').refine(v => !Number.isNaN(Date.parse(v)), 'Choose a date.').optional() }).strict();
export const publicDemoRescheduleSchema = z.object({ startsAt: isoInstant }).strict();
export const bookingSlugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/, 'Unknown booking link.');
// --- Candidate Portal abuse protection (docs/ABUSE_PROTECTION.md) ------------------------------------------------------------------------
// POST /api/v1/candidate-auth/guard: the portal asks before a sign-in, a reset link or an application. The Turnstile token travels in the
// x-turnstile-token header, the visitor's address in the signed x-portal-client-* headers.
export const CANDIDATE_GUARD_ACTIONS = ['sign_in', 'reset', 'apply'] as const;
export const candidateGuardSchema = z
  .object({
    action: z.enum(CANDIDATE_GUARD_ACTIONS),
    email: z.string().trim().max(254).optional()
  })
  .strict();
export type CandidateGuardInput = z.infer<typeof candidateGuardSchema>;

// ---------------------------------------------------------------------------
// Upload Leads (docs/LEAD_UPLOAD.md). Each row is checked with the Add Lead rules (leadUploadLeadSchema reuses leadCreateSchema's fields);
// a row that fails is reported with its row number, it never fails the whole request.
// ---------------------------------------------------------------------------
export const LEAD_UPLOAD_MAX_ROWS = 5000;
/** rows imported per request (each request is one database transaction) */
export const LEAD_UPLOAD_CHUNK_ROWS = 100;
const leadUploadCell = z.preprocess(
  v => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v),
  z.string().max(5000, 'A value in this row is too long.')
);
export const leadUploadRawRowSchema = z
  .object({
    row: z.number().int().min(1).max(1_000_000),
    name: leadUploadCell, contactPerson: leadUploadCell, phone: leadUploadCell, email: leadUploadCell, company: leadUploadCell,
    businessType: leadUploadCell, location: leadUploadCell, services: leadUploadCell, leadSource: leadUploadCell,
    description: leadUploadCell, followUpDate: leadUploadCell, assignee: leadUploadCell
  })
  .strict();
const uniqueRowNumbers = (rows: { row: number }[]) => new Set(rows.map(r => r.row)).size === rows.length;
export const leadUploadCheckSchema = z
  .object({ rows: z.array(leadUploadRawRowSchema).min(1, 'The file has no lead rows.').max(LEAD_UPLOAD_MAX_ROWS, `A file can have at most ${LEAD_UPLOAD_MAX_ROWS} leads. Split it into smaller files.`) })
  .strict()
  .refine(v => uniqueRowNumbers(v.rows), { message: 'Each row number can appear once.' });
export const leadUploadStartSchema = z
  .object({
    clientRequestId: uuidSchema,
    fileName: trimmed(200).min(1, 'The file name is missing.'),
    fileType: z.enum(['XLSX', 'CSV'], { errorMap: () => ({ message: 'Upload an Excel (.xlsx) or CSV (.csv) file.' }) }),
    fileHash: z.string().regex(/^[0-9a-f]{64}$/, 'The file could not be identified.'),
    totalRows: z.number().int().min(1).max(LEAD_UPLOAD_MAX_ROWS)
  })
  .strict();
export const leadUploadRowsSchema = z
  .object({ rows: z.array(leadUploadRawRowSchema).min(1).max(LEAD_UPLOAD_CHUNK_ROWS * 2) })
  .strict()
  .refine(v => uniqueRowNumbers(v.rows), { message: 'Each row number can appear once.' });
/** The lead values of one row, with the same rules as the Add Lead form. */
export const leadUploadLeadSchema = z
  .object({
    name: leadCreateSchema.shape.name,
    company: leadCreateSchema.shape.company,
    phone: leadCreateSchema.shape.phone,
    email: leadCreateSchema.shape.email,
    city: leadCreateSchema.shape.city,
    businessCategory: leadCreateSchema.shape.businessCategory,
    leadSource: leadCreateSchema.shape.leadSource,
    nextFollowUpAt: leadCreateSchema.shape.nextFollowUpAt,
    notes: leadCreateSchema.shape.notes
  })
  .strict();
export type LeadUploadLeadInput = z.infer<typeof leadUploadLeadSchema>;

// ---- BolifyAI panel recharge reminder calls (monitoring list for the Super Admin and HR staff) -------------------------------------------
export const REMINDER_CALL_FILTERS = ['ALL', 'STAGE_7', 'STAGE_5', 'STAGE_1', 'PENDING', 'SUBMITTED', 'FAILED', 'COMPLETED', 'SKIPPED'] as const;
export const reminderCallListQuerySchema = z
  .object({
    filter: z.enum(REMINDER_CALL_FILTERS).default('ALL'),
    page: z.coerce.number().int().min(1).max(5000).default(1),
    pageSize: z.coerce.number().int().min(10).max(100).default(50)
  })
  .strict();
export type ReminderCallListQuery = z.infer<typeof reminderCallListQuerySchema>;

// ---- AI Design Studio (migration 20270110000100) -------------------------------------------------------------------------------------------
// The browser sends no role, team or reviewer: the ads_* database functions read those from the login. The database checks every value again.
const adsLinkSchema = z
  .object({ name: trimmed(120).optional(), url: z.string().trim().max(500).regex(/^https?:\/\/\S+$/i, 'An attachment link must start with http:// or https://.') })
  .strict();
const adsLinks = z.array(adsLinkSchema).max(5, 'Add up to 5 attachment links.');
const adsOptionalId = z.preprocess(v => (v === '' || v === null ? undefined : v), uuidSchema.optional());
const adsPriority = z.enum(ADS_PRIORITIES);
const adsRequiredText = (max: number, what: string) => z.string().trim().min(1, `Enter the ${what}.`).max(max);

const adsClientFields = {
  clientName: adsRequiredText(150, 'client name'),
  companyName: optionalText(150),
  contactPerson: optionalText(150),
  contactNumber: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), phoneSchema.nullable().optional()),
  email: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), emailSchema.nullable().optional()),
  businessAddress: optionalText(500),
  requirements: optionalText(4000),
  designService: optionalText(200),
  workDescription: optionalText(4000),
  remarks: optionalText(2000),
  attachments: adsLinks.optional()
};
export const adsClientCreateSchema = z.object(adsClientFields).strict();
export type AdsClientCreateInput = z.infer<typeof adsClientCreateSchema>;
export const adsClientUpdateSchema = z.object({ ...adsClientFields, status: z.enum(['ACTIVE', 'INACTIVE']) }).partial().strict();
export type AdsClientUpdateInput = z.infer<typeof adsClientUpdateSchema>;
export const adsClientListQuerySchema = z.object({ search: trimmed(100).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).strict();

export const adsNoticeCreateSchema = z
  .object({
    clientId: uuidSchema,
    title: adsRequiredText(200, 'notice title'),
    category: z.enum(ADS_NOTICE_CATEGORIES),
    description: adsRequiredText(4000, 'notice description'),
    priority: adsPriority.default('MEDIUM'),
    assignedTo: adsOptionalId
  })
  .strict();
export type AdsNoticeCreateInput = z.infer<typeof adsNoticeCreateSchema>;
export const adsNoticeStatusSchema = z.object({ status: z.enum(ADS_NOTICE_STATUSES) }).strict();
export const adsNoticeListQuerySchema = z.object({ clientId: adsOptionalId, status: z.enum(ADS_NOTICE_STATUSES).optional() }).strict();

export const adsAssignmentCreateSchema = z
  .object({
    clientId: adsOptionalId,
    parentId: adsOptionalId,
    assigneeId: uuidSchema,
    title: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v), trimmed(200).optional()),
    description: optionalText(4000),
    instructions: optionalText(2000),
    priority: adsPriority.optional(),
    dueDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    attachments: adsLinks.optional()
  })
  .strict();
export type AdsAssignmentCreateInput = z.infer<typeof adsAssignmentCreateSchema>;
export const adsAssignmentListQuerySchema = z
  .object({ view: z.enum(['mine', 'team', 'all']).default('all'), status: z.enum(ADS_ASSIGNMENT_STATUSES).optional(), clientId: adsOptionalId })
  .strict();
export const adsAssignmentStatusSchema = z
  .object({ status: z.enum(ADS_ASSIGNMENT_STATUSES), progress: z.coerce.number().int().min(0).max(100).optional(), note: optionalText(2000) })
  .strict();
export const adsAssignmentUpdateSchema = z
  .object({ dueDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable()).optional(), priority: adsPriority.optional(), instructions: optionalText(2000) })
  .strict();
export const adsAssignmentReassignSchema = z.object({ assigneeId: uuidSchema, note: optionalText(500) }).strict();

export const adsReportSchema = z
  .object({
    id: adsOptionalId,
    reportDate: z.preprocess(v => (v === '' ? undefined : v), isoDate.optional()),
    clientId: adsOptionalId,
    assignmentId: adsOptionalId,
    // (20270308000100) Work Completed / Work Pending / Additional Note (remarks): optional, at least one, with word limits
    workCompleted: optionalText(4000),
    workInProgress: optionalText(4000),
    pendingWork: optionalText(4000),
    challenges: optionalText(4000),
    remarks: optionalText(2000),
    attachments: adsLinks.optional(),
    clientRequestId: trimmed(80).optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    // (20270312000100) Work Completed is required (10 to 150 words); the minimum replaces the "at least one field" rule
    addReportWordIssues(ctx, { workCompleted: v.workCompleted ?? undefined, pendingWork: v.pendingWork ?? undefined, remarks: v.remarks ?? undefined });
  });
export type AdsReportInput = z.infer<typeof adsReportSchema>;
export const adsReportListQuerySchema = z
  .object({
    view: z.enum(['mine', 'team', 'all']).default('mine'),
    status: z.enum(ADS_REPORT_STATUSES).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    clientId: adsOptionalId,
    authorId: adsOptionalId,
    leadId: adsOptionalId
  })
  .strict();
export const adsReportReviewSchema = z.object({ decision: z.enum(['APPROVE', 'RETURN']), remarks: optionalText(2000) }).strict();

export const adsIssueCreateSchema = z
  .object({
    title: adsRequiredText(200, 'issue title'),
    category: z.enum(ADS_ISSUE_CATEGORIES),
    description: adsRequiredText(4000, 'description'),
    clientId: adsOptionalId,
    assignmentId: adsOptionalId,
    priority: adsPriority.default('MEDIUM'),
    attachments: adsLinks.optional(),
    clientRequestId: trimmed(80).optional()
  })
  .strict();
export type AdsIssueCreateInput = z.infer<typeof adsIssueCreateSchema>;
export const adsIssueListQuerySchema = z.object({ view: z.enum(['mine', 'team', 'all']).default('mine'), status: z.enum(ADS_ISSUE_STATUSES).optional() }).strict();
export const adsIssueUpdateSchema = z
  .object({ status: z.enum(ADS_ISSUE_STATUSES).optional(), note: optionalText(2000) })
  .strict()
  .refine(v => v.status !== undefined || (v.note !== undefined && v.note !== null), { message: 'Write a response or choose a status.' });
export const adsIssueEscalateSchema = z.object({ note: optionalText(2000) }).strict();


// ---- AI Studio (migration 20270105000100) -------------------------------------------------------------------------------------------------
export const aiStudioProjectSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the project name (at least 2 characters).').max(120, 'The project name can have at most 120 characters.'),
    description: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The description can have at most 2000 characters.').nullable().optional()),
    status: z.enum(AI_STUDIO_PROJECT_STATUSES).optional(),
    /** Left out = the deadline stays as it is; null (or an empty string) = no deadline; a time with its offset (+05:30) = due then. Only the Super Admin / Department Head. */
    deadlineAt: z.preprocess(v => (v === '' ? null : v), z.string().datetime({ offset: true, message: 'Enter the deadline as a date and time.' }).nullable().optional())
  })
  .strict();
export type AiStudioProjectInput = z.infer<typeof aiStudioProjectSchema>;

/** One or many Team Members to one Team Lead (the Super Admin / Department Head). */
export const aiStudioAssignLeadSchema = z.object({ memberIds: z.array(uuidSchema).min(1, 'Select at least one Team Member.').max(200, 'Select at most 200 Team Members at a time.'), leadId: uuidSchema }).strict();
export const aiStudioSetLeadSchema = z.object({ leadId: uuidSchema }).strict();
export const aiStudioProjectAssignSchema = z.object({ profileId: uuidSchema, assign: z.boolean().default(true) }).strict();

const aiStudioLinks = z.array(z.string().trim().max(500).regex(/^https?:\/\/\S+$/i, 'An attachment must be a link that starts with http:// or https://.')).max(5, 'Add at most 5 links.');

export const aiStudioTaskCreateSchema = z
  .object({
    projectId: uuidSchema,
    assigneeId: uuidSchema,
    title: z.string().trim().min(1, 'Enter the task title.').max(200, 'The title can have at most 200 characters.'),
    description: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'The description can have at most 4000 characters.').nullable().optional()),
    priority: z.enum(AI_STUDIO_PRIORITIES).default('MEDIUM'),
    dueDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    attachments: aiStudioLinks.optional()
  })
  .strict();
export type AiStudioTaskCreateInput = z.infer<typeof aiStudioTaskCreateSchema>;

export const aiStudioTaskEditSchema = aiStudioTaskCreateSchema.omit({ projectId: true, assigneeId: true, attachments: true });

/** The assignee's progress: complete needs details (the note); the percentage matters until then. */
export const aiStudioTaskUpdateSchema = z
  .object({
    status: z.enum(['IN_PROGRESS', 'ON_HOLD', 'COMPLETED']),
    progress: z.coerce.number().int().min(0, 'Progress is between 0 and 100.').max(100, 'Progress is between 0 and 100.').default(0),
    note: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The note can have at most 2000 characters.').nullable().optional()),
    attachments: aiStudioLinks.optional()
  })
  .strict()
  .refine(v => v.status === 'COMPLETED' || v.progress <= 99, { message: 'Progress below 100: complete the task to reach 100.', path: ['progress'] })
  .refine(v => v.status !== 'COMPLETED' || (v.note ?? '').length >= 3, { message: 'Describe what was completed before you complete the task.', path: ['note'] })
  .refine(v => v.status !== 'ON_HOLD' || (v.note ?? '').length >= 1, { message: 'Say why the task is on hold.', path: ['note'] });

export const aiStudioTasksQuerySchema = z
  .object({
    scope: z.enum(['mine', 'ongoing', 'team']).default('mine'),
    projectId: uuidSchema.optional(),
    status: z.enum([...AI_STUDIO_TASK_STATUSES, 'OPEN', 'OVERDUE']).optional(),
    // 20270221000100: my team's tasks or cross-team ones
    kind: z.enum(['STANDARD', 'CROSS_TEAM']).optional(),
    assigneeId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).max(5000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();

export const aiStudioReportSchema = z
  .object({
    projectId: uuidSchema,
    taskId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    reportDate: isoDate,
    workCompleted: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional()),
    workInProgress: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional()),
    pendingWork: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional()),
    blockers: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional()),
    remarks: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional()),
    /** true: send it for approval now; false: keep it as a draft. */
    submit: z.boolean().default(false)
  })
  .strict()
  .refine(v => !v.submit || (v.workCompleted ?? '').length > 0, { message: 'Describe the work completed today before you submit.', path: ['workCompleted'] })
  // (20270308000100) the same word limits as every daily report (this older one-task form is only used to correct reports made with it)
  .superRefine((v, ctx) => { if (v.submit) addReportWordIssues(ctx, { workCompleted: v.workCompleted ?? undefined, pendingWork: v.pendingWork ?? undefined, remarks: v.remarks ?? undefined }); });
export type AiStudioReportInput = z.infer<typeof aiStudioReportSchema>;

export const aiStudioReportReviewSchema = z
  .object({
    // REJECT (20270302000100): the Team Lead's final "no", with a reason
    decision: z.enum(['APPROVE', 'RETURN', 'REJECT']),
    comment: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The remarks can have at most 2000 characters.').nullable().optional())
  })
  .strict()
  .refine(v => v.decision !== 'RETURN' || (v.comment ?? '').length >= 3, { message: 'Write the remarks the employee should act on.', path: ['comment'] });
// ---- AI Studio Performance Management (20270214000100): the Team Lead corrects a report waiting for their approval ----
const aiReportPart = z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional());
export const aiStudioReportLeadEditSchema = z
  .object({
    /** Empty is allowed for a consolidated report whose tasks carry the work (20270219000100); the database refuses it otherwise. */
    workCompleted: aiReportPart,
    workInProgress: aiReportPart, pendingWork: aiReportPart, blockers: aiReportPart, remarks: aiReportPart,
    reason: z.string().trim().min(5, 'Say why you changed the report (at least 5 characters); the team member reads it.').max(1000, 'The reason can have at most 1000 characters.')
  })
  .strict();

export const aiStudioReportsQuerySchema = z
  .object({
    view: z.enum(['mine', 'team', 'department']).default('mine'),
    projectId: uuidSchema.optional(),
    status: z.enum(AI_STUDIO_REPORT_STATUSES).optional(),
    leadId: uuidSchema.optional(),
    authorId: uuidSchema.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).max(5000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    /** 20270219000100: reports with blockers / with a task given by another Team Lead ('true' / 'false'). */
    blockers: z.enum(['true', 'false']).transform(v => v === 'true').optional(),
    crossTeam: z.enum(['true', 'false']).transform(v => v === 'true').optional()
  })
  .strict();

// ---- AI Studio consolidated daily report (20270219000100): built from the work recorded on the tasks ----
const aiTaskIds = z.array(uuidSchema).max(30, 'A daily report can have at most 30 tasks.').default([]);
const aiDailyPart = z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Each part of the report can have at most 4000 characters.').nullable().optional());
export const aiStudioDailyReportOptionsQuerySchema = z.object({ date: isoDate }).strict();
export const aiStudioDailyReportPreviewSchema = z.object({ reportDate: isoDate, taskIds: aiTaskIds }).strict();
export const aiStudioDailyReportSchema = z
  .object({
    reportDate: isoDate,
    taskIds: aiTaskIds,
    /** Only what is NOT already in the tasks: additional work, pending work, blockers, tomorrow's plan, remarks. */
    workCompleted: aiDailyPart, pendingWork: aiDailyPart, blockers: aiDailyPart, tomorrowPlan: aiDailyPart, remarks: aiDailyPart,
    /** 20270302000100: the Daily Work Description, 10-150 words to submit (a draft may hold less). */
    workDescription: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The daily work description can have at most 150 words.').nullable().optional()),
    submit: z.boolean().default(false),
    /** The history entries the person saw in the preview when they submitted: if the tasks changed since, the database refuses and the form refreshes. */
    expectedUpdateIds: z.array(uuidSchema).max(1000).optional(),
    /** 20270620000100: the new progress of the selected tasks, saved together with the report */
    taskProgress: z.array(z.object({ taskId: uuidSchema, progress: z.number().int().min(0, 'Progress must be between 0 and 100.').max(100, 'Progress must be between 0 and 100.') }).strict()).max(30).optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.submit) return;
    // (20270308000100) the three fields' word limits; the Daily Work Description is no longer asked for
    addReportWordIssues(ctx, { workCompleted: v.workCompleted, pendingWork: v.pendingWork, remarks: v.remarks });
  });
export type AiStudioDailyReportInput = z.infer<typeof aiStudioDailyReportSchema>;

// ---- Daily report fields, every department (20270308000100): Work Completed / Work Pending / Additional Note, each with a word limit ----
// (20270312000100) Work Completed is required, with at least 10 words; Work Pending and the Additional Note stay optional.
export const DAILY_REPORT_FIELDS = [
  { key: 'workCompleted', label: 'Work Completed', minWords: 10, maxWords: 150 },
  // (20270401000100) Work Pending up to 100 words, as specified for every daily report (20270319000100 had raised it to 150)
  { key: 'pendingWork', label: 'Work Pending', minWords: 0, maxWords: 100 },
  { key: 'remarks', label: 'Additional Note', minWords: 0, maxWords: 50 }
] as const;
export type DailyReportFieldKey = (typeof DAILY_REPORT_FIELDS)[number]['key'];
/** The message for a field over its word limit, or null (the database's private.report_word_max says the same). */
export function dailyReportWordProblem(key: DailyReportFieldKey, text: string | null | undefined): string | null {
  const f = DAILY_REPORT_FIELDS.find(x => x.key === key)!;
  const n = countWords(text);
  return n > f.maxWords ? `${f.label} can have at most ${f.maxWords} words (now ${n}).` : null;
}
/** (20270312000100) The message for a field below its minimum on submission, or null (the database's private.report_word_limits says the same). */
export function dailyReportMinProblem(key: DailyReportFieldKey, text: string | null | undefined): string | null {
  const f = DAILY_REPORT_FIELDS.find(x => x.key === key)!;
  const n = countWords(text);
  return n < f.minWords ? `Write at least ${f.minWords} words in ${f.label} (now ${n}).` : null;
}
/** Every problem of a submitted daily report, by field: the minimum (Work Completed) and the maximums. */
export function dailyReportProblems(v: Partial<Record<DailyReportFieldKey, string | null | undefined>>): Partial<Record<DailyReportFieldKey, string>> {
  const out: Partial<Record<DailyReportFieldKey, string>> = {};
  for (const f of DAILY_REPORT_FIELDS) {
    const problem = dailyReportWordProblem(f.key, v[f.key]) ?? dailyReportMinProblem(f.key, v[f.key]);
    if (problem) out[f.key] = problem;
  }
  return out;
}
function addReportWordIssues(ctx: z.RefinementCtx, v: Partial<Record<DailyReportFieldKey, string | null | undefined>>, path: (string | number)[] = []) {
  for (const [key, message] of Object.entries(dailyReportProblems(v))) ctx.addIssue({ code: 'custom', message, path: [...path, key] });
}
/** The maximums only (a draft may still be short). */
function addReportWordMaxIssues(ctx: z.RefinementCtx, v: Partial<Record<DailyReportFieldKey, string | null | undefined>>, path: (string | number)[] = []) {
  for (const f of DAILY_REPORT_FIELDS) {
    const problem = dailyReportWordProblem(f.key, v[f.key]);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: [...path, f.key] });
  }
}

// ---- AI Studio Daily Work Description and HR's AI Studio Performance (20270302000100) ----
export const DAILY_DESCRIPTION_MIN_WORDS = 10;
export const DAILY_DESCRIPTION_MAX_WORDS = 150;
/** Words, not characters: whitespace-separated pieces with at least one letter or digit (the database's private.word_count is the same rule). */
export function countWords(text: string | null | undefined): number {
  return (text ?? '').trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
}
export function dailyDescriptionProblem(text: string | null | undefined): string | null {
  const n = countWords(text);
  if (n < DAILY_DESCRIPTION_MIN_WORDS) return `Write at least ${DAILY_DESCRIPTION_MIN_WORDS} words in the daily work description (now ${n}).`;
  if (n > DAILY_DESCRIPTION_MAX_WORDS) return `The daily work description can have at most ${DAILY_DESCRIPTION_MAX_WORDS} words (now ${n}).`;
  return null;
}
export const aiStudioHrPerformanceQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional() })
  .strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date.', path: ['from'] });
// ---- HR's Daily Report Reviews (20270620000100) ----
const aiStudioRequestId = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.');
export const aiStudioHrReviewSchema = z.object({
  note: z.string().trim().min(1, 'Write the review.').max(2000, 'The review can have at most 2000 characters.'), clientRequestId: aiStudioRequestId
}).strict();
export const aiStudioHrAssignSchema = z.object({
  assigneeId: uuidSchema, title: z.string().trim().min(1, 'Enter the task title.').max(200, 'The title can have at most 200 characters.'),
  description: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'The description can have at most 4000 characters.').nullable().optional()),
  dueDate: z.preprocess(v => v || undefined, z.string({ message: 'Choose the deadline.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the deadline as a date.')), clientRequestId: aiStudioRequestId
}).strict();
export type AiStudioHrAssignInput = z.infer<typeof aiStudioHrAssignSchema>;
export const aiStudioHrViewerSchema = z.object({ profileId: uuidSchema, allowed: z.boolean() }).strict();

// ---- AI Studio weekly report: Team Lead -> the Super Admin, AI Studio's Department Head (migration 20270308000100) ----------------------------------------
const aiStudioMonday = isoDate.refine(d => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, { message: 'Choose a week that starts on a Monday.' });
const weeklyPart = z.preprocess(v => (v === '' ? null : v), z.string().trim().max(4000, 'Keep each part under 4000 characters.').nullable().optional());
export const aiStudioWeeklyQuerySchema = z.object({ weekStart: aiStudioMonday }).strict();
export const aiStudioWeeklyListQuerySchema = z.object({ weekStart: aiStudioMonday.optional(), status: z.enum(['DRAFT', 'SUBMITTED', 'RETURNED', 'ACKNOWLEDGED']).optional() }).strict();
export const aiStudioWeeklySaveSchema = z
  .object({
    weekStart: aiStudioMonday,
    completedWork: weeklyPart,
    pendingWork: weeklyPart,
    achievements: weeklyPart,
    challenges: weeklyPart,
    remarks: weeklyPart,
    submit: z.boolean().default(false)
  })
  .strict()
  .refine(v => !v.submit || (v.completedWork ?? '').trim().length >= 10, {
    message: 'Describe the work your team completed this week (at least 10 characters) before submitting.', path: ['completedWork']
  });
export const aiStudioWeeklyReviewSchema = z
  .object({
    decision: z.enum(['ACKNOWLEDGE', 'RETURN']),
    comment: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'Keep the comment under 2000 characters.').nullable().optional())
  })
  .strict()
  .refine(v => v.decision !== 'RETURN' || (v.comment ?? '').length >= 3, { message: 'Write what the Team Lead should change.', path: ['comment'] });

// ---- Crocodial integration (migration 20270115000100) -----------------------------------------------------------------------------
/** The NAME of the server setting that holds a connection's Crocodial token (never the token itself). */
export const crocodialCredentialRefSchema = z
  .string()
  .trim()
  .transform(v => v.toUpperCase())
  .pipe(z.string().regex(/^CROCODIAL_TOKEN_[A-Z0-9_]{1,40}$/, 'Enter the NAME of the server setting that holds the token, like CROCODIAL_TOKEN_RESHMA (never the token itself).'));
export const crocodialConnectionSaveSchema = z
  .object({
    id: uuidSchema.optional(),
    name: z.string().trim().min(2, 'Give the connection a name.').max(120),
    externalAccountLabel: z.string().trim().max(200).optional().nullable(),
    // optional (Task 8): a CEO's connection has no server setting (its key is stored by the CRM); only the MD may name one (the database checks)
    credentialRef: crocodialCredentialRefSchema.optional().nullable(),
    enabled: z.boolean().optional(),
    // a CEO creating a connection: the departments they run that it serves (at least one; the database checks each)
    departmentIds: z.array(uuidSchema).min(1, 'Choose at least one department you run.').max(20).optional()
  })
  .strict();
// A Crocodial key pasted by its manager (Task 8): only its size here; the server normalises it and checks its shape and a live read
export const crocodialKeySchema = z.object({ key: z.string({ required_error: 'Paste the Crocodial key.' }).max(5000, 'That is too long to be a Crocodial key.') }).strict();
// (20270330000100) the function a rollout, a link or a mapping is for: Sales (the default everywhere) or Support (Super Admin only)
export const crocodialDivisionSchema = z.enum(['SALES', 'SUPPORT'], { errorMap: () => ({ message: 'Choose Sales or Support.' }) });
export const crocodialRolloutSchema = z
  .object({ departmentId: uuidSchema, division: crocodialDivisionSchema, allowed: z.boolean(), note: z.string().trim().max(300).optional().nullable() })
  .strict();
// (20270321000100) the Crocodial branch a department link serves; null = every branch of the account
export const crocodialLinkBranchSchema = z.object({ branchExternalId: z.number().int().positive().nullable() }).strict();
export const crocodialDepartmentLinkSchema = z
  .object({
    connectionId: uuidSchema,
    departmentId: uuidSchema,
    division: crocodialDivisionSchema,
    enabled: z.boolean(),
    stage: z.enum(['PILOT', 'PRODUCTION']).default('PILOT')
  })
  .strict();
// (20270307000100) GET /crocodial/connections/:id/mapping-candidates
export const crocodialMappingCandidatesQuerySchema = z.object({ departmentId: uuidSchema, division: crocodialDivisionSchema.default('SALES') }).strict();
export const crocodialMappingSchema = z
  .object({
    connectionId: uuidSchema,
    externalEmployeeId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    profileId: uuidSchema,
    departmentId: uuidSchema,
    division: crocodialDivisionSchema.default('SALES')
  })
  .strict();
export const crocodialRevokeSchema = z.object({ reason: z.string().trim().max(300).optional().nullable() }).strict();
/** The date an approved mapping counts activity from: a day (YYYY-MM-DD), or null for "from the first stored activity". */
export const crocodialCountFromSchema = z
  .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.').nullable().optional() })
  .strict();
export const crocodialActivityQuerySchema = z
  .object({
    profileId: uuidSchema.optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.').optional()
  })
  .strict();
/** A person's Crocodial leads: search, filter and a page (the database decides whose leads the caller may see). */
export const crocodialRefreshSchema = z
  .object({ scope: z.enum(['SELF', 'TEAM', 'DEPARTMENT', 'ALL', 'HR']), departmentId: uuidSchema.optional() })
  .strict();
// ---- Crocodial -> CRM lead pipeline (20270304000100)
export const CROCODIAL_DISPOSITIONS = ['NEW', 'CONTACTED', 'FOLLOW_UP', 'INTERESTED', 'DEMO_SCHEDULED', 'NOT_INTERESTED', 'LOST', 'CONVERTED', 'IGNORE'] as const;
export const crocodialLeadImportSchema = z.object({ departmentId: uuidSchema, mode: z.enum(['OFF', 'PREVIEW', 'IMPORT']) }).strict();
/**
 * A Crocodial status mapped to a lead tag (tagId), to Ignore (ignore), or removed (neither) (20270306000100). The old body
 * ({ status, disposition }) is still accepted; the database translates it to the seed tag of the disposition's stage.
 */
export const crocodialStatusMappingSchema = z
  .object({
    status: z.string().trim().min(1, 'Enter the Crocodial status.').max(80),
    tagId: uuidSchema.nullable().optional(),
    ignore: z.boolean().optional(),
    disposition: z.enum(CROCODIAL_DISPOSITIONS).nullable().optional()
  })
  .strict()
  .refine(b => b.disposition === undefined || (b.tagId === undefined && b.ignore === undefined), { message: 'Send a tag or a disposition, not both.', path: ['disposition'] })
  .refine(b => !(b.ignore && b.tagId), { message: 'Choose a tag or Ignore, not both.', path: ['ignore'] });
/** Crocodial "Demo Ready" -> Business Associate (20270413000100): Off / Preview / On and the statuses that mean Demo Ready. */
export const crocodialDemoReadySchema = z
  .object({
    mode: z.enum(['OFF', 'PREVIEW', 'ON']),
    statuses: z.array(z.string().trim().min(1).max(120, 'A status can be at most 120 characters.')).max(20, 'Choose at most 20 statuses.')
  })
  .strict()
  .refine(b => b.mode === 'OFF' || b.statuses.length > 0, { message: 'Choose at least one Crocodial status that means Demo Ready.', path: ['statuses'] });
/** Appointo (20270423000200): the Crocodial statuses that mean "Scheduled" (an empty list switches the automatic booking off). */
export const crocodialScheduleStatusesSchema = z
  .object({ statuses: z.array(z.string().trim().min(1).max(120, 'A status can be at most 120 characters.')).max(20, 'Choose at most 20 statuses.') })
  .strict();
export const crocodialLinksQuerySchema = z
  .object({
    status: z.enum(['LINKED', 'PENDING_CREATE', 'PENDING_LINK', 'UNMAPPED_ASSIGNEE', 'OUT_OF_SCOPE', 'NOT_ENABLED', 'AMBIGUOUS', 'OWNER_CONFLICT', 'PROTECTED', 'IGNORED', 'FAILED']).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50)
  })
  .strict();
export const crocodialTeamLeadsQuerySchema = z.object({ departmentId: uuidSchema.optional(), teamId: uuidSchema.optional() }).strict();
export const crocodialLinkResolveSchema = z
  .object({ action: z.enum(['LINK', 'IGNORE', 'RETRY', 'RELEASE_OVERRIDE']), customerId: uuidSchema.optional() })
  .strict()
  .refine(v => v.action !== 'LINK' || !!v.customerId, { message: 'Choose the CRM record to link.', path: ['customerId'] });
export const crocodialLeadsQuerySchema = z
  .object({
    profileId: uuidSchema.optional(),
    search: z.string().trim().max(100).optional(),
    filter: z.enum(['ALL', 'NEVER_CALLED', 'FOLLOW_UP_DUE']).optional(),
    page: z.coerce.number().int().min(1).max(10000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional()
  })
  .strict();
// Crocodial My leads › Demo required (20270426000400): the Crocodial lead number in the path, an optional note for the Business Associate
export const crocodialLeadIdSchema = z.coerce.number().int().min(1, 'Choose a Crocodial lead.').max(Number.MAX_SAFE_INTEGER);
export const crocodialLeadDemoRequiredSchema = z.object({ note: z.string().trim().max(1000, 'The note is too long (1,000 characters at most).').optional() }).strict();
export const crocodialTeamActivityQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.').optional(),
    departmentId: uuidSchema.optional(),
    teamId: uuidSchema.optional()
  })
  .strict();

// ---------------------------------------------------------------------------
// Sales Department Head: role-wise sections (migration 20270117000300)
// ---------------------------------------------------------------------------
export const SALES_ROLES = ['TELECALLER', 'BUSINESS_ASSOCIATE'] as const;
export const SALES_ROLE_SORTS = [
  'name', 'teamLead', 'status',
  // Crocodial
  'calls', 'connected', 'notConnected', 'uniqueNumbers', 'talkSeconds',
  // CRM
  'leadsCreated', 'convertedLeads', 'leadsAssigned', 'demosScheduled', 'demosCompleted', 'quotations', 'dealsClosed', 'dealValue'
] as const;
export const salesRoleSchema = z.enum(SALES_ROLES, { message: 'Choose Telecaller or Business Associate.' });
const salesRolePeriod = {
  from: isoDate.optional(),
  to: isoDate.optional()
};
export const salesRoleListQuerySchema = z
  .object({
    ...salesRolePeriod,
    search: trimmed(120).optional(),
    teamLeadId: uuidSchema.optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']).optional(),
    sort: z.enum(SALES_ROLE_SORTS).default('name'),
    page: z.coerce.number().int().min(1).default(1),
    // the export asks for up to 500 rows at once
    pageSize: z.coerce.number().int().min(1).max(500).default(25)
  })
  .strict()
  .refine(q => !q.from || !q.to || q.from <= q.to, { message: 'The start date is after the end date.', path: ['from'] });
export const salesRolePersonQuerySchema = z.object(salesRolePeriod).strict()
  .refine(q => !q.from || !q.to || q.from <= q.to, { message: 'The start date is after the end date.', path: ['from'] });

// ---------------------------------------------------------------------------
// Client meetings (migration 20270122000200)
// ---------------------------------------------------------------------------
export const clientMeetingSchema = z.object({
  clientName: trimmed(200).min(1, 'Enter the client\'s name.'),
  clientEmail: z.string().trim().toLowerCase().max(320).email('Enter a valid client e-mail address.'),
  companyName: trimmed(200).min(1, 'Enter the company name.'),
  title: trimmed(200).min(2, 'Give the meeting a title.'),
  agenda: trimmed(4000).min(5, 'Describe the agenda (at least 5 characters).'),
  startsAt: isoInstant,
  endsAt: isoInstant,
  timezone: optionalText(64),
  mode: z.enum(['ONLINE', 'OFFLINE'], { message: 'Choose Online or Offline.' }),
  meetLink: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'Use an https:// link.').nullable().optional()),
  location: optionalText(500),
  hostId: uuidSchema.optional().nullable(),
  clientRequestId: z.string().trim().min(8).max(80)
}).strict()
  .refine(v => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: 'The meeting must end after it starts.', path: ['endsAt'] })
  .refine(v => v.mode !== 'ONLINE' || !!v.meetLink, { message: 'Give the meeting link for an online meeting.', path: ['meetLink'] })
  .refine(v => v.mode !== 'OFFLINE' || (v.location ?? '').trim().length >= 3, { message: 'Give the meeting place for an offline meeting.', path: ['location'] });
export const meetingMailIdSchema = z.coerce.number().int().positive();
export const clientMeetingListQuerySchema = z.object({
  scope: z.enum(['UPCOMING', 'PAST', 'ALL']).default('UPCOMING'),
  status: z.enum(['SCHEDULED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED']).optional()
}).strict();

// ---------------------------------------------------------------------------
// Bugs for the Developers team (migration 20270122000300)
// ---------------------------------------------------------------------------
export const DEV_BUG_STATUSES = ['PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED'] as const;
// Issue routing (migration 20270128000200): what an issue to the Developer Team is about, and how urgent
export const DEV_ISSUE_CATEGORIES = ['BUG', 'FEATURE_REQUEST', 'ACCESS_LOGIN', 'DATA_ISSUE', 'PERFORMANCE', 'OTHER'] as const;
export const DEV_ISSUE_CATEGORY_LABELS: Record<(typeof DEV_ISSUE_CATEGORIES)[number], string> = {
  BUG: 'Bug / error', FEATURE_REQUEST: 'Feature request', ACCESS_LOGIN: 'Access / login', DATA_ISSUE: 'Wrong or missing data', PERFORMANCE: 'Slow / performance', OTHER: 'Other'
};
export const DEV_ISSUE_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
// AI Studio developer management, Phase 3a (20270414000600): five more categories for the reporter's form and triage (HR's escalation keeps
// DEV_ISSUE_CATEGORIES), and the ticket's optional details. Security is a category like any other: the whole developer team sees it (D9).
export const DEV_TICKET_CATEGORIES = [...DEV_ISSUE_CATEGORIES, 'SECURITY', 'INFRASTRUCTURE', 'UI_UX', 'TECH_ASSISTANCE', 'INTEGRATION'] as const;
export const DEV_TICKET_CATEGORY_LABELS: Record<(typeof DEV_TICKET_CATEGORIES)[number], string> = {
  ...DEV_ISSUE_CATEGORY_LABELS, SECURITY: 'Security', INFRASTRUCTURE: 'Server / infrastructure', UI_UX: 'Screen / design (UI / UX)',
  TECH_ASSISTANCE: 'Technical help', INTEGRATION: 'Integration with another system'
};
export const DEV_BUG_BUSINESS_IMPACTS = ['BLOCKS_WORK', 'SLOWS_WORK', 'MINOR', 'COSMETIC'] as const;
export const DEV_BUG_BUSINESS_IMPACT_LABELS: Record<(typeof DEV_BUG_BUSINESS_IMPACTS)[number], string> = {
  BLOCKS_WORK: 'I cannot do my work', SLOWS_WORK: 'It slows my work down', MINOR: 'Minor: I can work around it', COSMETIC: 'Only how it looks'
};
export const DEV_BUG_ENVIRONMENTS = ['PRODUCTION', 'TESTING', 'OTHER'] as const;
export const DEV_BUG_ENVIRONMENT_LABELS: Record<(typeof DEV_BUG_ENVIRONMENTS)[number], string> = {
  PRODUCTION: 'The live CRM', TESTING: 'The testing site', OTHER: 'Somewhere else'
};
const devTicketOpt = (max: number, label: string) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max, `${label} can have at most ${max} characters.`).nullable().optional());
const devTicketDetailsShape = {
  projectId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
  module: devTicketOpt(120, 'The module'),
  affectedUrl: devTicketOpt(500, 'The page address'),
  expectedBehaviour: devTicketOpt(3000, 'What you expected'),
  actualBehaviour: devTicketOpt(3000, 'What happened'),
  businessImpact: z.preprocess(v => (v === '' ? null : v), z.enum(DEV_BUG_BUSINESS_IMPACTS, { errorMap: () => ({ message: 'Choose how it affects your work.' }) }).nullable().optional()),
  device: devTicketOpt(120, 'The device'),
  browser: devTicketOpt(120, 'The browser'),
  os: devTicketOpt(120, 'The operating system'),
  environment: z.preprocess(v => (v === '' ? null : v), z.enum(DEV_BUG_ENVIRONMENTS, { errorMap: () => ({ message: 'Choose where it happened.' }) }).nullable().optional()),
  extraNotes: devTicketOpt(3000, 'The extra notes')
};
export const bugSubmitSchema = z.object({
  title: trimmed(200).min(3, 'Give the issue a title (at least 3 characters).'),
  description: trimmed(5000).min(10, 'Describe the issue (at least 10 characters).'),
  steps: optionalText(5000),
  attachmentIds: z.array(uuidSchema).max(5, 'Attach at most 5 files.').default([]),
  clientRequestId: z.string().trim().min(8).max(80),
  /** the first six (20270128000200), and the five of Phase 3a (20270414000600; a database without it refuses them) */
  category: z.enum(DEV_TICKET_CATEGORIES, { errorMap: () => ({ message: 'Choose a category.' }) }).default('BUG'),
  priority: z.enum(DEV_ISSUE_PRIORITIES, { errorMap: () => ({ message: 'Choose a priority.' }) }).default('MEDIUM'),
  /** optional context (HR's reports): which department / employee the problem affects */
  affectedDepartmentId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
  affectedEmployeeId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
  ...devTicketDetailsShape
}).strict();
export const bugListQuerySchema = z.object({
  status: z.enum([...DEV_BUG_STATUSES, 'OPEN', 'DONE', 'DUPLICATE', 'UNTRIAGED']).optional(),
  assignee: z.union([z.enum(['ME', 'UNASSIGNED', 'CONTRIBUTED']), uuidSchema]).optional(),
  search: trimmed(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50)
}).strict();
/** GET /bugs/mine: the reporter's own issues to the Developer Team (OPEN: still being worked on, DONE: resolved, rejected or closed) */
export const bugMyListQuerySchema = z.object({ status: z.enum([...DEV_BUG_STATUSES, 'OPEN', 'DONE', 'DUPLICATE']).optional(), search: trimmed(120).optional() }).strict();
/** the reporter answers the developers */
export const bugFollowUpSchema = z.object({
  message: trimmed(3000).min(2, 'Write your message.'),
  attachmentIds: z.array(uuidSchema).max(5, 'Attach at most 5 files.').default([])
}).strict();
/** a developer replies to the reporter; requestInfo: the issue waits for the reporter (Pending information) */
export const bugReplySchema = z.object({ message: trimmed(3000).min(2, 'Write the reply.'), requestInfo: z.boolean().default(false) }).strict();
/** HR escalates an employee issue to the Developer Team (once; the priority defaults to the issue's) */
export const issueEscalateSchema = z.object({
  note: optionalText(2000),
  category: z.enum(DEV_ISSUE_CATEGORIES, { errorMap: () => ({ message: 'Choose a category.' }) }).optional(),
  priority: z.enum(DEV_ISSUE_PRIORITIES, { errorMap: () => ({ message: 'Choose a priority.' }) }).optional()
}).strict();
export const bugAssignSchema = z.object({ developerId: uuidSchema.nullable() }).strict();
export const bugStatusSchema = z.object({ status: z.enum(DEV_BUG_STATUSES), note: optionalText(3000),
  /** the bug's version when the screen was loaded (20270411000100): a change made by someone else since is refused instead of overwritten */
  expectedVersion: z.number().int().min(1).optional() }).strict()
  .refine(v => !['RESOLVED', 'REJECTED'].includes(v.status) || (v.note ?? '').trim().length >= 5,
    { message: 'Write the resolution note or the reason (at least 5 characters). The employee will read it.', path: ['note'] });
export const bugCommentSchema = z.object({ note: trimmed(3000).min(1, 'Write a comment.') }).strict();
/** "Add Progress Update" (20270312000400): what was worked on, optionally the new status / progress and notes. expectedVersion: the version the screen was loaded with */
export const bugProgressUpdateSchema = z.object({
  work: trimmed(3000).min(3, 'Write what you worked on (at least 3 characters).'),
  status: z.enum(DEV_BUG_STATUSES).optional(),
  progress: z.coerce.number().int().min(0, 'The progress is a percentage from 0 to 100.').max(100, 'The progress is a percentage from 0 to 100.').optional(),
  notes: optionalText(3000),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: z.string().trim().min(8).max(80).optional()
}).strict()
  .refine(v => v.status !== 'RESOLVED' || v.progress === undefined || v.progress === 100, { message: 'A resolved bug is 100% done.', path: ['progress'] })
  .refine(v => !['RESOLVED', 'REJECTED'].includes(v.status ?? '') || ((v.notes ?? v.work).trim().length >= 5),
    { message: 'Write the resolution note or the reason (at least 5 characters). The employee will read it.', path: ['notes'] });
export const devTeamSetSchema = z.object({ profileId: uuidSchema, member: z.boolean(), lead: z.boolean().optional() }).strict();
/** POST /bugs/:id/triage (Phase 3a, the developer team's lead): the category, priority, application, module and impact, on the version the screen loaded */
export const bugTriageSchema = z.object({
  category: z.enum(DEV_TICKET_CATEGORIES, { errorMap: () => ({ message: 'Choose a category.' }) }),
  priority: z.enum(DEV_ISSUE_PRIORITIES, { errorMap: () => ({ message: 'Choose a priority.' }) }),
  projectId: devTicketDetailsShape.projectId,
  module: devTicketDetailsShape.module,
  businessImpact: devTicketDetailsShape.businessImpact,
  note: optionalText(1000),
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict();
export type BugTriageInput = z.infer<typeof bugTriageSchema>;
/** a ticket's reference (BUG-2026-00031) or id */
export const bugRefSchema = z.string().trim().regex(/^(BUG-\d{4}-\d{1,9}|[0-9a-fA-F-]{36})$/i, 'Enter a ticket reference such as BUG-2026-00031.');
/** POST /bugs/:id/duplicate (Phase 3a, the lead): the original ticket and an optional note the reporter reads */
export const bugDuplicateSchema = z.object({ original: bugRefSchema, note: optionalText(1000), expectedVersion: z.coerce.number().int().min(1).optional() }).strict();
export type BugDuplicateInput = z.infer<typeof bugDuplicateSchema>;

// Developer tickets Phase 3b (migration 20270414000700): tickets and the tasks that do the work. The database checks who may link
// (a developer who may open the task) and who may give a task (AI Studio's own rules).
/** POST /bugs/:id/tasks: link a task by its ID (CRM-0142) or id */
export const bugTaskLinkSchema = z.object({
  task: z.string().trim().regex(/^([A-Za-z][A-Za-z0-9]{1,9}-\d{1,9}|[0-9a-fA-F-]{36})$/, 'Enter a task ID such as CRM-0142.'),
  note: optionalText(500)
}).strict();
export type BugTaskLinkInput = z.infer<typeof bugTaskLinkSchema>;

// ---------------------------------------------------------------------------
// Post-meeting summaries and the CEO's Meeting Decisions (migration 20270124000200). The database checks every rule again.
// ---------------------------------------------------------------------------
const meetingSummaryItemKey = z.string().uuid('Every entry needs its key.');
export const meetingSummaryDecisionSchema = z.object({
  key: meetingSummaryItemKey,
  title: z.string().trim().min(2, 'Give the decision a title.').max(200),
  description: optionalText(2000),
  departmentId: uuidSchema.nullable().optional(),
  teamId: uuidSchema.nullable().optional(),
  decidedBy: uuidSchema.nullable().optional(),
  status: z.enum(['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'IMPLEMENTED', 'ON_HOLD']).default('APPROVED')
}).strict();
export const meetingSummaryActionSchema = z.object({
  key: meetingSummaryItemKey,
  title: z.string().trim().min(2, 'Give the action item a title.').max(200),
  description: optionalText(2000),
  assigneeId: uuidSchema,
  dueDate: isoDate.nullable().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'DONE', 'BLOCKED', 'CANCELLED']).default('PENDING'),
  decisionKey: uuidSchema.nullable().optional()
}).strict();
export const meetingSummaryBlockerSchema = z.object({
  key: meetingSummaryItemKey,
  category: z.enum(['PENDING_APPROVAL', 'RESOURCE', 'OPERATIONAL', 'CUSTOMER_ESCALATION', 'DEPENDENCY', 'CEO_DECISION', 'OTHER']).default('OTHER'),
  description: z.string().trim().min(2, 'Describe the blocker.').max(2000),
  needsCeoAttention: z.boolean().default(false)
}).strict();
export const meetingSummaryContentSchema = z.object({
  purposeNote: optionalText(1000),
  executiveSummary: optionalText(8000),
  discussionPoints: z.array(z.string().trim().max(500, 'Keep each discussion point under 500 characters.')).max(50).default([]),
  noDecisions: z.boolean().default(false),
  decisions: z.array(meetingSummaryDecisionSchema).max(50).default([]),
  actions: z.array(meetingSummaryActionSchema).max(100).default([]),
  noBlockers: z.boolean().default(false),
  blockers: z.array(meetingSummaryBlockerSchema).max(50).default([]),
  nextSteps: optionalText(4000),
  followUp: z.object({ required: z.boolean().default(false), date: isoDate.nullable().optional(), outcome: optionalText(1000) }).strict().optional()
}).strict()
  .refine(v => !(v.noDecisions && v.decisions.length), { message: 'Remove the decisions or untick "No decisions were made".', path: ['decisions'] })
  .refine(v => !(v.noBlockers && v.blockers.length), { message: 'Remove the blockers or untick "No blockers".', path: ['blockers'] });
export const meetingSummaryDraftSchema = z.object({ summary: meetingSummaryContentSchema, version: z.number().int().min(1) }).strict();
/** Submitting also needs the executive summary, the decisions (or "no decisions") and the blockers (or "no blockers"). */
export const meetingSummarySubmitSchema = z.object({
  summary: meetingSummaryContentSchema,
  version: z.number().int().min(1),
  changeNote: optionalText(1000)
}).strict().superRefine((v, ctx) => {
  const s = v.summary;
  if (!s.executiveSummary || s.executiveSummary.length < 20) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['summary', 'executiveSummary'], message: 'Write the executive summary: what happened in the meeting (at least 20 characters).' });
  }
  if (!s.decisions.length && !s.noDecisions) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['summary', 'decisions'], message: 'Record the decisions taken, or tick "No decisions were made".' });
  }
  if (!s.blockers.length && !s.noBlockers) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['summary', 'blockers'], message: 'Record the issues or blockers, or tick "No blockers".' });
  }
  if (s.followUp?.required && !s.followUp.date) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['summary', 'followUp', 'date'], message: 'Give the target date of the follow-up.' });
  }
});
export const meetingAttendanceSchema = z.object({
  attendedIds: z.array(uuidSchema).min(1, 'Mark at least one colleague who attended.').max(200),
  version: z.number().int().min(1).optional()
}).strict();
export const meetingSummaryOwnerSchema = z.object({ ownerId: uuidSchema, reason: optionalText(500), version: z.number().int().min(1).optional() }).strict();
export const meetingSummaryClarifySchema = z.object({ message: z.string().trim().min(5, 'Write the question.').max(2000) }).strict();
export const meetingSummaryReplySchema = z.object({ message: z.string().trim().min(2, 'Write the answer.').max(2000) }).strict();
export const meetingSummaryFlagSchema = z.object({
  itemType: z.enum(['DECISION', 'BLOCKER']),
  itemId: uuidSchema,
  flag: z.boolean(),
  note: optionalText(1000)
}).strict();
export const meetingActionUpdateSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'DONE', 'BLOCKED', 'CANCELLED']),
  note: optionalText(1000)
}).strict();
export const meetingSummaryListQuerySchema = z.object({
  scope: z.enum(['MINE', 'TEAM']).default('MINE'),
  tab: z.enum(['PENDING', 'DRAFT', 'SUBMITTED', 'OVERDUE', 'ALL']).default('PENDING'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();
const meetingReportFilters = {
  from: isoDate.optional(),
  to: isoDate.optional(),
  departmentId: uuidSchema.optional(),
  teamId: uuidSchema.optional(),
  leaderId: uuidSchema.optional(),
  leaderRank: z.coerce.number().int().min(1).max(4).optional()
};
export const meetingReportsOverviewQuerySchema = z.object(meetingReportFilters).strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'Choose a period that ends on or after its start.', path: ['to'] });
export const meetingReportsQuerySchema = z.object({
  ...meetingReportFilters,
  status: z.enum(['SUBMITTED', 'PENDING', 'OVERDUE', 'REVISION_REQUESTED', 'DRAFT']).optional(),
  attention: booleanParam.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
}).strict().refine(v => !v.from || !v.to || v.from <= v.to, { message: 'Choose a period that ends on or after its start.', path: ['to'] });
export const meetingReportActionsQuerySchema = z.object({
  ...meetingReportFilters,
  status: z.enum(['OPEN', 'OVERDUE', 'DONE', 'ALL']).default('OPEN'),
  assigneeId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict().refine(v => !v.from || !v.to || v.from <= v.to, { message: 'Choose a period that ends on or after its start.', path: ['to'] });
export type MeetingSummaryContentInput = z.infer<typeof meetingSummaryContentSchema>;

// ---------------------------------------------------------------------------
// Notification Health (migration 20270126000200): Super Admin and HR staff; the database checks the caller again.
// ---------------------------------------------------------------------------
export const NOTIFICATION_HEALTH_STATUSES = ['READY', 'SETUP_REQUIRED', 'NOTIFICATIONS_BLOCKED', 'DEVICE_NOT_REGISTERED', 'PUSH_UNAVAILABLE',
  'DELIVERY_FAILED', 'RETRY_PENDING', 'REMINDERS_DISABLED', 'COMPANY_PAUSED'] as const;
export const NOTIFICATION_HEALTH_ISSUES = [...NOTIFICATION_HEALTH_STATUSES, 'REMINDER_MISSING', 'SOUND_UNKNOWN'] as const;
export const notificationHealthQuerySchema = z.object({
  departmentId: uuidSchema.optional(),
  role: z.enum(['DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER']).optional(),
  issue: z.enum(NOTIFICATION_HEALTH_ISSUES).optional()
}).strip();
export type NotificationHealthQuery = z.infer<typeof notificationHealthQuerySchema>;

// ---------------------------------------------------------------------------
// Email Management (migration 20270201000100): Super Admin settings, senders, CC / BCC rules, suppression; the history for everyone
// (scoped by the database). The database checks every value and the caller again.
// ---------------------------------------------------------------------------
export const EMAIL_CATEGORIES = ['AUTH', 'CREDENTIALS', 'RECRUITMENT', 'INTERVIEW', 'HR', 'CLIENT_ONBOARDING', 'META_VERIFICATION', 'TECHNICAL', 'ACCOUNTS',
  'INVOICE', 'PAYMENT', 'RENEWAL', 'MEETING', 'SUPPORT', 'SALES', 'GENERAL'] as const;
/** Never copied to anyone (one-time links, codes, passwords). */
export const EMAIL_SENSITIVE_CATEGORIES = ['AUTH', 'CREDENTIALS'] as const;
export const EMAIL_RULE_TARGETS = ['CUSTOMER_OWNER', 'RELATIONSHIP_MANAGER', 'META_VERIFIER', 'ACCOUNTS_OWNER', 'TECHNICAL_CONSULTANT', 'RECRUITER', 'PROFILE', 'ADDRESS'] as const;
export const EMAIL_APPLICATIONS = ['CRM', 'CANDIDATE_PORTAL', 'CLIENT_PORTAL'] as const;
export const EMAIL_STATUSES = ['QUEUED', 'PROCESSING', 'ACCEPTED', 'DELIVERY_CONFIRMED', 'DEFERRED', 'BOUNCED', 'COMPLAINED', 'FAILED', 'RETRY_PENDING',
  'UNKNOWN_ACCEPTANCE', 'CANCELLED', 'EXPIRED', 'SUPPRESSED'] as const;
const emailAddress = z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(320);
export const emailSettingsSchema = z.object({
  providerOrder: z.array(z.enum(['resend', 'ses', 'smtp'])).min(1).max(3).refine(a => new Set(a).size === a.length, 'Each provider once.').nullable(),
  quotaThresholds: z.array(z.number().int().min(1).max(100)).min(1).max(6),
  resendDailyLimit: z.number().int().min(0).max(10_000_000),
  resendMonthlyLimit: z.number().int().min(0).max(100_000_000),
  sesDailyLimit: z.number().int().min(0).max(100_000_000).nullable(),
  criticalReserve: z.number().int().min(0).max(10_000),
  maxAutoRecipients: z.number().int().min(0).max(20),
  allowedSenderDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Enter a domain such as amuwa.com.')).min(1).max(5)
}).strict();
export const emailSenderSchema = z.object({
  category: z.enum(EMAIL_CATEGORIES),
  fromEmail: emailAddress,
  fromName: z.string().trim().min(1).max(80).refine(v => !/[<>"\r\n]/.test(v), 'No < > or quotes in the sender name.'),
  replyTo: emailAddress.nullable().optional(),
  enabled: z.boolean().default(true)
}).strict();
export const emailRuleSchema = z.object({
  id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(120),
  category: z.enum(EMAIL_CATEGORIES).refine(c => !(EMAIL_SENSITIVE_CATEGORIES as readonly string[]).includes(c), 'Authentication and credential e-mails can never be copied.'),
  application: z.enum(EMAIL_APPLICATIONS).nullable().optional(),
  departmentId: uuidSchema.nullable().optional(),
  workflow: z.string().trim().max(60).nullable().optional(),
  mode: z.enum(['CC', 'BCC']),
  target: z.enum(EMAIL_RULE_TARGETS),
  profileIds: z.array(uuidSchema).max(20).default([]),
  addresses: z.array(emailAddress).max(20).default([]),
  excludeProfileIds: z.array(uuidSchema).max(50).default([]),
  priority: z.number().int().min(1).max(1000).default(100),
  enabled: z.boolean().default(false),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
}).strict()
  .refine(r => r.target !== 'PROFILE' || r.profileIds.length > 0, { message: 'Choose at least one employee.', path: ['profileIds'] })
  .refine(r => r.target !== 'ADDRESS' || r.addresses.length > 0, { message: 'Enter at least one company address.', path: ['addresses'] });
export const emailRulePreviewSchema = z.object({ customerId: uuidSchema.optional(), applicationId: uuidSchema.optional() }).strict()
  .refine(v => !!v.customerId || !!v.applicationId, 'Choose a customer or a job application to preview with.');
export const emailSuppressionSchema = z.object({ email: emailAddress, active: z.boolean(), note: z.string().trim().max(300).optional() }).strict();
export const emailProviderSchema = z.enum(['resend', 'ses', 'smtp']);
export const emailHistoryQuerySchema = z.object({
  application: z.enum(EMAIL_APPLICATIONS).optional(),
  category: z.enum(EMAIL_CATEGORIES).optional(),
  status: z.union([z.enum(EMAIL_STATUSES), z.literal('PROBLEMS')]).optional(),
  provider: z.enum(['resend', 'ses', 'smtp', 'brevo']).optional(),
  departmentId: uuidSchema.optional(),
  recipient: z.string().trim().max(120).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strip();
export type EmailHistoryQuery = z.infer<typeof emailHistoryQuerySchema>;

// ---------------------------------------------------------------------------
// Company Notice Board (migration 20270131000200). The database checks who may publish, to whom, and every rule again.
// ---------------------------------------------------------------------------
export const NOTICE_CATEGORIES = ['GENERAL', 'HR', 'POLICY', 'EVENT', 'HOLIDAY', 'IT_SYSTEM', 'OPERATIONS', 'OTHER'] as const;
export const NOTICE_CATEGORY_LABELS: Record<(typeof NOTICE_CATEGORIES)[number], string> = {
  GENERAL: 'General', HR: 'HR', POLICY: 'Policy', EVENT: 'Event', HOLIDAY: 'Holiday / office closure', IT_SYSTEM: 'IT / CRM', OPERATIONS: 'Operations', OTHER: 'Other'
};
export const NOTICE_PRIORITIES = ['NORMAL', 'IMPORTANT', 'URGENT'] as const;
// SALES / SUPPORT (20270224000100): one department's Sales or Support function, optionally only the ticked employees of it
export const NOTICE_AUDIENCES = ['COMPANY', 'DEPARTMENT', 'ROLE', 'EMPLOYEES', 'SALES', 'SUPPORT'] as const;
export const NOTICE_ROLES = ['DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER', 'HR', 'SUPER_ADMIN'] as const;
const noticeTime = z.preprocess(v => (v === '' ? null : v), z.string().datetime({ offset: true, message: 'Enter a date and time.' }).nullable().optional());
export const noticePublishSchema = z.object({
  title: trimmed(200).min(3, 'Give the notice a title (at least 3 characters).'),
  body: trimmed(10000).min(1, 'Write the notice.'),
  category: z.enum(NOTICE_CATEGORIES, { errorMap: () => ({ message: 'Choose a category.' }) }),
  priority: z.enum(NOTICE_PRIORITIES, { errorMap: () => ({ message: 'Choose Normal, Important or Urgent.' }) }).default('NORMAL'),
  audienceType: z.enum(NOTICE_AUDIENCES, { errorMap: () => ({ message: 'Choose who receives the notice.' }) }),
  departmentIds: z.array(uuidSchema).max(100).default([]),
  roles: z.array(z.enum(NOTICE_ROLES)).max(6).default([]),
  employeeIds: z.array(uuidSchema).max(1000).default([]),
  attachmentIds: z.array(uuidSchema).max(5, 'Attach at most 5 files.').default([]),
  publishAt: noticeTime,
  expiresAt: noticeTime,
  clientRequestId: z.string().trim().min(8).max(80)
}).strict()
  .refine(v => v.audienceType !== 'DEPARTMENT' || v.departmentIds.length > 0, { message: 'Choose at least one department.', path: ['departmentIds'] })
  .refine(v => v.audienceType !== 'ROLE' || v.roles.length > 0, { message: 'Choose at least one designation.', path: ['roles'] })
  .refine(v => v.audienceType !== 'EMPLOYEES' || v.employeeIds.length > 0, { message: 'Choose at least one employee.', path: ['employeeIds'] })
  .refine(v => v.audienceType !== 'SALES' || v.departmentIds.length === 1, { message: 'Choose one Sales department.', path: ['departmentIds'] })
  .refine(v => v.audienceType !== 'SUPPORT' || v.departmentIds.length === 1, { message: 'Choose one Support department.', path: ['departmentIds'] })
  .refine(v => !v.expiresAt || new Date(v.expiresAt).getTime() > new Date(v.publishAt ?? Date.now()).getTime(), { message: 'The expiry is after the publish date.', path: ['expiresAt'] });
export const noticeUpdateSchema = z.object({
  title: trimmed(200).min(3, 'Give the notice a title (at least 3 characters).').optional(),
  body: trimmed(10000).min(1, 'Write the notice.').optional(),
  category: z.enum(NOTICE_CATEGORIES).optional(),
  priority: z.enum(NOTICE_PRIORITIES).optional(),
  expiresAt: noticeTime,
  /** a material change: everyone acknowledges this version again (a minor edit leaves every acknowledgement as it was) */
  acknowledgeAgain: z.boolean().optional(),
  version: z.number().int().min(1).optional()
}).strict();
/** The Super Admin adds or removes a person from the CRM team that runs the Notice Board (20270202000100). */
export const noticeManagerSetSchema = z.object({ enabled: z.boolean() }).strict();
export const noticeListQuerySchema = z.object({
  scope: z.enum(['INBOX', 'ALL', 'MINE']).default('INBOX'),
  category: z.enum(NOTICE_CATEGORIES).optional(),
  priority: z.enum(NOTICE_PRIORITIES).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  unread: booleanParam.optional(),
  includeExpired: booleanParam.optional(),
  search: trimmed(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();

// ---------------------------------------------------------------------------
// HR Awards (20270203000100): Award Management > Awards. The same schemas check the forms and the API; the database checks again.
// ---------------------------------------------------------------------------
export const HR_AWARD_CODES = ['PROFESSIONALISM_EXCELLENCE', 'RISING_STAR', 'PLAYER', 'EMERGING_LEADER', 'DEPARTMENT', 'TEAM', 'BUSINESS_ICON'] as const;
export const HR_AWARD_NOMINEE_TYPES = ['INDIVIDUAL', 'TEAM', 'DEPARTMENT'] as const;
/** The award month as YYYY-MM (handed to the database as the first day of that month). */
export const awardMonthSchema = z.string().trim().regex(/^(20[2-9]\d)-(0[1-9]|1[0-2])$/, 'Choose the award month and year.');
export const awardCodeSchema = z.enum(HR_AWARD_CODES, { errorMap: () => ({ message: 'That award does not exist.' }) });
export const awardMonthQuerySchema = z.object({ month: awardMonthSchema }).strict();
const awardReason = z.string().trim().min(3, 'Enter the reason for the nomination (at least 3 characters).').max(2000, 'Keep the reason under 2000 characters.');
const awardRemarks = z.string().trim().max(2000, 'Keep the remarks under 2000 characters.').optional().nullable()
  .transform(v => (v ? v : null));
export const awardNominateSchema = z.object({
  month: awardMonthSchema,
  nomineeType: z.enum(HR_AWARD_NOMINEE_TYPES, { errorMap: () => ({ message: 'Choose the nominee type: Individual, Team or Department.' }) }),
  entityId: z.string({ required_error: 'Choose who is nominated.' }).uuid('Choose who is nominated.'),
  reason: awardReason,
  remarks: awardRemarks
}).strict();
export const awardNomineeUpdateSchema = z.object({ reason: awardReason, remarks: awardRemarks }).strict();
export const awardNomineeRemoveSchema = z.object({ reason: z.string().trim().max(500, 'Keep the reason under 500 characters.').optional().nullable() }).strict();
export const awardDeclareWinnersSchema = z.object({
  nomineeIds: z.array(uuidSchema).min(1, 'Choose at least one nominee to declare a winner.').max(200, 'Declare at most 200 winners at a time.'),
  remarks: awardRemarks
}).strict();
export const awardWinnerUpdateSchema = z.object({ remarks: awardRemarks }).strict();
export const awardWinnerRevokeSchema = z.object({
  reason: z.string().trim().min(3, 'Enter the reason for revoking the winner (at least 3 characters).').max(500, 'Keep the reason under 500 characters.')
}).strict();
export type AwardNominateInput = z.input<typeof awardNominateSchema>;

// ---------------------------------------------------------------------------
// Role-based Offer Letter templates (20270206000100): HR > Offer Letter Generation. The shapes are in shared/offerTemplates.ts.
// ---------------------------------------------------------------------------
const offerText = (max: number) => z.string().max(max, `Keep each text under ${max} characters.`);
const offerBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('title'), text: offerText(300).min(1) }).strict(),
  z.object({ type: z.literal('paragraph'), text: offerText(4000).min(1), align: z.literal('center').optional(), tight: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('heading'), text: offerText(300).min(1), plain: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('bullets'), items: z.array(offerText(2000).min(1)).min(1).max(60) }).strict(),
  z.object({ type: z.literal('signature'), label: offerText(120).min(1) }).strict(),
  z.object({ type: z.literal('pageBreak') }).strict()
]);
const offerFieldSchema = z.object({
  key: z.string().regex(OFFER_FIELD_KEY, 'A field key is letters and digits starting with a small letter (for example joiningDate).'),
  label: z.string().trim().min(1, 'Give each field a label.').max(80),
  type: z.enum(['text', 'textarea', 'date', 'money', 'select']),
  required: z.boolean(),
  default: z.string().max(300).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  source: z.enum(['employeeName', 'designation', 'department', 'joiningDate', 'monthlySalary', 'today']).optional(),
  help: z.string().max(200).optional()
}).strict();
export const offerTemplateContentSchema = z.object({
  dateLine: z.object({ left: offerText(200).optional(), right: offerText(200) }).strict(),
  blocks: z.array(offerBlockSchema).min(1, 'The letter has no wording.').max(400, 'The letter has too many parts.'),
  fields: z.array(offerFieldSchema).min(1, 'Add at least one field.').max(40, 'Use at most 40 fields.')
}).strict().superRefine((c, ctx) => {
  for (const message of offerTemplateProblems(c as OfferTemplateContent)) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
});
export const offerLetterheadSchema = z.union([
  z.object({ builtin: z.enum(['technical-support', 'customer-support', 'business-development', 'sales-executive', 'ai-developer']) }).strict(),
  z.object({ fileId: uuidSchema }).strict()
]);
export const offerTemplateSaveSchema = z.object({
  designation: z.string().trim().min(2, 'Enter the designation.').max(80, 'Keep the designation under 80 characters.'),
  description: z.string().trim().max(300).optional().nullable(),
  content: offerTemplateContentSchema,
  letterhead: offerLetterheadSchema,
  sampleFileId: uuidSchema.optional().nullable(),
  baseVersion: z.number().int().min(0),
  note: z.string().trim().max(200).optional().nullable()
}).strict();
export const OFFER_UPLOAD_MAX_BYTES = 2_500_000;
export const OFFER_UPLOAD_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const;
export const offerTemplateFileUploadSchema = z.object({
  kind: z.enum(['SAMPLE', 'LETTERHEAD']),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum([OFFER_UPLOAD_MIME.pdf, OFFER_UPLOAD_MIME.docx], { errorMap: () => ({ message: 'Upload a PDF or a Word (.docx) file.' }) }),
  dataBase64: z.string().min(8).max(Math.ceil(OFFER_UPLOAD_MAX_BYTES / 3) * 4 + 8, 'The file must be at most 2.5 MB.').regex(/^[A-Za-z0-9+/]+=*$/, 'The file could not be read.')
}).strict().refine(v => v.kind !== 'LETTERHEAD' || v.mimeType === OFFER_UPLOAD_MIME.pdf, { message: 'A letterhead must be a PDF.', path: ['mimeType'] });
export const hrRoleOfferFieldsSchema = z.object({
  offerTemplateId: uuidSchema,
  templateVersion: z.number().int().min(1),
  values: z.record(z.string().regex(OFFER_FIELD_KEY), z.string().max(2000)).refine(v => Object.keys(v).length <= 40, 'Too many values.')
}).strict();
export const offerTemplateVersionParamSchema = z.coerce.number().int().min(1).max(100000);

// ---- Task daily reports and performance approval ----
// (20270308000100) three optional fields with word limits (at least one written); progress and the reason for delay are no longer asked for (the report
// keeps the task's own progress) but an older client may still send them
export const taskReportSubmitSchema = z
  .object({
    taskId: uuidSchema,
    reportDate: isoDate.optional(),
    workCompleted: trimmed(4000).optional(),
    progress: z.number().int().min(0, 'Progress is between 0 and 100.').max(100, 'Progress is between 0 and 100.').optional(),
    pendingWork: trimmed(2000).optional(),
    delayReason: trimmed(2000).optional(),
    remarks: trimmed(2000).optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    // (20270312000100) Work Completed is required (10 to 150 words); the minimum replaces the "at least one field" rule
    addReportWordIssues(ctx, v);
  });
export const taskReportReviewSchema = z
  .object({ decision: z.enum(['APPROVE', 'RETURN']), remarks: trimmed(2000).optional() })
  .strict()
  .refine(v => v.decision === 'APPROVE' || (v.remarks ?? '').length >= 5, { message: 'Say what must be corrected (at least 5 characters).', path: ['remarks'] });
// ---- Performance Management for Team Leads and Department Heads, every department (20270213000100) ----
/** The Team Lead edits a member's waiting report: the member's own rules apply, plus a reason the member reads. */
export const taskReportReviewerEditSchema = z
  .object({
    workCompleted: trimmed(4000).optional(),
    progress: z.number().int().min(0, 'Progress is between 0 and 100.').max(100, 'Progress is between 0 and 100.').optional(),
    pendingWork: trimmed(2000).optional(),
    delayReason: trimmed(2000).optional(),
    remarks: trimmed(2000).optional(),
    reason: trimmed(1000).min(5, 'Say why you changed the report (at least 5 characters); the team member reads it.')
  })
  .strict()
  .superRefine((v, ctx) => {
    // (20270312000100) Work Completed is required (10 to 150 words); the minimum replaces the "at least one field" rule
    addReportWordIssues(ctx, v);
  });
/** The reviewer updates the rating and remarks of an approved evaluation. */
export const performanceEvaluationUpdateSchema = z
  .object({ rating: z.number().int().min(1, 'The rating is from 1 to 5.').max(5, 'The rating is from 1 to 5.'), remarks: trimmed(2000).optional() })
  .strict();
/** One person's tasks and reports in a period (the reviewer's drill-down). */
export const performanceWorkQuerySchema = z
  .object({ start: isoDate, end: isoDate })
  .strict()
  .refine(v => v.end >= v.start, { message: 'The end date cannot be before the start date.', path: ['end'] });
export const taskReportListQuerySchema = z
  .object({
    scope: z.enum(['MINE', 'TEAM']).default('MINE'),
    status: z.enum(['PENDING', 'APPROVED', 'RETURNED']).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    memberId: uuidSchema.optional(),
    taskId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50)
  })
  .strict();
export const performanceOverviewQuerySchema = z
  .object({ start: isoDate, end: isoDate, departmentId: uuidSchema.optional() })
  .strict()
  .refine(v => v.end >= v.start, { message: 'The end date cannot be before the start date.', path: ['end'] });
export const performanceRecordReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'RETURN']), remarks: trimmed(2000).optional(), version: z.number().int().min(1).optional(),
    // 20270210000100: the rating given when approving (required by the database for International / Reseller)
    rating: z.number().int().min(1, 'The rating is from 1 to 5.').max(5, 'The rating is from 1 to 5.').optional()
  })
  .strict()
  .refine(v => v.decision === 'APPROVE' || (v.remarks ?? '').length >= 5, { message: 'Say what must be corrected (at least 5 characters).', path: ['remarks'] });

// ---------------------------------------------------------------------------------------------------------------------------------
// Google Sheet sync of existing customers (docs/CUSTOMER_SHEET_SYNC.md, migration 20270216000100): what the Apps Script sends.
// "header" = the sheet's first rows (up to 6, the headings are among them); "rows" = the rows that changed, each with its sheet row number.
// Every cell is a string, a number or empty (the script sends dates as yyyy-mm-dd). The import's own limits apply after parsing.
// ---------------------------------------------------------------------------------------------------------------------------------
const sheetCellSchema = z.union([z.string().max(2000), z.number().finite(), z.null()]);
export const SHEET_SYNC_MAX_ROWS = 2000;
export const sheetSyncSchema = z
  .object({
    sheetName: z.string().max(120).optional(),
    scriptVersion: z.number().int().min(1).max(1000).optional(),
    header: z.array(z.array(sheetCellSchema).max(250)).min(1).max(6),
    rows: z
      .array(z.object({ r: z.number().int().min(2).max(20000), c: z.array(sheetCellSchema).max(250) }).strict())
      .max(SHEET_SYNC_MAX_ROWS, `Send at most ${SHEET_SYNC_MAX_ROWS} rows at a time (the script does this by itself).`)
  })
  .strict();
export type SheetSyncInput = z.infer<typeof sheetSyncSchema>;
/** POST /search: the query travels in the body (not the address), so it is not written to access logs. */
export const globalSearchSchema = z
  .object({ q: z.string().max(200), limit: z.number().int().min(1).max(20).optional() })
  .strict();
export const searchRecordParamsSchema = z.object({ type: z.enum(['employee', 'customer', 'lead', 'ticket', 'department']), id: uuidSchema }).strict();

// ---------------------------------------------------------------------------
// Wallet PIN (migration 20270228000100): exactly 4 digits. The database checks and hashes it; these are the same rules for the screen and the tests.
// ---------------------------------------------------------------------------
export const WALLET_PIN_LENGTH = 4;
export const WALLET_LEGACY_PIN_LENGTH = 6;
export const walletPinSchema = z.string().regex(/^[0-9]{4}$/, 'The PIN must be exactly 4 digits.')
  .refine(v => !/^(.)\1{3}$/.test(v) && !['0123', '1234', '2345', '3456', '4567', '5678', '6789', '3210', '4321', '5432', '6543', '7654', '8765', '9876'].includes(v),
    { message: 'Choose a PIN that is harder to guess (not the same digit four times or a simple sequence).' });
/** An existing 6-digit PIN, accepted only as the CURRENT PIN while it is replaced by a 4-digit one. */
export const walletLegacyPinSchema = z.string().regex(/^[0-9]{6}$/, 'Enter your current 6-digit PIN.');
export const walletNewPinSchema = z.object({ pin: walletPinSchema, confirm: z.string() }).strict()
  .refine(v => v.pin === v.confirm, { message: 'The two PINs do not match.', path: ['confirm'] });

// ---------------------------------------------------------------------------
// Support Recharges (migrations 20270228000200, 20270310000100): Panel and Message recharges for a customer, GST / Non-GST, a payment screenshot, and Accounts
// verifying the payment. The database re-checks every rule; the customer's Relationship Manager is never taken from a request.
// ---------------------------------------------------------------------------
export const RECHARGE_KINDS = ['PANEL', 'MESSAGE'] as const;
export const RECHARGE_BILLING_TYPES = ['GST', 'NON_GST'] as const;
export const RECHARGE_PAYMENT_STATUSES = ['PENDING_VERIFICATION', 'PAYMENT_RECEIVED', 'PAYMENT_NOT_RECEIVED', 'REJECTED'] as const;
export const RECHARGE_INVOICE_STATUSES = ['NOT_GENERATED', 'GENERATED', 'SENT', 'EMAIL_SENT', 'WHATSAPP_SENT', 'PARTIALLY_SENT', 'FAILED'] as const;
export const RECHARGE_VERIFY_DECISIONS = ['RECEIVED', 'NOT_RECEIVED', 'REJECTED'] as const;
export const RECHARGE_PROOF_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export const RECHARGE_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const rechargeKindSchema = z.enum(RECHARGE_KINDS, { errorMap: () => ({ message: 'Choose Panel Recharge or Message Recharge.' }) });
export const rechargeBillingTypeSchema = z.enum(RECHARGE_BILLING_TYPES, { errorMap: () => ({ message: 'Choose GST or Non-GST.' }) });
export const rechargePaymentStatusSchema = z.enum(RECHARGE_PAYMENT_STATUSES, { errorMap: () => ({ message: 'Choose a valid payment status.' }) });
/** A money amount: a number with at most 2 decimals, never negative. */
const rechargeAmount = z.coerce.number({ invalid_type_error: 'Amounts must be numbers.' }).min(0, 'Amounts cannot be negative.').max(100000000, 'Amounts cannot be more than 10 crore.')
  .refine(v => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Amounts can have at most 2 decimal places.');
const rechargeText = (max: number, message: string) => z.string().trim().max(max, message).optional().nullable().transform(v => (v ? v : null));
/** A GST number as typed: spaces and case do not matter; the database checks the format again. */
const rechargeGstin = z.string().trim().transform(v => v.replace(/\s+/g, '').toUpperCase()).refine(v => v === '' || /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/.test(v), 'Enter a valid 15-character GST number.')
  .optional().nullable().transform(v => (v ? v : null));
const rechargeFields = z.object({
  rechargeDate: isoDate,
  billingType: rechargeBillingTypeSchema,
  /** the amount before GST (for a Non-GST recharge, the whole amount) */
  rechargeAmount: rechargeAmount.refine(v => v > 0, 'Enter the recharge amount (above zero).'),
  gstAmount: rechargeAmount.default(0),
  gstNumber: rechargeGstin,
  /** Optional: when sent it must equal amount + GST (the database always computes it). */
  totalAmount: rechargeAmount.optional(),
  paymentReference: rechargeText(100, 'The payment reference can be at most 100 characters.'),
  remarks: rechargeText(1000, 'Remarks can be at most 1000 characters.'),
  screenshotId: uuidSchema.optional().nullable().transform(v => v ?? null)
});
const rechargeRules = (v: { billingType: string; rechargeAmount: number; gstAmount: number; gstNumber: string | null; totalAmount?: number }, ctx: z.RefinementCtx) => {
  const sum = Math.round(v.rechargeAmount * 100 + v.gstAmount * 100) / 100;
  if (v.billingType === 'NON_GST' && v.gstAmount !== 0) ctx.addIssue({ code: 'custom', path: ['gstAmount'], message: 'A Non-GST recharge has no GST amount.' });
  if (v.billingType === 'GST' && v.gstAmount > v.rechargeAmount) ctx.addIssue({ code: 'custom', path: ['gstAmount'], message: 'The GST amount cannot be more than the recharge amount.' });
  if (v.totalAmount !== undefined && Math.abs(v.totalAmount - sum) > 0.001) ctx.addIssue({ code: 'custom', path: ['totalAmount'], message: 'The total must equal the recharge amount plus the GST amount.' });
};
/** Editing: the customer, the kind and the RM are fixed, so none of them can be sent. */
export const rechargeBodySchema = rechargeFields.strict().superRefine(rechargeRules);
/** Creating: the customer is chosen; the Relationship Manager may be chosen from the Support members the database offers (and is checked there); the department and the status are never accepted from the browser. */
export const rechargeCreateSchema = rechargeFields.extend({ kind: rechargeKindSchema, customerId: uuidSchema, requestId: uuidSchema.optional(),
  /** the Relationship Manager credited with this recharge, when the recorder chose someone other than the customer's own; the database checks the person */
  rmId: uuidSchema.optional() }).strict().superRefine(rechargeRules)
  .refine(v => !!v.screenshotId, { message: 'Upload the screenshot of the payment.', path: ['screenshotId'] });
/** Accounts: the money arrived, did not arrive, or the recharge is rejected. */
export const rechargeVerifySchema = z
  .object({
    decision: z.enum(RECHARGE_VERIFY_DECISIONS, { errorMap: () => ({ message: 'Choose Payment received, Payment not received or Reject.' }) }),
    note: z.string().trim().max(500, 'The note can be at most 500 characters.').optional().nullable().transform(v => (v ? v : null)),
    /** what Accounts saw arrive: when sent it must equal the recharge total */
    receivedAmount: rechargeAmount.optional()
  })
  .strict()
  .refine(v => v.decision === 'RECEIVED' || (v.note ?? '').length >= 3, { message: 'Say why (a short note is required).', path: ['note'] });
/** Accounts: a correction of the billing details, with the reason. */
export const rechargeCorrectSchema = z
  .object({
    note: z.string({ required_error: 'Say what was corrected and why.' }).trim().min(3, 'Say what was corrected and why.').max(500, 'The note can be at most 500 characters.'),
    billingType: rechargeBillingTypeSchema.optional(),
    rechargeAmount: rechargeAmount.refine(v => v > 0, 'Enter the recharge amount (above zero).').optional(),
    gstAmount: rechargeAmount.optional(),
    gstNumber: rechargeGstin,
    paymentReference: rechargeText(100, 'The payment reference can be at most 100 characters.'),
    customerEmail: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254).optional().nullable().or(z.literal('')),
    customerPhone: z.string().trim().max(40).optional().nullable(),
    customerAddress: z.string().trim().max(500, 'The address can be at most 500 characters.').optional().nullable()
  })
  .strict();
export const rechargeListQuerySchema = z
  .object({
    kind: rechargeKindSchema.optional().or(z.literal('').transform(() => undefined)),
    search: z.string().trim().max(100).optional(),
    paymentStatus: z.union([z.literal(''), rechargePaymentStatusSchema]).optional(),
    invoiceStatus: z.union([z.literal(''), z.enum([...RECHARGE_INVOICE_STATUSES, 'GENERATED_ANY', 'DELIVERY_ANY'])]).optional(),
    from: isoDate.optional().or(z.literal('')),
    to: isoDate.optional().or(z.literal('')),
    min: z.coerce.number().min(0).max(200000000).optional().or(z.literal('').transform(() => undefined)),
    max: z.coerce.number().min(0).max(200000000).optional().or(z.literal('').transform(() => undefined)),
    rm: uuidSchema.optional().or(z.literal('').transform(() => undefined)),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).max(100000).default(0)
  })
  .strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The "from" date must not be after the "to" date.', path: ['to'] })
  .refine(v => v.min === undefined || v.max === undefined || v.min <= v.max, { message: 'The minimum amount must not be above the maximum.', path: ['max'] });
export const rechargePerformanceQuerySchema = z
  .object({ from: isoDate.optional().or(z.literal('')), to: isoDate.optional().or(z.literal('')), rm: uuidSchema.optional().or(z.literal('').transform(() => undefined)) })
  .strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The "from" date must not be after the "to" date.', path: ['to'] });
// ---- Recharge RM report (20270522000100)
export const RECHARGE_REPORT_STATUSES = ['PENDING', 'VERIFIED', 'COMPLETED', 'REJECTED', 'NOT_RECEIVED'] as const;
export const rechargeReportQuerySchema = z
  .object({
    from: isoDate.optional().or(z.literal('')), to: isoDate.optional().or(z.literal('')),
    rm: uuidSchema.optional().or(z.literal('').transform(() => undefined)), customer: uuidSchema.optional().or(z.literal('').transform(() => undefined)), department: uuidSchema.optional().or(z.literal('').transform(() => undefined)),
    kind: z.enum(['PANEL', 'MESSAGE']).optional().or(z.literal('').transform(() => undefined)), status: z.enum(RECHARGE_REPORT_STATUSES).optional().or(z.literal('').transform(() => undefined)),
    /** the customer's own Relationship Manager (20270525000100) */
    assignedRm: uuidSchema.optional().or(z.literal('').transform(() => undefined))
  })
  .strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The "from" date must not be after the "to" date.', path: ['to'] });
export const rechargeCustomerQuerySchema = z.object({ search: z.string().trim().max(100).optional() }).strict();
/** the people who may be chosen as the handler: for one customer (its department), else the recorder's own department */
export const rechargeRmChoicesQuerySchema = z.object({ customer: uuidSchema.optional().or(z.literal('').transform(() => undefined)) }).strict();
/** The payment proof: an image or a PDF, at most 5 MB. */
export const rechargeUploadSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200),
    mimeType: z.enum(RECHARGE_PROOF_TYPES, { errorMap: () => ({ message: 'The payment proof must be an image (PNG, JPEG or WebP) or a PDF.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(RECHARGE_MAX_FILE_BYTES, 'Files can be at most 5 MB.')
  })
  .strict();

// ---- Payment proof of a customer's payment (SALES-004 / SALES-011, migration 20270406000100)
export const paymentProofUploadSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200),
    mimeType: z.enum(RECHARGE_PROOF_TYPES, { errorMap: () => ({ message: 'The payment proof must be an image (PNG, JPEG or WebP) or a PDF.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(RECHARGE_MAX_FILE_BYTES, 'Files can be at most 5 MB.'),
    /** Accounts only: the recorded payment the proof belongs to (the database refuses it for anyone else). */
    paymentId: uuidSchema.optional().nullable()
  })
  .strict();

/** Lead tags (20270305000100). The database checks who may manage which tag, duplicates and departments again. */
export const leadTagListQuerySchema = z.object({ departmentId: uuidSchema.optional().or(z.literal('').transform(() => undefined)) }).strict();
export const leadTagSaveSchema = z
  .object({
    id: uuidSchema.optional(),
    label: z.string().trim().min(1, 'Give the tag a label.').max(40, 'Keep the label to 40 characters.'),
    colour: z.enum(LEAD_TAG_COLOURS, { errorMap: () => ({ message: 'Choose one of the tag colours.' }) }),
    stage: z.enum(LEAD_STATUSES, { errorMap: () => ({ message: 'Choose the stage the tag counts as.' }) }),
    departmentIds: z.array(uuidSchema).max(20, 'Choose up to 20 departments.').optional()
  })
  .strict();
export const leadTagRetireSchema = z.object({ retired: z.boolean() }).strict();
export const leadTagSetSchema = z.object({ tagId: uuidSchema }).strict();
/** Accounts: make the invoice of a verified recharge. Nothing here is a number or an amount: the database builds the invoice from the recharge. */
export const rechargeInvoiceGenerateSchema = z
  .object({
    hsnSac: z.string().trim().regex(/^[0-9]{4,8}$/, 'The HSN/SAC code is 4 to 8 digits.').optional().or(z.literal('').transform(() => undefined)),
    taxTreatment: z.enum(['INTRA_STATE', 'INTER_STATE'], { errorMap: () => ({ message: 'Choose intra-state (CGST + SGST) or inter-state (IGST).' }) }).optional()
  })
  .strict();
export const RECHARGE_DELIVERY_CHANNELS = ['EMAIL', 'WHATSAPP'] as const;
/** Accounts: send the invoice. "resend" is the deliberate second send of a channel that already went. */
export const rechargeInvoiceSendSchema = z
  .object({
    channels: z.array(z.enum(RECHARGE_DELIVERY_CHANNELS, { errorMap: () => ({ message: 'Choose e-mail or WhatsApp.' }) })).min(1, 'Choose e-mail, WhatsApp or both.').max(2).refine(v => new Set(v).size === v.length, 'Each channel once.'),
    resend: z.boolean().default(false)
  })
  .strict();
/** Accounts: the customer's contact for sending, with the reason. */
export const rechargeContactSchema = z
  .object({
    customerEmail: z.string().trim().toLowerCase().email('Enter a valid e-mail address.').max(254).optional().nullable().or(z.literal('')),
    customerPhone: z.string().trim().max(40).optional().nullable(),
    note: z.string({ required_error: 'Say what was corrected and why.' }).trim().min(3, 'Say what was corrected and why.').max(500)
  })
  .strict();

// ---------------------------------------------------------------------------
// Invoice numbering: the Super Admin sets the next number of a series (migration 20270313000100)
// ---------------------------------------------------------------------------
export const invoiceSeriesSetSchema = z.object({
  type: z.enum(['GST', 'NON_GST'], { errorMap: () => ({ message: 'Choose GST or Non-GST.' }) }),
  fy: z.string().trim().regex(/^[0-9]{2}-[0-9]{2}$/, 'Write the financial year like 26-27.')
    .refine(v => Number(v.slice(3, 5)) === (Number(v.slice(0, 2)) + 1) % 100, 'The financial year is two consecutive years, for example 26-27.'),
  next: z.coerce.number().int('The next number is a whole number.').min(1, 'The next number starts at 1.').max(99999, 'The next number has at most 5 digits.')
}).strict();
export type InvoiceSeriesSetInput = z.infer<typeof invoiceSeriesSetSchema>;


// ---- Demo pipeline (20270316000100): booking a Business Associate demo from a lead, in the client's time
const langCode = z.string().trim().toLowerCase().regex(/^[a-z]{2}$/, 'Choose the language.');
const tzName = z.string().trim().min(3, 'Choose the time zone.').max(64);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.');
export const demoSlotsQuerySchema = z
  .object({ serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose the product.'), language: langCode.optional(), clientTimezone: tzName, from: isoDay.optional(), to: isoDay.optional(),
    // Appointo choose-BA (20270426000100): the booker's chosen Business Associate; the database checks they may present (never trusted here)
    baId: z.string().uuid('Choose the Business Associate.').optional() })
  .strict();
export const demoBaOptionsQuerySchema = z
  .object({ serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose the product.'), language: langCode.optional() })
  .strict();
export const demoBookSchema = demoSlotsQuerySchema.omit({ from: true, to: true }).extend({
  startsAt: z.string().datetime({ offset: true, message: 'Choose one of the times offered.' }),
  idempotencyKey: z.string().min(8).max(100),
  note: optionalText(1000),
  // Appointo V1: the booker confirms they interpret when no Business Associate speaks the client's language (never assumed)
  interpreterConfirmed: z.boolean().optional()
}).strict();
export const demoPageQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(10) }).strict();
export const staffLocaleSchema = z
  .object({
    languages: z.array(z.object({ code: langCode, level: z.enum(['NATIVE', 'FLUENT', 'WORKING']) }).strict()).max(20).default([]),
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Choose the country.').nullable().optional(),
    timezone: tzName.nullable().optional()
  })
  .strict();
export const customerLocaleSchema = z
  .object({ language: langCode.nullable().optional(), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(), timezone: tzName.nullable().optional() })
  .strict();
export const baDemoProfileSchema = z
  .object({ skills: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/)).max(100), maxDemosPerDay: z.number().int().min(1).max(30).optional(), minGapMinutes: z.number().int().min(0).max(120).optional() })
  .strict();
export const demoProductSettingSchema = z.object({ durationMinutes: z.number().int().min(15).max(240), bufferMinutes: z.number().int().min(0).max(120) }).strict();
export const demoSettingsSchema = z
  .object({
    headlineMetric: z.enum(['DEMOS_COMPLETED', 'SHOW_RATE', 'DEMO_TO_SALE', 'DEMOS_BOOKED']).optional(),
    overrunWarningMinutes: z.number().int().min(0).max(60).optional(),
    searchHorizonDays: z.number().int().min(1).max(60).optional(),
    minNoticeMinutes: z.number().int().min(0).max(1440).optional(),
    slotGridMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]).optional()
  })
  .strict();

// ---- Demo pipeline, during the demo (20270317000100)
export const demoDayQuerySchema = z.object({ day: isoDay.optional() }).strict();
export const demoEndSchema = z.object({ completed: z.boolean(), authorisedPersonAttended: z.boolean().optional(), feedback: optionalText(3000) }).strict();
export const demoHandBackSchema = z.object({ reason: optionalText(500) }).strict();
export const demoOverrunSchema = z.object({ answer: z.enum(['HAND_OVER', 'WILL_MAKE_IT']) }).strict();

// ---- Demo pipeline, performance and the language gap (20270318000100)
export const demoPerformanceQuerySchema = z
  .object({
    role: z.enum(['TELECALLER', 'BA']).default('TELECALLER'),
    week: isoDay.optional(),
    departmentId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();
export const demoLanguageGapQuerySchema = z
  .object({ from: isoDay.optional(), to: isoDay.optional(), page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) })
  .strict();

// ---- (20270322000100) Crocodial calls: filters, sort, pages (the database decides whose calls the caller may see)
export const crocodialCallsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    personIds: csvOf(uuidSchema).optional(),
    departmentId: uuidSchema.optional(),
    /** (20270402000100) the Crocodial Admin account (connection), one of its branches, and the Sales / Support division of the mapping */
    connectionId: uuidSchema.optional(),
    branchId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    division: crocodialDivisionSchema.optional(),
    tagIds: csvOf(uuidSchema).optional(),
    stages: csvOf(z.enum(LEAD_STATUSES), 4).optional(),
    crocStatuses: csvOf(z.string().min(1).max(80)).optional(),
    linked: z.enum(['LINKED', 'UNLINKED']).optional(),
    callTypes: csvOf(z.enum(['incoming', 'outgoing', 'missed', 'voicemail', 'rejected', 'blocked', 'answered_elsewhere', 'unknown']), 8).optional(),
    connected: z.enum(['YES', 'NO', 'UNKNOWN']).optional(),
    minSeconds: z.coerce.number().int().min(0).max(86400).optional(),
    maxSeconds: z.coerce.number().int().min(0).max(86400).optional(),
    sort: z.enum(['newest', 'oldest', 'longest', 'shortest', 'person', 'tagOrder', 'tagName']).default('newest'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();

// ---- Telecaller <-> Business Associate synchronisation (20270327000100)
// a page number is capped so the offset can never overflow the database's integer
const syncPageParams = { ...pageParams, page: z.coerce.number().int().min(1).max(100000).default(1) };
export const baAssignedLeadsQuerySchema = z
  .object({
    search: trimmed(120).optional(),
    temperature: z.enum(LEAD_TEMPERATURES).optional(),
    demoStatus: z.enum(DEMO_WORKFLOW_STATUSES).optional(),
    demoOnly: z.enum(['true', 'false', '1', '0']).transform(v => v === 'true' || v === '1').optional(),
    ...syncPageParams
  })
  .strict();
// a calendar day (YYYY-MM-DD) that exists: 2026-13-40 is refused here, not by the database
const appointoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.')
  .refine(v => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Enter a valid date.');
export const telecallerDemosQuerySchema = z.object({ search: trimmed(120).optional(), status: z.enum(DEMO_WORKFLOW_STATUSES).optional(), ...syncPageParams,
  // Appointo, the Telecaller's workspace (20270426000300)
  assignment: z.enum(['PENDING_ASSIGNMENT', 'ASSIGNED']).optional(), baId: z.string().uuid().optional(),
  from: appointoDay.optional(), to: appointoDay.optional() }).strict();
export const baDemoWorkflowStatusSchema = z.object({ status: z.enum(BA_SETTABLE_DEMO_STATUSES), note: optionalText(1000) }).strict();
export const baDemoSummarySchema = z.object({ summary: trimmed(2000).min(1, 'Write the demo summary.') }).strict();
export const baContactTouchSchema = z.object({ channel: z.enum(['CALL', 'EMAIL', 'WHATSAPP']), note: optionalText(1000) }).strict();
export const telecallerDemoRequiredSchema = z.object({ required: z.boolean().default(true), note: optionalText(1000) }).strict();
export const telecallerBaLinkSchema = z.object({ baId: uuidSchema.nullable() }).strict();
// ---- (20270323000100) Accounts desk: manual income, expense sides, GST tracking, customer history (the database checks the accountant)
const pastIsoDate = isoDate.refine(v => {
  const d = new Date(`${v}T00:00:00`);
  return !Number.isNaN(d.getTime()) && v >= '2000-01-01' && d.getTime() <= Date.now() + 36 * 3600 * 1000;
}, 'Enter a date that is today or earlier.');
export const MANUAL_INCOME_OTHER = 'OTHER' as const;
export const manualIncomeSchema = z
  .object({
    /** a revenue department id, or "OTHER" (then `otherName` is required) */
    department: z.union([uuidSchema, z.literal(MANUAL_INCOME_OTHER)], { errorMap: () => ({ message: 'Choose the department.' }) }),
    otherName: optionalText(80),
    /** Sales or Support, for a department that has both (20270421000100); Other has none */
    division: z.enum(['SALES', 'SUPPORT']).nullable().optional(),
    /** the payer typed by hand; optional when an existing CRM customer is chosen (20270423000100) */
    clientName: trimmed(200).min(2, 'Enter the customer or payer name.').optional(),
    paymentMethod: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'], { errorMap: () => ({ message: 'Choose the payment method.' }) }),
    date: pastIsoDate,
    amount: money2,
    /** kept for older screens; the client name is stored as the source when it is missing */
    source: trimmed(80).min(2, 'Enter the income source.').optional(),
    description: optionalText(500),
    reference: optionalText(120),
    requestId: uuidSchema,
    // (20270423000100) optional here so older screens keep working; the Add Income form sends all of them
    title: trimmed(120).min(2, 'Enter the income title.').optional(),
    category: trimmed(80).min(2, 'Choose the income category.').optional(),
    customerId: uuidSchema.nullable().optional(),
    documentId: uuidSchema.nullable().optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.clientName && !v.customerId) {
      ctx.addIssue({ code: 'custom', path: ['clientName'], message: 'Choose the customer or type the payer name.' });
    }
    if (v.department === MANUAL_INCOME_OTHER && (!v.otherName || v.otherName.length < 2)) {
      ctx.addIssue({ code: 'custom', path: ['otherName'], message: 'Type the department or income category name.' });
    }
    if (v.department === MANUAL_INCOME_OTHER && v.division) {
      ctx.addIssue({ code: 'custom', path: ['division'], message: 'Other has no Sales or Support side.' });
    }
  });
export type ManualIncomeInput = z.infer<typeof manualIncomeSchema>;
export const manualIncomeQuerySchema = z.object({
  /** a department id, or OTHER */
  target: z.union([uuidSchema, z.literal(MANUAL_INCOME_OTHER)]).optional(),
  search: z.string().trim().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  includeVoid: booleanParam.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const voidReasonSchema = z.object({ reason: trimmed(500).min(3, 'Give the reason (at least 3 characters).') }).strict();
// ---- (20270423000100) Department income: title, category, customer, document; editing a manual entry
export const INCOME_CATEGORIES = ['Service fee', 'Subscription', 'Product sale', 'Recharge', 'Consulting', 'Commission', 'Interest', 'Refund received', 'Miscellaneous'] as const;
/** The Add / Edit Income form: everything the database requires of a new or edited entry (the request id is ignored on an edit). */
export const manualIncomeEditSchema = z
  .object({
    department: z.union([uuidSchema, z.literal(MANUAL_INCOME_OTHER)], { errorMap: () => ({ message: 'Choose the department.' }) }),
    otherName: optionalText(80),
    division: z.enum(['SALES', 'SUPPORT']).nullable().optional(),
    title: trimmed(120).min(2, 'Enter the income title.'),
    customerId: uuidSchema.nullable().optional(),
    clientName: trimmed(200).min(2, 'Enter the customer or payer name.').optional(),
    amount: money2,
    category: trimmed(80).min(2, 'Choose the income category.'),
    date: pastIsoDate,
    paymentMethod: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'], { errorMap: () => ({ message: 'Choose the payment mode.' }) }),
    reference: optionalText(120),
    description: optionalText(500),
    documentId: uuidSchema.nullable().optional(),
    requestId: uuidSchema
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.clientName && !v.customerId) {
      ctx.addIssue({ code: 'custom', path: ['clientName'], message: 'Choose the customer or type the payer name.' });
    }
    if (v.department === MANUAL_INCOME_OTHER && (!v.otherName || v.otherName.length < 2)) {
      ctx.addIssue({ code: 'custom', path: ['otherName'], message: 'Type the Other income category name.' });
    }
    if (v.department === MANUAL_INCOME_OTHER && v.division) {
      ctx.addIssue({ code: 'custom', path: ['division'], message: 'Other has no Sales or Support side.' });
    }
  });
export type ManualIncomeEditInput = z.infer<typeof manualIncomeEditSchema>;
export const EXPENSE_SIDES = ['SALES', 'SUPPORT'] as const;
export const deskExpenseSideSchema = z.object({ division: z.enum(EXPENSE_SIDES).nullable() }).strict();
export const deskExpenseBodySchema = z
  .object({
    expense: expenseSchema,
    division: z.enum(EXPENSE_SIDES).nullable(),
    /** booked to Other (20270421000100): no department, no side */
    other: z.boolean().optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.other && (v.division || v.expense.departmentId || (v.expense.allocations?.length ?? 0) > 0)) {
      ctx.addIssue({ code: 'custom', path: ['other'], message: 'An expense for Other has no department and no Sales or Support side.' });
    }
  });
export type DeskExpenseBody = z.infer<typeof deskExpenseBodySchema>;
export const deskExpensesQuerySchema = z.object({
  departmentId: uuidSchema.optional(),
  division: z.enum(['SALES', 'SUPPORT', 'UNSET']).optional(),
  /** only the expenses booked to Other */
  other: booleanParam.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const GST_STATUSES = ['PAID', 'PARTIAL', 'PENDING'] as const;
export const gstListQuerySchema = z.object({
  status: z.enum(GST_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  customerId: uuidSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const gstPaymentSchema = z
  .object({ amount: money2, paidOn: pastIsoDate, reference: optionalText(120), note: optionalText(500), requestId: uuidSchema })
  .strict();
export type GstPaymentInput = z.infer<typeof gstPaymentSchema>;
// (20270421000100) the GST dashboard: every invoice with its payment status from the payment records
export const GST_INVOICE_STATUSES = ['PAID', 'PARTIAL', 'UNPAID'] as const;
export const gstInvoicesQuerySchema = z
  .object({
    status: z.enum(GST_INVOICE_STATUSES).optional(),
    search: z.string().trim().max(100).optional(),
    departmentId: uuidSchema.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .refine(v => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end date must be on or after the start date.' });
export const deskCustomersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  filter: z.enum(['WITH_PURCHASES', 'NO_PURCHASES']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
});
// (20270422000100) Other transactions with edits and a supporting document; the Customers ledger; the GST register
export const OTHER_KINDS = ['INCOME', 'EXPENSE'] as const;
export const OTHER_PAYMENT_METHODS = ['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'] as const;
export const otherTransactionSchema = z
  .object({
    kind: z.enum(OTHER_KINDS, { errorMap: () => ({ message: 'Choose Income or Expense.' }) }),
    title: trimmed(120).min(2, 'Enter the transaction title.'),
    date: pastIsoDate,
    amount: money2,
    category: trimmed(80).min(2, 'Enter the category.'),
    paymentMethod: z.enum(OTHER_PAYMENT_METHODS, { errorMap: () => ({ message: 'Choose the payment mode.' }) }),
    description: optionalText(500),
    reference: optionalText(120),
    /** a supporting document uploaded first (POST /accounts/desk/finance-documents) */
    documentId: uuidSchema.nullable().optional(),
    /** one entry per request id: a retry never adds it twice (ignored on an edit) */
    requestId: uuidSchema,
    /** (20270423000100) Received From (income) / Paid To (expense); left out by older screens, which keeps the stored value */
    party: optionalText(200)
  })
  .strict();
export type OtherTransactionInput = z.infer<typeof otherTransactionSchema>;
// (20270428000200) The name shown on the Other card of Department Income (a display label only)
export const otherLabelSchema = z.object({ label: trimmed(40).min(2, 'The name must be 2 to 40 characters.').refine(v => !/[<>]/.test(v), 'The name cannot contain < or >.') }).strict();
export type OtherLabelInput = z.infer<typeof otherLabelSchema>;
export const otherKindSchema = z.enum(OTHER_KINDS, { errorMap: () => ({ message: 'Choose Income or Expense.' }) });
export const otherTransactionsQuerySchema = z
  .object({
    kind: z.enum(OTHER_KINDS).optional(),
    search: z.string().trim().max(100).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .refine(v => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end date must be on or after the start date.' });
export const FINANCE_DOCUMENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export const FINANCE_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
export const financeDocumentUploadSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200),
    mimeType: z.enum(FINANCE_DOCUMENT_TYPES, { errorMap: () => ({ message: 'The document must be an image (PNG, JPEG or WebP) or a PDF.' }) }),
    sizeBytes: z.coerce.number().int().positive().max(FINANCE_DOCUMENT_MAX_BYTES, 'Files can be at most 5 MB.')
  })
  .strict();
export const gstRegisterQuerySchema = z
  .object({
    status: z.enum(GST_INVOICE_STATUSES).optional(),
    search: z.string().trim().max(100).optional(),
    departmentId: uuidSchema.optional(),
    division: z.enum(EXPENSE_SIDES).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .refine(v => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end date must be on or after the start date.' });
export type GstRegisterQuery = z.infer<typeof gstRegisterQuerySchema>;
export const CUSTOMER_LEDGER_STATUSES = ['PAID', 'PARTIAL', 'UNPAID', 'NO_INVOICE'] as const;
export const customerLedgerQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    departmentId: uuidSchema.optional(),
    division: z.enum(EXPENSE_SIDES).optional(),
    status: z.enum(CUSTOMER_LEDGER_STATUSES).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .refine(v => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end date must be on or after the start date.' });
export type CustomerLedgerQuery = z.infer<typeof customerLedgerQuerySchema>;

// ---- Meeting invitations to a whole team / department (migration 20270325000100) ----
export const meetingDirectoryGroupQuerySchema = z.object({ group: z.enum(['TEAM', 'DEPARTMENT'], { message: 'Choose your team or your department.' }) }).strict();

// ---- Daily Report: Previous Reports (migration 20270326000100): the author's own reports, edit and resubmit ----
export const PREVIOUS_REPORT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'RESUBMITTED'] as const;
export const previousReportsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    status: z.enum(PREVIOUS_REPORT_STATUSES, { message: 'Choose a valid approval status.' }).optional(),
    search: z.string().trim().max(100, 'Keep the search under 100 characters.').optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10)
  })
  .strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date.', path: ['from'] });
export type PreviousReportsQuery = z.infer<typeof previousReportsQuerySchema>;
/** Edit and resubmit: only the three fields change (the report date, the tasks and the title stay as submitted). */
export const previousReportEditSchema = z
  .object({
    workCompleted: z.string().max(4000, 'Keep each field under 4000 characters.'),
    pendingWork: z.string().max(4000, 'Keep each field under 4000 characters.').nullable().optional(),
    remarks: z.string().max(4000, 'Keep each field under 4000 characters.').nullable().optional(),
    expectedRevision: z.number().int().min(1).optional()
  })
  .strict()
  .superRefine((v, ctx) => addReportWordIssues(ctx, { workCompleted: v.workCompleted, pendingWork: v.pendingWork, remarks: v.remarks }));
export type PreviousReportEditInput = z.infer<typeof previousReportEditSchema>;

// ---- Supervision of the unified departments (International, Reseller) ----------------------------------------------------------
export const unifiedSupervisionQuerySchema = z
  .object({
    section: z.enum(['OVERVIEW', 'TEAM', 'SALES', 'SUPPORT', 'TASKS', 'REPORTS', 'PERFORMANCE', 'MEETINGS']).default('OVERVIEW'),
    departmentId: uuidSchema.optional(),
    teamId: uuidSchema.optional(),
    personId: uuidSchema.optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date format YYYY-MM-DD.').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date format YYYY-MM-DD.').optional()
  })
  .strict();
export type UnifiedSupervisionQuery = z.infer<typeof unifiedSupervisionQuerySchema>;
// ---- Amuwa Design Studio weekly reports (migration 20270328000100) ----
const dswRangeOk = (v: { from: string; to: string }) => v.from <= v.to;
const dswRangeShort = (v: { from: string; to: string }) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 30;
export const dswWeekQuerySchema = z.object({ from: isoDate, to: isoDate }).strict()
  .refine(dswRangeOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(dswRangeShort, { message: 'Choose at most 31 days.', path: ['to'] });
export const dswReportQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  type: z.enum(['INDIVIDUAL', 'TEAM', 'DEPARTMENT'], { message: 'Choose an individual, team or department report.' }),
  subjectId: uuidSchema.optional()
}).strict()
  .refine(dswRangeOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(dswRangeShort, { message: 'Choose at most 31 days.', path: ['to'] })
  .refine(v => v.type !== 'INDIVIDUAL' || !!v.subjectId, { message: 'Choose the employee.', path: ['subjectId'] });
export type DswReportQuery = z.infer<typeof dswReportQuerySchema>;
export const dswForwardSchema = z.object({
  type: z.enum(['INDIVIDUAL', 'TEAM', 'DEPARTMENT'], { message: 'Choose an individual, team or department report.' }),
  subjectId: uuidSchema.nullable().optional(),
  from: isoDate,
  to: isoDate,
  targets: z.array(z.enum(['HR', 'SUPER_ADMIN'])).min(1, 'Choose HR, the Super Admin, or both.').max(2),
  requestId: uuidSchema
}).strict()
  .refine(dswRangeOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(dswRangeShort, { message: 'Choose at most 31 days.', path: ['to'] })
  .refine(v => v.type !== 'INDIVIDUAL' || !!v.subjectId, { message: 'Choose the employee.', path: ['subjectId'] });
export type DswForwardInput = z.infer<typeof dswForwardSchema>;
export const dswForwardsQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(['INDIVIDUAL', 'TEAM', 'DEPARTMENT']).optional(),
  reviewStatus: z.enum(['PENDING', 'REVIEWED']).optional(),
  departmentId: uuidSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
}).strict();
export type DswForwardsQuery = z.infer<typeof dswForwardsQuerySchema>;
export const dswReviewSchema = z.object({
  remarks: z.string().trim().max(2000, 'Keep the remarks under 2000 characters.').nullable().optional(),
  reviewed: z.boolean()
}).strict().refine(v => v.reviewed || !!v.remarks, { message: 'Write a remark or mark the report reviewed.', path: ['remarks'] });
export const dswHrRecipientSchema = z.object({ profileId: uuidSchema, allowed: z.boolean() }).strict();

// ---- Daily reports: direct visibility through the hierarchy (20270401000100) ----
/** The longest range the hierarchy view reads at once (the database refuses more). */
export const DAILY_REPORT_HIERARCHY_MAX_DAYS = 93;
export const dailyReportHierarchyQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    departmentId: uuidSchema.optional(),
    teamId: uuidSchema.optional(),
    designation: z.string().trim().max(100).optional(),
    search: z.string().trim().max(100, 'Keep the search under 100 characters.').optional(),
    status: z.enum(['SUBMITTED', 'PENDING'], { message: 'Choose Submitted or Pending.' }).optional()
  })
  .strict()
  .refine(d => d.to >= d.from, { message: 'The period must end on or after its start.', path: ['to'] })
  .refine(d => (Date.parse(d.to) - Date.parse(d.from)) / 86400000 < DAILY_REPORT_HIERARCHY_MAX_DAYS, {
    message: `Choose at most ${DAILY_REPORT_HIERARCHY_MAX_DAYS} days.`, path: ['to']
  });
export type DailyReportHierarchyQuery = z.infer<typeof dailyReportHierarchyQuerySchema>;
export type DailyReportRangePreset = 'TODAY' | 'YESTERDAY' | 'DATE' | 'THIS_WEEK' | 'LAST_WEEK' | 'CUSTOM';
const isoOfDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The dates of a filter preset; weeks run Monday to Sunday (ends after today are cut at today). today: YYYY-MM-DD. */
export function dailyReportRange(preset: DailyReportRangePreset, today: string, date?: string, custom?: { from: string; to: string }): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  const shift = (n: number) => { const x = new Date(base); x.setDate(x.getDate() + n); return isoOfDate(x); };
  const dow = (base.getDay() + 6) % 7; // Monday = 0
  switch (preset) {
    case 'TODAY': return { from: today, to: today };
    case 'YESTERDAY': return { from: shift(-1), to: shift(-1) };
    case 'DATE': return { from: date || today, to: date || today };
    case 'THIS_WEEK': return { from: shift(-dow), to: today };
    case 'LAST_WEEK': return { from: shift(-dow - 7), to: shift(-dow - 1) };
    case 'CUSTOM': return custom && custom.from && custom.to ? custom : { from: today, to: today };
  }
}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2a: project codes, task IDs, task types and the structured task fields (20270414000200).
// The database function checks every value again (private.ai_studio_task_fields).
// ---------------------------------------------------------------------------
export const AI_STUDIO_TASK_TYPES = ['FEATURE', 'BUG_FIX', 'IMPROVEMENT', 'UI_UX', 'RESEARCH', 'TESTING', 'SECURITY', 'INFRASTRUCTURE', 'REFACTORING',
  'DOCUMENTATION', 'MAINTENANCE', 'TECH_DEBT'] as const;
export const AI_STUDIO_TASK_TYPE_LABELS: Record<(typeof AI_STUDIO_TASK_TYPES)[number], string> = {
  FEATURE: 'Feature', BUG_FIX: 'Bug fix', IMPROVEMENT: 'Improvement', UI_UX: 'UI / UX', RESEARCH: 'Research', TESTING: 'Testing', SECURITY: 'Security',
  INFRASTRUCTURE: 'Infrastructure', REFACTORING: 'Refactoring', DOCUMENTATION: 'Documentation', MAINTENANCE: 'Maintenance', TECH_DEBT: 'Technical debt'
};
export const AI_STUDIO_COMPLEXITIES = ['SMALL', 'MEDIUM', 'LARGE', 'COMPLEX'] as const;
export const AI_STUDIO_TECH_TEXT_KEYS = ['existingBehaviour', 'expectedBehaviour', 'technicalRequirements', 'references', 'implementationNotes'] as const;
const aiStudioOptText = (max: number, label: string) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max, `${label} can have at most ${max} characters.`).nullable().optional());
const aiStudioHttpLink = z.string().trim().max(500).regex(/^https?:\/\/[^\s<>"]+$/i, 'A link must start with http:// or https://.');
export const aiStudioTaskTechSchema = z
  .object({
    existingBehaviour: aiStudioOptText(4000, 'Each technical section'),
    expectedBehaviour: aiStudioOptText(4000, 'Each technical section'),
    technicalRequirements: aiStudioOptText(4000, 'Each technical section'),
    references: aiStudioOptText(4000, 'Each technical section'),
    implementationNotes: aiStudioOptText(4000, 'Each technical section'),
    repositoryUrl: z.preprocess(v => (v === '' ? null : v), aiStudioHttpLink.nullable().optional()),
    branch: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(200).regex(/^[A-Za-z0-9._/-]+$/, 'Enter the branch name only (letters, digits, . _ / -).').nullable().optional()),
    pullRequestLinks: z.array(aiStudioHttpLink).max(5, 'Up to 5 links in each list.').optional(),
    documentationLinks: z.array(aiStudioHttpLink).max(5, 'Up to 5 links in each list.').optional()
  })
  .strict();
/** The structured fields of a task (create and edit). */
export const aiStudioTaskFieldsSchema = z
  .object({
    taskType: z.preprocess(v => (v === '' ? null : v), z.enum(AI_STUDIO_TASK_TYPES).nullable().optional()),
    complexity: z.preprocess(v => (v === '' ? null : v), z.enum(AI_STUDIO_COMPLEXITIES).nullable().optional()),
    estimateHours: z.preprocess(v => (v === '' ? null : v),
      z.coerce.number({ invalid_type_error: 'Enter the estimate in hours (for example 6 or 2.5).' }).min(0.5, 'The estimate must be between 0.5 and 999 hours.').max(999, 'The estimate must be between 0.5 and 999 hours.').nullable().optional()),
    businessObjective: aiStudioOptText(2000, 'The business objective'),
    acceptanceCriteria: z.array(z.string().trim().max(300, 'Each acceptance criterion can have at most 300 characters.')).max(20, 'Up to 20 acceptance criteria.').optional(),
    tech: aiStudioTaskTechSchema.optional(),
    startDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional())
  })
  .strict();
export type AiStudioTaskFieldsInput = z.infer<typeof aiStudioTaskFieldsSchema>;
/** POST /ai-studio/tasks with the structured fields; clientRequestId makes a repeated request (a double click, a retry) return the first task. */
export const aiStudioTaskCreateFullSchema = aiStudioTaskCreateSchema
  .extend(aiStudioTaskFieldsSchema.shape)
  .extend({ clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional() })
  .strict();
export type AiStudioTaskCreateFullInput = z.infer<typeof aiStudioTaskCreateFullSchema>;
/** PATCH /ai-studio/tasks/:id/details: the whole set of fields (one that is left out is cleared), with the version the screen loaded. */
export const aiStudioTaskDetailsSchema = aiStudioTaskFieldsSchema.extend({ expectedVersion: z.coerce.number().int().min(1).optional() }).strict();
export type AiStudioTaskDetailsInput = z.infer<typeof aiStudioTaskDetailsSchema>;
/** GET /ai-studio/tasks/resolve/:ref: a task ID (CRM-0142) or a uuid. */
export const aiStudioTaskRefSchema = z.string().trim().regex(/^([A-Za-z][A-Za-z0-9]{1,9}-\d{1,9}|[0-9a-fA-F-]{36})$/, 'Enter a task ID such as CRM-0142.');
/** PATCH /ai-studio/projects/:id/details: a key that is left out stays as it is. */
export const aiStudioProjectDetailsSchema = z
  .object({
    code: z.preprocess(v => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toUpperCase()) : v),
      z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'The project code is 2 to 10 capital letters or digits, starting with a letter (for example CRM).').nullable().optional()),
    businessObjective: aiStudioOptText(2000, 'The business objective'),
    ownerId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    leadId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    startDate: z.preprocess(v => (v === '' ? null : v), isoDate.nullable().optional()),
    priority: z.preprocess(v => (v === '' ? null : v), z.enum(AI_STUDIO_PRIORITIES).nullable().optional()),
    repositoryLinks: z.array(z.object({ label: z.string().trim().max(60, 'A link label can have at most 60 characters.').default(''), url: aiStudioHttpLink }).strict())
      .max(5, 'Up to 5 repository links.').optional()
  })
  .strict();
export type AiStudioProjectDetailsInput = z.infer<typeof aiStudioProjectDetailsSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2b: moving a task through its stages, reassigning it, the rules per task type (20270414000300).
// The database decides who may do which move (private.ai_studio_next_stages).
// ---------------------------------------------------------------------------
export const AI_STUDIO_DEV_STAGES = ['BACKLOG', 'ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED', 'DONE', 'CANCELLED'] as const;
export const AI_STUDIO_DEV_STAGE_LABELS: Record<(typeof AI_STUDIO_DEV_STAGES)[number], string> = {
  BACKLOG: 'Backlog', ASSIGNED: 'Assigned', PLANNING: 'Planning', IN_DEVELOPMENT: 'In development', CODE_REVIEW: 'Code review', TESTING: 'Testing',
  READY_FOR_RELEASE: 'Ready for release', DEPLOYED: 'Deployed', DONE: 'Done', CANCELLED: 'Cancelled'
};
const aiStudioRequestKey = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.');
export const aiStudioTaskMoveSchema = z
  .object({
    stage: z.enum(AI_STUDIO_DEV_STAGES),
    note: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The note can have at most 2000 characters.').nullable().optional()),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    clientRequestId: aiStudioRequestKey.optional()
  })
  .strict();
export type AiStudioTaskMoveInput = z.infer<typeof aiStudioTaskMoveSchema>;
export const aiStudioTaskReassignSchema = z
  .object({
    assigneeId: uuidSchema,
    reason: z.string().trim().min(3, 'Say why the task is reassigned (3 to 500 characters).').max(500, 'Say why the task is reassigned (3 to 500 characters).'),
    expectedVersion: z.coerce.number().int().min(1).optional()
  })
  .strict();
export type AiStudioTaskReassignInput = z.infer<typeof aiStudioTaskReassignSchema>;
export const aiStudioTypeRuleSchema = z
  .object({ needsReview: z.boolean().optional(), needsQa: z.boolean().optional(), needsRelease: z.boolean().optional(), needsApproval: z.boolean().optional() })
  .strict()
  .refine(v => Object.keys(v).length > 0, { message: 'Change at least one rule.' });
export type AiStudioTypeRuleInput = z.infer<typeof aiStudioTypeRuleSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2c: the people on a task, its checklist, blockers and notes (20270414000400).
// The database decides who may do each of them and checks every value again.
// ---------------------------------------------------------------------------
export const AI_STUDIO_TASK_PERSON_ROLES = ['CONTRIBUTOR', 'REVIEWER', 'QA'] as const;
export const AI_STUDIO_TASK_PERSON_ROLE_LABELS: Record<(typeof AI_STUDIO_TASK_PERSON_ROLES)[number], string> = {
  CONTRIBUTOR: 'Contributor', REVIEWER: 'Code reviewer', QA: 'QA reviewer'
};
export const AI_STUDIO_BLOCKER_CATEGORIES = [
  'MISSING_REQUIREMENTS', 'WAITING_APPROVAL', 'EXTERNAL_API', 'INFRASTRUCTURE', 'TEST_ENV_UNAVAILABLE', 'DEPENDENCY', 'ACCESS', 'AI_TOOL_LIMIT', 'OTHER'
] as const;
export const AI_STUDIO_BLOCKER_CATEGORY_LABELS: Record<(typeof AI_STUDIO_BLOCKER_CATEGORIES)[number], string> = {
  MISSING_REQUIREMENTS: 'Missing requirements', WAITING_APPROVAL: 'Waiting for approval', EXTERNAL_API: 'External API', INFRASTRUCTURE: 'Infrastructure',
  TEST_ENV_UNAVAILABLE: 'Test environment unavailable', DEPENDENCY: 'Another task', ACCESS: 'Access', AI_TOOL_LIMIT: 'AI tool limit', OTHER: 'Other'
};
const aiStudioOptionalText = (max: number, message: string) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max, message).nullable().optional());
export const aiStudioTaskPersonSchema = z.object({ profileId: uuidSchema, role: z.enum(AI_STUDIO_TASK_PERSON_ROLES) }).strict();
export type AiStudioTaskPersonInput = z.infer<typeof aiStudioTaskPersonSchema>;
export const aiStudioChecklistAddSchema = z
  .object({ text: z.string().trim().min(1, 'Write the step (1 to 300 characters).').max(300, 'Write the step (1 to 300 characters).') })
  .strict();
export type AiStudioChecklistAddInput = z.infer<typeof aiStudioChecklistAddSchema>;
export const aiStudioChecklistSetSchema = z.object({ done: z.boolean() }).strict();
export type AiStudioChecklistSetInput = z.infer<typeof aiStudioChecklistSetSchema>;
export const aiStudioBlockerRaiseSchema = z
  .object({
    category: z.enum(AI_STUDIO_BLOCKER_CATEGORIES),
    description: z.string().trim().min(3, 'Describe what blocks the task (3 to 2000 characters).').max(2000, 'Describe what blocks the task (3 to 2000 characters).'),
    needsFromId: z.preprocess(v => (v === '' ? null : v), uuidSchema.nullable().optional()),
    needsTeam: aiStudioOptionalText(100, 'The team name can have at most 100 characters.'),
    expectedNextAction: aiStudioOptionalText(500, 'The next action can have at most 500 characters.')
  })
  .strict();
export type AiStudioBlockerRaiseInput = z.infer<typeof aiStudioBlockerRaiseSchema>;
export const aiStudioBlockerResolveSchema = z.object({ resolution: aiStudioOptionalText(1000, 'The resolution can have at most 1000 characters.') }).strict();
export type AiStudioBlockerResolveInput = z.infer<typeof aiStudioBlockerResolveSchema>;
export const aiStudioTaskNoteSchema = z
  .object({
    note: z.string().trim().min(3, 'Write the note (3 to 2000 characters).').max(2000, 'Write the note (3 to 2000 characters).'),
    clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
  })
  .strict();
export type AiStudioTaskNoteInput = z.infer<typeof aiStudioTaskNoteSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2d: dependencies between tasks and subtasks (20270414000500).
// The database decides who may link, refuses a dependency that goes in a circle, and checks every value again.
// ---------------------------------------------------------------------------
export const AI_STUDIO_LINK_KINDS = ['DEPENDS_ON', 'RELATES_TO', 'DUPLICATE_OF'] as const;
/** How a link reads from each end (OUT: from this task; IN: from the other one). */
export const AI_STUDIO_LINK_LABELS: Record<(typeof AI_STUDIO_LINK_KINDS)[number], { OUT: string; IN: string }> = {
  DEPENDS_ON: { OUT: 'Waits for', IN: 'Blocks' },
  RELATES_TO: { OUT: 'Relates to', IN: 'Relates to' },
  DUPLICATE_OF: { OUT: 'Duplicate of', IN: 'Duplicated by' }
};
export const aiStudioTaskLinkSchema = z.object({ other: aiStudioTaskRefSchema, kind: z.enum(AI_STUDIO_LINK_KINDS) }).strict();
export type AiStudioTaskLinkInput = z.infer<typeof aiStudioTaskLinkSchema>;
/** POST /ai-studio/tasks/:id/subtasks: a task's fields without the project (the parent's). */
export const aiStudioSubtaskCreateSchema = aiStudioTaskCreateFullSchema.omit({ projectId: true }).strict();
export type AiStudioSubtaskCreateInput = z.infer<typeof aiStudioSubtaskCreateSchema>;
export const aiStudioTaskParentSchema = z.object({ parentId: uuidSchema.nullable() }).strict();
export type AiStudioTaskParentInput = z.infer<typeof aiStudioTaskParentSchema>;

// Developer tickets Phase 3b: a task made from a ticket is a task like any other (AI Studio's create schema, with its request key)
export const bugTaskCreateSchema = aiStudioTaskCreateFullSchema;
export type BugTaskCreateInput = z.infer<typeof bugTaskCreateSchema>;

// Developer tickets Phase 3c (migration 20270414000800): the reply targets and working hours (the Managing Director; the database checks again)
const slaMinutes = (label: string, max: number) =>
  z.number({ invalid_type_error: `Enter the ${label} in minutes.` }).int(`The ${label} must be a whole number of minutes from 1 to ${max}.`)
    .min(1, `The ${label} must be a whole number of minutes from 1 to ${max}.`).max(max, `The ${label} must be a whole number of minutes from 1 to ${max}.`);
const slaHour = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Enter the hours as HH:MM, for example 10:00.');
export const DEV_BUG_SLA_TARGET_KEYS = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'FEATURE_REQUEST'] as const;
export const bugSlaTargetSchema = z.object({
  targetKey: z.enum(DEV_BUG_SLA_TARGET_KEYS),
  responseMinutes: slaMinutes('reply target', 43200),
  resolutionMinutes: slaMinutes('resolution target', 525600).nullable().optional(),
  escalateAfterMinutes: slaMinutes('escalation time', 43200).nullable().optional()
}).strict().superRefine((t, ctx) => {
  if (t.escalateAfterMinutes != null && t.escalateAfterMinutes < t.responseMinutes) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['escalateAfterMinutes'], message: 'The Managing Director is told after the reply target has passed: the escalation time cannot be shorter than it.' });
  }
  if (t.resolutionMinutes != null && t.resolutionMinutes < t.responseMinutes) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['resolutionMinutes'], message: 'The resolution target cannot be shorter than the reply target.' });
  }
});
const slaHourMinutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
export const bugSlaSettingsSchema = z.object({
  coverageStart: slaHour.optional(),
  coverageEnd: slaHour.optional(),
  urgentAllDays: z.boolean().optional(),
  enabled: z.boolean().optional(),
  targets: z.array(bugSlaTargetSchema).max(5).optional()
}).strict().superRefine((p, ctx) => {
  if (p.coverageStart && p.coverageEnd && slaHourMinutes(p.coverageEnd) < slaHourMinutes(p.coverageStart) + 60) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['coverageEnd'], message: 'The working hours must end at least an hour after they start.' });
  }
  const keys = (p.targets ?? []).map(t => t.targetKey);
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['targets'], message: 'Choose the priority each target is for, once.' });
});
export type BugSlaSettingsInput = z.infer<typeof bugSlaSettingsSchema>;

// AI Studio Phase 4a (migration 20270414000900): milestones and sprints (the database checks every rule again)
const planText = (max: number, label: string) => z.string().trim().max(max, `The ${label} can have at most ${max} characters.`);
export const aiStudioMilestoneSchema = z.object({
  version: z.number().int().positive().optional(),
  title: z.string().trim().min(1, 'Give the milestone a title.').max(200, 'The title can have at most 200 characters.'),
  description: planText(4000, 'description').nullable().optional(),
  targetDate: isoDate.nullable().optional(),
  responsibleId: uuidSchema.nullable().optional(),
  criteria: planText(4000, 'completion criteria').nullable().optional(),
  dependsOnId: uuidSchema.nullable().optional(),
  position: z.number().int().min(0).max(10000).optional()
}).strict();
export type AiStudioMilestoneInput = z.infer<typeof aiStudioMilestoneSchema>;
export const AI_STUDIO_MILESTONE_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;
export const aiStudioMilestoneStatusSchema = z.object({
  status: z.enum(AI_STUDIO_MILESTONE_STATUSES),
  version: z.number().int().positive(),
  reason: planText(1000, 'reason').nullable().optional()
}).strict();
export type AiStudioMilestoneStatusInput = z.infer<typeof aiStudioMilestoneStatusSchema>;
const SPRINT_MAX_DAYS = 55;
export const aiStudioSprintSchema = z.object({
  version: z.number().int().positive().optional(),
  name: z.string().trim().min(1, 'Give the sprint a name.').max(120, 'The name can have at most 120 characters.'),
  goal: planText(2000, 'goal').nullable().optional(),
  startDate: isoDate,
  endDate: isoDate,
  capacityHours: z.number({ invalid_type_error: 'Enter the capacity in hours.' }).min(0, 'The capacity is between 0 and 20000 hours.').max(20000, 'The capacity is between 0 and 20000 hours.').nullable().optional(),
  retroNotes: planText(4000, 'retrospective notes').nullable().optional()
}).strict().superRefine((s, ctx) => {
  const start = dayNumber(s.startDate), end = dayNumber(s.endDate);
  if (start === null) { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['startDate'], message: 'Enter a real start date.' }); return; }
  if (end === null) { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'Enter a real end date.' }); return; }
  const days = end - start;
  if (days < 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'The sprint ends on or after its start.' });
  else if (days > SPRINT_MAX_DAYS) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'A sprint lasts at most 8 weeks.' });
});
export type AiStudioSprintInput = z.infer<typeof aiStudioSprintSchema>;
export const aiStudioSprintStartSchema = z.object({ version: z.number().int().positive() }).strict();
export const aiStudioSprintCloseSchema = z.object({
  version: z.number().int().positive(),
  /** the planned sprint the unfinished tasks move to; null: out of any sprint */
  nextSprintId: uuidSchema.nullable(),
  retroNotes: planText(4000, 'retrospective notes').nullable().optional()
}).strict();
export type AiStudioSprintCloseInput = z.infer<typeof aiStudioSprintCloseSchema>;
/** a key present changes it; null takes the task out */
export const aiStudioTaskPlanSchema = z.object({
  milestoneId: uuidSchema.nullable().optional(),
  sprintId: uuidSchema.nullable().optional()
}).strict().refine(p => p.milestoneId !== undefined || p.sprintId !== undefined, { message: 'Choose a milestone or a sprint.' });
export type AiStudioTaskPlanInput = z.infer<typeof aiStudioTaskPlanSchema>;

// AI Studio Phase 4b (migration 20270414001000): the project board (the database checks every filter again)
export const AI_STUDIO_BOARD_COLUMNS = ['BACKLOG', 'ASSIGNED', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'RELEASE', 'DONE'] as const;
const boardFlag = z.preprocess(v => (v === 'true' || v === true ? true : v === 'false' || v === false || v === '' || v === undefined ? false : v), z.boolean());
const boardBlank = (v: unknown) => (v === '' ? undefined : v);
/** the query string of GET /ai-studio/projects/:id/board; `limits` is "TESTING:100,DONE:150" (a column shows 1 to 500 cards) */
export const aiStudioBoardQuerySchema = z.object({
  sprint: z.preprocess(boardBlank, z.union([z.literal('NONE'), uuidSchema]).optional()),
  /** a person, or 'NONE' for the items nobody has (20270414001200) */
  assignee: z.preprocess(boardBlank, z.union([z.literal('NONE'), uuidSchema]).optional()),
  type: z.preprocess(boardBlank, z.enum(AI_STUDIO_TASK_TYPES).optional()),
  priority: z.preprocess(boardBlank, z.enum(AI_STUDIO_PRIORITIES).optional()),
  blocked: boardFlag.optional(),
  overdue: boardFlag.optional(),
  limits: z.preprocess(boardBlank, z.string().max(200).optional())
}).strict().transform((q, ctx) => {
  const limits: Partial<Record<(typeof AI_STUDIO_BOARD_COLUMNS)[number], number>> = {};
  for (const part of (q.limits ?? '').split(',').filter(Boolean)) {
    const [col, n] = part.split(':');
    const count = Number(n);
    if (!(AI_STUDIO_BOARD_COLUMNS as readonly string[]).includes(col) || !Number.isInteger(count) || count < 1 || count > 500) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A column shows 1 to 500 cards.', path: ['limits'] });
      return z.NEVER;
    }
    limits[col as (typeof AI_STUDIO_BOARD_COLUMNS)[number]] = count;
  }
  return { sprint: q.sprint ?? null, assignee: q.assignee ?? null, type: q.type ?? null, priority: q.priority ?? null,
           blocked: q.blocked ?? false, overdue: q.overdue ?? false, limits };
});
export type AiStudioBoardQuery = z.infer<typeof aiStudioBoardQuerySchema>;

// AI Studio Phase 4c (migration 20270414001100): workload and capacity (the database checks the window again)
const workloadDate = z.preprocess(v => (v === '' ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date as YYYY-MM-DD.').optional());
/** the query string of GET /ai-studio/workload: a window of at most 9 weeks (63 days), two weeks from today by default */
export const aiStudioWorkloadQuerySchema = z.object({ from: workloadDate, to: workloadDate }).strict()
  .refine(q => !q.from || !q.to || q.to >= q.from, { message: 'The window ends on or after its start.', path: ['to'] })
  .refine(q => !q.from || !q.to || (Date.parse(q.to) - Date.parse(q.from)) / 86400000 <= 62, { message: 'The window is at most 9 weeks.', path: ['to'] })
  .transform(q => ({ ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) }));
export type AiStudioWorkloadQuery = z.infer<typeof aiStudioWorkloadQuerySchema>;
/** the hours of a working day: 1 to 12, in half hours (the Managing Director's) */
export const aiStudioWorkloadSettingsSchema = z.object({
  hoursPerDay: z.number().min(1, 'A working day has at least 1 hour.').max(12, 'A working day has at most 12 hours.')
    .refine(h => Number.isInteger(h * 2), 'Give the hours in half hours.')
}).strict();
export type AiStudioWorkloadSettingsInput = z.infer<typeof aiStudioWorkloadSettingsSchema>;

// AI Studio Phase 4d (migration 20270414001200): the backlog without an assignee (D13; the database checks everything again)
/** POST /ai-studio/projects/:id/backlog: a task's fields without an assignee (the project comes from the address) */
export const aiStudioBacklogAddSchema = aiStudioTaskCreateSchema.omit({ projectId: true, assigneeId: true })
  .extend(aiStudioTaskFieldsSchema.shape)
  .extend({ clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional() })
  .strict();
export type AiStudioBacklogAddInput = z.infer<typeof aiStudioBacklogAddSchema>;
/** POST /ai-studio/tasks/:id/assign: give an item nobody has to a person, with the version the screen loaded */
export const aiStudioBacklogAssignSchema = z.object({
  assigneeId: uuidSchema,
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict();
export type AiStudioBacklogAssignInput = z.infer<typeof aiStudioBacklogAssignSchema>;

// ---------------------------------------------------------------------------
// AI Studio Phase 5a (migration 20270414001300): manual code review in rounds (the database checks everything again)
// ---------------------------------------------------------------------------
const aiStudioReviewLink = z.string().trim().max(500, 'A link can have at most 500 characters.')
  .regex(/^https?:\/\/[^\s<>"']+$/i, 'A link must start with http:// or https://.');
const aiStudioReviewText = z.string().trim().max(4000, 'A field can have at most 4000 characters.');
/** POST /ai-studio/tasks/:id/reviews: the assignee submits the work (a new round) */
export const aiStudioReviewSubmitSchema = z.object({
  summary: z.string().trim().min(10, 'Say what was done (at least 10 characters).').max(4000, 'The summary can have at most 4000 characters.'),
  repositoryUrl: aiStudioReviewLink.optional(),
  branch: z.string().trim().max(200, 'The branch name can have at most 200 characters.').regex(/^\S+$/, 'The branch name has no spaces.').optional(),
  prUrls: z.array(aiStudioReviewLink).max(10, 'At most 10 pull request links.').optional(),
  commitRef: z.string().trim().regex(/^[A-Za-z0-9._/-]{4,100}$/, 'The commit is its hash or tag (4 to 100 letters, digits, . _ / -).').optional(),
  filesSummary: aiStudioReviewText.optional(),
  decisions: aiStudioReviewText.optional(),
  limitations: aiStudioReviewText.optional(),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
}).strict();
export type AiStudioReviewSubmitInput = z.infer<typeof aiStudioReviewSubmitSchema>;
export const AI_STUDIO_REVIEW_DECISIONS = ['APPROVED', 'CHANGES_REQUESTED', 'REJECTED'] as const;
/** POST /ai-studio/reviews/:id/decision: a reviewer on the task or its approver decides the latest round */
export const aiStudioReviewDecisionSchema = z.object({
  decision: z.enum(AI_STUDIO_REVIEW_DECISIONS, { errorMap: () => ({ message: 'Approve, request changes or reject.' }) }),
  comments: z.string().trim().max(4000, 'The comments can have at most 4000 characters.').optional(),
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict().superRefine((v, ctx) => {
  if (v.decision !== 'APPROVED' && (v.comments ?? '').length < 3) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['comments'], message: 'Say what needs to change (at least 3 characters).' });
  }
});
export type AiStudioReviewDecisionInput = z.infer<typeof aiStudioReviewDecisionSchema>;

// ---------------------------------------------------------------------------
// AI Studio Phase 5b (migration 20270414001400): test cases, test runs and test templates (the database checks everything again)
// ---------------------------------------------------------------------------
const aiStudioTestCaseTitle = z.string().trim().min(3, 'Give the test case a title (3 to 200 characters).').max(200, 'Give the test case a title (3 to 200 characters).');
const aiStudioTestCaseText = z.string().trim().max(2000, 'The steps and the expected result can have at most 2000 characters each.');
/** POST /ai-studio/tasks/:id/test-cases */
export const aiStudioTestCaseAddSchema = z.object({
  title: aiStudioTestCaseTitle,
  steps: aiStudioTestCaseText.optional(),
  expectedResult: aiStudioTestCaseText.optional(),
  required: z.boolean().optional()
}).strict();
export type AiStudioTestCaseAddInput = z.infer<typeof aiStudioTestCaseAddSchema>;
/** PATCH /ai-studio/test-cases/:caseId: only a case never run */
export const aiStudioTestCaseUpdateSchema = z.object({
  title: aiStudioTestCaseTitle.optional(),
  steps: aiStudioTestCaseText.optional(),
  expectedResult: aiStudioTestCaseText.optional(),
  required: z.boolean().optional()
}).strict().refine(v => Object.keys(v).length > 0, 'Change the title, the steps, the expected result or whether it is required.');
export type AiStudioTestCaseUpdateInput = z.infer<typeof aiStudioTestCaseUpdateSchema>;
/** POST /ai-studio/test-cases/:caseId/remove: a case that was run needs a reason (the database decides) */
export const aiStudioTestCaseRemoveSchema = z.object({
  reason: z.string().trim().max(500, 'The reason can have at most 500 characters.').optional()
}).strict();
export const aiStudioTestCasesFromTemplateSchema = z.object({ templateId: z.string().uuid('Choose a template.') }).strict();
export const AI_STUDIO_TEST_RUN_RESULTS = ['IN_PROGRESS', 'PASSED', 'FAILED', 'BLOCKED', 'NOT_APPLICABLE'] as const;
const aiStudioTestCount = z.number({ invalid_type_error: 'The number of tests is a whole number from 0 to 1000000.' }).int('The number of tests is a whole number from 0 to 1000000.').min(0).max(1000000, 'The number of tests is a whole number from 0 to 1000000.');
/** POST /ai-studio/tasks/:id/test-runs: the source (developer-submitted or verified by QA) is never sent */
export const aiStudioTestRunSchema = z.object({
  caseId: z.string().uuid('The test case is its id.').optional(),
  result: z.enum(AI_STUDIO_TEST_RUN_RESULTS, { errorMap: () => ({ message: 'Choose the result: in progress, passed, failed, blocked or not applicable.' }) }),
  actualResult: z.string().trim().max(4000, 'The actual result can have at most 4000 characters.').optional(),
  environment: z.string().trim().max(100, 'The environment can have at most 100 characters.').optional(),
  failureDetails: z.string().trim().max(4000, 'The failure details can have at most 4000 characters.').optional(),
  reason: z.string().trim().max(2000, 'The reason can have at most 2000 characters.').optional(),
  notes: z.string().trim().max(2000, 'The notes can have at most 2000 characters.').optional(),
  command: z.string().trim().max(500, 'The command can have at most 500 characters.').optional(),
  suite: z.string().trim().max(200, 'The suite can have at most 200 characters.').optional(),
  testsTotal: aiStudioTestCount.optional(),
  testsPassed: aiStudioTestCount.optional(),
  testsFailed: aiStudioTestCount.optional(),
  outputExcerpt: z.string().max(4000, 'The output can have at most 4000 characters.').optional(),
  links: z.array(aiStudioReviewLink).max(5, 'At most 5 links.').optional(),
  clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
}).strict().superRefine((v, ctx) => {
  const say = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (v.result === 'FAILED' && (v.failureDetails ?? '').length < 3 && (v.actualResult ?? '').length < 3) say('failureDetails', 'Say what failed (the failure details or the actual result).');
  if (v.result === 'BLOCKED' && (v.reason ?? '').length < 3) say('reason', 'Say what blocks the test (at least 3 characters).');
  if (v.result === 'NOT_APPLICABLE' && !v.caseId) say('caseId', 'Not applicable is a result of a test case, not of the whole task.');
  if (v.testsTotal !== undefined && (v.testsPassed ?? 0) + (v.testsFailed ?? 0) > v.testsTotal) say('testsTotal', 'Passed and failed tests add up to more than the total.');
});
export type AiStudioTestRunInput = z.infer<typeof aiStudioTestRunSchema>;
const aiStudioTestTemplateItem = z.union([
  z.string().trim().min(3, 'Each item has a title of 3 to 200 characters.').max(200, 'Each item has a title of 3 to 200 characters.'),
  z.object({ title: z.string().trim().min(3, 'Each item has a title of 3 to 200 characters.').max(200, 'Each item has a title of 3 to 200 characters.'), required: z.boolean().optional() }).strict()
]);
/** POST /ai-studio/test-templates and PATCH /ai-studio/test-templates/:id (the Managing Director) */
export const aiStudioTestTemplateSchema = z.object({
  name: z.string().trim().min(1, 'Give the template a name (1 to 100 characters).').max(100, 'Give the template a name (1 to 100 characters).').optional(),
  taskTypes: z.array(z.enum(AI_STUDIO_TASK_TYPES)).max(AI_STUDIO_TASK_TYPES.length).optional(),
  items: z.array(aiStudioTestTemplateItem).min(1, 'A template has 1 to 30 items.').max(30, 'A template has 1 to 30 items.').optional(),
  active: z.boolean().optional(),
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict();
export type AiStudioTestTemplateInput = z.infer<typeof aiStudioTestTemplateSchema>;




// ---- Quick field lead capture (migration 20270412000100; docs/superpowers/specs/2026-12-06-field-lead-quick-capture-design.md) ------------
/** Where the phone was when the lead was captured, or why the location is not available (the lead still saves without one). */
export const fieldLeadLocationSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('CAPTURED'),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    accuracyM: z.coerce.number().min(0).max(1_000_000).optional()
  }).strict(),
  z.object({ status: z.literal('UNAVAILABLE'), reason: trimmed(200).min(1, 'Say why the location is not available.') }).strict()
]);
/** The quick Add Lead of the Field visits workspace: name, business, mobile, the photo and the location; everything else optional. */
export const fieldLeadQuickSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    name: leadFields.name,
    company: leadFields.company,
    phone: leadFields.phone,
    whatsapp: leadFields.whatsapp,
    email: leadFields.email,
    address: leadFields.address,
    businessCategory: leadFields.businessCategory,
    notes: leadFields.notes,
    services: z.array(serviceCodeOne).max(40).optional(),
    photoId: z.string().uuid({ message: 'Add a photo of the visiting card or the shop banner.' }),
    location: fieldLeadLocationSchema
  })
  .strict();
export type FieldLeadQuickInput = z.infer<typeof fieldLeadQuickSchema>;
export const fieldLeadMyAddedQuerySchema = z
  .object({
    // DEMO (Appointo V1, migration 20270423000100): only the leads that have a demo, for the Sales Executive's My appointments
    status: z.enum(['PENDING', 'ASSIGNED', 'ALL', 'DEMO']).default('ALL'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();

// ---------------------------------------------------------------------------
// AI Studio Phase 5c (migration 20270414001500): evidence files of a test result (the database checks the person, the type and the size again)
// ---------------------------------------------------------------------------
export const AI_STUDIO_EVIDENCE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export const AI_STUDIO_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const aiStudioEvidenceUploadSchema = z
  .object({
    fileName: z.string().trim().min(1, 'The file needs a name.').max(200, 'The file name can have at most 200 characters.'),
    mimeType: z.enum(AI_STUDIO_EVIDENCE_TYPES, { errorMap: () => ({ message: 'Evidence is a screenshot (PNG, JPEG or WebP) or a PDF.' }) }),
    sizeBytes: z.coerce.number().int().positive('This file is empty.').max(AI_STUDIO_EVIDENCE_MAX_BYTES, 'Files can be at most 5 MB.')
  })
  .strict();
export type AiStudioEvidenceUploadInput = z.infer<typeof aiStudioEvidenceUploadSchema>;

// ---------------------------------------------------------------------------
// AI Studio Phase 5d (migration 20270414001600): the QA decision and the completion (the database checks everything again)
// ---------------------------------------------------------------------------
const aiStudioCriteriaMarks = z.array(z.boolean({ invalid_type_error: 'Mark each acceptance criterion as met or not met.' }))
  .max(20, 'Mark each acceptance criterion as met or not met.');
/** POST /ai-studio/tasks/:id/qa-decision: a QA reviewer on the task or its approver, while it is in Testing */
export const aiStudioQaDecisionSchema = z.object({
  decision: z.enum(AI_STUDIO_REVIEW_DECISIONS, { errorMap: () => ({ message: 'Approve, ask for more testing or return it to development.' }) }),
  comments: z.string().trim().max(4000, 'The remarks can have at most 4000 characters.').optional(),
  criteria: aiStudioCriteriaMarks.optional(),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: aiStudioRequestKey.optional()
}).strict().superRefine((v, ctx) => {
  if (v.decision !== 'APPROVED' && (v.comments ?? '').length < 3) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['comments'], message: 'Say what failed or what is still to test (at least 3 characters).' });
  }
});
export type AiStudioQaDecisionInput = z.infer<typeof aiStudioQaDecisionSchema>;
/** POST /ai-studio/tasks/:id/completion: the assignee asks for the sign-off at the task's last stage */
export const aiStudioCompletionRequestSchema = z.object({
  summary: z.string().trim().min(10, 'Say what was done (at least 10 characters).').max(4000, 'The summary can have at most 4000 characters.'),
  documentationUpdated: z.boolean({ required_error: 'Say whether the documentation was updated.', invalid_type_error: 'Say whether the documentation was updated.' }),
  limitations: z.string().trim().min(2, 'Name the known limitations, or write "none".').max(4000, 'The limitations can have at most 4000 characters.'),
  criteria: aiStudioCriteriaMarks.optional(),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: aiStudioRequestKey.optional()
}).strict();
export type AiStudioCompletionRequestInput = z.infer<typeof aiStudioCompletionRequestSchema>;
/** POST /ai-studio/completions/:reviewId/decision: the task's approver */
export const aiStudioCompletionDecisionSchema = z.object({
  decision: z.enum(AI_STUDIO_REVIEW_DECISIONS, { errorMap: () => ({ message: 'Approve, ask for changes or return it to development.' }) }),
  comments: z.string().trim().max(4000, 'The comments can have at most 4000 characters.').optional(),
  criteria: aiStudioCriteriaMarks.optional(),
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict().superRefine((v, ctx) => {
  if (v.decision !== 'APPROVED' && (v.comments ?? '').length < 3) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['comments'], message: 'Say what needs to change (at least 3 characters).' });
  }
});
export type AiStudioCompletionDecisionInput = z.infer<typeof aiStudioCompletionDecisionSchema>;

// ---------------------------------------------------------------------------
// AI Studio Phase 6a (migration 20270415001700): release records (the database checks everything again)
// ---------------------------------------------------------------------------
/** POST /ai-studio/releases (create: projectId) and PATCH /ai-studio/releases/:id (change: expectedVersion) */
export const aiStudioReleaseSchema = z.object({
  projectId: uuidSchema.optional(),
  version: z.string().trim().min(1, 'Enter the release version (up to 60 characters).').max(60, 'Enter the release version (up to 60 characters).'),
  environment: z.enum(['DEVELOPMENT', 'TESTING', 'STAGING', 'PRODUCTION'], { errorMap: () => ({ message: 'Choose the environment: Development, Testing, Staging or Production.' }) }),
  notes: z.string().trim().max(4000, 'The notes are at most 4000 characters.').optional(),
  plannedDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the planned date as a date.')]).optional(),
  responsibleId: z.union([z.literal(''), uuidSchema]).optional(),
  knownLimitations: z.string().trim().max(2000, 'The known limitations are at most 2000 characters.').optional(),
  rollbackReference: z.string().trim().max(500, 'The rollback reference is at most 500 characters.').optional(),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: aiStudioRequestKey.optional()
}).strict();
export type AiStudioReleaseInput = z.infer<typeof aiStudioReleaseSchema>;
/** POST /ai-studio/releases/:id/items and .../items/remove */
export const aiStudioReleaseItemSchema = z.object({
  taskId: uuidSchema,
  expectedVersion: z.coerce.number().int().min(1).optional()
}).strict();
export type AiStudioReleaseItemInput = z.infer<typeof aiStudioReleaseItemSchema>;
/** POST /ai-studio/releases/:id/events: approved, attempted, succeeded, failed, verification pending, verified, rolled back */
export const aiStudioReleaseEventSchema = z.object({
  event: z.enum(['APPROVED', 'ATTEMPTED', 'SUCCEEDED', 'FAILED', 'VERIFICATION_PENDING', 'VERIFIED', 'ROLLED_BACK'],
    { errorMap: () => ({ message: 'Choose what happened.' }) }),
  note: z.string().trim().max(2000, 'The note is at most 2000 characters.').optional(),
  deployedAt: z.string().datetime({ offset: true, message: 'Enter when it was deployed as a date and time.' }).optional(),
  rollbackReference: z.string().trim().max(500, 'The rollback reference is at most 500 characters.').optional(),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  clientRequestId: aiStudioRequestKey.optional()
}).strict().superRefine((v, ctx) => {
  if ((v.event === 'FAILED' || v.event === 'ROLLED_BACK') && (v.note ?? '').length < 5) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['note'], message: 'Say what happened (at least 5 characters).' });
  }
});
export type AiStudioReleaseEventInput = z.infer<typeof aiStudioReleaseEventSchema>;

// AI Studio Phase 7d (migration 20270415002200): work summaries for a period (read-only; the database decides who may read whose)
/** GET /ai-studio/work-summaries?scope=PERSON|TEAM|PROJECT&id=&from=&to= : a person, a Team Lead's team or a project, at most 93 days */
export const AI_STUDIO_SUMMARY_SCOPES = ['PERSON', 'TEAM', 'PROJECT'] as const;
const summaryDate = z.string({ required_error: 'Choose the period.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date as YYYY-MM-DD.');
export const aiStudioWorkSummaryQuerySchema = z.object({
  scope: z.enum(AI_STUDIO_SUMMARY_SCOPES, { errorMap: () => ({ message: 'Choose a person, a team or a project.' }) }),
  id: z.preprocess(v => (v === '' ? undefined : v), uuidSchema.optional()),
  from: summaryDate,
  to: summaryDate
}).strict()
  .refine(q => q.from <= q.to, { message: 'The period must start on or before its end.', path: ['to'] })
  .refine(q => (Date.parse(q.to) - Date.parse(q.from)) / 86400000 <= 92, { message: 'A summary covers at most 93 days.', path: ['to'] })
  .refine(q => q.scope !== 'PROJECT' || !!q.id, { message: 'Choose the project.', path: ['id'] });
export type AiStudioWorkSummaryQuery = z.infer<typeof aiStudioWorkSummaryQuerySchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8a: cancelling a task with a reason, and restoring it (20270415002300, D14). The database decides who may.
// ---------------------------------------------------------------------------
export const aiStudioTaskCancelSchema = z
  .object({
    reason: z.string().trim().min(3, 'Say why the task is cancelled (3 to 1000 characters).').max(1000, 'Say why the task is cancelled (3 to 1000 characters).'),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
  })
  .strict();
export type AiStudioTaskCancelInput = z.infer<typeof aiStudioTaskCancelSchema>;
export const aiStudioTaskRestoreSchema = z
  .object({
    note: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(1000, 'The note can have at most 1000 characters.').nullable().optional()),
    expectedVersion: z.coerce.number().int().min(1).optional()
  })
  .strict();
export type AiStudioTaskRestoreInput = z.infer<typeof aiStudioTaskRestoreSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8b: the draft scorecard policy (20270415002400, D7). Only the Managing Director changes it (the
// database decides); the preview reads a period of at most 93 days.
// ---------------------------------------------------------------------------
const scorecardWeight = z.coerce.number({ invalid_type_error: 'Each weight is a whole number from 0 to 100.' })
  .int('Each weight is a whole number from 0 to 100.').min(0, 'Each weight is a whole number from 0 to 100.').max(100, 'Each weight is a whole number from 0 to 100.');
export const aiStudioScorecardDraftSchema = z
  .object({
    weights: z.object({ delivery: scorecardWeight, quality: scorecardWeight, testing: scorecardWeight, ownership: scorecardWeight, team: scorecardWeight, documentation: scorecardWeight }).strict(),
    teamTarget: z.coerce.number().int('The team contribution target is 1 to 100 per 30 days.').min(1, 'The team contribution target is 1 to 100 per 30 days.').max(100, 'The team contribution target is 1 to 100 per 30 days.'),
    note: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The note can have at most 2000 characters.').nullable().optional()),
    expectedRevision: z.coerce.number().int().min(1).optional()
  })
  .strict()
  .refine(v => Object.values(v.weights).reduce((a, b) => a + b, 0) === 100, { message: 'The weights must add up to 100.', path: ['weights'] });
export type AiStudioScorecardDraftInput = z.infer<typeof aiStudioScorecardDraftSchema>;
const scorecardDate = z.string({ required_error: 'Choose the period.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date as YYYY-MM-DD.');
export const aiStudioScorecardPreviewQuerySchema = z
  .object({
    from: scorecardDate,
    to: scorecardDate,
    leadId: z.preprocess(v => (v === '' ? undefined : v), uuidSchema.optional()),
    version: z.coerce.number().int().min(1).optional()
  })
  .strict()
  .refine(q => q.from <= q.to, { message: 'The period must start on or before its end.', path: ['to'] })
  .refine(q => (Date.parse(q.to) - Date.parse(q.from)) / 86400000 <= 92, { message: 'A preview covers at most 93 days.', path: ['to'] });
export type AiStudioScorecardPreviewQuery = z.infer<typeof aiStudioScorecardPreviewQuerySchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8c: a Team Member's answer to their own approved performance record (20270415002500, D12).
// ---------------------------------------------------------------------------
export const aiStudioPerformanceAnswerSchema = z
  .object({
    decision: z.enum(['ACKNOWLEDGED', 'CORRECTION_REQUESTED'], { errorMap: () => ({ message: 'Acknowledge the record or ask for a correction.' }) }),
    remarks: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000, 'The remarks can have at most 2000 characters.').nullable().optional()),
    version: z.coerce.number().int().min(1).optional()
  })
  .strict()
  .refine(v => v.decision !== 'CORRECTION_REQUESTED' || (v.remarks ?? '').length >= 10,
    { message: 'Say what should be corrected (10 to 2000 characters).', path: ['remarks'] });
export type AiStudioPerformanceAnswerInput = z.infer<typeof aiStudioPerformanceAnswerSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 9a: one attention list of the command centre, a page at a time (20270415002600).
// ---------------------------------------------------------------------------
export const aiStudioAttentionQuerySchema = z
  .object({
    kind: z.enum(['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY'],
      { errorMap: () => ({ message: 'Choose one of the attention lists.' }) }),
    offset: z.coerce.number().int().min(0).max(10000).default(0),
    limit: z.coerce.number().int().min(1).max(50).default(20)
  })
  .strict();
export type AiStudioAttentionQuery = z.infer<typeof aiStudioAttentionQuerySchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 10a: the handover at the end of a work session on a task (20270415002800, plan §25).
// What was done and what is next, never a private reasoning transcript: only these fields are accepted (here and in the database).
// ---------------------------------------------------------------------------
const aiStudioHandoverText = (max: number, label: string) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string({ invalid_type_error: `Write the ${label} as text.` }).trim().max(max, `The ${label} is too long (at most ${max} characters).`).optional());
export const AI_STUDIO_HANDOVER_FIELDS = ['plan', 'done', 'pending', 'files', 'decisions', 'tests', 'blockers'] as const;
export const aiStudioHandoverSchema = z
  .object({
    agent: aiStudioHandoverText(100, 'agent'),
    summary: z.string({ required_error: 'Write a summary of the session (10 to 2000 characters).' }).trim()
      .min(10, 'Write a summary of the session (10 to 2000 characters).').max(2000, 'The summary is too long (at most 2000 characters).'),
    plan: aiStudioHandoverText(2000, 'plan'),
    done: aiStudioHandoverText(2000, 'done'),
    pending: aiStudioHandoverText(2000, 'pending'),
    files: aiStudioHandoverText(2000, 'files'),
    decisions: aiStudioHandoverText(2000, 'decisions'),
    tests: aiStudioHandoverText(2000, 'tests'),
    blockers: aiStudioHandoverText(2000, 'blockers'),
    nextStep: z.string({ required_error: 'Write the exact next step (3 to 1000 characters).' }).trim()
      .min(3, 'Write the exact next step (3 to 1000 characters).').max(1000, 'Write the exact next step (3 to 1000 characters).'),
    links: z.array(z.string().trim().max(500).regex(/^https?:\/\/[^\s<>"]+$/i, 'Each link starts with http:// or https:// (at most 500 characters).'))
      .max(10, 'Give at most 10 links.').optional(),
    clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
  })
  .strict();
export type AiStudioHandoverInput = z.infer<typeof aiStudioHandoverSchema>;

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 10b: the knowledge base (links, not copies) and learnings (20270415002900, plan §26).
// ---------------------------------------------------------------------------
export const AI_STUDIO_KB_CATEGORIES = ['PROJECT_DOCS', 'ARCHITECTURE', 'CODING_STANDARDS', 'DATABASE', 'SECURITY', 'TESTING', 'TROUBLESHOOTING',
  'KNOWN_ISSUES', 'ADRS', 'GUIDES', 'RUNBOOKS', 'LEARNINGS', 'AGENT_INSTRUCTIONS'] as const;
export const AI_STUDIO_KB_CATEGORY_LABELS: Record<(typeof AI_STUDIO_KB_CATEGORIES)[number], string> = {
  PROJECT_DOCS: 'Project documents', ARCHITECTURE: 'Architecture', CODING_STANDARDS: 'Coding standards', DATABASE: 'Database', SECURITY: 'Security',
  TESTING: 'Testing', TROUBLESHOOTING: 'Troubleshooting', KNOWN_ISSUES: 'Known issues', ADRS: 'Decision records', GUIDES: 'Guides', RUNBOOKS: 'Runbooks',
  LEARNINGS: 'Learnings', AGENT_INSTRUCTIONS: 'AI agent instructions'
};
const aiStudioKbOptional = (max: number, label: string) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v === null ? undefined : v),
    z.string({ invalid_type_error: `Write the ${label} as text.` }).trim().max(max, `The ${label} is too long (at most ${max} characters).`).optional());
export const aiStudioKbLinkSchema = z
  .object({
    title: z.string({ required_error: 'Give the link a title (3 to 200 characters).' }).trim()
      .min(3, 'Give the link a title (3 to 200 characters).').max(200, 'Give the link a title (3 to 200 characters).'),
    category: z.enum(AI_STUDIO_KB_CATEGORIES, { errorMap: () => ({ message: 'Choose one of the categories.' }) }),
    url: aiStudioKbOptional(500, 'web address')
      .refine(v => v === undefined || /^https?:\/\/[^\s<>"]+$/i.test(v), 'The web address starts with http:// or https:// (at most 500 characters).'),
    repoPath: aiStudioKbOptional(300, 'repository path')
      .refine(v => v === undefined || (/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*\/?$/.test(v) && !/(^|\/)\.\.(\/|$)/.test(v)),
        'Write the path from the top of the repository, like docs/engineering/DATABASE_GUIDE.md.'),
    description: aiStudioKbOptional(1000, 'description'),
    projectId: z.preprocess(v => (v === '' || v === null ? undefined : v), uuidSchema.optional())
  })
  .strict()
  .refine(v => (v.url === undefined) !== (v.repoPath === undefined), { message: 'Give either a web address or a path in the repository.', path: ['url'] });
export type AiStudioKbLinkInput = z.infer<typeof aiStudioKbLinkSchema>;
export const aiStudioKbQuerySchema = z
  .object({
    q: z.string().trim().max(100, 'Search with at most 100 characters.').optional(),
    category: z.enum(AI_STUDIO_KB_CATEGORIES, { errorMap: () => ({ message: 'Choose one of the categories.' }) }).optional(),
    projectId: uuidSchema.optional(),
    /** one link (a search result opens it) */
    id: uuidSchema.optional(),
    offset: z.coerce.number().int().min(0).max(10000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(30)
  })
  .strict();
export type AiStudioKbQuery = z.infer<typeof aiStudioKbQuerySchema>;
export const AI_STUDIO_LEARNING_TEXT_FIELDS = ['rootCause', 'files', 'decisions', 'lessons', 'prevention', 'tests', 'limitations'] as const;
export const aiStudioLearningSchema = z
  .object({
    title: z.string({ required_error: 'Give the learning a title (5 to 200 characters).' }).trim()
      .min(5, 'Give the learning a title (5 to 200 characters).').max(200, 'Give the learning a title (5 to 200 characters).'),
    projectId: z.preprocess(v => (v === '' || v === null ? undefined : v), uuidSchema.optional()),
    taskId: z.preprocess(v => (v === '' || v === null ? undefined : v), uuidSchema.optional()),
    problem: z.string({ required_error: 'Describe the problem (10 to 4000 characters).' }).trim()
      .min(10, 'Describe the problem (10 to 4000 characters).').max(4000, 'Describe the problem (10 to 4000 characters).'),
    rootCause: aiStudioKbOptional(4000, 'root cause'),
    solution: z.string({ required_error: 'Describe the solution (10 to 4000 characters).' }).trim()
      .min(10, 'Describe the solution (10 to 4000 characters).').max(4000, 'Describe the solution (10 to 4000 characters).'),
    files: aiStudioKbOptional(4000, 'files'),
    decisions: aiStudioKbOptional(4000, 'decisions'),
    lessons: aiStudioKbOptional(4000, 'lessons'),
    prevention: aiStudioKbOptional(4000, 'prevention'),
    tests: aiStudioKbOptional(4000, 'tests'),
    limitations: aiStudioKbOptional(4000, 'limitations'),
    version: z.coerce.number().int().min(1).optional(),
    clientRequestId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'The request key is malformed.').optional()
  })
  .strict();
export type AiStudioLearningInput = z.infer<typeof aiStudioLearningSchema>;
export const aiStudioLearningQuerySchema = z
  .object({
    q: z.string().trim().max(100, 'Search with at most 100 characters.').optional(),
    projectId: uuidSchema.optional(),
    taskId: uuidSchema.optional(),
    offset: z.coerce.number().int().min(0).max(10000).default(0),
    limit: z.coerce.number().int().min(1).max(50).default(20)
  })
  .strict();
export type AiStudioLearningQuery = z.infer<typeof aiStudioLearningQuerySchema>;

// ---------------------------------------------------------------------------
// Staff placement change: the Managing Director / a CEO changes a person's role, team, Team Lead and Sales role (staff_change_placement)
// ---------------------------------------------------------------------------
export const staffPlacementSchema = z
  .object({
    role: assignableRoleSchema,
    /** A Department Head's department (a Team Lead / Team Member takes the department of their team). */
    departmentId: uuidSchema.nullable().optional(),
    teamId: uuidSchema.nullable().optional(),
    /** The Team Lead a Team Member reports to; empty keeps the current one in the same team (or the team's only Team Lead). */
    teamLeadId: uuidSchema.nullable().optional(),
    /** When a Team Lead leaves their team: the Team Lead of that team their Team Members report to now. */
    successorLeadId: uuidSchema.nullable().optional(),
    /** The Sales role after the change (Team Member of a Sales team only); empty is a Sales Executive. */
    salesSubRole: z.enum(SALES_SUB_ROLES).nullable().optional(),
    note: optionalText(500)
  })
  .strict()
  .refine(u => (u.role === 'DEPARTMENT_HEAD' ? !u.teamId : !!u.teamId), {
    message: 'A Department Head has no team; a Team Lead or Team Member needs a team.',
    path: ['teamId']
  })
  .refine(u => !u.teamLeadId || u.role === 'TEAM_MEMBER', { message: 'Only a Team Member reports to a Team Lead.', path: ['teamLeadId'] })
  .refine(u => !u.salesSubRole || u.role === 'TEAM_MEMBER', { message: 'A Sales role is given to a Team Member of a Sales team.', path: ['salesSubRole'] });
export type StaffPlacementInput = z.infer<typeof staffPlacementSchema>;

// ---------------------------------------------------------------------------
// Team Tasks: comment, feedback, request changes, reopen, new due date (20270416000100). The database decides who may do it.
// ---------------------------------------------------------------------------
export const taskNoteSchema = z
  .object({
    kind: z.enum(['COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED'], { message: 'Choose comment, feedback or request changes.' }),
    body: z.string().trim().min(3, 'Write at least 3 characters.').max(2000, 'Keep it under 2000 characters.')
  })
  .strict();
export type TaskNoteInput = z.infer<typeof taskNoteSchema>;
export const taskReopenSchema = z
  .object({
    reason: z.string().trim().min(5, 'Say why the task is reopened (at least 5 characters).').max(2000, 'Keep the reason under 2000 characters.'),
    progress: z.number().int('Progress is a whole number.').min(0, 'Progress is 0 to 99%.').max(99, 'Progress of a reopened task is 0 to 99%.').nullable().optional()
  })
  .strict();
export type TaskReopenInput = z.infer<typeof taskReopenSchema>;
export const taskDueDateSchema = z
  .object({
    dueDate: isoDate,
    reason: optionalText(500)
  })
  .strict();
export type TaskDueDateInput = z.infer<typeof taskDueDateSchema>;

// ---- Meeting summaries to the Managing Director by WhatsApp (20270418000100) ----
export const meetingSummaryMdSettingsSchema = z.object({
  whatsappEnabled: z.boolean(),
  templateName: z.string().trim().max(100).regex(/^[a-z0-9_]*$/, 'The template name has only lower-case letters, digits and underscores, as in Wabastore.').optional().nullable(),
  templateLanguage: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Enter the template language as in Wabastore, e.g. en or en_US.').default('en'),
  templateApproved: z.boolean()
}).refine(v => !v.templateApproved || !!v.templateName, { message: 'Enter the template name before marking it approved.', path: ['templateName'] });
export type MeetingSummaryMdSettingsInput = z.infer<typeof meetingSummaryMdSettingsSchema>;

// ---------------------------------------------------------------------------
// Demo allocation and Business Associate availability (20270419000100). The database decides who may read or change what.
// ---------------------------------------------------------------------------
const availHhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Enter a time as HH:MM.');
export const baAvailabilityQuerySchema = z
  .object({ from: isoDate, to: isoDate, baId: uuidSchema.optional() })
  .strict()
  .refine(q => q.to >= q.from, { message: 'The end date is before the start date.', path: ['to'] });
export const baWeeklyHoursSchema = z
  .object({
    hours: z
      .array(z.object({ weekday: z.number().int().min(0).max(6), start: availHhmm, end: z.union([availHhmm, z.literal('24:00')]) }).strict()
        .refine(p => p.end === '24:00' || p.end > p.start, { message: 'Each period ends after it starts.', path: ['end'] }))
      .max(28, 'At most 28 periods.')
  })
  .strict();
export const baAvailabilityBlockSchema = z.discriminatedUnion('recurring', [
  z.object({
    recurring: z.literal(false),
    kind: z.enum(['AVAILABLE', 'BLOCKED', 'BREAK', 'MEETING'], { message: 'Choose available, blocked, break or meeting.' }),
    startsAt: z.string().datetime({ offset: true, message: 'Choose the start.' }),
    endsAt: z.string().datetime({ offset: true, message: 'Choose the end.' }),
    note: optionalText(300)
  }).strict(),
  z.object({
    recurring: z.literal(true),
    kind: z.enum(['BLOCKED', 'BREAK', 'MEETING'], { message: 'Weekly time is blocked, a break or a meeting.' }),
    weekday: z.number().int().min(0).max(6),
    startTime: availHhmm,
    endTime: availHhmm,
    validFrom: isoDate.nullable().optional(),
    validUntil: isoDate.nullable().optional(),
    note: optionalText(300)
  }).strict()
]);
export type BaAvailabilityBlockInput = z.infer<typeof baAvailabilityBlockSchema>;
export const baDemoBoardQuerySchema = z
  .object({
    filter: z.enum(['ALL', 'TELECALLER', 'FIELD_VISIT', 'TODAY', 'UPCOMING', 'COMPLETED', 'PENDING', 'RESCHEDULED', 'CANCELLED', 'CONVERTED', 'HOT', 'WARM', 'COLD']).default('ALL'),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20)
  })
  .strict();
export const baAssignedCallsQuerySchema = z
  .object({ from: isoDate, to: isoDate, page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) })
  .strict();
export const leadDuplicateQuerySchema = z.object({ phone: z.string().trim().min(6, 'Enter the phone number.').max(40) }).strict();

// --- HR Recruiter: question bank (migration 20270424000100) -----------------------------------------------------------------------
/** A reusable multiple-choice set, read from the Excel template; the database checks the same rules again. */
export const recruiterQuestionSetSchema = z
  .object({
    title: recruiterText(160).min(2, 'Give the set a name.'),
    departmentId: uuidSchema.optional(),
    durationMinutes: z.coerce.number().int('Enter whole minutes.').min(1, 'At least 1 minute.').max(180, 'At most 180 minutes.'),
    passPercent: z.coerce.number().int('Enter a whole percent.').min(1, 'At least 1 percent.').max(100, 'At most 100 percent.'),
    description: recruiterText(500).optional().transform(v => (v ? v : undefined)),
    instructions: recruiterText(2000).optional().transform(v => (v ? v : undefined)),
    questions: z
      .array(z.object({ prompt: recruiterText(2000).min(1), options: z.array(recruiterText(500).min(1)).min(2).max(6), correct: z.number().int().min(0).max(5) }).strict())
      .min(1, 'The set has no questions.')
      .max(100, 'A set can have at most 100 questions.')
  })
  .strict();
export type RecruiterQuestionSetInput = z.infer<typeof recruiterQuestionSetSchema>;
export const recruiterQuestionSetArchiveSchema = z.object({ archived: z.boolean() }).strict();

// ---------------------------------------------------------------------------
// Task Reports > View Report (20270428000100): one employee's submitted daily reports, in full
// ---------------------------------------------------------------------------
/** The reports of one employee, newest first; from / to are office-time dates (both left out: all time). The database checks the caller's authority. */
export const employeeDailyReportsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
    offset: z.coerce.number().int().min(0).max(100000).default(0)
  })
  .strict()
  .refine(d => !d.from || !d.to || d.to >= d.from, { message: 'The period must end on or after its start.', path: ['to'] });
export type EmployeeDailyReportsQuery = z.infer<typeof employeeDailyReportsQuerySchema>;

// ---- Crocodial: removing a connection (migration 20270503000200) ---------------------------------------------------------------------
/** The Super Admin types the connection's name to remove it (the database compares it and checks the connection may be removed). */
export const crocodialConnectionRemoveSchema = z
  .object({ confirmName: z.string().trim().min(1, "Type the connection's name to remove it.").max(120) })
  .strict();

// ---------------------------------------------------------------------------
// Interview times, back and forth (migration 20270501000300). The database checks the hours, the interview stage and the gate again.
// ---------------------------------------------------------------------------
const interviewProposalNote = z.string().trim().max(500, 'Keep the note under 500 characters.');
const interviewProposalTime = z.string().datetime({ offset: true });
/** The candidate proposes one time */
export const candidateInterviewProposeSchema = z.object({ startsAt: interviewProposalTime, note: interviewProposalNote.optional() }).strict();
/** The candidate answers HR's proposal: accept it, propose another time, decline it, or withdraw their own */
export const candidateInterviewReplySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACCEPT') }).strict(),
  z.object({ action: z.literal('COUNTER'), startsAt: interviewProposalTime, note: interviewProposalNote.optional() }).strict(),
  z.object({ action: z.literal('DECLINE'), note: interviewProposalNote.optional() }).strict(),
  z.object({ action: z.literal('WITHDRAW'), note: interviewProposalNote.optional() }).strict()
]);
/** HR proposes one time */
export const recruiterInterviewProposeSchema = z
  .object({
    round: z.enum(INTERVIEW_ROUNDS).default('HR'),
    startsAt: interviewProposalTime,
    location: recruiterText(1000).min(1, 'Enter where or how the interview takes place.'),
    mode: z.enum(INTERVIEW_MODES).optional(),
    note: interviewProposalNote.optional()
  })
  .strict();
/** HR answers the candidate's proposal: accept it (with the place), propose another time, decline it (with the reason), or withdraw their own */
export const recruiterInterviewReplySchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('ACCEPT'), round: z.enum(INTERVIEW_ROUNDS).optional(), location: recruiterText(1000).min(1, 'Enter where or how the interview takes place.'), mode: z.enum(INTERVIEW_MODES).optional() })
    .strict(),
  z
    .object({ action: z.literal('COUNTER'), startsAt: interviewProposalTime, round: z.enum(INTERVIEW_ROUNDS).optional(), location: recruiterText(1000).optional(), mode: z.enum(INTERVIEW_MODES).optional(), note: interviewProposalNote.optional() })
    .strict(),
  z.object({ action: z.literal('DECLINE'), note: recruiterText(500).min(3, 'Write why, so the candidate can suggest another time.') }).strict(),
  z.object({ action: z.literal('WITHDRAW'), note: interviewProposalNote.optional() }).strict()
]);

// ---------------------------------------------------------------------------
// Demo WhatsApp (migration 20270430000200; docs/DEMO_WHATSAPP.md)
// ---------------------------------------------------------------------------
const demoWhatsAppTemplateSchema = z
  .object({
    templateName: z.string().trim().max(255).regex(/^[a-z0-9_]*$/, 'The template name uses lower case letters, digits and underscores only, exactly as registered with the provider.').nullable().optional(),
    templateLanguage: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'The template language looks like en or en_US.').optional(),
    templateApproved: z.boolean()
  })
  .strict();
export const demoWhatsAppSettingsSchema = z
  .object({ enabled: z.boolean(), booked: demoWhatsAppTemplateSchema, rescheduled: demoWhatsAppTemplateSchema, cancelled: demoWhatsAppTemplateSchema })
  .strict();

// ---------------------------------------------------------------------------
// Support allocation: the Super Admin's Sales-to-Support mapping (migration 20270501000500; docs/SUPPORT_ALLOCATION.md)
// ---------------------------------------------------------------------------
/** supportDepartmentId null = "no mapping": the Sales department's own department serves its customers. effectiveFrom missing = now. */
export const supportMappingPreviewSchema = z
  .object({
    salesDepartmentId: uuidSchema,
    supportDepartmentId: uuidSchema.nullable(),
    effectiveFrom: z.string().datetime({ offset: true, message: 'Enter a valid start date and time.' }).nullable().optional()
  })
  .strict();
export const supportMappingSaveSchema = supportMappingPreviewSchema
  .extend({ reason: z.string().trim().min(3, 'Give a reason (at least 3 characters).').max(1000, 'The reason is too long (1000 characters at most).') })
  .strict();

// ---- Crocodial activity reports (migration 20270502000100) ----
/** The longest period one report covers (the database refuses more: the Crocodial figures are read for at most 93 days). */
export const CROC_REPORT_MAX_DAYS = 93;
export const CROC_REPORT_DIVISIONS = ['SALES', 'SUPPORT'] as const;
export const CROC_REPORT_DESIGNATIONS = ['DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER'] as const;
const crocReportFields = {
  from: isoDate,
  to: isoDate,
  departmentId: uuidSchema.optional(),
  division: z.enum(CROC_REPORT_DIVISIONS, { message: 'Choose Sales or Support.' }).optional(),
  designation: z.enum(CROC_REPORT_DESIGNATIONS, { message: 'Choose Department Head, Team Lead or Team Member.' }).optional(),
  profileId: uuidSchema.optional()
};
const crocReportPeriodOk = (v: { from: string; to: string }) => v.from <= v.to;
const crocReportPeriodShort = (v: { from: string; to: string }) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < CROC_REPORT_MAX_DAYS;
/** 20270602000100: the Sales job role filter of HR's Crocodial Activity (kept apart from the hierarchy designation) */
export const CROC_REPORT_JOB_ROLES = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'] as const;
export const crocReportQuerySchema = z.object({
  ...crocReportFields,
  jobRole: z.enum(CROC_REPORT_JOB_ROLES, { message: 'Choose Telecaller, Business Associate or Sales Executive.' }).optional()
}).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] });
export type CrocReportQuery = z.infer<typeof crocReportQuerySchema>;
/** Change role / team (20270615000100): the Sales job role of a Team Lead or Department Head; null is "Not assigned". */
export const staffJobRoleSchema = z.object({ role: z.enum(CROC_REPORT_JOB_ROLES, { message: 'Choose Business Associate, Telecaller or Sales Executive.' }).nullable(), note: optionalText(500) }).strict();
export const crocReportSubmitSchema = z.object({ ...crocReportFields, preset: z.string().trim().max(40).optional(), requestId: uuidSchema }).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] });
export type CrocReportSubmitInput = z.infer<typeof crocReportSubmitSchema>;
export const crocReportsListQuerySchema = z.object({
  departmentId: uuidSchema.optional(),
  division: z.enum(CROC_REPORT_DIVISIONS, { message: 'Choose Sales or Support.' }).optional(),
  submittedBy: uuidSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().trim().max(100, 'Keep the search under 100 characters.').optional(),
  mine: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date.', path: ['from'] });
export type CrocReportsListQuery = z.infer<typeof crocReportsListQuerySchema>;
export const crocReportFileQuerySchema = z.object({ action: z.enum(['VIEW', 'DOWNLOAD']).default('VIEW') }).strict();

// ---------------------------------------------------------------------------
// Employee transfer between departments (Super Admin; migration 20270503000250). The database re-checks everything.
// ---------------------------------------------------------------------------
export const EMPLOYEE_TRANSFER_STATUSES = ['PENDING', 'COMPLETED', 'CANCELLED', 'REJECTED'] as const;
const transferDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid effective date.')
  .refine(v => !Number.isNaN(Date.parse(v)), 'Enter a valid effective date.');
/** Where the person goes: the same fields for the preview (the summary the Super Admin confirms) and for the transfer itself. */
export const employeeTransferPlanSchema = z
  .object({
    profileId: uuidSchema,
    role: assignableRoleSchema,
    /** The CEO of the destination department for that function; empty when it has none. The database checks it is the real one. */
    ceoId: uuidSchema.nullable().optional(),
    departmentId: uuidSchema.nullable().optional(),
    teamId: uuidSchema.nullable().optional(),
    teamLeadId: uuidSchema.nullable().optional(),
    /** When a Team Lead leaves: the Team Lead of their team their Team Members report to now. */
    successorLeadId: uuidSchema.nullable().optional(),
    salesSubRole: z.enum(SALES_SUB_ROLES).nullable().optional(),
    /** A Department Head's side in the destination department. */
    headDivision: z.enum(['SALES', 'SUPPORT']).nullable().optional(),
    /** Today or later (India date). Empty = today. */
    effectiveDate: transferDate.nullable().optional()
  })
  .strict();
export const employeeTransferCreateSchema = employeeTransferPlanSchema
  .extend({
    reason: z.string().trim().min(3, 'Give the reason for the transfer.').max(500, 'The reason is too long (500 characters at most).'),
    remarks: optionalText(1000),
    /** The Super Admin confirmed the summary. */
    confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm the transfer after checking the summary.' }) })
  })
  .strict();
export const employeeTransferCancelSchema = z.object({ note: optionalText(500) }).strict();

// ---- Employee transfer, part 3: Reassign work (docs/EMPLOYEE_TRANSFER.md). One colleague per kind of work; a kind with none chosen goes to the queue. ----
export const employeeReassignWorkSchema = z
  .object({
    toMemberId: uuidSchema.nullable().optional(),
    toLeadId: uuidSchema.nullable().optional(),
    toVerifierId: uuidSchema.nullable().optional(),
    toOwnerId: uuidSchema.nullable().optional(),
    toTicketAssigneeId: uuidSchema.nullable().optional(),
    reason: z.string().trim().min(3, 'Give the reason for reassigning this work.').max(500, 'The reason is too long (500 characters at most).'),
    confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm the reassignment after checking the summary.' }) })
  })
  .strict();
export type EmployeeReassignWorkInput = z.infer<typeof employeeReassignWorkSchema>;
export const employeeTransferEmployeesQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    ceoId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    role: assignableRoleSchema.optional(),
    teamId: uuidSchema.optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING', 'REVOKED', 'REJECTED']).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();
export const employeeTransferHistoryQuerySchema = z
  .object({
    profileId: uuidSchema.optional(),
    search: z.string().trim().max(120).optional(),
    ceoId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    status: z.enum(EMPLOYEE_TRANSFER_STATUSES).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();
export type EmployeeTransferPlanInput = z.infer<typeof employeeTransferPlanSchema>;
export type EmployeeTransferCreateInput = z.infer<typeof employeeTransferCreateSchema>;
export type EmployeeTransferEmployeesQuery = z.infer<typeof employeeTransferEmployeesQuerySchema>;
export type EmployeeTransferHistoryQuery = z.infer<typeof employeeTransferHistoryQuerySchema>;

// Talent pool (migration 20270504000100)
// ---------------------------------------------------------------------------
const talentText = z.string().trim().max(500, 'Keep this under 500 characters.');
// Kinds of work a candidate picks (migration 20270509000200): up to 3 from this list. The same list is in the database.
export const TALENT_KINDS = ['SALES', 'MARKETING', 'TECH', 'SUPPORT', 'DESIGN', 'ACCOUNTS', 'HR', 'OTHER'] as const;
const TALENT_KIND_FILTERS = [...TALENT_KINDS, 'NONE'] as const;
/** The candidate joins (with interests, kinds of work, hobbies and job type) or leaves the talent pool */
export const candidateTalentPoolSchema = z
  .object({
    join: z.boolean({ message: 'Say whether to join or leave the talent pool.' }),
    interests: talentText.optional(),
    hobbies: talentText.optional(),
    jobType: z.enum(['FULL_TIME', 'INTERNSHIP', 'ANY']).optional(),
    kinds: z.array(z.enum(TALENT_KINDS, { message: 'Choose the kinds of work from the list.' })).max(3, 'Choose up to 3 kinds of work.').optional()
  })
  .strict();
export const recruiterTalentPoolQuerySchema = z
  .object({
    q: z.string().trim().max(100, 'Keep the search under 100 characters.').optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    /** one kind of work, or NONE for members who have not chosen */
    kind: z.enum(TALENT_KIND_FILTERS, { message: 'Choose a kind of work from the list.' }).optional()
  })
  .strict();

// Developers > Bugs: Send to HR and HR > Bugs (20270504000100)
// ---------------------------------------------------------------------------
export const bugReportSendSchema = z.object({ requestId: uuidSchema }).strict();
export const bugReportsListQuerySchema = z.object({
  q: z.string().trim().max(100, 'Keep the search under 100 characters.').optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict()
  .refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date.', path: ['from'] });
export type BugReportsListQuery = z.infer<typeof bugReportsListQuerySchema>;
export const bugReportFileQuerySchema = z.object({ action: z.enum(['VIEW', 'DOWNLOAD']).default('VIEW') }).strict();

// ---- Crocodial Activity: HR's direct access (migration 20270503000100) ----
export const crocHrEmployeeQuerySchema = z.object({
  profileId: uuidSchema, from: isoDate, to: isoDate,
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50)
}).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] });
export type CrocHrEmployeeQuery = z.infer<typeof crocHrEmployeeQuerySchema>;
/** The day-by-day view (HR's Weekly report) is for a week or two: one database read per day. */
export const CROC_BY_DAY_MAX_DAYS = 14;
const crocByDayShort = (v: { from: string; to: string }) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < CROC_BY_DAY_MAX_DAYS;
export const crocHrEmployeeDailyQuerySchema = z.object({ profileId: uuidSchema, from: isoDate, to: isoDate }).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocByDayShort, { message: `The day-by-day report covers at most ${CROC_BY_DAY_MAX_DAYS} days.`, path: ['to'] });
export const crocHrEmployeePdfQuerySchema = z.object({ profileId: uuidSchema, from: isoDate, to: isoDate, layout: z.enum(['calls', 'daily']).optional() }).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] });

// ---------------------------------------------------------------------------
// Inventory quotation cart and web proposals (migration 20270520000100, docs/QUOTATION_CART_AND_PROPOSALS.md)
// ---------------------------------------------------------------------------
export const CATALOG_CATEGORIES = ['AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'] as const;
export const CATALOG_PLANS = ['MONTHLY', 'SEMI_ANNUAL', 'ANNUAL', 'ONE_TIME', 'PER_TEMPLATE', 'QUANTITY', 'RECHARGE'] as const;
/** The lowest rate a recharge may be sold at (Rs a message). Lower rates are policy rows, never sold. */
export const RECHARGE_MIN_RATE = 0.16;
const catalogText = (max: number) => z.preprocess(v => (v === null || v === undefined ? undefined : String(v).trim() || undefined), z.string().max(max).optional());
const catalogNumber = (min: number, max: number) => z.preprocess(v => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().min(min).max(max).optional());
export const catalogRowSchema = z
  .object({
    packageId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/, 'Each row needs a package ID.'),
    category: z.enum(CATALOG_CATEGORIES),
    serviceName: z.string().trim().min(1).max(200),
    serviceCode: z.preprocess(v => (v === '' || v === null ? undefined : v), z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).optional()),
    plan: z.enum(CATALOG_PLANS),
    planLabel: catalogText(120),
    unitLabel: catalogText(60),
    description: catalogText(1000),
    price: catalogNumber(0, 1_000_000_000),
    gstRate: catalogNumber(0, 100),
    maxDiscountPct: catalogNumber(0, 100),
    rechargeTier: catalogText(80),
    messageType: catalogText(80),
    ratePerMessage: catalogNumber(0, 1000),
    purchasable: z.boolean().default(true),
    policyNote: catalogText(500),
    sortOrder: z.coerce.number().int().min(0).max(100000).optional()
  })
  .strict()
  .refine(r => r.ratePerMessage === undefined || r.ratePerMessage >= RECHARGE_MIN_RATE, { message: `No recharge rate may be below Rs ${RECHARGE_MIN_RATE} a message.`, path: ['ratePerMessage'] })
  .refine(r => r.purchasable || r.price === undefined, { message: 'A pricing policy row cannot have a price.', path: ['price'] });
export const catalogImportSchema = z.object({ rows: z.array(catalogRowSchema).min(1, 'The workbook has no package rows.').max(1000) }).strict();
export const catalogPriceSchema = z
  .object({
    price: z.preprocess(v => (v === '' ? null : v), z.coerce.number().min(0).max(1_000_000_000).nullable()),
    gstRate: z.coerce.number().min(0).max(100),
    maxDiscountPct: z.preprocess(v => (v === '' ? null : v), z.coerce.number().min(0).max(100).nullable()).default(null),
    isActive: z.boolean().default(true)
  })
  .strict();
// one package added or changed on "Packages and prices" (20270711000100). An empty price means: not confirmed yet.
const catalogDetails = z.object({
  category: z.enum(CATALOG_CATEGORIES, { message: 'Choose the category.' }),
  serviceName: z.string().trim().min(2, 'Give the package a name of 2 to 200 characters.').max(200, 'Give the package a name of 2 to 200 characters.'),
  serviceCode: z.preprocess(v => (v === '' ? null : v), z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose a service from the list.').nullable().optional()),
  plan: z.enum(CATALOG_PLANS, { message: 'Choose how the package is billed.' }),
  planLabel: optionalText(120),
  unitLabel: optionalText(60),
  description: optionalText(1000),
  price: z.preprocess(v => (v === '' ? null : v), z.coerce.number({ message: 'Enter the price.' }).min(0, 'Enter the price.').max(1_000_000_000, 'Enter the price.').nullable().optional()),
  gstRate: z.coerce.number({ message: 'Enter the GST rate (0 to 100).' }).min(0, 'Enter the GST rate (0 to 100).').max(100, 'Enter the GST rate (0 to 100).').optional(),
  maxDiscountPct: z.preprocess(v => (v === '' ? null : v), z.coerce.number().min(0, 'The discount limit must be 0 to 100 %.').max(100, 'The discount limit must be 0 to 100 %.').nullable().optional()),
  isActive: z.boolean().optional(),
  reason: z.string().trim().max(500, 'Keep the reason within 500 characters.').optional(),
  /** Give the CRM service to the other plans of the same service too. */
  sameService: z.boolean().optional()
}).strict();
export const catalogPackageCreateSchema = catalogDetails.extend({
  packageId: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/, 'The package ID can have letters, digits, spaces and . _ / -').optional())
}).strict();
export type CatalogPackageInput = z.input<typeof catalogPackageCreateSchema>;
export const catalogPackageUpdateSchema = catalogDetails.partial().refine(v => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export const catalogPackageIdSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$/, 'Unknown package.');
const insightList = z.array(z.string().trim().min(1).max(300)).max(6, 'At most 6 points.');
export const proposalInsightsSchema = z
  .object({
    overview: z.string().trim().max(600).optional(), strengths: insightList.optional(), opportunities: insightList.optional(), competitors: insightList.optional(),
    weaknesses: insightList.optional(), recommendations: insightList.optional(), requirements: insightList.optional(),
    hidden: z.array(z.enum(['strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations', 'requirements'])).max(6).optional()
  })
  .strict();
/** The reviewed insights of a client's saved research (20270616000100); reportId: the report they were edited from. */
export const clientResearchInsightsSchema = z.object({ reportId: z.string().uuid(), insights: proposalInsightsSchema }).strict();
const hexColour = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Colours are #rrggbb.');
export const proposalThemeSchema = z
  .object({
    preset: z.string().trim().min(1).max(40),
    primary: hexColour, accent: hexColour, background: hexColour, surface: hexColour, text: hexColour, muted: hexColour,
    font: z.enum(['sans', 'serif']),
    mood: z.string().trim().max(120).nullable().optional()
  })
  .strict();
export const proposalPrepareSchema = z
  .object({ insights: proposalInsightsSchema.optional(), theme: proposalThemeSchema.optional(), themeSource: z.enum(['AI', 'PRESET']).optional() })
  .strict();
export const proposalThemeRequestSchema = z.object({ mode: z.enum(['AI', 'PRESET']).default('AI'), preset: z.string().trim().max(40).optional() }).strict();
export const proposalListQuerySchema = z
  .object({ mine: z.enum(['true', 'false']).default('true'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) })
  .strict();
export const proposalWhatsAppSchema = z.object({ resend: z.boolean().optional() }).strict();
export const proposalTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/, 'This proposal link is not valid.');
export const proposalRespondSchema = z
  .object({
    version: z.coerce.number().int().min(1),
    kind: z.enum(['ACCEPTED', 'CHANGES_REQUESTED']),
    name: z.string().trim().max(120).optional(),
    note: z.string().trim().max(2000).optional(),
    /** the keys of the extra services the client chose (20270528000100); the database prices them from the published version */
    addons: z.array(z.coerce.number().int().min(1).max(20)).max(6).optional(),
    /** a negotiation's expected total, whole rupees */
    expectedPrice: z.coerce.number().positive().max(1000000000).optional(),
    /** honeypot: a person never fills it */
    website: z.string().max(200).optional()
  })
  .strict()
  .refine(r => r.kind === 'ACCEPTED' || r.expectedPrice !== undefined || (r.note ?? '').length >= 3, { message: 'Tell us the price you expect or what you would like changed.', path: ['note'] });
// ---- Negotiations (migration 20270607000200) ----
export const proposalMessageSchema = z.object({ message: z.string().trim().min(2, 'Write a message.').max(2000), website: z.string().max(200).optional() }).strict();
export const negotiationListQuerySchema = z.object({
  mine: z.enum(['true', 'false']).default('true'),
  status: z.enum(['NEW_REQUEST', 'UNDER_REVIEW', 'COUNTER_SENT', 'ACCEPTED', 'DECLINED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export const negotiationRespondSchema = z
  .object({
    action: z.enum(['ACCEPT', 'COUNTER', 'DECLINE', 'MESSAGE']),
    /** the revised total, GST included (a counteroffer) */
    amount: z.coerce.number().positive('Enter the revised total in rupees.').max(1000000000).optional(),
    message: z.string().trim().max(2000).optional(),
    /** the last message the Business Associate saw: an answer to something older, or a second click, is refused */
    seen: z.coerce.number().int().min(1)
  })
  .strict()
  .refine(r => r.action !== 'COUNTER' || r.amount !== undefined, { message: 'Enter the revised total in rupees.', path: ['amount'] })
  .refine(r => (r.action !== 'DECLINE' && r.action !== 'MESSAGE') || (r.message ?? '').length >= 3, { message: 'Write a message to the client.', path: ['message'] });
// ---- Recommended services the Business Associate prices (migration 20270602000100) ----
export const proposalRecommendationsSchema = z
  .object({
    items: z.array(z.object({
      ref: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,79}$/, 'Unknown recommendation.'),
      include: z.boolean().default(true),
      requestPrice: z.boolean().default(false),
      price: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().positive('Enter a selling price above 0.').max(1000000000).nullable()).default(null)
    }).strict()).max(20)
  })
  .strict();
// ---- The client's offer on a proposal (migration 20270604000300) ----
export const proposalOfferSchema = z
  .object({
    /** 0 or null removes the offer */
    pct: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().min(0, 'Enter the offer between 0 and 100 %.').max(100, 'Enter the offer between 0 and 100 %.').nullable()),
    until: z.string().datetime({ offset: true, message: 'Choose the offer deadline.' }).nullable().optional()
  })
  .strict()
  .refine(r => !r.pct || !!r.until, { message: 'Choose the offer deadline.', path: ['until'] });
// ---- Employee Performance reports (migration 20270507000100) ----
export const PERF_DESIGNATION_VALUES = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'] as const;
const perfFields = {
  from: isoDate, to: isoDate, departmentId: uuidSchema.optional(),
  designation: z.enum(PERF_DESIGNATION_VALUES, { message: 'Choose Telecaller, Business Associate or Sales Executive.' }).optional(),
  profileId: uuidSchema.optional(),
  /** 20270526000100: the job role one chosen employee is reported as, for this report only (their designation is not changed) */
  reportAs: z.enum(PERF_DESIGNATION_VALUES, { message: 'Choose Telecaller, Business Associate or Sales Executive.' }).optional()
};
export const perfReportQuerySchema = z.object(perfFields).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] })
  .refine(v => !v.reportAs || !!v.profileId, { message: 'Choose the employee.', path: ['profileId'] });
export type PerfReportQuery = z.infer<typeof perfReportQuerySchema>;
/** One employee date by date (the Weekly report): at most 31 days, one database read per day */
export const PERF_DAILY_MAX_DAYS = 31;
export const perfDailyQuerySchema = z.object({ from: isoDate, to: isoDate, profileId: uuidSchema, reportAs: perfFields.reportAs }).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(v => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < PERF_DAILY_MAX_DAYS, { message: `Choose at most ${PERF_DAILY_MAX_DAYS} days.`, path: ['to'] });
export type PerfDailyQuery = z.infer<typeof perfDailyQuerySchema>;
/** A PDF: one employee, one designation of a department, or the complete department */
export const perfPdfQuerySchema = z.object({ ...perfFields, /** 'weekly': one employee date by date on a single landscape page */ layout: z.literal('weekly').optional(), teamId: uuidSchema.optional(), scope: z.enum(['INDIVIDUAL', 'DESIGNATION', 'TEAM', 'DEPARTMENT'], { message: 'Choose individual, designation-wise, team-wise or department.' }) }).strict()
  .refine(crocReportPeriodOk, { message: 'The start date is after the end date.', path: ['from'] })
  .refine(crocReportPeriodShort, { message: `Choose at most ${CROC_REPORT_MAX_DAYS} days.`, path: ['to'] })
  .refine(v => v.scope !== 'INDIVIDUAL' || !!v.profileId, { message: 'Choose the employee.', path: ['profileId'] })
  .refine(v => v.scope === 'INDIVIDUAL' || !!v.departmentId, { message: 'Choose the department.', path: ['departmentId'] })
  .refine(v => v.scope !== 'DESIGNATION' || !!v.designation, { message: 'Choose the designation.', path: ['designation'] })
  .refine(v => v.scope !== 'TEAM' || !!v.teamId, { message: 'Choose the team.', path: ['teamId'] })
  .refine(v => !v.layout || (v.scope === 'INDIVIDUAL' && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < PERF_DAILY_MAX_DAYS), { message: 'The date-by-date layout is for one employee and at most 31 days.', path: ['layout'] });
export type PerfPdfQuery = z.infer<typeof perfPdfQuerySchema>;

// ---- HR > Daily Reports (migration 20270509000100) ----
export const hrDailyReportsQuerySchema = z.object({
  division: z.enum(['SALES', 'SUPPORT'], { message: 'Choose Sales or Support.' }),
  departmentId: uuidSchema.optional(),
  from: isoDate.optional(), to: isoDate.optional(),
  designation: z.enum(['DEPARTMENT_HEAD', 'TEAM_LEAD', 'MEMBER'], { message: 'Choose Department Head, Team Lead or Team Member.' }).optional(),
  employeeId: uuidSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict().refine(v => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date.', path: ['from'] });
export type HrDailyReportsQuery = z.infer<typeof hrDailyReportsQuerySchema>;

// ---- AI Studio leave management (the Super Admin's page, 20270508000200) ----
export const aiStudioLeaveQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED']).optional()
  })
  .strict();

// ---- Sales Automation API (migration 20270518000100; docs/SALES_AUTOMATION_API.md) ----
// The query strings of the external, read-only /sales-automation feed. Unknown parameters are refused (strict), so a typo never silently
// widens a result. A date alone (YYYY-MM-DD) means that day in UTC; "to" values with a date alone run to the end of that day.
const saTimestamp = (endOfDay: boolean) =>
  z.string().trim().refine(v => /^\d{4}-\d{2}-\d{2}$/.test(v) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/.test(v), 'Use YYYY-MM-DD or an ISO 8601 date-time with a time zone, for example 2026-05-01T09:30:00Z.')
    .refine(v => !Number.isNaN(Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v)), 'This is not a real date.')
    .transform(v => (v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999999' : '00:00:00'}Z` : v));
const saUuid = z.string().trim().uuid('Must be a valid identifier.');
const saText = (max: number) => z.string().trim().min(1).max(max);
export const SALES_AUTOMATION_LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'] as const;
export const SALES_AUTOMATION_LIFECYCLE_STAGES = ['LEAD', 'POTENTIAL', 'ONBOARDING', 'CUSTOMER', 'LOST'] as const;
const saLeadFilters = {
  department_id: saUuid.optional(),
  department_name: saText(100).optional(),
  ceo_id: saUuid.optional(),
  employee_id: saUuid.optional(),
  team_id: saUuid.optional(),
  team_lead_id: saUuid.optional(),
  lead_status: z.enum(SALES_AUTOMATION_LEAD_STATUSES).optional(),
  lifecycle_stage: z.enum(SALES_AUTOMATION_LIFECYCLE_STAGES).optional(),
  lead_source: saText(60).optional(),
  created_from: saTimestamp(false).optional(),
  created_to: saTimestamp(true).optional(),
  follow_up_from: saTimestamp(false).optional(),
  follow_up_to: saTimestamp(true).optional(),
  search: saText(100).optional()
};
const saRangeOk = (v: { created_from?: string; created_to?: string; follow_up_from?: string; follow_up_to?: string }) =>
  (!v.created_from || !v.created_to || Date.parse(v.created_from) <= Date.parse(v.created_to)) &&
  (!v.follow_up_from || !v.follow_up_to || Date.parse(v.follow_up_from) <= Date.parse(v.follow_up_to));
const SA_RANGE_MESSAGE = 'The start of a range is after its end.';
export const salesAutomationLeadsQuerySchema = z.object({
  ...saLeadFilters,
  updated_since: saTimestamp(false).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
}).strict().refine(saRangeOk, { message: SA_RANGE_MESSAGE });
export type SalesAutomationLeadsQuery = z.infer<typeof salesAutomationLeadsQuerySchema>;
export const salesAutomationSyncQuerySchema = z.object({
  ...saLeadFilters,
  updated_since: saTimestamp(false).optional(),
  cursor: z.string().trim().min(1).max(600).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100)
}).strict().refine(saRangeOk, { message: SA_RANGE_MESSAGE });
export type SalesAutomationSyncQuery = z.infer<typeof salesAutomationSyncQuerySchema>;
export const salesAutomationActivitiesQuerySchema = z.object({
  type: z.enum(['NOTE', 'CRM_EVENT', 'CALL', 'MEETING', 'DEMONSTRATION', 'EMAIL', 'WHATSAPP', 'FOLLOW_UP']).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
}).strict();
export const salesAutomationEmployeesQuerySchema = z.object({
  department_id: saUuid.optional(),
  team_id: saUuid.optional(),
  search: saText(100).optional(),
  include_inactive: z.enum(['true', 'false']).transform(v => v === 'true').optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
}).strict();
export const salesAutomationNoQuerySchema = z.object({}).strict();
export const salesAutomationLeadIdSchema = z.object({ leadId: saUuid }).strict();
// management (the Managing Director, signed in): the key itself is made by the server and returned once
export const salesAutomationIntegrationCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  departmentIds: z.array(uuidSchema).min(1).max(50),
  rateLimitPerMinute: z.number().int().min(10).max(1200).default(120),
  shareEmployeeEmail: z.boolean().default(false),
  expiresAt: z.string().datetime({ offset: true }).optional()
}).strict();
export const salesAutomationIntegrationUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  departmentIds: z.array(uuidSchema).min(1).max(50).optional(),
  rateLimitPerMinute: z.number().int().min(10).max(1200).optional(),
  shareEmployeeEmail: z.boolean().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional()
}).strict();
export const salesAutomationAuditQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
export const salesAutomationIntegrationIdSchema = z.object({ id: uuidSchema }).strict();

// ---- Sales leads bulk upload from Google Sheets (migration 20270527000100; docs/SALES_AUTOMATION_API.md) ------------------------------------
// The body of POST /sales-automation/leads/bulk (and /validate). The envelope is strict; a ROW with a wrong value is not a refused request: it is
// reported with its row number and the other rows go on (partial success). The row's values are checked with the Add Lead rules (leadCreateSchema's fields).
export const SALES_LEADS_BULK_MAX_ROWS = 500;
export const SALES_LEADS_BULK_BATCH_ID = /^[A-Za-z0-9_-]{8,64}$/;
const bulkCell = z.preprocess(
  v => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v),
  z.string().max(1000, 'A value in this row is too long (at most 1000 characters).')
);
export const salesLeadsBulkRowSchema = z.object({
  row: z.number().int().min(1).max(1_000_000),
  customer_name: bulkCell, business_name: bulkCell, mobile: bulkCell, whatsapp: bulkCell, email: bulkCell, city: bulkCell,
  business_address: bulkCell, business_category: bulkCell, lead_source: bulkCell, assigned_employee_email: bulkCell, department: bulkCell,
  website: bulkCell, notes: bulkCell, interested_services: bulkCell
}).strict();
export type SalesLeadsBulkRow = z.infer<typeof salesLeadsBulkRowSchema>;
export const salesLeadsBulkBodySchema = z.object({
  batch_id: z.string().regex(SALES_LEADS_BULK_BATCH_ID, 'batch_id must be 8 to 64 letters, digits, "-" or "_".'),
  file_name: z.string().trim().max(200).optional(),
  leads: z.array(salesLeadsBulkRowSchema).min(1, 'Send at least one lead.').max(SALES_LEADS_BULK_MAX_ROWS, `Send at most ${SALES_LEADS_BULK_MAX_ROWS} leads in one request.`)
}).strict().refine(v => new Set(v.leads.map(l => l.row)).size === v.leads.length, { message: 'Each row number can appear once.' });
export const salesLeadsBulkValidateBodySchema = z.object({
  batch_id: z.string().regex(SALES_LEADS_BULK_BATCH_ID, 'batch_id must be 8 to 64 letters, digits, "-" or "_".').optional(),
  file_name: z.string().trim().max(200).optional(),
  leads: salesLeadsBulkBodySchema.innerType().shape.leads
}).strict().refine(v => new Set(v.leads.map(l => l.row)).size === v.leads.length, { message: 'Each row number can appear once.' });
export const salesLeadsBulkImportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
}).strict();
export const salesLeadsBulkImportQuerySchema = z.object({ format: z.enum(['json', 'csv']).default('json') }).strict();
export const salesLeadsBulkImportIdSchema = z.object({ importId: saUuid }).strict();
export const salesAutomationLeadUploadToggleSchema = z.object({ allow: z.boolean() }).strict();

// ---------------------------------------------------------------------------
// Sales pipeline Phase 2 (20270528000100): service packages, service interests, pitch history
// ---------------------------------------------------------------------------
const spBilling = z.enum(['ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']);
const spRupees = z.number({ invalid_type_error: 'Enter the price in whole rupees.' }).int('Enter the price in whole rupees.').min(0, 'Enter the price in whole rupees.').max(9999999999);
export const serviceCodeParamSchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose a service from the list.');
export const servicePackageSaveSchema = z.object({
  serviceCode: serviceCodeParamSchema.optional(),
  name: z.string().trim().min(2, 'Give the package a name of 2 to 120 characters.').max(120, 'Give the package a name of 2 to 120 characters.').optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  defaultPrice: spRupees.nullable().optional(),
  billingFrequency: spBilling.nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional()
}).strict();
export const servicePackageCreateSchema = servicePackageSaveSchema.refine(v => !!v.serviceCode && !!v.name, { message: 'Choose the service and give the package a name.' });
export const servicePackagesQuerySchema = z.object({ includeInactive: z.enum(['true', 'false']).default('false').transform(v => v === 'true') }).strict();
/** Only the keys that are sent change; null clears an optional one. Purchased and Activated are never set by Sales. */
export const leadInterestSaveSchema = z.object({
  status: z.enum(['INTERESTED', 'QUOTED'], { errorMap: () => ({ message: 'Choose Interested or Quoted.' }) }).optional(),
  packageId: uuidSchema.nullable().optional(),
  packageName: z.string().trim().max(120, 'Keep the package name under 120 characters.').nullable().optional(),
  price: spRupees.nullable().optional(),
  billingFrequency: spBilling.nullable().optional(),
  quantity: z.number({ invalid_type_error: 'Enter the quantity as a whole number.' }).int('Enter the quantity as a whole number.').min(1, 'The quantity must be between 1 and 100000.').max(100000, 'The quantity must be between 1 and 100000.').nullable().optional(),
  remarks: z.string().trim().max(2000, 'Keep the remarks under 2000 characters.').nullable().optional()
}).strict().refine(v => Object.keys(v).length > 0, { message: 'Send at least one detail to save.' });
export const leadPitchAddSchema = z.object({
  pitchedAt: z.string().datetime({ offset: true, message: 'Enter a valid date.' }).optional(),
  serviceCode: serviceCodeParamSchema.nullable().optional(),
  packageName: z.string().trim().max(120, 'Keep the package name under 120 characters.').nullable().optional(),
  customerResponse: z.string().trim().max(2000, 'Keep the customer\'s response under 2000 characters.').nullable().optional(),
  interestLevel: z.enum(['COLD', 'WARM', 'HOT']).nullable().optional(),
  followUpAt: z.string().datetime({ offset: true, message: 'Enter a valid follow-up date.' }).nullable().optional(),
  nextAction: z.string().trim().max(500, 'Keep the next action under 500 characters.').nullable().optional(),
  quotationStatus: z.enum(['NOT_SENT', 'SENT', 'NEGOTIATING', 'ACCEPTED', 'REJECTED']).optional(),
  demoStatus: z.enum(['NOT_REQUIRED', 'TO_BE_SCHEDULED', 'SCHEDULED', 'DONE', 'CANCELLED']).optional()
}).strict().refine(v => !!(v.customerResponse && v.customerResponse.trim()) || !!(v.nextAction && v.nextAction.trim()), { message: 'Write what the customer said or what happens next.' });

// ---------------------------------------------------------------------------
// Sales pipeline Phase 3 (20270529000100): the sales stage of a lead, the history and the lost reasons
// ---------------------------------------------------------------------------
/** Won is never set by hand: it follows Accounts and Support. */
export const leadStageSetSchema = z.object({
  stage: z.enum(['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'LOST'],
    { errorMap: () => ({ message: 'Choose a stage from the list.' }) }),
  reasonCode: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'Choose why the lead was lost.').nullable().optional(),
  note: z.string().trim().max(1000, 'Keep the note under 1000 characters.').nullable().optional()
}).strict();

// ---------------------------------------------------------------------------
// Sales pipeline Phase 4a (20270604000100): the pipeline overview and the stage board
// ---------------------------------------------------------------------------
export const salesPipelineFiltersSchema = z.object({
  departmentId: uuidSchema.optional(),
  ownerId: uuidSchema.optional(),
  teamLeadId: uuidSchema.optional(),
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  source: trimmed(60).optional(),
  serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Choose a service from the list.').optional(),
  packageId: uuidSchema.optional(),
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  followUpFrom: isoDate.optional(),
  followUpTo: isoDate.optional(),
  saleStatus: z.enum(['OPEN', 'WON', 'LOST']).optional(),
  stage: z.enum(['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST']).optional()
}).strict();
export const salesPipelineLeadsQuerySchema = salesPipelineFiltersSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict();

// ---------------------------------------------------------------------------
// Sales pipeline Phase 4b (20270606000100): the reports. The same filters as the board; the report is named in the path.
// ---------------------------------------------------------------------------
export const SALES_PIPELINE_REPORTS = ['conversion-employee', 'conversion-department', 'conversion-ceo', 'services', 'packages', 'follow-ups', 'lost-reasons', 'sources', 'imports', 'activity'] as const;
export const salesPipelineReportSchema = z.enum(SALES_PIPELINE_REPORTS, { errorMap: () => ({ message: 'Choose one of the reports in the list.' }) });
// 'follow-ups' -> FOLLOW_UPS, 'lost-reasons' -> LOST: the names the database function knows
export const salesPipelineReportCode = (report: (typeof SALES_PIPELINE_REPORTS)[number]): string => (report === 'lost-reasons' ? 'LOST' : report.toUpperCase().replace(/-/g, '_'));

// ---- Demo meeting notes: Google Meet's Gemini notes of a Business Associate demo (migration 20270608000100; docs/DEMO_MEETING_NOTES.md) ----
export const googleConnectSchema = z.object({ notes: z.boolean().default(false) }).strict();
export const DEMO_NOTES_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'AWAITING_NOTES', 'SYNCED', 'NOTES_UNAVAILABLE', 'PERMISSION_REQUIRED', 'SYNC_FAILED'] as const;
export const demoNotesQuerySchema = z.object({
  status: z.enum(DEMO_NOTES_STATUSES).optional(), search: trimmed(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20)
}).strict();
const demoNotePart = z.string().trim().max(8000, 'Write at most 8,000 characters.').optional();
export const demoNotesContentSchema = z.object({ summary: demoNotePart, requirements: demoNotePart, discussion: demoNotePart, actionItems: demoNotePart, followUp: demoNotePart }).strict();
export type DemoNotesContent = z.infer<typeof demoNotesContentSchema>;
/** content null: back to the original notes */
export const demoNotesSaveSchema = z.object({ content: demoNotesContentSchema.nullable() }).strict();
export const demoNotesDraftQuerySchema = z.object({ date: isoDate.optional() }).strict();

// ---------------------------------------------------------------------------
// Sales Motivation stage 3 (20270609000200): the employee's own notices and points
// ---------------------------------------------------------------------------
export const SALES_MOTIVATION_FILTERS = ['ALL', 'UNREAD', 'ACHIEVEMENT', 'TARGET', 'REMINDER'] as const;
export const salesMotivationNoticesQuerySchema = z
  .object({
    filter: z.preprocess(v => (typeof v === 'string' ? v.toUpperCase() : v), z.enum(SALES_MOTIVATION_FILTERS, { errorMap: () => ({ message: 'Choose All, Unread, Achievements, Targets or Reminders.' }) })).default('ALL'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10)
  })
  .strict();
export const salesMotivationPointsQuerySchema = z
  .object({ page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(10) })
  .strict();

// ---------------------------------------------------------------------------
// Sales Motivation stage 4 (20270613000100): settings (Super Admin) and the leaderboard (Super Admin, Department Head, Team Lead).
// Nothing here carries an employee's name for a filter: a department and a Sales role only; the database decides who may see whom.
// ---------------------------------------------------------------------------
export const SALES_MOTIVATION_ROLES = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER'] as const;
export const SALES_MOTIVATION_METRICS = ['CALLS', 'CONNECTED_CALLS', 'LEADS_GENERATED', 'DEMOS_COMPLETED', 'CUSTOMER_MEETINGS', 'FOLLOW_UPS', 'QUOTATIONS', 'CONVERSIONS', 'REVENUE'] as const;
const smUpper = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() : v);
const smDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-06-12.');
const smPage = { page: z.coerce.number().int().min(1).max(10000).default(1) };
export const salesMotivationBoardQuerySchema = z
  .object({
    period: z.preprocess(smUpper, z.enum(['TODAY', 'WEEK', 'MONTH', 'CUSTOM'], { errorMap: () => ({ message: 'Choose Today, This week, This month or a custom range.' }) })).default('TODAY'),
    from: smDay.optional(),
    to: smDay.optional(),
    departmentId: z.string().uuid('Choose a department from the list.').optional(),
    role: z.preprocess(v => (v === '' ? undefined : smUpper(v)), z.enum(SALES_MOTIVATION_ROLES, { errorMap: () => ({ message: 'Choose a Sales role from the list.' }) }).optional()),
    ...smPage,
    pageSize: z.coerce.number().int().min(1).max(50).default(20)
  })
  .strict();
export const salesMotivationOverviewQuerySchema = salesMotivationBoardQuerySchema.omit({ page: true, pageSize: true }).extend({ period: salesMotivationBoardQuerySchema.shape.period.default('MONTH') }).strict();
export const salesMotivationPersonPointsQuerySchema = z.object({ ...smPage, pageSize: z.coerce.number().int().min(1).max(50).default(20) }).strict();
export const salesMotivationDeliveriesQuerySchema = z
  .object({
    from: smDay.optional(),
    to: smDay.optional(),
    status: z.preprocess(smUpper, z.enum(['ALL', 'SENT', 'SUPPRESSED', 'UNREAD'], { errorMap: () => ({ message: 'Choose All, Sent, Held back or Unread.' }) })).default('ALL'),
    ...smPage,
    pageSize: z.coerce.number().int().min(1).max(50).default(20)
  })
  .strict();
/** The settings the Super Admin may change (the database checks the ranges again; e-mail cannot be switched on yet). */
export const salesMotivationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 21:00.'),
    quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00.'),
    dailyCap: z.number().int().min(1).max(20),
    cooldownMinutes: z.number().int().min(0).max(1440),
    pushEnabled: z.boolean(),
    emailEnabled: z.literal(false, { errorMap: () => ({ message: 'Email notifications are not available yet.' }) }),
    successfulCallSeconds: z.number().int().min(5).max(3600),
    // stage 5: the daily reminder time and the switch of the reminder and the weekly and monthly summaries
    reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 17:30.'),
    summariesEnabled: z.boolean(),
    // stage 7: when the morning message with today's target goes out
    morningTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 10:00.')
  })
  .partial()
  .strict()
  .refine(v => Object.keys(v).length > 0, 'Send the settings to change.');
export const salesMotivationTargetSchema = z
  .object({
    salesRole: z.enum(SALES_MOTIVATION_ROLES),
    metric: z.enum(SALES_MOTIVATION_METRICS),
    dailyValue: z.number().positive().max(100000000).nullable().optional(),
    monthlyValue: z.number().positive().max(100000000).nullable().optional()
  })
  .strict()
  .refine(v => v.dailyValue != null || v.monthlyValue != null, 'Enter a daily target, a monthly target, or both.');
export const salesMotivationTargetEndSchema = z.object({ salesRole: z.enum(SALES_MOTIVATION_ROLES), metric: z.enum(SALES_MOTIVATION_METRICS) }).strict();
/** Stage 7: a demo target of Business Associates. Exactly the id of the chosen scope is sent; the database checks who may set it and for whom. */
const smDemoTarget = { dailyDemos: z.number().int('The daily target is a whole number of demos (1 to 100).').min(1, 'The daily target is at least 1 demo.').max(100, 'The daily target is at most 100 demos.'),
  effectiveFrom: smDay, note: z.string().trim().max(500).optional() };
export const salesDemoTargetSchema = z.discriminatedUnion('scopeType', [
  z.object({ scopeType: z.literal('DEPARTMENT'), departmentId: z.string().uuid('Choose a department from the list.'), ...smDemoTarget }).strict(),
  z.object({ scopeType: z.literal('TEAM'), teamId: z.string().uuid('Choose a team from the list.'), ...smDemoTarget }).strict(),
  z.object({ scopeType: z.literal('EMPLOYEE'), profileId: z.string().uuid('Choose a Business Associate from the list.'), ...smDemoTarget }).strict()
]);
export const salesMotivationRuleSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    points: z.number().int().min(0).max(1000),
    threshold: z.number().int().min(0).max(1000),
    maxAwardsPerDay: z.number().int().min(1).max(100),
    active: z.boolean(),
    salesRoles: z.array(z.enum(SALES_MOTIVATION_ROLES)).min(1, 'A rule needs at least one Sales role.').max(4),
    description: z.string().trim().max(500).nullable()
  })
  .partial()
  .strict()
  .refine(v => Object.keys(v).length > 0, 'Send the changes to make.');
export const salesMotivationRuleCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{2,47}$/, 'That is not a points rule code.');

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 3: the Managing Director's settings. The database function checks the caller and every rule again.
// ---------------------------------------------------------------------------
/** What the score counts; the other metrics of the motivation system have no part in it. */
export const SALES_PERFORMANCE_METRICS = ['LEADS_CONTACTED', 'FOLLOW_UPS', 'DEMOS_COMPLETED', 'LEADS_PITCHED', 'QUOTATIONS', 'CONVERSIONS', 'REVENUE'] as const;
const spTwoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const spPoints = z.number({ invalid_type_error: 'Enter a number.', required_error: 'Enter a number.' }).min(0, 'A number of points cannot be below zero.').max(100, 'At most 100 points.')
  .refine(spTwoDecimals, 'Use at most two decimals.');
export const salesPerformanceSettingsQuerySchema = z.object({ history: z.enum(['true', 'false']).default('false') }).strict();
export const salesPerformancePolicySchema = z
  .object({
    weights: z.object({ leadContact: spPoints, followUps: spPoints, demos: spPoints, pitches: spPoints, conversions: spPoints, revenue: spPoints }).strict()
      .refine(w => Math.round(Object.values(w).reduce((a, b) => a + b, 0) * 100) === 10000, 'The six weights must add up to 100.'),
    ratings: z.object({ outstanding: spPoints, excellent: spPoints, good: spPoints, needsImprovement: spPoints }).strict()
      .refine(r => r.outstanding > r.excellent && r.excellent > r.good && r.good > r.needsImprovement && r.needsImprovement > 0, 'Each rating limit must be lower than the one above it, and above zero.'),
    minCoverage: spPoints.refine(v => v >= 1, 'At least 1 point must apply.')
  })
  .strict();
const spTargetNumber = z.number({ invalid_type_error: 'Enter a whole number above zero.' }).int('A target is a whole number.').min(1, 'A target is at least 1.').max(999999999, 'That target is too large.').nullable();
export const salesPerformanceTargetSchema = z
  .object({
    salesRole: z.enum(SALES_MOTIVATION_ROLES, { errorMap: () => ({ message: 'Choose a Sales role from the list.' }) }),
    metric: z.enum(SALES_PERFORMANCE_METRICS, { errorMap: () => ({ message: 'Choose what the target counts from the list.' }) }),
    departmentId: z.string().uuid('Choose a department from the list.').nullable(),
    daily: spTargetNumber,
    weekly: spTargetNumber,
    monthly: spTargetNumber
  })
  .strict()
  .refine(v => v.daily != null || v.weekly != null || v.monthly != null, 'Enter a daily, a weekly or a monthly target.')
  .refine(v => v.metric === 'REVENUE' || Math.max(v.daily ?? 0, v.weekly ?? 0, v.monthly ?? 0) <= 100000, 'That target is too large.');

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 5: a person's own report. No person is named in the request: the database answers for who is signed in.
// ---------------------------------------------------------------------------
const spDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-06-12.')
  .refine(v => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'That date does not exist.');
export const SALES_PERFORMANCE_MAX_DAYS = 93;
const spPeriod = z.object({ kind: z.enum(['DAY', 'WEEK', 'MONTH', 'CUSTOM']).default('MONTH'), day: spDay.optional(), from: spDay.optional(), to: spDay.optional() });
const spPeriodRule = (v: z.infer<typeof spPeriod>, ctx: z.RefinementCtx) => {
  const say = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  if (v.kind !== 'CUSTOM') { if (v.from || v.to) say('Dates from and to are for a custom period only.'); return; }
  if (v.day) say('A custom period has a first and a last day.');
  if (!v.from || !v.to) { say('Choose both dates.'); return; }
  if (v.to < v.from) say('The last day is before the first day.');
  else if ((Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1 > SALES_PERFORMANCE_MAX_DAYS) say(`At most ${SALES_PERFORMANCE_MAX_DAYS} days.`);
};
export const salesPerformanceMineQuerySchema = spPeriod.strict().superRefine(spPeriodRule);
export const salesPerformanceHistoryQuerySchema = z
  .object({ kind: z.enum(['DAY', 'WEEK', 'MONTH']).default('MONTH'), page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(60).default(12) })
  .strict();

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 6: the managers' screen. The filters only narrow what the database lets the caller see.
// ---------------------------------------------------------------------------
export const salesPerformanceOverviewQuerySchema = spPeriod
  .extend({
    departmentId: z.string().uuid('Choose a department from the list.').optional(),
    teamId: z.string().uuid('Choose a team from the list.').optional(),
    role: z.enum(SALES_MOTIVATION_ROLES, { errorMap: () => ({ message: 'Choose a Sales role from the list.' }) }).optional(),
    show: z.enum(['ALL', 'BELOW_TARGET', 'OUTSTANDING', 'EXCELLENT', 'GOOD', 'NEEDS_IMPROVEMENT', 'REQUIRES_ATTENTION', 'NOT_ENOUGH_DATA']).default('ALL'),
    sort: z.enum(['SCORE', 'LOWEST', 'NAME', 'CONVERSIONS', 'REVENUE']).default('SCORE'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict()
  .superRefine(spPeriodRule);
/** A report is calculated again; nobody can send a figure or a score. */
export const salesPerformanceCorrectionSchema = z
  .object({ preview: z.boolean().default(false), reason: z.string().trim().max(500, 'At most 500 characters.').optional() })
  .strict()
  .refine(v => v.preview || (v.reason ?? '').length >= 5, { message: 'Say why the report is corrected (at least 5 characters).', path: ['reason'] });

// ---------------------------------------------------------------------------
// Salary, attendance-based payroll and the Salary Wallet (migration 20270720000200; docs/SALARY_PAYROLL.md)
// ---------------------------------------------------------------------------
const payrollMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, 'Choose a month.');
const payrollTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
const payrollReason = (min = 5, max = 500) => z.string().trim().min(min, 'Give the reason.').max(max, `At most ${max} characters.`);
export const payrollQuerySchema = z
  .object({ month: payrollMonth.optional(), departmentId: uuidSchema.optional(), search: trimmed(120).optional(), export: z.enum(['XLSX', 'CSV']).optional() })
  .strict();
export const payrollMonthQuerySchema = z.object({ month: payrollMonth.optional() }).strict();
export const payrollHistoryQuerySchema = z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }).strict();
export const payrollDaysQuerySchema = z.object({ from: isoDate, to: isoDate }).strict().refine(v => v.from <= v.to, { message: 'The last day is before the first day.', path: ['to'] });
export const payrollSettingsSchema = z
  .object({ enabled: z.boolean(), startMonth: payrollMonth.nullable(), sandwichEnabled: z.boolean(), fullDayOut: payrollTime, morningHalfOut: payrollTime, approvalNote: trimmed(1000).nullable().optional() })
  .strict()
  .refine(v => !v.enabled || !!v.startMonth, { message: 'Choose the first payroll month.', path: ['startMonth'] });
export const payrollSalarySchema = z
  .object({ monthlySalary: money2.refine(n => n <= 99_999_999, 'That amount is too large.'), effectiveFrom: isoDate, reason: trimmed(500).optional(), requestId: uuidSchema })
  .strict();
/** At most 50 people a request: a whole company is sent in batches, so no request runs into the database's time limit. */
export const PAYROLL_BATCH = 50;
export const payrollBatchSchema = z.object({ month: payrollMonth, profileIds: z.array(uuidSchema).min(1, 'Choose the employees.').max(PAYROLL_BATCH) }).strict();
export const payrollAdjustmentSchema = z
  .object({
    month: payrollMonth, category: z.enum(['STATUTORY', 'ALLOWANCE', 'RECOVERY', 'CORRECTION', 'OTHER']),
    amount: z.coerce.number({ invalid_type_error: 'Enter the amount.' }).min(-99_999_999).max(99_999_999).refine(n => n !== 0, 'Enter the amount.').refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, 'Use at most 2 decimal places.'),
    description: z.string().trim().min(5, 'Say what the adjustment is for.').max(300), requestId: uuidSchema
  })
  .strict();
export const payrollDecisionSchema = z.object({ approve: z.boolean(), note: trimmed(500).optional() }).strict();
export const payrollPaymentSchema = z
  .object({ paidOn: isoDate, method: z.enum(['BANK_TRANSFER', 'UPI', 'CHEQUE', 'CASH', 'OTHER']), reference: trimmed(120).optional(), note: trimmed(500).optional(), expectedAmount: z.number().min(0) })
  .strict();
export const payrollReasonSchema = z.object({ reason: payrollReason() }).strict();
export const payrollDayReviewSchema = z
  .object({ day: isoDate, classification: z.enum(['FULL_DAY', 'HALF_DAY', 'UNPAID_ABSENCE', 'STATUTORY_LEAVE']), reason: payrollReason() })
  .strict();
export const payrollCorrectionSchema = z
  .object({ day: isoDate, punchIn: payrollTime, punchOut: payrollTime.nullable(), reason: payrollReason(5, 400) })
  .strict()
  .refine(v => !v.punchOut || v.punchOut > v.punchIn, { message: 'The Punch Out is after the Punch In.', path: ['punchOut'] });
export const payrollSandwichSchema = z.object({ day: isoDate, approve: z.boolean(), reason: payrollReason() }).strict();
export const payrollLastDaySchema = z.object({ day: isoDate.nullable(), reason: payrollReason(3) }).strict();
export const paidLeaveExpirySchema = z.object({ on: z.boolean(), fromMonth: payrollMonth.nullable() }).strict().refine(v => !v.on || !!v.fromMonth, { message: 'Choose the first month whose unused leave expires.', path: ['fromMonth'] });
