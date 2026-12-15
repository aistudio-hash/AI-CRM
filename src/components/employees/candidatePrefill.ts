import type { CareerEmployeePrefill } from '../../../shared/contracts';
import { openHrTab } from '../hr/hrTabEvents';

/**
 * "Add Team Member" from a selected candidate: the candidate's screen asks HR's Employee Requests page to open with the form started from
 * that application. The page may not be mounted yet, so the request is kept here until the form takes it (once).
 */
const REQUEST_EVENT = 'crm:candidate-prefill-request';
let pending: string | null = null;

export const requestEmployeeFromCandidate = (applicationId: string) => {
  pending = applicationId;
  window.dispatchEvent(new Event(REQUEST_EVENT));
  openHrTab('hr_requests');
};
/** The waiting application id, once; null when nothing waits */
export const takePendingCandidate = (): string | null => {
  const id = pending;
  pending = null;
  return id;
};
export const CANDIDATE_PREFILL_EVENT = REQUEST_EVENT;

/** The form values a prefill gives. Only what the application knows: the form's other fields stay empty for HR to fill in. */
export interface PrefillFormValues {
  fullName: string;
  email: string;
  contactNumber: string;
  joiningDate: string;
  /** The department to select, only when HR may pick it in this form */
  departmentId: string | null;
}
export function prefillToForm(p: CareerEmployeePrefill, pickableDepartmentIds: readonly string[]): PrefillFormValues {
  return {
    fullName: (p.fullName || '').trim(),
    email: (p.email || '').trim().toLowerCase(),
    // spaces and dashes are not kept; the form validates the number itself
    contactNumber: (p.contactNumber || '').replace(/[\s-]/g, ''),
    joiningDate: /^\d{4}-\d{2}-\d{2}$/.test(p.joiningDate || '') ? (p.joiningDate as string) : '',
    departmentId: p.departmentId && pickableDepartmentIds.includes(p.departmentId) ? p.departmentId : null,
  };
}
