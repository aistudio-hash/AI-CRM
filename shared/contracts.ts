/**
 * API contracts shared by the backend (`server/`) and the frontend (`src/`).
 * These are transport shapes (camelCase); database rows are mapped in the
 * repositories.
 */

export const ROLES = ['SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER'] as const;
export type Role = (typeof ROLES)[number];

/** Which side of the department a Department Head leads: a department can have one Sales head and one Support head. */
export const HEAD_DIVISIONS = ['SALES', 'SUPPORT'] as const;
export type HeadDivision = (typeof HEAD_DIVISIONS)[number];
export const HEAD_DIVISION_LABELS: Record<HeadDivision, string> = { SALES: 'Sales', SUPPORT: 'Support' };

export const ACCOUNT_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'REJECTED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** What a Sales team member is: stored next to the team (it never replaces it). Only Telecaller has a dashboard so far. */
export const SALES_SUB_ROLES = ['TELECALLER', 'BUSINESS_ASSOCIATE', 'INFLUENCER', 'VISIT_SALES', 'BUSINESS_PARTNER'] as const;
export type SalesSubRole = (typeof SALES_SUB_ROLES)[number];
export const SALES_SUB_ROLE_LABELS: Record<SalesSubRole, string> = {
  TELECALLER: 'Telecaller',
  BUSINESS_ASSOCIATE: 'Business Associate',
  INFLUENCER: 'Influencer',
  VISIT_SALES: 'Visit Sales',
  BUSINESS_PARTNER: 'Business Partner'
};

/**
 * Who is a Sales Executive and who is a Business Associate. Both are Team Members of a Sales team and both open the same Sales dashboard
 * (the Business Associate dashboard); the only difference is the Sales role on the profile:
 *  - no Sales role set (`salesSubRole` empty)  -> Sales Executive (nothing extra is stored: "no Sales role" IS the Sales Executive);
 *  - `BUSINESS_ASSOCIATE`                      -> Business Associate.
 * The database is unchanged: its rules still read "no Sales role" for a Sales Executive.
 */
export const SALES_EXECUTIVE_LABEL = 'Sales Executive';
export const SALES_ROLE_DEFINITIONS = {
  SALES_EXECUTIVE: {
    label: SALES_EXECUTIVE_LABEL,
    who: 'A Sales Team Member with no special Sales role (the default for everyone added to a Sales team).',
    does: 'Works their own leads from first contact to onboarding: Leads, Potential, Customer onboarding, Part payments, My Customers, follow-ups, field visits, quotations, subscriptions, invoices and the delivery queue.'
  },
  BUSINESS_ASSOCIATE: {
    label: 'Business Associate',
    who: 'A Sales Team Member who has been given the Business Associate role.',
    does: 'Does everything a Sales Executive does, and also takes over the contacts Telecallers hand over (BA Tasks), prepares their quotations, schedules their demos and writes the scope of the project; Business Associate incentives apply.'
  }
} as const;
/** The name of a Sales Team Member's role: Sales Executive when no Sales role is set, otherwise the role's own name. */
export function salesRoleLabel(subRole: SalesSubRole | null | undefined): string {
  return subRole ? SALES_SUB_ROLE_LABELS[subRole] : SALES_EXECUTIVE_LABEL;
}

/** Telecaller: the call status of a contact or a lead (separate from a lead's temperature). */
export const CALL_STATUSES = ['PENDING', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP_REQUIRED', 'NOT_INTERESTED', 'COMPLETED'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const CALL_STATUS_LABELS: Record<CallStatus, string> = {
  PENDING: 'Pending',
  CONTACTED: 'Contacted',
  INTERESTED: 'Interested',
  FOLLOW_UP_REQUIRED: 'Follow-up Required',
  NOT_INTERESTED: 'Not Interested',
  COMPLETED: 'Completed'
};
export const LEAD_TEMPERATURES = ['HOT', 'WARM', 'COLD'] as const;
export type LeadTemperature = (typeof LEAD_TEMPERATURES)[number];

export const TEAM_DIVISIONS = ['SALES', 'SUPPORT', 'GENERAL'] as const;
export type TeamDivision = (typeof TEAM_DIVISIONS)[number];

/**
 * The dashboard a user opens, stored in profiles.default_dashboard and kept in
 * step with role + team division by the database (one value per department role).
 */
export type DefaultDashboard =
  | 'super-admin'
  | 'department-head'
  | 'sales-department-head'
  | 'hr-head'
  | 'sales-lead'
  | 'support-lead'
  | 'accounts-staff'
  | 'team-lead'
  | 'sales-member'
  | 'support-member'
  | 'technical-consultant'
  | 'meta-verifier'
  | 'telecaller'
  | 'business-associate'
  /** An HR Recruiter (a designation of the HR department's staff): opens the recruiter dashboard. */
  | 'hr-recruiter'
  /** AI Studio: the department's Department Head, Team Lead and Team Member each open their own dashboard. */
  | 'ai-studio-head'
  | 'ai-studio-lead'
  | 'ai-studio-member'
  /** International / Reseller (departments flagged unified_sales_support, migration 20270127000100): Sales and Support in one dashboard for each role. */
  | 'unified-head'
  | 'unified-lead'
  | 'unified-member'
  /** A Sales sub-role that has no dashboard of its own yet: 'sales-business-associate', 'sales-influencer', 'sales-visit-sales', 'sales-business-partner'. */
  | `sales-${string}`
  | 'team-member';

export const CUSTOMER_SEGMENTS = ['RETAIL', 'WHOLESALE', 'CORPORATE', 'OTHER'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

export const CUSTOMER_STATUSES = ['ACTIVE', 'INACTIVE', 'PROSPECT'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const NOTIFICATION_PRIORITIES = ['normal', 'urgent', 'announcement'] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];

export interface DepartmentRef {
  id: string;
  slug: string;
  name: string;
}

export interface TeamRef {
  id: string;
  name: string;
  division: TeamDivision;
}

export interface Department extends DepartmentRef {
  description: string;
  category: string | null;
  iconName: string;
  accentColor: string;
  logoUrl: string | null;
  isLocked: boolean;
  /** Set for a department that is the Sales or Support side of another one (Wabatalk = the Support side of D Talk). */
  facetOf: string | null;
  facetDivision: HeadDivision | null;
  /** Sales AND Support in one department (International, Reseller): decided by the database, never by the slug (20270127000100, 20270202000300). */
  unifiedSalesSupport?: boolean;
  createdAt: string;
}

export interface Team extends TeamRef {
  departmentId: string;
  createdAt: string;
}

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  phone: string | null;
  position: string | null;
  role: Role;
  /** Team member of a support team who opens the Technical Consultant dashboard. */
  isTechnicalConsultant: boolean;
  /** Team member of a support team who does the first verification of WhatsApp customers (never also a Technical Consultant). */
  isMetaVerifier?: boolean;
  /** A Department Head who oversees the several departments the Super Admin assigned (a Department Head otherwise: one department). */
  isOperationsHead?: boolean;
  /** Sales role of a Sales team member (Telecaller, Business Associate, ...); null for everybody else. */
  salesSubRole?: SalesSubRole | null;
  /** The Sales job role of a Team Lead or Department Head, in the staff lists only (null: none, and always null for a Team Member, whose job role is
   *  their Sales role). Absent when it was not read: one's own profile, or a database that does not have job roles yet. */
  jobRole?: CrocReportJobRole | null;
  /** The Team Lead a Team Member reports to directly (profiles.manager_id), when one is named. */
  managerId?: string | null;
  /** HR designation of an HR employee: HR Assistant (the existing HR dashboard) or HR Recruiter (the recruiter dashboard); null for everybody else. */
  /** HR_DEPARTMENT: the HR of one business department (e.g. Digitree), placed in that department; HR scope = that department only. */
  hrSubRole?: 'HR_ASSISTANT' | 'HR_RECRUITER' | 'HR_DEPARTMENT' | null;
  /** Sales or Support side of a Department Head (null when not specified or not a Department Head). */
  headDivision?: HeadDivision | null;
  /** Stored default dashboard (resolved by the database from role + team division). */
  defaultDashboard?: DefaultDashboard | null;
  status: AccountStatus;
  statusReason: string | null;
  departmentId: string | null;
  teamId: string | null;
  department: DepartmentRef | null;
  team: TeamRef | null;
  approvedAt: string | null;
  createdAt: string;
}

/** One department a Department Head is authorised to work in, with the functions (Sales / Support) allowed there. */
export interface DepartmentScopeDepartment {
  id: string;
  slug: string;
  name: string;
  iconName: string | null;
  accentColor: string | null;
  /** The department whose people, customers and tickets this entry works on (D Talk for Wabatalk). */
  dataDepartmentId: string;
  dataSlug: string;
  /** The head's own department (the one they are placed in). */
  isHome: boolean;
  /** The functions authorised in this department. Empty for a head with no side set (the whole department). */
  divisions: HeadDivision[];
  /** The head has the whole department here (a head with no side set). */
  wholeDepartment: boolean;
}
/** The departments and functions a Department Head may switch between, and what the database applies to this request. */
export interface MyDepartmentScopes {
  departments: DepartmentScopeDepartment[];
  homeDepartmentId: string | null;
  activeDepartmentId: string | null;
  activeDivision: HeadDivision | null;
}
/** What the Super Admin sees when giving a Department Head more departments / functions. */
export interface OffboardingImpact {
  employee: { id: string; name: string; status: string; role: Role; isMetaVerifier: boolean; isTechnicalConsultant: boolean; department: string | null; team: string | null };
  counts: { customersAsMember: number; customersAsLead: number; customersAsVerifier: number; customersOwned: number; openTasks: number; directReports: number; reportsToReview: number; conversations: number };
  needsInterimHead: boolean;
  candidates: { id: string; name: string; role: string }[];
}
export interface OffboardingResult { status: 'SUSPENDED' | 'REVOKED'; moved: { customers: number; verifications: number; tasks: number; members: number; reports: number }; queued: number }
export interface ReassignmentItem { id: string; kind: 'CUSTOMER_MEMBER' | 'CUSTOMER_LEAD' | 'CUSTOMER_VERIFIER' | 'MEMBER_LEAD' | 'TASK' | 'DEPARTMENT_HEAD'; entityId: string; label: string | null; reason: string | null; createdAt: string; department: string | null; departmentId: string | null; from: string | null }
/** The departments a Meta Verifier verifies for: the home department plus the extras an Operations Head / the Super Admin gave. */
export interface VerifierDepartments {
  isMetaVerifier: boolean;
  home: { id: string; name: string } | null;
  extra: { id: string; name: string }[];
  canEdit: boolean;
  reassigned?: number;
}
export interface DepartmentAccessInfo {
  profileId: string;
  name: string;
  role: Role;
  homeDepartmentId: string | null;
  headDivision: HeadDivision | null;
  grants: { departmentId: string; division: HeadDivision }[];
  departments: { id: string; slug: string; name: string; hasSales: boolean; hasSupport: boolean; supportDepartment?: string | null; salesDepartment?: string | null }[];
  /** Set by a whole-matrix save: how many pairs were added / removed. */
  added?: number;
  removed?: number;
}

/** A Department Head who works in a department (their own or authorised), with every department and function they work in. */
export interface DepartmentHeadAccess {
  profile: Profile;
  access: { departmentId: string; department: string; division: HeadDivision | null }[];
}

export interface ProfileSummary {
  id: string;
  fullName: string;
  email?: string;
}

export interface Customer {
  id: string;
  ownerId: string;
  owner: ProfileSummary | null;
  teamId: string;
  departmentId: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  segment: CustomerSegment;
  status: CustomerStatus;
  notes: string | null;
  lastOrderDate: string | null;
  lastOrderAmount: number | null;
  totalSpent: number;
  orderCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerActivity {
  id: string;
  customerId: string;
  actorId: string | null;
  /** Who did it, when the caller may see that person (absent from older servers). */
  actorName?: string | null;
  type: string;
  note: string | null;
  occurredAt: string;
}

export interface ApprovalRequest {
  id: string;
  requestType: 'USER_REGISTRATION';
  status: ApprovalStatus;
  subject: Pick<Profile, 'id' | 'email' | 'fullName' | 'status' | 'role'> | null;
  departmentId: string | null;
  teamId: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  priority: NotificationPriority;
  entityType: string | null;
  entityId: string | null;
  actorId: string | null;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  departmentId: string | null;
  teamId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/** One row of the security and audit log viewer (read-only). */
export type AuditOutcome = 'SUCCESS' | 'FAILURE' | 'DENIED';
export interface AuditLocation {
  country: string | null;
  region: string | null;
  city: string | null;
  /** About 1 km: rounded when stored. */
  latitude: number | null;
  longitude: number | null;
  source: 'PLATFORM_IP' | 'IP_PROVIDER' | 'BROWSER_PERMISSION';
  accuracy: 'COUNTRY' | 'REGION' | 'CITY' | 'DEVICE';
}

export interface AuditEvent {
  id: number;
  at: string;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: AuditOutcome;
  actorId: string | null;
  /** Who did it, as it was when it happened (kept even if the person is removed later). */
  actor: string | null;
  actorRole: string | null;
  departmentId: string | null;
  department: string | null;
  /** The API request that caused it (the same id is in the server log). */
  requestId: string | null;
  /** The address the request came from, as the hosting platform reported it. Super Admin only (null for everyone else). */
  ip: string | null;
  /**
   * Where a sign-in came from. Super Admin only; null when it was not recorded (older events, or the platform / lookup could not tell).
   * A place found from an address is the network's location, approximately: never the person's exact position.
   */
  location: AuditLocation | null;
  /** Safe details only: secrets are removed before an event is stored. */
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Dashboards (figures are worked out by the database from the real records; the screens add nothing of their own)
// ---------------------------------------------------------------------------
export interface LifecycleCounts {
  total: number;
  leads: number;
  potential: number;
  onboarding: number;
  customers: number;
  lost: number;
}
export interface TicketCounts {
  open: number;
  escalated: number;
  unassigned: number;
  pastSla: number;
}
export interface DashboardAlert {
  key: string;
  severity: 'high' | 'medium' | 'low';
  count: number;
  title: string;
  hint: string;
}
export interface DashboardActivity {
  at: string;
  type: string;
  note: string;
  customerId: string;
  customer: string;
  department?: string | null;
  actor: string | null;
}
export interface CompanyDepartmentRow {
  id: string;
  name: string;
  slug: string;
  locked: boolean;
  generatesRevenue: boolean;
  staff: number;
  leads: number;
  potential: number;
  onboarding: number;
  customers: number;
  lost: number;
  records: number;
  /** (onboarding + customers) / (records - lost), as a percentage; null when there is nothing to divide. */
  conversionPct: number | null;
  income: number;
  incomeThisMonth: number;
  expenses: number;
  expensesPending: number;
  outstanding: number;
  openTickets: number;
  pastSla: number;
}
/** Super Admin only: the whole company in one response. */
export interface CompanyOverview {
  generatedAt: string;
  customers: LifecycleCounts;
  money: {
    incomeThisMonth: number;
    incomeLastMonth: number;
    incomeTotal: number;
    expensesThisMonth: number;
    expensesLastMonth: number;
    expensesTotal: number;
    expensesPending: number;
    pendingConfirmations: number;
    pendingConfirmationsAmount: number;
    unverifiedPayments: number;
    unverifiedPaymentsAmount: number;
    outstandingBalance: number;
    customersWithBalance: number;
  };
  invoices: { count: number; total: number; paid: number; paidAmount: number; pending: number; pendingAmount: number; overdue: number; overdueAmount: number };
  onboarding: {
    inProgress: number;
    withConsultant: number;
    byStage: Record<'SALES_CONSULTATION' | 'COLLECT_REQUIREMENTS' | 'SETUP' | 'APPROVAL' | 'HANDOVER' | 'COMPLETED', number>;
    itemsTotal: number;
    itemsSaved: number;
    itemsVerified: number;
    itemsRejected: number;
    stalled: number;
  };
  tickets: TicketCounts;
  departments: CompanyDepartmentRow[];
  trend: { month: string; income: number; expenses: number; net: number }[];
  alerts: DashboardAlert[];
  recentActivity: DashboardActivity[];
}

// --- Super Admin Overview by department (dashboard_overview_departments) ---
export interface OverviewAbsentEmployee {
  id: string;
  name: string;
  position: string | null;
  /** Approved leave covers the day. */
  onLeave: boolean;
  leaveType: 'FULL_DAY' | 'HALF_DAY' | null;
}
export interface OverviewDepartmentAttendance {
  /** Null for active staff without a department. */
  departmentId: string | null;
  name: string;
  slug: string | null;
  staff: number;
  present: number;
  absentCount: number;
  absent: OverviewAbsentEmployee[];
}
export interface OverviewDepartmentPerformance {
  departmentId: string;
  name: string;
  slug: string;
  /** All verified income attributed to the department: the Accounts "Department Income" figure. */
  departmentIncome: number;
  departmentIncomeCount: number;
  /** Verified income paid in the period (Accounts' figure for the same dates). */
  income: number;
  incomeCount: number;
  /** The department's share of expenses dated in the period. */
  expenses: number;
  expenseCount: number;
  /** Customers whose onboarding was completed in the period. */
  onboarded: number;
  /** Completed plan purchases and renewals in the period, and their amount. */
  recharges: number;
  rechargeAmount: number;
}
export interface OverviewDepartments {
  attendanceDate: string;
  attendance: OverviewDepartmentAttendance[];
  period: { from: string; to: string };
  performance: OverviewDepartmentPerformance[];
  generatedAt: string;
}
export interface ScopeMemberRow {
  id: string;
  name: string;
  role: Role;
  team: string;
  teamId: string;
  leads: number;
  potential: number;
  onboarding: number;
  customers: number;
  records: number;
  followUpsOverdue: number;
  openTasks: number;
  overdueTasks: number;
  lastActivityAt: string | null;
}
/** What a Team Lead, a Department Head (or the Super Admin for one department) is responsible for. Scoped by row-level security. */
export interface ScopeOverview {
  generatedAt: string;
  scope: { role: Role; departmentId: string | null; teamId: string | null };
  customers: LifecycleCounts;
  pipeline: { followUpsOverdue: number; followUpsToday: number; leadsWithoutFollowUp: number; newLeadsThisWeek: number; wonThisMonth: number };
  money: { pendingConfirmations: number; unverifiedPayments: number; outstandingBalance: number; customersWithBalance: number; verifiedReceived: number };
  onboarding: { inProgress: number; waitingForDepartmentHead: number; waitingForTeamLead: number; withTeamMember: number; itemsTotal: number; itemsVerified: number; stalled: number };
  tickets: TicketCounts;
  tasks: { open: number; overdue: number; blocked: number; completedThisWeek: number };
  members: ScopeMemberRow[];
  teams: { id: string; name: string; division: TeamDivision; members: number; records: number; leads: number; onboarding: number; customers: number }[];
  recentActivity: DashboardActivity[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CustomerSummary {
  total: number;
  active: number;
  inactive: number;
  prospect: number;
  newThisMonth: number;
  newLastMonth: number;
  bySegment: Partial<Record<CustomerSegment, number>>;
}

export interface ImportResult {
  imported: number;
  skipped: { index: number; reason: string }[];
}

/** Registration form options (public). */
export interface RegistrationDepartment extends DepartmentRef {
  teams: TeamRef[];
}

// ---------------------------------------------------------------------------
// Response envelope
// ---------------------------------------------------------------------------
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'ACCOUNT_INACTIVE',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'CONFLICT',
  'METHOD_NOT_ALLOWED',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL'
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

export type ApiResponse<T> = { success: true; data: T } | { success: false; error: ApiErrorBody };

// ---------------------------------------------------------------------------
// Sales pipeline: Lead → Potential → Onboarding (one customer record)
// ---------------------------------------------------------------------------
export const LIFECYCLE_STAGES = ['LEAD', 'POTENTIAL', 'ONBOARDING', 'CUSTOMER', 'LOST'] as const;
export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number];

export const PIPELINE_STAGES = ['LEAD', 'POTENTIAL', 'ONBOARDING'] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Lead tags (migration 20270305000100): every lead has one tag, which counts as one lead status (its stage). */
export const LEAD_TAG_COLOURS = ['slate', 'blue', 'indigo', 'violet', 'green', 'amber', 'orange', 'red'] as const;
export type LeadTagColour = (typeof LEAD_TAG_COLOURS)[number];
export interface LeadTag {
  id: string;
  label: string;
  colour: LeadTagColour;
  /** The lead status the tag counts as. */
  stage: LeadStatus;
  scope: 'COMPANY' | 'DEPARTMENTS';
  departmentIds: string[];
  retired: boolean;
  /** The basic tag of its stage: company-wide, keeps its stage, never retired. */
  seed: boolean;
  leadCount: number;
  canManage: boolean;
}

export const PAYMENT_FILTERS = ['AWAITING', 'PART_PAID', 'OVERDUE', 'PAID'] as const;
export type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export const ONBOARDING_FILTERS = ['RETURNED', 'COLLECTING', 'WAITING_ON_CLIENT', 'READY_FOR_HANDOVER', 'GET_STARTED'] as const;
export type OnboardingFilter = (typeof ONBOARDING_FILTERS)[number];

export const PAYMENT_METHODS = ['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const ONBOARDING_STAGES = ['SALES_CONSULTATION', 'COLLECT_REQUIREMENTS', 'SETUP', 'APPROVAL', 'HANDOVER', 'COMPLETED'] as const;
export type OnboardingStage = (typeof ONBOARDING_STAGES)[number];

export interface ServiceCatalogItem {
  code: string;
  name: string;
  category: string;
  /** What onboarding collects for this service (labels only, in checklist order). */
  requirements?: ServiceRequirement[];
}
export interface ServiceRequirement {
  label: string;
  kind: ChecklistKind;
  optional: boolean;
  /** Shown only after another answer (e.g. Meta Ads: only when creatives are required). */
  conditional: boolean;
}

export interface PipelineCustomer {
  id: string;
  lifecycleStage: LifecycleStage;
  leadStatus: LeadStatus;
  /** The lead's tag (migration 20270308000100; it counts as `leadStatus`). Absent from servers before tags. */
  leadTagId?: string | null;
  name: string;
  company: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  city: string | null;
  address: string | null;
  businessCategory: string | null;
  leadSource: string | null;
  notes: string | null;
  /** Only on one lead's details, not in the lists; absent from a database without 20270711000100. */
  alternatePhone?: string | null;
  website?: string | null;
  state?: string | null;
  nextFollowUpAt: string | null;
  expectedBudget: number | null;
  dealAmount: number | null;
  /** Money recorded (pending + verified). */
  amountReceived: number;
  /** Money Accounts has verified. Only this counts as received. */
  amountVerified: number;
  paymentStatus: PaymentStatus;
  paymentWorkflow: PaymentWorkflow;
  paymentDueDate: string | null;
  services: string[];
  owner: ProfileSummary | null;
  /** Who added the lead (stays when the lead is reassigned). */
  createdBy: ProfileSummary | null;
  ownerId: string;
  teamId: string;
  departmentId: string;
  /** The department's name; only on one customer's details, not in the lists. */
  departmentName?: string | null;
  stageChangedAt: string;
  createdAt: string;
  updatedAt: string;
  onboarding: CustomerOnboarding | null;
}

/** Where a verified customer is in the hand-over: consultant → Department Head → Team Lead → Team Member. */
export const HANDOVER_STAGES = ['CONSULTANT', 'DEPARTMENT_HEAD', 'TEAM_LEAD', 'TEAM_MEMBER'] as const;
export type HandoverStage = (typeof HANDOVER_STAGES)[number];

export interface HandoverInfo {
  stage: HandoverStage;
  /** Who verified the customer: the Meta Verifier or the Technical Consultant. */
  route?: 'META' | 'TECHNICAL';
  toDepartmentHeadAt: string | null;
  sentBy: string | null;
  teamLead: { id: string; fullName: string } | null;
  passedToTeamLeadAt: string | null;
  teamMember: { id: string; fullName: string } | null;
  assignedToMemberAt: string | null;
  note: string | null;
  /** The Technical Consultant's separate consultation task for this customer (only for people who may see follow-ups). */
  followUp?: { status: 'AWAITING_CONFIGURATION' | 'SCHEDULED' | 'DUE' | 'DONE' | 'CANCELLED'; dueAt: string | null; assignedTo: string | null } | null;
  /** The client's panel login (the password is never stored or returned). */
  clientAccount: { email: string; createdAt: string } | null;
}

/** One customer in the Accounts confirmation queue: business details and the amount to confirm. */
export interface AccountsConfirmation {
  id: string;
  code: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  segment: string;
  notes: string | null;
  department: string | null;
  salesperson: string | null;
  services: string[];
  dealAmount: number | null;
  amountReceived: number;
  balance: number;
  paymentMethod: string | null;
  paymentDueDate: string | null;
  sentAt: string;
  sentBy: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  note: string | null;
  sentToConsultantAt: string | null;
}

export interface CustomerOnboarding {
  stage: OnboardingStage;
  /** The Technical Consultant pressed "Send for onboarding" (before that the customer is in their Customers panel). */
  consultantStartedAt: string | null;
  /** Contract received (set by the Technical Consultant). */
  contractSigned: boolean;
  /** Add-on services: a catalog service (code) or one typed by hand. */
  addons: { code?: string; name: string }[];
  /** Yes / No: does the customer need add-on services? null = not answered yet. */
  addonsRequired: boolean | null;
  /** "Send to Add-ons" pressed: the customer is in the Add-ons Services section. */
  addonsSubmittedAt: string | null;
  addonsSubmittedBy: string | null;
  addonsSubmittedByName: string | null;
  /** Add-on document checklist progress (same states as the main checklist). */
  addonItemsTotal: number;
  addonItemsSaved: number;
  addonItemsVerified: number;
  addonItemsRejected: number;
  /** The latest add-on request's status (Draft -> Accounts verification -> invoice -> payment -> documents); null when none. */
  addonRequestStatus: AddonRequestStatus | null;
  /** Sales sent the customer to Accounts to confirm the amount. */
  sentToAccountsAt: string | null;
  /** Accounts confirmed the amount; the customer then goes to the Technical Consultant. */
  accountsConfirmedAt: string | null;
  paymentMethod: PaymentMethod | null;
  /** A part or full payment has been verified by Accounts. */
  paymentVerified: boolean;
  /** Documents verified + verified payment + through Accounts (calculated by the database). */
  getStarted: boolean;
  startedAt: string;
  /** Older records only: a date typed by hand (nobody is asked for it any more). */
  targetHandoverDate: string | null;
  /** When the customer was handed over to the Meta Verifier / Technical Consultant: written by the database at the moment of the handover. */
  forwardedToSupportAt: string | null;
  /** The first handover, kept for good (the one above is cleared when the verifier sends the customer back). */
  firstHandedOverAt?: string | null;
  /** Set when the Technical Consultant sent it back for re-verification. */
  returnedAt: string | null;
  returnNote: string | null;
  /** Who sent it back (the verifier's name, kept with the send-back because Sales cannot read that profile). */
  returnedByName?: string | null;
  mandatorySaved: number;
  itemsTotal: number;
  itemsSaved: number;
  itemsVerified: number;
  itemsRejected: number;
  /** Items the Technical Consultant fills in (e.g. WABA ID). */
  consultantItemsTotal: number;
  consultantItemsDone: number;
  handoverStage: HandoverStage;
  /** Which verification the customer went through: the Meta Verifier or the Technical Consultant. */
  verificationRoute?: 'META' | 'TECHNICAL' | null;
  teamLeadId: string | null;
  teamMemberId: string | null;
  toDepartmentHeadAt: string | null;
  passedToTeamLeadAt: string | null;
  assignedToMemberAt: string | null;
}

export interface DocumentType {
  code: string;
  label: string;
  description: string;
  isMandatory: boolean;
  allowedMimeTypes: string[];
  maxSizeBytes: number;
}

export type DocumentStatus = 'PENDING' | 'UPLOADED' | 'SUPERSEDED' | 'FAILED';

export interface CustomerDocument {
  id: string;
  customerId: string;
  documentType: string;
  version: number | null;
  status: DocumentStatus;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number | null;
  uploadedBy: ProfileSummary | null;
  uploadedAt: string | null;
  createdAt: string;
  /** Set for the PDF of an uploaded invoice. */
  invoiceId?: string | null;
}

export const CHECKLIST_KINDS = ['DETAILS', 'FILE', 'YES_NO', 'APPROVAL', 'ACCESS', 'AMOUNT', 'CHOICE'] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];
export type ChecklistSection = 'BUSINESS_BASICS' | 'SERVICE' | 'MANDATORY_DOCUMENTS';
export type ChecklistEntryStatus = 'SAVED' | 'VERIFIED' | 'REJECTED';

/** One thing to collect during onboarding, with what was collected so far. */
export interface ChecklistItem {
  code: string;
  section: ChecklistSection;
  label: string;
  hint: string;
  kind: ChecklistKind;
  options: string[] | null;
  /** Who fills the item in: sales, or the Technical Consultant (e.g. WABA ID). */
  filledBy: 'SALES' | 'CONSULTANT';
  /** Optional items never block sending; they count once filled in. */
  optional: boolean;
  /** Service the item is listed under (first sold service that needs it). */
  serviceCode: string | null;
  services: string[];
  allowedMimeTypes: string[] | null;
  maxSizeBytes: number | null;
  entry: {
    status: ChecklistEntryStatus;
    value: string | null;
    documentId: string | null;
    savedBy: string | null;
    savedAt: string;
    reviewedBy: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
  } | null;
}

export const REVIEW_FILTERS = ['TO_REVIEW', 'NEEDS_FIX', 'VERIFIED', 'AWAITING_DOCUMENTS', 'WAITING_ON_SALES'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];
/** `newCustomers`: customers still in the consultant's Customers panel (not yet sent for onboarding). */
export type ReviewCounts = Record<'all' | ReviewFilter | 'newCustomers' | 'addons', number>;

/** One consultation note written by the Technical Consultant. */
export interface ConsultantNote {
  id: string;
  body: string;
  serviceCode: string | null;
  author: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
  /** The caller wrote it and may still edit it. */
  canEdit: boolean;
}

export const AUTOMATIONS = ['EMAIL', 'WHATSAPP', 'AI_CALLING'] as const;
export type AutomationCode = (typeof AUTOMATIONS)[number];
export interface AutomationStatus {
  code: AutomationCode;
  /** A Google Sheet webhook is configured on the server. */
  connected: boolean;
  lastRun: { status: 'PENDING' | 'SENT' | 'FAILED'; triggeredAt: string; triggeredBy: string | null; detail: string | null } | null;
}

/** Onboarding emails / WhatsApp sent from the CRM (Wabastore, WhatsApp API + Blue Tick). */
export type ClientStage = 'WEBSITE_PENDING' | 'UNDER_REVIEW' | 'META_VERIFICATION' | 'COMPLETED';
/** The steps above plus the one-off "your mini website is ready" message. */
export type MessageStage = ClientStage | 'WEBSITE_READY' | 'ACCOUNT_CREATED';
export interface ClientMessage {
  id: string;
  channel: 'EMAIL' | 'WHATSAPP';
  stage: MessageStage;
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED';
  detail: string | null;
  attempts: number;
  recipient: string | null;
  createdAt: string;
  sentAt: string | null;
  nextAttemptAt: string;
}
export interface ClientMessages {
  /** Null: this customer is not automated, or has not reached the Technical Consultant yet. */
  stage: ClientStage | null;
  stageChangedAt: string | null;
  automated: boolean;
  /** off: nothing is processed; dry_run: prepared but not sent; live: sent. */
  mode: 'off' | 'dry_run' | 'live';
  testMode: boolean;
  /** Which senders are set up on the server (live mode only sends through these). */
  emailReady: boolean;
  whatsappReady: boolean;
  messages: ClientMessage[];
}

/** Where Sales' next send goes (decided by the database from the services ordered) and whether anybody is there to receive it. */
export interface OnboardingHandoffInfo {
  route: 'META' | 'TECHNICAL';
  recipient: 'Meta Verifier' | 'Technical Consultant';
  recipientAvailable: boolean;
}

export interface PipelineCustomerDetail extends PipelineCustomer {
  documents: CustomerDocument[];
  documentTypes: DocumentType[];
  activities: CustomerActivity[];
  /** Conversations with the customer, newest first (the first one is the "Last conversation"). */
  conversations: Conversation[];
  checklist: ChecklistItem[];
  handover: HandoverInfo | null;
  /** AI Website client onboarding details (migration 20270113000200); null when none were recorded (or the database is not updated yet). */
  aiWebsiteOnboarding?: AiWebsiteOnboarding | null;
}

// ---- AI Website client onboarding (migration 20270113000200): one record per lead, kept through every stage ----
export interface AiWebsiteOnboarding {
  customerId: string;
  clientName: string;
  mobile: string;
  email: string | null;
  businessName: string;
  onGoogleMaps: boolean;
  googleMapsLink: string | null;
  city: string;
  businessType: string;
  businessTypeOther: string | null;
  createdAt: string;
  updatedAt: string;
  /** Who saved it last (returned by the save; not read back with the lead). */
  updatedBy: { id: string; name: string } | null;
}

/** Leads tabs beyond the status ones: with Accounts for payment confirmation / returned by Accounts. */
export type LeadAccountsFilter = 'WITH_ACCOUNTS' | 'RETURNED';

/** One person of a sub-department with the leads they added / own (Super Admin Team Performance). */
export interface DivisionMemberStats {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  status: AccountStatus;
  teamId: string;
  teamName: string;
  leadsAdded: number;
  owned: number;
  leads: number;
  new: number;
  contacted: number;
  interested: number;
  readyToBuy: number;
  potential: number;
  onboarding: number;
  customers: number;
  followUpsOverdue: number;
  followUpsToday: number;
  noFollowUp: number;
  lastLeadAt: string | null;
}

export interface DivisionLeadsOverview {
  teamIds: string[];
  members: DivisionMemberStats[];
  totals: {
    members: number;
    leadsAdded: number;
    leads: number;
    potential: number;
    onboarding: number;
    customers: number;
    followUpsOverdue: number;
    followUpsToday: number;
    noFollowUp: number;
  };
  /** Same keys as PipelineCounts.leads, only for the sub-department's teams. */
  leads: PipelineCounts['leads'];
  /**
   * Same keys as PipelineCounts.potential / .onboarding and the part-payments count, only for the
   * sub-department's teams. Optional: a database that has not had the latest migration omits them.
   */
  potential?: PipelineCounts['potential'];
  onboarding?: PipelineCounts['onboarding'];
  partPayments?: number;
}

/** One person of a Support sub-department (Super Admin Team Performance). */
export interface DivisionSupportMember {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  status: AccountStatus;
  teamId: string;
  teamName: string;
  customersAdded: number;
  customersOwned: number;
  ticketsAssigned: number;
  ticketsOpen: number;
  ticketsInProgress: number;
  ticketsWaiting: number;
  ticketsEscalated: number;
  ticketsResolved: number;
  tasksPending: number;
  tasksDone: number;
  lastCustomerAt: string | null;
}

export interface DivisionSupportOverview {
  teamIds: string[];
  members: DivisionSupportMember[];
  totals: {
    members: number;
    customers: number;
    customersActive: number;
    tickets: number;
    open: number;
    inProgress: number;
    waiting: number;
    escalated: number;
    resolved: number;
    unassigned: number;
    tasksPending: number;
    tasksDone: number;
  };
}

export interface PipelineCounts {
  leads: Record<'all' | LeadStatus | LeadAccountsFilter, number>;
  potential: Record<'all' | PaymentFilter, number>;
  onboarding: Record<'all' | OnboardingFilter, number>;
  /** Customers with a verified part payment and a balance still to collect. */
  partPayments: number;
  mandatoryDocuments: number;
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------
export interface Conversation {
  id: string;
  note: string;
  /** LEAD_NOTE: the note typed when the lead was created. */
  source: 'MANUAL' | 'LEAD_NOTE';
  occurredAt: string;
  editedAt: string | null;
  author: { id: string; fullName: string } | null;
  canEdit: boolean;
}

// ---------------------------------------------------------------------------
// Payments (Sales → Accounts), kept separate from onboarding status
// ---------------------------------------------------------------------------
export const PAYMENT_STATUSES = ['NO_PAYMENT', 'PENDING_VERIFICATION', 'PARTIALLY_PAID', 'FULLY_PAID'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_WORKFLOWS = ['NONE', 'PENDING_PAYMENT_CONFIRMATION', 'RETURNED_FROM_ACCOUNTS', 'PAYMENT_CONFIRMED'] as const;
export type PaymentWorkflow = (typeof PAYMENT_WORKFLOWS)[number];
export const PAYMENT_TYPES = ['PART', 'FULL'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];
export type LedgerPaymentStatus = 'PENDING' | 'VERIFIED' | 'REJECTED' | 'REVERSED';
export const FOLLOWUP_OUTCOMES = ['CONTACTED', 'AWAITING_PAYMENT', 'NO_RESPONSE', 'OTHER'] as const;
export type FollowUpOutcome = (typeof FOLLOWUP_OUTCOMES)[number];
export type FollowUpStatus = 'FOLLOW_UP_REQUIRED' | 'CONTACTED' | 'AWAITING_PAYMENT' | 'FULLY_PAID';

export interface LedgerPayment {
  id: string;
  type: PaymentType;
  /** The money received, GST included (a payment never carries GST of its own). */
  amount: number;
  /** Older payments only: the GST split that was recorded on the payment before GST became the order's. */
  taxableAmount?: number | null;
  gstRate?: number | null;
  gstAmount?: number | null;
  method: PaymentMethod | null;
  reference: string | null;
  paidAt: string;
  status: LedgerPaymentStatus;
  /** ACCOUNTS: recorded by Accounts · SALES: recorded by Sales (pending until verified) · LEGACY: from before payments were tracked one by one. */
  source: 'ACCOUNTS' | 'SALES' | 'LEGACY';
  note: string | null;
  statusReason: string | null;
  recordedBy: string | null;
  recordedAt: string;
  verifiedBy: string | null;
  verifiedAt: string | null;
  /** The paid invoice made for this payment (Accounts only; null while there is none). */
  invoice?: { id: string; number: string; paid: boolean } | null;
}

/** What happened to the paid invoice of a payment right after it was recorded / verified (or when Accounts asked for it). */
/** The billing details a payment's invoice would use, and which of them the customer record lacks (Accounts adds those with the click). */
export interface PaymentInvoiceBilling {
  customer: { name?: string | null; businessName?: string | null; address?: string | null; contactPerson?: string | null; contactNumber?: string | null; gstin?: string | null; stateCode?: string | null; state?: string | null };
  taxTreatment: TaxTreatmentName | null;
  missing: ('address' | 'state')[];
}

export interface PaymentInvoiceOutcome {
  /** CREATED: made now. EXISTS: it was made before. FAILED: the payment stands, the invoice could not be made (see message). */
  status: 'CREATED' | 'EXISTS' | 'FAILED';
  /** The payment the invoice is (or was to be) made for. */
  paymentId?: string;
  invoiceId?: string;
  number?: string;
  /** PDF / e-mail / WhatsApp, one line each. */
  steps?: InvoiceStep[];
  message?: string | null;
}

export interface PaymentFollowUp {
  id: string;
  outcome: FollowUpOutcome;
  note: string;
  contactedAt: string;
  nextFollowUpAt: string | null;
  author: string | null;
}

export interface PaymentRequestSummary {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'RETURNED';
  agreedAmount: number;
  salesNote: string | null;
  requestedAt: string;
  requestedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
}

/** Everything about one customer's money. `followUps` is null unless the caller is in Accounts. */
export interface PaymentOverview {
  customerId: string;
  workflow: PaymentWorkflow;
  /** The total payable, GST included. */
  dealAmount: number | null;
  agreedAmount?: number | null;
  taxBasis?: AgreementTaxBasis;
  /** The GST of the order, chosen once by Accounts (never per payment). `applies` is false when the agreed amount already includes GST. */
  orderGst?: OrderGst;
  order?: OrderSummary | null;
  recorded: number;
  verified: number;
  pending: number;
  balance: number;
  paymentStatus: PaymentStatus;
  accountsOwner: { id: string; fullName: string } | null;
  payments: LedgerPayment[];
  request: PaymentRequestSummary | null;
  followUps: PaymentFollowUp[] | null;
  isAccounts: boolean;
  /** Set on the answer to "record payment" / "verify payment": the paid invoice of that payment. */
  paymentInvoice?: PaymentInvoiceOutcome;
}

/** One Sales submission in the Accounts queue. */
export interface PaymentRequestItem {
  requestId: string;
  id: string;
  code: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  city: string | null;
  notes: string | null;
  salesperson: string | null;
  services: string[];
  lastConversation: { note: string; at: string } | null;
  status: 'PENDING' | 'CONFIRMED' | 'RETURNED';
  agreedAmount: number;
  /** The total payable including GST (equal to agreedAmount unless the agreement excludes GST). */
  payableAmount?: number;
  taxBasis?: AgreementTaxBasis;
  salesNote: string | null;
  sentAt: string;
  sentBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  amountVerified: number;
  amountRecorded: number;
  balance: number;
  paymentStatus: PaymentStatus;
  stage: LifecycleStage;
  /** Who sent it: the Sales or the Support team (the person is `sentBy`). */
  sentFrom: 'SALES' | 'SUPPORT' | 'GENERAL' | null;
  /** The journey the services follow (see CustomerJourneyInfo). */
  journey: JourneyKind;
  clientLogin: ClientLoginStatus;
}

export interface AccountsPaymentCounts {
  requestsPending: number;
  onboardingPending: number;
  paymentsToVerify: number;
  partPaymentsActive: number;
  followUpsDue: number;
}

/** A customer with a verified part payment (Sales: Part payments · Accounts: pending-balance follow-ups). */
export interface PartPaymentItem {
  id: string;
  code: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  stage: LifecycleStage;
  onboarding: { stage: OnboardingStage; state: string; getStarted: boolean; paymentVerified: boolean } | null;
  services: string[];
  dealAmount: number | null;
  amountVerified: number;
  pendingAmount: number;
  balance: number;
  paymentStatus: PaymentStatus;
  lastPaymentAt: string | null;
  lastPaymentAmount: number | null;
  verifiedPayments: number;
  verifiedBy: string | null;
  salesperson: { id: string; fullName: string } | null;
  accountsOwner: { id: string; fullName: string } | null;
  /** Accounts only. */
  followUp: { status: FollowUpStatus; lastAt: string | null; nextAt: string | null; count: number } | null;
}

export type PartPaymentStatusFilter = 'PARTIAL' | 'PAID' | 'RETURNED' | 'ALL';

/** A page of part-payment customers plus the people available in the Salesperson / Accountant filters. */
export interface PartPaymentsPage extends Paginated<PartPaymentItem> {
  salespeople: { id: string; fullName: string }[];
  accountants: { id: string; fullName: string }[];
}

/** What is still missing before a customer can enter Get Started (calculated by the database; shown by the UI). */
export function getStartedBlockers(o: Pick<CustomerOnboarding, 'itemsTotal' | 'itemsSaved' | 'itemsVerified' | 'paymentVerified' | 'accountsConfirmedAt' | 'returnedAt'>): (
  | 'DOCUMENTS_MISSING'
  | 'DOCUMENTS_UNVERIFIED'
  | 'PAYMENT_UNVERIFIED'
  | 'WITH_CONSULTANT_FIX'
)[] {
  const out: ReturnType<typeof getStartedBlockers> = [];
  if (o.itemsSaved < o.itemsTotal) out.push('DOCUMENTS_MISSING');
  else if (o.itemsVerified < o.itemsTotal) out.push('DOCUMENTS_UNVERIFIED');
  if (!o.paymentVerified || !o.accountsConfirmedAt) out.push('PAYMENT_UNVERIFIED');
  if (o.returnedAt) out.push('WITH_CONSULTANT_FIX');
  return out;
}

export interface InboundLead {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  channel: string | null;
  receivedAt: string;
}

/** Returned when an upload starts: the browser PUTs the file to this one path only. */
export interface DocumentUploadTicket {
  document: CustomerDocument;
  bucket: string;
  path: string;
  /** Where the file is going. R2 = Cloudflare R2 (presigned PUT in `upload`), SUPABASE = Supabase Storage (`token`). */
  provider: 'R2' | 'SUPABASE';
  /** Supabase Storage signed-upload token (empty for R2). */
  token: string;
  /** R2: PUT the file body to `upload.url` with `upload.headers`. */
  upload?: { url: string; headers: Record<string, string> };
}

export interface DocumentUrl {
  url: string;
  expiresInSeconds: number;
  fileName: string;
}

// ---------------------------------------------------------------------------
// Accounts finance (real records only: verified payments and department_expenses)
// ---------------------------------------------------------------------------
export interface FinanceSummary {
  income: number;
  incomeCount: number;
  expenses: number;
  expensesPaid: number;
  expensesPending: number;
  expenseCount: number;
  /** income - expenses */
  net: number;
  /** (20270421000100) income = verified payments + manual income; Other is part of the company totals */
  verifiedIncome?: number;
  verifiedCount?: number;
  manualIncome?: number;
  manualCount?: number;
  otherIncome?: number;
  otherExpenses?: number;
}

/** One department's earnings and expenses (Account Dashboard, Department Income). The last row is Other (20270421000100). */
export interface DepartmentFinance {
  /** null for Other (a financial classification, not a department) */
  departmentId: string | null;
  name: string;
  slug: string;
  income: number;
  incomeCount: number;
  expenses: number;
  expenseCount: number;
  expensesPending: number;
  isOther?: boolean;
  verifiedIncome?: number;
  verifiedCount?: number;
  manualIncome?: number;
  manualCount?: number;
  /** manual income entered on the Sales / Support side */
  manualSales?: number;
  manualSupport?: number;
  net?: number;
  /** Other only: the typed names of its income */
  categories?: { name: string; amount: number; count: number }[];
}

/** (20270504000100) One department and side (Sales / Support; UNCLASSIFIED when a record has no division set): income, expenses and net */
export interface DivisionSummaryRow {
  departmentId: string;
  department: string;
  slug: string;
  division: 'SALES' | 'SUPPORT' | 'UNCLASSIFIED';
  income: number;
  incomeCount: number;
  expense: number;
  expenseCount: number;
  net: number;
}
export interface DivisionSummary { rows: DivisionSummaryRow[] }

export interface IncomeRow {
  id: string;
  paidAt: string;
  amount: number;
  type: PaymentType;
  method: PaymentMethod | null;
  reference: string | null;
  customerId: string;
  customerCode: string;
  customer: string;
  contact: string;
  departmentId: string | null;
  department: string | null;
  verifiedBy: string | null;
}
export interface IncomePage extends Paginated<IncomeRow> {
  /** Total of every verified payment matching the filters (not only this page). */
  sum: number;
}

export type ExpenseStatus = 'PAID' | 'PENDING';
export type ExpenseSource = 'MANUAL' | 'GOOGLE_SHEET' | 'IMPORT';
export interface ExpenseRow {
  id: string;
  date: string;
  description: string;
  /** null = company-wide */
  departmentId: string | null;
  /** The department's name, or the names of the departments it is split across. */
  department: string | null;
  /** Who bears how much; empty = company-wide. The amounts add up to `amount`. */
  allocations: { departmentId: string; department: string; amount: number }[];
  /** When the list is filtered by one department: that department's own part. */
  allocatedToFilter: number | null;
  category: string;
  amount: number;
  status: ExpenseStatus;
  notes: string | null;
  source: ExpenseSource;
  createdBy: string | null;
  canChange: boolean;
  /** booked to Other, no department (20270421000100; absent before it) */
  isOther?: boolean;
}
export interface ExpensesPage extends Paginated<ExpenseRow> {
  sum: number;
  pending: number;
  categories: string[];
}

export interface FinanceTrend {
  months: { month: string; income: number; expenses: number; net: number }[];
  expenseCategories: { category: string; amount: number }[];
  firstRecordAt: string | null;
}

// ---------------------------------------------------------------------------
// Add-on requests (Technical Consultant -> Accounts verification) and invoices (Accounts only)
// ---------------------------------------------------------------------------
export const ADDON_REQUEST_STATUSES = [
  'DRAFT',
  'PENDING_VERIFICATION',
  'CHANGES_REQUESTED',
  'REJECTED',
  'APPROVED',
  'INVOICE_GENERATED',
  'PAYMENT_CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED'
] as const;
export type AddonRequestStatus = (typeof ADDON_REQUEST_STATUSES)[number];

/** One priced line: a catalogue service (serviceCode) or one typed by hand. Totals are computed by the database. */
export interface PricedLine {
  id?: string;
  serviceCode?: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  taxPercent: number;
  tax?: number;
  lineTotal?: number;
}

/** MANUAL: older invoices; SERVICE / ADDON: issued by Accounts; UPLOADED: an existing invoice PDF uploaded by Accounts. */
export type InvoiceKind = 'MANUAL' | 'SERVICE' | 'ADDON' | 'UPLOADED' | 'GENERATED';

/** The one limit for an uploaded invoice PDF (the database and the storage bucket enforce the same). */
export const INVOICE_PDF_MAX_BYTES = 512000;
export const INVOICE_PDF_MAX_LABEL = '500 KB';
/** Customer documents (KYC, logos, photos, scripts, lists...): at most 2 MB each. Invoice PDFs keep their own, smaller limit. */
export const CUSTOMER_DOCUMENT_MAX_BYTES = 2097152;
export const CUSTOMER_DOCUMENT_MAX_LABEL = '2 MB';

export interface InvoiceFileVersion {
  documentId: string;
  fileName: string;
  sizeBytes: number | null;
  uploadedAt: string | null;
  uploadedBy: string | null;
  version: number;
}
/** The current PDF of an uploaded invoice. Older versions are listed for Accounts only. */
export interface InvoiceFile extends InvoiceFileVersion {
  mimeType: string;
  versionCount: number;
  versions: InvoiceFileVersion[];
}
export interface Invoice {
  id: string;
  number: string;
  kind: InvoiceKind;
  customerId: string | null;
  customer: string;
  contact: string;
  customerCode: string | null;
  department: string | null;
  issueDate: string | null;
  dueDate: string | null;
  subtotal: number | null;
  discount: number;
  tax: number;
  /** Null for an uploaded invoice whose total was not entered. */
  total: number | null;
  status: 'Paid' | 'Pending' | 'Overdue' | 'Cancelled';
  paidAt: string | null;
  items: PricedLine[];
  note: string | null;
  /** Payment, order or service reference entered with an uploaded invoice. */
  reference: string | null;
  file: InvoiceFile | null;
  /** Only for a generated invoice (kind GENERATED): the issued snapshot and the state of its two documents. */
  generated?: GeneratedInvoice | null;
  addonRequestId: string | null;
  issuedBy: string | null;
  issuedAt: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Generated invoices (Accounts invoice builder): issue -> unpaid PDF + e-mail -> confirm payment -> paid PDF + e-mail
// ---------------------------------------------------------------------------
/** Hard limit for every generated PDF: strictly smaller than this many bytes. */
export const INVOICE_GENERATED_PDF_LIMIT_BYTES = 500000;
export const INVOICE_PURPOSES = ['SERVICES', 'ADDON', 'ADDITIONAL'] as const;
export type InvoicePurpose = (typeof INVOICE_PURPOSES)[number];
export const INVOICE_STAGES = ['UNPAID', 'PAID'] as const;
export type InvoiceStage = (typeof INVOICE_STAGES)[number];
export const TAX_TREATMENTS = ['INTRA_STATE', 'INTER_STATE'] as const;
export type TaxTreatmentName = (typeof TAX_TREATMENTS)[number];
export type InvoicePdfStatus = 'NOT_DUE' | 'PENDING' | 'STORED' | 'FAILED';
export type InvoiceEmailStatus = 'NOT_DUE' | 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'NOT_SENT';

export interface GeneratedInvoiceLine {
  position: number;
  serviceCode: string | null;
  particulars: string;
  hsnSac: string;
  taxRate: number;
  /** Text, so values such as "1 Year", "30K Msg" and "1 Nos" are kept as typed. */
  quantity: string;
  baseAmount: number;
  gstAmount: number;
  totalAmount: number;
}
export interface GeneratedTaxGroup {
  rate: number;
  base: number;
  gst: number;
  cgst: number;
  sgst: number;
  igst: number;
}
export interface GeneratedInvoiceCustomer {
  name: string;
  businessName: string | null;
  address: string;
  contactPerson: string | null;
  contactNumber: string | null;
  gstin: string | null;
  state: string;
  stateCode: string;
}
export interface GeneratedInvoiceTotals {
  subtotal: number;
  cgstRate: number | null;
  cgstAmount: number;
  sgstRate: number | null;
  sgstAmount: number;
  igstRate: number | null;
  igstAmount: number;
  totalGst: number;
  total: number;
  inWords: string;
  breakdown: GeneratedTaxGroup[];
}
/** What happened to one document (the unpaid or the paid invoice) and to its e-mail. Never carries a storage reference. */
export interface GeneratedInvoiceStageState {
  pdfStatus: InvoicePdfStatus;
  pdfError: string | null;
  sizeBytes: number | null;
  storedAt: string | null;
  emailStatus: InvoiceEmailStatus;
  emailTo: string | null;
  emailSentAt: string | null;
  emailError: string | null;
  emailAttempts: number;
  /** Another run is working on this stage right now. */
  busy: boolean;
}
export type InvoicePaymentState = 'UNPAID' | 'PARTIALLY_PAID' | 'FULLY_PAID';
/** Whether the amount Sales agreed already has GST in it (INCLUSIVE) or GST is added on top of it (EXCLUSIVE). */
export type AgreementTaxBasis = 'INCLUSIVE' | 'EXCLUSIVE';
/**
 * The whole agreed order in one place, worked out by the database: what was agreed, the GST, what is payable, what is confirmed and
 * what is left. Every screen, the PDF and the e-mail read these same figures; none of them works the balance out itself.
 */
export interface OrderGst {
  applies: boolean;
  rate?: number | null;
  selected?: boolean;
  /** An older order (GST recorded on payments or invoices, or none): never recalculated by itself. */
  legacy?: boolean;
  agreedAmount?: number | null;
  locked?: boolean;
  lockReason?: string | null;
  setAt?: string | null;
  setBy?: string | null;
  rates?: { rate: number; label: string }[];
}
export interface OrderInvoiceAllocation {
  id: string;
  number: string;
  taxable: number;
  gst: number;
  total: number;
  /** Confirmed money applied to this invoice. */
  allocated: number;
  balance: number;
  state: InvoicePaymentState;
}
export interface OrderSummary {
  basis: AgreementTaxBasis;
  /** The GST rate of the order (null until Accounts chooses it, or when the agreement includes GST). */
  gstRate?: number | null;
  gstSelected?: boolean;
  /** True while the amount payable is not known because Accounts has not chosen the GST rate yet. */
  gstRequired?: boolean;
  /** Whole-rupee rounding of the payable (payable minus the exact amount with GST). */
  roundOff?: number | null;
  /** Each invoice of the order with the confirmed money applied to it (first issued, first paid). */
  invoices?: OrderInvoiceAllocation[];
  /** What Sales agreed, as agreed (before GST when the basis is EXCLUSIVE). */
  agreedAmount: number | null;
  /** The agreed amount before GST (null when the agreement is GST inclusive and no split is known). */
  taxableTotal: number | null;
  gstTotal: number | null;
  /** The total the customer pays, GST included. */
  totalPayable: number;
  /** Verified payments only: pending and rejected payments are never counted. */
  confirmed: number;
  pending: number;
  /** totalPayable - confirmed: what the customer still owes for the whole order. */
  balance: number;
  state: InvoicePaymentState;
  invoicedTaxable: number;
  invoicedGst: number;
  invoicedTotal: number;
  /** Always false now: no GST is estimated for the part not invoiced yet (Accounts decides it when it makes the invoice). */
  estimated: boolean;
}
export interface InvoicePaymentSummary {
  total: number;
  /** Confirmed (verified) payments applied to this invoice. Pending or rejected payments are never counted. */
  confirmed: number;
  balance: number;
  state: InvoicePaymentState;
  /** Recorded but not yet verified: shown apart, not counted. */
  pending: number;
  /** Where this invoice's payments are recorded: the customer's payment ledger, the add-on's payments, or the invoice itself. */
  ledger: 'CUSTOMER' | 'ADDON' | 'INVOICE';
  payments: { amount: number; method: PaymentMethod | null; reference: string | null; paidAt: string }[];
  /** The whole order this invoice belongs to (agreed services only); null for an additional invoice or an add-on. */
  order?: OrderSummary | null;
}

export type InvoiceType = 'GST' | 'NON_GST';
export interface GeneratedInvoice {
  number: string;
  /** GST: numbered GST/26-27/001, titled Tax Invoice. NON_GST: numbered Amuwa/26-27/001. Set by the database from the tax on the invoice. */
  invoiceType: InvoiceType;
  invoiceDate: string;
  orderNumber: string;
  purpose: InvoicePurpose;
  addonRequestId: string | null;
  customer: GeneratedInvoiceCustomer;
  taxTreatment: TaxTreatmentName;
  taxTreatmentOverridden: boolean;
  taxOverrideReason: string | null;
  reverseCharge: boolean;
  terms: string;
  lines: GeneratedInvoiceLine[];
  totals: GeneratedInvoiceTotals;
  lifecycle: 'ISSUED' | 'PAID';
  /** True for an invoice made under the paid-only rule: no unpaid PDF is ever created or e-mailed, only the paid invoice. */
  paidOnly?: boolean;
  /** Set when Accounts cancelled this invoice (made by mistake): it stays on record but no longer counts toward the order. */
  cancelled?: { at: string; by: string | null; reason: string | null } | null;
  /** Total - confirmed payments applied to this invoice. Worked out by the database from the payment records, never typed or sent by the browser. */
  paymentSummary: InvoicePaymentSummary | null;
  payment: { confirmedAt: string; confirmedBy: string | null; method: PaymentMethod | null; reference: string | null; note: string | null; paidOn: string | null } | null;
  unpaid: GeneratedInvoiceStageState;
  paid: GeneratedInvoiceStageState;
}

export type InvoiceFieldSource = 'ONBOARDING' | 'CUSTOMER' | 'ADDRESS' | 'GSTIN' | 'PREVIOUS_INVOICE' | 'NONE';
/** The customer's details and the purchase's billable services, ready for the builder. Every value stays editable. */
export interface InvoicePrefill {
  customerId: string;
  customerCode: string | null;
  purpose: InvoicePurpose;
  addonRequestId: string | null;
  customer: { name: string | null; businessName: string | null; address: string | null; contactPerson: string | null; contactNumber: string | null; gstin: string | null; stateCode: string | null; state: string | null };
  sources: { businessName: InvoiceFieldSource; address: InvoiceFieldSource; contactPerson: InvoiceFieldSource; contactNumber: InvoiceFieldSource; gstin: InvoiceFieldSource; state: InvoiceFieldSource };
  recipientEmail: string | null;
  taxTreatment: TaxTreatmentName | null;
  company: { name: string; stateCode: string; gstin: string };
  suggestedInvoiceNumber: string;
  /** A preview of the next number of each series (nothing is reserved): the number is assigned when the invoice is issued. */
  nextInvoiceNumbers?: { GST: string; NON_GST: string };
  invoiceDate: string;
  orderNumber: string;
  terms: string;
  lines: { serviceCode: string | null; particulars: string; hsnSac: string; taxRate: number | null; quantity: string; baseAmount: number | null }[];
  /** What Sales agreed for all the original services together (a reference only: the price per service is not recorded). */
  dealAmount: number | null;
  /** What the invoices already issued for the agreed services come to (each part payment can have its own invoice). */
  servicesInvoiced: number;
  /** The same, before GST: what an agreement made excluding GST is checked against. */
  servicesInvoicedTaxable?: number;
  /** What Sales agreed (before GST when the basis is EXCLUSIVE) and whether it includes GST. */
  agreedAmount?: number | null;
  agreedTaxBasis?: AgreementTaxBasis;
  order?: OrderSummary | null;
  /** The GST rate Accounts chose for the order; the invoice lines use it (null until chosen, or for an older / GST-inclusive order). */
  orderGstRate?: number | null;
  addonTotal: number | null;
  existingInvoices: { id: string; number: string; kind: InvoiceKind; status: string; total: number | null }[];
  catalog: { code: string; name: string; category: string }[];
  warnings: string[];
}

/** An older agreement (no recorded GST basis) that already has invoices: Accounts confirms each one. */
export interface AgreementReviewItem {
  customerId: string;
  customerCode: string | null;
  customer: string;
  totalPayableOnRecord: number;
  invoicedTaxable: number;
  invoicedTotal: number;
  invoices: number;
  confirmedPayments: number;
  note: string;
}

export type InvoiceStepName = 'ISSUE' | 'PAYMENT' | 'PDF' | 'EMAIL' | 'WHATSAPP';
export interface InvoiceStep {
  step: InvoiceStepName;
  stage: InvoiceStage | null;
  /** DONE: it worked (or was already done). FAILED: retry with "deliver". NOT_SENT: nothing was sent (dry run, no address). BUSY: another run is on it. */
  status: 'DONE' | 'FAILED' | 'NOT_SENT' | 'BUSY';
  message: string | null;
}
/** The result of issuing an invoice, confirming a payment or retrying a stage: the invoice as it stands now and what each step did. */
export interface InvoiceRunResult {
  invoice: Invoice;
  steps: InvoiceStep[];
}
/** The paid invoice by WhatsApp. ACCEPTED means the provider took the request; only DELIVERED / READ (a report from the provider) mean it arrived. */
export type InvoiceWhatsAppStatus = 'PENDING' | 'PROCESSING' | 'DRY_RUN' | 'ACCEPTED' | 'DELIVERED' | 'READ' | 'RETRY' | 'FAILED' | 'SKIPPED';
export interface InvoiceWhatsAppEvent {
  kind: string;
  attempt: number | null;
  code: number | null;
  detail: string | null;
  at: string;
}
export interface InvoiceWhatsAppDispatch {
  id: string;
  invoiceId: string;
  stage: 'PAID';
  /** The number, masked (+91XXXXXX1234). */
  recipient: string;
  status: InvoiceWhatsAppStatus;
  attempts: number;
  nextAttemptAt: string | null;
  detail: string | null;
  trigger: 'MANUAL' | 'AUTO';
  requestedBy: string | null;
  acceptedAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  createdAt: string;
  events: InvoiceWhatsAppEvent[];
}
export interface InvoiceWhatsAppSettings {
  enabled: boolean;
  autoSend: boolean;
  templateName: string | null;
  templateLanguage: string;
  templateApproved: boolean;
  updatedAt: string;
  /** Only the Super Admin and the Accounts Department Head change these. */
  canEdit: boolean;
  /** What the SERVER does with a message right now (set by the server's configuration, not by these switches). */
  delivery?: { mode: 'off' | 'dry_run' | 'live'; provider: 'WABASTORE' | 'BUILDER' | null; ready: boolean; note: string };
}
/** The lead welcome WhatsApp of one lead (sent once, when the lead first reaches a sales person). */
export interface LeadWhatsAppMessage {
  id: string;
  customerId: string;
  leadName: string | null;
  salesPerson: string | null;
  recipient: string | null;
  status: 'PENDING' | 'PROCESSING' | 'DRY_RUN' | 'ACCEPTED' | 'DELIVERED' | 'READ' | 'RETRY' | 'FAILED' | 'SKIPPED';
  attempts: number;
  nextAttemptAt: string | null;
  detail: string | null;
  acceptedAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  createdAt: string;
  events: { kind: string; attempt: number | null; code: number | null; detail: string | null; at: string }[];
}
export type LeadWhatsAppVariable = 'LEAD_NAME' | 'LEAD_COMPANY' | 'SALES_PERSON_NAME' | 'SALES_PERSON_PHONE';
export interface LeadWhatsAppSettings {
  enabled: boolean;
  templateName: string | null;
  templateLanguage: string;
  templateApproved: boolean;
  variables: LeadWhatsAppVariable[];
  updatedAt: string;
  updatedBy: string | null;
  counts: { queued: number; sent: number; failed: number; skipped: number; dryRun: number };
  recent: LeadWhatsAppMessage[];
  /** What the SERVER does with a message right now (its configuration, not these switches). */
  delivery?: { mode: 'off' | 'dry_run' | 'live'; ready: boolean; note: string };
}
export interface InvoiceWhatsAppResult {
  /** false: nothing was requested (automatic request that cannot be made); `reason` says why. */
  requested: boolean;
  replayed: boolean;
  reason: string | null;
  dispatch: InvoiceWhatsAppDispatch | null;
  /** What this server does with it now: off, dry_run (nothing is sent) or live. */
  mode: 'off' | 'dry_run' | 'live';
  note: string | null;
}
export interface InvoicePage extends Paginated<Invoice> {
  sum?: number;
  paid?: number;
}

export interface AddonPayment {
  id: string;
  amount: number;
  method: PaymentMethod | null;
  reference: string | null;
  paidAt: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  note: string | null;
  reason: string | null;
  recordedBy: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export interface AddonRequest {
  id: string;
  customerId: string;
  status: AddonRequestStatus;
  version: number;
  notes: string | null;
  customer: string;
  contact: string;
  customerCode: string | null;
  phone: string | null;
  department: string | null;
  consultant: { id: string; fullName: string } | null;
  salesperson: string | null;
  originalServices: string[];
  originalAmount: number | null;
  onboardingReference: string | null;
  onboardingStartedAt: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  items: PricedLine[];
  submittedAt: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  invoice: Invoice | null;
  payments: AddonPayment[] | null;
  paid: number;
  pendingPayments: number;
  paymentConfirmedAt: string | null;
  paymentConfirmedBy: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documents: { total: number; saved: number; verified: number; rejected: number } | null;
  events: { action: string; note: string | null; at: string; by: string | null }[] | null;
  /** The caller may still change it (draft, or Accounts asked for changes). */
  canEdit?: boolean;
}
export interface AddonRequestPage extends Paginated<AddonRequest> {
  counts: Partial<Record<AddonRequestStatus, number>>;
  consultants: { id: string; fullName: string }[];
}

export interface InvoiceCustomer {
  id: string;
  name: string;
  company: string | null;
  customerCode: string | null;
  department: string | null;
  stage: LifecycleStage;
  dealAmount: number | null;
  amountVerified: number;
  services: { code: string; name: string }[];
  hasServiceInvoice: boolean;
}

// ---------------------------------------------------------------------------
// Client dashboard (the customer's own dashboard)
// ---------------------------------------------------------------------------
export interface ClientProfile {
  customerId: string;
  name: string;
  businessName: string;
  email: string | null;
  phone: string | null;
  segment: string;
  status: string;
  department: string | null;
  loginEmail: string;
  clientSince: string;
  /** True after Accounts gave a temporary password: until the client chooses their own, the dashboard shows only the change-password screen. */
  mustChangePassword?: boolean;
  /** The sign-in's own id (from the server; never sent back by the client). */
  loginId?: string;
}
export type ClientServiceStatus = 'LIVE' | 'SETTING_UP' | 'PAUSED' | 'EXPIRED' | 'CANCELLED';
export interface ClientService {
  code: string;
  name: string;
  category: string;
  description: string | null;
  purchasedAt: string;
  activatedAt: string | null;
  renewsOn: string | null;
  status: ClientServiceStatus;
  plan: string | null;
  /** What the team set up for this service (e.g. WhatsApp API: campaigns sent, message package bought / sent). */
  details?: Record<string, unknown> | null;
  /** The plan bought (from the team's Excel import or entered by the team). */
  planName?: string | null;
  price?: number | null;
  billingCycle?: string | null;
  platform?: string | null;
  panelAccount?: string | null;
  /** The latest package usage (WhatsApp messages, AI Calling minutes, RCS / Voice messages). */
  usage?: ClientServiceUsage | null;
  /** Monthly deliverables, newest month first (at most 6). */
  monthly?: { month: string; metrics: Record<string, unknown> }[];
  campaignCount?: number;
}
/** One step of a purchased service's journey, in words written for the client (no staff, notes or internal records). */
export interface ClientServiceStep {
  key: string;
  label: string;
  state: 'DONE' | 'CURRENT' | 'UPCOMING';
  /** The client-facing state of the step (derived by the database from stored facts, never typed by staff). Older servers omit it. */
  clientState?: ServiceStepClientState;
  /** Who the step waits on. */
  owner?: 'CUSTOMER' | 'TEAM' | 'META';
  description?: string | null;
  /** An optional step (for example an existing Blue Tick check) does not hold the others back and is not counted in the percent. */
  required?: boolean;
  /** When it was reached (done steps that have a date). */
  at: string | null;
  /** What is happening now / what the client may need to do (the current step only). */
  hint: string | null;
}
export type ServiceStepClientState = 'NOT_STARTED' | 'IN_PROGRESS' | 'WAITING_FOR_CUSTOMER' | 'UNDER_REVIEW' | 'ACTION_REQUIRED' | 'COMPLETED' | 'NOT_APPLICABLE';
export type ServiceTrack = 'META' | 'TECHNICAL' | 'DIRECT';
export interface ClientServiceProgress {
  code: string;
  name: string;
  status: ClientServiceStatus;
  steps: ClientServiceStep[];
  /** The key of the current step; null when the service is live. */
  current: string | null;
  headline: string | null;
  /** How this service is onboarded: verified by Meta, by our Technical Consultant, or delivered directly. */
  track?: ServiceTrack;
  /** Applicable required steps only; 100 only when the service is live. */
  percent?: number;
  stepsDone?: number;
  stepsTotal?: number;
  actionRequired?: boolean;
  updatedAt?: string | null;
}
export interface ClientServiceUsage {
  kind: 'WHATSAPP' | 'AI_CALLING' | 'RCS' | 'VOICE';
  metrics: Record<string, unknown>;
  asOf: string | null;
  validUntil: string | null;
}
export interface ClientCampaign {
  id: string;
  serviceCode: string;
  serviceName: string;
  name: string;
  template: string | null;
  sentOn: string | null;
  audienceType: string | null;
  audienceSize: number | null;
  sent: number | null;
  delivered: number | null;
  read: number | null;
  replied: number | null;
  failed: number | null;
  status: string | null;
}

/** Excel import of existing customers (Support). */
export interface CustomerDataImportError {
  sheet: string;
  row: number;
  message: string;
}
export interface CustomerDataImportLogin {
  customerId: string;
  email: string;
  name: string;
  businessName?: string;
  /** CREATED: the login exists; FAILED: see detail. */
  login: 'CREATED' | 'FAILED';
  /** SENT: the client's e-mail went out (their sign-in details when the team chose the password, else the "Set your password" link); NOT_SENT: see detail. */
  mail: 'SENT' | 'NOT_SENT';
  /** TEAM: the password came from the file (hashed by Supabase Auth, e-mailed to the client once, never kept by the CRM); CLIENT: the client sets their own from the e-mail. */
  passwordBy?: 'TEAM' | 'CLIENT';
  detail?: string;
}
export interface CustomerDataImportResult {
  committed: boolean;
  errors: CustomerDataImportError[];
  summary: { added: number; updated: number; services: number; usage: number; campaigns: number; logins: number };
  logins: CustomerDataImportLogin[];
  /** Login e-mails whose "Client Password" in the file was not used because the customer already had a login. */
  passwordsNotUsed?: string[];
}
export type ServiceRequestStatus = 'REQUESTED' | 'IN_REVIEW' | 'IN_ADDON_WORKFLOW' | 'ACTIVATED' | 'REJECTED' | 'CANCELLED';
export interface ClientCatalogService {
  code: string;
  name: string;
  category: string;
  description: string | null;
  startingPrice: number | null;
  priceNote: string | null;
  features: string[];
  owned: boolean;
  request: { id: string; status: ServiceRequestStatus; createdAt: string; decisionNote: string | null } | null;
}
export interface ClientServiceRequest {
  id: string;
  serviceCode: string;
  serviceName: string;
  status: ServiceRequestStatus;
  note: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface MonthlyPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: number;
  features: string[];
  services: { code: string; name: string }[];
}
export interface ClientPlans {
  current: (MonthlyPlan & { customerPlanId: string; startedAt: string; renewsOn: string | null; status: string; paymentStatus: 'PENDING' | 'PAID'; price: number }) | null;
  options: MonthlyPlan[];
  history: { name: string; startedAt: string; endedAt: string | null; status: string; price: number }[];
  request: { id: string; planId: string; planName: string; kind: 'SELECT' | 'UPGRADE' | 'SWITCH'; status: 'REQUESTED' | 'APPROVED'; createdAt: string; decisionNote: string | null } | null;
}
export interface ClientInvoice {
  id: string;
  number: string;
  kind: string;
  issuedAt: string;
  issueDate: string | null;
  dueDate: string | null;
  amount: number | null;
  subtotal: number | null;
  discount: number | null;
  tax: number | null;
  status: 'Paid' | 'Pending';
  paidAt: string | null;
  overdue: boolean;
  related: string;
  items: { name?: string; quantity?: number | string; unitPrice?: number; lineTotal?: number; tax?: number; taxPercent?: number }[];
  hasFile: boolean;
  /** A generated invoice: the paid file is offered only once it is stored; before payment the unpaid file is. */
  generated?: boolean;
  fileKind?: 'PAID' | 'UNPAID' | null;
  /** Paid, but the paid invoice is still being prepared. */
  paidFilePending?: boolean;
  paymentConfirmedAt?: string | null;
  taxSummary?: { cgst: number; sgst: number; igst: number } | null;
  paymentSummary?: InvoicePaymentSummary | null;
}
/** One invoice of an order, with the share of the order's confirmed money that covers it. */
export interface ClientBillingInvoice {
  id: string;
  number: string | null;
  total: number;
  allocated: number;
  balance: number;
  state: 'UNPAID' | 'PARTIALLY_PAID' | 'FULLY_PAID';
  status: 'Paid' | 'Pending';
}
/** What the client owes for one order (the agreed order, or an add-on order): payable - confirmed = balance; pending money never reduces it. */
export interface ClientBillingOrder {
  key: string;
  kind: 'ORDER' | 'ADDON';
  title: string;
  /** Accounts has not yet chosen the GST rate: the payable amount is not final, so no balance is shown. */
  gstPending: boolean;
  gstRate: number | null;
  totalPayable: number;
  confirmed: number;
  /** Recorded by Accounts, waiting for verification. */
  pending: number;
  balance: number;
  state: 'UNPAID' | 'PARTIALLY_PAID' | 'FULLY_PAID';
  invoicedTotal: number;
  /** Part of the payable amount no invoice covers yet. */
  notYetInvoiced: number;
  invoices: ClientBillingInvoice[];
}
export interface ClientBilling {
  orders: ClientBillingOrder[];
  totals: { payable: number; confirmed: number; pending: number; outstanding: number };
}
export type ClientTicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CUSTOMER' | 'ESCALATED' | 'RESOLVED' | 'CLOSED';
export interface ClientTicket {
  id: string;
  ticketNo: string;
  subject: string;
  description: string | null;
  category: string;
  priority: string;
  status: ClientTicketStatus;
  serviceCode: string | null;
  serviceName: string | null;
  resolution: string | null;
  /** The customer's Relationship Manager (the Team Member the ticket is assigned to). */
  relationshipManager: string | null;
  /** True once the ticket was escalated to a Team Lead / Department Head. */
  escalated: boolean;
  handledBy: 'RELATIONSHIP_MANAGER' | 'TEAM_LEAD' | 'DEPARTMENT_HEAD';
  /** Replies and updates the client has not opened yet. */
  unread: number;
  lastReplyAt: string | null;
  /** The latest message of the conversation (internal staff notes are never part of it). */
  lastMessage: { text: string; from: 'CLIENT' | 'STAFF'; at: string } | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}
/** One entry of a ticket conversation: a message, or a system event shown on the timeline. */
export interface ClientTicketMessage {
  id: string;
  at: string;
  kind: 'MESSAGE' | 'EVENT';
  /** MESSAGE: who wrote it. */
  from?: 'CLIENT' | 'STAFF';
  text?: string | null;
  /** Staff name (MESSAGE from STAFF), or the person an event names (ASSIGNED). */
  author?: string | null;
  /** Relationship Manager / Team Lead / Department Head / Support. */
  role?: string | null;
  /** The client's own messages: read by Support. */
  seen?: boolean;
  clientMsgId?: string | null;
  event?: 'CREATED' | 'ASSIGNED' | 'ESCALATED' | 'STATUS' | 'REOPENED' | 'RESOLVED' | 'CLOSED';
  status?: ClientTicketStatus | null;
}
export interface ClientTicketDetail extends ClientTicket {
  messages: ClientTicketMessage[];
  staffReadAt: string | null;
  /** Older shape, kept for compatibility. */
  updates: { id: string; at: string; type: 'CLIENT' | 'SUPPORT' | 'STATUS'; status: ClientTicketStatus | null; message: string | null; author?: string | null }[];
}
export interface ClientNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  entityType: 'invoice' | 'service' | 'plan' | 'ticket' | 'service_request' | 'plan_request' | 'addon' | 'announcement' | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}
/** A notice for the client: an "office closed" day or a new service (what the signed-in client sees right now). */
export interface ClientAnnouncement {
  id: string;
  kind: 'OFFICE_CLOSED' | 'NEW_SERVICE';
  title: string;
  body: string | null;
  serviceCode: string | null;
  serviceName: string | null;
  serviceDescription: string | null;
  /** The day the office is closed (the next one, for a repeating closure). */
  eventDate: string | null;
  eventEnd: string | null;
  daysAway: number | null;
  recurrence: 'NONE' | 'MONTHLY';
  /** Identifies this occurrence, so dismissing one month's notice does not hide next month's. */
  occurrence: string;
  createdAt: string;
}

export interface ClientNotifications {
  unread: number;
  total: number;
  items: ClientNotification[];
}
export interface ClientOverview {
  profile: ClientProfile;
  journey: ClientJourney;
  services: { total: number; live: number; items: ClientService[] };
  plan: ClientPlans['current'];
  invoices: { total: number; pending: number; recent: ClientInvoice[] };
  tickets: { total: number; open: number; recent: ClientTicket[] };
  notifications: { unread: number; recent: ClientNotification[] };
  renewals: { kind: 'SERVICE' | 'PLAN'; name: string; renewsOn: string }[];
}
// ---- Onboarding journey: payment -> login -> Meta verification -> Relationship Manager -> service setup -> completed ----
export const JOURNEY_STAGE_KEYS = ['PAYMENT', 'META_VERIFICATION', 'RELATIONSHIP_MANAGER', 'SERVICE_SETUP', 'COMPLETED'] as const;
export type JourneyStageKey = (typeof JOURNEY_STAGE_KEYS)[number];
export type JourneyStageStatus = 'COMPLETED' | 'IN_PROGRESS' | 'PENDING' | 'ACTION_REQUIRED' | 'REJECTED';
export const META_STATUSES = ['PENDING', 'IN_PROGRESS', 'DOCUMENTS_REQUIRED', 'REJECTED', 'COMPLETED'] as const;
export type MetaStatus = (typeof META_STATUSES)[number];
export type ServiceSetupStatus = 'PENDING' | 'IN_PROGRESS' | 'READY';
/** The dashboard sections the database opens and closes by stage. */
export const CLIENT_SECTIONS = ['overview', 'journey', 'services', 'subscription', 'campaigns', 'explore', 'plans', 'calendar', 'documents', 'invoices', 'tickets', 'chat', 'notifications', 'docs'] as const;
export type ClientSectionKey = (typeof CLIENT_SECTIONS)[number];
export interface JourneyPerson { name: string; position: string | null }
export interface JourneyOutstandingItem { code: string; label: string; status: 'MISSING' | 'REJECTED'; note: string | null }
export interface JourneyServiceStatus {
  code: string;
  name: string;
  category: string;
  status: ServiceSetupStatus;
  /** What this service is waiting for ("Meta verification", "Verification by our team", "Relationship Manager assignment"); null when nothing blocks it. */
  waitingFor: string | null;
  readyAt: string | null;
  note: string | null;
  track?: ServiceTrack;
  headline?: string | null;
  percent?: number;
  actionRequired?: boolean;
  stepsDone?: number;
  stepsTotal?: number;
}
export type JourneyStage =
  | { key: 'PAYMENT'; status: JourneyStageStatus; current: boolean; completedAt: string | null; accountCreatedAt: string | null; accountEmail: string | null }
  | {
      key: 'META_VERIFICATION';
      status: JourneyStageStatus;
      current: boolean;
      required: boolean;
      /** True when a service of the customer is verified by Meta; false when our own team does the verification (the stage is then not called "Meta"). */
      external?: boolean;
      title?: string;
      metaStatus: MetaStatus | 'NOT_REQUIRED';
      startedAt: string | null;
      completedAt: string | null;
      feedback: string | null;
      updatedAt: string | null;
      outstanding: JourneyOutstandingItem[];
      verifier: JourneyPerson | null;
    }
  | { key: 'RELATIONSHIP_MANAGER'; status: JourneyStageStatus; current: boolean; required: boolean; completedAt: string | null; manager: JourneyPerson | null; teamLead: JourneyPerson | null }
  | { key: 'SERVICE_SETUP'; status: JourneyStageStatus; current: boolean; completedAt: string | null; services: JourneyServiceStatus[] }
  | { key: 'COMPLETED'; status: JourneyStageStatus; current: boolean; completedAt: string | null };
export interface ClientSectionAccess { enabled: boolean; reason: string | null }
export interface ClientJourney {
  stage: JourneyStageKey;
  completed: boolean;
  completedAt: string | null;
  /** From the applicable required steps of the purchased services; 100 only when onboarding is complete. */
  progress?: { done: number; total: number; percent: number };
  stages: JourneyStage[];
  chat: { active: ChatChannel; channels: { channel: ChatChannel; label: string; open: boolean; visible: boolean; with: JourneyPerson | null }[] };
  access: Record<ClientSectionKey, ClientSectionAccess>;
}
/** What the team sees of a customer's journey (Meta verification, verifier, Relationship Manager, each service). */
export type ExistingBlueTickStatus = 'NOT_PROVIDED' | 'CUSTOMER_REPORTED' | 'CONFIRMED' | 'COULD_NOT_CONFIRM';
/** A customer who already holds a Blue Tick and bought WhatsApp API only. It never changes the sale, the invoice or the badge. */
export interface ExistingBlueTick {
  applies: boolean;
  status: ExistingBlueTickStatus;
  reference: string | null;
  note: string | null;
  recordedAt: string | null;
  reviewedAt: string | null;
  reviewer: string | null;
  canReview: boolean;
}
export interface MetaOutcomeResult { status: MetaStatus; duplicate: boolean; outcome: 'APPROVED' | 'REJECTED' | 'NEEDS_INFO'; result: 'APPLIED' | 'ALREADY_COMPLETED' }
export interface CustomerJourneyStatus {
  applies: boolean;
  metaRequired: boolean;
  /** A service of the customer is verified by Meta (the verification is Meta's, not only our team's). */
  metaExternal?: boolean;
  existingBlueTick?: ExistingBlueTick | null;
  meta: {
    status: MetaStatus;
    feedback: string | null;
    changedAt: string | null;
    startedAt: string | null;
    completedAt: string | null;
    verifier: { id: string; fullName: string } | null;
    canChange: boolean;
    canAssign: boolean;
    readyToComplete: boolean;
    /** The last status change was made by the database (documents sent, a document sent back, corrected), not by a person. */
    auto?: boolean;
    /** Required documents and details not yet authorized. */
    outstanding?: { code: string; label: string; status: 'MISSING' | 'SAVED' | 'REJECTED' }[];
  };
  relationshipManager: { id: string; fullName: string } | null;
  completedAt: string | null;
  services: {
    code: string; name: string; status: ServiceSetupStatus; note: string | null; updatedAt: string | null; readyAt: string | null; canChange: boolean;
    /** The setup was started by the database (payment, verification and the Relationship Manager done). */
    auto?: boolean;
    track?: ServiceTrack;
    progress?: ClientServiceProgress | null;
  }[];
}
// ---- Subscriptions: duration chosen by Sales, dates confirmed when the panel is activated, expiry calculated by the database ----
export const SUBSCRIPTION_DURATIONS = ['1M', '2M', '3M', '6M', '1Y', '2Y', 'CUSTOM'] as const;
export type SubscriptionDurationCode = (typeof SUBSCRIPTION_DURATIONS)[number];
export const SUBSCRIPTION_DURATION_LABEL: Record<SubscriptionDurationCode, string> = {
  '1M': '1 Month', '2M': '2 Months', '3M': '3 Months', '6M': '6 Months', '1Y': '1 Year', '2Y': '2 Years', CUSTOM: 'Custom'
};
export type SubscriptionStatus = 'NOT_STARTED' | 'ACTIVE' | 'EXPIRED' | 'PAUSED' | 'CANCELLED';
export interface SubscriptionMessages {
  total: number;
  used: number;
  remaining: number;
  percent: number;
  asOf: string | null;
  /** false: no usage figures have been reported yet (the total is the credits Sales entered). */
  reported: boolean;
}
/** One service's subscription as the team sees it. Dates are empty until the panel activation is confirmed. */
export interface SubscriptionInfo {
  service: string;
  serviceName: string;
  category: string;
  plan: string | null;
  amount: number | null;
  panel: string | null;
  durationCode: SubscriptionDurationCode | null;
  durationMonths: number | null;
  durationDays: number | null;
  durationLabel: string | null;
  messageCredits: number | null;
  status: SubscriptionStatus;
  termsComplete: boolean;
  panelCreatedOn: string | null;
  startedOn: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  activatedAt: string | null;
  activatedBy: string | null;
  cycle: number;
  canSetTerms: boolean;
  canActivate: boolean;
  /** What is still missing before the subscription can start (null when nothing). */
  blocker: string | null;
  canCorrect: boolean;
  canRenew: boolean;
  canResendEmail: boolean;
  messages: SubscriptionMessages | null;
  email: { status: string; detail: string | null; sentAt: string | null; attempts: number; recipient: string | null } | null;
}
export interface SubscriptionHistoryItem {
  id: string;
  service: string;
  cycle: number | null;
  action: 'TERMS_SET' | 'ACTIVATED' | 'DATES_CORRECTED' | 'RENEWED' | 'EMAIL_RESENT';
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
  reason: string | null;
  by: string | null;
  at: string;
}
export interface SubscriptionOverview {
  services: SubscriptionInfo[];
  history: SubscriptionHistoryItem[];
  cycles: { service: string; cycle: number; kind: 'INITIAL' | 'RENEWAL'; status: 'ACTIVE' | 'ENDED'; plan: string | null; durationLabel: string | null; startedOn: string; expiresOn: string }[];
  /** The customer's verified payments, for choosing the one that pays for a renewal. */
  payments: { id: string; amount: number; paidAt: string; method: string | null; used: boolean }[];
}
// ---- Subscriptions list of the Sales / Business Associate dashboard (read only) ----
export interface SubscriptionListItem {
  customerId: string;
  customer: string;
  contact: string;
  lifecycleStage: LifecycleStage;
  service: string;
  serviceName: string;
  plan: string | null;
  durationLabel: string | null;
  amount: number | null;
  messageCredits: number | null;
  status: SubscriptionStatus;
  panelCreatedOn: string | null;
  startedOn: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  paymentStatus: string | null;
  hasLogin: boolean;
}
export interface SubscriptionList {
  total: number;
  counts: { all: number; active: number; notStarted: number; expired: number; accountsCreated: number; pendingPayments: number };
  page: number;
  pageSize: number;
  items: SubscriptionListItem[];
}
/** What the client sees under My Subscription. */
export interface ClientSubscription {
  service: string;
  serviceName: string;
  plan: string | null;
  durationLabel: string | null;
  status: SubscriptionStatus;
  panelCreated: boolean;
  panelCreatedOn: string | null;
  startedOn: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  messages: SubscriptionMessages | null;
  messageCredits: number | null;
}
export interface UsageAlertSettings {
  enabled: boolean;
  thresholds: number[];
  canEdit: boolean;
}

/** What happened to the client's login when Accounts confirmed the payment. */
export interface ClientLoginOutcome {
  /** LATER: nothing was made or e-mailed; Accounts creates the login from Client Logins when ready. */
  status: 'CREATED' | 'EXISTS' | 'NOT_CREATED' | 'LATER';
  email?: string;
  mail?: 'SENT' | 'NOT_SENT';
  detail?: string;
}

// ---- Client calendar (what the team did, with insights) and documents the client provides ----
export const CLIENT_ACTIVITY_KINDS = ['CAMPAIGN', 'CALL_CAMPAIGN', 'POST', 'AD', 'SETUP', 'REPORT', 'MEETING', 'OTHER'] as const;
export type ClientActivityKind = (typeof CLIENT_ACTIVITY_KINDS)[number];
export interface ClientMetric {
  label: string;
  value: string;
}
/** One thing on the client's calendar: logged by the team (ACTIVITY) or recorded by the system. */
export interface ClientCalendarEvent {
  id: string;
  source: 'ACTIVITY' | 'SERVICE' | 'INVOICE' | 'TICKET' | 'DOCUMENT';
  /** ACTIVITY: a ClientActivityKind; others: SERVICE_STARTED, SERVICE_ACTIVATED, SERVICE_RENEWAL, INVOICE_ISSUED, INVOICE_PAID, TICKET_RAISED, TICKET_RESOLVED, DOCUMENT_VERIFIED. */
  kind: string;
  /** YYYY-MM-DD (office time). */
  date: string;
  title: string;
  summary?: string | null;
  serviceCode?: string | null;
  serviceName?: string | null;
  metrics: ClientMetric[];
  createdBy?: string | null;
}
/** Staff side: an activity the team logged for a client. */
export interface ClientActivityList {
  hasClientLogin: boolean;
  services: { code: string; name: string }[];
  events: ClientCalendarEvent[];
}
export interface ClientActivityInput {
  serviceCode: string | null;
  date: string;
  kind: ClientActivityKind;
  title: string;
  summary: string | null;
  metrics: ClientMetric[];
}
/** Staff side: the client's campaigns (the client sees them on Campaigns). */
export interface ClientCampaignList {
  hasClientLogin: boolean;
  services: { code: string; name: string }[];
  campaigns: ClientCampaign[];
}
export type ClientCampaignInput = Omit<ClientCampaign, 'id' | 'serviceName'>;
export type ClientDocumentStatus = 'MISSING' | 'SAVED' | 'VERIFIED' | 'REJECTED';
export interface ClientDocumentItem {
  code: string;
  label: string;
  hint: string;
  kind: 'FILE' | 'DETAILS' | 'CHOICE';
  options: string[] | null;
  optional: boolean;
  section: 'BUSINESS_BASICS' | 'SERVICE' | 'MANDATORY_DOCUMENTS';
  sortOrder: number;
  services: { code: string; name: string }[];
  status: ClientDocumentStatus;
  /** FILE: the file name; DETAILS / CHOICE: what was typed. */
  value: string | null;
  documentId: string | null;
  savedAt: string | null;
  byClient: boolean;
  reviewedAt: string | null;
  /** Why the team sent it back (only while REJECTED). */
  reviewNote: string | null;
  /** False once the team verified it. */
  canEdit: boolean;
  allowedMimeTypes: string[] | null;
  maxSizeBytes: number | null;
}
export interface ClientDocuments {
  items: ClientDocumentItem[];
  summary: { total: number; provided: number; verified: number; needed: number };
}
/** Support / Technical Consultant: one thing a client provided, waiting to be verified (or already reviewed). */
export interface ClientDocumentQueueItem {
  customerId: string;
  customer: string;
  contact: string;
  itemCode: string;
  label: string;
  kind: 'FILE' | 'DETAILS' | 'CHOICE';
  status: 'SAVED' | 'VERIFIED' | 'REJECTED';
  value: string | null;
  documentId: string | null;
  fileName: string | null;
  savedAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  reviewedBy: string | null;
  services: string[];
}
export interface ClientDocumentUrl {
  url: string;
  expiresInSeconds: number;
  fileName: string;
}
/** Technical Consultant / Accounts sides of the client workflows. */
export interface ConsultantServiceRequest {
  id: string;
  serviceCode: string;
  serviceName: string;
  status: ServiceRequestStatus;
  note: string | null;
  decisionNote: string | null;
  createdAt: string;
  addonRequestId: string | null;
}
export interface ConsultantOpenServiceRequest {
  id: string;
  customerId: string;
  customer: string;
  contact: string;
  serviceCode: string;
  serviceName: string;
  status: ServiceRequestStatus;
  note: string | null;
  createdAt: string;
}
export interface AccountsPlanRequest {
  id: string;
  customerId: string;
  customer: string;
  planId: string;
  planName: string;
  monthlyPrice: number;
  kind: 'SELECT' | 'UPGRADE' | 'SWITCH';
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'ACTIVATED' | 'CANCELLED';
  note: string | null;
  decisionNote: string | null;
  createdAt: string;
  currentPlan: string | null;
}
export interface AccountsPlans {
  plans: (MonthlyPlan & { isActive: boolean })[];
  requests: AccountsPlanRequest[];
}

// ---------------------------------------------------------------------------
// HR: attendance, personal details, leave
// ---------------------------------------------------------------------------
export interface AttendanceRow {
  id: string;
  profileId: string;
  name: string;
  email: string;
  role: Role;
  designation: string | null;
  departmentName: string | null;
  /** ISO time of the first CRM (RM system) login of the day. */
  rmLoginAt: string | null;
  /** ISO time of the first biometric punch of the day. */
  biometricLoginAt: string | null;
  /** Whole minutes between the two, null while either is missing. */
  diffMinutes: number | null;
  /** More than 15 minutes apart. */
  discrepancy: boolean;
}
export interface AttendanceDay {
  date: string;
  rows: AttendanceRow[];
}
export interface PersonalDetails {
  profileId: string;
  designation: string | null;
  joiningDate: string | null;
  dateOfBirth: string | null;
  bloodGroup: string | null;
  emergencyContact: string | null;
}
export type LeaveStatus = 'PENDING_DEPARTMENT_HEAD' | 'PENDING_HR' | 'APPROVED' | 'REJECTED_BY_DEPARTMENT_HEAD' | 'REJECTED_BY_HR'
  // the multi-level chain (20261225000200)
  | 'PENDING_TEAM_LEAD' | 'PENDING_OPERATIONS_HEAD' | 'REJECTED_BY_TEAM_LEAD' | 'REJECTED_BY_OPERATIONS_HEAD' | 'REVISION_REQUIRED'
  // HR's own leave is approved by the Super Admin (20261228000200)
  | 'PENDING_SUPER_ADMIN' | 'REJECTED_BY_SUPER_ADMIN'
  // AI Studio: the Super Admin (Department Head) and HR decide together after the Team Lead (20270508000200)
  | 'PENDING_DH_HR';
export interface LeaveDecision {
  name: string | null;
  at: string;
  note: string | null;
}
export interface LeaveRequest {
  /** Paid leave (deducted from the balance on final approval; migration 20261231000200). Absent before that migration. */
  paid?: boolean;
  id: string;
  employeeId: string;
  employeeName: string;
  departmentName: string | null;
  leaveType: 'FULL_DAY' | 'HALF_DAY';
  startDate: string;
  endDate: string;
  halfDayShift: 'MORNING' | 'AFTERNOON' | null;
  /** Working days (Sundays excluded); 0.5 for a half day. */
  days: number;
  reason: string;
  status: LeaveStatus;
  createdAt: string;
  departmentHead: LeaveDecision | null;
  hr: LeaveDecision | null;
  /** The multi-level chain (20261225000200); absent on an older database. 1 = Department Head -> HR, 2 = the chain below. */
  workflowVersion?: number;
  stages?: LeaveStage[];
  /** The step waiting now (null once decided). */
  currentStage?: LeaveStage | null;
  /** Who can decide the waiting step (names only). */
  waitingFor?: string[] | null;
  revisionNote?: string | null;
  teamLead?: LeaveDecision | null;
  operationsHead?: LeaveDecision | null;
  /** The Super Admin's decision on HR's own leave (20261228000200). */
  superAdmin?: LeaveDecision | null;
  timeline?: LeaveTimelineEntry[];
  /** The status of the Team Lead, Department Head and HR steps (20270508000200). */
  stageStatus?: Partial<Record<'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'HR', LeaveStepStatus>>;
}
/** A row of the Super Admin's AI Studio Leave Management page. */
export interface AiStudioLeaveRequest extends LeaveRequest {
  designation: string | null;
  /** The signed-in Super Admin can decide a waiting step now. */
  canDecide: boolean;
}
export type LeaveStage = 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'HR' | 'SUPER_ADMIN' | 'DH_HR';
/** One step of a request: NOT_REQUIRED (not in its chain), WAITING (not reached), PENDING, APPROVED, REJECTED, NOT_DECIDED (the request ended first). */
export type LeaveStepStatus = 'NOT_REQUIRED' | 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'NOT_DECIDED';
export interface LeaveTimelineEntry {
  stage: LeaveStage | 'SUBMITTED' | 'RESUBMITTED';
  decision: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  at: string;
  note: string | null;
  by: string | null;
  /** SUPER_ADMIN_EXCEPTION: nobody else could decide this step. */
  onBehalf: string | null;
}
export interface LeaveReview {
  awaiting: LeaveRequest[];
  decided: LeaveRequest[];
  canReviewAsDepartmentHead: boolean;
  canReviewAsHr: boolean;
  /** Anyone who can be a step of somebody's chain (absent on an older database). */
  canReview?: boolean;
}
export interface LeaveMonthEmployee {
  profileId: string;
  halfDays: number;
  leaveDays: number;
  records: { id: string; leaveType: 'FULL_DAY' | 'HALF_DAY'; startDate: string; endDate: string; halfDayShift: string | null; reason: string }[];
}
export interface LeaveMonthlySummary {
  month: string;
  employees: LeaveMonthEmployee[];
}


// ---------------------------------------------------------------------------
// Service journeys, client-login provisioning and delivery departments
// ---------------------------------------------------------------------------
/** TECHNICAL: every service needs the Technical Consultant. DIRECT: none does. MIXED: some do (the customer follows the Technical Consultant journey). NONE: no service yet. */
export type JourneyKind = 'TECHNICAL' | 'DIRECT' | 'MIXED' | 'NONE';
export type ClientLoginStatus = 'NOT_STARTED' | 'PENDING' | 'CREATED' | 'FAILED';
/** Where a customer is, for display. Payment, login, documents and delivery stay separate facts (below); this is only the label. */
export type JourneyStep =
  | 'LEAD' | 'PENDING_PAYMENT' | 'PAYMENT_PARTIAL' | 'PAYMENT_CONFIRMED' | 'LOGIN_PENDING' | 'LOGIN_FAILED' | 'LOGIN_CREATED'
  | 'RETURNED_TO_SALES' | 'DOCUMENTS_PENDING' | 'DOCUMENTS_VERIFIED' | 'PARTLY_SENT_TO_DELIVERY' | 'SENT_TO_DELIVERY'
  | 'TECHNICAL_CONSULTANT' | 'CUSTOMER' | 'LOST';

export interface ServiceJourneySetting {
  code: string;
  name: string;
  category: string;
  isActive: boolean;
  requiresTechnicalConsultant: boolean;
  /** The first verification is done by a Meta Verifier (WhatsApp API, Blue Tick) instead of the Technical Consultant. */
  requiresMetaVerification?: boolean;
  deliveryDepartmentId: string | null;
  deliveryDepartment: string | null;
}

export interface CustomerJourneyInfo {
  customerId: string;
  journey: JourneyKind;
  followsTechnicalConsultant: boolean;
  step: JourneyStep;
  lifecycleStage: LifecycleStage;
  services: {
    code: string;
    name: string;
    category: string;
    requiresTechnicalConsultant: boolean;
    deliveryDepartment: { id: string; name: string } | null;
    sentToDeliveryAt: string | null;
    sentToDeliveryBy: string | null;
  }[];
  referrer: { id: string; name: string; division: 'SALES' | 'SUPPORT' | 'GENERAL' | null; department: string | null } | null;
  payment: { workflow: string; dealAmount: number | null; verified: number; balance: number; status: PaymentStatus };
  clientLogin: { status: ClientLoginStatus; email: string | null; attempts: number; lastError: string | null; updatedAt: string | null; createdAt: string | null; createdBy: string | null };
  documents: { total: number; saved: number; verified: number; rejected: number };
  delivery: { sent: number; total: number; unsentDirect: number; allSent: boolean };
  /** What the signed-in person may do now (the server decides; the screen only offers these). */
  can: { createLogin: boolean; returnToSales: boolean; verifyDocuments: boolean; sendToDelivery: boolean };
}

/** One message of the "account created" pair, as the Accounts queue shows it. */
export interface AccountNotificationState {
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED';
  detail: string | null;
  sentAt: string | null;
  attempts: number;
}
export type ProvisioningFilter = 'ALL' | 'NOT_STARTED' | 'PENDING' | 'FAILED' | 'CREATED';
export type ClientEmailProblem = 'MISSING' | 'INVALID' | 'IN_USE';

/** A customer in the Accounts "Client logins" queue: the login Accounts creates for every service. */
export interface ProvisioningRow {
  customerId: string;
  code: string | null;
  name: string;
  company: string | null;
  /** The e-mail on the customer record - the only one the login is made with. */
  email: string | null;
  emailProblem: ClientEmailProblem | null;
  order: { services: string[]; dealAmount: number | null; verified: number; balance: number; paymentStatus: PaymentStatus | null };
  journey: JourneyKind;
  status: ClientLoginStatus;
  attempts: number;
  lastError: string | null;
  requestedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
  createdBy: string | null;
  loginEmail: string | null;
  /** How the login was made (LINK: set-password link; TEMPORARY: temporary password) and whether the client has since chosen their own. */
  accessMethod?: ClientAccessMethod | null;
  mustChangePassword?: boolean | null;
  passwordChangedAt?: string | null;
  notification: { email: AccountNotificationState | null; whatsapp: AccountNotificationState | null } | null;
  can: { create: boolean; fixEmail: boolean; resend: boolean };
}
export interface ProvisioningQueue extends Paginated<ProvisioningRow> {
  counts: Record<ProvisioningFilter, number>;
}

export interface DeliveryQueueItem {
  id: string;
  code: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  city: string | null;
  address: string | null;
  referredBy: string | null;
  referredFrom: 'SALES' | 'SUPPORT' | 'GENERAL' | null;
  services: { code: string; name: string; sentAt: string; sentBy: string | null; note: string | null; department: string | null }[];
  dealAmount: number | null;
  amountVerified: number;
  balance: number;
  paymentStatus: PaymentStatus;
  clientLogin: boolean;
}


// ---------------------------------------------------------------------------
// Business reports (Accounts / Super Admin): Sales and Support business, from the real payment records
// (migration 20261104000100_business_attribution_reports.sql). Amounts are rupees (GST included, as invoiced).
// ---------------------------------------------------------------------------
export const BUSINESS_DIVISIONS = ['SALES', 'SUPPORT'] as const;
export type BusinessDivision = (typeof BUSINESS_DIVISIONS)[number];
/** UNCLASSIFIED: an additional invoice Accounts has not yet said is a renewal or an add-on; it is credited to neither department. */
export const BUSINESS_TX_TYPES = ['INITIAL_SALE', 'ADDON', 'RENEWAL', 'SUBSCRIPTION', 'UNCLASSIFIED'] as const;
export type BusinessTxType = (typeof BUSINESS_TX_TYPES)[number];
export const BUSINESS_PAY_STATUSES = ['COLLECTED', 'PENDING', 'REFUNDED'] as const;
export type BusinessPayStatus = (typeof BUSINESS_PAY_STATUSES)[number];

export interface BusinessFigures {
  /** Verified payments (money received). */
  collected: number;
  /** Recorded but not yet verified by Accounts. */
  pending: number;
  /** Payments that were reversed. */
  refunded: number;
  /** Number of collected payments. */
  transactions: number;
  customers: number;
  /** Agreed / invoiced amount of the orders in the range. */
  billed: number;
  /** billed - collected for those orders, as of now (never below zero). */
  outstanding: number;
}
export interface BusinessByType extends BusinessFigures {
  type: BusinessTxType;
}
export interface BusinessEmployeeRow extends BusinessFigures {
  /** null: the records do not say who was responsible (listed for manual review). */
  employeeId: string | null;
  name: string;
}
export interface BusinessSection extends BusinessFigures {
  orders: number;
  byType: BusinessByType[];
  employees: BusinessEmployeeRow[];
}
export interface BusinessDepartmentSide {
  collected: number;
  pending: number;
  refunded: number;
  transactions: number;
}
export interface BusinessDepartmentRow {
  departmentId: string | null;
  name: string;
  sales: BusinessDepartmentSide;
  support: BusinessDepartmentSide;
  collected: number;
}
export interface BusinessReport {
  range: { from: string | null; to: string | null };
  filters: { departmentId: string | null; division: BusinessDivision | null; employeeId: string | null; type: BusinessTxType | null; status: BusinessPayStatus | null };
  sections: { sales?: BusinessSection; support?: BusinessSection };
  /** Income by the customer's business unit, split between Sales and Support. */
  departments: BusinessDepartmentRow[];
  unclassified: { collected: number; pending: number; transactions: number };
  organization: { collected: number; pending: number; refunded: number; billed: number; outstanding: number };
  review: { withoutEmployee: number; withoutEmployeeAmount: number; unclassifiedInvoices: number };
}
export interface BusinessTransaction {
  key: string;
  source: 'CUSTOMER_PAYMENT' | 'ADDON_PAYMENT' | 'INVOICE_PAYMENT' | 'PLAN_ACTIVATION';
  type: BusinessTxType;
  division: BusinessDivision | null;
  amount: number;
  status: BusinessPayStatus;
  occurredAt: string;
  customerId: string;
  customerName: string;
  company: string | null;
  customerCode: string | null;
  departmentId: string | null;
  department: string | null;
  service: string | null;
  employeeId: string | null;
  employeeName: string | null;
  reference: string | null;
  method: string | null;
}
export type BusinessTransactionsPage = Paginated<BusinessTransaction>;
export interface BusinessPerson {
  id: string;
  name: string;
  division: string | null;
  department: string | null;
}

export type InvoiceBusinessKind = 'RENEWAL' | 'ADDON' | 'OTHER';
export interface InvoiceBusinessInfo {
  purpose: InvoicePurpose;
  tag: { kind: InvoiceBusinessKind; serviceCode: string | null; invoiceRequestId: string | null; responsibleId: string | null; responsible: string | null; note: string | null } | null;
  /** Payments are verified: only the Super Admin can still change the classification. */
  locked: boolean;
  /** Open invoice requests a Support member made for this customer (link one to credit that member). */
  requests: { id: string; requestedBy: string | null; requestedByName: string | null; fromMonth: string; toMonth: string; note: string | null; createdAt: string }[];
}

/** One order behind the business figures: what was billed, what is collected / pending / outstanding, and its invoices. */
export type BusinessOrderState = 'PAID' | 'PARTLY_PAID' | 'UNPAID';
export interface BusinessOrderInvoice {
  invoiceId: string;
  number: string;
  date: string | null;
  total: number;
  kind: string;
  paid: boolean;
}
export interface BusinessOrder {
  key: string;
  type: 'INITIAL_SALE' | 'ADDON' | 'RENEWAL';
  division: BusinessDivision;
  billedAt: string;
  billed: number;
  collected: number;
  pending: number;
  refunded: number;
  outstanding: number;
  state: BusinessOrderState;
  customerId: string;
  customerName: string;
  company: string | null;
  customerCode: string | null;
  departmentId: string | null;
  department: string | null;
  employeeId: string | null;
  employeeName: string | null;
  invoices: BusinessOrderInvoice[];
}
export type BusinessOrdersPage = Paginated<BusinessOrder>;

// ---------------------------------------------------------------------------
// HR e-mail automation (birthdays, work anniversaries, probation reminders, employment confirmation)
// ---------------------------------------------------------------------------
export type HrEmailKind =
  | 'BIRTHDAY' | 'ANNIVERSARY' | 'PROBATION_REMINDER_EMPLOYEE' | 'PROBATION_REMINDER_HR' | 'PROBATION_OVERDUE_HR'
  | 'CONFIRMATION_EMPLOYEE' | 'CONFIRMATION_HR' | 'REVIEW_FIRST' | 'REVIEW_SECOND' | 'PERFORMANCE_REVIEW_MEETING'
  // intern management (20270320000100)
  | 'INTERNSHIP_ASSIGNED' | 'INTERNSHIP_DUE_SOON' | 'INTERNSHIP_OVERDUE' | 'INTERNSHIP_EXTENDED' | 'INTERNSHIP_COMPLETED'
  // HR's Extend button on Employee Confirmations (20270423000300)
  | 'PROBATION_EXTENDED_EMPLOYEE';
export type HrEmailStatus = 'PENDING' | 'SENDING' | 'RETRY' | 'SENT' | 'FAILED' | 'SKIPPED' | 'DRY_RUN';

export type HrAutomationCode = 'BIRTHDAY' | 'ANNIVERSARY' | 'CONFIRMATION';
export interface HrAutomationCard {
  sent: number;
  failed: number;
  waiting: number;
  last: { status: HrEmailStatus; at: string; error: string | null; employee: string | null } | null;
}
/** Live figures for the three automation cards, with the wording of each e-mail (a sample, rendered by the server). */
export interface HrEmailCards {
  today: string;
  settings: { mode: 'off' | 'dry_run' | 'live'; emailConfigured: boolean; testMode: boolean };
  /** The daily check runs at this time every day (company time zone). */
  runsAt: string;
  birthday: HrAutomationCard & { next: { date: string; names: string[] } | null };
  anniversary: HrAutomationCard & { next: { date: string; names: string[] } | null };
  confirmation: HrAutomationCard & {
    upcoming: { name: string; department: string | null; joiningDate: string; confirmationDate: string; reminderDate: string; reminderSent: boolean }[];
  };
  templates: Record<HrAutomationCode, { label: string; to: string; subject: string; text: string }[]>;
}

export interface HrEmailOverview {
  today: string;
  /** Whether the server sends real e-mail: "off", "dry_run" (nothing leaves the server) or "live". No credentials are ever included. */
  settings: { mode: 'off' | 'dry_run' | 'live'; emailConfigured: boolean; testMode: boolean };
  lastRun: { ranAt: string; day: string; birthdays: number; anniversaries: number; cyclesOpened: number; reminders: number; overdueReminders: number } | null;
  last30Days: Partial<Record<HrEmailStatus, number>>;
  byKind: Partial<Record<HrEmailKind, number>>;
  queue: { pending: number; retrying: number; failed: number };
  confirmations: { pending: number; dueWithin7Days: number; overdue: number };
  upcoming: { kind: 'BIRTHDAY' | 'ANNIVERSARY'; name: string; date: string; years?: number }[];
}
export interface HrEmailItem {
  id: string;
  kind: HrEmailKind;
  employeeName: string | null;
  recipientEmail: string | null;
  recipientName: string | null;
  status: HrEmailStatus;
  attempts: number;
  eventDate: string;
  sendAfter: string;
  sentAt: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string;
  error: string | null;
  createdAt: string;
}
export interface HrEmailHistory { total: number; items: HrEmailItem[] }
export interface HrProbationCycle {
  id: string;
  employeeName: string;
  employeeEmail: string | null;
  employeeCode: string;
  department: string | null;
  joiningDate: string;
  probationEnd: string;
  daysLeft: number;
  /** CONFIRMING: Confirm was clicked, the employee's confirmation e-mail is not sent yet. APPROVED (Confirmed) only once it is sent. */
  status: 'PENDING' | 'CONFIRMING' | 'APPROVED' | 'DISMISSED';
  effectiveDate: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  note: string | null;
  /** Whether the signed-in user may approve / close it (HR lead, the department's HR, the employee's Department Head, Super Admin). */
  canDecide: boolean;
  /** The end date has passed and the confirmation is not completed (an unsent confirmation e-mail keeps it overdue). Older servers omit it. */
  overdue?: boolean;
  overdueRemindedAt?: string | null;
  /** The employee's confirmation e-mail, tracked separately from the confirmation status (null before Confirm). */
  email?: { status: HrEmailStatus; error: string | null; sentAt: string | null; sendAfter: string; attempts: number; nextAttemptAt: string } | null;
  /** Set after Confirm / Retry when the e-mail could not go out now (sending switched off, not configured, a temporary failure). */
  notice?: string;
}
export type HrDataIssue = 'NO_VALID_EMAIL' | 'NO_DATE_OF_BIRTH' | 'NO_JOINING_DATE' | 'JOINING_DATE_IN_THE_FUTURE';
export interface HrEmailDataIssue {
  employeeKey: string;
  name: string;
  department: string | null;
  email: string | null;
  dateOfBirth: string | null;
  joiningDate: string | null;
  issues: HrDataIssue[];
}
// ---- Welcome e-mail of a new employee (HR / Super Admin / Department Head). Never carries a password, a link or a token. ----
export type WelcomeEmailStatus = 'PENDING' | 'PROCESSING' | 'RETRYING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'DRY_RUN';
export interface WelcomeEmailItem {
  id: string;
  employeeId: string;
  employee: string;
  email: string;
  department: string | null;
  designation: string | null;
  /** The account's own status (ACTIVE once approved / created). */
  accountStatus: string;
  emailType: 'WELCOME_LOGIN';
  triggerEvent: 'EMPLOYEE_REQUEST_APPROVED' | 'ACCOUNT_PROVISIONED' | 'MANUAL_RESEND';
  requestId: string | null;
  status: WelcomeEmailStatus;
  attempts: number;
  retryCount: number;
  resendCount: number;
  sentAt: string | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  lastResendAt: string | null;
  /** The employee chose their own password from the e-mailed link. */
  setupCompletedAt: string | null;
  canResend: boolean;
}
export interface WelcomeEmailList { items: WelcomeEmailItem[]; counts: Partial<Record<WelcomeEmailStatus, number>> }

export interface HrEmailRunSummary {
  schedule: { day: string; birthdays: number; anniversaries: number; cyclesOpened: number; reminders: number; overdueReminders: number;
    /** intern management (20270320000100): the due-soon and overdue e-mails planned, when the database has it */
    internships?: Record<string, unknown> | { error: string } | null } | null;
  send: { mode: 'off' | 'dry_run' | 'live'; claimed: number; sent: number; dryRun: number; skipped: number; retrying: number; failed: number; note?: string };
  /** Telecaller weekly performance run (20270312000300), when the database has it */
  telecaller?: Record<string, unknown> | { error: string } | null;
}

// ---------------------------------------------------------------------------
// Chat (client chat and internal employee chat)
// ---------------------------------------------------------------------------
export type ChatKind = 'CLIENT' | 'DIRECT' | 'GROUP';
/** How the signed-in person relates to a conversation. REVIEWER can read but never write. */
export type ChatAccess = 'CLIENT' | 'STAFF' | 'MEMBER' | 'REVIEWER';
export interface ChatPerson {
  name: string;
  position: string | null;
}
export interface ChatMember {
  id: string;
  name: string;
  role: 'ADMIN' | 'MEMBER';
  position: string | null;
  label: string;
  department: string | null;
  me: boolean;
}
/** A client conversation belongs to one channel: the Meta Verifier's (until Meta verification is completed) or the Relationship Manager's. */
export type ChatChannel = 'META' | 'RM';
export interface ChatConversation {
  id: string;
  kind: ChatKind;
  /** Client conversations only. */
  channel?: ChatChannel | null;
  access: ChatAccess;
  canWrite: boolean;
  /** Why nobody can write in this client conversation right now (null when it is live). */
  blockReason?: string | null;
  /** Client conversations: the assigned Meta Verifier (name and position only). */
  verifier?: ChatPerson | null;
  /** Group name, the other person's name, the business (staff view of a client chat) or "Your Amuwa team" (client view). */
  title: string | null;
  /** Staff view of a client chat only. */
  customer: { id: string; name: string; business: string; code: string; hasLogin: boolean } | null;
  /** Client chat: who looks after the customer now. */
  team: { teamMember: ChatPerson | null; teamLead: ChatPerson | null } | null;
  members: ChatMember[] | null;
  isAdmin: boolean;
  /** Client chat: false until a Team Member or Team Lead is assigned (nobody can answer yet). */
  assigned: boolean | null;
  /** Client chat, employees only: who is handling it now (20270129000100). Never sent to the client. */
  handler?: ChatHandler | null;
  lastSeq: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastSenderName: string | null;
  unread: number;
  readSeq: number;
  /** Where the other side has read up to ("seen"): the team for the client, the client for the team, the other person in a direct chat. */
  peerReadSeq: number | null;
  createdAt: string;
}
export interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** Encrypted chats only, set by the browser from inside the encrypted message: the key of the encrypted file (never sent to the server on its own). */
  secretKey?: string;
}
export interface ChatMessage {
  id: string;
  conversationId: string;
  seq: number;
  mine: boolean;
  senderKind: 'CLIENT' | 'STAFF' | 'SYSTEM';
  senderName: string | null;
  /** "Client", "Team Member", "Team Lead" in a client chat. */
  senderLabel: string | null;
  kind: 'TEXT' | 'SYSTEM';
  body: string;
  attachments: ChatAttachment[];
  clientMsgId: string | null;
  createdAt: string;
  replyTo: { id: string; seq: number; senderName: string | null; body: string; deleted?: boolean } | null;
  /** Deleted for everyone: only a tombstone is left (no text, no files, no ciphertext). */
  deleted?: boolean;
  /** End-to-end encrypted (internal chats): `body` is empty and `e2ee` holds what only the recipients' devices can open. */
  encrypted?: boolean;
  /** Who sealed an encrypted message (needed to check it); null for other messages. */
  senderId?: string | null;
  e2ee?: ChatE2eeForViewer | null;
  /** Set by the BROWSER after it opened (or failed to open) an encrypted message. The server never sets it. */
  secure?: ChatSecureState;
  /** Group members this message tags (migration 20270116000300). */
  mentions?: ChatTaggedPerson[];
  /** Reactions with counts, whether I reacted, and who reacted (one per person). */
  reactions?: ChatReaction[];
  /** Set on a send whose message was stored but whose tags were refused (e.g. someone left the group meanwhile). */
  mentionWarning?: string;
}
// ---- Chat: @mentions, reactions, Delete Inbox (migration 20270116000300) ----
export interface ChatTaggedPerson { id: string; name: string; me: boolean }
export interface ChatReaction { emoji: string; count: number; mine: boolean; people: ChatTaggedPerson[] }
export interface ChatReactResult { messageId: string; reactions: ChatReaction[] }
export interface ChatInboxDeleteResult { scope: 'MINE' | 'ALL_INTERNAL'; conversations: number; messages: number; filesRemoved?: number; filesPending?: number }
/** What the server hands to ONE member of an encrypted message: the ciphertext and the key sealed for that member. */
export interface ChatE2eeForViewer {
  v: 1;
  /** Key version of the sender. */
  sv: number;
  iv: string;
  ct: string;
  wrap: ChatE2eeWrap | null;
}
export interface ChatE2eeWrap {
  to: string;
  /** Version of the recipient's key the message key was sealed for. */
  kv: number;
  /** HPKE encapsulated key. */
  enc: string;
  /** The message key, sealed. */
  w: string;
}
/** What the browser made of an encrypted message. */
export type ChatSecureState =
  | { state: 'ok' }
  | { state: 'legacy' }
  | { state: 'failed'; reason: 'locked' | 'no-key' | 'old-key' | 'bad-signature' | 'damaged' | 'unknown-sender' };
export interface ChatMessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
  lastSeq: number;
  /** Messages the screen already has that were deleted for everyone meanwhile (only when asking for newer messages). */
  deletedIds?: string[];
}
export interface ChatKeyStatus {
  hasKey: boolean;
  version: number | null;
  publicKey: string | null;
  fingerprint: string | null;
  hasBackup: boolean;
  /** The key version the stored recovery backup belongs to (older than `version` after a new key was made on a device without the passphrase). */
  backupVersion?: number | null;
}
export interface ChatMemberKey {
  profileId: string;
  name: string;
  keyVersion: number | null;
  publicKey: string | null;
  fingerprint: string | null;
}
export interface ChatPublicKey {
  profileId: string;
  keyVersion: number;
  publicKey: string;
  fingerprint: string;
  retired: boolean;
}
/** The recovery-passphrase-encrypted private key(s). Opaque to the server. */
export interface ChatKeyBackupBlob {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}
export interface ChatKeyBackup {
  version: number;
  blob: ChatKeyBackupBlob;
}
export interface ChatDeleteResult {
  id: string;
  deleted?: boolean;
  hidden?: boolean;
}
export interface ChatClientView {
  conversation: ChatConversation;
  page: ChatMessagePage;
}
export interface ChatDirectoryPerson {
  id: string;
  name: string;
  label: string;
  position: string | null;
  department: string | null;
  team: string | null;
  /** The employee's designation (or position); from migration 20261228000300, absent before it. */
  designation?: string | null;
  departmentId?: string | null;
}
/** Who is handling a client conversation or ticket right now (20270129000100). Information only; the Relationship Manager is never changed by it. */
export interface ChatHandler { id: string; name: string; at: string; active: boolean; me: boolean }
/** A client conversation on the shared Support desk: the department's customers for Support employees covering for a colleague. */
export interface ChatDeskClient extends Omit<ChatMyClient, 'role'> {
  role: ChatMyClient['role'] | 'Support desk';
  rm: { id: string; name: string } | null;
  handler: ChatHandler | null;
  lastSenderName: string | null;
  /** The client wrote last and no employee has answered yet. */
  awaitingReply: boolean;
  shared: true;
}
export interface ChatMyClient {
  customerId: string;
  name: string;
  business: string;
  code: string;
  conversationId: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unread: number;
  hasLogin: boolean;
  channel?: ChatChannel;
  role: 'Relationship Manager' | 'Team Lead' | 'Meta Verifier' | 'Team Member' | 'Support group';
  /** 20261230000500: the client support group's name, when it was named. */
  groupName?: string | null;
}
export interface ChatReviewList {
  total: number;
  items: ChatConversation[];
}
export interface ChatUnreadSummary {
  total: number;
  internal: number;
  clients: number;
  review: number;
}
/** A file on a ticket message. updateId is the message it belongs to (absent while the upload is still a draft). */
export interface TicketAttachment {
  id: string;
  updateId?: string | null;
  name: string;
  mime: string;
  size: number;
  fromClient?: boolean;
}
export interface TicketUploadTicket {
  attachment: TicketAttachment;
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}
export interface ChatUploadTicket {
  attachment: ChatAttachment;
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}

// ---------------------------------------------------------------------------
// Company workflow (Super Admin): the whole company as one diagram, read from the live tables.
// ---------------------------------------------------------------------------
export type WorkflowEndpointKind = 'team' | 'consultants' | 'head' | 'department';
export type WorkflowProcess = 'payment' | 'addon' | 'onboarding' | 'delivery' | 'tickets' | 'tasks' | 'leave';
export interface WorkflowEndpoint {
  kind: WorkflowEndpointKind;
  id: string;
}
export interface WorkflowHandoff {
  key: string;
  process: WorkflowProcess;
  from: WorkflowEndpoint;
  to: WorkflowEndpoint;
  label: string;
  hint: string;
  count: number;
  countLabel: string;
  extra?: Record<string, number>;
}
export interface CompanyWorkflow {
  generatedAt: string;
  accountsDepartmentId: string | null;
  hrDepartmentId: string | null;
  departments: {
    id: string;
    slug: string;
    name: string;
    category: string | null;
    description: string;
    accent: string;
    locked: boolean;
    generatesRevenue: boolean;
    staff: number;
    customers: number;
  }[];
  teams: { id: string; departmentId: string; name: string; division: TeamDivision; leadCount: number; memberCount: number; consultantCount: number; customers: number }[];
  heads: { id: string; name: string; departmentId: string }[];
  people: { id: string; name: string; role: Role; title: string | null; teamId: string; departmentId: string; consultant: boolean }[];
  handoffs: WorkflowHandoff[];
}

// ---------------------------------------------------------------------------
// Department income attribution
// ---------------------------------------------------------------------------
export type RevenueSource = 'ACQUISITION' | 'DEFAULT_SALES' | 'SUPPORT_ADDON' | 'CLIENT_DASHBOARD' | 'SUPPORT_INVOICE' | 'LEGACY' | 'MANUAL' | 'UNRECORDED';
export type ClientPurchaseRule = 'SUPPORT' | 'ACQUISITION' | 'SALES';
/**
 * The same set of figures for any slice. collected = verified payments (gross receipts, GST included); pending = recorded, not verified;
 * refunded = reversed; billed = order value; outstanding = billed - collected per order, never below zero. The Taxable / Gst figures split
 * the same amounts where the order's tax split is known; ...TaxSplitUnknown is the rest.
 */
export interface IncomeFigures {
  collected: number;
  collectedTaxable: number;
  collectedGst: number;
  collectedTaxSplitUnknown: number;
  pending: number;
  refunded: number;
  payments: number;
  billed: number;
  billedTaxable: number;
  billedGst: number;
  billedTaxSplitUnknown: number;
  outstanding: number;
  orders: number;
}
export interface DepartmentIncomeOrder {
  orderKey: string;
  type: BusinessTxType;
  division: BusinessDivision;
  source: RevenueSource;
  departmentId: string | null;
  department: string | null;
  customerId: string;
  customerCode: string | null;
  customer: string;
  services: string | null;
  billed: number;
  taxSplitKnown: boolean;
  billedTaxable: number | null;
  billedGst: number | null;
  collected: number;
  pending: number;
  refunded: number;
  outstanding: number;
  payments: number;
  partPaid: boolean;
  lastPaymentAt: string | null;
  billedAt: string | null;
  referralSource: string | null;
  acquisitionDivision: BusinessDivision | null;
  needsReview: boolean;
  reviewNote: string | null;
}
export interface DepartmentIncomeReport {
  scope: { departmentId: string | null; name: string | null; from: string | null; to: string | null };
  basis: string;
  /** The rule in force for what clients buy in the Client Dashboard. */
  rule: ClientPurchaseRule;
  totals: IncomeFigures;
  byDivision: { sales?: IncomeFigures; support?: IncomeFigures };
  byType: (IncomeFigures & { division: BusinessDivision; type: BusinessTxType })[];
  bySource: (IncomeFigures & { source: RevenueSource })[];
  byService: { service: string; division: BusinessDivision; collected: number; pending: number; refunded: number; payments: number }[];
  highlights: { supportAddOns: IncomeFigures; supportAcquired: IncomeFigures; supportReferrals: IncomeFigures; clientDashboard: IncomeFigures };
  /** Every department with its Sales / Support split (empty for a single department). */
  departments: { departmentId: string; name: string; sales: IncomeFigures; support: IncomeFigures; collected: number; outstanding: number }[];
  orders: DepartmentIncomeOrder[];
  review: { needsReview: number; needsReviewCollected: number; unclassifiedInvoices: number; unrecordedAttribution: number };
}
export interface AttributionReconciliation {
  legacyOrders: number;
  withoutAcquisition: number;
  items: {
    orderKey: string;
    customerId: string;
    customerCode: string | null;
    customer: string;
    division: BusinessDivision;
    source: RevenueSource;
    departmentId: string | null;
    department: string | null;
    note: string | null;
    collected: number;
    acquisitionDivision: BusinessDivision | null;
    ownerDivision: string | null;
  }[];
}

// ---------------------------------------------------------------------------
// Performance Management (Team Lead and Department Head dashboards)
// ---------------------------------------------------------------------------
export type PerformanceScope = 'MEMBER' | 'TEAM' | 'DEPARTMENT';
export type PerformancePeriodKind = 'WEEK' | 'MONTH' | 'CUSTOM';
/** A figure the CRM could not work out is null: the screens show "Insufficient data", never a guess. */
export interface PerformanceMetrics {
  scope: PerformanceScope;
  periodStart: string;
  periodEnd: string;
  today: string;
  tasks: { total: number; completed: number; pending: number; overdue: number; blocked: number };
  completionPct: number | null;
  timing: { onTime: number; late: number; completedUnknownTiming: number; onTimePct: number | null };
  duration: {
    avgActualDays: number | null;
    avgPlannedDays: number | null;
    comparedTasks: number;
    comparedActualDays: number | null;
    comparedPlannedDays: number | null;
    avgDifferenceDays: number | null;
  };
  activity: { updates: number; tasksWithoutUpdates: number };
  workload: { byPriority: { HIGH: number; MEDIUM: number; LOW: number }; peakOpenTasks: number | null };
  trend: { recentWeek: string; recentRate: number; previousWeek: string; previousRate: number; change: number } | null;
  weekly: { weekStart: string; total: number; completed: number; onTime: number; late: number; overdue: number }[];
  taskList: {
    id: string;
    title: string;
    priority: string;
    status: string;
    progress: number;
    assignedOn: string;
    dueDate: string | null;
    completedAt: string | null;
    onTime: boolean | null;
    daysToComplete: number | null;
    plannedDays: number | null;
    daysLate: number | null;
    overdue: boolean;
    updates: number;
  }[];
  delayReasons: { task: string; status: string; note: string; at: string }[];
  limitations: string[];
}
/** The written analysis. Every statement comes from the figures; a missing figure reads "Insufficient data". */
export interface PerformanceNarrative {
  summary: string;
  observations: string[];
  improvementAreas: string[];
  recommendations: string[];
  limitations: string[];
}
export interface PerformanceReport {
  id: string;
  scope: PerformanceScope;
  subjectId: string | null;
  teamId: string | null;
  departmentId: string;
  subjectName: string;
  subjectRole: string | null;
  teamName: string | null;
  departmentName: string | null;
  periodKind: PerformancePeriodKind;
  periodStart: string;
  periodEnd: string;
  metrics: PerformanceMetrics;
  fingerprint: string;
  sourceTaskCount: number;
  narrative: PerformanceNarrative | null;
  narrativeSource: 'AI' | 'RULES' | null;
  aiStatus: 'PENDING' | 'OK' | 'FAILED' | 'NOT_CONFIGURED';
  aiModel: string | null;
  aiError: string | null;
  version: number;
  trigger: 'SCHEDULED' | 'MANUAL';
  generatedBy: string | null;
  generatedAt: string;
  checkedAt: string;
  updatedAt: string;
}
export interface PerformanceReportStub {
  id: string;
  generatedAt: string;
  checkedAt: string;
  narrativeSource: 'AI' | 'RULES' | null;
  aiStatus: PerformanceReport['aiStatus'];
}
export interface PerformanceListEntry {
  scope: PerformanceScope;
  id: string;
  name: string;
  summary: PerformanceMetrics;
  report: PerformanceReportStub | null;
}
export interface PerformancePeople {
  period: { kind: PerformancePeriodKind; start: string; end: string };
  today: string;
  role: string;
  people: (PerformanceListEntry & { role: string; teamId: string | null; teamName: string; position: string | null })[];
  teams: (PerformanceListEntry & { lead: string | null; members: number })[];
  department: PerformanceListEntry | null;
}
export interface PerformanceHistoryEntry {
  version: number;
  generatedAt: string;
  trigger: 'SCHEDULED' | 'MANUAL';
  generatedBy: string | null;
  narrativeSource: 'AI' | 'RULES' | null;
  aiStatus: string | null;
  tasks: PerformanceMetrics['tasks'];
  completionPct: number | null;
  onTimePct: number | null;
  summary: string | null;
}
export interface PerformanceRefreshResult {
  state: 'CREATED' | 'UPDATED' | 'UNCHANGED';
  report: PerformanceReport;
}

// ---------------------------------------------------------------------------
// HR Recruitment Management
// ---------------------------------------------------------------------------
export type RecruitmentConfirmation = 'NOT_STARTED' | 'OFFER_PENDING' | 'OFFERED' | 'CONFIRMED' | 'DECLINED' | 'ON_HOLD';
export type RecruitmentActionKind = 'INTERVIEW' | 'DOCUMENTS' | 'ASSESSMENT' | 'BACKGROUND_CHECK' | 'REFERENCE_CHECK' | 'OTHER';
export type RecruitmentCallOutcome = 'ANSWERED' | 'NO_ANSWER' | 'CALL_BACK' | 'NOT_INTERESTED' | 'WRONG_NUMBER';

/** One row of the candidate table: name, e-mail, position, and the three separate stages Pending / Call / Confirmation. */
export interface RecruitmentCandidate {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  source: string | null;
  notes: string | null;
  positionId: string;
  position: string;
  ownerId: string | null;
  /** The responsible HR employee's key in the HR directory (also set for an employee without a CRM login). */
  ownerKey: string | null;
  owner: string | null;
  createdAt: string;
  updatedAt: string;
  pending: { open: number; overdue: number; nextDue: string | null; items: { id: string; kind: RecruitmentActionKind; title: string; dueDate: string | null; overdue: boolean | null; assignee: string | null }[] };
  call: {
    total: number;
    nextAt: string | null;
    missedScheduled: number;
    last: { outcome: RecruitmentCallOutcome; at: string; followUpDate: string | null; note: string | null } | null;
    followUpOverdue: boolean;
  };
  confirmation: { status: RecruitmentConfirmation; date: string | null; note: string | null };
}
export interface RecruitmentDetail extends RecruitmentCandidate {
  actions: { id: string; kind: RecruitmentActionKind; title: string; dueDate: string | null; status: 'OPEN' | 'DONE' | 'CANCELLED'; note: string | null; doneAt: string | null; assigneeId: string | null; assigneeKey: string | null; assignee: string | null; overdue: boolean; createdAt: string }[];
  calls: { id: string; scheduledAt: string | null; calledAt: string | null; outcome: RecruitmentCallOutcome | null; note: string | null; followUpDate: string | null; madeBy: string | null }[];
  history: { id: string; kind: string; summary: string; actor: string | null; at: string }[];
}
export interface RecruitmentList {
  total: number;
  items: RecruitmentCandidate[];
}
export interface RecruitmentOverview {
  today: string;
  candidates: number;
  withPending: number;
  overdueActions: number;
  upcomingCalls: number;
  overdueFollowUps: number;
  missedCalls: number;
  confirmed: number;
  openPositions: number;
}
export interface RecruitmentAgenda {
  upcomingCalls: { candidateId: string; name: string; position: string | null; at: string; callId: string }[];
  overdueCalls: { candidateId: string; name: string; position: string | null; at: string; callId: string }[];
  overdueFollowUps: { candidateId: string; name: string; position: string | null; followUpDate: string }[];
  overdueActions: { candidateId: string; name: string; actionId: string; title: string; dueDate: string; assignee: string | null }[];
}
/** A position HR added (source POSITION), or a designation found in the employee records that is not a position yet (source EMPLOYEES, id null: it becomes one when chosen). */
export interface RecruitmentPosition {
  id: string | null;
  title: string;
  departmentId: string | null;
  department: string | null;
  isOpen: boolean;
  candidates: number;
  source: 'POSITION' | 'EMPLOYEES';
  employees: number;
}
/** An active HR employee from the HR directory. */
export interface HrRecruiter {
  employeeKey: string;
  profileId: string | null;
  name: string;
  code: string | null;
  designation: string | null;
  hasLogin: boolean;
}

// ---------------------------------------------------------------------------
// HR Training workspace
// ---------------------------------------------------------------------------
export type TrainingStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'INCOMPLETE';
export type TrainingAttendance = 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED';
export interface TrainingOverview {
  today: string;
  employeesEnrolled: number;
  activePrograms: number;
  upcomingPrograms: number;
  completed: number;
  incomplete: number;
  pendingTraining: number;
  pendingReports: number;
}
export interface TrainingDayConfig {
  dayNo: 1 | 2 | 3;
  date: string;
  title: string;
  topics: string[];
  trainerName: string | null;
  trainerId: string | null;
  criteria: { name: string; max: number }[];
  passPercent: number | null;
}
export interface TrainingProgram {
  id: string;
  name: string;
  description: string | null;
  startDate: string;
  endDate: string;
  isCancelled: boolean;
  ownerId: string | null;
  owner: string | null;
  phase: 'UPCOMING' | 'RUNNING' | 'ENDED' | 'CANCELLED';
  enrolled: number;
  byStatus: Partial<Record<TrainingStatus, number>>;
  days: TrainingDayConfig[];
}
export interface TrainingEnrollmentRow {
  id: string;
  programId: string;
  program: string;
  startDate: string;
  endDate: string;
  employeeKey: string;
  employeeName: string;
  employeeCode: string | null;
  department: string | null;
  designation: string | null;
  status: TrainingStatus;
  strengths: string | null;
  improvements: string | null;
  trainerRemarks: string | null;
  consolidated: TrainingConsolidated | null;
  consolidatedAt: string | null;
  days: { dayNo: 1 | 2 | 3; date: string; attendance: TrainingAttendance | null; completed: boolean; reported: boolean; overdue: boolean }[];
}
export interface TrainingProgramDetail extends TrainingProgram {
  enrollments: TrainingEnrollmentRow[];
}
export interface TrainingDayReport {
  dayNo: 1 | 2 | 3;
  attendance: TrainingAttendance | null;
  topicsCompleted: string[];
  tasks: { title: string; done: boolean }[];
  scores: { criterion: string; score: number; max: number }[];
  assessmentTotal: number | null;
  assessmentMax: number | null;
  assessmentResult: 'PASS' | 'FAIL' | 'RECORDED' | null;
  feedback: string | null;
  trainerRemarks: string | null;
  report: string | null;
  completed: boolean;
  reportedAt: string;
  reportedBy: string | null;
}
export interface TrainingConsolidated {
  program: string;
  startDate: string;
  endDate: string;
  status: TrainingStatus;
  daysAttended: number;
  daysCompleted: number;
  assessmentPercent: number | null;
  strengths: string | null;
  improvements: string | null;
  trainerRemarks: string | null;
  missing: string[];
  days: {
    day: number;
    title: string;
    date: string;
    trainer: string | null;
    attendance: TrainingAttendance | null;
    completed: boolean;
    topicsPlanned: number;
    topicsCompleted: number;
    tasksTotal: number;
    tasksDone: number;
    assessmentTotal: number | null;
    assessmentMax: number | null;
    assessmentPercent: number | null;
    assessmentResult: string | null;
    feedback: string | null;
    trainerRemarks: string | null;
    report: string | null;
  }[];
}
export interface TrainingEnrollmentDetail extends TrainingEnrollmentRow {
  programConfig: TrainingProgram;
  canReport: Record<'1' | '2' | '3', boolean>;
  reports: TrainingDayReport[];
  preview: TrainingConsolidated;
}
export interface TrainingRecords {
  total: number;
  items: TrainingEnrollmentRow[];
}
export interface TrainingEmployee {
  employeeKey: string;
  name: string;
  department: string | null;
  code: string | null;
  designation: string | null;
}


// ---------------------------------------------------------------------------
// Telecaller
// ---------------------------------------------------------------------------
export interface TelecallerFocusFollowUp {
  kind: 'CONTACT' | 'LEAD';
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  date: string;
  overdue: boolean;
}
export interface TelecallerHome {
  today: string;
  totalAssigned: number;
  callsPending: number;
  callsCompleted: number;
  totalLeads: number;
  hotLeads: number;
  followUpsDueToday: number;
  followUpsOverdue: number;
  focus: {
    followUps: TelecallerFocusFollowUp[];
    pendingCalls: { id: string; name: string; company: string | null; phone: string; assignedAt: string }[];
  };
}
export interface TelecallerSheet {
  id: string;
  fileName: string;
  note: string | null;
  assignedAt: string;
  hasSourceFile: boolean;
  assignedBy: string | null;
  assignedTo: string | null;
  assigneeId: string;
  total: number;
  pending: number;
  called: number;
  followUps: number;
}
export interface TelecallerContact {
  id: string;
  listId: string;
  name: string;
  company: string | null;
  phone: string;
  email: string | null;
  assignedAt: string;
  callStatus: CallStatus;
  callCount: number;
  lastCalledAt: string | null;
  followUpDate: string | null;
  remarks: string | null;
  followUpDue: boolean;
}
export interface TelecallerContactList {
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<CallStatus, number>>;
  items: TelecallerContact[];
}
export interface TelecallerLead {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  leadSource: string | null;
  /** Absent until 20270425000100 runs. */
  city?: string | null;
  /** One of AI_WEBSITE_BUSINESS_TYPES, or older free text. Absent until 20270425000100 runs. */
  businessCategory?: string | null;
  leadTemperature: LeadTemperature | null;
  callStatus: CallStatus | null;
  followUpDate: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  services: string[];
  serviceNames: string;
  /** Set once a Telecaller has converted the lead into a contact for a Business Associate. */
  converted?: { contactId: string; convertedAt: string; businessAssociate: string | null } | null;
}
/** What `telecaller_lead_handover_details` (20270425000100) saved for the Business Associate, and what it kept because the BA already had their own. */
export type TelecallerHandoverDetail = 'website' | 'instagram' | 'requirements';
export interface TelecallerHandoverDetailsResult { contactId: string; saved: TelecallerHandoverDetail[]; kept: TelecallerHandoverDetail[] }
// ---------------------------------------------------------------------------
// Field Visit (Sales: Telecaller, Business Associate, Sales Team Member)
// ---------------------------------------------------------------------------
/** The filters of the Field Visit lead table. */
export const FIELD_VISIT_FILTERS = ['ALL', 'MINE', 'DEPARTMENT', 'DH_ASSIGNED', 'TO_ACCOUNTS', 'RETURNED', 'VISIT_PENDING', 'VISIT_SCHEDULED', 'VISIT_COMPLETED', 'FOLLOW_UP'] as const;
export type FieldVisitFilter = (typeof FIELD_VISIT_FILTERS)[number];
export const FIELD_VISIT_FILTER_LABELS: Record<FieldVisitFilter, string> = {
  ALL: 'All Leads',
  MINE: 'My Leads',
  DEPARTMENT: 'Department Leads',
  DH_ASSIGNED: 'Department Head Assigned',
  TO_ACCOUNTS: 'To Accounts',
  RETURNED: 'Returned by Accounts',
  VISIT_PENDING: 'Field Visit Pending',
  VISIT_SCHEDULED: 'Visit Scheduled',
  VISIT_COMPLETED: 'Visit Completed',
  FOLLOW_UP: 'Follow-up Required'
};
export const LEAD_VISIT_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP_REQUIRED', 'CANCELLED'] as const;
export type LeadVisitStatus = (typeof LEAD_VISIT_STATUSES)[number];
export const LEAD_VISIT_STATUS_LABELS: Record<LeadVisitStatus | 'NOT_PLANNED', string> = {
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  FOLLOW_UP_REQUIRED: 'Follow-up Required',
  CANCELLED: 'Cancelled',
  NOT_PLANNED: 'Not planned'
};
export const VISIT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type VisitPriority = (typeof VISIT_PRIORITIES)[number];
export interface FieldVisitOverview {
  totalAssigned: number;
  myLeads: number;
  todayScheduled: number;
  completed: number;
  pending: number;
  followUps: number;
  filters: Record<FieldVisitFilter, number>;
}
export interface FieldVisitAssignmentInfo {
  id: string;
  assignedAt: string;
  priority: VisitPriority;
  instructions: string | null;
  assignedBy: string | null;
}
export interface FieldVisitLeadRow {
  leadId: string;
  name: string;
  company: string | null;
  phone: string | null;
  leadSource: string | null;
  leadStatus: LeadStatus;
  paymentWorkflow: PaymentWorkflow;
  isMine: boolean;
  owner: { id: string; fullName: string } | null;
  department: string | null;
  assignment: FieldVisitAssignmentInfo | null;
  /** A visit can be scheduled for it: it is mine or the Department Head assigned it to me. */
  canVisit: boolean;
  visitId: string | null;
  visitDate: string | null;
  plannedTime: string | null;
  visitStatus: LeadVisitStatus | 'NOT_PLANNED';
  lastVisit: string | null;
  nextFollowUp: string | null;
}
export interface FieldVisitLeadList {
  filter: FieldVisitFilter;
  total: number;
  page: number;
  pageSize: number;
  items: FieldVisitLeadRow[];
}
export interface FieldVisitAssignedRow {
  id: string;
  leadId: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  leadSource: string | null;
  leadStatus: LeadStatus;
  paymentWorkflow: PaymentWorkflow;
  services: string;
  assignedAt: string;
  assignedBy: string | null;
  priority: VisitPriority;
  instructions: string | null;
  department: string | null;
  owner: { id: string; fullName: string } | null;
  isMine: boolean;
  canVisit: boolean;
  visits: number;
  openVisitId: string | null;
  openVisitStatus: LeadVisitStatus | null;
}
export interface FieldVisitAssignedList {
  total: number;
  page: number;
  pageSize: number;
  items: FieldVisitAssignedRow[];
}
export interface LeadVisit {
  id: string;
  leadId: string;
  leadName: string;
  company: string | null;
  phone: string | null;
  visitDate: string;
  plannedTime: string | null;
  address: string | null;
  purpose: string;
  status: LeadVisitStatus;
  notes: string | null;
  outcome: string | null;
  requirements: string | null;
  nextSteps: string | null;
  nextFollowUp: string | null;
  cancelReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  /** True only when the device sent its position when the visit started. Never "verified". */
  gpsCaptured: boolean;
  checkinLat: number | null;
  checkinLng: number | null;
  checkinAccuracyM: number | null;
  checkinAt: string | null;
  locationNote: string | null;
  assignedBy: string | null;
  assignmentId: string | null;
  employee: { id: string; fullName: string };
  taskId: string | null;
  /** Live location for this visit (migration 20261228000100); absent before it runs. */
  trackingStatus?: VisitTrackingStatus;
  trackingStartedAt?: string | null;
  trackingStoppedAt?: string | null;
  /** A location added after the check-in (the visit was started without one). It never counts as a check-in position. */
  locationAddedAt?: string | null;
  locationAddedLat?: number | null;
  locationAddedLng?: number | null;
  /** The photos of the visit (migration 20270404000100); absent before it runs. A visit needs one, and its location, before it can be completed. */
  photos?: LeadVisitPhoto[];
  createdAt: string;
  updatedAt: string;
}
/** A stored photo of a field visit (the picture itself is opened through a short-lived link). */
export interface LeadVisitPhoto { id: string; name: string; size: number; createdAt: string }
export interface LeadVisitPhotoTicket {
  photo: { id: string; name: string; mime: string; size: number };
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}
export interface LeadVisitList {
  total: number;
  page: number;
  pageSize: number;
  items: LeadVisit[];
}
export interface SalesVisitAssignee {
  id: string;
  name: string;
  team: string;
  role: string;
}

/** The five filters of the Lead section of a Telecaller and a Business Associate. */
export const LEAD_SCOPES = ['ALL', 'MINE', 'DEPARTMENT', 'TO_ACCOUNTS', 'RETURNED'] as const;
export type LeadScope = (typeof LEAD_SCOPES)[number];
export const LEAD_SCOPE_LABELS: Record<LeadScope, string> = {
  ALL: 'All Leads',
  MINE: 'My Leads',
  DEPARTMENT: 'Department Leads',
  TO_ACCOUNTS: 'To Accounts',
  RETURNED: 'Returned by Accounts'
};
export interface LeadScopeCounts {
  all: number;
  mine: number;
  department: number;
  toAccounts: number;
  returned: number;
  /** false: this person sees only their own leads (no Department Leads view). Absent on a database that has not run 20270403000100. */
  departmentView?: boolean;
}
/** What the Accounts workflow recorded for a lead that is with Accounts or was returned by them. */
export interface LeadAccountsInfo {
  /** PENDING: with Accounts. RETURNED: Accounts returned it. */
  status: 'PENDING' | 'CONFIRMED' | 'RETURNED';
  amount: number | null;
  submittedBy: string | null;
  submittedAt: string | null;
  salesNote: string | null;
  returnedBy: string | null;
  returnedAt: string | null;
  reason: string | null;
}
export interface LeadScopeRow extends TelecallerLead {
  leadStatus: LeadStatus;
  nextFollowUpAt: string | null;
  paymentWorkflow: PaymentWorkflow;
  /** The lead is mine: only then can it be edited or sent to Accounts. The others are read-only. */
  isMine: boolean;
  owner: { id: string; fullName: string } | null;
  accounts: LeadAccountsInfo | null;
}
export interface LeadScopeList {
  scope: LeadScope;
  total: number;
  page: number;
  pageSize: number;
  sources: string[];
  /** Leads of this filter per lead status (not narrowed by search or status). */
  statusCounts: Partial<Record<LeadStatus, number>>;
  items: LeadScopeRow[];
}
export interface TelecallerLeadList {
  total: number;
  page: number;
  pageSize: number;
  sources: string[];
  items: TelecallerLead[];
}
export interface TelecallerAssignee {
  id: string;
  name: string;
  team: string;
  departmentId: string;
  openContacts: number;
}
export interface TelecallerSheetCheck {
  committed: boolean;
  listId: string | null;
  alreadyAssigned: boolean;
  errors: { row: number; message: string }[];
  summary: { rows: number; valid: number; invalid: number };
  preview: { row: number; name: string; company: string | null; phone: string; email: string | null; remarks: string | null }[];
}


// ---------------------------------------------------------------------------
// Business Associate
// ---------------------------------------------------------------------------
// The pipeline in the order a client moves through it (20270403000100 added the stages after SCOPE_PENDING; the first six keep their meaning).
// "Converted" is not a stage: a contact is converted when its lead leaves LEAD (the Accounts confirmation), see BaContactRow.converted.
export const BA_STAGES = [
  'NEW', 'IN_PROGRESS', 'CONTACTED', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'FOLLOW_UP_PENDING', 'QUOTATION_PENDING', 'QUOTATION_SENT',
  'NEGOTIATION', 'SCOPE_PENDING', 'CONVERSION_SUBMITTED', 'COMPLETED', 'LOST'
] as const;
export type BaStage = (typeof BA_STAGES)[number];
export const BA_STAGE_LABELS: Record<BaStage, string> = {
  NEW: 'Newly Assigned',
  IN_PROGRESS: 'In Progress',
  CONTACTED: 'Contacted',
  DEMO_PROPOSED: 'Demo Proposed',
  DEMO_SCHEDULED: 'Demo Scheduled',
  DEMO_COMPLETED: 'Demo Completed',
  FOLLOW_UP_PENDING: 'Follow-up Pending',
  QUOTATION_PENDING: 'Quotation Pending',
  QUOTATION_SENT: 'Quotation Sent',
  NEGOTIATION: 'Negotiation',
  // label only (owner, 9 Dec 2026: Scope of Project is gone for Business Associates); the stored value stays SCOPE_PENDING
  SCOPE_PENDING: 'Proposal Pending',
  CONVERSION_SUBMITTED: 'Conversion Submitted',
  COMPLETED: 'Completed',
  LOST: 'Lost / Closed'
};
/** The Assigned Leads filters (ba_contacts_list p_filter); MEDIOCRE is the stored temperature WARM. */
export const BA_LEAD_FILTERS = ['ALL', 'HOT', 'MEDIOCRE', 'COLD', 'NEW', 'CONTACT_PENDING', 'RESEARCH_PENDING', 'RESEARCH_DONE', 'DEMO_SCHEDULED', 'FOLLOW_UP', 'CONVERTED'] as const;
export type BaLeadFilter = (typeof BA_LEAD_FILTERS)[number];
export const BA_CONTACT_CHANNELS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'OTHER'] as const;
export type BaContactChannel = (typeof BA_CONTACT_CHANNELS)[number];
export const DEMO_STATUSES = ['SCHEDULED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED'] as const;
export type DemoStatus = (typeof DEMO_STATUSES)[number];
export const DEMO_MODES = ['ONLINE', 'IN_PERSON'] as const;
export type DemoMode = (typeof DEMO_MODES)[number];
export type BaDocumentStatus = 'DRAFT' | 'FINAL';
/** A quotation's journey (standard quotations, 20270315000100): a Business Associate quotation also reaches SENT and the client's answer. */
export type QuotationStatus = 'DRAFT' | 'FINAL' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
export type QuotationApprovalStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface BaDocRef { id: string; number?: string; revision?: number; version?: number; status: BaDocumentStatus; total?: number }
export interface BaContactRow {
  id: string;
  leadId: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  leadSource: string | null;
  telecaller: string | null;
  telecallerId: string | null;
  assignedAt: string;
  businessAssociate: string | null;
  assignedTo: string;
  stage: BaStage;
  stageChangedAt: string;
  nextFollowUp: string | null;
  quotation: BaDocRef | null;
  nextDemo: { id: string; startsAt: string; status: DemoStatus } | null;
  scope: BaDocRef | null;
  // 20270403000100 (optional so an older database still type-checks at runtime)
  leadTemperature?: LeadTemperature | null;
  category?: string | null;
  location?: string | null;
  lastContactedAt?: string | null;
  researchedAt?: string | null;
  converted?: boolean;
  lastDemo?: { id: string; startsAt: string; status: DemoStatus } | null;
}
export interface BaContactList {
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<BaStage, number>>;
  filterCounts?: Partial<Record<BaLeadFilter, number>>;
  items: BaContactRow[];
}
export interface BaContactEvent { id: string; kind: string; note: string; at: string; by: string | null }
export interface BaQuotationRow {
  id: string;
  contactId: string;
  number: string;
  revision: number;
  status: BaDocumentStatus;
  total: number;
  aiGenerated: boolean;
  reviewed: boolean;
  createdAt: string;
  updatedAt: string;
  finalizedAt: string | null;
  validUntil: string | null;
  hasPdf: boolean;
  createdBy: string | null;
  client?: string;
  company?: string | null;
}
export interface BaDemo {
  id: string;
  contactId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  mode: DemoMode;
  location: string | null;
  meetingLink: string | null;
  assignedTo: string;
  assignee: string | null;
  internalNotes: string | null;
  status: DemoStatus;
  rescheduleCount: number;
  feedback: string | null;
  followUpNotes: string | null;
  /** The authorised person of the client attended (20270119000100): a completed demo earns its incentive only with this tick. */
  authorisedPersonAttended?: boolean;
  client: string | null;
  company: string | null;
}
export interface BaScopeRow {
  id: string;
  contactId: string;
  version: number;
  status: BaDocumentStatus;
  title: string;
  aiGenerated: boolean;
  reviewed: boolean;
  createdAt: string;
  updatedAt: string;
  finalizedAt: string | null;
  hasPdf: boolean;
  createdBy: string | null;
}
export interface BaContactDetail extends BaContactRow {
  // (20270502000200) the lead's own city and category (what the research reads) and the Instagram link on the client; absent before it is run
  city?: string | null; businessCategory?: string | null; instagram?: string | null;
  /** an alternate demo presenter's read-only view (20270423000100) */
  presenterOnly?: boolean;
  address: string | null;
  notes: string | null;
  leadTemperature: LeadTemperature | null;
  callStatus: CallStatus | null;
  handoverNote: string | null;
  services: { code: string; name: string }[];
  requirements: string | null;
  profile: Record<string, string>;
  events: BaContactEvent[];
  quotations: BaQuotationRow[];
  demos: BaDemo[];
  scopes: BaScopeRow[];
}
export interface BaQuotationLine {
  position: number;
  serviceCode: string;
  name: string;
  description: string | null;
  unitLabel: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  gstRate: number;
  amount: number;
  discount: number;
  taxable: number;
  gst: number;
  total: number;
  // ---- a catalogue (cart) line, migration 20270520000100: absent on service lines ----
  packageId?: string;
  category?: CatalogCategory;
  plan?: CatalogPlan;
  planLabel?: string | null;
  /** The package has no confirmed price yet: the quotation cannot be finalised until it has. */
  pricePending?: boolean;
  rechargeTier?: string | null;
  messageType?: string | null;
  ratePerMessage?: number | null;
  messages?: number | null;
  /** Migration 20270526000100: the sheet price the line started from (null: the package has none) and what the Business Associate sold above it (unitPrice is the selling price). */
  standardPrice?: number | null;
  uplift?: number;
}
export interface BaPriceFlag { line: number; serviceCode: string; kind: 'NOT_IN_PRICE_LIST' | 'PRICE_DIFFERS' | 'GST_DIFFERS' | 'PRICE_PENDING'; message: string; packageId?: string }
export interface BaQuotation extends Omit<BaQuotationRow, 'client' | 'company'> {
  items: BaQuotationLine[];
  gstApplicable: boolean;
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  taxTotal: number;
  validityDays: number | null;
  paymentTerms: string | null;
  timeline: string | null;
  notes: string | null;
  content: Partial<import('./baContent').QuotationContent>;
  priceFlags: BaPriceFlag[];
  aiModel: string | null;
  reviewedAt: string | null;
  client: { name: string; company: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; businessCategory: string | null };
  requirements: string | null;
  businessProfile: Record<string, string>;
}
export interface BaScope extends BaScopeRow {
  inputs: Record<string, string>;
  content: Partial<import('./baContent').ScopeContent>;
  aiModel: string | null;
  reviewedAt: string | null;
  client?: { name: string; company: string | null };
}
// ---- Business Associate: client research (web) — suggestions for the profile fields (20270225000100)
export interface BaClientResearchUsage {
  tavilyCredits?: number;
  tavilySearches?: number;
  tavilyPages?: number;
  claudeModel?: string;
  claudeInputTokens?: number;
  claudeOutputTokens?: number;
  claudeWebSearches?: number;
  estimatedUsd?: number;
  fallbackReason?: string;
}
export interface BaClientResearch {
  id: string;
  contactId: string;
  provider: 'TAVILY' | 'CLAUDE';
  suggestions: import('./baContent').ResearchSuggestions;
  sources: import('./baContent').ResearchSource[];
  usage: BaClientResearchUsage;
  createdAt: string;
  /** true when this is a stored result (no new web search was made) */
  cached: boolean;
}
// ---- Business Associate: Digital Profile (20270403000200): what the client's website and social presence show, each finding with its source and time
export type DpStatus = 'FOUND' | 'NOT_FOUND' | 'UNKNOWN';
export type DpGroup = 'BASICS' | 'CONTENT' | 'MOBILE' | 'CONTACT' | 'TOOLS' | 'FILES';
export interface DpCheck {
  key: string;
  group: DpGroup;
  label: string;
  status: DpStatus;
  detail: string | null;
  evidenceUrl: string | null;
  checkedAt: string;
}
export type DpPlatform = 'INSTAGRAM' | 'FACEBOOK' | 'LINKEDIN' | 'YOUTUBE' | 'X' | 'PINTEREST';
export interface DpSocial {
  platform: DpPlatform;
  handle: string | null;
  url: string;
  source: 'WEBSITE' | 'RESEARCH';
  sourceUrl: string;
}
export interface BaDigitalAnalysis {
  websiteUrl: string | null;
  fetchedUrl: string | null;
  httpStatus: number | null;
  /** true when the page is a JavaScript shell, so a signal missing from its HTML proves nothing */
  jsRendered: boolean;
  checks: DpCheck[];
}
export interface BaDigitalProfile {
  id: string;
  contactId: string;
  websiteUrl: string | null;
  websiteSource: 'TYPED' | 'SCOPE_PROFILE' | 'RESEARCH' | null;
  analysis: BaDigitalAnalysis;
  social: DpSocial[];
  createdAt: string;
}

// ---- Business Associate: research jobs and reports (20270403000300)
export type ResearchState = 'VERIFIED_PRESENT' | 'NOT_DETECTED' | 'NO_VERIFIED_RESULT' | 'UNABLE_TO_VERIFY' | 'ACCESS_RESTRICTED' | 'NOT_APPLICABLE' | 'REQUIRES_CONFIRMATION';
export type ResearchFindingKey = 'website' | 'booking' | 'whatsapp' | 'chat' | 'google_listing' | 'instagram' | 'social_activity' | 'ads_pixel' | 'ecommerce' | 'contact_form' | 'mobile';
/** One thing the research looked for: what it found, where, and when. Nothing is a finding without its evidence. */
export interface ResearchFinding {
  key: ResearchFindingKey;
  state: ResearchState;
  evidenceUrl: string | null;
  detail: string | null;
  checkedAt: string;
}
export interface ResearchRecommendation {
  findingKey: ResearchFindingKey;
  finding: string;
  evidenceUrl: string | null;
  problem: string;
  serviceCode: string;
  serviceName: string;
  why: string;
  benefit: string;
  discoveryQuestion: string;
  demoFeature: string;
  confidence: 'HIGH' | 'MEDIUM';
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
}
/** A service worth raising with any client. Unlike a recommendation it has no finding behind it, and says so. */
/** Pitched to every client apart from the recommendations (AIQR always): the talking points say what the product does, never what the client lacks. The optional fields came 8 Dec 2026 (older reports have `why` only). */
export interface ResearchSuggestion { serviceCode: string; serviceName: string; label: 'SUGGESTION'; why: string; problem?: string; benefit?: string; discoveryQuestion?: string; demoFeature?: string; note?: string }
export type BaResearchJobStatus = 'QUEUED' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
export interface BaResearchJob {
  id: string;
  contactId: string;
  status: BaResearchJobStatus;
  /** The stage the worker is really in (never simulated). */
  stage: string | null;
  stagesDone: string[];
  /** What could not be done, kept with a partial result. */
  error: string | null;
  /** True when this job only redid the checks that could not be verified before. */
  retry?: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}
/** A nearby business found in open map data. `signals` are the page checks of its website; with no website listed every column is "to confirm", never "has none". */
export interface ResearchCompetitor {
  name: string;
  website: string | null;
  phone: string | null;
  sourceUrl: string | null;
  signals: Record<'website' | 'booking' | 'whatsapp' | 'chat' | 'mobile', ResearchState>;
  /** Why its website could not be checked, in plain words (null when it was read or has no website listed). */
  note?: string | null;
  /** Set when the Customer Qualification niche rules judged it: "direct" sells what the client sells, "adjacent" is related. */
  relevance?: 'direct' | 'adjacent';
  reason?: string | null;
  checkedAt: string;
  // ---- BA competitor research (8 Dec 2026): every field optional, so reports stored before it still read ----
  /** The other compared features; missing on older reports (read as "to confirm"). */
  moreSignals?: Partial<Record<'ecommerce' | 'instagram' | 'google_listing', ResearchState>>;
  /** The page each verified feature was seen on. */
  signalEvidence?: Partial<Record<ResearchCompareKey, string>>;
  /** How sure the research is that this is a real nearby competitor, and why. */
  confidence?: 'CONFIRMED' | 'LIKELY' | 'UNVERIFIED';
  confidenceEvidence?: string[];
  distanceM?: number | null;
  specialty?: string | null;
  instagram?: { handle: string | null; url: string | null; followers: number | null; followersText: string | null; posts: number | null } | null;
  google?: { url: string | null; rating: number | null; reviews: number | null } | null;
}
/** Every feature the competitor comparison looks at. */
export type ResearchCompareKey = 'website' | 'booking' | 'whatsapp' | 'chat' | 'ecommerce' | 'instagram' | 'google_listing' | 'mobile';
/** What a competitor shows that this client does not (gap: checked on both sides) or may not (ask: the client's side could not be checked). */
export interface ResearchCompetitorAdvantage {
  key: ResearchCompareKey | 'google_rating' | 'instagram_followers';
  kind: 'gap' | 'ask';
  label: string;
  competitors: string[];
  evidence: { name: string; url: string | null; detail: string | null }[];
  serviceCode: string | null;
  serviceName: string | null;
  question: string;
}
/** A nearby business on the open map that no web page confirmed: listed, never compared. */
export interface ResearchNearbyPlace { name: string; distanceM: number | null; sourceUrl: string | null; website: string | null; confidence: 'LIKELY' | 'UNVERIFIED'; evidence: string[] }
/** A nearby business that was NOT listed as a competitor, with the reason and the source it was found in. */
export interface ResearchRejectedCompetitor { name: string; code?: string; reason: string | null; sourceUrl: string | null }
export interface ResearchCompetitorSection {
  state: ResearchState;
  detail: string | null;
  /** When the lookup was made (an empty list has no per-item time to age by). */
  checkedAt?: string;
  items: ResearchCompetitor[];
  /** Whether the niche rules were applied. Without them the list is the open map's own category, not checked for what each business sells. */
  screening?: { applied: boolean; note?: string; ownNiche?: string | null; nicheStatus?: string };
  rejected?: ResearchRejectedCompetitor[];
  /** Big chains: shown as a reference, never as a local competitor. */
  reference?: ResearchRejectedCompetitor[];
  /** BA competitor research: what competitors show that the client lacks or may lack, each with a product and a question. */
  advantages?: ResearchCompetitorAdvantage[];
  /** Nearby on the open map, not confirmed by any page: listed, never compared. */
  nearby?: ResearchNearbyPlace[];
  /** The client's specialisation the competitors were matched against. */
  ownSpecialty?: string | null;
}
/** A Google rating and review count. `origin` says where it was read: "website" is what the client's own site states (not checked on Google). */
export interface ResearchReviews { state: ResearchState; origin: 'website' | 'google'; rating: number | null; count: number | null; evidenceUrl: string | null; detail: string | null; checkedAt: string;
  /** Google Places: the place ID only (Google's terms allow nothing else to be stored); the rating is read live (BaResearchGoogle). */ placeId?: string | null }
/** What the worker stores. Every section is optional: a report holds what was actually researched and nothing else. */
export interface BaResearchReport {
  business?: { name: string; category: string | null; city: string | null; /** The website the research used (null when none was on file). */ website?: string | null;
    /** The business's own OpenStreetMap listing, when no website was on file and one was found by name and city. */ mapListing?: { address: string | null; url: string; tag?: string | null };
    /** The business's Google Maps listing (Places API place ID). Its details are shown live, never stored. */ googlePlaceId?: string | null };
  /** Set when this report reuses an earlier one: which job it came from, when that was saved and which sections were researched again. */
  reusedFrom?: { jobId: string | null; savedAt: string | null; refreshed: ('website' | 'social' | 'reviews' | 'competitors')[] };
  /** Products pitched to every client with no finding behind them (AIQR always, then others up to 5 products in all), kept apart from the recommendations. */
  suggestions?: ResearchSuggestion[];
  identity?: { confidence: 'CONFIRMED' | 'LIKELY' | 'UNCERTAIN'; evidence: string[] };
  competitors?: ResearchCompetitorSection;
  reviews?: ResearchReviews;
  /** The Instagram handle the client's website links to (null when none was found). */
  social?: { instagramHandle: string | null; /** From a cited Instagram page only (n8n research). */ instagramFollowers?: number | null };
  findings: ResearchFinding[];
  recommendations: ResearchRecommendation[];
  /** Findings that could not be checked: to confirm with the client, never counted as gaps. */
  toConfirm: ResearchFindingKey[];
  sources: { url: string; title: string | null; provider: string; checkedAt: string }[];
  /** n8n research only (server/ba/n8nResearch.ts): the written summary, its strengths and opportunities, and ratings found on any listing site, each with its source. */
  summary?: ResearchNarrative;
  /** n8n research only (8 Dec 2026): what the report cost, estimated from the API's token counts (the bill is in the Anthropic console). */
  cost?: ResearchCost;
}
/** BA research cost record (n8n budget guard, Rs 5 a report). */
export interface ResearchCost {
  totalInr: number; budgetInr: number | null; reservedInr: number | null; inrPerUsd: number | null; withinBudget: boolean;
  searches: number; searchesAllowed: number | null; writer: string | null; models: string[];
  search: { inputTokens: number; outputTokens: number; searchInr: number; readingInr: number };
  writing: { inputTokens: number; outputTokens: number; cacheWriteTokens: number; inr: number } | null;
}
export interface ResearchNarrativePoint { title: string; detail: string; sourceUrl: string | null }
export interface ResearchNarrative {
  headline: string;
  text: string;
  researchedWith: string;
  strengths: ResearchNarrativePoint[];
  opportunities: ResearchNarrativePoint[];
  unknowns: ResearchNarrativePoint[];
  ratings: { site: string; rating: number | null; reviews: number | null; sourceUrl: string; checkedOn: string; branch: string | null }[];
}
export interface BaResearchReportRow {
  id: string;
  contactId: string;
  jobId: string | null;
  report: BaResearchReport;
  createdAt: string;
}
export interface BaResearchStatus {
  job: BaResearchJob | null;
  report: BaResearchReportRow | null;
}
// ---- The quotation page of every Sales role (20270616000100): what the CRM knows about the client, and its one saved research ----
/** webProposal: this person makes the personalised web proposal (research, cart, link); false before the migration is run or for a role without the Sales prices. */
export interface QuotationWorkflow { webProposal: boolean }
export interface QuotationClientDetails {
  id: string; name: string; company: string | null; phone: string | null; whatsapp: string | null; email: string | null;
  industry: string | null; address: string | null; city: string | null; pincode: string | null; website: string | null; instagram: string | null;
  leadSource: string | null; telecaller: string | null; owner: string | null;
  appointment: { title: string; startsAt: string; status: string; mode: string; meetingLink: string | null; with: string | null } | null;
  requirements: string | null; notes: string | null; services: { code: string; name: string }[]; researchedAt: string | null;
}
/** insights: the points a person reviewed and edited for the current report (null: not edited yet, they are drafted from the report). */
export interface ClientResearch extends BaResearchStatus {
  insights: ProposalInsights | null;
  insightsUpdatedAt: string | null;
  insightsUpdatedBy: string | null;
  requirements: string | null;
}
/** The sales pitch the Business Associate saved (20270403000500). reportId: the research report it was written from. */
export interface BaResearchPitch {
  contactId: string;
  reportId: string | null;
  body: string;
  updatedAt: string;
  updatedBy: string | null;
}
// ---- BA "Personalized Business Journey Video" prompts (20270420000100): every save is a version; written in the browser from the stored report ----
export interface BaVideoPrompt {
  id: string;
  contactId: string;
  reportId: string | null;
  language: string;
  settings: Record<string, unknown>;
  body: string;
  createdAt: string;
  createdBy: string | null;
}
/** A PDF made on request and not stored: the file name and its bytes (base64). */
/** Google Maps details of the places a research report names, fetched live (not stored). Shown with "Google Maps" attribution. */
export interface BaResearchGooglePlace { name: string | null; address: string | null; rating: number | null; reviewCount: number | null; mapsUrl: string; status: string | null }
export interface BaResearchGoogle {
  /** False when the server has no GOOGLE_PLACES_API_KEY: the page then shows plain Google Maps links. */
  configured: boolean;
  places: Record<string, BaResearchGooglePlace>;
}
export interface BaResearchPdf {
  fileName: string;
  base64: string;
}
export interface ServicePrice {
  serviceCode: string;
  name: string;
  category: string;
  unitLabel: string | null;
  unitPrice: number | null;
  gstRate: number | null;
  maxDiscountPct: number | null;
  isActive: boolean;
  priced: boolean;
}
export interface BaHome {
  today: string;
  assignedContacts: number;
  newContacts: number;
  leadsInProgress: number;
  quotationsDrafted: number;
  quotationsAwaitingReview: number;
  upcomingDemos: number;
  scopeDocumentsGenerated: number;
  followUpsDue: number;
  stageCounts: Partial<Record<BaStage, number>>;
  upcoming: BaDemo[];
  recent: { contactId: string; client: string; kind: string; note: string; at: string }[];
  // 20270403000100
  filterCounts?: Partial<Record<BaLeadFilter, number>>;
  todaysDemos?: number;
  completedDemos?: number;
  quotationsSent?: number;
  convertedContacts?: number;
  /** converted / assigned in per cent; null when nothing is assigned */
  conversionRate?: number | null;
  priority?: BaPriorityItem[];
}
export interface BaPriorityItem {
  contactId: string;
  client: string;
  company: string | null;
  temperature: LeadTemperature | null;
  kind: 'DEMO_SOON' | 'HOT_UNCONTACTED' | 'FOLLOW_UP_OVERDUE' | 'AWAITING_QUOTATION' | 'UNCONTACTED' | 'NO_RESEARCH';
  reason: string;
}
export interface BaAssignee { id: string; name: string; departmentId: string; openContacts: number }

// ---- Hand-overs held by Sales Executives (migration 20270411000200): only Business Associates receive new hand-overs; managers move the
// open ones a Sales Executive still holds. One row per open contact (any stage but COMPLETED) in the caller's scope.
export interface BaHeldHandover {
  contactId: string; leadId: string; leadName: string; company: string | null; holderId: string; holderName: string;
  stage: string; demoStatus: string | null; nextDemoAt: string | null; assignedAt: string;
}

// ---------------------------------------------------------------------------
// Sales Department Head dashboard
// ---------------------------------------------------------------------------
export const SALES_LEAD_FILTERS = ['ALL', 'HOT', 'WARM', 'COLD', 'UNASSIGNED', 'ASSIGNED', 'FOLLOW_UP', 'CONVERTED'] as const;
export type SalesLeadFilter = (typeof SALES_LEAD_FILTERS)[number];
export const SALES_TASK_FILTERS = ['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'] as const;
export type SalesTaskFilter = (typeof SALES_TASK_FILTERS)[number];

/** The Telecaller a lead sheet is given to (the sheet goes to a Telecaller, who calls the contacts and passes the interested ones on). */
export interface SalesLeadAssignee {
  id: string;
  name: string;
  team: string;
  teamId: string;
  role: 'Team Lead' | 'Team Member' | 'Department Head';
  /** (20270303000100) DEPARTMENT_HEAD is offered to a Sales CEO only; the department is the recipient's */
  kind?: 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'TEAM_MEMBER' | 'TELECALLER';
  departmentId?: string;
  department?: string;
  subRole: SalesSubRole | null;
  /** TELECALLER: the contacts go to their call list; LEADS: the rows become leads in their own pipeline (20270101000400) */
  mode: 'TELECALLER' | 'LEADS';
  openContacts: number;
  /** leads they have open now (older databases do not send it) */
  openLeads?: number;
}
/** An active Sales Team Lead or Team Member (the Lead List owner filter; who an unassigned enquiry can be given to). */
export interface SalesTeamPerson {
  id: string;
  name: string;
  team: string;
  teamId: string;
  role: 'Team Lead' | 'Team Member';
  subRole: SalesSubRole | null;
}
export interface SalesSheetIssue {
  row: number;
  kind: 'INVALID' | 'DUPLICATE';
  message: string;
  /** the values that were sent for the row (20270101000400; not on older databases) */
  name?: string;
  phone?: string;
  email?: string;
  company?: string;
}
/** The rows left out of one uploaded sheet; kept is false for sheets uploaded before they were kept. */
export interface SalesSheetIssues { id: string; fileName: string; kept: boolean; issues: SalesSheetIssue[] }
export interface SalesSheetCheck {
  committed: boolean;
  sheetId: string | null;
  mode: 'LEADS' | 'TELECALLER';
  alreadyAssigned: boolean;
  assignee: { id: string; name: string; role: string; team: string };
  issues: SalesSheetIssue[];
  summary: { rows: number; valid: number; invalid: number; duplicates: number };
  preview: { row: number; name: string; company: string | null; phone: string; email: string | null; remarks: string | null }[];
}
// ---- Sales CEO -> Department Head (20270303000100): the sheets a Department Head received, and who they can forward them to
export interface SalesReceivedSheet {
  id: string;
  fileName: string;
  note: string | null;
  assignedAt: string;
  assignedBy: string | null;
  /** "CEO", or the uploader's role */
  assignedByRole: string | null;
  departmentId: string;
  department: string | null;
  valid: number;
  /** still leads, still owned by the Department Head */
  openWithMe: number;
  forwarded: number;
  converted: number;
}
export interface SalesForwardAssignee { id: string; name: string; team: string; role: string; openLeads: number }
export interface SalesForwardResult { moved: number; assignee: { id: string; name: string; role: string } }
export interface SalesSheet {
  id: string;
  fileName: string;
  note: string | null;
  mode: 'LEADS' | 'TELECALLER';
  uploadedAt: string;
  assignedAt: string;
  uploadedBy: string | null;
  assigneeId: string;
  assignedTo: string;
  rows: number;
  valid: number;
  invalid: number;
  duplicates: number;
  status: 'ASSIGNED';
  /** Telecaller, Team Lead, Team Member or Department Head (20270101000400, 20270303000100) */
  assigneeRole?: string;
  departmentId?: string;
  department?: string;
  /** whether the left-out rows are kept with the sheet (sheets from before 20270101000400: no) */
  issuesKept?: boolean;
  hasSourceFile: boolean;
  leadsNow: number | null;
  converted: number | null;
  contactsPending: number | null;
  contactsCalled: number | null;
}

export interface SalesLeadRow {
  id: string;
  leadCode: string;
  kind: 'CUSTOMER' | 'INBOUND';
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  temperature: LeadTemperature | null;
  callStatus: CallStatus | null;
  assigneeId: string | null;
  assignee: string | null;
  team: string | null;
  assignedAt: string | null;
  lastContacted: string | null;
  followUp: string | null;
  converted: boolean;
  stage: string;
  sheet: string | null;
}
export interface SalesLeadList {
  total: number;
  page: number;
  pageSize: number;
  counts: { all: number; hot: number; warm: number; cold: number; unassigned: number; assigned: number; followUp: number; converted: number };
  items: SalesLeadRow[];
}
// ---- Sales Operations Head: leads by employee (migration 20270423000200) ----
export type SalesOhLeadScope = 'ALL' | 'MINE' | 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'TEAM_MEMBER';
/** What the filter bar offers (public.sales_oh_lead_filter_options): the Sales departments the Operations Head supervises and, for each, its active people by designation. */
export interface SalesOhLeadFilterOptions {
  /** the supervised Sales department that is open in the header (null when the open one is not a Sales department of theirs) */
  activeDepartmentId: string | null;
  departments: { id: string; name: string; slug: string }[];
  people: { id: string; name: string; designation: Exclude<SalesOhLeadScope, 'ALL' | 'MINE'>; departmentId: string; team: string | null; subRole: string | null }[];
}
/** The Lead List answer for an employee view: the usual list, with the department and employee view it was read for. The counts are those of that view. */
export interface SalesOhLeadList extends SalesLeadList {
  scope: { departmentId: string; scope: SalesOhLeadScope; personId: string | null };
}
export interface SalesLeadDetail extends SalesLeadRow {
  details: Record<string, unknown> | null;
  history: { at: string; type: string; note: string | null }[];
}

export interface SalesTaskRow {
  id: string;
  title: string;
  description: string | null;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
  startDate: string;
  dueDate: string | null;
  status: 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'NOT_COMPLETED' | 'BLOCKED';
  progress: number;
  remarks: string | null;
  lastUpdateAt: string | null;
  assigneeId: string;
  assignee: string;
  assignedById: string;
  assignedBy: string;
  team: string;
  overdue: boolean;
  dueSoon: boolean;
  level: 'LEAD' | 'MEMBER';
  subtasks: number;
}
export interface SalesTaskList {
  total: number;
  page: number;
  pageSize: number;
  today: string;
  counts: { all: number; pending: number; inProgress: number; completed: number; overdue: number };
  items: SalesTaskRow[];
}
export interface SalesTaskAssignee { id: string; name: string; team: string; teamId: string; role: 'Team Lead' }

export interface SalesOverview {
  today: string;
  cards: {
    totalLeads: number; hot: number; warm: number; cold: number; assigned: number; pendingAssignment: number; teamMembers: number;
    tasksPending: number; tasksCompleted: number; followUpsDue: number; converted: number; income: number | null;
  };
  statusDistribution: { temperature: Record<'HOT' | 'WARM' | 'COLD' | 'NONE', number>; callStatus: Record<string, number> };
  recentActivities: { at: string; type: string; note: string | null; customer: string; customerId: string; by: string | null }[];
  teamActivity: { id: string; name: string; role: string; team: string; leads: number; contacted7d: number; tasksOpen: number; tasksDone: number }[];
  upcomingFollowUps: { id: string; name: string; company: string | null; followUp: string; assignee: string | null; temperature: LeadTemperature | null }[];
  pendingTasks: { id: string; title: string; dueDate: string | null; priority: string; status: string; assignee: string; overdue: boolean }[];
  recentSheets: { id: string; fileName: string; mode: 'LEADS' | 'TELECALLER'; valid: number; assignedAt: string; assignedTo: string }[];
  recentConversions: { id: string; name: string; company: string | null; stage: string; at: string; owner: string | null }[];
  highlights: { id: string; name: string; tasksDone: number; converted: number }[];
}

export interface SalesReportRow {
  id: string;
  name: string;
  team: string;
  subRole: SalesSubRole | null;
  members: number | null;
  leadsAssigned: number;
  leadsContacted: number;
  hot: number;
  warm: number;
  cold: number;
  followUps: number;
  conversions: number;
  tasksAssigned: number;
  tasksCompleted: number;
  tasksPending: number;
  tasksOverdue: number;
}
export interface SalesReport {
  who: 'TEAM_LEAD' | 'TEAM_MEMBER';
  from: string;
  to: string;
  taskStatus: string | null;
  today: string;
  rows: SalesReportRow[];
}

export interface SalesIncome {
  from: string | null;
  to: string | null;
  basis: string;
  figures: Partial<IncomeFigures>;
  transactions: { date: string; customer: string; customerId: string; reference: string | null; type: string; service: string | null; amount: number; status: string; method: string | null; source: string }[];
  /** Expenses are recorded per department, not per Sales / Support side: there is no Sales-only figure, so this is null. */
  expenses: null;
}

/** The Super Admin's review of Department Heads who work in several departments (see docs/ROLES_AND_LIFECYCLE.md). */
export interface OperationsHeadReviewItem {
  profileId: string;
  name: string;
  email: string;
  homeDepartment: string | null;
  isOperationsHead: boolean;
  /** Not an Operations Head, yet holds extra departments from before the role existed: kept as they were until the Super Admin decides. */
  needsDecision: boolean;
  extraDepartments: { departmentId: string; department: string; division: HeadDivision; transition: boolean }[];
}

/** One department in the Operations Head's overview. */
export interface OperationsOverviewRow {
  departmentId: string;
  name: string;
  slug: string;
  people: number;
  leads: number;
  onboarding: number;
  customers: number;
  awaitingDepartmentHead: number;
  withVerifier: number;
}

// ---- Meta Verifier, hand-over to the Department Head and the Technical Consultant's follow-up ---------------------------------------

export type VerificationRoute = 'META' | 'TECHNICAL';
/** Customers caught between the old and the current hand-over workflow (for the Super Admin and Department Heads). */
export interface HandoverReconciliation {
  /** Everything is authorized but nobody has sent the customer on yet: it waits in the Meta Verifier's queue. */
  verifiedNotSent: { customerId: string; customer: string; department: string; sentForVerificationAt: string | null }[];
  /** Handed over by a Meta Verifier, but no consultation follow-up was ever made. */
  handedOverWithoutFollowUp: { customerId: string; customer: string; department: string; handedOverAt: string | null; stage: HandoverStage }[];
}
export const VERIFICATION_OUTCOMES = ['NOTE', 'PENDING', 'NEEDS_CORRECTION', 'VERIFIED'] as const;
export type VerificationOutcome = (typeof VERIFICATION_OUTCOMES)[number];
export interface VerificationNote {
  id: string;
  outcome: VerificationOutcome;
  body: string;
  createdAt: string;
  author: string | null;
}
/** The internal WhatsApp panel details of a customer's WhatsApp service (the account / user ID only - never a password), and the Accounts-owned dashboard login, read only. */
export interface PanelDetailsService {
  code: string;
  name: string;
  platform: string | null;
  panelAccount: string | null;
  /** The Client Panel URL of this service (HTTPS, no credentials in it), or null. */
  panelUrl?: string | null;
  /** The e-mail that carried the panel link: when, by whom, whether the saved URL is still the one that was sent, and the e-mail's state. */
  link?: {
    sentAt: string;
    sentBy: string | null;
    current: boolean;
    email: { status: string; detail: string | null; sentAt: string | null; to: string | null } | null;
  } | null;
  /** Whether a panel password was set for the customer, and what happened to the e-mail that carried it. Never the password. */
  credentials?: {
    setAt: string;
    setBy: string | null;
    email: { status: string; detail: string | null; sentAt: string | null; to: string | null } | null;
  } | null;
}
export interface PanelDetails {
  canEdit: boolean;
  services: PanelDetailsService[];
  /** The address a panel password is e-mailed to (the one on the customer record), or null when there is none. */
  customerEmail?: string | null;
  dashboardLogin: { email: string; createdAt: string } | null;
}
export type ClientAccessMethod = 'LINK' | 'TEMPORARY';
/** A customer already in verification whose services say another route than the one it has: for the Super Admin or the Department Head to decide. */
export interface VerificationRouteReviewItem {
  customerId: string;
  name: string;
  department: string;
  route: VerificationRoute | null;
  suggestedRoute: VerificationRoute;
  reviewState: string | null;
}

export const FOLLOWUP_CHANNELS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'OTHER'] as const;
export type FollowUpChannel = (typeof FOLLOWUP_CHANNELS)[number];
export const TC_FOLLOWUP_OUTCOMES = ['NO_ANSWER', 'CALL_BACK', 'CONTACTED', 'ADDON_INTERESTED', 'NOT_INTERESTED', 'COMPLETED'] as const;
export type TcFollowUpOutcome = (typeof TC_FOLLOWUP_OUTCOMES)[number];
export type TcFollowUpStatus = 'AWAITING_CONFIGURATION' | 'SCHEDULED' | 'DUE' | 'DONE' | 'CANCELLED';
export interface TcFollowUp {
  id: string;
  customerId: string;
  customer: string;
  contact: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  services: string[];
  status: TcFollowUpStatus;
  /** SCHEDULED whose date has passed shows as DUE even before the scheduled job has run. */
  effectiveStatus: TcFollowUpStatus;
  dueAt: string | null;
  eligibleAt: string;
  reason: string | null;
  lastOutcome: TcFollowUpOutcome | null;
  assignedTo: { id: string; name: string } | null;
  handedOverBy: string | null;
  handoverNote: string | null;
  contacts: number;
  lastContact: { at: string; outcome: TcFollowUpOutcome; channel: FollowUpChannel; note: string | null } | null;
  cancelledReason: string | null;
}
export interface WorkflowSettings {
  /** null until the Super Admin sets it: the business has not decided how many days the consultant waits. */
  tcFollowupDelayDays: number | null;
  updatedAt: string;
  canEdit: boolean;
  /** Follow-ups waiting for the delay to be set (in the caller's scope). */
  awaiting: number;
}


// ---------------------------------------------------------------------------
// Accounts: Customer-wise Revenue (migration 20261209000200). Purchased, invoiced, collected, pending and outstanding are different things.
// ---------------------------------------------------------------------------
export const CUSTOMER_REVENUE_SORTS = ['PURCHASED', 'INVOICED', 'COLLECTED', 'PENDING', 'OUTSTANDING', 'ORDERS', 'NAME'] as const;
export type CustomerRevenueSort = (typeof CUSTOMER_REVENUE_SORTS)[number];
export interface CustomerRevenueRow {
  customerId: string;
  code: string | null;
  name: string;
  company: string | null;
  services: string[];
  orders: number;
  /** What was ordered (billed on the customer's orders). Not income. */
  purchased: number;
  /** What the customer's non-cancelled invoices add up to. Not income. */
  invoiced: number;
  invoiceCount: number;
  /** GST on those invoices. */
  gstInvoiced: number;
  /** Verified money received: the only figure that is collected income. */
  collected: number;
  /** Recorded but not yet verified. */
  pending: number;
  refunded: number;
  /** Per order: ordered - collected (never below zero), added up. */
  outstanding: number;
  /** Verified money in the ledger that sits on no known order (shown apart, never added to an order). */
  receiptsWithoutOrder: number;
  lastOrderAt: string | null;
}
export interface CustomerRevenuePage {
  total: number;
  page: number;
  pageSize: number;
  totals: { customers: number; orders: number; purchased: number; invoiced: number; collected: number; pending: number; refunded: number; outstanding: number; receiptsWithoutOrder: number };
  top: { customerId: string; name: string; purchased: number; collected: number }[];
  items: CustomerRevenueRow[];
}

// ---------------------------------------------------------------------------
// Accounts: the e-mails to Department Heads about payments and expenses (migration 20261209000300)
// ---------------------------------------------------------------------------
export type FinanceMailStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'NO_RECIPIENT' | 'CANCELLED';
export interface FinanceMailItem {
  id: string;
  kind: 'PAYMENT_RECORDED' | 'PAYMENT_VERIFIED' | 'EXPENSE_ADDED';
  status: FinanceMailStatus;
  detail: string | null;
  attempts: number;
  department: string;
  departmentId: string;
  recipient: string | null;
  to: string | null;
  sentAt: string | null;
  createdAt: string;
  customer: string | null;
  amount: number | null;
  canRetry: boolean;
}
export interface FinanceMailList {
  counts: Partial<Record<FinanceMailStatus, number>>;
  items: FinanceMailItem[];
}

// ---------------------------------------------------------------------------
// Employee issues and HR meeting requests (one page for Team Members, Team Leads and Department Heads; two sections for HR)
// ---------------------------------------------------------------------------
export const ISSUE_CATEGORIES = ['WORKPLACE', 'HR_POLICY', 'ATTENDANCE_LEAVE', 'SALARY_PAYROLL', 'TEAM_MANAGEMENT', 'TECHNICAL_SYSTEM', 'FACILITIES', 'OTHER'] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];
export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  WORKPLACE: 'Workplace Issue', HR_POLICY: 'HR or Policy Concern', ATTENDANCE_LEAVE: 'Attendance or Leave', SALARY_PAYROLL: 'Salary or Payroll',
  TEAM_MANAGEMENT: 'Team or Management Concern', TECHNICAL_SYSTEM: 'Technical or System Issue', FACILITIES: 'Workplace Facilities', OTHER: 'Other'
};
export const ISSUE_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];
export const ISSUE_PRIORITY_LABELS: Record<IssuePriority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };
export const ISSUE_STATUSES = ['NEW', 'IN_PROGRESS', 'AWAITING_EMPLOYEE', 'RESOLVED', 'CLOSED'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
/** HR's wording; the employee's own page says "Waiting for your reply" for AWAITING_EMPLOYEE. */
export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  NEW: 'New', IN_PROGRESS: 'In Progress', AWAITING_EMPLOYEE: 'Awaiting Employee Response', RESOLVED: 'Resolved', CLOSED: 'Closed'
};
export const MEETING_CATEGORIES = ['HR_CONCERN', 'WORKPLACE_ISSUE', 'ATTENDANCE_LEAVE', 'SALARY_PAYROLL', 'MANAGEMENT', 'PERSONAL_CONFIDENTIAL', 'OTHER'] as const;
export type MeetingCategory = (typeof MEETING_CATEGORIES)[number];
export const MEETING_CATEGORY_LABELS: Record<MeetingCategory, string> = {
  HR_CONCERN: 'HR Concern', WORKPLACE_ISSUE: 'Workplace Issue', ATTENDANCE_LEAVE: 'Attendance or Leave', SALARY_PAYROLL: 'Salary or Payroll',
  MANAGEMENT: 'Management Discussion', PERSONAL_CONFIDENTIAL: 'Personal or Confidential Concern', OTHER: 'Other'
};
export const MEETING_STATUSES = ['PENDING', 'SCHEDULED', 'ALTERNATIVE_PROPOSED', 'DECLINED', 'CANCELLED', 'COMPLETED'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  PENDING: 'Pending', SCHEDULED: 'Scheduled', ALTERNATIVE_PROPOSED: 'Another time proposed', DECLINED: 'Declined', CANCELLED: 'Cancelled', COMPLETED: 'Completed'
};
export const MEETING_MODES = ['IN_PERSON', 'ONLINE'] as const;
export type MeetingMode = (typeof MEETING_MODES)[number];
export const MEETING_MODE_LABELS: Record<MeetingMode, string> = { IN_PERSON: 'In Person', ONLINE: 'Online' };
/** What HR can do with a meeting request (the database checks each against the request's current status). */
export const MEETING_ACTIONS = ['APPROVE', 'DECLINE', 'PROPOSE', 'RESCHEDULE', 'CANCEL', 'COMPLETE'] as const;
export type MeetingAction = (typeof MEETING_ACTIONS)[number];

export interface CaseEmployee { id: string; name: string; employeeCode: string; departmentId: string | null; department: string | null; designation: string | null }
export interface CaseHr { id: string; name: string }
/** The employee details a form shows (read from the signed-in employee's own profile). */
export interface CaseMyDetails { id: string; name: string; code: string; departmentId: string | null; department: string | null; designation: string | null }
export interface EmployeeIssue {
  id: string;
  reference: string;
  title: string;
  category: IssueCategory;
  priority: IssuePriority;
  status: IssueStatus;
  /** Only in the detail (the lists never carry the text). */
  description: string | null;
  preferredResolution: string | null;
  hrResponse: string | null;
  hrResponseAt: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  assignedHr: CaseHr | null;
  employee: CaseEmployee;
  /** Set when a submission was recognised as one that already exists. */
  duplicate?: boolean;
  /** Issue routing (20270128000200): an employee issue goes to HR; HR may escalate it to the Developer Team (one linked issue) */
  recipient?: 'HR';
  routing?: 'WITH_HR' | 'ESCALATED_TO_DEVELOPERS';
  escalation?: { bugId: string; reference: string; status: DevBugStatus; assigneeName: string | null; resolutionNote: string | null;
    updatedAt: string; escalatedAt: string | null; escalatedBy: string | null } | null;
}
export interface CaseEvent {
  id: number;
  kind: string;
  /** EMPLOYEE: the employee reads it; HR: an internal note, only HR ever gets it. */
  visibility: 'EMPLOYEE' | 'HR';
  side: 'EMPLOYEE' | 'HR' | 'DEVELOPER';
  actorName: string | null;
  body: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
}
export interface IssueAttachment { id: string; name: string; mime: string; size: number; eventId: number | null; createdAt: string }
export interface EmployeeIssueDetail { issue: EmployeeIssue; events: CaseEvent[]; attachments: IssueAttachment[];
  /** HR: what the Developer Team told the reporter about the escalated issue (status changes, replies), never internal comments */
  escalationHistory?: DevBugHistoryEntry[]; duplicate?: boolean }
export interface EmployeeIssueList { items: EmployeeIssue[]; total: number; limit: number; offset: number }
export interface EmployeeIssueOverview { total: number; new: number; inProgress: number; awaiting: number; resolved: number; closed: number; urgent: number; escalated?: number }
export interface HrAssignee { id: string; name: string; designation: string }
export interface CaseDepartment { id: string; name: string }
export interface IssueUploadTicket {
  attachment: { id: string; name: string; mime: string; size: number };
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}

export interface EmployeeMeeting {
  id: string;
  reference: string;
  subject: string;
  category: MeetingCategory;
  status: MeetingStatus;
  description: string | null;
  notes: string | null;
  preferredDate: string;
  preferredTime: string;
  mode: MeetingMode;
  confirmedDate: string | null;
  confirmedTime: string | null;
  confirmedMode: MeetingMode | null;
  location: string | null;
  link: string | null;
  instructions: string | null;
  proposedDate: string | null;
  proposedTime: string | null;
  hrResponse: string | null;
  hrResponseAt: string | null;
  /** Why it was declined, cancelled or rescheduled. */
  reason: string | null;
  /** HR only: what was discussed and what happens next (null for the employee). */
  outcome: string | null;
  followUp: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  assignedHr: CaseHr | null;
  employee: CaseEmployee;
  duplicate?: boolean;
}
export interface EmployeeMeetingDetail { meeting: EmployeeMeeting; events: CaseEvent[] }
export interface EmployeeMeetingList { items: EmployeeMeeting[]; total: number; limit: number; offset: number }
export interface EmployeeMeetingOverview { total: number; pending: number; scheduled: number; completed: number; declinedOrCancelled: number }

// ---- Employee approval hierarchy ---------------------------------------------------------------------------------------------------------
export type EmployeeRequestRoleKey = 'OPERATIONS_HEAD' | 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
export type EmployeeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface EmployeeRequest {
  id: string;
  status: EmployeeRequestStatus;
  source: 'HR' | 'MANAGER';
  attempt: number;
  resubmissionOf: string | null;
  requestedRole: EmployeeRequestRoleKey;
  department: { id: string; name: string; slug: string } | null;
  division: 'SALES' | 'SUPPORT' | 'GENERAL' | null;
  employee: { id: string; name: string; email: string; status: string; designation: string | null; joiningDate: string | null; contactNumber: string | null; employeeCode: string | null } | null;
  submittedBy: { id: string; name: string } | null;
  submittedAt: string;
  approverKind: 'SUPER_ADMIN' | 'OPERATIONS_HEAD' | 'DEPARTMENT_HEAD' | null;
  approver: { id: string; name: string } | null;
  /** A Department Head request in a department nobody is accountable for yet: it waits for the Super Admin to name the Operations Head. */
  awaitingOwner: boolean;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** The signed-in person is the right approver and the request is still pending. */
  canDecide: boolean;
  history?: { id: string; attempt: number; status: EmployeeRequestStatus; decidedAt: string | null; decisionNote: string | null; decidedBy: string | null; submittedAt: string }[];
}

export interface OperationsHeadAdmin {
  id: string;
  name: string;
  email: string;
  status: string;
  homeDepartment: { id: string; name: string } | null;
  /** The operations function (20261224000100): SALES, SUPPORT, or null = both. Absent on an older database. */
  function?: OperationsFunction;
  /** `function`: what the person reaches in that department; `narrowed`: a narrower side set for that department only. */
  departments: { id: string; name: string; slug: string; primary: boolean; function?: OperationsFunction; narrowed?: OperationsFunction }[];
  pendingApprovals: number;
  lastLoginAt: string | null;
}
export interface OperationsHeadsAdmin {
  heads: OperationsHeadAdmin[];
  /** Departments nobody is accountable for: a Department Head request there cannot be routed. */
  unowned: { id: string; name: string; pendingRequests: number }[];
  departments: { id: string; name: string; slug: string; owner: { id: string; name: string } | null }[];
}
export interface OperationsActivityEntry { at: string; action?: string; type?: string; reference: string; department: string | null; by?: string | null; departmentHead?: string | null; outcome?: string }

export interface OperationsDashboardDepartment {
  id: string;
  name: string;
  slug: string;
  accountable: boolean;
  departmentHeads: { id: string; name: string; email: string; status: string; side: string | null; lastLoginAt: string | null }[];
  teamLeads: number;
  teamMembers: number;
  awaitingAssignment: number;
  pendingDepartmentHeadApprovals: number;
  leads: number;
  onboarding: number;
  customers: number;
  awaitingDepartmentHead: number;
  withVerifier: number;
}
export interface OperationsDashboard {
  departments: OperationsDashboardDepartment[];
  totals: { departments: number; departmentHeads: number; teamLeads: number; teamMembers: number; awaitingAssignment: number; pendingDepartmentHeadApprovals: number };
}
export interface OperationsDepartmentDetail {
  teamLeads: { id: string; name: string; team: string | null; division: string | null; members: number }[];
  awaitingAssignment: { id: string; name: string; email: string; approvedAt: string | null }[];
}

export type DirectoryMemberState = 'AWAITING_ASSIGNMENT' | 'ASSIGNED' | 'INACTIVE';
export interface DepartmentDirectoryMember {
  id: string;
  name: string;
  email: string;
  status: string;
  approvedAt: string | null;
  team: { id: string; name: string; division: string; isPool: boolean };
  lead: { id: string; name: string } | null;
  state: DirectoryMemberState;
  lastAssignment: { kind: string; at: string; by: string | null } | null;
}
export interface DepartmentEmployeeDirectory {
  department: { id: string; name: string } | null;
  headDivision: string | null;
  members: DepartmentDirectoryMember[];
  leads: { id: string; name: string; status: string; team: { id: string; name: string; division: string }; members: number }[];
}
export interface TeamAssignmentRecord { id: string; kind: string; note: string | null; createdAt: string; fromTeam: string | null; toTeam: string | null; lead: string | null; assignedBy: string | null }

// ---- Work reports (Team Member -> Team Lead -> Department Head -> Operations Head) ----
export type { ReportKind, ReportPeriodType, ReportStatus } from './reportFields.js';
import type { ReportFieldKey, ReportKind as WorkReportKind, ReportPeriodType as WorkReportPeriod, ReportStatus as WorkReportStatus, WeeklyReportStatus, PerformanceStage } from './reportFields.js';

export interface ReportAttachment { name?: string; url: string }
/** A task of the member as it was when the report was saved (the real record lives in work_tasks). */
export interface WorkReportTask { id: string; title: string; status: string; priority?: string; dueDate?: string | null; completedAt?: string | null }
export type WorkReportContent = Partial<Record<ReportFieldKey, string>> & { attachments?: ReportAttachment[]; assignedTasks?: WorkReportTask[]; completedTasks?: WorkReportTask[];
  /** (20270312000100) the daily report's Work Pending (Work Completed is `workCompleted`, the Additional Note is `remarks`). */
  pendingWork?: string };
/** One task the member can pick for a report (work_reports_my_tasks). */
export interface ReportTaskOption { id: string; title: string; status: string; priority: string; dueDate: string | null; progress: number; completedAt: string | null; assignedAt: string }
export type ReportApprovalStage = 'TEAM_LEAD' | 'DEPARTMENT_HEAD';
export type ReportStageStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVISION_REQUIRED';

/** A report as the lists show it (a short excerpt instead of the whole content). */
export interface WorkReportSummary {
  id: string;
  kind: WorkReportKind;
  authorId: string | null;
  author: string;
  designation: string | null;
  departmentId: string;
  department: string | null;
  teamId: string | null;
  team: string | null;
  title: string;
  reportDate: string;
  periodType: WorkReportPeriod;
  periodStart: string;
  periodEnd: string;
  status: WorkReportStatus;
  revision: number;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  createdAt: string;
  updatedAt: string;
  excerpt: string;
  /** The standard form: how many tasks were assigned / completed and the short remark. */
  assignedCount?: number;
  completedCount?: number;
  remarks?: string;
  /** Team Member reports: the two approval stages (each with its own reviewer, time and comment). Absent on a database without the second migration. */
  teamLead?: string | null;
  tlStatus?: ReportStageStatus | null;
  tlReviewer?: string | null;
  tlReviewedAt?: string | null;
  tlComment?: string | null;
  dhStatus?: ReportStageStatus | null;
  dhReviewer?: string | null;
  dhReviewedAt?: string | null;
  dhComment?: string | null;
  /** Which stage made the last decision (shown with a rejection or a revision request). */
  decisionStage?: ReportApprovalStage | null;
}
export interface WorkReportEvent {
  at: string;
  actor: string;
  action: 'CREATED' | 'SUBMITTED' | 'RESUBMITTED' | 'OPENED' | 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  fromStatus: string | null;
  toStatus: string | null;
  comment: string | null;
  revision: number;
  stage?: ReportApprovalStage | null;
}
export interface WorkReportDetail extends WorkReportSummary {
  content: WorkReportContent;
  canEdit?: boolean;
  canReview?: boolean;
  /** Which approval the caller may give right now (Team Lead or Department Head). */
  reviewStage?: ReportApprovalStage | null;
  events?: WorkReportEvent[];
}
export type ReportLevel = 'MEMBER' | 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'SUPER_ADMIN';
export interface ReportContext {
  level: ReportLevel;
  canWrite: boolean;
  name: string;
  team: string | null;
  reportsTo: { id: string; name: string }[];
  /** (20270401000100) Everyone a submitted report becomes visible to at once (Team Lead, Department Head(s), Operations Head). Older databases: absent. */
  visibleTo?: { id: string; name: string; role: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' }[];
  pendingReview: number;
  /** Department Head: Team Lead reports waiting / Team Member reports the Team Leads approved and that wait for the head. */
  pendingLeadReports?: number;
  pendingMemberApprovals?: number;
  /** Department Head: weekly reports sent back; Operations Head: weekly reports waiting for approval. */
  weeklyPending?: number;
  needsRevision: number;
  badge: number;
}
/** The Team Member reports a Department Head approves (stage 2), with the counts per status. */
export interface MemberApprovalList {
  items: WorkReportDetail[];
  counts: Partial<Record<WorkReportStatus, number>>;
}
export interface ReportInbox {
  items: WorkReportSummary[];
  counts: Partial<Record<WorkReportStatus, number>>;
}
/** pending = not finished (either stage); pendingTl / pendingDh say which stage it waits at. approved = fully approved (both stages). */
export interface ReportCounts { submitted: number; approved: number; pending: number; revision: number; rejected: number; pendingTl?: number; pendingDh?: number }
/** One Team Lead's box: the lead's own reports and the team's member reports with their true status (fully approved only after both approvals). */
export interface TeamLeadBox {
  leadId: string;
  lead: string;
  teamId: string | null;
  team: string | null;
  totalMembers: number;
  counts: ReportCounts;
  leadReports: WorkReportDetail[];
  memberReports: WorkReportDetail[];
  /** Status of the lead's own report in the period, shown even while the reports themselves are not released. */
  leadReportStatus: WorkReportStatus | null;
  lastSubmittedAt: string | null;
}
export interface TeamBoxMember {
  id: string;
  name: string;
  designation: string | null;
  counts: ReportCounts;
  reports: WorkReportSummary[];
}
export interface TeamReportBox {
  teamId: string | null;
  team: string | null;
  teamLead: string;
  periodStart: string;
  periodEnd: string;
  totalMembers: number;
  counts: ReportCounts;
  members: TeamBoxMember[];
  myReports: WorkReportSummary[];
}
export interface ReportPackage {
  status: WeeklyReportStatus | 'NOT_SUBMITTED';
  id?: string;
  title?: string | null;
  assignedOverview?: string | null;
  completedOverview?: string | null;
  /** (20270308000100) */
  pendingOverview?: string | null;
  achievements?: string | null;
  challenges?: string | null;
  note?: string | null;
  revision?: number;
  submittedBy?: string | null;
  submittedAt?: string;
  periodType?: WorkReportPeriod;
  periodStart?: string;
  periodEnd?: string;
  /** The figures stored when the Department Head submitted the week. */
  stats?: ReportStats | null;
  ohReviewer?: string | null;
  ohReviewedAt?: string | null;
  ohComment?: string | null;
  sentToHrAt?: string | null;
  hrCompletedAt?: string | null;
  /** The function of the week (20261230000200): SALES / SUPPORT, or ALL for the whole department. */
  function?: WeeklyReportFunction;
  events?: { at: string; actor: string; action: string; fromStatus: string | null; toStatus: string | null; comment: string | null; revision: number }[];
}
export interface DepartmentReportBox {
  departmentId: string;
  department: string | null;
  departmentHead: string;
  periodStart: string;
  periodEnd: string;
  teams: TeamLeadBox[];
  package: ReportPackage;
  myReports: WorkReportSummary[];
}
export interface OperationsDepartmentRow {
  id: string;
  name: string;
  slug: string;
  departmentHeads: string[];
  teamLeads: number;
  teamMembers: number;
  counts: {
    submitted: number;
    memberApproved: number;
    memberPending: number;
    memberPendingTl?: number;
    memberPendingDh?: number;
    memberRevision?: number;
    memberRejected?: number;
    teamLeadReports: number;
    headReports: number;
    headPending: number;
  };
  headReportStatus: WorkReportStatus | null;
  lastSubmittedAt: string | null;
  package: ReportPackage;
}
export interface OperationsReportBoard { periodStart: string; periodEnd: string; departments: OperationsDepartmentRow[] }
export interface ReportsDepartmentDetail {
  departmentId: string;
  department: string | null;
  periodStart: string;
  periodEnd: string;
  package: ReportPackage;
  /** False until the Department Head forwards the package for the period: only counts are shown before that. */
  released: boolean;
  packages: { id: string; periodType: WorkReportPeriod; periodStart: string; periodEnd: string; submittedAt: string; status?: WeeklyReportStatus }[];
  /** The period's figures worked out from the individual reports (team by team inside). */
  stats?: ReportStats;
  departmentHeads: { id: string; name: string; designation: string | null; reports: WorkReportSummary[] }[];
  teamLeads: TeamLeadBox[];
}

// ---------------------------------------------------------------------------
// Technical Consultant and Meta Verifier: two independent statuses on one customer
// ---------------------------------------------------------------------------
export const TC_WORKFLOW_STATUSES = [
  'NEW_LEAD', 'VERIFICATION_PENDING', 'VERIFICATION_IN_PROGRESS', 'ADDON_SERVICES_RECOMMENDED', 'WAITING_FOR_CUSTOMER_PURCHASE',
  'PAYMENT_CONFIRMATION_PENDING', 'ADDON_PURCHASED', 'TECHNICAL_PROCESSING', 'COMPLETED', 'ON_HOLD'
] as const;
export type TcWorkflowStatus = (typeof TC_WORKFLOW_STATUSES)[number];
export const META_WORKFLOW_STATUSES = [
  'ONBOARDING_PENDING', 'ONBOARDING_IN_PROGRESS', 'DOCUMENTS_PENDING', 'VERIFICATION_PENDING', 'ONBOARDING_COMPLETED', 'REJECTED', 'ON_HOLD'
] as const;
export type MetaWorkflowStatus = (typeof META_WORKFLOW_STATUSES)[number];
/** The statuses a person may choose; the others (New Lead, Payment Confirmation Pending, Add-on Purchased) follow Sales and Accounts. */
export const TC_MANUAL_STATUSES: readonly TcWorkflowStatus[] = [
  'VERIFICATION_PENDING', 'VERIFICATION_IN_PROGRESS', 'ADDON_SERVICES_RECOMMENDED', 'WAITING_FOR_CUSTOMER_PURCHASE', 'TECHNICAL_PROCESSING', 'COMPLETED', 'ON_HOLD'
];
export const TC_STATUS_LABELS: Record<TcWorkflowStatus, string> = {
  NEW_LEAD: 'New Lead', VERIFICATION_PENDING: 'Verification Pending', VERIFICATION_IN_PROGRESS: 'Verification In Progress',
  ADDON_SERVICES_RECOMMENDED: 'Add-on Services Recommended', WAITING_FOR_CUSTOMER_PURCHASE: 'Waiting for Customer Purchase',
  PAYMENT_CONFIRMATION_PENDING: 'Payment Confirmation Pending', ADDON_PURCHASED: 'Add-on Purchased', TECHNICAL_PROCESSING: 'Technical Processing',
  COMPLETED: 'Completed', ON_HOLD: 'On Hold'
};
export const META_STATUS_LABELS: Record<MetaWorkflowStatus, string> = {
  ONBOARDING_PENDING: 'Onboarding Pending', ONBOARDING_IN_PROGRESS: 'Onboarding In Progress', DOCUMENTS_PENDING: 'Documents Pending',
  VERIFICATION_PENDING: 'Verification Pending', ONBOARDING_COMPLETED: 'Onboarding Completed', REJECTED: 'Rejected', ON_HOLD: 'On Hold'
};

export interface WorkflowHistoryEntry {
  track: 'TECHNICAL_CONSULTANT' | 'META_VERIFIER';
  from: string | null;
  to: string;
  source: 'SYSTEM' | 'USER';
  by: string | null;
  note: string | null;
  at: string;
}
export interface CustomerWorkflow {
  customerId: string;
  technicalConsultant: { status: TcWorkflowStatus; since: string | null; note: string | null; by: string | null; source: 'SYSTEM' | 'USER'; sentBySales: boolean };
  metaVerifier: { applicable: boolean; status: MetaWorkflowStatus | null; since: string | null; note: string | null; by: string | null; source: 'SYSTEM' | 'USER' };
  canSetTechnicalConsultant: boolean;
  canSetMetaVerifier: boolean;
  addon: { latestStatus: string | null; open: boolean; addonsRequired: boolean | null; paymentPending: boolean };
  onboarding: { handedOver: boolean; itemsTotal: number | null; itemsVerified: number | null };
  history: WorkflowHistoryEntry[];
}
export type CustomerWorkflowStatuses = Record<string, { technicalConsultant: TcWorkflowStatus; metaVerifier: MetaWorkflowStatus | null }>;

// Top Performers & Rankings (monthly scores from the task and approved report records, AI evaluations, monthly recognition)
// ---------------------------------------------------------------------------
export type PerformerRoleKind = 'MEMBER' | 'TEAM_LEAD';
export type PerformerStatus = 'RANKED' | 'INSUFFICIENT_DATA';
export type PerformerTrend = 'IMPROVING' | 'DECLINING' | 'STEADY';
export type PerformerAwardType = 'EMPLOYEE_OF_MONTH' | 'TOP_EMPLOYEE' | 'BEST_TEAM_LEAD' | 'MOST_IMPROVED' | 'HIGHEST_COMPLETION' | 'BEST_REPORT_CONSISTENCY';
export type PerformerRecognitionStatus = 'RECOMMENDED' | 'APPROVED' | 'REJECTED';

export interface PerformerComponent {
  key: string;
  label: string;
  weight: number;
  /** 0 to 100, or null when there is no data for this measure (it is then left out of the score). */
  value: number | null;
  detail: string;
}
export interface PerformerEvaluation {
  summary: string | null;
  strengths: string[];
  improvementAreas: string[];
  whyRanked: string | null;
  source: 'AI' | 'RULES' | null;
  status: 'PENDING' | 'OK' | 'FAILED' | 'NOT_CONFIGURED';
  /** false when the figures changed after this was written (a new one is on its way). */
  current: boolean;
}
export interface PerformerMetrics {
  tasks: {
    assigned: number; completed: number; judged: number; judgedDone: number; weightedDone: number; onTime: number; late: number;
    completionPct: number | null;
    excluded: { duplicates: number; instant: number; delegated: number; blocked: number };
  };
  reports: { approved: number; pending: number; rejected: number; revision: number; coveragePct: number | null; quality: number | null; workingDays: number; coveredDays: number };
  team: { members: number; assigned: number; judged: number; judgedDone: number; weightedDone: number; completionPct: number | null; reviewsTimely: number; reviewsLate: number } | null;
  weightedCompletionPct: number | null;
  productivityPct: number | null;
  weightPresent: number;
}
export interface PerformerCard {
  scoreId: string;
  profileId: string;
  name: string;
  designation: string;
  roleKind: PerformerRoleKind;
  avatarUrl: string | null;
  teamId: string | null;
  teamName: string | null;
  status: PerformerStatus;
  score: number | null;
  rank: number | null;
  previousScore: number | null;
  change: number | null;
  trend: PerformerTrend | null;
  metrics: PerformerMetrics;
  components: PerformerComponent[];
  insufficientReasons: string[];
  evaluation: PerformerEvaluation | null;
  departmentName?: string;
  departmentId?: string;
}
export interface PerformerRecognition {
  id: string;
  departmentId: string;
  departmentName?: string;
  month: string;
  awardType: PerformerAwardType;
  place: number;
  profileId: string;
  name: string;
  avatarUrl: string | null;
  designation: string;
  score: number | null;
  value: number | null;
  reason: string;
  status: PerformerRecognitionStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  summary: string | null;
}
export interface PerformerMethodology {
  member: { key: string; label: string; weight: number }[];
  teamLead: { key: string; label: string; weight: number }[];
  thresholds: { minJudgedTasks: number; minWeightPresent: number; minRankedForAwards: number; trendPoints: number; reviewHours: number };
  rules: string[];
}
export interface PerformersDepartment {
  department: { id: string; name: string };
  month: string;
  monthEnd: string;
  today: string;
  monthClosed: boolean;
  canDecide: boolean;
  level: string;
  summary: { people: number; ranked: number; insufficient: number; avgScore: number | null; taskCompletionPct: number | null; reportCoveragePct: number | null; previousAvgScore: number | null };
  evaluationsPending: number;
  employees: PerformerCard[];
  teamLeads: PerformerCard[];
  recognitions: PerformerRecognition[];
  approvedHistory: PerformerRecognition[];
  monthly: { month: string; avgScore: number | null; ranked: number; taskCompletionPct: number | null }[];
  quarterly: { quarterStart: string; avgScore: number | null; ranked: number }[];
  methodology: PerformerMethodology;
}
export interface PerformersCompanyDepartment {
  id: string;
  name: string;
  people: number;
  ranked: number;
  insufficient: number;
  avgScore: number | null;
  previousAvgScore: number | null;
  taskCompletionPct: number | null;
  reportCoveragePct: number | null;
  topEmployee: { name: string; score: number } | null;
  topTeamLead: { name: string; score: number } | null;
  pendingRecommendations: number;
  approvedRecognitions: number;
}
export interface PerformersCompany {
  month: string;
  monthEnd: string;
  monthClosed: boolean;
  level: string;
  departments: PerformersCompanyDepartment[];
  topEmployees: PerformerCard[];
  topTeamLeads: PerformerCard[];
  trends: { departmentId: string; name: string; points: { month: string; avgScore: number | null }[] }[];
  recognitions: PerformerRecognition[];
  methodology: PerformerMethodology;
}
export interface PerformerEvaluationRun {
  written: number;
  ai: { configured: boolean; ok: number; failed: number };
  data: PerformersDepartment;
}

// Candidate careers portal — independent from staff and customer memberships.
export interface CareerProfile {
  id: string; email: string; name: string; phone: string; city: string; state: string;
  education: string; experience: string; skills: string; bio: string; version: number;
}
export interface CareerJob {
  id: string; title: string; description: string; location: string; employment_type: 'FULL_TIME' | 'PART_TIME' | 'INTERNSHIP' | 'CONTRACT';
  closes_at: string | null; position_id?: string; published?: boolean; version?: number;
  /** Vacancy fields (the HR Recruiter workspace); present on staff reads. */
  openings?: number; vacancy_status?: VacancyStatus; responsible_id?: string | null; qualifications?: string | null; skills?: string | null; experience?: string | null;
  required_steps?: ('CALL' | 'ASSESSMENT' | 'INTERVIEW')[];
  /** Job catalogue (public): a stable code, the team, how the work is done, pay, lists (one item per line) and when the job first went live. */
  code?: string; team?: string | null; work_mode?: CareerWorkMode | null; salary_text?: string | null;
  responsibilities?: string | null; benefits?: string | null; published_at?: string | null;
}
export type CareerWorkMode = 'REMOTE' | 'HYBRID' | 'ONSITE';
/** The values that exist among the open jobs, with how many jobs each has - for filter chips. */
export interface CareerJobFacet { value: string; count: number }
export interface CareerJobList {
  items: CareerJob[]; total: number;
  facets?: { teams: CareerJobFacet[]; locations: CareerJobFacet[]; modes: CareerJobFacet[] };
}
export interface CareerFile {
  id: string; file_name: string; size_bytes: number; created_at: string;
  status?: 'PENDING' | 'READY' | 'ABORTED'; storage_provider?: 'SUPABASE' | 'R2'; storage_bucket?: string; storage_path?: string;
}
export interface CareerApplication {
  id: string; posting_id: string; stage: string; candidate_message: string | null; version: number; created_at: string;
  snapshot: { profile: CareerProfile; job: CareerJob; resume_id: string };
  timeline: { kind: string; created_at: string }[];
}
export interface CareerUpload {
  file: CareerFile; bucket: string; path: string; provider: 'SUPABASE' | 'R2'; token?: string;
  upload?: { url: string; headers: Record<string,string> };
}
export interface CareerQuestion { prompt: string; options: string[]; correct?: number }
export interface CareerTest { id: string; title: string; duration_minutes: number; pass_percent: number; question_count: number }
export interface CareerAttempt {
 id: string; application_id: string; title: string; available_until: string; duration_minutes?: number; question_count?: number;
 started_at: string | null; deadline: string | null; submitted_at: string | null; score: number | null; passed: boolean | null;
 version: number; answers?: Record<string,number>; questions?: CareerQuestion[]; server_time?: string;
 /** HR's "Instructions for the candidate" of the question set (what to study, what to keep ready); null when none. Absent before migration 20270605000300. */
 instructions?: string | null;
}
export interface CareerInterview {
 id: string; application_id: string; round: 'HR'|'DEPARTMENT_HEAD'|'MANAGEMENT'; scheduled_at: string; location: string;
 status: 'SCHEDULED'|'COMPLETED'|'CANCELLED'; recommendation?: 'PROCEED'|'REJECT'|'HOLD'; internal_feedback?: string; version?: number;
}
export interface CareerStaffApplication extends CareerApplication { title: string; resume_id: string; hr_candidate_id: string; attempts: CareerAttempt[]; interviews: CareerInterview[]; offers:CareerOffer[]; documents:CareerDocument[] }
export interface CareerOffer {id:string;application_id:string;title:string;terms:string;expires_at:string;joining_date:string;status:'DRAFT'|'RELEASED'|'ACCEPTED'|'DECLINED'|'EXPIRED'|'WITHDRAWN';version:number}
export interface CareerDocument {id:string;application_id:string;title:string;file_id:string|null;status:'REQUESTED'|'UPLOADED'|'APPROVED'|'REJECTED';message:string|null;version:number}
export interface CareerTraining {id:string;application_id:string;title:string;start_date:string;status:string;days:{day_no:number;title:string;topics:string[];trainer_name:string|null;attendance:string|null;assessment_result:string|null;completed:boolean|null}[]}

// ---------------------------------------------------------------------------
// Company reporting: daily summary, weekly cycle, HR reviews, leaderboard, analysis
// ---------------------------------------------------------------------------
export interface ReportTeamStats {
  teamId: string; team: string; lead: string | null; members: number; expected: number; submitted: number; approved: number;
  pendingTl: number; pendingDh: number; assignedTasks: number; completedTasks: number; completionRate: number | null; compliance: number | null;
}
/** Report and task figures of a department (or of a Department Head's teams) in a period, worked out from the individual reports. */
export interface ReportStats {
  members: number; teamLeads: number; departmentHeads: number;
  expected: number; submitted: number; pendingTl: number; pendingDh: number; pendingOh: number; approved: number; revision: number; rejected: number;
  assignedTasks: number; completedTasks: number; completionRate: number | null; compliance: number | null;
  teams: ReportTeamStats[];
  missing: { id: string; name: string; designation: string | null; kind: WorkReportKind; expected: number }[];
}
export interface DailyDepartmentSummary extends ReportStats { date: string; departmentId: string; department: string | null }

export type WeeklyReportFunction = 'SALES' | 'SUPPORT' | 'ALL';
export interface WeeklyDepartmentReport {
  departmentId: string; department: string | null; departmentHead: string; weekStart: string; weekEnd: string;
  /** The function this week is for, the functions this head sends a week for, who approves it, and why it cannot be sent (20261230000200). */
  function?: WeeklyReportFunction; functions?: WeeklyReportFunction[]; reviewers?: { id: string; name: string }[]; routingIssue?: string | null;
  package: ReportPackage; stats: ReportStats;
  days: { date: string; workingDay: boolean; stats: ReportStats | null }[];
  canEdit: boolean;
  weeks: { weekStart: string; status: WeeklyReportStatus }[];
}
export interface WeeklyBoardDepartment {
  id: string; name: string; slug: string; departmentHeads: string[]; stats: ReportStats; package: ReportPackage;
  /** One row per department AND function (20261230000200); routingIssue only for the Super Admin. */
  function?: WeeklyReportFunction; key?: string; reviewers?: string[]; routingIssue?: string | null;
}
export interface WeeklyBoard { weekStart: string; weekEnd: string; departments: WeeklyBoardDepartment[]; pendingApprovals: number }
export interface WeeklyPendingItem { departmentId: string; department: string; function?: WeeklyReportFunction; package: ReportPackage }
/** The Super Admin's weekly report routing review (20261230000200). */
export interface WeeklyRoutingItem {
  departmentId: string; department: string; function: WeeklyReportFunction;
  departmentHeads: { id: string; name: string }[]; operationsHead: { id: string; name: string } | null;
  issue: 'MISSING' | 'INACTIVE' | 'CONFLICT' | null; detail: string | null;
}

export interface RatingScaleLevel { value: number; label: string }
export interface HrReviewCounts { expected: number; submitted: number; drafts: number }
export interface PersonStats {
  expected: number; submitted: number; approved: number; pendingTl: number; pendingDh: number; rejected: number; revisionNow: number; revisionRequests: number;
  tlApproved: number; dhApproved: number; onTime: number; assigned: number; completed: number; compliance: number | null;
  tasksAssigned: number; tasksCompleted: number; taskCompletionRate: number | null;
}
export interface HrReview {
  id: string; packageId: string; subjectId: string | null; subject: string; subjectKind: 'TEAM_MEMBER' | 'TEAM_LEAD';
  periodStart: string; periodEnd: string; status: 'DRAFT' | 'SUBMITTED';
  rating: number | null; ratingLabel: string | null; consistencyNote: string | null; workAssessment: string | null; comments: string | null; recommendations: string | null;
  reviewer: string; submittedAt: string | null; updatedAt: string; metrics: PersonStats | null;
  department?: string;
}
export interface HrPerson { id: string; name: string; designation: string | null; stats: PersonStats; review: HrReview | null }
export interface HrTeamLead extends HrPerson { teamId: string | null; team: string | null; teamStats: ReportTeamStats | null; members: HrPerson[] }
export interface HrReviewDepartmentRow {
  id: string; name: string; packageId: string; departmentHeads: string[]; package: ReportPackage; reviews: HrReviewCounts; teamLeads: number; teamMembers: number;
}
export interface HrReviewsOverview { weekStart: string | null; weekEnd: string | null; departments: HrReviewDepartmentRow[]; weeks: string[]; scale: RatingScaleLevel[] }
export interface HrReviewDepartment {
  package: ReportPackage; departmentId: string; department: string | null; periodStart: string; periodEnd: string; reviews: HrReviewCounts; stats: ReportStats;
  teamLeads: HrTeamLead[]; otherMembers: HrPerson[]; scale: RatingScaleLevel[]; canReview: boolean;
}
export interface HrReviewSaved extends HrReview { packageStatus: WeeklyReportStatus; reviews: HrReviewCounts }
export interface HrReviewLog { total: number; items: HrReview[] }

export interface ConsolidatedDepartment {
  packageId: string; departmentId: string; department: string; status: WeeklyReportStatus; revision: number; reviews: HrReviewCounts; complete: boolean;
  alreadySubmitted: boolean; openApprovals: number; openRevisions: number;
  missingReviews: { id: string; name: string; kind: string; draft: boolean | null }[];
}
export interface ConsolidatedReadiness {
  complete: ConsolidatedDepartment[]; pending: ConsolidatedDepartment[];
  notReceived: { departmentId: string; department: string; status: string }[];
}
export interface HrConsolidated {
  weekStart: string; weekEnd: string; readiness: ConsolidatedReadiness; stage: PerformanceStage; weeks: string[];
  report: { id: string; status: 'DRAFT' | 'SUBMITTED_TO_SUPERADMIN' | 'AI_ANALYSIS_COMPLETED'; note: string | null; revision: number; submittedBy: string | null; submittedAt: string | null; snapshot: ConsolidatedReadiness | null } | null;
}
export interface HrConsolidatedSaved { id: string; status: string; note: string | null; revision: number; submittedAt: string | null; submittedDepartments: number }

export interface SaConsolidatedListItem {
  id: string; weekStart: string; weekEnd: string; status: 'SUBMITTED_TO_SUPERADMIN' | 'AI_ANALYSIS_COMPLETED'; revision: number; note: string | null;
  submittedBy: string | null; submittedAt: string | null; snapshot: ConsolidatedReadiness | null; departments: number;
  analysis: { id: string; status: string; source: string; createdAt: string } | null;
}
export interface SaConsolidated extends Omit<SaConsolidatedListItem, 'analysis' | 'departments'> {
  departments: { packageId: string; departmentId: string; department: string; package: ReportPackage; departmentHeads: string[]; stats: ReportStats; reviews: HrReviewCounts; avgRating: number | null }[];
}

export interface ScoreComponent { key: string; label: string; value: number | null; weight: number; detail: string }
export interface LeaderboardRow {
  rank: number | null; id: string; employeeId: string; name: string; role: 'TEAM_MEMBER' | 'TEAM_LEAD' | 'DEPARTMENT_HEAD'; designation: string | null;
  departmentId: string; department: string; teamId: string | null; team: string | null; teamLead: string | null;
  assignedTasks: number; completedTasks: number; completionRate: number | null;
  reportsExpected: number; reportsSubmitted: number; compliance: number | null; onTimeRate: number | null; approvalRate: number | null;
  hrRating: number | null; hrRatingLabel: string | null; hrReviews: number;
  score: number | null; breakdown: ScoreComponent[]; status: 'RANKED' | 'INSUFFICIENT_DATA';
  category: 'STRONG' | 'AVERAGE' | 'NEEDS_ATTENTION' | 'INSUFFICIENT_DATA';
  previousScore: number | null; trend: 'IMPROVING' | 'STABLE' | 'DECLINING' | 'NO_TREND';
}
export interface LeaderboardDepartment {
  departmentId: string; department: string; score: number | null; status: 'RANKED' | 'INSUFFICIENT_DATA'; people: number; ranked: number; insufficient: number;
  assignedTasks: number; completedTasks: number; completionRate: number | null; reportsExpected: number; reportsSubmitted: number; compliance: number | null;
  hrRating: number | null; rank?: number | null;
}
export interface ScoringMethod { weights: Record<string, number>; minTasks: number; minExpectedReports: number; ratingScale: RatingScaleLevel[] }
export interface Leaderboard {
  category: string;
  period: { type: string; from: string; to: string; previousFrom: string; previousTo: string };
  rows: (LeaderboardRow | LeaderboardDepartment)[];
  insufficientData: LeaderboardRow[];
  departments: LeaderboardDepartment[];
  counts: { people: number; ranked: number; insufficient: number };
  methodology: ScoringMethod;
}
export interface LeaderboardOptions {
  departments: { id: string; name: string }[];
  teams: { id: string; name: string; departmentId: string }[];
  designations: string[];
  people: { id: string; name: string; role: string; departmentId: string; teamId: string | null }[];
  operationsHeads: { id: string; name: string }[];
  ratingScale: RatingScaleLevel[];
}
export interface EmployeeProfile {
  id: string; employeeId: string; name: string; role: string; designation: string | null; department: string; team: string | null; teamLead: string | null;
  period: { type: string; from: string; to: string };
  score: number | null; status: 'RANKED' | 'INSUFFICIENT_DATA'; category: string; breakdown: ScoreComponent[]; stats: PersonStats;
  weeks: { weekStart: string; weekEnd: string; score: number | null; status: string; completionRate: number | null; compliance: number | null; tasks: number; completed: number; submitted: number; expected: number }[];
  hrReviews: HrReview[];
  reports: WorkReportDetail[];
}
export interface ReportSettings {
  workingDays: number[]; weights: Record<string, number>; minTasks: number; minExpectedReports: number; ratingScale: RatingScaleLevel[]; canEdit: boolean; updatedAt: string;
}

/** One measurable fact the analysis is written from: it names the person / team / department, the numbers and the records it comes from. */
export interface AnalysisFact {
  factId: string; subjectType: 'PERSON' | 'TEAM' | 'DEPARTMENT'; subjectId: string; name: string; department?: string; team?: string | null; sources: string[];
  [metric: string]: unknown;
}
export interface AnalysisFacts {
  period: { from: string; to: string; days: number; previousFrom: string; previousTo: string };
  thresholds: Record<string, number>;
  counts: { people: number; ranked: number; insufficient: number };
  strongCompletion: AnalysisFact[]; lowCompletion: AnalysisFact[]; missingReports: AnalysisFact[]; repeatedRevisions: AnalysisFact[];
  wellPerformingTeams: AnalysisFact[]; taskGaps: AnalysisFact[]; performanceChanges: AnalysisFact[]; departmentDelays: AnalysisFact[];
  hrRatings: { departmentId: string; department: string; average: number; reviews: number }[];
}
export interface AnalysisNarrativeItem { text: string; factIds: string[] }
export interface AnalysisNarrative {
  summary: string;
  sections: { key: string; title: string; items: AnalysisNarrativeItem[] }[];
  limitations: string[];
}
export interface ReportAnalysis {
  id: string; periodStart: string; periodEnd: string; facts: AnalysisFacts; narrative: AnalysisNarrative; source: 'AI' | 'RULES';
  status: 'OK' | 'FAILED' | 'NOT_CONFIGURED'; model: string | null; error: string | null; createdAt: string;
}
export interface ReportAnalysisView { facts: AnalysisFacts; analysis: ReportAnalysis | null; aiConfigured: boolean }

// ---- HR Recruiter workspace ----------------------------------------------------------------------------------------------------------
export type RecruiterStage =
  | 'NEW_APPLICATION' | 'INITIAL_SCREENING' | 'CALL_SCHEDULED' | 'CALL_COMPLETED' | 'TEST_PENDING' | 'TEST_COMPLETED' | 'INTERVIEW_SCHEDULED'
  | 'INTERVIEW_COMPLETED' | 'SELECTION_REVIEW' | 'SELECTED' | 'REJECTED' | 'ON_HOLD' | 'WITHDRAWN';
export type VacancyStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'OPEN' | 'ON_HOLD' | 'CLOSED' | 'FILLED';
export interface RecruiterContext {
  id: string; name: string; email: string; designation: string; isRecruiter: boolean; isLeadership: boolean; /** An HR Assistant using the Recruitment Portal (migration 20261231000300). */ isAssistant?: boolean;
  newApplications: number; overdueFollowUps: number; vacanciesInQueue: number;
}
export interface RecruiterPerson { id: string; name: string }
/** One application as a list row or a pipeline card. */
export interface RecruiterApplicationRow {
  applicationId: string; candidateId: string | null; postingId: string; vacancy: string; department: string | null; designation: string | null;
  name: string; email: string; phone: string | null; appliedAt: string; status: string; version: number; stage: RecruiterStage;
  testStatus: 'NONE' | 'PENDING' | 'PASSED' | 'FAILED'; testScore: number | null; interviewStatus: 'NONE' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  callStatus: 'NONE' | 'SCHEDULED' | 'COMPLETED'; nextAt: string | null; nextKind: 'INTERVIEW' | 'CALL' | 'TEST' | null;
  recruiterId: string | null; recruiter: string | null; decision: 'SELECTED' | 'REJECTED' | null; decidedAt: string | null;
}
export interface RecruiterApplicationPage { total: number; page: number; pageSize: number; items: RecruiterApplicationRow[]; counts: Partial<Record<RecruiterStage, number>> }
export interface RecruiterVacancy {
  id: string; title: string; designation: string | null; departmentId: string | null; department: string | null; location: string; employmentType: string;
  openings: number; status: VacancyStatus; createdAt: string; closesAt: string | null; approvedAt: string | null; responsibleId: string | null;
  responsible: string | null; queue: boolean; applications: number; screening: number; interviewsScheduled: number; selected: number; remaining: number;
  requiredSteps: ('CALL' | 'ASSESSMENT' | 'INTERVIEW')[];
}
export interface RecruiterVacancyDetail extends RecruiterVacancy {
  description: string; qualifications: string | null; skills: string | null; experience: string | null; statusNote: string | null;
  /** Edit-form fields (migration 20261227000200; absent before it runs). */
  responsibilities?: string | null; workMode?: 'ONSITE' | 'HYBRID' | 'REMOTE' | null; version?: number; code?: string | null;
  canManage: boolean; canAct: boolean; candidates: RecruiterApplicationRow[];
}
export interface RecruiterOverview {
  kpis: {
    vacancies: number; applied: number; newApplications: number; callsPending: number; callsCompleted: number; testsPending: number;
    interviewsScheduled: number; interviewsCompleted: number; selected: number; rejected: number;
  };
  byVacancy: { postingId: string; vacancy: string; applications: number }[];
  byStage: Partial<Record<RecruiterStage, number>>;
  vacancyProgress: { postingId: string; vacancy: string; openings: number; applications: number; screening: number; interviews: number; selected: number; rejected: number }[];
  calls: { completed: number; pending: number };
  interviews: { completed: number; scheduled: number };
  recent: RecruiterApplicationRow[];
}
export interface RecruiterPipeline { stages: Partial<Record<RecruiterStage, { count: number; cards: RecruiterApplicationRow[] }>> }
export interface RecruiterCall {
  id: string; scheduledAt: string | null; calledAt: string | null; outcome: string | null; note: string | null; followUpDate: string | null; recruiter: string | null;
}
export interface RecruiterInterview {
  id: string; round: 'HR' | 'DEPARTMENT_HEAD' | 'MANAGEMENT'; scheduledAt: string; location: string; mode: string | null; interviewer: string | null;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED'; confirmedAt: string | null; bookedBy: 'HR' | 'CANDIDATE'; result: string | null; feedback: string | null;
  version: number; rescheduledFrom?: string | null;
}
export interface RecruiterDecisionRecord {
  id: string; seq: number; decision: 'SELECTED' | 'REJECTED'; category: string | null; reason: string | null; by: string | null; at: string; current: boolean; correctionReason: string | null;
}
export interface RecruiterApplicationDetail {
  summary: RecruiterApplicationRow;
  /** What the candidate submitted, as it was. Never edited by the recruiter. */
  submitted: {
    applicantId: string; name: string; email: string | null; phone: string | null; city: string | null; state: string | null; education: string | null;
    experience: string | null; skills: string | null; bio: string | null; candidateMessage: string | null; appliedAt: string; applicationId: string;
    candidateRecordId: string | null; resume: { id: string; fileName: string; sizeBytes: number } | null;
  };
  vacancy: RecruiterVacancy & { qualifications: string | null; skills: string | null; experience: string | null };
  documents: { id: string; title: string; status: string }[];
  assessments: { id: string; title: string; status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'; invitedUntil: string; startedAt: string | null; completedAt: string | null; score: number | null; passed: boolean | null; passPercent: number }[];
  calls: RecruiterCall[];
  interviews: RecruiterInterview[];
  history: { at: string; previous: string | null; new: string; by: string | null; comment: string | null }[];
  /** The recruiter's own internal notes and evaluations (apart from the candidate's data). */
  notes: { id: string; kind: 'NOTE' | 'EVALUATION'; body: string; author: string | null; at: string }[];
  decisions: RecruiterDecisionRecord[];
  review: { missingSteps: string[]; selectionReview: boolean; openings: number; selected: number; remaining: number };
  can: { decide: boolean; correct: boolean; current: 'SELECTED' | 'REJECTED' | null };
}
export interface RecruiterCallLists {
  upcoming: { id: string; applicationId: string; candidate: string; phone: string | null; vacancy: string; scheduledAt: string; overdue: boolean }[];
  followUps: { id: string; applicationId: string; candidate: string; phone: string | null; vacancy: string; followUpDate: string; overdue: boolean; outcome: string | null }[];
  recent: { id: string; applicationId: string; candidate: string; vacancy: string; calledAt: string; outcome: string; note: string | null; recruiter: string | null }[];
}
export interface RecruiterInterviewListItem extends RecruiterInterview { applicationId: string; candidate: string; vacancy: string }
export interface RecruiterDecisionListItem extends RecruiterApplicationRow {
  sortAt: string; missingSteps: string[]; openings: number; category: string | null; reason: string | null; decidedBy: string | null;
}
export interface RecruiterReports {
  totals: {
    vacancies: number; openVacancies: number; closedVacancies: number; applications: number; screened: number; callsCompleted: number;
    interviewsScheduled: number; interviewsCompleted: number; selected: number; rejected: number; onHold: number;
  };
  byStage: Partial<Record<RecruiterStage, number>>;
  vacancyProgress: { postingId: string; vacancy: string; department: string | null; status: VacancyStatus; openings: number; applications: number; selected: number; rejected: number; inProgress: number }[];
  recruiters: { recruiterId: string | null; recruiter: string | null; applications: number; selected: number; rejected: number; avgDaysToDecision: number | null }[];
  scope: 'OWN' | 'COMPANY';
}
export interface RecruiterFilterOptions {
  vacancies: { id: string; title: string }[]; departments: { id: string; name: string }[]; designations: string[]; recruiters: RecruiterPerson[]; people: RecruiterPerson[];
}
export interface RecruiterDecisionResult { id: string; decision: 'SELECTED' | 'REJECTED'; decidedAt: string; alreadyRecorded?: boolean; vacancyFilled?: boolean }
/** Technical outbox row (Super Admin API only; there is no screen for it). Never carries a message body, a credential or a token. */
export interface RecruitmentEmailRecord {
  id: string; decisionId: string; applicationId: string; candidateId: string | null; recipient: string; type: 'SELECTION' | 'REJECTION'; triggerEvent: string;
  recruiterId: string | null; status: string; attempts: number; createdAt: string; processedAt: string | null; sentAt: string | null;
  providerStatus: string | null; deliveryStatus: string | null; lastError: string | null; nextAttemptAt: string | null;
}

// --- Department x function scopes, company-readable internal chat, delegated task detail (migrations 20261224000100-300) ---------------
/** STANDARD: new internal messages are readable by the company (TLS, encryption at rest, membership checks). E2EE: sealed in the browser. */
export interface ChatInternalMode { mode: 'STANDARD' | 'E2EE' }
/** SALES / SUPPORT, or null = both (the whole department). */
export type OperationsFunction = 'SALES' | 'SUPPORT' | null;
export interface OperationsScopeItem { departmentId: string; division: OperationsFunction; primary: boolean }

// --- Field Visit: live location, Field Visit leads -> Department Head -> Telecaller (migration 20261228000100) --------------------------------
export type VisitTrackingStatus = 'OFF' | 'ACTIVE' | 'STOPPED';
export type VisitTrackingIssue = 'PERMISSION_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT';
export interface TrackedPosition {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  /** When the phone took the position. */
  recordedAt: string;
  receivedAt?: string;
}
export interface VisitTrackingState {
  visitId: string;
  visitStatus: LeadVisitStatus;
  trackingStatus: VisitTrackingStatus;
  trackingStartedAt: string | null;
  trackingStoppedAt: string | null;
  stopReason: 'STOPPED_BY_EMPLOYEE' | 'VISIT_ENDED' | 'PERMISSION_DENIED' | null;
  issue: VisitTrackingIssue | null;
  issueAt: string | null;
  lastLocation: TrackedPosition | null;
  points: number;
  /** How often the phone sends a position, in seconds (setting; absent on a database without migration 20270421000100). */
  pingIntervalSeconds?: number;
  /** Only in answers to a batch of positions: how many were stored (the rest were too close in time, or outside the visit). */
  saved?: number;
}
export interface TrackingBoardItem extends VisitTrackingState {
  employee: { id: string; fullName: string; phone: string | null };
  department: string | null;
  team: string | null;
  teamLead: string | null;
  lead: { id: string; name: string; company: string | null; address: string | null };
  purpose: string;
  visitDate: string;
  startedAt: string | null;
  completedAt: string | null;
  checkin: { latitude: number; longitude: number; accuracyMeters: number | null; at: string | null } | null;
}
export interface TrackingBoard {
  date: string;
  serverTime: string;
  items: TrackingBoardItem[];
}
export interface TrackingTrail extends VisitTrackingState {
  locations: TrackedPosition[];
  events: { event: 'STARTED' | 'STOPPED' | 'VISIT_ENDED' | VisitTrackingIssue; at: string }[];
}
export interface FieldVisitLeadRoute {
  leadId: string;
  name: string;
  company: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  city: string | null;
  address: string | null;
  businessCategory: string | null;
  leadSource: string | null;
  notes: string | null;
  stage: string;
  department: string | null;
  services: string[];
  status: 'PENDING' | 'ASSIGNED';
  createdAt: string;
  createdBy: { id: string; fullName: string; role: string } | null;
  assignedTo: { id: string; fullName: string } | null;
  assignedBy: string | null;
  assignedAt: string | null;
  history: { assignedTo: string | null; assignedBy: string | null; at: string; note: string | null }[];
  changed?: boolean;
}
export interface FieldVisitLeadQueue {
  total: number;
  page: number;
  pageSize: number;
  pending: number;
  items: FieldVisitLeadRoute[];
}
export interface FieldVisitTelecaller { id: string; name: string; team: string; openLeads: number }

// --- HR documents: NDA and Experience Letter (migration 20261229000200) ------------------------------------------------------------------
export type HrDocType = 'NDA' | 'EXPERIENCE' | 'OFFER' | 'INCREMENT';
export type HrDocTitle = 'Mr.' | 'Miss' | 'Mrs.' | 'Ms.';
export interface HrDocNdaFields { letterDate: string; employeeName: string }
export interface HrDocExperienceFields {
  letterDate: string;
  title: HrDocTitle;
  employeeName: string;
  designation: string;
  lastWorkingDate: string;
  signatoryName: string;
  signatoryTitle: string;
  /** The wording used for this letter (migration 20261231000700; when absent, version 1 of the master template). */
  content?: HrExperienceContent;
  templateVersion?: number;
}
export type HrDocRequest =
  | { type: 'NDA'; employeeKey: string; fields: HrDocNdaFields }
  | { type: 'EXPERIENCE'; employeeKey: string; fields: HrDocExperienceFields }
  | { type: 'OFFER'; employeeKey: string; fields: HrDocOfferFields | HrRoleOfferFields }
  | { type: 'INCREMENT'; employeeKey: string; fields: HrDocIncrementFields };
/** What the HR record says about the employee (the database decides; the browser only shows it). */
export interface HrDocPrefill {
  employee: {
    key: string;
    code: string;
    name: string;
    email: string | null;
    department: string | null;
    designation: string | null;
    joiningDate: string | null;
    lastWorkingDate: string | null;
    status: string;
    separated: boolean;
    /** From the HR record, for the Offer Letter (migration 20261231000700; absent before it). */
    monthlySalary?: string | null;
    workingHours?: string | null;
  };
  /** The current master template of an Offer / Experience Letter (migration 20261231000700; absent before it or for the NDA). */
  template?: HrLetterTemplateVersion | null;
  /** Details the letter needs that the record does not have (empty = the letter can be made). */
  problems: { code: string; message: string }[];
  ready: boolean;
  /** Today in India, and the letter's signatory as printed on the template: the starting values of the form. */
  today: string;
  signatory: { name: string; title: string };
}
export interface HrDocPreview { fileName: string; pdfBase64: string }
export interface HrDocument {
  id: string;
  type: HrDocType;
  employeeKey: string;
  employeeCode: string;
  employeeName: string;
  fileName: string;
  sizeBytes: number;
  fields: HrDocNdaFields | HrDocExperienceFields | HrDocOfferFields | HrDocIncrementStored;
  generatedBy: string | null;
  createdAt: string;
}
export interface HrDocumentDownload { url: string; fileName: string }

// --- HR letters: the Offer Letter, editable wording, versioned master templates (migration 20261231000700) ----------------------------------
import type { HrExperienceContent, HrLetterType, HrOfferContent } from './hrLetters.js';
export type { HrExperienceContent, HrLetterTerm, HrLetterType, HrOfferContent } from './hrLetters.js';
export interface HrDocOfferFields {
  letterDate: string;
  employeeName: string;
  designation: string;
  department: string;
  employmentType: string;
  joiningDate: string;
  salary: string;
  probation: string;
  reportingTo: string;
  signatoryName: string;
  /** The wording of this letter (the master template's, possibly edited for this letter) and the master version it started from. */
  content: HrOfferContent;
  templateVersion: number;
}
// --- HR letters: the Increment Letter (migration 20270517000100) ---------------------------------------------------------------------------
import type { HrIncrementContent } from './hrIncrement.js';
export type { HrIncrementContent } from './hrIncrement.js';
/** What the browser sends. The employee's name, ID, designation and department come from the HR record, and the revised salary and the percentage are computed by the server. */
export interface HrDocIncrementFields {
  letterDate: string;
  incrementEffectiveDate: string;
  /** whole rupees per month */
  previousMonthlySalary: number;
  /** whole rupees per month, more than zero */
  incrementAmount: number;
  remarks?: string;
  /** the wording of this letter; the default wording when absent */
  content?: HrIncrementContent;
}
/** What is stored with an issued Increment Letter (the exact values that were printed). Stored for the letter's history only: payroll is not changed. */
export interface HrDocIncrementStored extends Omit<HrDocIncrementFields, 'content'> {
  employeeName: string;
  employeeId: string;
  designation: string;
  department: string | null;
  revisedMonthlySalary: number;
  incrementPercent: number;
  /** the monthly salary the HR record held when the letter was made (null when it held none) */
  salaryOnRecord: number | null;
  content: HrIncrementContent;
}
export interface HrLetterTemplateVersion {
  type: HrLetterType;
  version: number;
  content: HrOfferContent | HrExperienceContent;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}
export interface HrLetterTemplateState {
  current: HrLetterTemplateVersion;
  versions: Omit<HrLetterTemplateVersion, 'content'>[];
  /** The caller may save a new version (Super Admin / HR Admin Head). */
  canEdit: boolean;
}

// ---- Operations Head -> Department Head -> Team Lead -> Team Member tasks, and the daily drill-down by person (20261230000300) ----
export interface OperationsPersonDaily {
  id: string; name: string; kind: 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'MEMBER';
  teamId: string | null; team: string | null; teamLead: string | null; teamLeadId: string | null;
  tasks: { assigned: number; completed: number; pending: number; overdue: number };
  reports: { id: string; date: string; title: string; status: string; teamLeadStatus: string | null; departmentHeadStatus: string | null; submittedAt: string | null }[];
}
export interface OperationsPeopleDaily {
  departmentId: string; department: string; function: 'SALES' | 'SUPPORT' | 'ALL'; from: string; to: string; people: OperationsPersonDaily[];
}

// ---- Client support groups and Sent / Delivered / Seen (20261230000500) ----
export type ChatMessageStatus = 'SENT' | 'DELIVERED' | 'SEEN';
export interface ChatReceipt {
  seq: number; messageId: string; status: ChatMessageStatus;
  recipients: { name: string; label: string; delivered: boolean; seen: boolean }[];
}
export interface ClientSupportGroup {
  customerId: string; business: string; conversationId: string | null; name: string; named: boolean;
  client: { hasLogin: boolean };
  assigned: { id: string; name: string; role: string }[];
  members: { id: string; name: string; addedAt: string; active: boolean }[];
  canManage: boolean;
  candidates: { id: string; name: string; team: string | null }[] | null;
}

// --- Messaging onboarding: the Meta Verifier owns the initial onboarding (migration 20261231000100) ------------------------------------------
export interface OnboardingReviewScope {
  route: 'META' | 'TECHNICAL';
  /** The customer has WhatsApp API (+ Blue Tick), Blue Tick or RCS Registration. */
  messaging: boolean;
  initialOwner: 'META_VERIFIER' | 'TECHNICAL_CONSULTANT';
  /** The caller may authorize every document, Verify All, return to Sales and hand over. */
  canReviewAll: boolean;
  /** Otherwise: the items the caller (a Technical Consultant) may still authorize, those of a separately bought non-Messaging service. */
  consultantItems: string[];
}

// --- Paid leave after probation (migration 20261231000200) -------------------------------------------------------------------------------------
export type EmploymentStatus = 'PROBATION' | 'CONFIRMATION_PENDING' | 'FULL_TIME' | 'NOT_CONFIRMED' | 'UNKNOWN';
export interface PaidLeavePolicy { enabled: boolean; monthlyDays: number; creditDay: number; partialMonthRule: 'NEXT_FULL_MONTH' | 'EFFECTIVE_MONTH'; accrualStartMonth: string | null; updatedAt?: string;
  /** (20270721000100) Unused days of a month expire at its end; absent before that migration. */
  expireAtMonthEnd?: boolean; expiryFromMonth?: string | null }
export interface PaidLeaveBalance {
  employment: { status: EmploymentStatus; joiningDate?: string; probationEnd?: string; confirmedFrom?: string | null; cycleId?: string };
  policy: PaidLeavePolicy;
  eligibleFrom: string | null;
  month: string;
  carriedForward: number;
  creditedThisMonth: number;
  usedThisMonth: number;
  adjustedThisMonth: number;
  totalCredited: number;
  totalUsed: number;
  balance: number;
  pendingPaidDays: number;
  pendingPaidRequests: number;
  pendingRequests: number;
  /** Balance minus the days of paid requests still waiting for approval. */
  available: number;
}
export interface PaidLeaveEntry { type: 'MONTHLY_CREDIT' | 'MONTHLY_EXPIRY' | 'LEAVE_DEBIT' | 'LEAVE_REVERSAL' | 'OPENING_BALANCE' | 'CORRECTION'; days: number; month: string; note: string | null; leaveRequestId: string | null; at: string; by: string | null }
export interface PaidLeaveDetail extends PaidLeaveBalance { profileId: string; fullName: string; entries: PaidLeaveEntry[] }
export interface PaidLeaveListItem extends PaidLeaveBalance { profileId: string; fullName: string; department: string | null }
export interface PaidLeaveList { policy: PaidLeavePolicy; canChangePolicy: boolean; items: PaidLeaveListItem[] }

// --- HR employee files: documents HR uploads to an employee's profile (migration 20261231000800_hr_employee_files.sql) -----------------------
// The file lives in Cloudflare R2 (or Supabase Storage); only this metadata is kept in PostgreSQL. HR staff read / upload / delete;
// the employee can read only their own files.
export const HR_EMPLOYEE_FILE_KINDS = ['IDENTITY', 'EMPLOYMENT', 'EDUCATION', 'LEAVE_MAIL', 'LEAVE_CANCELLATION_MAIL', 'OTHER'] as const;
export type HrEmployeeFileKind = (typeof HR_EMPLOYEE_FILE_KINDS)[number];
export const HR_EMPLOYEE_FILE_KIND_LABEL: Record<HrEmployeeFileKind, string> = {
  IDENTITY: 'Identity / KYC',
  EMPLOYMENT: 'Employment papers',
  EDUCATION: 'Education / certificates',
  LEAVE_MAIL: 'Leave mail',
  LEAVE_CANCELLATION_MAIL: 'Leave cancellation mail',
  OTHER: 'Other'
};
export const HR_EMPLOYEE_FILE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'message/rfc822'
] as const;
export type HrEmployeeFileMimeType = (typeof HR_EMPLOYEE_FILE_MIME_TYPES)[number];
export const HR_EMPLOYEE_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const HR_EMPLOYEE_FILE_MAX_LABEL = '5 MB';
export interface HrEmployeeFile {
  id: string;
  employeeKey: string;
  kind: HrEmployeeFileKind;
  leaveRef: string | null;
  note: string | null;
  fileName: string;
  mimeType: HrEmployeeFileMimeType;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}
export interface HrEmployeeFileUploadTicket {
  file: HrEmployeeFile;
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}

// ---------------------------------------------------------------------------
// Meetings (Google Calendar, booking links, CEO approval)
// ---------------------------------------------------------------------------
export type CalendarMeetingKind = 'APPOINTMENT' | 'DEMO' | 'MEETING' | 'INTERVIEW' | 'CEO_MEETING' | 'HR_MEETING' | 'CLIENT_MEETING';
export type CalendarMeetingMode = 'GOOGLE_MEET' | 'ONLINE_LINK' | 'IN_PERSON' | 'PHONE';
/** PENDING_AVAILABILITY (migration 20270116000400): no longer set since 20270122000100 (the Super Admin has no Enter / Exit); kept because the database still allows it. */
export type CalendarMeetingStatus = 'REQUESTED' | 'PROPOSED' | 'SCHEDULED' | 'DECLINED' | 'CANCELLED' | 'COMPLETED' | 'PENDING_AVAILABILITY';
export type CalendarMeetingSyncStatus = 'PENDING' | 'SYNCED' | 'FAILED' | 'NOT_CONNECTED' | 'SKIPPED';

export interface MeetingAttendee {
  id: string;
  profileId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: 'REQUIRED' | 'OPTIONAL' | 'EXTERNAL';
  response: 'NEEDS_ACTION' | 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';
}

export interface Meeting {
  id: string;
  reference: string;
  kind: CalendarMeetingKind;
  kindLabel: string;
  title: string;
  description: string | null;
  hostId: string;
  hostName: string;
  hostEmail: string | null;
  createdBy: string | null;
  createdByName: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  mode: CalendarMeetingMode;
  location: string | null;
  meetLink: string | null;
  status: CalendarMeetingStatus;
  requiresApproval: boolean;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  proposedStartsAt: string | null;
  proposedEndsAt: string | null;
  cancelReason: string | null;
  bookedVia: 'STAFF' | 'BOOKING_LINK' | 'SYSTEM';
  sourceType: 'ba_demo' | 'career_interview' | 'employee_meeting' | null;
  sourceId: string | null;
  customerId: string | null;
  googleSyncStatus: CalendarMeetingSyncStatus;
  googleSyncError: string | null;
  googleEventId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
  canDecide: boolean;
  canAnswerProposal: boolean;
  /** The one who asked for the CEO's time may withdraw a request that is still pending, or ask for another time; never decide. */
  canWithdraw: boolean;
  canRequestChange: boolean;
  /** The viewer's own answer when they are an invited colleague; null otherwise. */
  myResponse: MeetingAttendee['response'] | null;
  /** Requests for the CEO's time: the employee's extra message, department and designation, the reason of a rejection, and the last move. */
  requestMessage: string | null;
  createdByDepartment: string | null;
  createdByDesignation: string | null;
  rejectionReason: string | null;
  previousStartsAt: string | null;
  previousEndsAt: string | null;
  rescheduledAt: string | null;
  rescheduledBy: string | null;
  rescheduledByName: string | null;
  rescheduleReason: string | null;
  rescheduleCount: number;
  /** A client meeting (20270122000200): the client's company. */
  clientCompany?: string | null;
  attendees: MeetingAttendee[];
}

/** The dashboard sections for meeting requests with the CEO (Super Admin: everybody's; everybody else: their own). */
export const CEO_REQUEST_SECTIONS = ['PENDING', 'APPROVED', 'REJECTED', 'RESCHEDULED', 'ALL'] as const;
export type CeoRequestSection = (typeof CEO_REQUEST_SECTIONS)[number];
export interface CeoRequestList {
  section: CeoRequestSection;
  /** True for the Super Admin (the CEO): they see every employee's request and the management actions. */
  isSuperAdmin: boolean;
  counts: { pending: number; approved: number; rejected: number; rescheduled: number; all: number };
  items: Meeting[];
  limit: number;
  offset: number;
}

export interface MeetingHistoryEntry { kind: string; note: string | null; actorName: string | null; at: string; data: Record<string, unknown> }
export interface MeetingDetail extends Meeting { history: MeetingHistoryEntry[] }

export interface MeetingDirectoryEntry {
  id: string;
  name: string;
  email: string;
  role: string;
  position: string | null;
  department: string | null;
  isCeo: boolean;
  googleConnected: boolean;
}

export interface MeetingBusyBlock { profileId: string; start: string; end: string; source: 'CRM' | 'GOOGLE' }

export interface GoogleCalendarStatus {
  configured: boolean;
  connected: boolean;
  status: 'CONNECTED' | 'NEEDS_RECONNECT' | 'NOT_CONNECTED';
  googleEmail: string | null;
  connectedAt: string | null;
  lastError: string | null;
}

export interface MeetingBookingLink {
  id: string;
  hostId: string;
  slug: string;
  title: string;
  description: string | null;
  kind: Exclude<CalendarMeetingKind, 'HR_MEETING'>;
  durationMinutes: number;
  bufferMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  mode: 'GOOGLE_MEET' | 'IN_PERSON' | 'PHONE';
  location: string | null;
  requiresApproval: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface MeetingAvailabilityWindow { weekday: number; start: string; end: string }

// ---- Live meeting availability of the CEO (migration 20270116000400): Enter / Exit Meeting ----
export type CeoAvailabilityStatus = 'AVAILABLE' | 'BUSY';
/** One Super Admin's live availability, as every signed-in employee sees it (the meeting and the queue only for those who may see them). */
export interface CeoPresence {
  hostId: string;
  hostName: string;
  position: string | null;
  status: CeoAvailabilityStatus;
  /** When the current status began (the meeting start while BUSY). */
  since: string | null;
  updatedAt: string | null;
  /** The meeting the CEO is in: only for the CEO and the people who may see that meeting. */
  meeting: { id: string; title: string; startsAt: string; endsAt: string; mode: string; meetLink: string | null } | null;
  /** The CEO's own queue of requests waiting for them to be free (null for everybody else). */
  pending: { id: string; title: string; startsAt: string; endsAt: string; requestedBy: string | null; createdAt: string }[] | null;
  /** How many waiting requests the viewer can count (the CEO: all; anyone else: their own). */
  pendingCount: number;
}
/** What Exit Meeting scheduled. */
export interface CeoAutoScheduled { id: string; title: string; startsAt: string; endsAt: string; requestedStartsAt: string; moved: boolean; requestedBy: string | null }
export interface CeoPresenceExit extends CeoPresence { scheduled: CeoAutoScheduled[] }
/** CEO office arrival (20270128000300): HR marks it once a day; it only drives the banner on "Ask the CEO for time", never the requests. */
export interface CeoOfficeCeo {
  ceoId: string; name: string; position: string | null; arrived: boolean; arrivedAt: string | null; markedBy: string | null; presence: 'AVAILABLE' | 'BUSY';
  // CEO Availability (20270201000100): today's status and the latest status update (the time and the person); optional so an older database still works
  status?: 'ARRIVED' | 'NOT_ARRIVED';
  updatedAt?: string | null;
  updatedStatus?: 'ARRIVED' | 'NOT_ARRIVED' | null;
  updatedBy?: string | null;
  /** False when the latest update is from an earlier day (today has no update yet). */
  updatedToday?: boolean;
}
export interface CeoOfficeStatus { day: string; canMark: boolean; ceos: CeoOfficeCeo[]; duplicate?: boolean }

export interface MeetingSettings {
  timezone: string;
  availability: MeetingAvailabilityWindow[];
  availabilityIsDefault: boolean;
  delegates: { id: string; name: string; email: string }[];
  bookingTypes: MeetingBookingLink[];
  isCeo: boolean;
}

/** The public booking page (no login). */
export interface PublicBookingPage {
  slug: string;
  title: string;
  description: string | null;
  kind: string;
  durationMinutes: number;
  mode: 'GOOGLE_MEET' | 'IN_PERSON' | 'PHONE';
  location: string | null;
  hostName: string;
  hostPosition: string | null;
  requiresApproval: boolean;
  timezone: string;
  slots: string[];
}

export interface PublicBookingResult {
  reference: string;
  status: CalendarMeetingStatus;
  startsAt: string;
  endsAt: string;
  timezone: string;
  manageUrl: string | null;
}

/** A client's own demo behind their private link (/book/demo/<token>). blockedReason: why it cannot be moved online now. */
export interface PublicDemoView {
  clientName: string;
  company: string | null;
  service: string | null;
  baName: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  meetLink: string | null;
  blockedReason: string | null;
  /** The last date offered, in `timezone`. */
  lastDay: string;
}
/** Free start times on `day` (without a day asked: the first day that has any; null when none has). */
export interface PublicDemoSlots { day: string | null; slots: string[] }

export interface PublicBookingView {
  id: string;
  reference: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  mode: string;
  location: string | null;
  meetLink: string | null;
  status: CalendarMeetingStatus;
  proposedStartsAt: string | null;
  proposedEndsAt: string | null;
  decisionNote: string | null;
  hostName: string;
  slug: string | null;
}

// ---------------------------------------------------------------------------
// Upload Leads (docs/LEAD_UPLOAD.md): a Sales employee adds many leads from an Excel / CSV file
// ---------------------------------------------------------------------------
/** One row of the file as read in the browser: the text of each mapped column (empty when the column is missing). */
export interface LeadUploadRawRow {
  /** the row number in the file (the heading row is 1) */
  row: number;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  company: string;
  businessType: string;
  location: string;
  services: string;
  leadSource: string;
  description: string;
  followUpDate: string;
  assignee: string;
}
export type LeadUploadOutcome = 'NEW' | 'CREATED' | 'DUPLICATE' | 'INVALID' | 'FAILED';
export interface LeadUploadCheckRow {
  row: number;
  outcome: 'NEW' | 'DUPLICATE' | 'INVALID';
  message?: string;
  ownerId?: string;
  ownerName?: string;
  /** the existing record, when the caller may open it */
  duplicateOf?: string | null;
}
export interface LeadUploadCheckResult {
  rows: LeadUploadCheckRow[];
  summary: { total: number; new: number; duplicates: number; invalid: number };
}
export type LeadUploadStatus = 'PROCESSING' | 'COMPLETED' | 'INTERRUPTED';
export interface LeadUploadBatch {
  id: string;
  fileName: string;
  fileType: 'XLSX' | 'CSV' | 'GOOGLE_SHEET';
  status: LeadUploadStatus;
  totalRows: number;
  processedRows: number;
  created: number;
  duplicates: number;
  invalid: number;
  failed: number;
  createdAt: string;
  completedAt: string | null;
}
export interface LeadUploadChunkResult {
  batch: LeadUploadBatch;
  results: { row: number; outcome: Exclude<LeadUploadOutcome, 'NEW'>; message?: string; leadId?: string }[];
}
export interface LeadUploadIssues {
  batch: LeadUploadBatch;
  rows: { row: number; outcome: Exclude<LeadUploadOutcome, 'NEW' | 'CREATED'>; message: string | null; data: Partial<LeadUploadRawRow> }[];
}

// ---------------------------------------------------------------------------
// BolifyAI panel recharge reminder calls (GET /reminder-calls; Super Admin and HR staff)
// ---------------------------------------------------------------------------
/** SCHEDULED / RETRY / PROCESSING / DRY_RUN read as "Pending"; ACCEPTED as "Submitted" (BolifyAI took the request, not "answered"). */
export type ReminderCallStatus = 'SCHEDULED' | 'PROCESSING' | 'ACCEPTED' | 'COMPLETED' | 'FAILED' | 'RETRY' | 'SKIPPED' | 'CANCELLED' | 'DRY_RUN';
export interface ReminderCallRow {
  id: string;
  customerId: string;
  customer: string;
  company: string | null;
  /** Masked (+91XXXXXX1234); null when the customer has no valid mobile. */
  phone: string | null;
  serviceCode: string;
  serviceName: string;
  planName: string | null;
  /** Calendar dates (Asia/Kolkata), YYYY-MM-DD. */
  expiryDate: string;
  daysLeft: number;
  stage: number;
  scheduledDate: string;
  /** UTC timestamps (ISO); shown in IST. */
  submittedAt: string | null;
  status: ReminderCallStatus;
  attempts: number;
  responseCode: number | null;
  response: { httpStatus?: number; success?: boolean; message?: string; callId?: string } | null;
  callId: string | null;
  callOutcome: 'COMPLETED' | 'NOT_ANSWERED' | 'BUSY' | 'FAILED' | null;
  callDurationSeconds: number | null;
  completedAt: string | null;
  reason: string | null;
  updatedAt: string;
}
export interface ReminderCallList {
  today: string;
  total: number;
  counts: { all: number; stage7: number; stage5: number; stage1: number; pending: number; submitted: number; failed: number; completed: number; skipped: number };
  lastSchedule: { ranAt: string; day: string; created: number; cancelled: number } | null;
  rows: ReminderCallRow[];
}

// =============================================================================
// AI Design Studio (migration 20270110000100): a separate, client-oriented department.
// Department Head -> Team Lead -> Team Member. Every shape below is what the ads_* database functions return.
// =============================================================================
/**
 * The department slug. This department is named "AI Design Studio" (migration 20270118000100 gave the name back; the slug and every ads_* function
 * are unchanged). It is a different department from "AI Studio" and from "Amuwa Design Studio" (slug designstudio).
 */
export const AI_DESIGN_STUDIO_SLUG = 'ai-design-studio';

// ---- Amuwa Design Studio / AI Design Studio roles (migrations 20270112000100, 20270112000200): Department Head -> Team Lead -> Team Member only. ----
// No Sales or Support role, team or side is offered or accepted (the database refuses it: private.designstudio_role_problem).
/** Amuwa Design Studio, an active department (migration 20270118000100 restored its name after it was labelled "(Retired)"). */
export const AMUWA_DESIGN_STUDIO_SLUG = 'designstudio';
/** The departments whose people are never given a Sales or Support role (only Department Head, Team Lead and Team Member). */
export const NO_SALES_SUPPORT_DEPARTMENT_SLUGS: readonly string[] = [AI_DESIGN_STUDIO_SLUG, AMUWA_DESIGN_STUDIO_SLUG];

// ---- International and Reseller (migration 20270127000100): Sales AND Support in one dashboard for every role ----
/**
 * The departments flagged unified_sales_support in the database. Used by the forms only, to offer the plain roles (Department Head, Team Lead, Team Member),
 * the department's one team and no Sales / Support side; the database decides who may do what (the flag, private.dept_is_unified).
 */
export const UNIFIED_DEPARTMENT_SLUGS: readonly string[] = ['international', 'reseller'];

export const ADS_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type AdsPriority = (typeof ADS_PRIORITIES)[number];
export const ADS_PRIORITY_LABELS: Record<AdsPriority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };

export const ADS_NOTICE_CATEGORIES = ['NEW_INSTRUCTIONS', 'DESIGN_FEEDBACK', 'REQUIREMENT_CHANGE', 'REVISION_REQUEST', 'APPROVAL_UPDATE', 'DELIVERY_UPDATE', 'IMPORTANT'] as const;
export type AdsNoticeCategory = (typeof ADS_NOTICE_CATEGORIES)[number];
export const ADS_NOTICE_CATEGORY_LABELS: Record<AdsNoticeCategory, string> = {
  NEW_INSTRUCTIONS: 'New client instructions', DESIGN_FEEDBACK: 'Design feedback', REQUIREMENT_CHANGE: 'Requirement change', REVISION_REQUEST: 'Revision request',
  APPROVAL_UPDATE: 'Approval update', DELIVERY_UPDATE: 'Delivery update', IMPORTANT: 'Important client communication'
};
export const ADS_NOTICE_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const;
export type AdsNoticeStatus = (typeof ADS_NOTICE_STATUSES)[number];
export const ADS_NOTICE_STATUS_LABELS: Record<AdsNoticeStatus, string> = { OPEN: 'Open', ACKNOWLEDGED: 'Acknowledged', RESOLVED: 'Resolved' };

export const ADS_ASSIGNMENT_STATUSES = ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'REVISION_REQUIRED', 'COMPLETED'] as const;
export type AdsAssignmentStatus = (typeof ADS_ASSIGNMENT_STATUSES)[number];
export const ADS_ASSIGNMENT_STATUS_LABELS: Record<AdsAssignmentStatus, string> = {
  ASSIGNED: 'Assigned', ACCEPTED: 'Accepted', IN_PROGRESS: 'In Progress', PENDING_REVIEW: 'Pending Review', REVISION_REQUIRED: 'Revision Required', COMPLETED: 'Completed'
};

export const ADS_REPORT_STATUSES = ['PENDING_TL', 'PENDING_DH', 'APPROVED', 'RETURNED'] as const;
export type AdsReportStatus = (typeof ADS_REPORT_STATUSES)[number];
export const ADS_REPORT_STATUS_LABELS: Record<AdsReportStatus, string> = {
  PENDING_TL: 'Pending Team Lead approval', PENDING_DH: 'Pending Department Head approval', APPROVED: 'Approved', RETURNED: 'Returned'
};

export const ADS_ISSUE_CATEGORIES = ['CLIENT_REQUIREMENTS', 'WORK_ASSIGNMENT', 'DESIGN_BLOCKER', 'TECHNICAL', 'TEAM_COORDINATION', 'OTHER'] as const;
export type AdsIssueCategory = (typeof ADS_ISSUE_CATEGORIES)[number];
export const ADS_ISSUE_CATEGORY_LABELS: Record<AdsIssueCategory, string> = {
  CLIENT_REQUIREMENTS: 'Client requirements', WORK_ASSIGNMENT: 'Work assignment', DESIGN_BLOCKER: 'Design-related blocker', TECHNICAL: 'Technical difficulty',
  TEAM_COORDINATION: 'Team coordination', OTHER: 'Other work-related concern'
};
export const ADS_ISSUE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type AdsIssueStatus = (typeof ADS_ISSUE_STATUSES)[number];
export const ADS_ISSUE_STATUS_LABELS: Record<AdsIssueStatus, string> = { OPEN: 'Open', UNDER_REVIEW: 'Under Review', IN_PROGRESS: 'In Progress', RESOLVED: 'Resolved', CLOSED: 'Closed' };

export interface AdsLink { name: string; url: string }
export type AdsRole = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';

export interface AdsContext {
  userId: string;
  name: string;
  role: AdsRole;
  departmentId: string;
  teamId: string | null;
  leadId: string | null;
  leadName: string | null;
  /** A Team Member who has no Team Lead yet: work, reports and issues go straight to the Department Head. */
  unassigned: boolean;
}
export interface AdsPerson { id: string; name: string; role: 'TEAM_HEAD' | 'TEAM_MEMBER'; leadId: string | null; leadName: string | null; hasLead: boolean }

export interface AdsClient {
  id: string;
  clientName: string;
  companyName: string | null;
  contactPerson: string | null;
  contactNumber: string | null;
  email: string | null;
  businessAddress: string | null;
  requirements: string | null;
  designService: string | null;
  workDescription: string | null;
  remarks: string | null;
  attachments: AdsLink[];
  status: 'ACTIVE' | 'INACTIVE';
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  canEdit?: boolean;
}
export interface AdsNotice {
  id: string;
  clientId: string;
  clientName: string | null;
  title: string;
  category: AdsNoticeCategory;
  description: string;
  priority: AdsPriority;
  status: AdsNoticeStatus;
  assignedTo: string | null;
  assignedToName: string | null;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
}
export interface AdsEvent { id: number; event: string; fromValue: string | null; toValue: string | null; note: string | null; actorId: string | null; actorName: string | null; createdAt: string }
export interface AdsAssignment {
  id: string;
  /** (20270225000100) the list says whether the caller may delete this assignment (shown on the card); the delete is checked again */
  canDelete?: boolean;
  clientId: string;
  clientName: string | null;
  parentId: string | null;
  title: string;
  description: string | null;
  instructions: string | null;
  priority: AdsPriority;
  dueDate: string | null;
  status: AdsAssignmentStatus;
  progress: number;
  attachments: AdsLink[];
  assignedBy: string;
  assignedByName: string | null;
  assigneeId: string;
  assigneeName: string | null;
  assigneeRole: AdsRole | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  overdue: boolean;
  memberCount: number;
  memberCompleted: number;
}
export interface AdsAssignmentDetail extends AdsAssignment {
  events: AdsEvent[];
  /** What a Team Lead passed on to Team Members (the rows the caller may see). */
  members: AdsAssignment[];
  canReview: boolean;
  canUpdateStatus: boolean;
  /** The Team Lead who gave it or the Department Head may delete it (20270220000100); absent before that migration. */
  canDelete?: boolean;
}
export interface AdsReport {
  id: string;
  authorId: string;
  authorName: string | null;
  authorRole: AdsRole | null;
  leadId: string | null;
  leadName: string | null;
  reportDate: string;
  clientId: string | null;
  clientName: string | null;
  assignmentId: string | null;
  assignmentTitle: string | null;
  /** Empty when only Work Pending or the Additional Note was written (20270308000100). */
  workCompleted: string | null;
  workInProgress: string | null;
  pendingWork: string | null;
  challenges: string | null;
  remarks: string | null;
  attachments: AdsLink[];
  status: AdsReportStatus;
  returnStage: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | null;
  revision: number;
  submittedAt: string;
  updatedAt: string;
  /** The caller is the one who must decide on it now (the database works this out). */
  canReview: boolean;
}
export interface AdsReportDetail extends AdsReport { events: AdsEvent[] }
export interface AdsIssue {
  id: string;
  reference: string;
  title: string;
  category: AdsIssueCategory;
  description: string;
  clientId: string | null;
  clientName: string | null;
  assignmentId: string | null;
  assignmentTitle: string | null;
  priority: AdsPriority;
  attachments: AdsLink[];
  status: AdsIssueStatus;
  handlerLevel: 'TEAM_LEAD' | 'DEPARTMENT_HEAD';
  raisedBy: string;
  raisedByName: string | null;
  leadName: string | null;
  escalatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface AdsIssueDetail extends AdsIssue { events: AdsEvent[]; canWork: boolean; canEscalate: boolean }
export interface AdsActivity { id: number; entityType: 'assignment' | 'report' | 'issue' | 'notice' | 'client'; entityId: string; event: string; fromValue: string | null; toValue: string | null; actorName: string | null; createdAt: string; title: string | null }
export interface AdsOverview {
  clients: number;
  assignments: { total: number; ongoing: number; completed: number; pending: number; overdue: number };
  upcoming: AdsAssignment[];
  pendingReports: number;
  /** null for a Department Head (they do not write daily reports). */
  reportToday: boolean | null;
  openIssues: number;
  notices: AdsNotice[];
  activity: AdsActivity[];
}

// ---- AI Studio (migration 20270105000100): projects, tasks and daily reports -------------------------------------------------------------
export const AI_STUDIO_SLUG = 'ai-studio';
export const AI_STUDIO_PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'] as const;
export type AiStudioProjectStatus = (typeof AI_STUDIO_PROJECT_STATUSES)[number];
export const AI_STUDIO_TASK_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'] as const;  // CANCELLED: 20270415002300 (D14)
export type AiStudioTaskStatus = (typeof AI_STUDIO_TASK_STATUSES)[number];
export const AI_STUDIO_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type AiStudioPriority = (typeof AI_STUDIO_PRIORITIES)[number];
// REJECTED_BY_TL (20270302000100): the Team Lead rejected it, with a reason; final (a return is for corrections)
export const AI_STUDIO_REPORT_STATUSES = ['DRAFT', 'SUBMITTED', 'PENDING_TL_APPROVAL', 'RETURNED_BY_TL', 'REJECTED_BY_TL', 'PENDING_DH_APPROVAL', 'RETURNED_BY_DH', 'APPROVED'] as const;
export type AiStudioReportStatus = (typeof AI_STUDIO_REPORT_STATUSES)[number];
export const AI_STUDIO_REPORT_STATUS_LABELS: Record<AiStudioReportStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PENDING_TL_APPROVAL: 'Pending Team Lead Approval',
  RETURNED_BY_TL: 'Returned for Correction',
  REJECTED_BY_TL: 'Rejected',
  PENDING_DH_APPROVAL: 'Pending Department Head Approval',
  RETURNED_BY_DH: 'Returned by Department Head',
  APPROVED: 'Approved'
};
export type AiStudioRole = 'ADMIN' | 'HEAD' | 'LEAD' | 'MEMBER';

export interface AiStudioTaskCounts { total: number; assigned: number; ongoing: number; onHold: number; completed: number; progress: number }
export interface AiStudioProject {
  id: string;
  name: string;
  description: string | null;
  status: AiStudioProjectStatus;
  createdAt: string;
  /** When the project is due (set by the Super Admin / Department Head, migration 20270119000100); null = no deadline. */
  deadlineAt?: string | null;
  /** The caller works on this project. */
  mine: boolean;
  /** 20270221000100: the caller is not on the project but has a task in it (a cross-team task). */
  viaTask?: boolean;
  leads: { id: string; name: string }[];
  memberCount: number;
  tasks: AiStudioTaskCounts;
}
/** The clock (migration 20270119000100): a running project with a deadline. The server's own time comes with the list so every browser counts to the same moment. */
export interface AiStudioDeadlineItem {
  projectId: string;
  name: string;
  status: AiStudioProjectStatus;
  deadlineAt: string;
  /** The caller works on this project. */
  mine: boolean;
  /** Tasks of this project not completed yet that the caller may see / that are assigned to the caller. */
  openTasks: number;
  myOpenTasks: number;
}
export interface AiStudioDeadlines { serverNow: string; items: AiStudioDeadlineItem[] }
export interface AiStudioPerson {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  position: string | null;
  status: AccountStatus;
  leadId: string | null;
  leadName: string | null;
  /** When the account was created, and the joining date from the employee details (when recorded). */
  createdAt: string;
  joiningDate: string | null;
  projects: { id: string; name: string }[];
  openTasks: number;
  completedTasks: number;
}
export interface AiStudioTask {
  id: string;
  /** (20270225000100) the list says whether the caller may delete this task (shown on the row); the delete is checked again */
  canDelete?: boolean;
  projectId: string;
  projectName: string;
  title: string;
  description: string | null;
  priority: AiStudioPriority;
  status: AiStudioTaskStatus;
  progress: number;
  dueDate: string | null;
  assignedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  /** null: an item in the backlog that nobody has yet (20270414001200, D13) */
  assigneeId: string | null;
  assigneeName: string | null;
  assignedById: string | null;
  assignedByName: string | null;
  lastUpdateNote: string | null;
  lastUpdateAt: string | null;
  completionNote: string | null;
  attachments: string[];
  overdue: boolean;
  /** 20270221000100 (optional: absent on an older database). STANDARD (the employee's own team) or CROSS_TEAM (another team's Team Lead gave it). */
  assignmentType?: AiStudioAssignmentType;
  /** The project-owning team: the Team Lead who gave it ("<name>'s team"). */
  ownerTeam?: string | null;
  /** The employee's team now, and when the task was given. */
  assigneeTeam?: string | null;
  assigneeTeamAtAssignment?: string | null;
}
export type AiStudioAssignmentType = 'STANDARD' | 'CROSS_TEAM';
export interface AiStudioTaskHistoryEntry {
  id: string; kind: 'ASSIGNED' | 'PROGRESS' | 'EDITED' | AiStudioHistoryKind2b; status: AiStudioTaskStatus; progress: number; note: string | null; authorName: string | null; createdAt: string;
  /** 20270221000100: an edit's values before / after (field -> {from, to}). */
  details?: Record<string, unknown> | null;
}
export interface AiStudioTaskDetail extends AiStudioTask { canUpdate: boolean; canEdit: boolean; canDelete?: boolean; reportCount?: number; history: AiStudioTaskHistoryEntry[] }
/** Somebody a task of a project can go to (GET /ai-studio/projects/:id/assignees): grouped by team, with their open workload as counts only. */
export interface AiStudioAssignee {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  designation: string | null;
  role: 'TEAM_HEAD' | 'TEAM_MEMBER';
  primaryLeadId: string | null;
  primaryLeadName: string | null;
  team: string;
  myTeam: boolean;
  onProject: boolean;
  /** Worked out by the server from the reporting lines; the browser never sends it. */
  assignmentType: AiStudioAssignmentType;
  eligible: boolean;
  reason: string | null;
  workload: { active: number; highPriority: number; dueToday: number; overdue: number; crossTeam: number };
  onLeaveToday: boolean;
  punchedInToday: boolean;
}
export interface AiStudioAssignees { projectId: string; projectName: string; managesProject: boolean; canAssignCrossTeam: boolean; people: AiStudioAssignee[] }
export interface AiStudioTaskPage { items: AiStudioTask[]; total: number; page: number; pageSize: number }

export interface AiStudioReportSummary {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: 'MEMBER' | 'LEAD';
  projectId: string;
  projectName: string;
  taskId: string | null;
  taskTitle: string | null;
  reportDate: string;
  status: AiStudioReportStatus;
  revision: number;
  leadId: string | null;
  leadName: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  updatedAt: string;
  /** 20270219000100: 'DAILY' (one report for the day, many tasks) or 'SINGLE' (an older one-project report). Absent on an older database. */
  kind?: 'DAILY' | 'SINGLE';
  teamName?: string | null;
  /** 20270302000100: when the report reached HR's AI Studio Performance (null = not sent), and when the Team Lead decided it. */
  sentToHrAt?: string | null;
  tlReviewedAt?: string | null;
  counts?: { projects: number; tasks: number; completed: number; crossTeam: number } | null;
  hasBlockers?: boolean;
}
export interface AiStudioReportHistoryEntry {
  id: string;
  /** SENT_TO_HR (20270302000100): when it reached HR's AI Studio Performance. A rejection is a Team Lead RETURNED step whose toStatus is REJECTED_BY_TL. */
  action: 'CREATED' | 'SUBMITTED' | 'RESUBMITTED' | 'APPROVED' | 'RETURNED' | 'EDITED' | 'SENT_TO_HR';
  stage: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | null;
  /** 20270214000100: what the Team Lead changed (field -> before / after) on an EDITED step. */
  changes?: Record<string, { from: string | null; to: string | null }> | null;
  fromStatus: string | null;
  toStatus: AiStudioReportStatus;
  comment: string | null;
  actorName: string | null;
  actorRole: string | null;
  revision: number;
  createdAt: string;
}
/** 20270219000100: one history entry of a task, as a report shows it (read from the task's history, never copied). */
export interface AiStudioReportWorkEntry {
  id: string; at: string; status: AiStudioTaskStatus; progress: number; note: string | null;
  /** 20270415001900: what kind of work the entry is, and the stages of a move (absent before the migration: a progress update) */
  kind?: AiStudioTaskUpdateKindForReport; stageFrom?: string | null; stageTo?: string | null;
}
/** 20270415001900: the kinds of history entry a daily report shows (private.ai_studio_report_entry_kinds) */
export type AiStudioTaskUpdateKindForReport = 'PROGRESS' | 'STAGE' | 'REVIEW' | 'TEST' | 'QA' | 'BLOCKER' | 'HANDOVER' | 'REOPENED' | 'CONTRIBUTION';
/** One task of a consolidated report: the day's entries and the state the day ended with. */
export interface AiStudioReportWorkTask {
  taskId: string;
  title: string;
  description: string | null;
  priority: AiStudioPriority;
  projectId: string;
  projectName: string;
  assignedById: string | null;
  assignedByName: string | null;
  assignedAt: string;
  dueDate: string | null;
  crossTeam: boolean;
  entries: AiStudioReportWorkEntry[];
  /** No update was recorded on this task on the report date. */
  noUpdate: boolean;
  status: AiStudioTaskStatus;
  progress: number;
  progressBefore: number | null;
  completedAt: string | null;
  links: string[];
  currentStatus: AiStudioTaskStatus;
  currentProgress: number;
  /** 20270415002000: a task of someone else the person recorded work on that day (never counted as their completion), and whose it is */
  helping?: boolean;
  assigneeName?: string | null;
}
export interface AiStudioReportWorkSummary {
  projects: number; tasks: number; completed: number; inProgress: number; onHold: number; crossTeam: number; updates: number; links: number; withoutUpdate: number;
  /** 20270415001900: the work updates by kind (absent before the migration) */
  byKind?: Partial<Record<AiStudioTaskUpdateKindForReport, number>>;
  /** 20270415002000: the tasks of other people the person helped on (absent before the migration) */
  helping?: number;
}
export interface AiStudioDailyReportOptions {
  date: string;
  existingReportId: string | null;
  tasks: { id: string; title: string; projectId: string; projectName: string; status: AiStudioTaskStatus; progress: number; crossTeam: boolean; assignedByName: string | null; updatesOnDate: number;
    /** 20270415002000: someone else's task the person recorded work on that day, and whose it is (absent before the migration) */
    helping?: boolean; assigneeName?: string | null;
    /** 20270620000100 (absent before the migration): the task's own deadline and assignment date */
    dueDate?: string | null; assignedAt?: string | null }[];
  /** 20270620000100: the report updates the progress of the selected tasks (absent before the migration: the form does not ask it) */
  progressInForm?: boolean;
  /** 20270415002100: the person's ticket updates of that day; they join the report by themselves (absent before the migration) */
  ticketUpdatesOnDate?: number;
}
/**
 * 20270415002100: the person's ticket work of a daily report (their own progress updates on Developers tickets that day). A reader on the
 * Developers team gets each update's reference, status and note; any other reader (the Managing Director included, D8) only the counts.
 */
export interface AiStudioReportTicketEntry { id: string; at: string; reference: string; note: string | null; statusFrom: string | null; statusTo: string | null; progress: number | null }
export interface AiStudioReportTickets { updates: number; tickets: number; visible: boolean; entries: AiStudioReportTicketEntry[] }
export interface AiStudioDailyReportPreview {
  date: string; work: AiStudioReportWorkTask[]; summary: AiStudioReportWorkSummary;
  /** the task entries' identifiers, then (20270415002100) the ticket updates': what the submission compares */
  updateIds: string[];
  /** 20270415002100 (absent before the migration) */
  tickets?: AiStudioReportTickets;
}
/** A task's own part of the daily reports that mention it (whoever may see the task, e.g. the Team Lead who gave it). */
export interface AiStudioTaskReportEntry { reportId: string; reportDate: string; status: AiStudioReportStatus; authorName: string; submittedAt: string | null; entries: AiStudioReportWorkEntry[]; canOpen: boolean }

export interface AiStudioReportDetail extends AiStudioReportSummary {
  /** 20270219000100 (absent on an older database). */
  tomorrowPlan?: string | null;
  /** 20270302000100: the Daily Work Description (10-150 words to submit; not required on reports made before that migration). */
  workDescription?: string | null;
  descriptionRequired?: boolean;
  /** The Team Lead may reject it (final, with a reason). */
  canReject?: boolean;
  authorDesignation?: string | null;
  /** The content is fixed (submitted and not returned): the work shown is exactly what was submitted. */
  frozen?: boolean;
  /** A consolidated report's tasks and their work (null for an older one-task report). */
  work?: AiStudioReportWorkTask[] | null;
  summary?: AiStudioReportWorkSummary | null;
  /** 20270415002100: the ticket work, as the reader may read it (null for an older one-task report; absent before the migration) */
  tickets?: AiStudioReportTickets | null;
  workCompleted: string | null;
  workInProgress: string | null;
  pendingWork: string | null;
  blockers: string | null;
  remarks: string | null;
  tlComment: string | null;
  tlReviewedAt: string | null;
  tlReviewerName: string | null;
  dhComment: string | null;
  dhReviewedAt: string | null;
  dhReviewerName: string | null;
  /** 20270620000100 (absent before the migration): the tasks as they were at the submission, and HR's reviews (null for anyone but the author and HR) */
  reportTasks?: AiStudioHrTask[];
  hrReviews?: AiStudioHrReview[] | null;
  canEdit: boolean;
  canReview: boolean;
  /** 20270214000100 (optional: absent on an older database): the Team Lead reviewing it may correct it before deciding. */
  canLeadEdit?: boolean;
  reviewStage: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | null;
  history: AiStudioReportHistoryEntry[];
}
// ---- HR's AI Studio Performance (20270302000100): the approved Team Member reports and the Team Lead reports, team-wise and project-wise ----
export interface AiStudioHrTask { taskId: string | null; title: string; projectId: string | null; projectName: string | null; status: AiStudioTaskStatus | null; progress: number | null; completed: boolean; notes: string[];
  /** 20270620000100 (absent before the migration): the deadline and progress are the ones of the submission */
  dueDate?: string | null; assignedAt?: string | null }
/** 20270620000100: one HR review of a daily report (added, never changed) */
export interface AiStudioHrReview { id: string; reportId: string; reviewerName: string; note: string; createdAt: string }
export interface AiStudioHrMemberReport {
  id: string; reportDate: string; memberId: string; memberName: string; leadId: string | null; leadName: string | null; teamName: string;
  tasks: AiStudioHrTask[]; projectIds: string[];
  description: string | null; workCompleted: string | null; pendingWork: string | null; blockers: string | null; remarks: string | null;
  status: AiStudioReportStatus; approvalStatus: AiStudioReportStatus; approvedBy: string | null; approvedAt: string | null; sentToHrAt: string | null; revision: number;
  completedTasks: number; pendingTasks: number;
}
export interface AiStudioHrLeadReport {
  id: string; reportDate: string; leadId: string; leadName: string; teamName: string; status: AiStudioReportStatus; sentToHrAt: string | null;
  description: string | null; workCompleted: string | null; pendingWork: string | null; blockers: string | null; remarks: string | null;
  tasks: AiStudioHrTask[]; projectIds: string[];
  /** The team's day, from the APPROVED member reports of that date only. */
  teamMembers: number; approvedMemberReports: number; completedTasks: number; pendingTasks: number;
}
export interface AiStudioHrTeam { leadId: string | null; leadName: string | null; teamName: string; projects: { id: string; name: string }[]; members: { id: string; name: string; projects: { id: string; name: string }[] }[] }
export interface AiStudioHrProject { id: string; name: string; status: AiStudioProjectStatus; people: { id: string; name: string; role: 'LEAD' | 'MEMBER'; leadId: string | null }[] }
/** AI Studio weekly report: Team Lead -> the Super Admin (20270308000100) */
export type AiStudioWeeklyStatus = 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'ACKNOWLEDGED';
export interface AiStudioWeeklyMember { id: string; name: string; isLead: boolean; reportsSubmitted: number; reportsApproved: number; tasksCompleted: number; tasksPending: number; tasksOverdue: number }
export interface AiStudioWeeklyProject { id: string; name: string; tasksCompleted: number; tasksPending: number; people: number }
export interface AiStudioWeeklyStats {
  weekStart: string; weekEnd: string; team: string; members: AiStudioWeeklyMember[]; projects: AiStudioWeeklyProject[];
  totals: { members: number; reportsSubmitted: number; reportsApproved: number; tasksCompleted: number; tasksPending: number; projects: number };
}
export interface AiStudioWeeklyReport {
  id: string; leadId: string; leadName: string | null; team: string; weekStart: string; weekEnd: string; status: AiStudioWeeklyStatus;
  completedWork: string | null; pendingWork: string | null; achievements: string | null; challenges: string | null; remarks: string | null;
  stats: AiStudioWeeklyStats; revision: number; submittedAt: string | null; reviewedBy: string | null; reviewedAt: string | null; reviewComment: string | null; updatedAt: string;
  events: { at: string; action: string; fromStatus: string | null; toStatus: string; actor: string | null; comment: string | null; revision: number }[];
}
export interface AiStudioWeeklyWeek { weekStart: string; weekEnd: string; report: AiStudioWeeklyReport | null; liveStats: AiStudioWeeklyStats }
export interface AiStudioHrPerformance { from: string; to: string; teams: AiStudioHrTeam[]; projects: AiStudioHrProject[]; memberReports: AiStudioHrMemberReport[]; leadReports: AiStudioHrLeadReport[];
  /** 20270620000100 (absent before the migration): HR's reviews of these reports, and when each report was submitted (by report id) */
  reviews?: AiStudioHrReview[]; submittedAt?: Record<string, string | null> }
export interface AiStudioHrAssigned { id: string; title: string; dueDate: string; duplicate: boolean }
export interface AiStudioHrAccess {
  allowed: boolean;
  /** The Super Admin names the HR employees who may open it. */
  canManage: boolean;
  viewers: { id: string; name: string; email: string; active: boolean; grantedAt: string }[];
  candidates: { id: string; name: string; email: string }[];
}
export interface AiStudioReportPage { items: AiStudioReportSummary[]; total: number; page: number; pageSize: number; counts: Partial<Record<AiStudioReportStatus, number>> }
export interface AiStudioReportContext {
  role: AiStudioRole;
  today: string;
  /** The Team Lead (a Team Member's report) or the Department Head(s) (a Team Lead's report) who review the report. */
  reviewer: string | null;
  hasReviewer: boolean;
  /** TEAM_LEAD: Team Member -> Team Lead -> Department Head. DIRECT: straight to the Department Head (a Team Lead's own report, or a Team Member with no Team Lead yet). */
  route: 'TEAM_LEAD' | 'DIRECT';
  projects: { id: string; name: string }[];
  tasks: { id: string; projectId: string; title: string; status: AiStudioTaskStatus }[];
}
export interface AiStudioOverview {
  role: AiStudioRole;
  today: string;
  projects?: { id: string; name: string; status: AiStudioProjectStatus; tasks: number; completed: number }[];
  myTasks?: { total: number; assigned: number; ongoing: number; completed: number; pending: number; overdue: number };
  upcoming?: AiStudioTask[];
  recent?: { kind: 'TASK' | 'REPORT'; text: string; at: string; entityType: 'ai_studio_task' | 'ai_studio_report'; entityId: string }[];
  dailyReport?: { todayStatus: AiStudioReportStatus | null; todayCount: number; returned: number; pendingApproval: number; approved: number };
  team?: {
    members: number;
    tasks: { total: number; ongoing: number; completed: number; pending: number; overdue: number };
    reportsToReview: number;
    reportsToday: number;
  };
  department?: {
    employees: number;
    leads: number;
    members: number;
    unassignedMembers: number;
    activeProjects: number;
    tasks: { assigned: number; ongoing: number; completed: number; pending: number; overdue: number };
    reportsAwaitingHead: number;
    reportsAwaitingLead: number;
    reportsApproved: number;
    reportsToday: number;
    projects: { id: string; name: string; status: AiStudioProjectStatus; total: number; completed: number; ongoing: number; progress: number; leads: string[] }[];
  };
}

// ---- Crocodial integration (migration 20270115000100) -----------------------------------------------------------------------------
/** KEY_UNREADABLE: a key stored by the CRM that the server can no longer decrypt ("Key needs to be entered again"). */
export type CrocodialHealth = 'UNKNOWN' | 'OK' | 'NO_CREDENTIAL' | 'AUTH_FAILED' | 'DISABLED_AT_SOURCE' | 'RATE_LIMITED' | 'ERROR' | 'KEY_UNREADABLE';
/** Where a connection's Crocodial key comes from: stored by the CRM (encrypted), a server setting (credentialRef), or none yet. */
export type CrocodialKeySource = 'DATABASE' | 'SERVER_SETTING' | 'NONE';
export interface CrocodialConnection {
  id: string;
  name: string;
  externalAccountLabel: string | null;
  /** The NAME of the server setting that holds the token (null: none; a CEO's connection has its key stored by the CRM). The token itself
   * never leaves the server. */
  credentialRef: string | null;
  /** Where the key comes from (a stored key first); optional until the 20270307000100 migration has run. */
  keySource?: CrocodialKeySource;
  /** The stored key's last 4 characters ("•••• 1a2b"); never the key, its ciphertext or its fingerprint. */
  keyLast4?: string | null;
  /** Whether the server has that setting (added by the server; the database cannot know). */
  credentialConfigured?: boolean;
  /** (20270307000100) when the Managing Director switched it off: only the MD can switch it on again */
  mdDisabledAt?: string | null;
  /** (20270307000100, croc_admin_overview only) the CEOs who could manage it (they run every linked department) */
  managedBy?: { id: string; name: string }[];
  enabled: boolean;
  health: CrocodialHealth;
  lastError: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  timezone: string | null;
  createdAt: string;
  updatedAt: string;
}
/** "Refresh" on a Sales dashboard (croc_refresh_*): the browser names a scope; the database works out the people and connections. */
export type CrocodialRefreshScope = 'SELF' | 'TEAM' | 'DEPARTMENT' | 'ALL' | 'HR';
export type CrocodialRefreshState = 'UP_TO_DATE' | 'REFRESH_QUEUED' | 'SYNCING' | 'PARTIALLY_SYNCED' | 'SYNC_FAILED' | 'RATE_LIMITED'
  | 'TOKEN_MISSING' | 'TOKEN_INVALID' | 'DATA_UNAVAILABLE';
export interface CrocodialRefreshRequest {
  id: string;
  scope: CrocodialRefreshScope;
  departmentId: string | null;
  /** connected people the request covers (counted from approved mappings) */
  people: number;
  connections: number;
  /** QUEUED: a read was started; JOINED: a read already running / asked for; UP_TO_DATE: read in the last 2 minutes */
  outcome: 'QUEUED' | 'JOINED' | 'UP_TO_DATE';
  requestedAt: string;
  state: CrocodialRefreshState;
  /** false while the read is queued or running */
  finished: boolean;
  /** the oldest complete read of the connections involved (null: never read) */
  lastSyncAt: string | null;
  repeated?: boolean;
}
// ---- Crocodial -> CRM lead pipeline (20270304000100)
export type CrocodialLinkStatus = 'LINKED' | 'PENDING_CREATE' | 'PENDING_LINK' | 'UNMAPPED_ASSIGNEE' | 'OUT_OF_SCOPE' | 'NOT_ENABLED' | 'AMBIGUOUS' | 'OWNER_CONFLICT' | 'PROTECTED' | 'IGNORED' | 'FAILED';
export interface CrocodialReconcileOverview {
  departments: { departmentId: string; name: string; enabled: boolean; leadImport: 'OFF' | 'PREVIEW' | 'IMPORT' }[];
  counts: Partial<Record<CrocodialLinkStatus, number>>;
  ownershipDiffers: number;
  externalLeads: number;
  missingAtSource: number;
  unknownStatuses: { status: string; leads: number }[];
  /** tagId: the lead tag the status sets; ignored: "Ignore" (20270306000100). disposition: the old value, readable for one release. */
  mappings: { status: string; disposition: string | null; tagId: string | null; ignored: boolean }[];
  unmappedAssignees: { externalId: number; name: string | null; leads: number }[];
  reconcile: { last_run_at: string | null; last_ok_at: string | null; last_error: string | null; processed_last_run: number; created_last_run: number; updated_last_run: number; duration_ms_last_run: number | null; pending: number } | null;
  resources: { resource: string; lastOkAt: string | null; lastRunAt: string | null; lastError: string | null; rowsLastRun: number | null; inProgress: boolean }[];
  recentRuns: { resource: string; outcome: string; rows: number; pages: number; finishedAt: string; seconds: number; error: string | null; rateLimited: boolean }[];
}
/** The answer of POST /crocodial/connections/:id/status-mappings (no tag and no Ignore: the mapping was removed). */
export interface CrocodialStatusMappingResult { status: string; tagId: string | null; ignored: boolean; disposition: string | null }
export interface CrocodialLeadLink {
  id: string;
  externalLeadId: number;
  status: CrocodialLinkStatus;
  reason: string | null;
  assignmentMode: 'EXTERNAL' | 'CRM_OVERRIDE';
  importSource: 'CREATED' | 'MATCHED' | 'MANUAL' | null;
  name: string | null;
  company: string | null;
  phone: string | null;
  externalStatus: string | null;
  disposition: string | null;
  externalOwner: string | null;
  mappedOwner: string | null;
  customerId: string | null;
  crmOwner: string | null;
  department: string | null;
  candidates: { id: string; name: string; lifecycle: string; owner: string | null }[];
  lastReconciledAt: string | null;
  externalUpdatedAt: string | null;
}
export interface CrocodialLeadLinkList { total: number; items: CrocodialLeadLink[] }
/** Who owns which Crocodial lead now (point in time); each lead counted once, under its one current assignee. */
export interface CrocodialTeamLeads {
  people: { profileId: string; name: string; teamId: string | null; teamName: string | null; assigned: number; contacted: number; notContacted: number; followupDue: number }[];
  totals: { assigned: number; newLeads: number; contacted: number; notContacted: number; followupDue: number };
  statuses: { status: string; disposition: string | null; leads: number }[];
  connectedEmployees: number;
}
export interface CrocodialReconcileRun { batches: number; processed: number; created: number; updated: number; held: number; failed: number; pending: number; enabled: boolean; error?: string }
export interface CrocodialLeadActivity {
  linked: boolean;
  externalLeadId?: number;
  status?: CrocodialLinkStatus;
  reason?: string | null;
  assignmentMode?: 'EXTERNAL' | 'CRM_OVERRIDE';
  externalStatus?: string | null;
  disposition?: string | null;
  externalOwner?: string | null;
  externalOwnerProfile?: string | null;
  crmOwner?: string | null;
  ownershipDiffers?: boolean;
  missingAtSource?: boolean;
  lastSyncAt?: string | null;
  lastReconciledAt?: string | null;
  calls?: { total: number; outgoing: number; incoming: number; missed: number; connected: number; talkSeconds: number; lastCallAt: string | null };
  callHistory?: { at: string | null; type: string; connected: boolean | null; seconds: number; by: string | null }[];
  remarks?: { at: string | null; text: string | null; by: string | null }[];
  followups?: { scheduledAt: string | null; done: boolean | null; completedAt: string | null; note: string | null; by: string | null }[];
  ownerHistory?: { observedAt: string; owner: string | null }[];
}
export interface CrocodialRefreshCapabilities {
  kind: 'EMPLOYEE' | 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'SUPER_ADMIN';
  active: boolean;
  /** Crocodial is switched on for a Sales department the caller works in or covers (20270303000100: a head's / CEO's scopes too) */
  rollout: boolean;
  /** (20270303000100) show the Crocodial menu: a manager whose Sales departments have Crocodial on (even before anyone is connected), or a connected person */
  eligible?: boolean;
  /** (20270303000100) the Sales departments with Crocodial on that a Department Head / CEO / Super Admin covers */
  enabledDepartments?: { departmentId: string; name: string }[];
  self: { state: 'CONNECTED' | 'NOT_MAPPED' | 'PENDING_APPROVAL' | 'NOT_ENABLED'; lastSyncAt?: string | null };
  team: { people: number } | null;
  departments: { departmentId: string; name: string; people: number; lastSyncAt: string | null }[];
  all: { people: number } | null;
  /** the caller's latest request of the last 10 minutes, to keep showing its progress after a reload */
  recent: CrocodialRefreshRequest | null;
}
/** What one server (Cloudflare / Vercel / Node.js, environment, deployment) reported about a connection's token: never the token. */
export interface CrocodialRuntimeReport {
  runtime: string;
  platform: 'cloudflare' | 'vercel' | 'node';
  environment: string | null;
  deployment: string | null;
  host: string | null;
  credentialDetected: boolean;
  credentialFormatValid: boolean;
  context: 'PAGE' | 'TEST' | 'SYNC' | 'REFRESH';
  reportedAt: string;
}
export interface CrocodialConnectionHealth {
  connection: CrocodialConnection;
  syncable: boolean;
  refreshRequestedAt: string | null;
  lastManualSyncAt: string | null;
  lastSyncAt: string | null;
  syncRunning: boolean;
  syncInProgress: boolean;
  lastSyncError: string | null;
  connectedPeople: number;
  refreshesToday: number;
  runtimes: CrocodialRuntimeReport[];
  /** checked live by the server answering this page */
  current: { nameValid: boolean; credentialDetected: boolean; credentialFormatValid: boolean };
}
export interface CrocodialHealthReport {
  /** the server answering this page */
  server: { runtime: string; platform: 'cloudflare' | 'vercel' | 'node'; environment: string | null; deployment: string | null; host: string | null };
  connections: CrocodialConnectionHealth[];
}
/** (20270330000100) the function a Crocodial rollout, link or mapping is for. Support is configured by the Super Admin only. */
export type CrocodialDivision = 'SALES' | 'SUPPORT';
export interface CrocodialMapping {
  id: string;
  connectionId: string;
  externalEmployeeId: number;
  externalName: string | null;
  profileId: string;
  profileName: string;
  departmentId: string;
  departmentName: string | null;
  division: CrocodialDivision;
  roleSnapshot: { role?: string; salesSubRole?: string | null; teamId?: string | null; teamName?: string | null };
  status: 'PENDING' | 'APPROVED' | 'REVOKED';
  approvedByName: string | null;
  approvedAt: string | null;
  effectiveFrom: string | null;
  endedAt: string | null;
  endReason: string | null;
  createdAt: string;
  live: boolean;
  /** (20270321000100) the Crocodial branch the person was mapped from, and the last successful read of the connection */
  branchExternalId?: number | null;
  branchName?: string | null;
  lastSyncAt?: string | null;
}
export interface CrocodialAdminOverview {
  rollout: { departmentId: string; departmentName: string; departmentSlug: string; division: CrocodialDivision; allowed: boolean; note: string | null; updatedAt: string }[];
  connections: CrocodialConnection[];
  departmentLinks: { id: string; connectionId: string; departmentId: string; departmentName: string; division: CrocodialDivision; enabled: boolean; stage: 'PILOT' | 'PRODUCTION'; updatedAt: string;
    /** (20270307000100) when the Managing Director switched the link off */
    mdDisabledAt?: string | null;
    /** (20270321000100) the Crocodial branch this department link serves; empty = every branch of the account */
    branchExternalId?: number | null; branchName?: string | null }[];
  /** (20270307000100) the Sales departments a connection may be linked to: every one for the MD, the ones they run for a CEO */
  departments?: { id: string; name: string; slug: string }[];
  mappings: CrocodialMapping[];
  externalEmployees: { connectionId: string; externalId: number; name: string | null; isActive: boolean | null; branchIds: number[]; lastSeenAt: string; missingSince: string | null; mappingStatus: 'PENDING' | 'APPROVED' | null }[];
  externalBranches: { connectionId: string; externalId: number; name: string | null; status: string | null; missingSince: string | null }[];
  audit: { at: string; action: string; actorName: string | null; entityId: string | null; metadata: Record<string, unknown> }[];
}
// ---- Crocodial Admin accounts (20270328000100): one connection = one Crocodial Admin account, read as a whole ----
/** GET /crocodial/connections/:id/account: the account's branches, users, mapping and sync state. Counts only; no token and no token name. */
export interface CrocodialAccountBranch {
  id: number; name: string | null; status: string | null; missing: boolean;
  /** users in the branch (a user of two branches counts in each) and the leads and calls of those users */
  employees: number; leads: number; calls: number;
  /** the CRM department this branch is mapped to, if any; viaEveryBranch: a link with no branch serves it */
  link: { departmentId: string; departmentName: string; division: CrocodialDivision; enabled: boolean; leadImport: 'OFF' | 'PREVIEW' | 'IMPORT'; viaEveryBranch: boolean } | null;
}
export interface CrocodialAccountEmployee {
  id: number; name: string | null; isActive: boolean | null; missing: boolean; branchIds: number[]; branchNames: string[];
  calls: number; leads: number; lastCallAt: string | null;
  mappingStatus: 'PENDING' | 'APPROVED' | null; mappedTo: string | null; mappedDepartment: string | null;
}
export interface CrocodialAccount {
  connectionId: string; name: string; accountLabel: string | null; health: string; enabled: boolean;
  lastError: string | null; lastSuccessAt: string | null; lastSyncAt: string | null; timezone: string | null;
  /** false: the Outbound API fields this integration reads carry no manager, branch head or role, so none is shown */
  managersAvailable: boolean;
  counts: { branches: number; mappedBranches: number; unmappedBranches: number; employees: number; mappedEmployees: number; unmappedEmployees: number;
            leads: number; calls: number; unattributedLeads: number; unattributedCalls: number };
  branches: CrocodialAccountBranch[];
  employees: CrocodialAccountEmployee[];
  syncErrors: { resource: string; error: string; at: string | null }[];
  /** other connections that read the same users or branches: two tokens of one Crocodial account (reported, never merged) */
  overlaps: { connectionId: string; name: string; sharedEmployees: number; sharedBranches: number }[];
}
/** POST /crocodial/connections/:id/key (20270307000100): the key was tested and stored; never the key itself. */
export interface CrocodialKeySaveResult { ok: true; last4: string; users: number }
export interface CrocodialProfileCheck {
  profileId: string;
  name: string;
  status: string;
  role: string;
  salesSubRole: string | null;
  departmentId: string | null;
  departmentName: string | null;
  teamId: string | null;
  teamName: string | null;
  teamDivision: string | null;
  active: boolean;
  inDepartment: boolean;
  inFunction: boolean;
  eligible: boolean;
}
/** GET /crocodial/connections/:id/mapping-candidates (20270307000100): the ACTIVE people of a linked department who can be mapped there. */
export interface CrocodialMappingCandidate {
  id: string;
  fullName: string;
  email: string | null;
  role: string;
  salesSubRole: string | null;
  teamName: string | null;
}
export interface CrocodialMappingCheck {
  profile: CrocodialProfileCheck | null;
  externalEmployee: { externalId: number; name: string | null; isActive: boolean | null } | null;
  externalAlreadyMapped: boolean;
  profileAlreadyMapped: boolean;
  departmentLinked: boolean;
}
export interface CrocodialTestResult {
  ok: boolean;
  health: Exclude<CrocodialHealth, 'UNKNOWN'>;
  message: string;
  employees: number;
  branches: number;
  timezone: string | null;
  requests: number;
}
export interface CrocodialMyStatus {
  enabled: boolean;
  connectionName?: string;
  externalName?: string | null;
  departmentName?: string;
  lastSuccessAt?: string | null;
  health?: CrocodialHealth;
  timezone?: string | null;
}

export type CrocodialSyncResource = 'leads' | 'call-logs' | 'followups' | 'remarks';
export interface CrocodialSyncStatus {
  connectionId: string;
  syncable: boolean;
  lastManualSyncAt: string | null;
  resources: { resource: CrocodialSyncResource; checkpoint: string | null; lastFullAt: string | null; running: boolean; inProgress: boolean;
    lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; rowsLastRun: number | null; skippedLastRun: number | null }[];
  counts: { leads: number; calls: number; followups: number; remarks: number; missing: number };
  /** Records whose Crocodial user has no approved mapping: kept, never counted for anyone. */
  unmatched: { calls: number; followups: number; leads: number };
  unmatchedByUser: { externalId: number; name: string | null; calls: number }[];
  recentRuns: { resource: CrocodialSyncResource; startedAt: string; finishedAt: string; outcome: 'DONE' | 'PARTIAL' | 'FAILED'; fullPull: boolean; pages: number; rows: number; skipped: number; error: string | null }[];
}
export interface CrocodialSyncRunResult {
  connections: { connectionId: string; health: string; error?: string;
    resources: { resource: CrocodialSyncResource; outcome: 'DONE' | 'PARTIAL' | 'FAILED' | 'SKIPPED'; pages: number; rows: number; skipped: number; error?: string }[] }[];
  requests: number;
  note: string | null;
}

/** One person's Crocodial activity (croc_activity): absent figures mean "not available", never zero. */
export interface CrocodialActivity {
  enabled: boolean;
  reason?: 'NOT_ENABLED';
  available?: boolean;
  stale?: boolean;
  lastSyncAt?: string | null;
  timezone?: string;
  from?: string;
  to?: string;
  person?: { id: string; name: string; role: string; salesSubRole: string | null };
  demos?: { scheduled: number; completed: number; cancelled: number; upcoming: number };
  calls?: { made: number; connected: number; notConnected?: number; connectRate: number | null; talkSeconds: number; incoming: number; missed: number; uniqueLeads: number; uniqueNumbers?: number };
  followups?: { scheduled: number; completed: number; completionRate: number | null; overdue: number };
  leads?: { assigned: number; neverCalled: number; followUpDue: number };
  remarks?: number;
  daily?: { day: string; made: number; connected: number }[];
  recentCalls?: { callAt: string; type: string; connected: boolean | null; durationSeconds: number | null; contactName: string | null; phone: string | null; leadStatus: string | null }[];
  upcomingFollowups?: { scheduledAt: string; note: string | null; leadName: string | null; overdue: boolean }[];
}

/** The connected people a manager may see (croc_team_activity). Totals cover only these people, never the whole department. */
/** A person's Crocodial leads (croc_leads): assigned to their mapped Crocodial user now; phones masked. */
export interface CrocodialLeads {
  enabled: boolean;
  reason?: 'NOT_ENABLED';
  person?: { id: string; name: string };
  counts?: { all: number; neverCalled: number; followUpDue: number };
  total?: number;
  page?: number;
  pageSize?: number;
  lastSyncAt?: string | null;
  items?: {
    id: number; name: string | null; company: string | null; city: string | null; status: string | null; source: string | null; phone: string | null;
    called: boolean | null; dialerOutcome: string | null; remarkCount: number | null; nextFollowupAt: string | null; followUpDue: boolean | null;
    lastInteractionAt: string | null; createdAt: string | null; calls: number;
    /** the linked CRM lead and its demo (20270426000300); absent before that migration or when the lead is not linked */
    crm?: { leadId: string | null; linkStatus: string; demoStatus: string | null; businessAssociate: string | null; demoStartsAt: string | null } | null;
  }[];
}
/** Crocodial My leads › Demo required (20270426000400): the lead as Appointo shows it, with the Crocodial lead and whether it was imported now. */
export type CrocodialLeadDemoRequired = TelecallerDemoRow & { externalLeadId: number; imported: boolean };
export interface CrocodialTeamActivity {
  connectedEmployees: number;
  label: string;
  stage: 'PILOT' | 'PRODUCTION';
  from: string | null;
  to: string | null;
  oldestSyncAt: string | null;
  anyStale: boolean;
  unavailable: number;
  note: string;
  people: {
    profileId: string; name: string; role: string; salesSubRole: string | null; teamId: string | null; teamName: string | null;
    departmentId: string; departmentName: string | null; available: boolean; stale: boolean; lastSyncAt: string | null;
    calls: CrocodialActivity['calls'] | null; followups: CrocodialActivity['followups'] | null; demos: CrocodialActivity['demos'] | null;
  }[];
  totals: { made: number; connected: number; notConnected?: number; connectRate: number | null; talkSeconds: number; uniqueLeads: number; uniqueNumbers?: number; followupsScheduled: number;
    followupsCompleted: number; followupsOverdue: number; demosScheduled: number; demosCompleted: number };
  teams: { teamId: string | null; teamName: string | null; people: number; made: number | null; connected: number | null }[];
  daily: { day: string; made: number; connected: number }[];
}

// ---------------------------------------------------------------------------
// Sales Department Head: role-wise sections (migration 20270117000300). Read-only figures counted from existing records.
// ---------------------------------------------------------------------------
export type SalesRole = 'TELECALLER' | 'BUSINESS_ASSOCIATE';
/** OFF: no approved Crocodial mapping; NOT_SYNCED: connected, first sync not finished; ON: call figures available. */
export type SalesRoleCrocodialState = 'OFF' | 'NOT_SYNCED' | 'ON';
/** Call figures come from Crocodial only (null unless crocodial = ON); demo figures from the CRM demo schedule; the rest are CRM records. */
export interface SalesRoleMetrics {
  crocodial: SalesRoleCrocodialState;
  calls: number | null; connected: number | null; notConnected: number | null; connectRate: number | null; uniqueNumbers: number | null; talkSeconds: number | null;
  // Telecaller (CRM)
  leadsCreated?: number; convertedLeads?: number;
  // Business Associate (CRM)
  leadsAssigned?: number; demosScheduled?: number; demosCompleted?: number; demosCancelled?: number; demosUpcoming?: number;
  quotations?: number; dealsClosed?: number; dealValue?: number;
}
export interface SalesRolePersonRow {
  id: string; name: string; email: string | null; phone: string | null; employeeCode: string; status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  teamId: string | null; teamName: string | null; teamLeadId: string | null; teamLeadName: string | null;
}
export interface SalesRoleList {
  role: SalesRole; from: string; to: string; total: number; page: number; pageSize: number;
  teamLeads: { id: string; name: string }[];
  items: (SalesRolePersonRow & { metrics: SalesRoleMetrics })[];
}
/** One Crocodial call as the screens show it (number masked to its last 4 digits). */
export interface SalesRoleCall {
  id: number; callAt: string; type: string | null; connected: boolean | null; durationSeconds: number | null; contactName: string | null; phone: string | null; leadStatus: string | null;
}
export interface SalesRolePersonDashboard {
  role: SalesRole; from: string; to: string;
  person: SalesRolePersonRow & { joinedAt: string };
  metrics: SalesRoleMetrics;
  crocodial: { state: SalesRoleCrocodialState; lastSyncAt: string | null; stale: boolean };
  /** one row per day of the period (India time); calls / connected are null when the person is not connected to Crocodial */
  daily: ({ day: string } & Record<string, number | string | null>)[];
  records: {
    calls: SalesRoleCall[];
    leads?: { id: string; name: string; company: string | null; stage: string; leadStatus: string | null; convertedTo: string | null; createdAt: string }[];
    contacts?: { id: string; name: string; company: string | null; stage: string; assignedAt: string; telecaller: string | null }[];
    demos?: { id: string; title: string; client: string; startsAt: string; mode: string; status: string }[];
    quotations?: { id: string; number: string; revision: number; client: string; total: number; finalizedAt: string }[];
    deals?: { id: string; name: string; company: string | null; stage: string; dealAmount: number | null; closedAt: string }[];
  };
}

// ---------------------------------------------------------------------------
// Client meetings (migration 20270122000200): a meeting of kind CLIENT_MEETING with the client as its outside guest
// ---------------------------------------------------------------------------
export interface ClientMeetingInput {
  clientName: string; clientEmail: string; companyName: string; title: string; agenda: string;
  startsAt: string; endsAt: string; timezone?: string | null; mode: 'ONLINE' | 'OFFLINE'; meetLink?: string | null; location?: string | null;
  hostId?: string | null; clientRequestId: string;
}
/** The meeting as created; duplicate: the same form was already sent (no second meeting, no second e-mail). */
export type ClientMeetingResult = Meeting & { client: { name: string | null; email: string } | null; duplicate: boolean };
/** One e-mail of a meeting and how its delivery went (meeting_mail_outbox). */
export interface MeetingMail {
  id: number; toEmail: string; toName: string | null; kind: string; external: boolean;
  status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED'; attempts: number; lastError: string | null; sentAt: string | null; createdAt: string; meetingVersion: number;
  /** a later new-time or cancellation e-mail to the same person replaced it (it is not sent again) */
  superseded: boolean;
}

// ---------------------------------------------------------------------------
// Bugs for the Developers team (migration 20270122000300)
// ---------------------------------------------------------------------------
export type DevBugStatus = 'PENDING' | 'UNDER_REVIEW' | 'IN_PROGRESS' | 'TESTING' | 'NEEDS_INFO' | 'RESOLVED' | 'REJECTED' | 'CLOSED' | 'DUPLICATE';
/** Issue routing (20270128000200): EMPLOYEE (an employee reported it), HR_REPORT (HR reported it), HR_ESCALATION (HR escalated an employee issue) */
export type DevBugSource = 'EMPLOYEE' | 'HR_REPORT' | 'HR_ESCALATION' | 'DASHBOARD_EXPLORER';
export type DevIssueCategory = 'BUG' | 'FEATURE_REQUEST' | 'ACCESS_LOGIN' | 'DATA_ISSUE' | 'PERFORMANCE' | 'OTHER'
  | 'SECURITY' | 'INFRASTRUCTURE' | 'UI_UX' | 'TECH_ASSISTANCE' | 'INTEGRATION';
export type DevIssuePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export interface DevBugRouting {
  category?: DevIssueCategory; priority?: DevIssuePriority; source?: DevBugSource; sourceIssueReference?: string | null;
  affectedDepartment?: string | null; affectedEmployee?: string | null;
}
export type DevBugAssignmentStatus = 'UNASSIGNED' | 'ASSIGNED';
export interface DevBugRow extends DevBugRouting {
  id: string; reference: string; title: string; status: DevBugStatus; reporterName: string; department: string | null; designation: string | null;
  assigneeId: string | null; assigneeName: string | null; attachmentCount: number; createdAt: string; updatedAt: string; resolvedAt: string | null;
  /** UNASSIGNED: every developer sees it; ASSIGNED: the Team Lead and the assigned developer only (20270122000400) */
  assignmentStatus: DevBugAssignmentStatus; assignedByName: string | null; assignedAt: string | null;
  /** the reporter's own list carries the resolution note */
  resolutionNote?: string | null;
  /** the last message of the conversation between the reporter and the developers */
  lastMessage?: { from: 'REPORTER' | 'DEVELOPER'; note: string | null; by: string | null; at: string } | null;
  /** shared tracking (20270312000400): overall progress 0-100, the team members who worked on it (names), the last update */
  progress?: number; contributors?: string[]; lastUpdateAt?: string | null; lastUpdateBy?: string | null;
}
export interface DevBugHistoryEntry { id: number; kind: 'SUBMITTED' | 'ASSIGNED' | 'STATUS' | 'COMMENT' | 'MESSAGE' | 'PROGRESS' | 'TRIAGED' | 'TASK_LINKED' | 'TASK_UNLINKED' | 'TASKS_DONE'; internal: boolean; note: string | null; data: Record<string, unknown>; by: string | null; byId?: string | null; at: string }
/** a team member who worked on a bug, derived from its history (shared tracking, 20270312000400) */
export interface DevBugContributor { id: string; name: string; updates: number; lastAt: string }
export interface DevBug extends DevBugRouting {
  sourceIssueId?: string | null; affectedDepartmentId?: string | null; affectedEmployeeId?: string | null;
  id: string; reference: string; title: string; description: string; steps: string | null; status: DevBugStatus;
  reporterId: string; reporterName: string; department: string | null; designation: string | null;
  assigneeId: string | null; assigneeName: string | null; resolutionNote: string | null; resolvedAt: string | null; createdAt: string; updatedAt: string;
  assignmentStatus: DevBugAssignmentStatus; assignedById: string | null; assignedByName: string | null; assignedAt: string | null;
  /** the assignment history (the team only; empty for the reporter) */
  assignments: { to: string | null; by: string | null; at: string }[];
  /** fromIssue: a file of the escalated employee issue (referenced, not copied) */
  attachments: { id: string; name: string; mime: string; size: number; fromIssue?: boolean }[];
  /** internal comments only for the developers */
  history: DevBugHistoryEntry[];
  duplicate?: boolean;
  /** shared tracking (20270312000400): overall progress 0-100, the version (a change made on an old screen is refused), the contributors and the last progress update */
  progress?: number; version?: number; contributors?: DevBugContributor[];
  latestUpdate?: { by: string | null; at: string; work: string | null; statusTo: string | null; progressTo: number | null } | null;
}
export interface DevBugList {
  total: number;
  counts: { PENDING: number; IN_PROGRESS: number; RESOLVED: number; REJECTED: number; MINE: number; UNASSIGNED: number;
    UNDER_REVIEW?: number; TESTING?: number; NEEDS_INFO?: number; CLOSED?: number; OPEN?: number; DUPLICATE?: number; UNTRIAGED?: number };
  /** every developer sees every bug (20270312000400); isLead only says who may name an optional primary contact */
  isLead: boolean;
  /** the lead's view of the team's workload */
  byDeveloper: { id: string; name: string; open: number; closed: number; updates?: number }[];
  items: DevBugRow[];
}
/** developers: who the Team Lead can assign to (empty for everyone else) */
export interface DevBugAccess { isDeveloper: boolean; isLead: boolean; meId?: string | null; developers: { id: string; name: string }[]; /** the whole team (20270312000400) */ team?: { id: string; name: string; isLead: boolean }[] }
export interface DevTeamMember { id: string; name: string; email: string | null; active: boolean; isLead: boolean; department: string | null; addedAt: string }

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 3a: the ticket's details, triage and duplicates (20270414000600).
// Optional: a database that has not run the migration does not send them.
// ---------------------------------------------------------------------------
export type DevBugBusinessImpact = 'BLOCKS_WORK' | 'SLOWS_WORK' | 'MINOR' | 'COSMETIC';
export type DevBugEnvironment = 'PRODUCTION' | 'TESTING' | 'OTHER';
/** an application a ticket may be about (an AI Studio project): GET /bugs/projects */
export interface DevBugProject { id: string; name: string; code: string | null }
export interface DevBugTicketFields {
  projectId?: string | null; projectName?: string | null; module?: string | null; affectedUrl?: string | null;
  expectedBehaviour?: string | null; actualBehaviour?: string | null; businessImpact?: DevBugBusinessImpact | null;
  device?: string | null; browser?: string | null; os?: string | null; environment?: DevBugEnvironment | null; extraNotes?: string | null;
  reopenCount?: number;
  /** the original of a duplicate: its reference and status (its id for the team only) */
  duplicateOf?: { id: string | null; reference: string; status: DevBugStatus } | null;
  /** the team only */
  triagedAt?: string | null; triagedByName?: string | null; duplicates?: { id: string; reference: string; title: string }[];
  /** triage / duplicate: false when nothing changed (a double click) */
  changed?: boolean;
}
export interface DevBugRowTicketFields {
  projectName?: string | null; businessImpact?: DevBugBusinessImpact | null; environment?: DevBugEnvironment | null;
  /** the team's list only */
  triaged?: boolean; reopenCount?: number; duplicateOfReference?: string | null;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBug extends DevBugTicketFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBugRow extends DevBugRowTicketFields {}

// ---------------------------------------------------------------------------
// Developer tickets Phase 3b (migration 20270414000700): tickets and the tasks that do the work
// ---------------------------------------------------------------------------
/** NONE: no task yet; SCHEDULED: work is planned; DONE: every linked task is completed (the reporter reads only this) */
export type DevBugWork = 'NONE' | 'SCHEDULED' | 'DONE';
/** A task linked to a ticket, as the developers see it (its title and person only if they may open the task) */
export interface DevBugLinkedTask {
  taskId: string; taskKey: string | null; status: AiStudioTaskStatus; devStage: AiStudioDevStage | null; progress: number;
  canOpen: boolean; title: string | null; assigneeName: string | null; projectName: string | null;
  linkedByName: string | null; linkedAt: string; note: string | null; canUnlink: boolean;
}
export interface DevBugTaskFields {
  work?: DevBugWork;
  /** the team only */
  tasks?: DevBugLinkedTask[]; canLinkTask?: boolean; canCreateTask?: boolean;
  /** POST /bugs/:id/tasks/new: the task made (or found again for a repeated request) */
  createdTask?: AiStudioTaskBrief;
}
export interface DevBugRowTaskFields { work?: DevBugWork }
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBug extends DevBugTaskFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBugRow extends DevBugRowTaskFields {}
/** GET /ai-studio/tasks/:id/tickets: the tickets a task works on (developers only; null for anyone else) */
export interface AiStudioTaskTicket {
  id: string; reference: string; title: string; status: DevBugStatus; priority: string; category: string; department: string | null; createdAt: string; linkedAt: string;
}

// ---------------------------------------------------------------------------
// Developer tickets Phase 3c (migration 20270414000800): reply targets in working time and their escalation (D6)
// ---------------------------------------------------------------------------
/** Urgent is the brief's "Critical"; a feature request has its own target whatever its priority */
export type DevBugSlaTargetKey = 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW' | 'FEATURE_REQUEST';
/** DUE / DUE_SOON (three quarters gone) / OVERDUE while the clock runs; MET / MISSED once it stopped; NONE: nothing measured */
export type DevBugSlaState = 'DUE' | 'DUE_SOON' | 'OVERDUE' | 'MET' | 'MISSED' | 'NONE';
/** The reply clock, in working minutes (the team's lists) */
export interface DevBugSlaBrief {
  targetKey: DevBugSlaTargetKey; responseTargetMinutes: number; responseMinutes: number; responseState: DevBugSlaState;
}
/** Every measure (the team's ticket) */
export interface DevBugSla extends DevBugSlaBrief {
  resolutionTargetMinutes: number | null; resolutionMinutes: number | null; resolutionState: DevBugSlaState;
  acknowledgedAt: string | null; acknowledgeMinutes: number | null; firstResponseAt: string | null;
  investigationAt: string | null; investigationMinutes: number | null; resolvedAt: string | null;
  /** working minutes in Needs information: waiting for the reporter, not counted against the resolution target */
  waitingMinutes: number;
  /** the reply target passed and the lead was told */
  escalated: boolean;
  coverage: { start: string; end: string; allDays: boolean };
}
/** null for a ticket raised before the targets were switched on; absent before the migration and for the reporter */
export interface DevBugSlaFields { sla?: DevBugSla | null }
export interface DevBugRowSlaFields { sla?: DevBugSlaBrief | null }
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBug extends DevBugSlaFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DevBugRow extends DevBugRowSlaFields {}
export interface DevBugSlaTarget {
  targetKey: DevBugSlaTargetKey; responseMinutes: number; resolutionMinutes: number | null; escalateAfterMinutes: number | null;
}
/** Numbers only (the Managing Director reads no ticket, D8) */
export interface DevBugSlaSummary { open: number; urgent: number; untriaged: number; pastReplyTarget: number; escalated: number }
/** GET /bugs/sla: developers and the Managing Director; null for anyone else */
export interface DevBugSlaSettings {
  coverageStart: string; coverageEnd: string; urgentAllDays: boolean; enabled: boolean; startedAt: string;
  updatedAt: string; updatedByName: string | null; canEdit: boolean; targets: DevBugSlaTarget[]; summary: DevBugSlaSummary;
}

// ---------------------------------------------------------------------------
// Post-meeting summaries and the CEO's Meeting Decisions (migration 20270124000200)
// ---------------------------------------------------------------------------
export type MeetingSummaryStatus = 'PENDING' | 'DRAFT' | 'SUBMITTED' | 'REVISION_REQUESTED' | 'REVISED';
export type MeetingSummaryOwnerMethod =
  | 'SENIORITY' | 'HOST' | 'CREATOR' | 'SELECTED' | 'DELEGATED' | 'TRANSFERRED' | 'ROUTED' | 'ESCALATED' | 'NO_LEADER' | 'SELECTION_REQUIRED';
export type MeetingDecisionStatus = 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'IMPLEMENTED' | 'ON_HOLD';
export type MeetingActionStatus = 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'BLOCKED' | 'CANCELLED';
export type MeetingActionPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type MeetingBlockerCategory = 'PENDING_APPROVAL' | 'RESOURCE' | 'OPERATIONAL' | 'CUSTOMER_ESCALATION' | 'DEPENDENCY' | 'CEO_DECISION' | 'OTHER';
/** A colleague as a summary shows them: rank 4 CEO, 3 Operations Head, 2 Department Head, 1 Team Lead, 0 member. */
export interface MeetingSummaryPerson {
  id: string;
  name: string;
  rank: number;
  roleLabel: string;
  position: string | null;
  active: boolean;
  department: string | null;
  team: string | null;
}
export interface MeetingSummaryAttendee extends MeetingSummaryPerson {
  invited: boolean;
  response: string | null;
  /** null: not confirmed yet. */
  attended: boolean | null;
}
export interface MeetingSummaryDecision {
  id?: string;
  key: string;
  title: string;
  description: string | null;
  departmentId: string | null;
  department?: string | null;
  teamId: string | null;
  team?: string | null;
  decidedBy: string | null;
  decidedByName?: string | null;
  status: MeetingDecisionStatus;
  ceoFollowUp?: boolean;
  ceoFollowUpNote?: string | null;
}
export interface MeetingSummaryAction {
  id?: string;
  key: string;
  title: string;
  description: string | null;
  assigneeId: string;
  assigneeName?: string | null;
  dueDate: string | null;
  priority: MeetingActionPriority;
  status: MeetingActionStatus;
  decisionKey: string | null;
  overdue?: boolean;
  completedAt?: string | null;
  updatedAt?: string | null;
}
export interface MeetingSummaryBlocker {
  id?: string;
  key: string;
  category: MeetingBlockerCategory;
  description: string;
  needsCeoAttention: boolean;
  ceoFollowUp?: boolean;
  ceoFollowUpNote?: string | null;
}
export interface MeetingSummaryContent {
  purposeNote: string | null;
  executiveSummary: string | null;
  discussionPoints: string[];
  noDecisions: boolean;
  noBlockers: boolean;
  nextSteps: string | null;
  followUp: { required: boolean; date: string | null; outcome: string | null };
  decisions: MeetingSummaryDecision[];
  actions: MeetingSummaryAction[];
  blockers: MeetingSummaryBlocker[];
}
export interface MeetingSummaryRevision {
  revisionNo: number;
  kind: 'SUBMITTED' | 'REVISED';
  changeNote: string | null;
  actor: string | null;
  createdAt: string;
  snapshot: MeetingSummaryContent & { submittedBy?: string; submittedAt?: string; attended?: string[] };
}
export interface MeetingSummary {
  id: string;
  status: MeetingSummaryStatus;
  overdue: boolean;
  dueAt: string;
  isHistorical: boolean;
  owner: MeetingSummaryPerson | null;
  ownerMethod: MeetingSummaryOwnerMethod | null;
  ownerReason: string | null;
  ownerAssignedBy: string | null;
  ownerAssignedAt: string | null;
  selectionRequired: boolean;
  candidates: MeetingSummaryPerson[];
  attendanceConfirmedAt: string | null;
  attendanceConfirmedBy: string | null;
  revisionNo: number;
  version: number;
  submittedAt: string | null;
  firstSubmittedAt: string | null;
  submittedBy: string | null;
  updatedAt: string;
  canRead: boolean;
  content: MeetingSummaryContent | null;
  comments: { id: number; kind: 'CLARIFICATION' | 'RESPONSE' | 'FOLLOW_UP'; body: string; author: string | null; createdAt: string }[] | null;
  revisions: MeetingSummaryRevision[] | null;
  history: { kind: string; note: string | null; actor: string | null; createdAt: string }[] | null;
  assignable: { id: string; name: string; roleLabel: string }[] | null;
  routeTargets: MeetingSummaryPerson[] | null;
}
/** One meeting's summary as the viewer may see it (outcome fields only: no guests, links or locations). */
export interface MeetingSummaryView {
  meetingId: string;
  eligible: boolean;
  started: boolean;
  ended: boolean;
  meeting: {
    id: string; reference: string; title: string; purpose: string | null; kind: string; status: string;
    startsAt: string; endsAt: string; timezone: string;
    department: string | null; departmentId: string | null; division: string | null; team: string | null;
    host: MeetingSummaryPerson | null; organiser: MeetingSummaryPerson | null;
    /** a meeting with the Managing Director (20270416000100): the Managing Director; the requester is `host` */
    with?: MeetingSummaryPerson | null;
  };
  attendance: MeetingSummaryAttendee[];
  can: { confirmAttendance: boolean; edit: boolean; submit: boolean; amend: boolean; assignOwner: boolean; clarify: boolean; flag: boolean; reply: boolean; updateActions: boolean };
  summary: MeetingSummary | null;
}
export interface MeetingSummaryRow {
  meetingId: string;
  reference: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  meetingStatus: string;
  department: string | null;
  departmentId: string | null;
  team: string | null;
  teamId: string | null;
  owner: MeetingSummaryPerson | null;
  ownerMethod: MeetingSummaryOwnerMethod | null;
  hostName: string | null;
  attendees: number;
  invited: number;
  status: MeetingSummaryStatus;
  overdue: boolean;
  dueAt: string;
  isHistorical: boolean;
  awaitingAttendance: boolean;
  decisions: number;
  actions: number;
  openActions: number;
  blockers: number;
  needsAttention: boolean;
  submittedAt: string | null;
  revisionNo: number;
  version: number;
}
export type MeetingSummaryTab = 'PENDING' | 'DRAFT' | 'SUBMITTED' | 'OVERDUE' | 'ALL';
export interface MeetingSummaryList {
  items: MeetingSummaryRow[];
  total: number;
  counts: Record<'PENDING' | 'DRAFT' | 'SUBMITTED' | 'OVERDUE', number>;
}
export interface MyMeetingAction {
  id: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  priority: MeetingActionPriority;
  status: MeetingActionStatus;
  overdue: boolean;
  meetingId: string;
  meetingTitle: string;
  meetingStartsAt: string;
  ownerName: string | null;
}
export interface MeetingReportsOverview {
  held: number;
  submitted: number;
  revisionRequested: number;
  pending: number;
  overdue: number;
  decisions: number;
  openActions: number;
  overdueActions: number;
  attention: number;
  latestDecisions: { id: string; title: string; description: string | null; status: MeetingDecisionStatus; ceoFollowUp: boolean; decidedByName: string | null;
    department: string | null; meetingId: string; meetingTitle: string; meetingStartsAt: string }[];
  attentionItems: { type: 'BLOCKER' | 'DECISION'; id: string; text: string; category: MeetingBlockerCategory | null; flagged: boolean; meetingId: string; meetingTitle: string }[];
  departments: { id: string; name: string }[];
  teams: { id: string; name: string; departmentId: string }[];
  leaders: MeetingSummaryPerson[];
  overdueHours: number;
}
export interface MeetingReportList { items: MeetingSummaryRow[]; total: number }
export interface MeetingReportAction {
  id: string;
  title: string;
  description: string | null;
  status: MeetingActionStatus;
  priority: MeetingActionPriority;
  dueDate: string | null;
  overdue: boolean;
  assigneeName: string | null;
  decision: string | null;
  meetingId: string;
  meetingTitle: string;
  meetingStartsAt: string;
  ownerName: string | null;
  department: string | null;
  updatedAt: string;
}
export interface MeetingReportActionList { items: MeetingReportAction[]; total: number }

// ---------------------------------------------------------------------------
// Notification Health (migration 20270126000200). Counts, times, statuses and short failure codes only: never a device address or key.
// "Accepted" means the push service took the message, not that the device showed it or made a sound.
// ---------------------------------------------------------------------------
export type NotificationHealthStatus = 'READY' | 'SETUP_REQUIRED' | 'NOTIFICATIONS_BLOCKED' | 'DEVICE_NOT_REGISTERED' | 'PUSH_UNAVAILABLE'
  | 'DELIVERY_FAILED' | 'RETRY_PENDING' | 'REMINDERS_DISABLED' | 'COMPANY_PAUSED';
export type NotificationSoundStatus = 'CONFIRMED' | 'AUDIO_ENABLED' | 'AUDIO_LOCKED' | 'UNKNOWN';
export interface NotificationHealthEmployee {
  profileId: string;
  name: string;
  role: string;
  designation: string | null;
  departmentId: string | null;
  department: string | null;
  status: NotificationHealthStatus;
  remindersEnabled: boolean;
  effective: { punchIn: string; lunch: string; punchOut: string };
  activeDevices: number;
  inactiveDevices: number;
  expiredDevices: number;
  lastAcceptedAt: string | null;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
  failed7d: number;
  retryPending: number;
  pending: number;
  todayGenerated: number;
  todayNoDevice: number;
  reminderMissing: boolean;
  noReminderToday: boolean;
  onLeave: boolean;
  attendanceStatus: string;
  blockedReported: boolean;
  lastDeviceCheckAt: string | null;
  testConfirmedAt: string | null;
  soundStatus: NotificationSoundStatus;
}
export interface NotificationHealthReport {
  generatedAt: string;
  today: string;
  pushConfigured: boolean | null;
  summary: { eligible: number; remindersEnabled: number; remindersDisabled: number; withDevice: number; withoutDevice: number; recentFailures: number;
             reminderMissing: number; ready: number; byStatus: Partial<Record<NotificationHealthStatus, number>> };
  queue: { pending: number; retryPending: number; accepted24h: number; failed24h: number; expired24h: number; cancelled24h: number };
  todayReminders: { generated: number; bellWritten: number; noDevice: number; pushOff: number };
  scheduler: {
    lastSuccessAt: string | null; lastRunAt: string | null; lastRunOk: boolean | null; lastError: string | null; lastRunPushConfigured: boolean | null;
    runs24h: number; failedRuns24h: number; health: 'HEALTHY' | 'DELAYED' | 'NOT_RUNNING';
    last24h: { attempted: number; accepted: number; failed: number; retry: number; gone: number; noDevice: number; generated: number };
  };
  employees: NotificationHealthEmployee[];
}
export interface NotificationHealthDetail {
  profileId: string;
  name: string;
  devices: { id: string; label: string | null; active: boolean; createdAt: string; lastSuccessAt: string | null; lastFailureAt: string | null;
             lastFailureCode: string | null; failureCount: number; deactivatedReason: string | null; testConfirmedAt: string | null }[];
  browsers: { label: string | null; permission: string; pushState: string; audioState: string; standalone: boolean; checkedAt: string }[];
  deliveries: { id: number; kind: 'ATTENDANCE_REMINDER' | 'TEST'; reminderKind: string | null; step: number | null; device: string | null; status: string;
                attempts: number; statusCode: number | null; error: string | null; createdAt: string; acceptedAt: string | null; finishedAt: string | null }[];
  reminders: { date: string; kind: string; step: number; dueAt: string | null; sentAt: string; pushStatus: string | null; devices: number }[];
}
/** A test notification: `sent` = devices whose push service accepted it. */
export interface NotificationTestResult { devices: number; sent: number; retry: number; failed: number; gone: number; pushConfigured: boolean }

// ---------------------------------------------------------------------------
// Email Management (migration 20270201000100). No message bodies, links, codes or keys anywhere. "ACCEPTED" means the provider took the
// e-mail; DELIVERY_CONFIRMED needs the provider's own delivery event.
// ---------------------------------------------------------------------------
export type EmailProviderName = 'resend' | 'ses' | 'smtp' | 'brevo';
export interface EmailSettings {
  providerOrder: ('resend' | 'ses' | 'smtp')[] | null;
  quotaThresholds: number[];
  resendDailyLimit: number;
  resendMonthlyLimit: number;
  sesDailyLimit: number | null;
  criticalReserve: number;
  maxAutoRecipients: number;
  allowedSenderDomains: string[];
  updatedAt?: string;
}
export interface EmailSender { category: string; fromEmail: string; fromName: string; replyTo: string | null; enabled: boolean; updatedAt?: string }
export interface EmailRule {
  id: string; name: string; category: string; application: string | null; departmentId: string | null; workflow: string | null;
  mode: 'CC' | 'BCC'; target: string; profileIds: string[]; addresses: string[]; excludeProfileIds: string[]; priority: number; enabled: boolean;
  effectiveFrom: string | null; effectiveTo: string | null; updatedAt?: string;
}
export interface EmailProviderState {
  provider: 'resend' | 'ses' | 'smtp';
  pausedUntil: string | null; pauseReason: string | null; lastSuccessAt: string | null; lastErrorAt: string | null; lastErrorCategory: string | null;
  reportedDaily: string | null; reportedMonthly: string | null; reportedAt: string | null; usedToday: number; usedMonth: number;
}
export interface EmailDiagnostics {
  route: EmailProviderName[]; intended: EmailProviderName | null; excluded: { provider: EmailProviderName; reason: string }[]; fallback: boolean;
  sesProductionEnabled: boolean; configured: Record<'resend' | 'ses' | 'smtp', boolean>; sesRegion: string | null; sesRegionExplicit: boolean;
  sesConfigurationSet: boolean; smtpHost: string | null; fromEmail: string; replyTo: string; globalCc: number; globalBcc: number;
  resendWebhookSecret: boolean; orderFromEnv: string | null;
}
export interface EmailOverview {
  settings: EmailSettings;
  today: { submitted: number; accepted: number; deliveryConfirmed: number; failed: number; bounced: number; complained: number; unknown: number;
           suppressed: number; retryPending: number; processing: number; fallbacks: number };
  providers: EmailProviderState[];
  senders: EmailSender[];
  rules: EmailRule[];
  suppressions: number;
  webhookEvents24h: number;
  lastWebhookAt: string | null;
  diagnostics: EmailDiagnostics;
}
export interface EmailProviderCheck { provider: 'resend' | 'ses' | 'smtp'; ok: boolean; checkedAt: string; summary: string; details: Record<string, unknown> }
export interface EmailHistoryItem {
  id: string; application: string; category: string; template: string | null; priority: string; sender: string | null; recipient: string;
  cc: string[]; bccCount: number; bcc: string[] | null; status: string; provider: EmailProviderName | null; fallbackUsed: boolean; attempts: number;
  errorCategory: string | null; customerId: string | null; applicationId: string | null; createdAt: string; acceptedAt: string | null;
  deliveredAt: string | null; bouncedAt: string | null; complainedAt: string | null;
}
export interface EmailHistoryPage { total: number; items: EmailHistoryItem[] }
export interface EmailHistoryDetail {
  attempts: { provider: string; outcome: string; errorCategory: string | null; statusCode: number | null; ms: number | null; at: string }[];
  events: { type: string; bounceType: string | null; at: string }[];
}
export interface EmailSuppression { email: string; active: boolean; reason: string; source: string; note: string | null; updatedAt: string }
export interface EmailRulePreview { rule: string; recipients: { mode: 'CC' | 'BCC'; email: string; name: string | null }[] }

// ---------------------------------------------------------------------------
// Company Notice Board (migration 20270131000200)
// ---------------------------------------------------------------------------
export type NoticeCategory = 'GENERAL' | 'HR' | 'POLICY' | 'EVENT' | 'HOLIDAY' | 'IT_SYSTEM' | 'OPERATIONS' | 'OTHER';
export type NoticePriority = 'NORMAL' | 'IMPORTANT' | 'URGENT';
/** SALES / SUPPORT (20270224000100): one department's Sales or Support function; `employees` empty = the whole function */
export type NoticeAudienceType = 'COMPANY' | 'DEPARTMENT' | 'ROLE' | 'EMPLOYEES' | 'SALES' | 'SUPPORT';
/** SUPER_ADMIN / HR / DEVELOPER: any audience; OPERATIONS_HEAD: only the departments they own */
/** 20270202000100: SUPER_ADMIN, HR and CRM_TEAM (Ashish, Shreya, Siddhesh by profile id) publish; the earlier OPERATIONS_HEAD / DEVELOPER only mark old notices. */
export type NoticePublisherRole = 'SUPER_ADMIN' | 'OPERATIONS_HEAD' | 'HR' | 'DEVELOPER' | 'CRM_TEAM';
export interface CompanyNotice {
  id: string; reference: string; title: string; body: string; category: NoticeCategory; priority: NoticePriority;
  status: 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED'; expired: boolean; publishAt: string; expiresAt: string | null; releasedAt: string | null; updatedAt: string; version: number;
  publisherId: string; publisherName: string | null; publisherRole: NoticePublisherRole;
  audience: { type: NoticeAudienceType; departments: string[]; roles: string[]; employees: string[]; departmentNames: string[] };
  isRecipient: boolean; read: boolean; readAt: string | null; canManage: boolean; recipientCount: number; readCount: number;
  /** 20270202000100: the person's own acknowledgement, and (managers only; 0 for everybody else) how many acknowledged */
  acknowledged: boolean; acknowledgedAt: string | null; acknowledgedCount: number;
  attachments: { id: string; name: string; mime: string; size: number }[];
  /** the publisher's / Super Admin's view of an opened notice: every version */
  history?: { version: number; action: 'PUBLISHED' | 'EDITED' | 'ARCHIVED'; by: string | null; at: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }[];
  duplicate?: boolean; notified?: number;
}
export interface NoticeList { items: CompanyNotice[]; total: number; unread: number; publisherRole: NoticePublisherRole | null }
export interface NoticeReceipts {
  noticeId: string; status: CompanyNotice['status']; total: number; read: number; unread: number;
  acknowledged: number; notAcknowledged: number; readPercent: number; acknowledgedPercent: number; version: number;
  push: { devices: number; accepted: number; pending: number; failed: number; cancelled: number };
  /** 20270325000100: how many people the audience holds now (a scheduled notice's reach); absent before that migration. */
  expected?: number;
  rows: { profileId: string; name: string; department: string | null; notifiedAt: string | null; readAt: string | null; acknowledgedAt: string | null; acknowledgedVersion: number | null }[];
}
/** 20270202000100: the popup queue (Urgent first, then Important, then Normal; the oldest first inside a priority), the acknowledgement, and the CRM team's access */
export interface NoticePending { pending: number; items: CompanyNotice[] }
/** Deleting a notice (migration 20270205000100): a soft delete, the record and its receipts are kept. */
export interface NoticeDeleted { id: string; deleted: true; alreadyDeleted: boolean }
export interface NoticeAcknowledged { noticeId: string; acknowledged: boolean; acknowledgedAt: string | null; pending: number }
export interface NoticeManagers {
  managers: { profileId: string; name: string; email: string | null; status: string; department: string | null; since: string }[];
  candidates: { profileId: string; name: string; role: string; department: string | null }[];
}
export interface NoticeAudienceOptions {
  canPublish: boolean; role: NoticePublisherRole | null; audiences: NoticeAudienceType[];
  departments: { id: string; name: string }[]; roles: { id: string; label: string }[];
  employees: { id: string; name: string; role: string; department: string | null; departmentId: string | null }[];
  /** (20270224000100) the Sales / Support departments with the people of that function; absent before the migration runs */
  sales?: NoticeDivisionDepartment[];
  support?: NoticeDivisionDepartment[];
}
export interface NoticeDivisionDepartment {
  id: string; name: string;
  employees: { id: string; name: string; role: string; team: string | null }[];
}

// ---------------------------------------------------------------------------
// HR Awards (20270203000100): Award Management > Awards
// ---------------------------------------------------------------------------
export type HrAwardCode = 'PROFESSIONALISM_EXCELLENCE' | 'RISING_STAR' | 'PLAYER' | 'EMERGING_LEADER' | 'DEPARTMENT' | 'TEAM' | 'BUSINESS_ICON';
export type HrAwardNomineeType = 'INDIVIDUAL' | 'TEAM' | 'DEPARTMENT';
/** NO_NOMINEES: nothing yet; NOMINATIONS_OPEN: nominees, no winner yet; WINNERS_DECLARED: at least one winner */
export type HrAwardStatus = 'NO_NOMINEES' | 'NOMINATIONS_OPEN' | 'WINNERS_DECLARED';
export interface HrAwardCard {
  code: HrAwardCode; name: string; description: string | null; nomineeType: HrAwardNomineeType;
  periodId: string | null; nominees: number; winners: number; status: HrAwardStatus; winnerNames: string[];
}
export interface HrAwardsOverview {
  month: string; monthLabel: string; awards: HrAwardCard[];
  /** the months that have award records, newest first */
  history: { month: string; monthLabel: string; nominees: number; winners: number }[];
}
export interface HrAwardNominee {
  id: string; periodId: string; nomineeType: HrAwardNomineeType; entityId: string;
  profileId: string | null; teamId: string | null; departmentId: string | null;
  name: string; departmentName: string | null; teamName: string | null; designation: string | null;
  reason: string; remarks: string | null; status: 'NOMINATED' | 'WINNER';
  nominatedAt: string; nominatedBy: string | null; updatedAt: string; updatedBy: string | null;
}
export interface HrAwardWinner {
  id: string; periodId: string; nomineeId: string; name: string; nomineeType: HrAwardNomineeType;
  departmentName: string | null; teamName: string | null; designation: string | null; remarks: string | null;
  declaredAt: string; declaredBy: string | null; updatedAt: string;
  revokedAt: string | null; revokedBy: string | null; revokeReason: string | null;
}
export interface HrAwardDetail {
  award: { code: HrAwardCode; name: string; description: string | null; nomineeType: HrAwardNomineeType };
  month: string; monthLabel: string; periodId: string | null;
  totalNominees: number; totalWinners: number; status: HrAwardStatus;
  nominees: HrAwardNominee[]; winners: HrAwardWinner[]; revokedWinners: HrAwardWinner[]; removedNominees: number;
}
export interface HrAwardOptions {
  employees: { id: string; name: string; departmentId: string | null; departmentName: string | null; teamId: string | null; teamName: string | null; designation: string | null }[];
  teams: { id: string; name: string; departmentId: string; departmentName: string; members: number }[];
  departments: { id: string; name: string; members: number }[];
}

// ---------------------------------------------------------------------------
// Role-based Offer Letter templates (20270206000100): HR > Offer Letter Generation
// ---------------------------------------------------------------------------
import type { OfferLetterhead, OfferTemplateContent } from './offerTemplates.js';
export type { OfferBlock, OfferLetterhead, OfferTemplateContent, OfferTemplateField } from './offerTemplates.js';
/** A role-based Offer Letter request: the template version and the values HR entered (the server loads the wording and letterhead itself). */
export interface HrRoleOfferFields { offerTemplateId: string; templateVersion: number; values: Record<string, string> }
export interface OfferTemplateFile { id: string; kind: 'SAMPLE' | 'LETTERHEAD'; fileName: string; mimeType: string; sizeBytes: number; uploadedBy: string | null; createdAt: string }
export interface OfferTemplateVersion {
  templateId: string;
  version: number;
  letterhead: OfferLetterhead;
  sampleFile: OfferTemplateFile | null;
  letterheadFile: OfferTemplateFile | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  content?: OfferTemplateContent;
  /** letters issued with this version (in the version history) */
  issued?: number;
}
export interface OfferTemplate {
  id: string;
  key: string;
  designation: string;
  description: string | null;
  sortOrder: number;
  active: boolean;
  updatedAt: string;
  versionCount: number;
  current: OfferTemplateVersion & { content: OfferTemplateContent };
  /** letters issued from this template */
  issued: number;
}
export interface OfferTemplateList { canManage: boolean; templates: OfferTemplate[] }
export interface OfferTemplateHistory extends OfferTemplate { versions: OfferTemplateVersion[] }
/** The bundled letterheads (from the supplied samples), for the template editor. */
export interface OfferLetterheadOption { key: string; label: string }

// ---- Task daily reports and performance approval (migration 20270209000100) ----
export type TaskReportStatus = 'PENDING' | 'APPROVED' | 'RETURNED';

/** One daily report of a Team Member against one assigned task. */
export interface TaskDailyReport {
  id: string;
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  taskPriority: string;
  taskDueDate: string | null;
  authorId: string;
  author: string;
  designation: string | null;
  departmentId: string;
  teamId: string | null;
  reviewerId: string | null;
  reportDate: string;
  /** Empty when only Work Pending or the Additional Note was written (20270308000100). */
  workCompleted: string | null;
  progress: number;
  pendingWork: string | null;
  delayReason: string | null;
  remarks: string | null;
  status: TaskReportStatus;
  revision: number;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewRemarks: string | null;
  /** The signed-in person is the reviewer and the report waits for a decision. */
  canReview: boolean;
  /** The signed-in person wrote it and it was returned for correction. */
  canEdit: boolean;
  /** 20270213000100 (optional: absent on an older database). The Team Lead who last edited it before deciding, and when. */
  editedBy?: string | null;
  editedAt?: string | null;
  /** The signed-in person is the reviewer and may edit the waiting report before deciding it. */
  canReviewerEdit?: boolean;
}
/** A changed field of a report or an evaluation: the value before and after. */
export type FieldChanges = Record<string, { from: string | number | null; to: string | number | null }>;
export interface TaskDailyReportDetail extends TaskDailyReport {
  history: { action: 'SUBMITTED' | 'APPROVED' | 'RETURNED' | 'RESUBMITTED' | 'EDITED'; by: string | null; at: string; from: string | null; to: string; remarks: string | null; revision: number; changes?: FieldChanges | null }[];
}
export interface TaskDailyReportList {
  counts: { pending: number; approved: number; returned: number; total: number };
  total: number;
  items: TaskDailyReport[];
}
/** A task the Team Member may report on. */
export interface TaskReportTaskOption {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  progress: number;
  description: string | null;
  assignedAt: string;
  lastReportDate: string | null;
  reportedToday: boolean;
}

export interface PerformancePart { key: string; label: string; weight: number; value: number | null }
export interface MemberPerformanceMetrics {
  tasks: { total: number; completed: number; pending: number; overdue: number; onTime: number; late: number; crossTeam?: number };
  /** AI Studio (20270221000100): projects contributed to, cross-team tasks, submitted daily reports that name a blocker. */
  contribution?: { projects: number; crossTeamTasks: number; blockers: number };
  completionPct: number | null;
  onTimePct: number | null;
  progressPct: number | null;
  reports: { submitted: number; approved: number; returned: number; pending: number; approvalPct: number | null; expectedDays: number; approvedDays: number; consistencyPct: number | null };
  parts: PerformancePart[];
  score: number | null;
}
export interface LeadPerformanceMetrics {
  own: { total: number; completed: number; overdue: number; completionPct: number | null };
  team: { members: number; total: number; completed: number; pending: number; overdue: number; onTime: number; late: number; completionPct: number | null; onTimePct: number | null; progressPct: number | null };
  reports: { submitted: number; approved: number; returned: number; pending: number; waitingOverOneDay: number; reviewedPct: number | null; avgReviewHours: number | null };
  management: { tasksAssignedToTeam: number; tasksReceived: number; handedDown: number; handledOrDelegated: number; delegationPct: number | null; crossTeamGiven?: number };
  parts: PerformancePart[];
  score: number | null;
}
export interface PerformanceRecordState {
  id: string;
  status: TaskReportStatus;
  version: number;
  /** The score that was stored (for an approved record: the score that was approved). */
  score: number | null;
  generatedAt: string;
  refreshedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewRemarks: string | null;
  canDecide: boolean;
  canResubmit: boolean;
  /** 20270210000100 (optional: absent on an older database). The rating (1 to 5) given when approving. */
  rating?: number | null;
  /** The reviewer may return it (false for a member of International / Reseller: their reports are returned, not their performance). */
  canReturn?: boolean;
  /** Approving needs a rating (International / Reseller). */
  ratingRequired?: boolean;
  /** The member's daily reports in the period still waiting for review (International / Reseller cannot approve until they are decided). */
  waitingReports?: number;
  /** 20270213000100: the reviewer may update the rating and remarks of this approved evaluation. */
  canUpdate?: boolean;
}
export interface PerformancePerson<M = MemberPerformanceMetrics | LeadPerformanceMetrics> {
  id: string;
  name: string;
  designation: string | null;
  role: 'TEAM_MEMBER' | 'TEAM_HEAD';
  teamId: string | null;
  team: string | null;
  metrics: M;
  liveScore: number | null;
  record: PerformanceRecordState | null;
}
export type PerformanceMember = PerformancePerson<MemberPerformanceMetrics>;
export type PerformanceLead = PerformancePerson<LeadPerformanceMetrics> & { members: PerformanceMember[] };
interface PerformanceOverviewBase { periodStart: string; periodEnd: string; today: string }
export interface MemberPerformanceOverview extends PerformanceOverviewBase { role: 'TEAM_MEMBER'; me: PerformanceMember }
export interface LeadPerformanceOverview extends PerformanceOverviewBase {
  role: 'TEAM_HEAD';
  me: PerformancePerson<LeadPerformanceMetrics>;
  members: PerformanceMember[];
  pendingReports: number;
  pendingRecords: number;
  /** 20270210000100: only the Team Lead decides the members (International / Reseller). */
  leadDecidesMembers?: boolean;
  /** 20270214000100: AI Studio's own reports (the drill-down opens those). */
  source?: PerformanceSource;
}
export interface DepartmentPerformanceOverview extends PerformanceOverviewBase {
  role: 'DEPARTMENT_HEAD' | 'SUPER_ADMIN';
  department: { id: string; name: string };
  tasks: { total: number; completed: number; pending: number; overdue: number; completionPct: number | null };
  reports: { submitted: number; approved: number; returned: number; pending: number; approvedPct: number | null };
  leads: PerformanceLead[];
  unassignedMembers: PerformanceMember[];
  pendingRecords: number;
  /** 20270210000100: members without a Team Lead wait for one (International / Reseller) instead of being decided by the Department Head. */
  leadDecidesMembers?: boolean;
  /** 20270214000100: AI Studio's own reports (the drill-down opens those). */
  source?: PerformanceSource;
}
export type PerformanceOverview = MemberPerformanceOverview | LeadPerformanceOverview | DepartmentPerformanceOverview;
export interface PerformanceRecordHistoryEntry { action: 'GENERATED' | 'REFRESHED' | 'APPROVED' | 'RETURNED' | 'RESUBMITTED' | 'UPDATED' | 'REOPENED' | 'ACKNOWLEDGED' | 'CORRECTION_REQUESTED'; by: string | null; at: string; from: string | null; to: string; score: number | null; remarks: string | null; rating?: number | null; changes?: FieldChanges | null }

// ---- Performance Management, every department: one person's work for the reviewer (20270213000100) ----
export interface PerformanceWorkTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  progress: number;
  assignedAt: string;
  completedAt: string | null;
  overdue: boolean;
  /** Completed by the deadline (null: not completed, or no deadline). */
  onTime: boolean | null;
  reports: number;
  pendingReports: number;
  lastReport: { id: string; reportDate: string; progress: number; status: TaskReportStatus } | null;
  /** AI Studio (20270214000100): the task's project. */
  project?: string | null;
}
/** Where the work comes from: the task records and task daily reports, or AI Studio's own tasks and daily reports (20270214000100). */
export type PerformanceSource = 'TASKS' | 'AI_STUDIO';
export interface PerformanceWork { id: string; name: string; role: 'TEAM_MEMBER' | 'TEAM_HEAD'; periodStart: string; periodEnd: string; tasks: PerformanceWorkTask[]; source?: PerformanceSource }

// ---- International / Reseller: performance evaluation history of one person (20270210000100) ----
export interface PerformanceSubjectRecord {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: TaskReportStatus;
  score: number | null;
  rating: number | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewRemarks: string | null;
}
export interface PerformanceSubjectHistory { id: string; name: string; role: 'TEAM_MEMBER' | 'TEAM_HEAD'; records: PerformanceSubjectRecord[] }

// ---------------------------------------------------------------------------------------------------------------------------------
// Google Sheet sync of existing customers (docs/CUSTOMER_SHEET_SYNC.md, migration 20270216000100)
// ---------------------------------------------------------------------------------------------------------------------------------
export interface SheetSyncRun { at: string; rows: number; added: number; updated: number; saved: number; rejected: number; duplicates: number; outcome: 'OK' | 'PARTIAL' | 'FAILED' | 'EMPTY' }
export interface SheetSyncConnection {
  id: string;
  keyHint: string;
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
  lastSyncAt: string | null;
  syncCount: number;
  lastResult: Omit<SheetSyncRun, 'at' | 'rows'> | null;
  runs: SheetSyncRun[];
}
/** The answer when a sheet is connected (or its key replaced): the key is shown ONCE, inside the script. */
export interface SheetSyncConnectResult { connection: SheetSyncConnection; key: string }
export type SheetSyncRowStatus = 'ADDED' | 'UPDATED' | 'SAVED' | 'DUPLICATE' | 'ERROR' | 'SKIPPED';
/** What the sheet gets back: one result per sheet row, written into its "CRM Status" column. */
export interface SheetSyncResult {
  results: { row: number; status: SheetSyncRowStatus; message: string }[];
  summary: { added: number; updated: number; saved: number; rejected: number; duplicates: number; outcome: SheetSyncRun['outcome'] };
  logins: { row?: number; email: string; created: boolean; mail: 'SENT' | 'NOT_SENT'; detail?: string }[];
}
/** Global search (Ctrl / Cmd + K): the kinds of records the database may return (public.global_search). */
export const SEARCH_RECORD_TYPES = ['employee', 'customer', 'lead', 'meeting', 'ticket', 'department', 'notice', 'ai_studio_task', 'ai_studio_project', 'ai_studio_report',
  // 20270415003000: the AI Studio knowledge base
  'ai_studio_doc', 'ai_studio_learning'] as const;
export type SearchRecordType = (typeof SEARCH_RECORD_TYPES)[number];
export interface SearchRecord {
  type: SearchRecordType;
  id: string;
  title: string;
  subtitle: string | null;
  meta: string | null;
  reference: string | null;
  score: number;
}
export interface SearchResponse {
  query: string;
  groups: { type: SearchRecordType; items: SearchRecord[]; hasMore: boolean }[];
}
/** One opened result (GET /search/records/:type/:id): label / value pairs for display, in order. */
export interface SearchRecordCard { type: SearchRecordType; id: string; title: string; fields: [string, string][] }

// ---------------------------------------------------------------------------
// Assigned task deletion (20270220000100): Team Lead, Department Head, Operations Head
// ---------------------------------------------------------------------------
/** What the delete confirmation shows for a Task module task: whether the caller may delete it and what goes with it. */
export interface TaskDeletePreview {
  taskId: string; title: string; status: string; assigneeName: string | null;
  canDelete: boolean; reason: string | null;
  subtasks: number; updates: number; dailyReports: number;
}
export interface TaskDeleteResult { deleted: true; taskId: string; title: string; subtasks: number; updates: number; dailyReports: number }
export interface AiStudioTaskDeleteResult { deleted: true; taskId: string; title: string; updates: number; reports: number }
export interface AdsAssignmentDeleteResult { deleted: true; id: string; title: string; memberParts: number }

// ---------------------------------------------------------------------------
// Dashboard Explorer (migration 20270301000100): the Managing Director's preview audit and dashboard improvement requests
// ---------------------------------------------------------------------------
export interface PreviewSession { sessionId: string; startedAt: string }
export interface PreviewRecent { dashboardId: string; department: string; viewedAt: string }
export interface ImprovementRequestResult { id: string; reference: string; status: DevBugStatus; duplicate: boolean }
export interface ImprovementRequestRow {
  id: string; reference: string; title: string; priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'; status: DevBugStatus;
  dashboardId: string | null; department: string | null; page: string | null; viewport: string | null; resolutionNote: string | null; createdAt: string; updatedAt: string;
}

// ---------------------------------------------------------------------------
// Support Recharges (migrations 20270228000200, 20270310000100)
// ---------------------------------------------------------------------------
export type RechargeKind = 'PANEL' | 'MESSAGE';
export type RechargeBillingType = 'GST' | 'NON_GST';
export type RechargePaymentStatus = 'PENDING_VERIFICATION' | 'PAYMENT_RECEIVED' | 'PAYMENT_NOT_RECEIVED' | 'REJECTED';
export type RechargeInvoiceStatus = 'NOT_GENERATED' | 'GENERATED' | 'SENT' | 'EMAIL_SENT' | 'WHATSAPP_SENT' | 'PARTIALLY_SENT' | 'FAILED';
export type RechargeVerifyDecision = 'RECEIVED' | 'NOT_RECEIVED' | 'REJECTED';
export interface RechargeTimelineEvent { at: string; action: string; from: string | null; to: string | null; note: string | null; actorName: string | null }
export interface SupportRecharge {
  id: string;
  reference: string;
  kind: RechargeKind;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  customerGstin: string | null;
  /** the employee the recharge is attributed to ("handled by"): the customer's own Relationship Manager unless the recorder chose another Support member; frozen on the recharge */
  rmId: string | null;
  rmName: string | null;
  /** the customer's own Relationship Manager when the recharge was made, kept apart from the handler (20270525000100; absent before that migration) */
  assignedRmId?: string | null;
  assignedRmName?: string | null;
  customerDepartmentId?: string | null;
  customerDepartmentName?: string | null;
  rechargeDate: string;
  billingType: RechargeBillingType;
  /** the amount before GST (for Non-GST, the whole amount) */
  rechargeAmount: number;
  gstAmount: number;
  totalAmount: number;
  paymentReference: string | null;
  remarks: string | null;
  supportStatus: 'SUBMITTED';
  submittedAt: string;
  paymentStatus: RechargePaymentStatus;
  paymentNote: string | null;
  paymentVerifiedAt: string | null;
  paymentVerifiedByName: string | null;
  invoiceStatus: RechargeInvoiceStatus;
  createdById: string;
  createdByName: string | null;
  teamName: string | null;
  createdAt: string;
  updatedAt: string;
  screenshot: { id: string; name: string; mime: string; size: number } | null;
  /** decided by the database for the signed-in person */
  canEdit: boolean;
  canCorrect: boolean;
  verifyActions: RechargeVerifyDecision[];
  timeline?: RechargeTimelineEvent[];
  /** the invoice, once Accounts generated it */
  invoice?: RechargeInvoice | null;
  /** the signed-in person is Accounts (or the Super Admin): the invoice controls are theirs */
  isAccounts?: boolean;
}
export interface SupportRechargeSummary {
  totalRecharges: number;
  totalAmount: number;
  totalGst: number;
  totalNonGst: number;
  pending: number;
  pendingAmount: number;
  received: number;
  receivedAmount: number;
  notReceived: number;
  rejected: number;
  readyForInvoice: number;
  invoiced: number;
  delivered: number;
  deliveryFailed: number;
}
export interface SupportRechargeList {
  items: SupportRecharge[];
  total: number;
  limit: number;
  offset: number;
  summary: SupportRechargeSummary;
  role: 'SUPER_ADMIN' | 'ACCOUNTS' | 'HEAD' | 'LEAD' | 'MEMBER';
  canCreate: boolean;
  isAccounts: boolean;
}
export interface RechargeCustomer { id: string; name: string; company: string | null; email: string | null; phone: string | null; address: string | null; gstin: string | null; rmId: string | null; rmName: string | null }
/** Verified recharges per Relationship Manager (only payments Accounts confirmed are counted; pending is shown apart). */
export interface RechargeRmPerformance {
  rmId: string; rmName: string; panelAmount: number; messageAmount: number; totalAmount: number; panelCount: number; messageCount: number; totalCount: number; pendingAmount: number; pendingCount: number;
}
// ---- Recharge RM report (20270522000100): the buckets apart, with filters
export type RechargeReportStatus = 'PENDING' | 'VERIFIED' | 'COMPLETED' | 'REJECTED' | 'NOT_RECEIVED';
/** One RM. Panel / message / total / recharge / GST are the confirmed money (verified + completed), the GST counted once; every other bucket is apart and never added to it. */
export interface RechargeRmReportRow extends RechargeRmPerformance {
  rechargeAmount: number; gstAmount: number;
  verifiedAmount: number; verifiedCount: number; completedAmount: number; completedCount: number;
  rejectedAmount: number; rejectedCount: number; notReceivedAmount: number; notReceivedCount: number;
  /** the confirmed money (verified + completed) this person handled for customers whose own Relationship Manager is someone else (20270525000100) */
  coveredAmount?: number; coveredCount?: number;
}
/** A Support member who may be chosen as the Relationship Manager of a recharge (20270524000100). */
export interface RechargeRmChoice { id: string; name: string; role: string; teamName: string | null; /** the HR designation, else the position, else the role (20270525000100) */ designation?: string | null }
export interface RechargeReportFilters { rms: { id: string; name: string }[]; /** the customers' own Relationship Managers (20270525000100) */ assignedRms?: { id: string; name: string }[]; customers: { id: string; name: string }[]; departments: { id: string; name: string }[] }
export interface RechargeUploadTicket {
  attachment: { id: string; name: string; mime: string; size: number };
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}
// ---- Payment proof of a customer's payment (SALES-004 / SALES-011)
export interface PaymentProof {
  id: string; name: string; mime: string; size: number; source: 'SALES' | 'ACCOUNTS'; uploadedBy: string | null; uploadedAt: string;
  /** the request it was sent with (null while Sales has not sent it yet) and the recorded payment Accounts attached it to */
  requestId: string | null; paymentId: string | null; attached: boolean;
}
export type PaymentProofUploadTicket = RechargeUploadTicket;
export type RechargeDeliveryChannel = 'EMAIL' | 'WHATSAPP';
export type RechargeDeliveryStatus = 'SENDING' | 'SENT' | 'NOT_SENT' | 'FAILED';
export interface RechargeDelivery {
  id: string; channel: RechargeDeliveryChannel; status: RechargeDeliveryStatus; isResend: boolean; requestedAt: string; finishedAt: string | null; requestedByName: string | null;
  /** Accounts only */
  recipient?: string; detail?: string | null;
}
/** The invoice of a recharge. Support see the number, date, total and each channel's state; Accounts see all of it. */
export interface RechargeInvoice {
  id: string; rechargeId: string; number: string; invoiceType: 'GST' | 'NON_GST'; invoiceDate: string; taxableAmount: number; totalGst: number; totalAmount: number;
  pdfStatus: 'PENDING' | 'READY' | 'FAILED'; generatedAt: string; deliveries: RechargeDelivery[];
  // Accounts only
  taxTreatment?: 'INTRA_STATE' | 'INTER_STATE' | 'NONE'; hsnSac?: string; particulars?: string; gstRate?: number; cgstAmount?: number; sgstAmount?: number; igstAmount?: number;
  customerName?: string; customerEmail?: string | null; customerPhone?: string | null; customerAddress?: string; customerGstin?: string | null; customerState?: string | null;
  pdfError?: string | null; paymentReference?: string | null; paidOn?: string; generatedByName?: string | null; replayed?: boolean;
}
/** What the invoice would hold, and what is still missing (Accounts, before generating). */
export interface RechargeInvoicePlan {
  invoiceType: 'GST' | 'NON_GST'; taxTreatment: 'INTRA_STATE' | 'INTER_STATE' | 'NONE'; hsnSac: string; customerStateCode: string | null; customerState: string | null; supplierStateCode: string;
  taxableAmount: number; gstRate: number; cgstAmount: number; sgstAmount: number; igstAmount: number; totalGst: number; totalAmount: number; missing: string[]; particulars: string;
  paymentStatus: RechargePaymentStatus; invoiceStatus: RechargeInvoiceStatus; customerName: string; customerEmail: string | null; customerPhone: string | null; customerAddress: string | null; customerGstin: string | null;
}
export interface RechargeSendResult { channel: RechargeDeliveryChannel; status: RechargeDeliveryStatus | 'REFUSED'; message: string; deliveryId?: string; invoiceStatus?: RechargeInvoiceStatus }

// ---------------------------------------------------------------------------
// Invoice numbering: the counters of each series (migration 20270313000100)
// ---------------------------------------------------------------------------
/** One series: GST (GST/26-27/616) or Non-GST (Amuwa/26-27/251) of a financial year. lastIssued is the highest number taken; nextNumber is a preview. */
export interface InvoiceSeriesRow { type: 'GST' | 'NON_GST'; fy: string; lastIssued: number; nextNumber: string; updatedAt: string }
export interface InvoiceSeriesSetResult { type: 'GST' | 'NON_GST'; fy: string; lastIssued: number; nextNumber: string }


// ---- Demo pipeline (20270316000100)
export interface DemoSlot { start: string; end: string; localStart: string; localLabel: string; needsInterpreter: boolean }
export interface DemoSlots { slots: DemoSlot[]; durationMinutes: number; clientTimezone: string; reason: string | null }
/** Appointo choose-BA (20270426000100): who could present this lead's demo (the lead's department, with the product), ranked like the allocation.
 *  `unavailable` is true before that migration is run: the dialog then lets the system choose. */
export interface DemoBaOption { id: string; name: string; speaks: boolean; preferred: boolean; weekLoad: number; upcoming: number }
export interface DemoBaOptions { items: DemoBaOption[]; reason: string | null; unavailable?: boolean }
export interface PipelineDemo {
  id: string;
  contactId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: 'SCHEDULED' | 'RESCHEDULED' | 'COMPLETED' | 'CANCELLED';
  serviceCode: string | null;
  service: string | null;
  language: string | null;
  clientTimezone: string | null;
  clientLocalStart: string | null;
  businessAssociate: { id: string; name: string } | null;
  interpreter: { id: string; name: string } | null;
  bookedBy: { id: string; name: string } | null;
  client: { id: string; name: string; company: string | null } | null;
  meetingLink: string | null;
  startedAt: string | null;
  endedAt: string | null;
  noShow: 'CLIENT' | 'BA' | null;
  createdAt: string;
  repeated?: boolean;
}
export interface DemoProductSetting {
  serviceCode: string; name: string; durationMinutes: number; bufferMinutes: number; configured: boolean;
  /** the real durations of the last 90 days (20270317000100), from 3 completed demos on */
  actual?: { demos: number; medianMinutes: number; p80Minutes: number } | null;
}
export interface DemoConfig {
  headlineMetric: 'DEMOS_COMPLETED' | 'SHOW_RATE' | 'DEMO_TO_SALE' | 'DEMOS_BOOKED';
  overrunWarningMinutes: number;
  searchHorizonDays: number;
  minNoticeMinutes: number;
  slotGridMinutes: number;
  canEditProducts: boolean;
  canEditHeadline: boolean;
  products: DemoProductSetting[];
}
/** (20270502000200) what the lead already has for the booking form's business details; the form asks only for what is missing */
export interface DemoBusinessInfo {
  name: string | null;
  category: string | null;
  city: string | null;
  address: string | null;
  email: string | null;
  website: string | null;
  instagram: string | null;
  hasContact: boolean;
  /** absent before migration 20270520000100 */
  pincode?: string | null;
}
export interface DemoBusinessDetailsResult { saved: string[]; kept: string[]; contact: boolean }
export interface DemoBookingContext {
  /** absent before 20270502000200 is run: the form then asks for nothing new */
  business?: DemoBusinessInfo;
  lead: { id: string; name: string; company: string | null; phone: string | null; language: string | null; country: string | null; timezone: string | null };
  services: string[];
  products: DemoProductSetting[];
  existingBa: { id: string; name: string } | null;
  upcoming: PipelineDemo[];
}
export interface StaffLocale {
  profileId: string;
  name: string;
  languages: { code: string; level: 'NATIVE' | 'FLUENT' | 'WORKING' }[];
  country: string | null;
  timezone: string;
  isBusinessAssociate: boolean;
  skills: string[];
  maxDemosPerDay: number;
  minGapMinutes: number;
}
// ---- Standard quotations for every sales role (20270315000100): the Business Associate quotation, linked to a lead / customer, with the
// CEO's approval of a discount, sending to the client and the client's answer.
export interface QuotationRow extends Omit<BaQuotationRow, 'status' | 'contactId'> {
  status: QuotationStatus;
  contactId: string | null;
  customerId: string;
  owner: { id: string; name: string } | null;
  isMine: boolean;
  isBa: boolean;
  needsApproval: boolean;
  /** a discount that still needs a decision before the PDF (the MD's own quotations need none) */
  approvalRequired: boolean;
  approvalStatus: QuotationApprovalStatus;
  canDecide: boolean;
  sentAt: string | null;
}
export interface QuotationList { total: number; items: QuotationRow[] }
export interface QuotationDetail extends Omit<BaQuotation, 'status' | 'contactId'> {
  status: QuotationStatus;
  contactId: string | null;
  customerId: string;
  owner: { id: string; name: string } | null;
  department: string | null;
  isMine: boolean;
  needsApproval: boolean;
  approvalRequired: boolean;
  approvalStatus: QuotationApprovalStatus;
  approvalNote: string | null;
  approvalRequestedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  canDecide: boolean;
  sentAt: string | null;
  sentTo: string | null;
  sentChannels: string[] | null;
  outcomeAt: string | null;
  outcomeNote: string | null;
}
export interface QuotationSendResult {
  quotation: QuotationDetail;
  delivery: { email: { outcome: 'SENT' | 'NOT_SENT' | 'FAILED'; detail: string; to: string | null } };
}

// ---- Demo pipeline, during the demo (20270317000100)
export interface DemoDayItem extends PipelineDemo {
  running: boolean;
  authorisedPersonAttended: boolean;
  overrunPrompted: boolean;
  overrunAnswer: 'HAND_OVER' | 'WILL_MAKE_IT' | null;
  handedBackFrom: string | null;
  next: { id: string; title: string; startsAt: string } | null;
  canStart: boolean;
  canHandBack: boolean;
  /** (20270501000600; absent before it runs, then treated as online / unknown) ONLINE or IN_PERSON */
  mode?: 'ONLINE' | 'IN_PERSON';
  /** (20270501000600) how the Google Meet link of this demo is doing: PENDING (being made), SYNCED, FAILED (Google refused), NOT_CONNECTED (the presenter's Google is not connected), SKIPPED */
  meetSync?: 'PENDING' | 'SYNCED' | 'FAILED' | 'NOT_CONNECTED' | 'SKIPPED' | null;
}
export interface DemoDay { day: string; timezone: string; items: DemoDayItem[] }

// ---- Demo pipeline, performance and the language gap (20270318000100)
export interface DemoPerformanceRow {
  profileId: string;
  name: string;
  department: string | null;
  departmentId: string | null;
  language: string | null;
  country: string | null;
  peerGroup: string;
  booked: number | null;
  due: number;
  held: number;
  completed: number;
  clientNoShows: number;
  baNoShows: number;
  showRate: number | null;
  sales: number;
  demoToSale: number | null;
  calls: number | null;
  runningLong: number | null;
  handBacks: number | null;
  headline: number | null;
  evaluated: boolean;
  peerRank: number | null;
  peerSize: number;
}
export interface DemoPerformance {
  role: 'TELECALLER' | 'BA';
  weekStart: string;
  weekEnd: string;
  status: 'PRELIMINARY' | 'FINAL';
  headlineMetric: DemoConfig['headlineMetric'];
  saleWindowDays: number;
  total: number;
  rows: DemoPerformanceRow[];
}
export interface DemoLanguageGapRow {
  language: string;
  country: string | null;
  interpretedDemos: number;
  interpretedBefore: number;
  unmetRequests: number;
  unmetBefore: number;
  leadsWaiting: number;
  baSpeakers: number;
  need: number;
}
export interface DemoLanguageGap { from: string; to: string; previousFrom: string; previousTo: string; total: number; rows: DemoLanguageGapRow[] }

// ---- (20270322000100) Crocodial calls with the linked lead's CURRENT tag (the "Lead tag"; not the call's outcome)
export interface CrocodialCallRow {
  id: string;
  callAt: string;
  /** the call's own outcome, as Crocodial recorded it */
  callType: string | null;
  connected: boolean | null;
  durationSeconds: number | null;
  contactName: string | null;
  /** masked: the last 4 digits only */
  phone: string | null;
  person: { id: string; name: string };
  /** a verified link to a CRM lead (connection + Crocodial lead id); false = an unlinked call */
  linked: boolean;
  /** the CRM lead, only when the caller may open it */
  lead: { id: string; name: string } | null;
  leadTag: { id: string; label: string; colour: string; stage: string; retired: boolean } | null;
  /** the lead's original Crocodial status (now) */
  crocodialStatus: string | null;
}
/** (20270402000100) One real Admin account / branch / department / division combination the caller may filter by, with the people mapped in it. */
export interface CrocodialFilterOption {
  connectionId: string; connection: string;
  branchId: number | null; branch: string | null;
  departmentId: string; department: string;
  division: CrocodialDivision; people: number;
}
export interface CrocodialCallsPage { total: number; from: string; to: string; items: CrocodialCallRow[] }

// ---------------------------------------------------------------------------
// Telecaller <-> Business Associate synchronisation (migration 20270327000100; docs/TELECALLER_BA_SYNC.md)
// ---------------------------------------------------------------------------
/** The demo workflow of a lead. The Telecaller sets DEMO_REQUIRED, the Business Associate sets PENDING / PROPOSED / CONFIRMED / FOLLOW_UP_REQUIRED, the real demo sets the rest. */
export const DEMO_WORKFLOW_STATUSES = ['DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED'] as const;
export type DemoWorkflowStatus = (typeof DEMO_WORKFLOW_STATUSES)[number];
/** The statuses a Business Associate may set by hand (the others follow from the demo itself). */
export const BA_SETTABLE_DEMO_STATUSES = ['DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_CONFIRMED', 'FOLLOW_UP_REQUIRED'] as const;
export const DEMO_WORKFLOW_LABEL: Record<DemoWorkflowStatus, string> = {
  DEMO_REQUIRED: 'Demo Ready', DEMO_PENDING: 'Demo Pending', DEMO_PROPOSED: 'Demo Proposed', DEMO_SCHEDULED: 'Demo Scheduled', DEMO_CONFIRMED: 'Demo Confirmed',
  DEMO_RESCHEDULED: 'Demo Rescheduled', DEMO_COMPLETED: 'Demo Done', DEMO_CANCELLED: 'Demo Cancelled', CLIENT_NO_SHOW: 'Client No-show', FOLLOW_UP_REQUIRED: 'Follow-up Required'
};
/** Stored HOT / WARM / COLD; the screens say Hot, Mediocre, Cold. */
export const QUALIFICATION_LABEL: Record<LeadTemperature, string> = { HOT: 'Hot', WARM: 'Mediocre', COLD: 'Cold' };
export interface SyncedDemo {
  id: string; title: string; status: DemoStatus; startsAt: string; endsAt: string; mode: 'ONLINE' | 'IN_PERSON'; location: string | null; meetingLink: string | null;
  rescheduleCount: number; noShow: string | null; feedback: string | null; followUpNotes: string | null; updatedAt: string;
  /** set for a demo booked through the demo pipeline */
  service?: string | null; language?: string | null; clientLocalStart?: string | null; youInterpret?: boolean;
  /** Appointo V1 (20270423000100, optional): the Business Associate who presents it, who may differ from the client's Business Associate. */
  presenter?: { id: string; name: string } | null;
}
export interface BaAssignedLead {
  id: string; leadId: string; clientName: string; businessName: string | null; phone: string | null; email: string | null; location: string | null; businessCategory: string | null;
  requirements: string | null; callRemarks: string | null; handoverNote: string | null; interestedServices: string[];
  // (20270502000200) the business details from the booking form; absent before it is run
  city?: string | null; address?: string | null; website?: string | null; instagram?: string | null;
  leadTemperature: LeadTemperature | null; callStatus: string | null; stage: BaStage;
  demoRequired: boolean; demoStatus: DemoWorkflowStatus | null; demoStatusChangedAt: string | null; demo: SyncedDemo | null;
  followUpDate: string | null; sourceTelecaller: { id: string; name: string } | null; assignedBa: { id: string; name: string } | null; assignedAt: string; lastUpdated: string;
}
export interface BaAssignedLeadList { total: number; page: number; pageSize: number; demoStatusCounts: Partial<Record<DemoWorkflowStatus, number>>; items: BaAssignedLead[] }
export interface BaDashboardMetrics {
  today: string; totalAssignedLeads: number; hotLeads: number; mediocreLeads: number; coldLeads: number; pendingDemos: number; upcomingDemos: number;
  todaysDemos: number; completedDemos: number; cancelledDemos: number; pendingFollowUps: number;
}
export interface TelecallerDemoRow {
  id: string; leadId: string; clientName: string; businessName: string | null; phone: string | null; email: string | null; leadTemperature: LeadTemperature | null;
  demoStatus: DemoWorkflowStatus | null; demoStatusChangedAt: string | null; businessAssociate: { id: string; name: string } | null; demo: SyncedDemo | null;
  followUpDate: string | null; lastUpdated: string;
  // Appointo, the Telecaller's workspace (20270426000300): absent before that migration is run
  department?: { id: string; name: string } | null;
  crocodial?: { status: string | null; lastRemark: string | null; demoReadyAt: string | null } | null;
  demoReadyAt?: string | null;
  assignmentStatus?: TelecallerAssignmentStatus;
  handoverNote?: string | null;
}
export const TELECALLER_ASSIGNMENT_STATUSES = ['PENDING_ASSIGNMENT', 'ASSIGNED'] as const;
export type TelecallerAssignmentStatus = (typeof TELECALLER_ASSIGNMENT_STATUSES)[number];
export interface TelecallerDemoList { total: number; page: number; pageSize: number; items: TelecallerDemoRow[]; businessAssociates?: { id: string; name: string }[]; filtersApplied?: boolean }
export interface TelecallerAppointoMetrics { demoReady: number; pendingAssignment: number; assigned: number; scheduled: number; completed: number; cancelled: number }
export interface TelecallerDemoMetrics { totalLeads: number; myDemos: number; demosRequired: number; demosScheduled: number; demosCompleted: number; demosCancelled: number }
export interface TelecallerBaLink { telecallerId: string; telecaller: string; baId: string; businessAssociate: string; departmentId: string; updatedAt: string }
// ---- (20270323000100) Accounts desk: the authorised accountant's manual income, finance e-mail address, expense sides, GST and customers
export interface ManualIncomeEntry {
  id: string;
  departmentId: string | null;
  /** the department's name, or "Other" */
  department: string;
  otherName: string | null;
  isOther: boolean;
  date: string;
  amount: number;
  source: string;
  description: string | null;
  reference: string | null;
  status: 'ACTIVE' | 'VOID';
  voidReason: string | null;
  /** (20270421000100) */
  division?: 'SALES' | 'SUPPORT' | null;
  clientName?: string | null;
  paymentMethod?: string | null;
  /** (20270423000100) title, category, the existing CRM customer, the supporting document and the edit stamp */
  title?: string | null;
  category?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  document?: { id: string; name: string; mime: string } | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
  editCount?: number;
  createdBy: string | null;
  createdAt: string;
  replayed?: boolean;
}
export interface ManualIncomePage { items: ManualIncomeEntry[]; total: number; sum: number; page: number; pageSize: number }
export interface DeskFinanceSummary extends FinanceSummary { verifiedIncome: number; manualIncome: number; manualCount: number }
export interface DeskFinanceTrend extends FinanceTrend { months: { month: string; income: number; expenses: number; net: number; manualIncome: number }[] }
export interface DeskDepartmentIncomeRow {
  departmentId: string | null;
  name: string;
  isOther: boolean;
  verifiedIncome: number;
  verifiedCount: number;
  manualIncome: number;
  manualCount: number;
  income: number;
  expenses: number;
  expenseCount?: number;
  net?: number;
  manualSales?: number;
  manualSupport?: number;
  /** Other only: the typed names */
  categories?: { name: string; amount: number; count: number }[];
}
export interface DeskDepartmentIncome { rows: DeskDepartmentIncomeRow[]; total: number }
export interface FinanceEmailAddresses {
  /** the address finance e-mails (Department Head payment / expense e-mails) are sent from */
  financeFrom: string;
  financeFromName: string;
  /** the address invoices and payment e-mails to clients are sent from */
  invoicesFrom: string;
  invoicesFromName: string;
  replyTo: string;
  /** whether e-mails are really sent (AUTOMATION_MODE=live with an e-mail provider) */
  live: boolean;
}
export type ExpenseSide = 'SALES' | 'SUPPORT';
export interface DeskExpenseDepartment {
  departmentId: string;
  name: string;
  sides: ExpenseSide[];
  sales: number;
  salesCount: number;
  support: number;
  supportCount: number;
  unset: number;
  unsetCount: number;
  total: number;
}
export interface DeskExpenseCategories { departments: DeskExpenseDepartment[]; companyTotal: number; companyWide: number; other?: { total: number; count: number } }
export interface DeskExpenseRow {
  id: string;
  date: string;
  description: string;
  category: string;
  amount: number;
  /** the part of the filtered department (the whole amount without a department filter) */
  part: number;
  status: 'PAID' | 'PENDING';
  division: ExpenseSide | null;
  isOther?: boolean;
  departments: { departmentId: string; department: string; amount: number; sides: ExpenseSide[] }[];
}
export interface DeskExpensesPage { items: DeskExpenseRow[]; total: number; sum: number; page: number; pageSize: number }
export type GstStatus = 'PAID' | 'PARTIAL' | 'PENDING';
export interface GstInvoiceRow {
  invoiceId: string;
  customerId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  businessName: string | null;
  invoiceAmount: number;
  gstAmount: number;
  gstPaid: number;
  gstRemaining: number;
  status: GstStatus;
  lastPaidOn: string | null;
  lastReference: string | null;
  /** the invoice's payment is confirmed (GST included) */
  paidByInvoice: boolean;
}
export interface GstListPage {
  items: GstInvoiceRow[];
  total: number;
  counts: Record<GstStatus, number>;
  gstTotal: number;
  gstPaid: number;
  gstRemaining: number;
  page: number;
  pageSize: number;
}
export interface GstPaymentRecord {
  id: string | null;
  amount: number;
  paidOn: string | null;
  reference: string | null;
  note: string | null;
  status: 'ACTIVE' | 'VOID';
  voidReason?: string | null;
  source: 'GST_PAYMENT' | 'INVOICE_PAYMENT';
  recordedBy?: string | null;
  recordedAt?: string;
}
export interface GstHistory { invoice: GstInvoiceRow; payments: GstPaymentRecord[] }
/** (20270421000100) The GST dashboard: one invoice, its tax as stored on it and its payment status from the payment records. */
export type InvoicePayStatus = 'PAID' | 'PARTIAL' | 'UNPAID';
export interface GstDashboardRow {
  invoiceId: string;
  customerId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  businessName: string | null;
  gstin: string | null;
  departmentId: string | null;
  department: string | null;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  total: number;
  amountPaid: number;
  balance: number;
  /** recorded, not yet verified */
  pending: number;
  status: InvoicePayStatus;
  taxTreatment: 'INTRA_STATE' | 'INTER_STATE';
  paidOn: string | null;
}
export interface GstDashboardPage {
  items: GstDashboardRow[];
  total: number;
  counts: { ALL: number } & Record<InvoicePayStatus, number>;
  summary: { taxable: number; gst: number; cgst: number; sgst: number; igst: number; invoiced: number; paid: number; unpaid: number };
  page: number;
  pageSize: number;
}
export interface DeskCustomerRow {
  customerId: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  customerCode: string | null;
  department: string | null;
  stage: string | null;
  purchaseCount: number;
  purchaseTotal: number;
  lastPurchaseAt: string | null;
}
export interface DeskCustomersPage { items: DeskCustomerRow[]; total: number; page: number; pageSize: number }
export interface DeskCustomerHistory {
  customer: { customerId: string; name: string; company: string | null; phone: string | null; email: string | null; customerCode: string | null; customerSince: string | null; stage: string | null; address?: string | null; city?: string | null };
  orders: {
    orderKey: string;
    type: string;
    date: string;
    billed: number;
    department: string | null;
    collected: number;
    pending: number;
    outstanding?: number;
    paymentStatus: 'PAID' | 'PARTIAL' | 'AWAITING_VERIFICATION' | 'UNPAID';
    services: string | null;
  }[];
  invoices: {
    invoiceId: string;
    invoiceNumber: string;
    invoiceDate: string;
    amount: number;
    taxable: number;
    gst: number;
    cancelled: boolean;
    /** ISSUED: before 20270421000100; then PAID / PARTIAL / UNPAID from the payment records */
    paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'ISSUED' | 'CANCELLED';
    paidOn: string | null;
    gstStatus?: GstStatus | null;
    gstRemaining?: number | null;
    department?: string | null;
    amountPaid?: number;
    outstanding?: number;
    cgst?: number;
    sgst?: number;
    igst?: number;
    /** (20270422000100) Sales or Support, the buyer's GSTIN and the tax treatment on the invoice */
    division?: 'SALES' | 'SUPPORT' | null;
    gstin?: string | null;
    taxTreatment?: 'INTRA_STATE' | 'INTER_STATE' | null;
    items: { name: string; particulars: string; serviceCode: string | null; amount: number; gst: number }[];
  }[];
  services: { serviceCode: string; name: string; plan: string | null; price: number | null; billingCycle: string | null; status: string | null; startedOn: string | null; renewsOn: string | null; current: boolean }[];
  /** (20270421000100) every payment of the customer, newest first */
  transactions?: { key: string; date: string; type: string; amount: number; status: string; method: string | null; reference: string | null; service: string | null; department: string | null }[];
  summary?: { purchases: number; billed: number; paid: number; outstanding: number; invoiced: number; invoiceCount: number };
  /** (20270422000100) the payment receipts on file (opened with /payment-proofs/:id/url) */
  receipts?: { id: string; name: string; mime: string; uploadedAt: string; source: string | null; paymentId: string | null }[];
  /** (20270422000100) reversed and rejected payments and cancelled invoices */
  adjustments?: { kind: 'PAYMENT_REVERSED' | 'PAYMENT_REJECTED' | 'INVOICE_CANCELLED'; date: string; amount: number; reference: string | null; method: string | null; note: string | null }[];
  /** false: the CRM records no discounts on invoices, so none can be shown */
  discountsRecorded?: boolean;
  hasHistory: boolean;
}

// ---- (20270422000100) Other transactions, the Customers ledger and the GST register (the accountant's desk) ----
export type OtherKind = 'INCOME' | 'EXPENSE';
export interface OtherTransaction {
  kind: OtherKind;
  id: string;
  title: string;
  category: string | null;
  amount: number;
  date: string;
  paymentMethod: string | null;
  description: string | null;
  reference: string | null;
  /** expenses only: PAID / PENDING */
  status?: string | null;
  /** (20270423000100) Received From (income) / Paid To (expense) */
  party?: string | null;
  document: { id: string; name: string; mime: string } | null;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
  editCount: number;
  replayed?: boolean;
}
export interface OtherTotals { income: number; expenses: number; net: number }
export interface OtherTransactionsPage {
  items: OtherTransaction[];
  total: number;
  selection: OtherTotals;
  totals: OtherTotals & { incomeCount: number; expenseCount: number };
  page: number;
  pageSize: number;
}
export interface OtherHistoryEntry { action: string; at: string; by: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
export interface FinanceDocumentUploadTicket {
  attachment: { id: string; name: string; mime: string; size: number };
  bucket: string;
  path: string;
  provider: 'R2' | 'SUPABASE';
  token: string;
  upload?: { url: string; headers: Record<string, string> };
}
export interface GstRegisterRow extends GstDashboardRow {
  division: 'SALES' | 'SUPPORT' | null;
  gstPaid: number;
  gstOutstanding: number;
}
export interface GstRegisterPage {
  items: GstRegisterRow[];
  total: number;
  counts: { ALL: number } & Record<InvoicePayStatus, number>;
  summary: GstDashboardPage['summary'] & { gstReceived: number; gstOutstanding: number; invoiceCount: number };
  page: number;
  pageSize: number;
}
export type CustomerLedgerStatus = 'PAID' | 'PARTIAL' | 'UNPAID' | 'NO_INVOICE';
export interface CustomerLedgerRow {
  customerId: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  customerCode: string | null;
  departmentId: string | null;
  department: string | null;
  businessType: 'SALES' | 'SUPPORT' | 'BOTH' | null;
  invoiceCount: number;
  invoiced: number;
  paid: number;
  outstanding: number;
  status: CustomerLedgerStatus;
  lastActivityAt: string | null;
}
export interface CustomerLedgerPage {
  items: CustomerLedgerRow[];
  total: number;
  summary: { customers: number; invoiced: number; paid: number; outstanding: number };
  page: number;
  pageSize: number;
}

// ---- Daily Report: Previous Reports (migration 20270326000100) ----
/** The status at one reporting level, read from the report's own records (and the weekly report for the weekly levels). */
export type PreviousStageStatus = 'PENDING' | 'RESUBMITTED' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'FORWARDED' | 'AWAITING_PREVIOUS' | 'NOT_APPLICABLE';
export type PreviousStageKey = 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'HR';
export type PreviousFinalStatus = 'PENDING' | 'RESUBMITTED' | 'APPROVED' | 'REJECTED' | 'RETURNED';
export type PreviousReportSource = 'WORK_REPORT' | 'AI_STUDIO';
export interface PreviousReportStage {
  key: PreviousStageKey;
  status: PreviousStageStatus;
  by: string | null;
  at: string | null;
  comment: string | null;
  note: string | null;
}
export interface PreviousReportItem {
  id: string;
  source: PreviousReportSource;
  kind: string;
  title: string | null;
  reportDate: string;
  tasks: { id: string | null; title: string | null; project: string | null }[];
  workCompletedPreview: string;
  submittedAt: string | null;
  firstSubmittedAt: string | null;
  lastEditedAt: string | null;
  updatedAt: string;
  revision: number;
  editCount: number;
  status: string;
  finalStatus: PreviousFinalStatus;
  stages: PreviousReportStage[];
  canEdit: boolean;
}
export interface PreviousReportPage {
  items: PreviousReportItem[];
  total: number;
  page: number;
  pageSize: number;
  source: PreviousReportSource;
}
export interface PreviousReportRevision {
  revision: number;
  editedAt: string;
  editedBy: string | null;
  statusAtEdit: string;
  submittedAt: string | null;
  workCompleted: string | null;
  pendingWork: string | null;
  remarks: string | null;
  finalStatus: PreviousFinalStatus;
  stages: PreviousReportStage[];
}
export interface PreviousReportDetail extends PreviousReportItem {
  employeeName: string;
  designation: string | null;
  department: string | null;
  team: string | null;
  workCompleted: string | null;
  pendingWork: string | null;
  remarks: string | null;
  completedTasks: string[];
  history: { action: string; stage: string | null; by: string | null; at: string; comment: string | null; revision: number; fromStatus: string | null; toStatus: string | null }[];
  revisions: PreviousReportRevision[];
}

// ---- Supervision of the unified departments (International, Reseller): migration 20270329000100 ----------------------------------
export type UnifiedSupervisionSection = 'OVERVIEW' | 'TEAM' | 'SALES' | 'SUPPORT' | 'TASKS' | 'REPORTS' | 'PERFORMANCE' | 'MEETINGS';
export interface UnifiedSupervisionOverviewRow {
  id: string; name: string; employees: number; present: number; absent: number; late: number;
  tasksAssigned: number; tasksCompleted: number; tasksPending: number; tasksOverdue: number; reportsSubmitted: number; reportsPending: number;
  salesActivities: number; supportActivities: number; leads: number; appointments: number; ticketsOpen: number; ticketsResolved: number;
}
export interface UnifiedSupervision<Row = Record<string, unknown>> {
  section: UnifiedSupervisionSection;
  from: string; to: string; today: string;
  /** The unified departments this person supervises (the selector's options, under their own names). */
  departments: { id: string; name: string; slug: string }[];
  teams: { id: string; name: string; departmentId: string }[];
  people: { id: string; name: string; departmentId: string; teamId: string | null }[];
  rows: Row[];
  // section specific
  stages?: Record<string, number>;
  appointments?: Record<string, unknown>[];
  customers?: number;
  statuses?: Record<string, number>;
  daily?: Record<string, unknown>[];
  weekly?: Record<string, unknown>[];
}
// ---- Amuwa Design Studio weekly reports (migration 20270328000100) ----
export type DswReportType = 'INDIVIDUAL' | 'TEAM' | 'DEPARTMENT';
export type DswTarget = 'HR' | 'SUPER_ADMIN';
export type DswApproval = 'APPROVED' | 'PENDING' | 'RETURNED' | 'REJECTED' | 'MIXED' | 'NOT_SUBMITTED';
export type DswSubmission = 'SUBMITTED' | 'PARTIAL' | 'MISSING' | 'NOT_EXPECTED';
export interface DswDay {
  reportId: string;
  date: string;
  status: string;
  approval: 'APPROVED' | 'PENDING' | 'RETURNED' | 'REJECTED';
  tlStatus: string | null;
  dhStatus: string | null;
  reviewer: string | null;
  reviewComment: string | null;
  submittedAt: string | null;
  workCompleted: string | null;
  pendingWork: string | null;
  remarks: string | null;
  assignedTasks: string[];
  completedTasks: string[];
}
export interface DswPerson {
  id: string;
  name: string;
  designation: string | null;
  kind: 'TEAM_LEAD' | 'MEMBER';
  active: boolean;
  teamId: string | null;
  team: string;
  leadId: string | null;
  lead: string | null;
  expectedDays: number;
  submittedDays: number;
  missingDays: number;
  missingDates: string[];
  approved: number;
  pendingApproval: number;
  returned: number;
  rejected: number;
  submission: DswSubmission;
  approval: DswApproval;
  /** Who approves this person's daily reports: the Team Lead (members), the Department Head (a Team Lead's own reports). */
  approvalLevel: 'TEAM_LEAD' | 'DEPARTMENT_HEAD';
  assignedTasks: string[];
  completedTasks: string[];
  days: DswDay[];
}
export interface DswSummary {
  employees: number; teamLeads: number; members: number; expected: number; submitted: number; missing: number; pending: number;
  approved: number; returned: number; assignedTasks: number; completedTasks: number; peopleWithoutReport: number;
}
export interface DswTeam { teamId: string | null; team: string; leads: string[]; people: number; submitted: number; missing: number; approved: number }
export interface DswReport {
  department: string;
  departmentHeads: string[];
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  summary: DswSummary;
  teams: DswTeam[];
  people: DswPerson[];
  reportType?: DswReportType;
  subjectName?: string;
}
export interface DswTargetRow { target: DswTarget; reviewStatus: 'PENDING' | 'REVIEWED'; remarks: string | null; reviewedBy: string | null; reviewedAt: string | null; receivedAt?: string }
export interface DswForward {
  id: string;
  department?: string;
  reportType: DswReportType;
  subjectProfileId: string | null;
  subjectTeamId: string | null;
  subjectName: string;
  periodStart: string;
  periodEnd: string;
  version: number;
  sentBy: string;
  sentAt: string;
  summary?: DswSummary;
  targets: DswTargetRow[];
  content?: DswReport;
}
export interface DswWeekly extends DswReport { forwards: DswForward[]; hrRecipients: string[] }
export interface DswForwardResult { forward: DswForward; skipped: { target: DswTarget; sentAt: string }[]; repeated: boolean }
export interface DswForwardPage { items: DswForward[]; total: number; page: number; pageSize: number; departments: { id: string; name: string }[] }
export interface DswAccess { head: boolean; hr: boolean; superAdmin: boolean; department: string | null }
export interface DswHrRecipients { recipients: { profileId: string; name: string; email: string; active: boolean }[]; candidates: { profileId: string; name: string; email: string }[] }

// ---- Daily reports: direct visibility through the hierarchy (20270401000100) ----
/** A submitted daily report, as a line of a person's card. Its review status is information only: it never decides who sees it. */
export interface DailyReportLine {
  id: string;
  reportDate: string;
  title: string;
  status: string;
  submittedAt: string | null;
  firstSubmittedAt: string | null;
  lastEditedAt: string | null;
  reviewed: boolean;
  reviewedBy: string | null;
  taskCount: number;
  preview: string;
}
export type DailyReportPersonLevel = 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'MEMBER';
/** SUBMITTED: every expected report of the range is in; PARTIAL: some; PENDING: none (Pending Submission). */
export type DailyReportPersonStatus = 'SUBMITTED' | 'PARTIAL' | 'PENDING';
export interface DailyReportPerson {
  id: string;
  name: string;
  designation: string | null;
  level: DailyReportPersonLevel;
  departmentId: string;
  department: string;
  teamId: string | null;
  team: string | null;
  /** A Team Member's Team Lead ("Department Head" when they have none). */
  reportingTo: string | null;
  expected: number;
  submitted: number;
  pending: number;
  status: DailyReportPersonStatus;
  reports: DailyReportLine[];
}
export interface DailyReportCounts {
  departmentHeads: number;
  teamLeads: number;
  teamMembers: number;
  expected: number;
  submitted: number;
  pending: number;
  /** null when no report was expected in the range */
  percent: number | null;
}
export interface DailyReportTeam {
  id: string;
  name: string;
  leads: DailyReportPerson[];
  members: DailyReportPerson[];
  summary: { teamMembers: number; expected: number; submitted: number; pending: number };
}
export interface DailyReportDepartment {
  id: string;
  name: string;
  summary: DailyReportCounts;
  departmentHeads: DailyReportPerson[];
  teamLeads: DailyReportPerson[];
  teams: DailyReportTeam[];
  /** Team Members with no team or no Team Lead: they report to the Department Head directly. */
  directMembers: DailyReportPerson[];
}
export interface DailyReportHierarchy {
  level: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'SUPER_ADMIN';
  periodStart: string;
  periodEnd: string;
  today: string;
  summary: DailyReportCounts;
  options: { departments: { id: string; name: string }[]; teams: { id: string; name: string; departmentId: string }[]; designations: string[] };
  departments: DailyReportDepartment[];
}
export interface DailyReportTask {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  progress: number | null;
  dueDate: string | null;
  completedAt: string | null;
  completedInReport: boolean;
}
/** One daily report in full (GET /work-reports/hierarchy/reports/:id). */
export interface DailyReportView extends WorkReportDetail {
  employee: { id: string; name: string; designation: string | null; level: string; department: string | null; team: string | null; reportingAuthority: string | null };
  visibleTo: string[];
  firstSubmittedAt: string | null;
  lastEditedAt: string | null;
  editCount: number;
  reviewed: boolean;
  tasks: DailyReportTask[];
  previous: DailyReportLine[];
}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 1b: the Home page of a Team Member and a Team Lead (ai_studio_home, 20270414000100)
// ---------------------------------------------------------------------------
/** The task to work on next, and why (overdue, due today, priority, in progress...): the rule is in the database function. */
export type AiStudioNextUp = AiStudioTask & { reason: string };
export interface AiStudioHome {
  role: 'LEAD' | 'MEMBER';
  today: string;
  nextUp: AiStudioNextUp | null;
  counts: { dueToday: number; overdue: number; onHold: number; inProgress: number; notStarted: number; completedThisWeek: number };
  /** up to five tasks each */
  lists: { overdue: AiStudioTask[]; dueToday: AiStudioTask[]; onHold: AiStudioTask[] };
  dailyReport: { todayStatus: AiStudioReportStatus | null; returned: number; lastSubmittedDate: string | null };
  /** the person's own bug reports (Raise an Issue) */
  tickets: { open: number; needsMyAnswer: number };
  /** a Team Lead only: their own team's waiting work */
  team?: { members: number; overdue: number; onHold: number; reportsToReview: number; lastWeekStart: string; lastWeekStatus: AiStudioWeeklyStatus | null };
}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2a: project codes, task IDs, task types and the structured task fields (20270414000200).
// Every field is optional: a database that has not run the migration does not send them.
// ---------------------------------------------------------------------------
export type AiStudioTaskType =
  | 'FEATURE' | 'BUG_FIX' | 'IMPROVEMENT' | 'UI_UX' | 'RESEARCH' | 'TESTING' | 'SECURITY' | 'INFRASTRUCTURE' | 'REFACTORING' | 'DOCUMENTATION'
  | 'MAINTENANCE' | 'TECH_DEBT';
export type AiStudioComplexity = 'SMALL' | 'MEDIUM' | 'LARGE' | 'COMPLEX';
/** The optional technical sections of a task (the database accepts only these keys). */
export interface AiStudioTaskTech {
  existingBehaviour?: string;
  expectedBehaviour?: string;
  technicalRequirements?: string;
  references?: string;
  implementationNotes?: string;
  repositoryUrl?: string;
  branch?: string;
  pullRequestLinks?: string[];
  documentationLinks?: string[];
}
/** What a task row carries in addition (lists, Home, the task window). */
export interface AiStudioTaskKeyFields {
  /** CRM-0142: given once, from the project's code; null while the project has no code. */
  taskKey?: string | null;
  taskType?: AiStudioTaskType | null;
  complexity?: AiStudioComplexity | null;
  estimateHours?: number | null;
  /** Bumped by every change of the task: sent back with an edit so a stale screen is told. */
  version?: number;
}
/** What the task window carries in addition. */
export interface AiStudioTaskDetailFields extends AiStudioTaskKeyFields {
  businessObjective?: string | null;
  acceptanceCriteria?: { text: string }[];
  tech?: AiStudioTaskTech;
  startDate?: string | null;
  originalDueDate?: string | null;
}
/** POST /ai-studio/tasks answers with the task; duplicate = the same request had already made it. fieldsSaved false = the database has not run
 *  20270414000200, so the task was made with the earlier fields only. */
export type AiStudioTaskCreated = AiStudioTask & AiStudioTaskKeyFields & { duplicate?: boolean; fieldsSaved?: boolean };
export interface AiStudioRepositoryLink { label: string; url: string }
/** What the project list carries in addition. */
export interface AiStudioProjectDetailFields {
  code?: string | null;
  businessObjective?: string | null;
  startDate?: string | null;
  priority?: AiStudioPriority | null;
  repositoryLinks?: AiStudioRepositoryLink[];
  owner?: { id: string; name: string } | null;
  lead?: { id: string; name: string } | null;
  /** The code can no longer change: the project's tasks have IDs. */
  codeLocked?: boolean;
}
export interface AiStudioProjectDetailsSaved { id: string; code: string | null; nextTaskNumber: number; tasksWithIds: number }
// the existing shapes gain the fields above (interface merging keeps their declarations untouched)
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTask extends AiStudioTaskKeyFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskDetail extends AiStudioTaskDetailFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioProject extends AiStudioProjectDetailFields {}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2b: the development stage, the rules per task type, moving and reassigning (20270414000300).
// Optional: a database that has not run the migration does not send them.
// ---------------------------------------------------------------------------
/** 20270414000300: the history kinds added for the stages (and reserved for later phases). */
export type AiStudioHistoryKind2b = 'STAGE' | 'REVIEW' | 'TEST' | 'QA' | 'BLOCKER' | 'HANDOVER' | 'REOPENED' | 'REASSIGNED' | 'CANCELLED' | 'CONTRIBUTION';
export type AiStudioDevStage = 'BACKLOG' | 'ASSIGNED' | 'PLANNING' | 'IN_DEVELOPMENT' | 'CODE_REVIEW' | 'TESTING' | 'READY_FOR_RELEASE' | 'DEPLOYED' | 'DONE' | 'CANCELLED';
/** A stage the caller may move the task to now (worked out by the database). back = sent back to development; reopen = a completed task opened again. */
export interface AiStudioNextStage { stage: AiStudioDevStage; back: boolean; needsNote: boolean; reopen?: boolean }
export interface AiStudioTaskStageFields { devStage?: AiStudioDevStage; stageChangedAt?: string | null; reopenCount?: number }
export interface AiStudioTaskStageDetail extends AiStudioTaskStageFields {
  nextStages?: AiStudioNextStage[];
  /** the stages of the task's type, in order (null: a task without a type) */
  stagePath?: AiStudioDevStage[] | null;
  canReassign?: boolean;
}
export interface AiStudioTypeRule {
  taskType: AiStudioTaskType;
  needsReview: boolean;
  needsQa: boolean;
  needsRelease: boolean;
  needsApproval: boolean;
  stages: AiStudioDevStage[];
  updatedAt?: string;
  updatedByName?: string | null;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTask extends AiStudioTaskStageFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskDetail extends AiStudioTaskStageDetail {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskHistoryEntry { stageFrom?: AiStudioDevStage | null; stageTo?: AiStudioDevStage | null }

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2c: the people on a task, its checklist, blockers and notes (20270414000400).
// Optional: a database that has not run the migration does not send them.
// ---------------------------------------------------------------------------
export type AiStudioTaskPersonRole = 'CONTRIBUTOR' | 'REVIEWER' | 'QA';
export interface AiStudioTaskPerson { profileId: string; name: string; role: AiStudioTaskPersonRole; addedAt: string }
export interface AiStudioChecklistItem { id: string; text: string; done: boolean; doneAt: string | null; doneByName: string | null }
export type AiStudioBlockerCategory =
  | 'MISSING_REQUIREMENTS' | 'WAITING_APPROVAL' | 'EXTERNAL_API' | 'INFRASTRUCTURE' | 'TEST_ENV_UNAVAILABLE' | 'DEPENDENCY' | 'ACCESS' | 'AI_TOOL_LIMIT' | 'OTHER';
export interface AiStudioBlocker {
  id: string; category: AiStudioBlockerCategory; description: string;
  needsFromId: string | null; needsFromName: string | null; needsTeam: string | null; expectedNextAction: string | null;
  raisedById: string | null; raisedByName: string | null; raisedAt: string;
  resolvedAt: string | null; resolvedByName: string | null; resolution: string | null;
  duplicate?: boolean;
}
export interface AiStudioTaskWorkFields { blocked?: boolean; myTaskRoles?: AiStudioTaskPersonRole[] }
export interface AiStudioTaskWorkDetail extends AiStudioTaskWorkFields {
  people?: AiStudioTaskPerson[];
  checklist?: AiStudioChecklistItem[];
  blockers?: AiStudioBlocker[];
  canManagePeople?: boolean;
  canKeepChecklist?: boolean;
  canWorkOn?: boolean;
  /** on the task as a contributor or reviewer only: the task's daily reports are not theirs */
  helperOnly?: boolean;
}
export interface AiStudioTaskPersonChange { added?: boolean; removed?: boolean; profileId?: string; name?: string; role?: AiStudioTaskPersonRole }
export interface AiStudioTaskNoteSaved { id: string; duplicate: boolean }
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTask extends AiStudioTaskWorkFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskDetail extends AiStudioTaskWorkDetail {}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 2d: dependencies between tasks and subtasks (20270414000500).
// Optional: a database that has not run the migration does not send them.
// ---------------------------------------------------------------------------
export type AiStudioLinkKind = 'DEPENDS_ON' | 'RELATES_TO' | 'DUPLICATE_OF';
/** A linked task or a subtask, as the task window shows it (only one the caller may open). */
export interface AiStudioTaskBrief {
  id: string; taskKey: string | null; title: string; status: AiStudioTaskStatus; devStage: AiStudioDevStage | null; progress: number;
  dueDate: string | null; assigneeName: string | null; projectName: string | null;
}
/** OUT: this task is the "from" of the link (it waits for, relates to, or duplicates the other); IN: the other way round. */
export interface AiStudioTaskLink { id: string; kind: AiStudioLinkKind; direction: 'OUT' | 'IN'; task: AiStudioTaskBrief }
export interface AiStudioTaskLinks { items: AiStudioTaskLink[]; hidden: number; waitingOpen: number }
export interface AiStudioSubtasks { items: AiStudioTaskBrief[]; total: number; done: number; hidden: number }
export interface AiStudioTaskLinkFields { parentTaskId?: string | null }
export interface AiStudioTaskLinkDetail extends AiStudioTaskLinkFields {
  /** the parent, or { hidden: true } when the caller may not open it */
  parent?: AiStudioTaskBrief | { hidden: true } | null;
  subtasks?: AiStudioSubtasks;
  links?: AiStudioTaskLinks;
  canLink?: boolean;
  canAddSubtask?: boolean;
}
export interface AiStudioTaskLinked { id: string; kind: AiStudioLinkKind; task: AiStudioTaskBrief; duplicate: boolean }
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTask extends AiStudioTaskLinkFields {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskDetail extends AiStudioTaskLinkDetail {}


// ---------------------------------------------------------------------------
// AI Studio Phase 4a (migration 20270414000900): milestones and sprints
// ---------------------------------------------------------------------------
export type AiStudioMilestoneStatus = 'OPEN' | 'DONE' | 'CANCELLED';
export type AiStudioSprintStatus = 'PLANNED' | 'ACTIVE' | 'CLOSED';
/** A task in a milestone or a sprint (only those the caller may open are listed; the others are counted in `hidden`) */
export interface AiStudioPlanTask extends AiStudioTaskBrief { cancelled: boolean }
/** The numbers of a milestone or a sprint. Cancelled tasks are counted apart and left out of the rest. */
export interface AiStudioPlanStats {
  total: number; done: number; cancelled: number; overdue: number; hidden: number;
  /** open tasks with a blocker not resolved */
  blocked: number;
  /** average progress of the tasks that are not cancelled */
  progress: number;
  /** % of those tasks with an estimate; null without tasks */
  estimatedShare: number | null;
  /** progress weighted by estimated hours, when at least 70% of the tasks are estimated */
  hoursProgress: number | null;
  estimateHours: number; doneHours: number;
  items: AiStudioPlanTask[];
}
export interface AiStudioMilestone {
  id: string; projectId: string; title: string; description: string | null; targetDate: string | null;
  responsible: { id: string; name: string } | null; criteria: string | null;
  dependsOnId: string | null; dependsOnTitle: string | null; dependsOnStatus: AiStudioMilestoneStatus | null;
  position: number; status: AiStudioMilestoneStatus; doneAt: string | null; doneByName: string | null;
  /** why it was marked done with tasks open (an audited override) */
  overrideReason: string | null;
  version: number; late: boolean; tasks: AiStudioPlanStats;
}
/** What a sprint held when it was closed (frozen) */
export interface AiStudioSprintSummary {
  total: number; done: number; cancelled: number; carried: number; carriedIn: number; blocked: number;
  committedHours: number; doneHours: number; capacityHours: number | null; progress: number;
  movedTo: { id: string; name: string } | null; closedOn: string;
}
export interface AiStudioSprint {
  id: string; projectId: string; name: string; goal: string | null; startDate: string; endDate: string;
  status: AiStudioSprintStatus; capacityHours: number | null; retroNotes: string | null; summary: AiStudioSprintSummary | null;
  startedAt: string | null; closedAt: string | null; closedByName: string | null; version: number;
  daysLeft: number | null; pastEnd: boolean; carriedIn: number; tasks: AiStudioPlanStats;
}
export interface AiStudioPlan {
  projectId: string; projectName: string; projectStatus: string; lead: { id: string; name: string } | null;
  /** the Managing Director, the Department Head or the project's lead, on a project that is not archived */
  canPlan: boolean;
  milestones: AiStudioMilestone[]; sprints: AiStudioSprint[];
  /** open tasks of the project in no sprint */
  unplanned: number;
  /** who a planner may make responsible for a milestone (empty for others) */
  people: Array<{ id: string; name: string; role: string }>;
}
/** A task's place in the plan, for the task window */
export interface AiStudioTaskPlan {
  taskId: string;
  milestone: { id: string; title: string; status: AiStudioMilestoneStatus; targetDate: string | null } | null;
  sprint: { id: string; name: string; status: AiStudioSprintStatus; startDate: string; endDate: string } | null;
  carriedOverFrom: string | null;
  canPlan: boolean;
  /** for a planner: the open milestones and the sprints not closed of the task's project */
  milestones: Array<{ id: string; title: string; targetDate: string | null }>;
  sprints: Array<{ id: string; name: string; status: AiStudioSprintStatus; startDate: string; endDate: string }>;
}

// AI Studio Phase 4b (migration 20270414001000): the project board
export type AiStudioBoardColumnKey = 'BACKLOG' | 'ASSIGNED' | 'IN_DEVELOPMENT' | 'CODE_REVIEW' | 'TESTING' | 'RELEASE' | 'DONE';
export interface AiStudioBoardCard {
  id: string;
  taskKey: string | null;
  title: string;
  devStage: AiStudioDevStage;
  status: string;
  priority: AiStudioPriority;
  taskType: AiStudioTaskType | null;
  progress: number;
  dueDate: string | null;
  estimateHours: number | null;
  version: number;
  stageChangedAt: string | null;
  reopenCount: number | null;
  /** null: in the backlog, nobody has it yet (20270414001200) */
  assigneeId: string | null;
  assigneeName: string | null;
  sprintName: string | null;
  overdue: boolean;
  onHold: boolean;
  blocked: boolean;
  /** the moves the reader may make now (the task window's rule); empty for a reader who may not move it */
  nextStages: AiStudioNextStage[];
  /** 20270414001200: nobody has it and the reader may give it (absent on an older database) */
  canAssign?: boolean;
}
export interface AiStudioBoardColumn {
  key: AiStudioBoardColumnKey;
  label: string;
  /** every card of the column the reader may open, also beyond `limit` */
  count: number;
  limit: number;
  cards: AiStudioBoardCard[];
}
export interface AiStudioBoardFilters {
  /** a sprint id, 'NONE' for the tasks in no sprint, or null for all */
  sprint: string | null;
  assignee: string | null;
  type: string | null;
  priority: string | null;
  blocked: boolean;
  overdue: boolean;
}
export interface AiStudioBoard {
  projectId: string;
  projectName: string;
  projectStatus: string;
  columns: AiStudioBoardColumn[];
  /** tasks matching the filters that the reader may not open: counted, never named */
  hidden: number;
  /** 20270414001200: the reader may add to this project's backlog; how many items nobody has (absent on an older database) */
  canAddBacklog?: boolean;
  unassigned?: number;
  people: Array<{ id: string; name: string }>;
  sprints: Array<{ id: string; name: string; status: AiStudioSprintStatus }>;
  filters: AiStudioBoardFilters;
}

// AI Studio Phase 4c (migration 20270414001100): workload and capacity
/** NONE: nothing due in the window; UNKNOWN: fewer than 70% of the tasks due carry an estimate (the load is not judged) */
export type AiStudioLoad = 'NONE' | 'UNKNOWN' | 'OK' | 'MAYBE_OVER' | 'OVER';
export interface AiStudioDeadline {
  id: string;
  taskKey: string | null;
  title: string;
  dueDate: string;
  devStage: AiStudioDevStage | null;
  overdue: boolean;
}
export interface AiStudioCapacityPerson {
  id: string;
  name: string;
  role: string;
  self: boolean;
  /** a Team Member's team ("…'s team"); null for a Team Lead */
  team: string | null;
  /** every open task of theirs (also tasks the reader may not open: counted only) */
  open: number;
  stages: Partial<Record<AiStudioDevStage, number>>;
  overdue: number;
  onHold: number;
  blocked: number;
  undated: number;
  /** estimate × (1 − progress) of all their open work */
  remainingHours: number;
  /** open tasks due by the end of the window (overdue ones included) */
  dueInWindow: number;
  unestimated: number;
  /** % of the tasks due that carry an estimate; null when nothing is due */
  estimatedShare: number | null;
  /** the estimated effort of the tasks due; the high end counts each unestimated task at the average estimate */
  effortHours: number;
  effortHighHours: number;
  workingDays: number;
  leaveDays: number;
  capacityHours: number;
  load: AiStudioLoad;
  /** at most three, only tasks the reader may open */
  nextDeadlines: AiStudioDeadline[];
}
export interface AiStudioCapacity {
  from: string;
  to: string;
  hoursPerDay: number;
  canEditSettings: boolean;
  people: AiStudioCapacityPerson[];
}

// ---------------------------------------------------------------------------
// AI Studio Phase 5a (migration 20270414001300): manual code review in rounds (the database decides who submits and who decides)
// ---------------------------------------------------------------------------
export type AiStudioReviewKind = 'CODE' | 'QA' | 'COMPLETION' | 'RELEASE_CHECK';
export type AiStudioReviewDecision = 'PENDING' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
export interface AiStudioReviewRound {
  id: string;
  kind: AiStudioReviewKind;
  round: number;
  /** false once a newer round was submitted: it no longer counts */
  current: boolean;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string;
  /** typed by the person who submitted; never checked against GitHub */
  repositoryUrl: string | null;
  branch: string | null;
  prUrls: string[];
  commitRef: string | null;
  summary: string | null;
  filesSummary: string | null;
  decisions: string | null;
  limitations: string | null;
  evidenceSource: 'MANUAL';
  decision: AiStudioReviewDecision;
  reviewerId: string | null;
  reviewerName: string | null;
  comments: string | null;
  decidedAt: string | null;
  supersededAt: string | null;
}
export interface AiStudioTaskReviews {
  taskId: string;
  version: number;
  devStage: AiStudioDevStage;
  needsReview: boolean;
  canSubmit: boolean;
  canDecide: boolean;
  reviewers: { id: string; name: string }[];
  rounds: AiStudioReviewRound[];
  duplicate?: boolean;
}

// ---------------------------------------------------------------------------
// AI Studio Phase 5b (migration 20270414001400): test cases, test runs and test templates (the database decides who plans, runs and keeps)
// ---------------------------------------------------------------------------
/** a recorded result; "Not tested" is a case without a run */
export type AiStudioTestRunResult = 'IN_PROGRESS' | 'PASSED' | 'FAILED' | 'BLOCKED' | 'NOT_APPLICABLE';
export type AiStudioTestResult = AiStudioTestRunResult | 'NOT_TESTED';
/** set by the database: "Verified by QA" only when the QA reviewer on the task recorded it */
export type AiStudioTestEvidenceSource = 'DEVELOPER_SUBMITTED' | 'QA_VERIFIED';
export interface AiStudioTestCase {
  id: string;
  position: number;
  title: string;
  steps: string | null;
  expectedResult: string | null;
  required: boolean;
  source: 'MANUAL' | 'TEMPLATE' | 'ACCEPTANCE';
  templateName: string | null;
  createdByName: string | null;
  createdAt: string;
  /** the latest run's result */
  result: AiStudioTestResult;
  latestRunId: string | null;
  latestSource: AiStudioTestEvidenceSource | null;
  latestRunAt: string | null;
  latestTesterName: string | null;
  runCount: number;
  /** a case that was run keeps its words */
  canEdit: boolean;
  canRemove: boolean;
}
export interface AiStudioTestRun {
  id: string;
  /** null: a run of the whole task (a suite from a terminal) */
  caseId: string | null;
  caseTitle: string | null;
  result: AiStudioTestRunResult;
  actualResult: string | null;
  environment: string | null;
  failureDetails: string | null;
  reason: string | null;
  notes: string | null;
  evidenceSource: AiStudioTestEvidenceSource;
  command: string | null;
  suite: string | null;
  /** as typed by the person, when they knew them; never computed */
  testsTotal: number | null;
  testsPassed: number | null;
  testsFailed: number | null;
  outputExcerpt: string | null;
  links: string[];
  testerId: string | null;
  testerName: string | null;
  runAt: string;
}
export interface AiStudioTestSummary {
  total: number;
  required: number;
  passed: number;
  failed: number;
  blocked: number;
  notApplicable: number;
  inProgress: number;
  notTested: number;
  /** required cases neither passed nor not applicable */
  requiredOpen: number;
}
export interface AiStudioTaskTests {
  taskId: string;
  devStage: AiStudioDevStage;
  taskType: AiStudioTaskType | null;
  open: boolean;
  canPlan: boolean;
  canRun: boolean;
  qaPeople: { id: string; name: string }[];
  iAmQa: boolean;
  hasCriteria: boolean;
  summary: AiStudioTestSummary;
  cases: AiStudioTestCase[];
  removedCases: { id: string; title: string; removedAt: string; reason: string | null; removedByName: string | null }[];
  /** all the runs of the task; `runs` holds the latest 200 */
  runCount: number;
  runs: AiStudioTestRun[];
  caseId?: string;
  runId?: string;
  added?: number;
  duplicate?: boolean;
}
export interface AiStudioTestTemplateItem { title: string; required: boolean }
export interface AiStudioTestTemplate {
  id: string;
  name: string;
  taskTypes: AiStudioTaskType[];
  items: AiStudioTestTemplateItem[];
  active: boolean;
  version: number;
  /** one of the brief's five lists */
  seeded: boolean;
  updatedAt: string;
  updatedByName: string | null;
}
export interface AiStudioTestTemplates { canEdit: boolean; templates: AiStudioTestTemplate[] }

// ---- Quick field lead capture (migration 20270412000100) ----------------------------------------------------------------------------------
export interface FieldLeadQuickResult { id: string; existing: boolean }
export interface FieldLeadMyAddedItem {
  leadId: string; name: string; company: string | null; phone: string | null; status: 'PENDING' | 'ASSIGNED'; createdAt: string;
  assignedTo: string | null; assignedAt: string | null; stage: string; hasPhoto: boolean; location: 'CAPTURED' | 'UNAVAILABLE' | null;
  /** 20270419000100 (optional: older databases do not send them): the lead's status, its hand-over and its next / latest demo. */
  temperature?: 'HOT' | 'WARM' | 'COLD' | null; demoStatus?: string | null; businessAssociate?: string | null;
  demo?: { id: string; startsAt: string; status: string; lifecycle: string;
    /** Appointo V1 (20270423000100, optional): who presents it and its meeting link while it is upcoming. */
    presenter?: string | null; meetingLink?: string | null } | null;
}
export interface FieldLeadMyAddedList { total: number; page: number; pageSize: number; items: FieldLeadMyAddedItem[] }

// ---- Crocodial "Demo Ready" -> Business Associate hand-over (migration 20270413000100) ------------------------------------------------------
export type CrocodialDemoReadyMode = 'OFF' | 'PREVIEW' | 'ON';
export type CrocodialDemoReadyOutcome = 'PENDING' | 'PREVIEW' | 'HANDED_OVER' | 'OWN_LEAD' | 'NO_BA' | 'NOT_TELECALLER' | 'NOT_A_LEAD' | 'NO_CRM_LEAD' | 'SWITCHED_OFF' | 'FAILED'
  // a change into a "Scheduled" status (20270423000200)
  | 'BOOKED' | 'PENDING_DETAILS' | 'SLOT_UNAVAILABLE' | 'ALREADY_BOOKED';
export interface CrocodialDemoReadyTransition {
  id: number; externalLeadId: number; fromStatus: string | null; toStatus: string; observedAt: string; mode: 'PREVIEW' | 'ON';
  /** DEMO_READY (hand-over) or SCHEDULED (automatic booking, 20270423000200); absent before that migration. */
  kind?: 'DEMO_READY' | 'SCHEDULED';
  outcome: CrocodialDemoReadyOutcome; detail: string | null; processedAt: string | null; leadId: string | null; leadName: string | null;
  businessAssociate: { id: string; name: string } | null;
}
export interface CrocodialDemoReady {
  connectionId: string; mode: CrocodialDemoReadyMode; statuses: string[]; activatedAt: string | null; updatedAt: string | null; updatedBy: string | null;
  /** The last 30 days, by outcome. */
  counts: Partial<Record<CrocodialDemoReadyOutcome, number>>;
  recent: CrocodialDemoReadyTransition[];
  /** Statuses seen on the account's leads (lower case), to choose from. */
  statusesSeen: string[];
  /** Statuses that mean "Scheduled" (20270423000200): the demo is booked at the time Crocodial holds. Absent before that migration. */
  scheduleStatuses?: string[];
}

// ---- Appointo: Crocodial "Scheduled" disposition -> automatic booking (migration 20270423000200) ----------------------------------------------
export type CrocodialSchedulingMissing = 'TIME' | 'PRODUCT' | 'INTERPRETER';
/** A lead the Telecaller marked Scheduled in Crocodial that could not be booked on its own: details missing, or the time asked for was not free. */
export interface CrocodialSchedulingRequest {
  id: number; leadId: string; leadName: string; company: string | null; status: string;
  outcome: 'PENDING_DETAILS' | 'SLOT_UNAVAILABLE'; observedAt: string;
  missing: CrocodialSchedulingMissing[]; detail: string | null;
  /** The time Crocodial holds (when one was there). */
  requestedAt: string | null; serviceCode: string | null; language: string | null; timezone: string | null;
  /** The next free times around the requested one (SLOT_UNAVAILABLE). */
  alternatives: DemoSlot[];
}

// ---------------------------------------------------------------------------
// AI Studio Phase 5c (migration 20270414001500): evidence files of a test result (private; links that work for 2 minutes)
// ---------------------------------------------------------------------------
export interface AiStudioTestEvidence {
  id: string;
  runId: string;
  name: string;
  mime: string;
  size: number;
  uploadedByName: string | null;
  uploadedAt: string;
}
export interface AiStudioTaskEvidence {
  files: AiStudioTestEvidence[];
  /** the results the caller recorded on this task while it is open: the ones they may add files to */
  canAddTo: string[];
}
/** POST /ai-studio/test-runs/:runId/evidence: the one signed upload for the file the database booked */
export type AiStudioEvidenceUploadTicket = RechargeUploadTicket;

// ---------------------------------------------------------------------------
// AI Studio Phase 5d (migration 20270414001600): the QA decision, the completion approval and the definition of done (the database decides
// who decides and whether the task is done)
// ---------------------------------------------------------------------------
/** VERIFIED: a verified Production release holds the task (20270415001800) */
export type AiStudioDoneCheckKey = 'CODE_REVIEW' | 'TESTS' | 'QA' | 'CRITERIA' | 'DEPLOYED' | 'VERIFIED' | 'SUMMARY' | 'DOCUMENTATION' | 'LIMITATIONS';
export interface AiStudioDoneCheck { key: AiStudioDoneCheckKey; label: string; ok: boolean; detail: string }
export interface AiStudioCriterionMark { text: string; met: boolean }
/** a QA decision or a completion request (with its decision) */
export interface AiStudioSignoffRound {
  id: string;
  kind: 'QA' | 'COMPLETION';
  round: number;
  /** false once a newer one was made: it no longer counts */
  current: boolean;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string;
  /** a completion request: what the assignee answered */
  summary: string | null;
  documentationUpdated: boolean | null;
  limitations: string | null;
  /** the acceptance criteria as the decider marked them */
  criteria: AiStudioCriterionMark[];
  decision: AiStudioReviewDecision;
  reviewerId: string | null;
  reviewerName: string | null;
  comments: string | null;
  decidedAt: string | null;
  supersededAt: string | null;
}
export interface AiStudioTaskSignoff {
  taskId: string;
  version: number;
  devStage: AiStudioDevStage;
  /** the stage the task completes from (the one before Done) */
  lastStage: AiStudioDevStage;
  open: boolean;
  needsReview: boolean;
  needsQa: boolean;
  needsRelease: boolean;
  needsApproval: boolean;
  /** the acceptance criteria, in order (the marks are sent in the same order) */
  criteria: string[];
  tests: { required: number; settled: number; results: number };
  qaPeople: { id: string; name: string }[];
  canDecideQa: boolean;
  canRequest: boolean;
  canDecideCompletion: boolean;
  /** the latest code review summary, to start the completion summary from */
  codeSummary: string | null;
  /** the definition of done for the task's type, against the current request */
  checks: AiStudioDoneCheck[];
  /** QA decisions and completion requests, newest first */
  rounds: AiStudioSignoffRound[];
  duplicate?: boolean;
}

// ---------------------------------------------------------------------------
// AI Studio Phase 6a (migration 20270415001700): release records (typed in by people; nothing calls a deployment system)
// ---------------------------------------------------------------------------
export const AI_STUDIO_RELEASE_ENVIRONMENTS = ['DEVELOPMENT', 'TESTING', 'STAGING', 'PRODUCTION'] as const;
export type AiStudioReleaseEnvironment = (typeof AI_STUDIO_RELEASE_ENVIRONMENTS)[number];
export const AI_STUDIO_RELEASE_STATUSES = ['PLANNED', 'APPROVED', 'DEPLOYING', 'DEPLOYED', 'FAILED', 'ROLLED_BACK', 'VERIFIED'] as const;
export type AiStudioReleaseStatus = (typeof AI_STUDIO_RELEASE_STATUSES)[number];
/** what can be recorded about a release (each moves it on, except a pending verification, which is a note) */
export const AI_STUDIO_RELEASE_EVENTS = ['APPROVED', 'ATTEMPTED', 'SUCCEEDED', 'FAILED', 'VERIFICATION_PENDING', 'VERIFIED', 'ROLLED_BACK'] as const;
export type AiStudioReleaseEvent = (typeof AI_STUDIO_RELEASE_EVENTS)[number];
export type AiStudioReleaseHistoryKind = AiStudioReleaseEvent | 'CREATED' | 'EDITED' | 'ITEM_ADDED' | 'ITEM_REMOVED' | 'APPROVAL_WITHDRAWN';
export interface AiStudioReleaseItem { taskId: string; taskKey: string | null; title: string; devStage: AiStudioDevStage; addedAt: string; addedByName: string | null }
export interface AiStudioReleaseHistoryEntry {
  kind: AiStudioReleaseHistoryKind;
  statusFrom: AiStudioReleaseStatus | null;
  statusTo: AiStudioReleaseStatus | null;
  note: string | null;
  /** the task added or removed, only when the reader may open it */
  taskKey: string | null;
  actorName: string | null;
  at: string;
}
export interface AiStudioRelease {
  id: string;
  projectId: string;
  version: string;
  environment: AiStudioReleaseEnvironment;
  status: AiStudioReleaseStatus;
  notes: string | null;
  plannedDate: string | null;
  knownLimitations: string | null;
  rollbackReference: string | null;
  responsible: { id: string; name: string } | null;
  approvedByName: string | null; approvedAt: string | null;
  deployedByName: string | null; deployedAt: string | null;
  verifiedByName: string | null; verifiedAt: string | null;
  createdByName: string | null; createdAt: string;
  /** sent back as expectedVersion: a change from a stale screen is refused */
  rowVersion: number;
  /** the tasks the reader may open; the others are only counted */
  items: AiStudioReleaseItem[];
  hiddenItems: number;
  /** newest first, at most 50 */
  events: AiStudioReleaseHistoryEntry[];
  canEdit: boolean;
  canChangeItems: boolean;
  canApprove: boolean;
  canRecord: boolean;
  duplicate?: boolean;
}
export interface AiStudioProjectReleases {
  projectId: string;
  projectName: string;
  canCreate: boolean;
  /** newest first, at most 50 */
  releases: AiStudioRelease[];
  /** the tasks that could go in a release (ready for release or deployed, of a released type) that the reader may open */
  candidates: { taskId: string; taskKey: string | null; title: string; devStage: AiStudioDevStage }[];
  /** who may be made responsible (only for those who create releases) */
  people: { id: string; name: string }[];
}

// AI Studio Phase 7d (migration 20270415002200): work summaries for a period
export type AiStudioSummaryScope = 'PERSON' | 'TEAM' | 'PROJECT';
/** one person's figures in the period (a project's summary: the work on its tasks only; no reports, no tickets) */
export interface AiStudioSummaryPerson {
  profileId: string; name: string;
  /** work entries of the kinds a daily report shows, and by kind */
  entries: number; byKind: Partial<Record<AiStudioTaskUpdateKindForReport, number>>;
  tasksWorked: number; helpedTasks: number; completed: number;
  reports: { submitted: number; approved: number; waiting: number; returned: number; rejected: number; days: number } | null;
  /** ticket progress updates, as counts only (D8) */
  ticketUpdates: number | null; tickets: number | null;
}
export interface AiStudioWorkSummaryPeriod {
  scope: AiStudioSummaryScope; id: string; title: string | null; from: string; to: string;
  people: AiStudioSummaryPerson[];
  totals: { people: number; entries: number; completed: number; tasksWorked: number; byKind: Partial<Record<AiStudioTaskUpdateKindForReport, number>>;
            approvedReports: number | null; ticketUpdates: number | null };
}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8a: cancelled tasks (20270415002300, D14). Optional: a database that has not run the migration
// does not send them (and no task is cancelled).
// ---------------------------------------------------------------------------
export interface AiStudioTaskCancelled { at: string; reason: string; byName: string | null }
export interface AiStudioTaskCancelFields {
  /** the task's editors may cancel it with a reason (not a completed task) */
  canCancel?: boolean;
  /** a cancelled task: the same people restore it to the stage it had */
  canRestore?: boolean;
  cancelled?: AiStudioTaskCancelled | null;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AiStudioTaskDetail extends AiStudioTaskCancelFields {}

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8b: the draft scorecard policy and its side-by-side preview (20270415002400, D7). Nothing here
// changes a performance record or the current score.
// ---------------------------------------------------------------------------
export const AI_STUDIO_SCORECARD_KEYS = ['delivery', 'quality', 'testing', 'ownership', 'team', 'documentation'] as const;
export type AiStudioScorecardKey = (typeof AI_STUDIO_SCORECARD_KEYS)[number];
export type AiStudioScorecardWeights = Record<AiStudioScorecardKey, number>;
export interface AiStudioScorecardCategory { key: AiStudioScorecardKey; label: string; counts: string }
export interface AiStudioScorecardPolicy {
  id: string; version: number; status: 'DRAFT' | 'APPROVED' | 'RETIRED'; weights: AiStudioScorecardWeights; rubric: { teamTargetPer30Days?: number };
  note: string | null; revision: number; updatedAt: string; updatedByName: string | null; approvedAt: string | null; effectiveFrom: string | null;
}
export interface AiStudioScorecardPolicies { categories: AiStudioScorecardCategory[]; canEdit: boolean; policies: AiStudioScorecardPolicy[] }
export interface AiStudioScorecardEvidence {
  delivery: { onTime: number; completedWithDeadline: number };
  quality: { firstRoundApprovals: number; codeApprovals: number; neverReopened: number; completed: number };
  testing: { firstRoundQa: number; qaApprovals: number };
  ownership: { followedUp: number; changesRequested: number };
  team: { reviews: number; helpedTasks: number; target: number };
  documentation: { approvalPct: number | null; consistencyPct: number | null; approved: number | null; submitted: number | null };
}
export interface AiStudioScorecardRow {
  profileId: string; name: string; leadName: string | null; currentScore: number | null; draftScore: number | null;
  values: Record<AiStudioScorecardKey, number | null>; evidence: AiStudioScorecardEvidence;
}
export interface AiStudioScorecardPreview { from: string; to: string; policy: AiStudioScorecardPolicy; categories: AiStudioScorecardCategory[]; people: AiStudioScorecardRow[] }

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 8c: My Performance for AI Studio's Team Members (20270415002500, D12): their own approved
// records, and their answer to each (acknowledged, or a correction asked for). Other departments unchanged.
// ---------------------------------------------------------------------------
export type AiStudioPerformanceDecision = 'ACKNOWLEDGED' | 'CORRECTION_REQUESTED';
export interface AiStudioPerformanceAnswer { decision: AiStudioPerformanceDecision; remarks: string | null; at: string }
export interface AiStudioMyPerformanceRecord {
  id: string; version: number; periodStart: string; periodEnd: string; score: number | null; rating: number | null; remarks: string | null;
  reviewedByName: string | null; reviewedAt: string | null;
  parts: { key: string; label: string; weight: number; value: number | null }[];
  tasks: { total?: number; completed?: number; onTime?: number; late?: number } | null;
  reports: { submitted?: number; approved?: number } | null;
  answer: AiStudioPerformanceAnswer | null;
  earlierAnswers: number;
}
export interface AiStudioMyPerformance { records: AiStudioMyPerformanceRecord[] }
export interface AiStudioPerformanceAnswered extends AiStudioPerformanceAnswer { recordId: string; version: number; duplicate: boolean }

// ---------------------------------------------------------------------------
// AI Studio developer management, Phase 9a: the Managing Director's command centre (20270415002600, plan §24, D8): the department in
// numbers (tickets as counts only) and the attention lists, each count the size of its list.
// ---------------------------------------------------------------------------
export const AI_STUDIO_ATTENTION_KINDS = ['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY'] as const;
export type AiStudioAttentionKind = (typeof AI_STUDIO_ATTENTION_KINDS)[number];
export interface AiStudioCommandCentre {
  today: string;
  weekStart: string;
  projects: { active: number; onHold: number };
  tasks: { open: number; byStage: Partial<Record<string, number>>; overdue: number; onHold: number; unassigned: number; blocked: number };
  /** D8: numbers only, never a title or a reference */
  tickets: { open: number; urgent: number; untriaged: number; pastReplyTarget: number; escalated: number };
  approvals: { codeReviews: number; completions: number; productionReleases: number; reportsAwaitingFinal: number };
  week: { done: number; due: number; dueDone: number; milestonesDue: number; milestonesDone: number; trend: { weekStart: string; done: number }[] };
  attention: { kind: AiStudioAttentionKind; count: number }[];
}
interface AiStudioAttentionTaskItem {
  entity: 'task'; id: string; taskKey: string | null; title: string; priority: string; devStage: string; dueDate: string | null;
  project: string | null; assignee: string | null;
}
export type AiStudioAttentionItem =
  | (AiStudioAttentionTaskItem & { kind: 'OVERDUE_HIGH'; overdueDays: number })
  | (AiStudioAttentionTaskItem & { kind: 'BLOCKED'; since: string; category: string; blockers: number })
  | (AiStudioAttentionTaskItem & { kind: 'REVIEW_WAITING'; since: string; reviewKind: 'CODE' | 'COMPLETION'; round: number })
  | (AiStudioAttentionTaskItem & { kind: 'QA_WAITING'; since: string })
  | { kind: 'RELEASE_APPROVAL'; entity: 'release'; id: string; projectId: string; project: string; version: string; environment: string;
      plannedDate: string | null; since: string; responsible: string | null }
  | { kind: 'REPORT_RETURNED'; entity: 'report'; id: string; reportDate: string; status: string; since: string; author: string | null }
  | { kind: 'OVER_CAPACITY'; entity: 'person'; id: string; name: string; role: string; from: string; to: string; effortHours: number;
      capacityHours: number; dueInWindow: number; leaveDays: number };
// Phase 9b (20270415002700, plan §24, D8): the project view and the person view of the command centre (tickets as numbers only)
interface AiStudioViewTask { id: string; taskKey: string | null; title: string; devStage: string; assignee?: string | null }
export interface AiStudioProjectView {
  project: { id: string; name: string; code: string | null; status: string; priority: string | null; description: string | null; businessObjective: string | null;
             startDate: string | null; deadlineAt: string | null; repositoryLinks: { label?: string; url: string }[]; owner: string | null; lead: string | null };
  people: { id: string; name: string; role: string }[];
  tasks: { open: number; completed: number; cancelled: number; overdue: number; blocked: number; waitingOnOthers: number; byStage: Partial<Record<string, number>> };
  overdue: (AiStudioViewTask & { priority: string; dueDate: string })[];
  blocked: (AiStudioViewTask & { since: string; category: string })[];
  milestones: { id: string; title: string; targetDate: string | null; status: string; late: boolean }[];
  releases: { id: string; version: string; environment: string; status: string; plannedDate: string | null; deployedAt: string | null }[];
  tickets: { open: number; urgent: number };
}
export interface AiStudioPersonView {
  person: { id: string; name: string; role: string; position: string | null; status: string; lead: string | null };
  projects: { id: string; name: string; status: string }[];
  tasks: { open: number; overdue: number; onHold: number; blocked: number; byStage: Partial<Record<string, number>> };
  openTasks: (AiStudioViewTask & { priority: string; dueDate: string | null; project: string | null; overdue: boolean | null })[];
  last30Days: { completed: number; codeReviews: number; qaDecisions: number; blockersRaised: number; ticketUpdates: number;
                dailyReports: { submitted: number; approved: number; returned: number; pending: number }; weeklyReports: number | null };
  waitingForThem: { codeReviews: number; reportsToReview: number | null };
  capacity: { open: number; effortHours: number; capacityHours: number; dueInWindow: number; leaveDays: number; load: string; workingDays: number };
  performance: { id: string; periodStart: string; periodEnd: string; score: number | null; rating: number | null }[];
}
export interface AiStudioAttentionPage { kind: AiStudioAttentionKind; total: number; offset: number; items: AiStudioAttentionItem[]; nextOffset: number | null }

// AI Studio developer management, Phase 10a: a handover left on a task (20270415002800). Stored as a HANDOVER entry of the task's history;
// its details are these fields (an empty one is left out).
export interface AiStudioHandoverDetails {
  agent?: string; plan?: string; summary: string; done?: string; pending?: string; files?: string; decisions?: string; tests?: string; blockers?: string;
  nextStep: string; links?: string[];
}
export interface AiStudioHandoverSaved { id: string; duplicate: boolean }

// AI Studio developer management, Phase 10b: the knowledge base and learnings (20270415002900).
export type AiStudioKbCategory = 'PROJECT_DOCS' | 'ARCHITECTURE' | 'CODING_STANDARDS' | 'DATABASE' | 'SECURITY' | 'TESTING' | 'TROUBLESHOOTING'
  | 'KNOWN_ISSUES' | 'ADRS' | 'GUIDES' | 'RUNBOOKS' | 'LEARNINGS' | 'AGENT_INSTRUCTIONS';
export interface AiStudioKbLink {
  id: string; title: string; category: AiStudioKbCategory; url: string | null; repoPath: string | null; description: string | null;
  projectId: string | null; project: string | null; seeded: boolean; createdBy: string | null; updatedAt: string; canChange: boolean;
}
export interface AiStudioPage<T> { total: number; offset: number; items: T[]; nextOffset: number | null }
export interface AiStudioLearningSummary {
  id: string; title: string; projectId: string | null; project: string | null; taskId: string | null; taskKey: string | null; taskTitle: string | null;
  /** the first 300 characters in a list; all of it from GET /ai-studio/learnings/:id */
  problem: string; createdBy: string | null; createdAt: string; updatedAt: string; version: number; canChange: boolean;
}
export interface AiStudioLearning extends AiStudioLearningSummary {
  rootCause?: string; solution: string; files?: string; decisions?: string; lessons?: string; prevention?: string; tests?: string; limitations?: string;
}
export interface AiStudioKbSaved { id: string; created: boolean }
export interface AiStudioLearningSaved { id: string; duplicate: boolean; version?: number }
export interface AiStudioArchived { id: string; archived: boolean }

// ---------------------------------------------------------------------------
// Staff placement change (Managing Director / CEO): the result of staff_change_placement
// ---------------------------------------------------------------------------
export interface StaffPlacementResult {
  id: string;
  role: Role;
  departmentId: string | null;
  teamId: string | null;
  /** The Team Lead the person reports to now (Team Members only). */
  managerId: string | null;
  salesSubRole: SalesSubRole | null;
  defaultDashboard: string | null;
  /** Team Members of a former Team Lead moved to the successor (or left waiting for a Team Lead). */
  membersMoved: number;
  pendingReportsMoved: number;
}
/** The Sales job role of a Team Lead or Department Head after staff_set_job_role (changed: false when it was that already). */
export interface StaffJobRoleResult {
  id: string;
  jobRole: CrocReportJobRole | null;
  changed: boolean;
}

// ---------------------------------------------------------------------------
// Team Tasks: what the person who delegated a task can do with it (20270416000100)
// ---------------------------------------------------------------------------
export const TASK_NOTE_KINDS = ['COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED'] as const;
export type TaskNoteKind = (typeof TASK_NOTE_KINDS)[number];
export interface TaskActivityEntry {
  id: number;
  kind: TaskNoteKind | 'REOPENED' | 'DUE_DATE_CHANGED';
  at: string;
  actorId: string | null;
  actorName: string | null;
  note: string | null;
  /** REOPENED: fromStatus, fromProgress, toStatus, toProgress. DUE_DATE_CHANGED: from, to. */
  data: Record<string, unknown>;
}
/** The existing approval step on a task: a Team Member's daily report is approved or returned by their Team Lead. */
export interface TaskReportApproval {
  id: string; reportDate: string; progress: number; status: 'PENDING' | 'APPROVED' | 'RETURNED';
  reviewedByName: string | null; reviewedAt: string | null; reviewRemarks: string | null;
}
/** GET /work-tasks/:id/management: what the signed-in person may do with the task, its activity, and its daily-report approvals. */
export interface TaskManagement {
  canDirect: boolean; canComment: boolean; canRequestChanges: boolean; canReopen: boolean; canChangeDueDate: boolean;
  activity: TaskActivityEntry[];
  reports: TaskReportApproval[];
}
export interface TaskNoteResult { id: number; kind: TaskNoteKind; duplicate: boolean }
export interface TaskReopenResult { taskId: string; status: 'IN_PROGRESS'; progress: number }
export interface TaskDueDateResult { taskId: string; dueDate: string }

// ---- Meeting summaries to the Managing Director by WhatsApp (20270418000100) ----
export interface MeetingSummaryMdMessage {
  id: string;
  channel: 'WHATSAPP';
  status: 'PENDING' | 'PROCESSING' | 'DRY_RUN' | 'SENT' | 'RETRY' | 'FAILED' | 'SKIPPED';
  detail: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  meetingTitle: string;
  recipient: string;
}
export interface MeetingSummaryMdSettings {
  whatsappEnabled: boolean;
  templateName: string | null;
  templateLanguage: string;
  templateApproved: boolean;
  /** Where the messages go: the mobile number on the Managing Director's own profile. */
  mobile: string | null;
  recent: MeetingSummaryMdMessage[];
}

// ---------------------------------------------------------------------------
// Demo allocation and Business Associate availability (20270419000100)
// ---------------------------------------------------------------------------
export type AvailabilityKind = 'AVAILABLE' | 'BLOCKED' | 'BREAK' | 'MEETING';
export interface BaAvailabilityBlock {
  id: string;
  kind: AvailabilityKind;
  recurring: boolean;
  startsAt: string | null;
  endsAt: string | null;
  weekday: number | null;
  startTime: string | null;
  endTime: string | null;
  validFrom: string | null;
  validUntil: string | null;
  note: string | null;
  updatedAt: string;
}
export interface BaAvailability {
  baId: string;
  name: string;
  timezone: string;
  editable: boolean;
  from: string;
  to: string;
  defaultHours: boolean;
  weekly: { weekday: number; start: string; end: string }[];
  blocks: BaAvailabilityBlock[];
  demos: { id: string; startsAt: string; endsAt: string; status: string; title: string; client: string; contactId: string }[];
  meetings: { id: string; startsAt: string; endsAt: string; title: string }[];
  leave: { start: string; end: string }[];
  holidays: string[];
  demoMinutes: number[];
}
export interface DemoAllocation {
  demoId: string;
  recorded: boolean;
  at?: string;
  bookedFrom?: 'TELECALLER' | 'SALES_EXECUTIVE' | 'BUSINESS_ASSOCIATE' | 'OTHER';
  bookedBy?: string | null;
  businessAssociate: string | null;
  reason: string;
  candidateCount?: number;
  candidates?: { baId: string; name: string; free: boolean; chosen: boolean; languageRank: number; categoryDemos: number; weekLoad: number; upcoming: number }[] | null;
}
export type DemoLifecycle = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'FOLLOW_UP_REQUIRED' | 'CONVERTED' | 'NOT_INTERESTED' | 'RESCHEDULED' | 'CANCELLED' | 'CUSTOMER_DID_NOT_ATTEND';
export interface LeadOrigin { kind: 'TELECALLER' | 'FIELD_VISIT' | 'OTHER'; label: string; by: { id: string; name: string } | null }
export interface BaDemoBoardItem {
  id: string;
  contactId: string;
  leadId: string;
  startsAt: string;
  endsAt: string;
  status: 'SCHEDULED' | 'RESCHEDULED' | 'COMPLETED' | 'CANCELLED';
  lifecycle: DemoLifecycle;
  demoStatus: string | null;
  mode: 'ONLINE' | 'IN_PERSON';
  location: string | null;
  language: string | null;
  service: string | null;
  meetingLink: string | null;
  rescheduleCount: number;
  startedAt: string | null;
  endedAt: string | null;
  feedback: string | null;
  client: { name: string; company: string | null; phone: string | null; category: string | null; temperature: 'HOT' | 'WARM' | 'COLD' | null; callStatus: string | null;
            nextFollowUpAt: string | null; stage: string; language: string | null };
  requirements: string | null;
  origin: LeadOrigin;
  fieldVisit: { count: number; lastAt: string | null; lastOutcome: string | null; lastNotes: string | null } | null;
  crocodial: { calls: number; connected: number; talkSeconds: number; lastCallAt: string | null; externalStatus: string | null } | null;
  allocationReason: string | null;
}
export type BaDemoBoardFilter = 'ALL' | 'TELECALLER' | 'FIELD_VISIT' | 'TODAY' | 'UPCOMING' | 'COMPLETED' | 'PENDING' | 'RESCHEDULED' | 'CANCELLED' | 'CONVERTED' | 'HOT' | 'WARM' | 'COLD';
export interface BaDemoBoard {
  filter: BaDemoBoardFilter;
  page: number;
  pageSize: number;
  total: number;
  cards: { total: number; today: number; upcoming: number; completed: number; pending: number; rescheduled: number; cancelled: number; converted: number;
           telecaller: number; fieldVisit: number; hot: number; warm: number; cold: number };
  items: BaDemoBoardItem[];
}
export interface CrocCall { at: string; type: string | null; connected: boolean | null; seconds: number | null; by: string; byMe: boolean }
export interface BaContactCrocodial {
  linked: boolean;
  externalLeadId?: number;
  externalStatus?: string | null;
  lastSyncAt?: string | null;
  calls?: { total: number; connected: number; missed: number; talkSeconds: number; lastCallAt: string | null };
  callHistory?: CrocCall[];
  remarks?: { at: string; text: string; by: string }[];
  followups?: { scheduledAt: string | null; done: boolean | null; note: string | null }[];
}
export interface BaAssignedCalls {
  from: string;
  to: string;
  linkedClients: number;
  totals: { total: number; connected: number; missed: number; talkSeconds: number; mine: number; others: number };
  followupsDue: number;
  demos: { scheduled: number; completed: number; pending: number };
  total: number;
  page: number;
  pageSize: number;
  items: (CrocCall & { contactId: string; client: string })[];
}
export interface LeadDemoStatus {
  leadId: string;
  temperature: 'HOT' | 'WARM' | 'COLD' | null;
  demoStatus: string | null;
  stage?: string;
  businessAssociate: { id: string; name: string } | null;
  demo: (PipelineDemo & { lifecycle: DemoLifecycle; allocationReason: string | null }) | null;
}
export interface LeadDuplicate {
  duplicate: boolean;
  leadId?: string | null;
  name?: string;
  company?: string | null;
  canOpen?: boolean;
  stage?: string;
  source?: string | null;
  owner?: string | null;
  hasBusinessAssociate?: boolean;
}

// --- HR Recruiter: question bank (migration 20270424000100) -------------------------------------------------------------------------
export interface RecruiterQuestionSet {
  id: string; title: string; description: string | null; instructions: string | null;
  departmentId: string | null; department: string | null; durationMinutes: number; passPercent: number; questions: number;
  source: 'MANUAL' | 'EXCEL'; archived: boolean; createdAt: string; createdBy: string | null; timesUsed: number;
}

// --- HR Recruiter: how a portal test went (migration 20270424000300) -------------------------------------------------------------
export interface RecruiterAssessmentReview {
  attemptId: string; title: string; startedAt: string; submittedAt: string | null; score: number | null; passed: boolean | null;
  passPercent: number; questionCount: number;
  /** leave-full-screen / tab / window events, counted by the CRM (the limit submits the test) */
  warnings: number; events: { kind: 'LEFT_FULLSCREEN' | 'TAB_HIDDEN' | 'WINDOW_BLUR' | 'NO_FULLSCREEN' | 'BLOCKED_KEY'; at: string }[];
  /** how it ended: the candidate pressed Submit, the time ran out, or the warning limit submitted it; null while it is still running */
  submittedBy: 'MANUAL' | 'TIME_UP' | 'WARNINGS' | null;
  answers: { number: number; prompt: string; options: string[]; correct: number; chosen: number | null; isCorrect: boolean }[];
}

// ---------------------------------------------------------------------------
// Crocodial "Lead edited" events (migration 20270427000200)
// ---------------------------------------------------------------------------
/** An Admin account's link for Crocodial's "Lead edited" events. Never the key itself, only its last 4 characters. */
export interface CrocodialLeadEventsLink {
  connectionId: string;
  active: boolean;
  last4: string | null;
  createdAt: string | null;
  lastReceivedAt: string | null;
  receivedCount: number;
  lastEvent: string | null;
  /** an event is waiting for its read */
  pending: boolean;
  /** the connection may be synced now (switched on, linked to a rolled-out department) */
  syncable: boolean;
}
/** A new link: the key is in the answer this once (the database keeps only its hash). */
export interface CrocodialLeadEventsCreated extends CrocodialLeadEventsLink { key: string; path: string }

// ---------------------------------------------------------------------------
// HR: "Add Team Member" from a selected candidate (migration 20270501000200): what the Employee Requests form starts from
// (GET /hr/recruitment/careers/applications/:id/employee-prefill). Read only; HR staff only.
// ---------------------------------------------------------------------------
export interface CareerEmployeePrefill {
  applicationId: string;
  stage: string;
  fullName: string;
  email: string;
  contactNumber: string;
  /** The title of the position the candidate was selected for */
  designation: string | null;
  departmentId: string | null;
  department: string | null;
  /** The joining date of the candidate's offer (an accepted one first); null when there is no offer */
  joiningDate: string | null;
  offerStatus: string | null;
}

// ---------------------------------------------------------------------------
// Interview times, back and forth (migration 20270501000300): the candidate and HR propose one time at a time until one is agreed
// ---------------------------------------------------------------------------
export type InterviewProposalSide = 'CANDIDATE' | 'HR';
export type InterviewProposalStatus = 'PENDING' | 'ACCEPTED' | 'COUNTERED' | 'DECLINED' | 'WITHDRAWN' | 'CANCELLED';
export interface InterviewProposal {
  id: string;
  applicationId: string;
  /** Who proposed this time */
  side: InterviewProposalSide;
  startsAt: string;
  round: 'HR' | 'DEPARTMENT_HEAD' | 'MANAGEMENT';
  location: string | null;
  mode: 'IN_PERSON' | 'PHONE' | 'VIDEO' | 'OTHER' | null;
  note: string | null;
  status: InterviewProposalStatus;
  /** Why it was declined, countered or withdrawn */
  reason: string | null;
  respondedAt: string | null;
  /** The interview an accepted proposal became */
  interviewId: string | null;
  createdAt: string;
  /** The side that has to answer a waiting proposal; null once it is answered */
  awaiting: InterviewProposalSide | null;
}
/** GET /candidate/interview-proposals */
export interface CandidateInterviewProposals {
  /** The candidate's applications that are at the interview stage */
  applications: { applicationId: string; vacancy: string; stage: string; canPropose: boolean; awaiting: InterviewProposalSide | null }[];
  items: InterviewProposal[];
}
/** GET /recruiter/applications/:id/interview-proposals */
export interface RecruiterInterviewProposals { applicationId: string; stage: string; canPropose: boolean; items: InterviewProposal[] }
/** GET /recruiter/interview-requests: every proposal still waiting, for the applications this person may work on */
export interface InterviewRequest extends InterviewProposal { candidate: string; vacancy: string }
export interface RecruiterInterviewRequests { items: InterviewRequest[] }

// ---------------------------------------------------------------------------
// Task Reports > View Report (20270428000100): one employee's submitted daily reports (GET /work-reports/employee/:id/daily-reports)
// ---------------------------------------------------------------------------
export interface EmployeeDailyReport {
  id: string;
  /** The day the report is for (YYYY-MM-DD) */
  reportDate: string;
  title: string;
  status: string;
  revision: number;
  /** The three written fields; null when the employee left one empty */
  workCompleted: string | null;
  workPending: string | null;
  additionalNote: string | null;
  /** When the report was first submitted (an edit and resubmission keeps it) */
  submittedAt: string | null;
  lastEditedAt: string | null;
  editCount: number;
  /** How many assigned tasks the report links (0: written without an assigned task) */
  assignedTaskCount: number;
}
export interface EmployeeDailyReports {
  employee: { id: string; name: string; designation: string | null; department: string | null; team: string | null; level: 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'MEMBER' };
  from: string | null;
  to: string | null;
  offset: number;
  limit: number;
  /** A next page exists */
  hasMore: boolean;
  reports: EmployeeDailyReport[];
}

// ---------------------------------------------------------------------------
// Demo WhatsApp (migration 20270430000200; docs/DEMO_WHATSAPP.md): the client gets the demo's date, time, Business Associate and Meet link
// ---------------------------------------------------------------------------
export type DemoWhatsAppStatus = 'PENDING' | 'PROCESSING' | 'DRY_RUN' | 'ACCEPTED' | 'DELIVERED' | 'READ' | 'RETRY' | 'FAILED' | 'SKIPPED' | 'SUPERSEDED';
export interface DemoWhatsAppTemplate { templateName: string | null; templateLanguage: string; templateApproved: boolean }
export interface DemoWhatsAppSettings {
  enabled: boolean;
  booked: DemoWhatsAppTemplate;
  rescheduled: DemoWhatsAppTemplate;
  cancelled: DemoWhatsAppTemplate;
  updatedAt: string | null;
  updatedBy: string | null;
  counts: { queued: number; sent: number; failed: number; skipped: number; dryRun: number };
  /** What the SERVER does with a message right now (its configuration, not these switches). */
  delivery?: { mode: 'off' | 'dry_run' | 'live'; ready: boolean; note: string };
}
export interface DemoWhatsAppMessage {
  id: string; intent: 'ANNOUNCE' | 'CANCEL'; kind: 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | null; status: DemoWhatsAppStatus;
  /** masked: +91XXXXXX1234 */
  recipient: string | null; startsAt: string; attempts: number; detail: string | null; nextAttemptAt: string | null;
  acceptedAt: string | null; deliveredAt: string | null; failedAt: string | null; createdAt: string; updatedAt: string;
  /** the caller may use "Send again" (the presenting Business Associate or their manager, on a failed, skipped or test-run message) */
  canRetry?: boolean;
}
/** A demo's messages to the client. The e-mail is independent of WhatsApp: NOT_AVAILABLE when the client has no address (never "failed"). */
export interface DemoMessageStatus {
  whatsapp: DemoWhatsAppMessage | null;
  email: { status: 'NOT_AVAILABLE' | 'NONE' | 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED'; kind?: string; at?: string };
}

// ---------------------------------------------------------------------------
// Support allocation: the Super Admin's Sales-to-Support mapping screen (migration 20270501000500; docs/SUPPORT_ALLOCATION.md)
// ---------------------------------------------------------------------------
/** One version of a Sales department's mapping. supportDepartmentId null = "no mapping": its own department serves its customers. */
export interface SupportMappingVersion {
  mappingId: string;
  version: number;
  supportDepartmentId: string | null;
  supportDepartmentName: string | null;
  effectiveFrom: string;
  reason: string;
  setBy: string | null;
  setAt: string;
  /** Only in the history: false while the change waits for its start date. */
  started?: boolean;
}
export interface SupportStaffing {
  departmentHead: string | null;
  departmentHeads: number;
  teamLeads: number;
  teamMembers: number;
  consultants: number;
}
export interface SupportMappingSalesDepartment {
  id: string;
  name: string;
  slug: string;
  current: SupportMappingVersion | null;
  pending: SupportMappingVersion | null;
  history: SupportMappingVersion[];
  routedAway: number;
  servedByItself: number;
}
export interface SupportMappingSupportDepartment {
  id: string;
  name: string;
  slug: string;
  staffing: SupportStaffing;
  servedFromOthers: number;
}
export interface SupportMappingOverview {
  asOf: string;
  salesDepartments: SupportMappingSalesDepartment[];
  supportDepartments: SupportMappingSupportDepartment[];
}
export interface SupportMappingPreview {
  salesDepartment: { id: string; name: string };
  servingNow: { id: string; name: string; own: boolean };
  servingAfter: { id: string; name: string; own: boolean };
  effectiveFrom: string;
  unchanged: boolean;
  pendingChangeReplaced: boolean;
  existingCustomersKept: number;
  staffing: SupportStaffing;
  receivesVia: 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'NOBODY';
  problems: string[];
  warnings: string[];
  canSave: boolean;
}
export interface SupportMappingSaved {
  unchanged: boolean;
  cancelledPending: number;
  overview: SupportMappingOverview;
}

// ---- Crocodial activity reports (migration 20270502000100) ----
// An Operations Head / Department Head exports the Crocodial activity of the people under them as a PDF and sends it to HR; HR reads it in its own
// dashboard. One database function builds the report (CrocReport) for the screen, the PDF and the saved copy, so they show the same figures.
export type CrocReportDivision = 'SALES' | 'SUPPORT';
export type CrocReportDesignationFilter = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
/** What the caller may open: `submit` (prepare, export and send), `read` (HR's Crocodial Activity inbox; `scope` ALL = every department). */
export interface CrocReportAccess { submit: boolean; read: boolean; scope: 'ALL' | 'DEPARTMENT' | null }
export interface CrocReportOptions {
  departments: { id: string; name: string; divisions: CrocReportDivision[] }[];
  employees: { id: string; name: string; designation: string; role: CrocReportDesignationFilter; departmentId: string; division: CrocReportDivision }[];
}
export interface CrocReportCalls {
  made: number; connected: number; notConnected: number;
  /** outgoing calls whose connection Crocodial left empty: in neither column, never counted as failed */
  unknownStatus: number;
  connectRate: number | null; talkSeconds: number; uniqueNumbers: number; incoming: number; missed: number;
  /** different CRM customers (Crocodial leads linked to a customer) the person called or took a call from (20270603000100; absent before it: N/A, never 0) */
  customersApproached?: number | null;
}
export interface CrocReportFollowups { scheduled: number; completed: number; pending: number; overdue: number; completionRate: number | null }
/** The operational Sales job role (20270602000100), kept apart from the hierarchy designation (Department Head / Team Lead / Team Member). */
export type CrocReportJobRole = 'TELECALLER' | 'BUSINESS_ASSOCIATE' | 'SALES_EXECUTIVE';
export interface CrocReportPerson {
  profileId: string; name: string; role: CrocReportDesignationFilter; designation: string; roleDetail: string | null; teamName: string | null; timezone: string;
  /** the Sales job role; null for Support people and for a Team Lead / Department Head who has none (older databases do not send it) */
  jobRole?: CrocReportJobRole | null;
  departmentId: string; departmentName: string; division: CrocReportDivision;
  /** false: Crocodial data has not been read for this person yet: no figures (never zeros) */
  available: boolean; stale: boolean; lastSyncAt: string | null;
  /** the time of the person's latest call of any kind in the period (HR's "activity date"); null when there was none */
  lastActivityAt?: string | null;
  calls: CrocReportCalls | null; followups: CrocReportFollowups | null;
}
export interface CrocReportTotals {
  made: number; connected: number; notConnected: number; unknownStatus: number; connectRate: number | null; talkSeconds: number; uniqueNumbers: number;
  incoming: number; missed: number; followupsScheduled: number; followupsCompleted: number; followupsPending: number; followupsOverdue: number;
  /** each CRM customer once across the section's people (20270603000100; absent before it) */
  customersApproached?: number | null;
}
/** One department and one side. Sales and Support are never added together. */
export interface CrocReportSection {
  departmentId: string; departmentName: string; division: CrocReportDivision;
  connectedEmployees: number; unavailable: number; anyStale: boolean;
  /** the oldest complete read among the people whose data is available */
  lastSyncAt: string | null; timezone: string | null; timezoneMixed: boolean;
  dataHash: string; totals: CrocReportTotals; people: CrocReportPerson[];
  /** the same report (same filters and figures) this person already sent to HR */
  alreadySent: { id: string; sentAt: string } | null;
}
export interface CrocReport {
  from: string; to: string; timezone: string; generatedAt: string;
  filters: { departmentId: string | null; division: CrocReportDivision | null; designation: CrocReportDesignationFilter | null; profileId: string | null; jobRole?: CrocReportJobRole | null };
  caller: { id: string; name: string; designation: 'OH' | 'DH' | 'HR'; designationName: string };
  hasData: boolean; sections: CrocReportSection[];
}
/** A submitted report as the lists show it (the saved figures and the file stay on the server). */
export interface CrocSubmittedReport {
  id: string; departmentId: string; department: string; division: CrocReportDivision; periodStart: string; periodEnd: string; periodPreset: string | null;
  designationFilter: CrocReportDesignationFilter | null; employeeFilterId: string | null; employeeFilterName: string | null;
  submittedById: string | null; submittedBy: string; submittedDesignation: 'OH' | 'DH'; submittedAt: string;
  lastSyncAt: string | null; fileName: string; fileSize: number;
  summary: { totals: CrocReportTotals; employees: number; unavailable: number };
}
export interface CrocSubmittedReportPage { total: number; page: number; pageSize: number; items: CrocSubmittedReport[] }
export interface CrocReportFilterChoices { departments: { id: string; name: string }[]; submitters: { id: string; name: string }[] }
export interface CrocReportSubmitResult {
  sent: CrocSubmittedReport[];
  /** sections not sent: already sent unchanged, or nobody's data has been read yet */
  skipped: { departmentName: string; division: CrocReportDivision; reason: 'ALREADY_SENT' | 'NO_DATA'; sentAt?: string }[];
  failed: { departmentName: string; division: CrocReportDivision; message: string }[];
  notified: number;
}
/** A PDF as the API returns it: base64 inside the usual JSON answer. */
export interface CrocReportFile { fileName: string; contentBase64: string }

// ---------------------------------------------------------------------------
// Employee transfer between departments (Super Admin; migration 20270503000250)
// ---------------------------------------------------------------------------
export type EmployeeTransferStatus = 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'REJECTED';
export interface EmployeeTransferPerson { id: string; name: string }
export interface EmployeeTransferRow {
  id: string;
  /** The first 8 characters of the account id: the CRM keeps no separate employee number. */
  employeeId: string;
  name: string;
  email: string;
  role: Role;
  status: string;
  isCeo: boolean;
  departmentId: string;
  department: string;
  teamId: string | null;
  team: string | null;
  division: 'SALES' | 'SUPPORT' | null;
  ceo: EmployeeTransferPerson | null;
  departmentHead: EmployeeTransferPerson | null;
  teamLead: EmployeeTransferPerson | null;
  canTransfer: boolean;
  pendingTransfer: boolean;
}
export interface EmployeeTransferList { items: EmployeeTransferRow[]; total: number; page: number; pageSize: number }
export interface EmployeeTransferDestinationTeam {
  id: string;
  name: string;
  division: 'SALES' | 'SUPPORT' | 'GENERAL';
  ceo: EmployeeTransferPerson | null;
  leads: EmployeeTransferPerson[];
}
export interface EmployeeTransferDestinations {
  departments: {
    id: string;
    name: string;
    ceoSales: EmployeeTransferPerson | null;
    ceoSupport: EmployeeTransferPerson | null;
    ceo: EmployeeTransferPerson | null;
    teams: EmployeeTransferDestinationTeam[];
  }[];
}
export interface EmployeeTransferImpact {
  employee: { id: string; name: string; role: Role; status: string };
  customersOwned: number;
  customersAsMember: number;
  customersAsLead: number;
  customersAsVerifier: number;
  openTickets: number;
  openTasks: number;
  directReports: number;
  reportsToReview: number;
  conversations: number;
  /** Customers and tickets block the transfer: reassign them first (nothing moves with the person). */
  blocksTransfer: boolean;
}
export interface EmployeeTransferSide {
  ceo: EmployeeTransferPerson | null;
  departmentId: string | null;
  department: string | null;
  role: Role | null;
  teamId: string | null;
  team: string | null;
  division: 'SALES' | 'SUPPORT' | null;
  departmentHead: EmployeeTransferPerson | null;
  teamLead: EmployeeTransferPerson | null;
  salesRole: string | null;
  headDivision?: 'SALES' | 'SUPPORT' | null;
}
export interface EmployeeTransferPlan {
  ok: boolean;
  errors: string[];
  warnings: string[];
  blockers: { kind: string; count: number; message: string }[];
  impact: Omit<EmployeeTransferImpact, 'employee' | 'blocksTransfer'>;
  effectiveDate: string;
  /** The effective date is today: the transfer is applied at once. A later date is saved as Pending. */
  applyNow: boolean;
  employee: { id: string; name: string; email: string; status: string };
  from: EmployeeTransferSide;
  to: EmployeeTransferSide;
}
export interface EmployeeTransferResult {
  id: string;
  status: EmployeeTransferStatus;
  profileId: string;
  effectiveDate?: string;
  departmentId?: string | null;
  teamId?: string | null;
  role?: Role;
}
export interface EmployeeTransferHistoryItem {
  id: string;
  profileId: string | null;
  employeeName: string;
  employeeEmail: string;
  status: EmployeeTransferStatus;
  fromCeo: EmployeeTransferPerson | null;
  toCeo: EmployeeTransferPerson | null;
  fromDepartment: string | null;
  toDepartment: string | null;
  fromRole: string | null;
  toRole: string;
  fromTeam: string | null;
  toTeam: string | null;
  fromTeamLead: EmployeeTransferPerson | null;
  toTeamLead: EmployeeTransferPerson | null;
  reason: string;
  remarks: string | null;
  effectiveDate: string;
  initiatedBy: EmployeeTransferPerson | null;
  initiatedAt: string;
  decidedBy: EmployeeTransferPerson | null;
  decidedAt: string | null;
  statusReason: string | null;
  accessRevoked: { departmentId: string; division: string }[] | null;
}
export interface EmployeeTransferHistoryList { items: EmployeeTransferHistoryItem[]; total: number; page: number; pageSize: number }

// ---- Employee transfer, part 3: Reassign work (migration 20270504000200; docs/EMPLOYEE_TRANSFER.md) ----
export interface EmployeeReassignWorkItem { id: string; label: string }
export interface EmployeeReassignWorkCounts {
  customersOwned: number;
  customersAsMember: number;
  customersAsLead: number;
  customersAsVerifier: number;
  openTickets: number;
}
export interface EmployeeReassignWorkImpact {
  employee: { id: string; name: string; role: Role; status: string; department: string | null; team: string | null };
  counts: EmployeeReassignWorkCounts;
  /** The first 100 of each kind, by name. */
  items: Record<keyof EmployeeReassignWorkCounts, EmployeeReassignWorkItem[]>;
  /** Items of this person already waiting in the Reassignment Required queue. */
  waitingInQueue: number;
  /** Active colleagues who could take the work (the offboarding candidates): never chosen automatically. */
  candidates: { id: string; name: string; role: string }[];
  /** Only an active employee's work is reassigned here. */
  canReassign: boolean;
}
export interface EmployeeReassignWorkResult {
  moved: { owner: number; member: number; lead: number; verifier: number; tickets: number };
  /** Items waiting in the queue: nothing was chosen for them, or the colleague could not take them. They stay with the person until a manager resolves them. */
  queued: number;
  remaining: EmployeeReassignWorkCounts;
  /** The person still holds work, so a transfer is still blocked. */
  stillBlocks: boolean;
}

// Talent pool (migration 20270504000100): candidates who asked to be e-mailed when a matching role opens
// ---------------------------------------------------------------------------
export type TalentJobType = 'FULL_TIME' | 'INTERNSHIP' | 'ANY';
/** Kinds of work a candidate picks (up to 3; migration 20270509000200). Same list as TALENT_KINDS in validation.ts and in the database. */
export type TalentKind = 'SALES' | 'MARKETING' | 'TECH' | 'SUPPORT' | 'DESIGN' | 'ACCOUNTS' | 'HR' | 'OTHER';
/** GET/POST /candidate/talent-pool: the candidate's own choice (kinds is missing from a database that has not run the kinds migration yet) */
export interface TalentPoolChoice { member: boolean; joinedAt: string | null; interests: string; hobbies: string; jobType: TalentJobType; kinds?: TalentKind[] }
/** One member as HR sees them (no phone or e-mail in the list) */
export interface TalentPoolMember {
  id: string; name: string; city: string; education: string; experience: string; skills: string;
  /** used for matching */
  interests: string;
  /** for HR to read only: never used for matching */
  hobbies: string;
  jobType: TalentJobType; joinedAt: string;
  /** the kinds of work the member chose (empty: not chosen); missing from a database that has not run migration 20270509000200 */
  kinds?: TalentKind[];
  /** the newest ready resume; open it with GET /recruiter/talent-pool/resumes/:id/url */
  resumeId: string | null;
  /** new-role e-mails sent so far */
  alerts: number;
}
/** GET /recruiter/talent-pool */
export interface RecruiterTalentPool {
  items: TalentPoolMember[]; total: number; page: number;
  /** members per kind of work among the search's results (NONE: not chosen); missing before migration 20270509000200 */
  kindCounts?: Record<TalentKind | 'NONE', number>;
}

// Business partner requests from the careers website (migration 20270608000200)
// ---------------------------------------------------------------------------
export type PartnerRequestStatus = 'NEW' | 'CALLED' | 'AGREED' | 'CLOSED';
export interface PartnerRequest {
  id: string; name: string; /** ten digits */ mobile: string; email: string | null; city: string;
  who: 'AGENCY' | 'BUSINESS_OWNER' | 'NETWORK' | 'OTHER' | null; way: 'REFER' | 'SELL_SETUP' | 'NOT_SURE' | null;
  status: PartnerRequestStatus; note: string; createdAt: string; handledAt: string | null; handledBy: string | null;
  /** only in the answer to an update: the status is a new one */ changed?: boolean;
}
/** GET /recruiter/partner-requests */
export interface PartnerRequestPage { items: PartnerRequest[]; total: number; page: number; counts: Record<PartnerRequestStatus, number> }

// Developers > Bugs board, and the bug report sent to HR (20270504000100)
// ---------------------------------------------------------------------------
export interface BugBoardItem {
  id: string; reference: string; title: string; description: string; reporterName: string; assigneeId: string | null;
  /** the primary contact, otherwise the developers who worked on it */
  assignedTo: string | null; priority: DevIssuePriority; status: DevBugStatus; createdAt: string; updatedAt: string;
  /** the Team Lead may delete any bug; a developer the bugs they reported (the database checks again) */
  canDelete: boolean;
}
export interface BugBoardCounts { total: number; pending: number; inProgress: number; resolved: number }
export interface BugBoard { isLead: boolean; items: BugBoardItem[]; counts: BugBoardCounts; dataHash: string; generatedAt: string; generatedBy: { id: string; name: string } }
export interface BugReportAccess { send: boolean; read: boolean }
/** a report as the lists show it (the saved copy and the file stay on the server) */
export interface BugReportRecord {
  id: string; reportName: string; sentById: string | null; sentBy: string; sentAt: string;
  totalBugs: number; pendingBugs: number; inProgressBugs: number; resolvedBugs: number; fileName: string; fileSize: number;
}
export interface BugReportPage { total: number; page: number; pageSize: number; items: BugReportRecord[] }
export interface BugReportSendResult { report: BugReportRecord; repeated: boolean; notified?: number }
/** A PDF as the API returns it: base64 inside the usual JSON answer. */
export interface BugReportFile { fileName: string; contentBase64: string }

// ---- Crocodial Activity: HR's direct access (migration 20270503000100) ----
// HR reads the activity of the people in its scope straight from the synchronised data (no report is sent): the same CrocReport, one employee's call log.
export interface CrocHrCall {
  callAt: string; type: string;
  /** true / false as Crocodial marked it; null: Crocodial left it empty (shown as "unknown", never as failed) */
  connected: boolean | null;
  durationSeconds: number | null; contactName: string | null;
  /** masked to its last four digits, as on every Crocodial screen */
  phone: string | null; leadStatus: string | null;
}
export interface CrocHrFollowup { scheduledAt: string; done: boolean; note: string | null; leadName: string | null; overdue: boolean }
export interface CrocHrEmployeeActivity {
  person: CrocReportPerson; from: string; to: string; timezone: string; generatedAt: string; caller: CrocReport['caller'];
  /** the calls of the period, newest first; `total` is exact, `items` is the page asked for */
  calls: { total: number; offset: number; limit: number; items: CrocHrCall[] };
  followups: { total: number; items: CrocHrFollowup[] };
}
/**
 * One employee's activity for each day of a period (HR's Weekly view): one consolidated card per date, no individual calls. `person` carries the figures of the
 * whole period (counted over the period, not added up from the days: the connection % and the unique numbers would be wrong that way).
 */
export interface CrocHrEmployeeDay { date: string; calls: CrocReportCalls | null; followups: CrocReportFollowups | null }
export interface CrocHrEmployeeByDay {
  person: CrocReportPerson; from: string; to: string; timezone: string; generatedAt: string; caller: CrocReport['caller'];
  days: CrocHrEmployeeDay[];
}
export interface CrocHrOptions { departments: { id: string; name: string; divisions: CrocReportDivision[] }[] }

// ---------------------------------------------------------------------------
// Inventory quotation cart and web proposals (migration 20270520000100, docs/QUOTATION_CART_AND_PROPOSALS.md)
// ---------------------------------------------------------------------------
export type CatalogCategory = 'AUTOMATION' | 'CHANNEL' | 'RECHARGE' | 'ADDON';
export type CatalogPlan = 'MONTHLY' | 'SEMI_ANNUAL' | 'ANNUAL' | 'ONE_TIME' | 'PER_TEMPLATE' | 'QUANTITY' | 'RECHARGE';
export interface CatalogPackage {
  packageId: string;
  category: CatalogCategory;
  serviceName: string;
  serviceCode: string | null;
  plan: CatalogPlan;
  planLabel: string | null;
  unitLabel: string | null;
  description: string | null;
  /** null: no confirmed price (needs authorised pricing confirmation). */
  price: number | null;
  gstRate: number;
  maxDiscountPct: number | null;
  rechargeTier: string | null;
  messageType: string | null;
  ratePerMessage: number | null;
  /** false: a pricing policy row (the recharge floor), shown but never sold. */
  purchasable: boolean;
  policyNote: string | null;
  isActive: boolean;
  priceConfirmed: boolean;
  priceConfirmedAt: string | null;
}
export interface CatalogList { canManage: boolean; items: CatalogPackage[] }
/** One change of what a package costs or whether it is sold (20270711000100). `before` is null when the package was added. */
export interface CatalogPriceTerms { price: number | null; gstRate: number; maxDiscountPct: number | null; isActive: boolean }
export interface CatalogPackageChange { at: string; by: string | null; before: CatalogPriceTerms | null; after: CatalogPriceTerms; reason: string | null }
export interface CatalogImportResult { added: number; updated: number; total: number }

export type ProposalInsightSection = 'strengths' | 'weaknesses' | 'opportunities' | 'competitors' | 'recommendations' | 'requirements';
export interface ProposalInsights {
  overview?: string; strengths?: string[]; opportunities?: string[]; competitors?: string[];
  // (20270521000100) verified weaknesses, recommended services, the client's extra requirements, and the sections kept out of the proposal
  weaknesses?: string[]; recommendations?: string[]; requirements?: string[]; hidden?: ProposalInsightSection[];
}
export interface ProposalTheme {
  preset: string;
  primary: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
  muted: string;
  font: 'sans' | 'serif';
  mood?: string | null;
}
/** Draft, Published, Sent, Viewed, Accepted, Changes requested, Expired: the one word the list shows. */
export type ProposalState = 'DRAFT' | 'PUBLISHED' | 'SENT' | 'VIEWED' | 'ACCEPTED' | 'CHANGES_REQUESTED' | 'EXPIRED' | 'DELIVERY_FAILED';
export type ProposalResponse = 'NONE' | 'ACCEPTED' | 'CHANGES_REQUESTED';
export interface ProposalWhatsApp { status: string; detail: string | null; attempts: number; recipient: string | null; version: number; updatedAt: string }
export interface ProposalSummary {
  id: string;
  quotationNo: string;
  quotationId: string;
  publishedQuotationId: string | null;
  customerId: string | null;
  contactId: string | null;
  token: string;
  version: number;
  insights: ProposalInsights;
  insightsApproved: boolean;
  insightsApprovedAt: string | null;
  theme: ProposalTheme | null;
  themeSource: 'AI' | 'PRESET' | null;
  lifecycle: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
  firstPublishedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  sentAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  response: ProposalResponse;
  responseVersion: number | null;
  responseNote: string | null;
  responseAt: string | null;
  state: ProposalState;
  client: { name: string; company: string | null; city: string | null; businessCategory: string | null } | null;
  total: number | null;
  whatsapp: ProposalWhatsApp | null;
  isMine: boolean;
  updatedAt: string;
}
export interface ProposalDetail extends ProposalSummary {
  versions: { version: number; quotationId: string; revision: number; total: number; publishedAt: string; expiresAt: string }[];
  responses: { kind: 'ACCEPTED' | 'CHANGES_REQUESTED'; version: number; name: string | null; note: string | null; at: string }[];
  snapshot: PublicProposal | null;
  /** What publishing now would show (the current revision, insights and theme). */
  preview: PublicProposal | null;
}
export interface ProposalList { total: number; items: ProposalSummary[] }
export interface ProposalWhatsAppRequest { id: string; status: string; detail: string | null; recipient: string | null; version: number; attempts: number; delivery: { mode: string; ready: boolean; note: string } }
/** What the client's page shows (no CRM login): approved facts only. */
export interface PublicProposal {
  version: number;
  quotationNo: string;
  revision: number;
  /** the quotation date (migration 20270526000100; absent in versions published before it) */
  quotationDate?: string | null;
  business: { name: string; contactName: string | null; category: string | null; city: string | null };
  theme: ProposalTheme | null;
  insights: ProposalInsights;
  solutions: { name: string; plan: string | null; category: CatalogCategory | null; benefit: string | null }[];
  investment: {
    // packageId / ratePerMessage / messages: only in versions published before 20270521000100 (never shown to the client)
    lines: { name: string; packageId?: string | null; plan: string | null; quantity: number; unitPrice: number; discountPct: number; discount: number; gst: number; total: number;
      messageType: string | null; ratePerMessage?: number | null; messages?: number | null }[];
    subtotal: number; discountTotal: number; taxTotal: number; total: number; gstApplicable: boolean;
  };
  validUntil: string | null;
  expiresAt: string;
  paymentTerms: string | null;
  timeline: string | null;
  associate: { name: string | null; phone: string | null; email: string | null } | null;
  /** research problems with the recommended Amuwa service (20270528000100; absent before it): included, or an approved package to add */
  offers?: ProposalOffer[];
  /** the Business Associate's offer while it lasts (20270604000300; absent before it, null after its deadline): which quotation lines take it, in order */
  offer?: { pct: number; until: string; lines: boolean[] } | null;
  /** the price agreed for this version (20270607000200): a counteroffer or an accepted request; it replaces the offer. `addons` are included in it */
  negotiated?: { total: number; was: number; saving: number; taxable: number; tax: number; kind: 'COUNTER' | 'ACCEPT'; addons: { service: string; plan: string | null; price: number; gst: number }[] } | null;
  negotiation?: PublicNegotiation | null;
  expired: false;
  response: ProposalResponse;
  respondedAt: string | null;
}
export interface ProposalOffer {
  key: number;
  challenge: string;
  benefit: string | null;
  service: string | null;
  included: boolean;
  plan: string | null;
  description: string | null;
  price: number | null;
  gstRate: number | null;
  /** 20270602000100 (absent before it: an offer then always has a price): PRICED can be added; REQUEST_PRICE the client asks for the price;
   *  NO_PRODUCT the research problem has no Amuwa product yet */
  status?: ProposalOfferStatus;
  /** 20270604000300: the live offer applies to this service when it is added */
  offerEligible?: boolean;
}
/** The offer the Business Associate sets on a proposal (20270604000300). */
export interface ProposalOfferSettings { pct: number | null; until: string | null; active: boolean; expiresAt: string | null; eligibleLines: number; lines: number; maxPct: number | null }
// ---- Recommended services the Business Associate prices (migration 20270602000100) ----
export type ProposalOfferStatus = 'PRICED' | 'REQUEST_PRICE' | 'NO_PRODUCT';
/** One recommendation on the Business Associate's list: the research problem (or catalogue reason), the service and its price state. */
export interface ProposalRecommendation {
  ref: string;
  source: 'RESEARCH' | 'CATALOGUE';
  challenge: string;
  benefit: string | null;
  service: string | null;
  plan: string | null;
  description: string | null;
  /** PACKAGE = a catalogue package; SERVICE = the service itself (crm_services); NONE = nothing Amuwa sells for it */
  product: 'PACKAGE' | 'SERVICE' | 'NONE';
  standardPrice: number | null;
  gstRate: number;
  include: boolean;
  requestPrice: boolean;
  associatePrice: number | null;
  /** the price the client would see (null: Request Price) */
  price: number | null;
  status: ProposalOfferStatus;
  priceSource: 'STANDARD' | 'ASSOCIATE' | null;
}
export interface PublicProposalExpired {
  expired: true;
  expiresAt: string;
  business: PublicProposal['business'] | null;
  theme: ProposalTheme | null;
  associate: PublicProposal['associate'];
}
export interface PublicProposalAnswer { response: ProposalResponse; version: number; respondedAt: string; negotiation?: PublicNegotiation | null }
// ---- Negotiations (migration 20270607000200) ----
export type NegotiationStatus = 'NEW_REQUEST' | 'UNDER_REVIEW' | 'COUNTER_SENT' | 'ACCEPTED' | 'DECLINED';
export interface NegotiationMessage {
  seq: number; side: 'CLIENT' | 'ASSOCIATE'; kind: 'REQUEST' | 'MESSAGE' | 'COUNTER' | 'ACCEPT' | 'DECLINE' | 'REVISION' | 'CLIENT_ACCEPT';
  amount: number | null; body: string | null; version: number; at: string; author: string | null;
}
/** The conversation as the client sees it. */
export interface PublicNegotiation { status: NegotiationStatus; closed: boolean; expectedAmount: number | null; agreedAmount: number | null; messages: NegotiationMessage[] }
export interface Negotiation {
  id: string; proposalId: string; quotationId: string | null; quotationNo: string; version: number; token: string;
  status: NegotiationStatus;
  /** the client accepted the proposal */
  closed: boolean; expired: boolean; expiresAt: string;
  expectedAmount: number | null; agreedAmount: number | null; message: string | null;
  addons: { service: string; plan: string | null; price: number; gst: number }[];
  client: { name: string; company: string | null; phone: string | null } | null;
  requestedAt: string; updatedAt: string; isMine: boolean; lastSeq: number;
  /** the quotation; with the services the client added (`quoted`); what the client can pay today; the lowest total the approved limits allow */
  quotationTotal: number; quoted: number; payable: number; lowest: number;
  offerPct: number | null; offerUntil: string | null; negotiated: number | null;
}
export interface NegotiationDetail extends Negotiation {
  messages: NegotiationMessage[];
  items: { name: string; plan: string | null; quantity: number; unitPrice: number; discountPct: number; total: number }[];
  versions: { version: number; revision: number; total: number; agreed: boolean; publishedAt: string }[];
  whatsapp: { status: string; detail: string | null; recipient: string | null; updatedAt: string } | null;
}
export interface NegotiationList { total: number; pending: number; items: Negotiation[] }
import type { PerfDesignation } from './performanceMetrics.js';
// ---- Employee Performance reports (migration 20270507000100) ----
export interface PerfEmployee {
  profileId: string; name: string; designation: PerfDesignation; departmentId: string; departmentName: string; teamName: string | null;
  /** 20270526000100: the designation the CRM records, when the report shows the person as another job role HR chose (null: none recorded) */
  assignedDesignation?: PerfDesignation | null;
  /** key > number; null = not available (never zero); the keys of shared/performanceMetrics.ts */
  metrics: Record<string, number | null>;
}
export interface PerfSection {
  departmentId: string; departmentName: string; designation: PerfDesignation; employeeCount: number; employees: PerfEmployee[];
  /** the people added up; a key is null when nobody's figure was available; `unavailable` says how many people had none */
  totals: Record<string, number | null>; unavailable: Record<string, number>;
}
/**
 * One employee's performance date by date (HR's Weekly report): the metrics of the employee's JOB ROLE for each day, and the whole period's figures read in one go
 * (not added up from the days: a lead, shop or proposal seen on two days is one in the period). Built from the same database function as PerfReport.
 */
export interface PerfDaily {
  from: string; to: string; timezone: string; generatedAt: string; caller: { id: string; name: string };
  hasData: boolean; missingRole?: boolean;
  employee: PerfEmployee | null;
  days: { date: string; metrics: Record<string, number | null> }[];
}
export interface PerfReport {
  from: string; to: string; timezone: string; generatedAt: string;
  filters: { departmentId: string | null; designation: PerfDesignation | null; profileId: string | null };
  caller: { id: string; name: string }; hasData: boolean; sections: PerfSection[];
  /** 20270526000100: the chosen employee has no designation and no job role was chosen to report them as */
  missingRole?: boolean;
  /** per department: proposals and money counted ONCE even when credited to both a Business Associate and a Sales Executive */
  departments: { departmentId: string; departmentName: string; once: { proposalsSent: number; amountProposed: number; amountReceived: number } }[];
  /** the Business Associates' demo meetings (20270608000100): absent before that migration, null when they could not be read */
  demoMeetings?: PerfDemoMeetings | null;
  /** set when the report was narrowed to one team (the team-wise PDF) */
  teamName?: string;
}
export interface PerfOptions {
  departments: { id: string; name: string }[];
  /** the team: absent before migration 20270610000100. 20270526000100 lists every person HR may see: their department and designation may be missing (null) */
  employees: { id: string; name: string; departmentId: string | null; departmentName?: string | null; designation: PerfDesignation | null; teamId?: string | null; teamName?: string | null }[];
}

// ---- HR: Sync All Employee Data and Daily Reports (migration 20270509000100) ----
export type HrSyncEmployeeState = CrocodialRefreshState | 'NOT_SYNCED';
/** The result of HR's "Sync All Employee Data": the request (scope HR) and, per connected employee, how their read went. */
export interface HrSyncStatus extends CrocodialRefreshRequest {
  employees: { profileId: string; name: string; departmentName: string | null; state: HrSyncEmployeeState; lastSyncAt: string | null }[];
}
export type HrDailyReportLevel = 'DEPARTMENT_HEAD' | 'TEAM_LEAD' | 'MEMBER';
export interface HrDailyReportRow {
  id: string; employeeId: string | null; employeeName: string; designation: string; level: HrDailyReportLevel; departmentName: string | null; teamName: string | null;
  reportDate: string; status: string; submittedAt: string | null;
  workCompleted: string | null; workPending: string | null; additionalNote: string | null;
}
export interface HrDailyReportsPage {
  division: 'SALES' | 'SUPPORT'; from: string; to: string; offset: number; limit: number; hasMore: boolean;
  /** the departments of this side HR may pick (20270510000100; absent before that migration is run) */
  departments?: { id: string; name: string }[];
  people: { id: string; name: string; designation: HrDailyReportLevel; departmentName: string | null }[];
  reports: HrDailyReportRow[];
}

// ---- Sales Automation API: the Managing Director's integrations (migration 20270518000100; docs/SALES_AUTOMATION_API.md) ----
export interface SalesAutomationIntegration {
  id: string;
  name: string;
  status: 'ACTIVE' | 'DISABLED';
  /** the last four characters of the key: all that can be shown again */
  key_hint: string;
  rate_limit_per_minute: number;
  share_employee_email: boolean;
  /** Whether this key may upload leads (POST /sales-automation/leads/bulk). Absent from a server whose migration 20270527000100 has not been run. */
  allow_lead_upload?: boolean;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  key_rotated_at: string | null;
  last_used_at: string | null;
  departments: { department_id: string; department_name: string }[];
}
/** The key is in the answer ONCE, when an integration is created or its key is rotated; the server keeps only its hash. */
export interface SalesAutomationKeyResult { integration: SalesAutomationIntegration; key: string }
export interface SalesAutomationAuditEntry {
  at: string;
  action: string;
  endpoint: string | null;
  rows: number | null;
  detail: Record<string, unknown> | null;
  request_id: string | null;
  ip: string | null;
}

// ---------------------------------------------------------------------------
// Sales pipeline Phase 2 (20270528000100): service packages, what a lead is interested in, the pitch history
// ---------------------------------------------------------------------------
export const BILLING_FREQUENCIES = ['ONE_TIME', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
export type BillingFrequency = (typeof BILLING_FREQUENCIES)[number];
/** Sales sets Interested and Quoted; Purchased follows Accounts and Activated follows Support. */
export const SERVICE_INTEREST_STATUSES = ['INTERESTED', 'QUOTED', 'PURCHASED', 'ACTIVATED'] as const;
export type ServiceInterestStatus = (typeof SERVICE_INTEREST_STATUSES)[number];
export const PITCH_INTEREST_LEVELS = ['COLD', 'WARM', 'HOT'] as const;
export type PitchInterestLevel = (typeof PITCH_INTEREST_LEVELS)[number];
export const PITCH_QUOTATION_STATUSES = ['NOT_SENT', 'SENT', 'NEGOTIATING', 'ACCEPTED', 'REJECTED'] as const;
export type PitchQuotationStatus = (typeof PITCH_QUOTATION_STATUSES)[number];
export const PITCH_DEMO_STATUSES = ['NOT_REQUIRED', 'TO_BE_SCHEDULED', 'SCHEDULED', 'DONE', 'CANCELLED'] as const;
export type PitchDemoStatus = (typeof PITCH_DEMO_STATUSES)[number];

export interface ServicePackage {
  id: string;
  serviceCode: string;
  serviceName: string;
  name: string;
  description: string | null;
  defaultPrice: number | null;
  billingFrequency: BillingFrequency | null;
  isActive: boolean;
  sortOrder: number;
}

/** One service of the lead with what Sales has noted about it. The price is what was told to the customer: no invoice or payment reads it. */
export interface LeadServiceInterest {
  serviceCode: string;
  serviceName: string;
  category: string;
  status: ServiceInterestStatus;
  /** Who the status comes from: the lead form (nothing noted yet), Sales, Accounts (converted) or Support (activated). */
  statusFrom: 'LEAD_FORM' | 'SALES' | 'ACCOUNTS' | 'SUPPORT';
  packageId: string | null;
  packageName: string | null;
  price: number | null;
  billingFrequency: BillingFrequency | null;
  quantity: number | null;
  remarks: string | null;
  updatedAt: string | null;
  updatedBy: { id: string; fullName: string } | null;
}

export interface LeadPitch {
  id: string;
  pitchedAt: string;
  serviceCode: string | null;
  serviceName: string | null;
  packageName: string | null;
  customerResponse: string | null;
  interestLevel: PitchInterestLevel | null;
  followUpAt: string | null;
  nextAction: string | null;
  quotationStatus: PitchQuotationStatus;
  demoStatus: PitchDemoStatus;
  author: { id: string; fullName: string } | null;
}

// ---------------------------------------------------------------------------
// Sales pipeline Phase 3 (20270529000100): the sales stage of a lead, the history and the lost reasons
// ---------------------------------------------------------------------------
export const LEAD_STAGES = ['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export interface LeadStageHistoryEntry {
  id: string;
  fromStage: LeadStage | null;
  toStage: LeadStage;
  changedAt: string;
  /** SALES: a person chose it. AUTO: it followed another change (an assignment, a status edit, Accounts). */
  source: 'SALES' | 'AUTO';
  reasonCode: string | null;
  reasonLabel: string | null;
  note: string | null;
  author: { id: string; fullName: string } | null;
}
export interface LeadStageInfo {
  stage: LeadStage;
  lifecycleStage: string;
  canChange: boolean;
  /** The stages this lead may move to now (never Won). */
  next: LeadStage[];
  lostReasons: { code: string; label: string }[];
  history: LeadStageHistoryEntry[];
}

// ---------------------------------------------------------------------------
// Sales pipeline Phase 4a (20270604000100): the pipeline overview and the stage board
// ---------------------------------------------------------------------------
export type SalesPipelineStageCounts = Partial<Record<LeadStage, number>>;
export interface SalesPipelineEmployeeRow {
  ownerId: string | null;
  fullName: string | null;
  total: number;
  won: number;
  lost: number;
  followUpsDue: number;
  stages: SalesPipelineStageCounts;
}
export interface SalesPipelineDepartmentRow {
  departmentId: string;
  name: string;
  total: number;
  won: number;
  lost: number;
  stages: SalesPipelineStageCounts;
}
export interface SalesPipelineOverview {
  total: number;
  stages: SalesPipelineStageCounts;
  /** Open leads whose next follow-up date has passed. */
  followUpsDue: number;
  byEmployee: SalesPipelineEmployeeRow[];
  byDepartment: SalesPipelineDepartmentRow[];
}
export interface SalesPipelineLead {
  id: string;
  name: string;
  company: string | null;
  /** LEAD opens on the lead page; the others (Potential, Onboarding, Lost) are shown here only. */
  lifecycleStage: string;
  stage: LeadStage;
  leadStatus: string;
  source: string | null;
  owner: { id: string; fullName: string | null } | null;
  department: string | null;
  nextFollowUpAt: string | null;
  dealAmount: number | null;
  createdAt: string;
  stageChangedAt: string;
  services: string[];
}

// ---------------------------------------------------------------------------
// Sales pipeline Phase 4b (20270606000100): the reports
// ---------------------------------------------------------------------------
/** Every report says `restricted: true` (and has no rows) when the caller's role may not see it. Rates are percentages with one decimal, null when nothing is counted. */
export interface SalesReportBase {
  restricted: boolean;
}
export interface SalesReportConversionRow {
  /** The employee, department or CEO id; null for leads with no owner, no department or no CEO. */
  key: string | null;
  name: string;
  /** CEO-wise only: the departments the CEO supervises (among the leads counted). */
  departments?: string[] | null;
  total: number;
  open: number;
  won: number;
  lost: number;
  wonAmount: number;
  /** Won of all the leads. */
  conversionPct: number | null;
  /** Won of the decided ones (won + lost). */
  winRatePct: number | null;
}
export interface SalesReportConversionTotals {
  total: number;
  open: number;
  won: number;
  lost: number;
  wonAmount: number;
  conversionPct: number | null;
  winRatePct: number | null;
}
export interface SalesReportConversion extends SalesReportBase {
  report: 'CONVERSION_EMPLOYEE' | 'CONVERSION_DEPARTMENT' | 'CONVERSION_CEO';
  rows: SalesReportConversionRow[];
  /** From the leads themselves: with several CEOs over one department the CEO rows can add up to more. */
  totals: SalesReportConversionTotals;
}
export interface SalesReportServiceRow {
  serviceCode: string;
  name: string;
  leads: number;
  interested: number;
  quoted: number;
  won: number;
  lost: number;
  conversionPct: number | null;
}
export interface SalesReportServices extends SalesReportBase {
  report: 'SERVICES';
  leadsWithInterest: number;
  rows: SalesReportServiceRow[];
}
export interface SalesReportPackageRow {
  serviceCode: string;
  serviceName: string;
  packageId: string | null;
  packageName: string;
  leads: number;
  quoted: number;
  wonLeads: number;
  /** Rupees: price x quantity of the quoted interests, and of those of won leads. */
  quotedValue: number;
  wonValue: number;
}
export interface SalesReportPackages extends SalesReportBase {
  report: 'PACKAGES';
  rows: SalesReportPackageRow[];
}
export interface SalesReportFollowUpRow {
  key: string | null;
  name: string;
  planned: number;
  completed: number;
  missed: number;
  upcoming: number;
  closed: number;
  /** Completed of the due ones (completed + missed). */
  completionPct: number | null;
}
export interface SalesReportFollowUps extends SalesReportBase {
  report: 'FOLLOW_UPS';
  rows: SalesReportFollowUpRow[];
  totals: Omit<SalesReportFollowUpRow, 'key' | 'name'>;
}
export interface SalesReportLostRow {
  /** Null: the lead was lost with no reason recorded. */
  code: string | null;
  label: string;
  count: number;
  pct: number | null;
}
export interface SalesReportLost extends SalesReportBase {
  report: 'LOST';
  total: number;
  rows: SalesReportLostRow[];
}
export interface SalesReportSourceRow {
  source: string;
  total: number;
  open: number;
  won: number;
  lost: number;
  wonAmount: number;
  conversionPct: number | null;
  winRatePct: number | null;
}
export interface SalesReportSources extends SalesReportBase {
  report: 'SOURCES';
  rows: SalesReportSourceRow[];
}
export interface SalesReportImportRow {
  id: string;
  createdAt: string;
  completedAt: string | null;
  fileName: string;
  status: string;
  integration: string | null;
  department: string | null;
  totalRows: number;
  created: number;
  duplicates: number;
  invalid: number;
  failed: number;
}
export interface SalesReportImports extends SalesReportBase {
  report: 'IMPORTS';
  /** The newest 50 imports; the totals cover all that match. */
  rows: SalesReportImportRow[];
  totals: { imports: number; rows: number; created: number; duplicates: number; invalid: number; failed: number };
}
/** (20270713000100) The work done by one employee in the period; a sale that two people worked on counts in full for each. */
export interface SalesReportActivityRow {
  key: string;
  name: string;
  team: string | null;
  uploaded: number;
  assigned: number;
  contacted: number;
  calls: number;
  pitched: number;
  demosScheduled: number;
  demosCompleted: number;
  quotations: number;
  won: number;
  lost: number;
  /** Won of the leads the person worked on in the period. */
  conversionPct: number | null;
  /** Rupees verified by Accounts, less what was reversed. */
  revenue: number;
}
export interface SalesReportActivity extends SalesReportBase {
  report: 'ACTIVITY';
  from: string;
  to: string;
  rows: SalesReportActivityRow[];
  /** Won and revenue count every sale once; the others add the rows up. */
  totals: Omit<SalesReportActivityRow, 'key' | 'name' | 'team' | 'conversionPct'>;
}
export type SalesPipelineReport =
  | SalesReportActivity
  | SalesReportConversion
  | SalesReportServices
  | SalesReportPackages
  | SalesReportFollowUps
  | SalesReportLost
  | SalesReportSources
  | SalesReportImports;

// ---- Demo meeting notes (migration 20270608000100; docs/DEMO_MEETING_NOTES.md) ----
export type DemoNotesStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'AWAITING_NOTES' | 'SYNCED' | 'NOTES_UNAVAILABLE' | 'PERMISSION_REQUIRED' | 'SYNC_FAILED';
export interface DemoMeeting {
  demoId: string; contactId: string; leadId: string; clientName: string | null; businessName: string | null; service: string | null;
  scheduledStart: string; scheduledEnd: string; mode: 'ONLINE' | 'IN_PERSON'; demoStatus: string;
  /** from Google's own record of the meeting; null when Google has none */
  actualStart: string | null; actualEnd: string | null; durationSeconds: number | null;
  businessAssociate: { id: string; name: string } | null;
  /** the Business Associate's version of each part when they changed it, else the original's */
  summary: string | null; requirements: string | null; discussion?: string | null; actionItems: string | null; followUp: string | null;
  nextFollowUp: string | null; quotation: { quotationNo: string; status: string; sentAt: string | null } | null;
  source: 'GEMINI' | 'MANUAL' | null; edited: boolean; documentUrl?: string | null;
  syncStatus: DemoNotesStatus; syncNote: string | null; lastSyncAt: string | null; nextCheckAt: string | null; autoNotes: 'ON' | 'FAILED' | null;
}
export interface DemoMeetingList {
  total: number; page: number; pageSize: number; items: DemoMeeting[];
  /** what the signed-in person's own Google connection allows */
  google: 'READY' | 'NEEDS_PERMISSION' | 'NOT_CONNECTED';
}
export interface DemoMeetingDetail extends DemoMeeting {
  canEdit: boolean; originalText: string | null;
  original: Partial<Record<'summary' | 'requirements' | 'discussion' | 'actionItems' | 'followUp', string | null>> | null;
  documents: { conferenceRecordId: string; smartNoteId: string; documentId: string; url: string | null }[];
  editedAt: string | null; editedBy: string | null;
}
/** One day of a Business Associate, from the records; null for anybody else. Clients are named by business, else by person. */
export interface BaDailyFacts {
  date: string; demos: DemoMeeting[]; outcomeToRecord: string[]; quotationsPrepared: string[]; quotationsSent: string[]; followUpsDone: string[];
  quotationsToPrepare: string[]; quotationsToSend: string[]; followUps: { client: string; date: string }[]; negotiations: string[];
}
export interface PerfDemoMeetings { total: number; items: DemoMeeting[] }

// ---------------------------------------------------------------------------
// Sales Motivation stage 3 (20270609000200): the employee's Notification Center. Everything is about the signed-in person.
// ---------------------------------------------------------------------------
export type SalesMotivationRole = 'TELECALLER' | 'BUSINESS_ASSOCIATE' | 'SALES_EXECUTIVE' | 'BUSINESS_PARTNER';
export type SalesMotivationCategory = 'ACHIEVEMENT' | 'TARGET' | 'REMINDER';
/** One metric of the person's progress: no target means the number is shown without a percentage. */
export interface SalesMotivationProgressItem {
  metric: string;
  label: string;
  period: 'TODAY' | 'MONTH';
  current: number;
  target: number | null;
  percent: number | null;
}
/** What the Notification Center shows about the signed-in person. Not eligible (or the system off): only the first three fields. */
export interface SalesMotivationMe {
  eligible: boolean;
  enabled: boolean;
  role: SalesMotivationRole | null;
  day?: string;
  points?: { today: number; week: number; month: number; total: number };
  unread?: { all: number; achievements: number; targets: number; reminders: number };
  progress?: SalesMotivationProgressItem[];
}
export interface SalesMotivationNotice {
  id: string;
  kind: string;
  category: SalesMotivationCategory | null;
  metric: string | null;
  title: string;
  body: string;
  points: number;
  day: string | null;
  quiet: boolean;
  readAt: string | null;
  createdAt: string;
}
export interface SalesMotivationPointRow {
  id: string;
  day: string;
  points: number;
  reason: string | null;
  rule: string;
  ruleName: string | null;
  reversal: boolean;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Sales Motivation stage 4 (20270613000100): the Super Admin's settings and the leaderboard for the Managing Director, Department Heads and Team Leads.
// ---------------------------------------------------------------------------
export type SalesMotivationPeriod = 'TODAY' | 'WEEK' | 'MONTH' | 'CUSTOM';
export type SalesMotivationScope = 'COMPANY' | 'DEPARTMENT' | 'TEAM';
export interface SalesMotivationSettings {
  enabled: boolean;
  quietStart: string;
  quietEnd: string;
  dailyCap: number;
  cooldownMinutes: number;
  pushEnabled: boolean;
  emailEnabled: boolean;
  successfulCallSeconds: number;
  /** Stage 5 (absent before its migration is run): when the daily reminder goes out, and the switch of the reminder and the summaries. */
  reminderTime?: string;
  summariesEnabled?: boolean;
  /** Stage 7 (absent before its migration is run): when the morning message with today's target goes out. */
  morningTime?: string;
  updatedAt: string;
}
export interface SalesMotivationTarget {
  id: string;
  salesRole: SalesMotivationRole;
  metric: string;
  dailyValue: number | null;
  monthlyValue: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}
/** Stage 7 (20270617000100): the demo targets of Business Associates for a department, a team or one person, as the call targets of the Telecallers. */
export interface SalesDemoTarget {
  id: string;
  scopeType: 'DEPARTMENT' | 'TEAM' | 'EMPLOYEE';
  name: string | null;
  dailyDemos: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  state: 'CURRENT' | 'PLANNED' | 'ENDED';
  note: string | null;
  by: string | null;
  at: string;
  canManage: boolean;
}
export interface SalesDemoTargets {
  /** false before the migration is run */
  available: boolean;
  today: string;
  canManage: boolean;
  options: { departments: { id: string; name: string }[]; teams: { id: string; name: string; department: string }[]; people: { id: string; name: string; team: string }[] };
  items: SalesDemoTarget[];
}
export interface SalesMotivationRule {
  code: string;
  name: string;
  kind: string;
  salesRoles: SalesMotivationRole[];
  threshold: number;
  points: number;
  maxAwardsPerDay: number;
  active: boolean;
  description: string | null;
  updatedAt: string;
}
/** One employee of the leaderboard: only the name, role, department and numbers (nothing private). */
export interface SalesMotivationBoardRow {
  rank: number;
  profileId: string;
  name: string;
  role: SalesMotivationRole;
  departmentId: string;
  department: string;
  points: number;
  calls: number;
  demos: number;
  conversions: number;
  /** the primary metric of the role against its target for the period; null when no target applies */
  targetPercent: number | null;
}
export interface SalesMotivationBoard {
  period: SalesMotivationPeriod;
  from: string;
  to: string;
  scope: SalesMotivationScope;
  total: number;
  page: number;
  pageSize: number;
  items: SalesMotivationBoardRow[];
}
export interface SalesMotivationOverview {
  period: SalesMotivationPeriod;
  from: string;
  to: string;
  scope: SalesMotivationScope;
  totals: { employees: number; points: number; calls: number; demos: number; conversions: number; withPoints: number };
  notices: { sent: number; suppressed: number; unread: number };
  achievements: { today: number; week: number; month: number };
  achievementsByDay: { day: string; achievements: number }[];
  departments: { departmentId: string; department: string; employees: number; points: number; calls: number; demos: number; conversions: number }[];
  byRole: { role: SalesMotivationRole; employees: number; points: number }[];
  topPerformers: { profileId: string; name: string; role: SalesMotivationRole; department: string; points: number }[];
}
export interface SalesMotivationPersonPoints {
  profileId: string;
  name: string;
  role: SalesMotivationRole;
  department: string;
  sum: number;
  total: number;
  page: number;
  pageSize: number;
  items: { id: string; day: string; points: number; ruleCode: string; ruleName: string; reason: string | null; reversal: boolean; createdAt: string }[];
}
export interface SalesMotivationDelivery {
  id: string;
  profileId: string;
  name: string;
  role: SalesMotivationRole;
  kind: string;
  category: SalesMotivationCategory;
  title: string | null;
  day: string;
  points: number;
  status: 'SENT' | 'SUPPRESSED';
  reason: 'QUIET_HOURS' | 'DAILY_CAP' | 'COOLDOWN' | null;
  occurredAt: string;
  readAt: string | null;
  /** Stage 5 (absent before its migration is run): what happened to the push of this notice, counted over the person's devices. */
  push?: { devices: number; delivered: number; waiting: number; failed: number };
}
export interface SalesMotivationDeliveries {
  from: string;
  to: string;
  status: string;
  total: number;
  page: number;
  pageSize: number;
  items: SalesMotivationDelivery[];
}

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 3: the Managing Director's settings (database functions of 20270618000100). Weights, rating limits and the targets of a
// Sales role, for everybody or for one department.
// ---------------------------------------------------------------------------
export interface SalesPerformancePolicy {
  id: string;
  /** the points of each category, together 100 */
  weights: { leadContact: number; followUps: number; demos: number; pitches: number; conversions: number; revenue: number };
  /** the lowest score of each rating */
  ratings: { outstanding: number; excellent: number; good: number; needsImprovement: number };
  /** fewer applicable points than this: no rating */
  minCoverage: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  setBy: string | null;
}
export interface SalesPerformanceTarget {
  id: string;
  salesRole: SalesMotivationRole;
  metric: string;
  /** null: everybody with this role */
  departmentId: string | null;
  departmentName: string | null;
  daily: number | null;
  weekly: number | null;
  monthly: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  setBy: string | null;
}
export interface SalesPerformanceSettings {
  policy: SalesPerformancePolicy;
  /** earlier policies and, in targets, ended targets: only when the history was asked for */
  policyHistory: SalesPerformancePolicy[];
  targets: SalesPerformanceTarget[];
  departments: { id: string; name: string }[];
}

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 5: a person's own report (database functions of 20270619000100 and 20270629000100).
// ---------------------------------------------------------------------------
export type SalesPerformanceKind = 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM';
export type SalesPerformanceRating = 'OUTSTANDING' | 'EXCELLENT' | 'GOOD' | 'NEEDS_IMPROVEMENT' | 'REQUIRES_ATTENTION' | 'NOT_ENOUGH_DATA';
export type SalesPerformanceCategoryKey = 'LEAD_CONTACT' | 'FOLLOW_UPS' | 'DEMOS' | 'PITCHES' | 'CONVERSIONS' | 'REVENUE';
/** What was counted in the days of the report. null: it could not be read (calls without Crocodial) or there is nothing to work a rate out of. */
export type SalesPerformanceFigure =
  | 'leadsHandled' | 'leadsAssigned' | 'leadsContacted' | 'conversations' | 'leadsPendingContact' | 'leadsInterested' | 'leadsNotInterested' | 'contactRate'
  | 'callsMade' | 'callsConnected' | 'talkSeconds' | 'followUpsDue' | 'followUpsDone' | 'followUpsOnTime' | 'followUpsOverdue' | 'followUpRate'
  | 'demosScheduled' | 'demosCompleted' | 'demosCancelled' | 'demosMissed' | 'demoConversionRate' | 'productsPitched' | 'leadsPitched' | 'packagesProposed'
  | 'quotationsCreated' | 'quotationsSent' | 'quotationsAccepted' | 'conversions' | 'conversionsReversed' | 'awaitingVerification' | 'leadsLost' | 'conversionRate'
  | 'quotationValue' | 'approvedSalesValue' | 'verifiedSalesValue' | 'amountCollected' | 'amountReversed' | 'verifiedRevenue';
export type SalesPerformanceFigures = Partial<Record<SalesPerformanceFigure, number | null>>;
export interface SalesPerformancePoints { points: number | null; of: number | null }
export interface SalesPerformanceScore {
  /** 0 to 100, over the categories that apply; null when none does */
  score: number | null;
  rating: SalesPerformanceRating | null;
  /** how many of the 100 points apply to this person in these days */
  coverage: number | null;
  activity: SalesPerformancePoints;
  result: SalesPerformancePoints;
}
export interface SalesPerformanceItem {
  metric: string;
  actual: number | null;
  /** what the target asks for until today */
  target: number | null;
  /** and for the whole period */
  fullTarget: number | null;
  /** MONTH_TO_DATE: a day or a week measured against the month so far */
  basis: 'PERIOD' | 'MONTH_TO_DATE';
  percent: number | null;
}
export interface SalesPerformanceCategory {
  key: SalesPerformanceCategoryKey;
  group: 'ACTIVITY' | 'RESULT';
  weight: number;
  items: SalesPerformanceItem[];
  applicable: boolean;
  /** why it is left out of the score */
  reason: 'NO_WEIGHT' | 'NO_TARGET' | 'DAY_OFF' | 'SOURCE_UNAVAILABLE' | 'NOTHING_DUE' | null;
  points: number | null;
}
export interface SalesPerformancePeriod { kind: SalesPerformanceKind; from: string; to: string; until: string; complete: boolean; timezone: string }
export interface SalesPerformanceNotEvaluated { evaluated: false; period: SalesPerformancePeriod; employee: { id: string; name: string } }
export interface SalesPerformanceEvaluated extends SalesPerformanceScore {
  evaluated: true;
  period: SalesPerformancePeriod;
  generatedAt: string;
  /** the stored report of a period that is over; null (or absent before migration 20270629000100): calculated now */
  report?: { id: string; version: number; correction: { reason: string | null; at: string; by: string | null } | null } | null;
  employee: { id: string; name: string; salesRole: SalesMotivationRole; departmentName: string | null; teamName: string | null };
  categories: SalesPerformanceCategory[];
  figures: SalesPerformanceFigures;
  policy: Pick<SalesPerformancePolicy, 'weights' | 'ratings' | 'minCoverage'>;
  previous: SalesPerformanceScore & { from: string; to: string; figures: SalesPerformanceFigures | null };
  change: { points: number; percent: number | null } | null;
}
export type SalesPerformanceReport = SalesPerformanceEvaluated | SalesPerformanceNotEvaluated;
export interface SalesPerformanceHistoryItem extends SalesPerformanceScore {
  id: string;
  from: string;
  to: string;
  version: number;
  correctedAt: string | null;
  conversions: number | null;
  verifiedRevenue: number | null;
}
/** The stored reports of one kind of period, the newest first. */
export interface SalesPerformanceHistory { kind: Exclude<SalesPerformanceKind, 'CUSTOM'>; page: number; pageSize: number; total: number; items: SalesPerformanceHistoryItem[] }

// ---------------------------------------------------------------------------
// Sales performance evaluation stage 6: the managers' screen (database functions of 20270630000100; one person's report and its versions: 20270629000100).
// ---------------------------------------------------------------------------
export type SalesPerformanceShow = 'ALL' | 'BELOW_TARGET' | SalesPerformanceRating;
export type SalesPerformanceSort = 'SCORE' | 'LOWEST' | 'NAME' | 'CONVERSIONS' | 'REVENUE';
export interface SalesPerformanceOverviewItem extends SalesPerformanceScore {
  employee: { id: string; name: string; salesRole: SalesMotivationRole; departmentId: string | null; departmentName: string | null; teamId: string | null; teamName: string | null };
  categories: SalesPerformanceCategory[];
  figures: SalesPerformanceFigures;
  /** the stored report of a period that is over */
  report: { id: string; version: number; correctedAt: string | null } | null;
  /** the parts of the score whose target is not reached */
  below: SalesPerformanceCategoryKey[];
}
/** One department, team or role, or everybody. A sale that two of its people share counts once in it. */
export interface SalesPerformanceGroup {
  people: number;
  rated: number;
  averageScore: number | null;
  belowTarget: number;
  /** of the people each part of the score applies to: how many reach its target */
  targets: Partial<Record<SalesPerformanceCategoryKey, { met: number; of: number }>>;
  conversions: number;
  amountCollected: number;
  amountReversed: number;
  verifiedRevenue: number;
}
export interface SalesPerformanceOverview {
  period: SalesPerformancePeriod;
  generatedAt: string;
  /** a period that is over and stored */
  stored: boolean;
  /** people whose report of that period could not be made */
  failed: number;
  /** whom the caller sees; the database decides */
  scope: 'COMPANY' | 'DEPARTMENT' | 'TEAM' | 'SELF';
  canCorrect: boolean;
  page: number;
  pageSize: number;
  /** the people of the list, with the choice of whom to show applied; the totals are those of everybody */
  total: number;
  items: SalesPerformanceOverviewItem[];
  totals: SalesPerformanceGroup & { ratings: Partial<Record<SalesPerformanceRating, number>> };
  departments: (SalesPerformanceGroup & { departmentId: string; departmentName: string })[];
  teams: (SalesPerformanceGroup & { teamId: string | null; teamName: string | null; departmentId: string | null; departmentName: string | null })[];
  roles: (SalesPerformanceGroup & { salesRole: SalesMotivationRole })[];
  options: { departments: { id: string; name: string }[]; teams: { id: string; name: string; departmentId: string }[] };
}
export interface SalesPerformanceTargetsInForce {
  policy: Pick<SalesPerformancePolicy, 'weights' | 'ratings' | 'minCoverage' | 'effectiveFrom'>;
  canEdit: boolean;
  departments: { id: string; name: string }[];
  targets: Pick<SalesPerformanceTarget, 'salesRole' | 'metric' | 'departmentId' | 'departmentName' | 'daily' | 'weekly' | 'monthly' | 'effectiveFrom'>[];
}
export interface SalesPerformanceVersion { id: string; version: number; current: boolean; score: number | null; rating: SalesPerformanceRating | null; createdAt: string; reason: string | null; by: string | null }
/** One stored report with all its versions. It has no comparison with the period before. */
export type SalesPerformanceStoredReport = Omit<SalesPerformanceEvaluated, 'previous' | 'change'> & { versions: SalesPerformanceVersion[] };
/** What a stored report would become when it is calculated again. Nothing is written. */
export interface SalesPerformanceCorrectionPreview {
  changed: boolean;
  before: Omit<SalesPerformanceEvaluated, 'previous' | 'change'>;
  after: Omit<SalesPerformanceEvaluated, 'previous' | 'change' | 'report' | 'generatedAt'>;
}

// --- Salary, attendance-based payroll and the Salary Wallet (migration 20270721000200; docs/SALARY_PAYROLL.md) --------------------------------
export interface PayrollSettings {
  enabled: boolean; startMonth: string | null; sandwichEnabled: boolean; fullDayOut: string; morningHalfOut: string; approvalNote: string | null; canChange: boolean;
  /** The additional paid leaves expire at the month's end (20270721000100). */
  paidLeaveExpires: boolean;
}
export type PayrollDayStatus = 'FULL_DAY' | 'LATE' | 'HALF_DAY' | 'PAID_LEAVE' | 'HALF_PAID_LEAVE' | 'STATUTORY_LEAVE' | 'UNPAID_LEAVE' | 'ABSENT' | 'WEEKLY_OFF' | 'HOLIDAY'
  | 'SANDWICH_LEAVE' | 'HR_VERIFICATION' | 'IN_PROGRESS' | 'NOT_STARTED' | 'UPCOMING' | 'NOT_JOINED' | 'NOT_EMPLOYED';
export type PayrollIssue = 'MISSING_PUNCH_OUT' | 'LEAVE_BUT_PUNCHED_IN' | 'PUNCH_IN_AFTER_3PM' | 'LEFT_EARLY' | 'CORRECTION_WAITING' | 'LEAVE_WAITING';
export type PayrollBlocker = 'SALARY_NOT_SET' | 'LAST_DAY_MISSING' | 'ATTENDANCE_PENDING' | 'SANDWICH_PENDING' | 'SANDWICH_WAITING' | 'MONTH_RUNNING' | 'HR_NOT_VERIFIED'
  | 'ADJUSTMENT_PENDING' | 'NEGATIVE_PAYABLE' | 'OWN_ATTENDANCE';
export type PayrollAdjustmentCategory = 'STATUTORY' | 'ALLOWANCE' | 'RECOVERY' | 'CORRECTION' | 'OTHER';
export type PayrollPaymentMethod = 'BANK_TRANSFER' | 'UPI' | 'CHEQUE' | 'CASH' | 'OTHER';
export type PayrollDayClassification = 'FULL_DAY' | 'HALF_DAY' | 'UNPAID_ABSENCE' | 'STATUTORY_LEAVE';
export interface PayrollPerson {
  profileId: string; name: string; active: boolean; employeeCode: string; departmentId: string | null; department: string | null; designation: string;
  joiningDate: string | null; lastWorkingDay: string | null; employment: PaidLeaveBalance['employment'];
}
/** One calendar day. The amounts are absent in HR's answers. earned / deduction are null while the day is not decided. */
export interface PayrollDay {
  date: string; status: PayrollDayStatus; units: number | null; late: boolean; issue: PayrollIssue | null; punchIn: string | null; punchOut: string | null; holiday: string | null;
  note: string | null; reviewed: boolean; sandwich: 'CANDIDATE' | 'WAITING' | 'APPROVED' | 'REJECTED' | null; paidLeave: number;
  daySalary?: number | null; earned?: number | null; deduction?: number | null;
}
export interface PayrollCounts {
  calendarDays: number; fullDays: number; halfDays: number; lateArrivals: number; paidWeeklyOffs: number; paidHolidays: number; paidLeaveDays: number; statutoryLeaveDays: number;
  unpaidDays: number; sandwichDays: number; sandwichCandidates: number; pendingVerification: number; employedDays: number;
}
export interface PayrollStatement extends PayrollCounts {
  month: string; monthlySalary: number | null; salaryRevised: boolean; perDay: number | null; halfDay: number | null;
  /** The salary of the days employed in the month, before deductions. */
  eligibleSalary: number;
  attendanceSalary: number; earnedToDate: number; pendingAmount: number;
  deductions: { total: number; halfDay: number; sandwich: number; unpaid: number; late: number };
  adjustments: number; payable: number; finalised: boolean; finalisedAt: string | null; payrollId: string | null; verified: boolean;
  payment: { amount: number; paidOn: string; method: PayrollPaymentMethod; reference: string | null } | null;
}
export interface PayrollRow extends PayrollPerson, PayrollStatement { blockers: PayrollBlocker[]; verificationOutdated: boolean; changedAfterFinal: number | null }
export interface PayrollReport { month: string; settings: PayrollSettings; departments: { id: string; name: string }[]; items: PayrollRow[] }
export interface PayrollAdjustment {
  id: string; category: PayrollAdjustmentCategory; amount: number; description: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; at: string; by: string | null; decidedBy: string | null;
  note: string | null; canDecide: boolean;
}
export interface PayrollEmployeeMonth extends PayrollRow { days: PayrollDay[]; adjustmentItems: PayrollAdjustment[] }
export interface PayrollSalaryRow extends PayrollPerson {
  monthlySalary: number | null; effectiveFrom: string | null; perDay: number | null; halfDay: number | null; next: { monthlySalary: number; effectiveFrom: string } | null;
  hrRecordText: string | null; self: boolean;
}
export interface PayrollSalaryList { settings: PayrollSettings; calendarDays: number; departments: { id: string; name: string }[]; items: PayrollSalaryRow[] }
export interface PayrollSalaryRevision { id: string; monthlySalary: number; effectiveFrom: string; reason: string | null; at: string; by: string | null; replaced: boolean; change: number | null }
export interface PayrollBatchResult { month: string; finalised?: number; verified?: number; skipped: { profileId: string; name: string; blockers: PayrollBlocker[] }[] }
export interface PayrollHistoryMonth { month: string; employees: number; payable: number; paid: number; deductions: number }
export interface PayrollHrRow extends PayrollPerson, PayrollCounts {
  finalised: boolean; verified: boolean; verificationOutdated: boolean; verifiedAt: string | null; verifiedBy: string | null; self: boolean; blockers: PayrollBlocker[];
  paidLeave: { available: number; used: number; credited: number };
}
export interface PayrollHrMonth { month: string; settings: PayrollSettings; departments: { id: string; name: string }[]; items: PayrollHrRow[] }
export interface PayrollHrEmployee extends PayrollHrRow { month: string; sandwichEnabled: boolean; days: PayrollDay[] }
export type SalaryWallet = { active: false } | {
  active: true; startMonth: string; person: PayrollPerson; statement: PayrollStatement; days: PayrollDay[];
  adjustmentItems: Pick<PayrollAdjustment, 'category' | 'amount' | 'description'>[]; paidLeave: PaidLeaveBalance; history: { month: string; payable: number; paidOn: string | null }[];
};
