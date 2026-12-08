import { z } from 'zod';

/**
 * Delete CRM Profile (migration 20270418000100, docs/DELETE_CRM_PROFILE.md). A soft deletion: the account is revoked and who / when / why are
 * stored; nothing historical is removed. Only the Super Admin, the HR members named for HR > Team Members and a Department HR (own department)
 * may delete: the database decides and checks every call; these shapes are shared by the screens and the API.
 */

export type CrmDeleteScope = 'ALL' | 'DEPARTMENT';

export interface CrmDeleteAccess {
  allowed: boolean;
  /** ALL: Super Admin / authorised HR (every department). DEPARTMENT: a Department HR (departmentId only). */
  scope: CrmDeleteScope | null;
  departmentId: string | null;
}

export type CrmAccountStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'REJECTED';

/** One person as the confirmation popup and the Deleted CRM Profiles list show them. */
export interface CrmProfileCard {
  id: string;
  name: string;
  employeeId: string;
  email: string;
  departmentId: string | null;
  department: string | null;
  designation: string | null;
  role: 'SUPER_ADMIN' | 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
  status: CrmAccountStatus;
}

/** The popup: the person and the open work that will wait in the Reassignment Required queue. */
export interface CrmDeletePreview extends CrmProfileCard {
  work: { customers: number; verifications: number; leadsOwned: number; openTasks: number; directReports: number };
}

export interface CrmDeleteResult extends CrmProfileCard {
  deletedAt: string;
  /** Items put in the Reassignment Required queue. */
  queued: number;
}

export interface DeletedCrmProfile extends CrmProfileCard {
  deletedAt: string;
  deletedBy: string | null;
  deletedById: string | null;
  reason: string | null;
}

export interface DeletedCrmProfileList {
  rows: DeletedCrmProfile[];
  total: number;
  page: number;
  pageSize: number;
  departments: { id: string; name: string }[];
}

export const CRM_DELETE_REASON_MIN = 5;
export const CRM_DELETE_REASON_MAX = 500;

export const crmProfileDeleteSchema = z
  .object({
    reason: z
      .string({ required_error: 'Enter the reason for deleting this CRM profile.' })
      .trim()
      .min(CRM_DELETE_REASON_MIN, `Enter the reason for deleting this CRM profile (at least ${CRM_DELETE_REASON_MIN} characters).`)
      .max(CRM_DELETE_REASON_MAX, `Keep the reason under ${CRM_DELETE_REASON_MAX} characters.`)
  })
  .strict();
export type CrmProfileDeleteInput = z.infer<typeof crmProfileDeleteSchema>;

export const deletedCrmProfilesQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    departmentId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(100000).optional(),
    pageSize: z.coerce.number().int().min(1).max(200).optional()
  })
  .strict();
export type DeletedCrmProfilesQuery = z.infer<typeof deletedCrmProfilesQuerySchema>;

export const CRM_ACCOUNT_STATUS_LABEL: Record<CrmAccountStatus, string> = {
  PENDING: 'Pending approval',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  REVOKED: 'Deleted (access revoked)',
  REJECTED: 'Rejected'
};
