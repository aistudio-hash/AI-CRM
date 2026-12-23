import { SALES_EXECUTIVE_LABEL, SALES_SUB_ROLES, SALES_SUB_ROLE_LABELS, type Profile, type Role, type SalesSubRole, type Team, type TeamDivision } from '../../../shared/contracts';
import { departmentHasSales, hasNoSalesSupport, isUnifiedDepartment } from './departmentRoles';
import { META_VERIFIER_LABEL, TECHNICAL_CONSULTANT_LABEL, isMetaVerifier, isTechnicalConsultant } from './roleMapping';

/**
 * The job role: what a person works as within their position (docs/SALES_TEAM_JOB_ROLES.md). One choice on screen, three places in the database:
 *   Team Member of a Sales team                         profiles.sales_sub_role (none: Sales Executive)
 *   Team Member of a Support team                       profiles.is_technical_consultant / is_meta_verifier
 *   Sales Team Lead, Department Head on the Sales side  profiles.job_role (none: Not assigned)
 * For display and for what a form offers only: the database functions that save it decide who may, and what is allowed.
 */
export type JobRole = SalesSubRole | 'SALES_EXECUTIVE' | 'NOT_ASSIGNED' | 'SUPPORT_MEMBER' | 'TECHNICAL_CONSULTANT' | 'META_VERIFIER';

export const JOB_ROLE_LABELS: Record<JobRole, string> = {
  ...SALES_SUB_ROLE_LABELS,
  SALES_EXECUTIVE: SALES_EXECUTIVE_LABEL,
  NOT_ASSIGNED: 'Not assigned',
  SUPPORT_MEMBER: 'Support Team Member',
  TECHNICAL_CONSULTANT: TECHNICAL_CONSULTANT_LABEL,
  META_VERIFIER: META_VERIFIER_LABEL
};

const OFFERED: Partial<Record<TeamDivision, Partial<Record<Role, JobRole[]>>>> = {
  SALES: {
    TEAM_MEMBER: ['SALES_EXECUTIVE', ...SALES_SUB_ROLES],
    TEAM_HEAD: ['NOT_ASSIGNED', 'BUSINESS_ASSOCIATE', 'TELECALLER', 'SALES_EXECUTIVE'],
    DEPARTMENT_HEAD: ['NOT_ASSIGNED', 'BUSINESS_ASSOCIATE', 'TELECALLER', 'SALES_EXECUTIVE']
  },
  SUPPORT: { TEAM_MEMBER: ['SUPPORT_MEMBER', 'TECHNICAL_CONSULTANT', 'META_VERIFIER'] }
};

/** The job roles of a position on a side, the default first. Empty: nobody has one there, so there is nothing to choose. */
export function jobRoleChoices(role: Role, side: TeamDivision | null | undefined): JobRole[] {
  return (side && OFFERED[side]?.[role]) || [];
}

/** The department whose people a screen shows (a head who works in several is listed in each of them). */
export interface ShownDepartment { slug: string | null | undefined; teams: Pick<Team, 'division'>[] }

/** The side a Department Head works on: the one they are labelled with, or Sales when there is no label and the department does Sales work. A CEO has none. */
export function headSide(p: Pick<Profile, 'headDivision' | 'isOperationsHead'>, shown: ShownDepartment): TeamDivision | null {
  if (p.isOperationsHead) return null;
  return p.headDivision ?? (departmentHasSales(shown.slug, shown.teams) ? 'SALES' : null);
}

/**
 * What a form offers this person for a position. Only Team Members have a job role on a database without profiles.job_role, and nobody who leads in the
 * Design Studios is given one. A Department Head who has one already (SQL can give one to any head) sees it wherever they work: HR's lists show it, so it
 * must be possible to correct it, or in the Design Studios to take it away.
 */
export function offeredJobRoles(p: Profile, role: Role, side: TeamDivision | null | undefined): JobRole[] {
  if (role === 'TEAM_MEMBER') return jobRoleChoices(role, side);
  if (p.jobRole === undefined) return [];
  const has = role === 'DEPARTMENT_HEAD' && p.role === role ? p.jobRole : null;
  if (hasNoSalesSupport(p.department?.slug)) return has ? ['NOT_ASSIGNED', has] : [];
  return jobRoleChoices(role, has && !side ? 'SALES' : side);
}

/** What a person works as now; null when their position has no job role, or the database has no job roles for it yet. */
export function currentJobRole(p: Profile, shown: ShownDepartment): JobRole | null {
  const side = p.role === 'DEPARTMENT_HEAD' ? headSide(p, shown) : p.team?.division;
  if (!offeredJobRoles(p, p.role, side).length) return null;
  if (p.role !== 'TEAM_MEMBER') return p.jobRole ?? 'NOT_ASSIGNED';
  if (side === 'SALES') return p.salesSubRole ?? 'SALES_EXECUTIVE';
  return isMetaVerifier(p) ? 'META_VERIFIER' : isTechnicalConsultant(p) ? 'TECHNICAL_CONSULTANT' : 'SUPPORT_MEMBER';
}

/** The job role a form shows: what was picked if the position offers it, else what the person works as now, else the position's default. */
export function jobRoleFor(choices: JobRole[], picked: JobRole | null, current: JobRole | null): JobRole | null {
  return [picked, current].find((j): j is JobRole => !!j && choices.includes(j)) ?? choices[0] ?? null;
}

/** The staff list: the job role of a Sales Team Lead or Department Head. Null where there is none to show (a Team Member's Sales role is in the list already). */
export function staffJobRoleText(p: Profile, shown: ShownDepartment): string | null {
  const jobRole = p.role === 'TEAM_MEMBER' ? null : currentJobRole(p, shown);
  // a reminder for active people only; not for International and Reseller, whose people do Sales and Support in one
  if (jobRole === 'NOT_ASSIGNED') return p.status === 'ACTIVE' && !isUnifiedDepartment(p.department?.slug) ? 'Job role not assigned' : null;
  return jobRole && JOB_ROLE_LABELS[jobRole];
}
