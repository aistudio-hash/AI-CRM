import { getSupabase } from '../services/supabaseClient';
import type { Arrangement } from './workArrangementRules';

export * from './workArrangementRules';

/**
 * Employee work arrangements (migration 20270413000100; docs/architecture/ATTENDANCE_GEOFENCE_AND_REMOTE_WORK_PLAN.md phase 3).
 * Company HR staff and the Super Admin read and set them; the database checks every call again. Not used by Punch In / Punch Out yet.
 */
export interface PolicyOffice { id: string; code: string; name: string; ready: boolean }
export interface PersonRef { id: string; name: string | null }
export interface Policy {
  id: string; version: number; arrangement: Arrangement; primaryOffice: PolicyOffice | null; extraOffices: PolicyOffice[];
  remoteDays: number[]; fieldPunchOutAllowed: boolean; enforcement: 'SHADOW' | 'ENFORCE'; remoteLocationVerification: boolean;
  effectiveFrom: string; effectiveTo: string | null; reason: string; setBy: PersonRef | null; setAt: string; supersededAt: string | null;
  batchId: string | null;
}
export interface DepartmentRef { id: string; name: string; slug: string }
export interface PolicyRow { profileId: string; name: string; designation: string | null; department: DepartmentRef | null; current: Policy | null; next: Policy | null }
export type PolicyFilter = 'ALL' | 'UNCONFIGURED' | 'CONFIGURED' | Arrangement;
export interface PolicyList {
  today: string; me: string; counts: { total: number; configured: number; unconfigured: number }; total: number;
  rows: PolicyRow[]; offices: PolicyOffice[]; departments: DepartmentRef[];
}
export interface PolicyChoice {
  arrangement: Arrangement; primaryOffice: string | null; extraOffices: string[]; remoteDays: number[]; fieldPunchOutAllowed: boolean;
  effectiveFrom: string; reason: string;
}
export interface BulkPreviewRow { profileId: string; name: string | null; problem: string | null; before: Policy | null; change: 'NEW' | 'UNCHANGED' | 'REFUSED' }
export interface BulkPreview { dryRun: true; rows: BulkPreviewRow[]; new: number; unchanged: number; refused: number }
export interface BulkResult { dryRun: false; batchId: string; created: number; unchanged: number; repeated?: boolean }

/** Thrown when the database update that adds work arrangements has not been run yet (the screen says so instead of an error). */
export class ArrangementsNotInstalled extends Error {}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const db = getSupabase();
  if (!db) throw new Error('The CRM is not connected to its database.');
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    if (/PGRST202|schema cache|Could not find the function/i.test(`${error.code ?? ''} ${error.message}`)) throw new ArrangementsNotInstalled(fn);
    throw new Error(error.message.replace(/^[A-Z_]+:\s*/, ''));
  }
  return data as T;
}

/** A random id that makes a retried save or batch harmless (the database returns the first result). */
export function newRequestId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const choiceArgs = (c: PolicyChoice) => ({
  p_arrangement: c.arrangement, p_primary_office: c.primaryOffice, p_extra_offices: c.extraOffices, p_remote_days: c.remoteDays,
  p_field_punch_out_allowed: c.fieldPunchOutAllowed, p_effective_from: c.effectiveFrom, p_reason: c.reason.trim()
});

export const arrangementApi = {
  list: (filter: PolicyFilter, department: string | null, search: string, limit: number, offset: number) =>
    rpc<PolicyList>('attendance_policies_list', { p_filter: filter, p_department: department, p_search: search.trim() || null, p_limit: limit, p_offset: offset }),
  history: (profile: string) => rpc<Policy[]>('attendance_policy_history', { p_profile: profile }),
  set: (profile: string, c: PolicyChoice, request: string) =>
    rpc<{ outcome: 'CREATED' | 'UNCHANGED'; policy: Policy }>('attendance_policy_set', { p_profile: profile, ...choiceArgs(c), p_request: request }),
  clear: (profile: string, from: string, reason: string) =>
    rpc<{ outcome: 'CLEARED' | 'UNCHANGED' }>('attendance_policy_clear', { p_profile: profile, p_effective_from: from, p_reason: reason.trim() }),
  bulkPreview: (profiles: string[], c: PolicyChoice, batch: string) =>
    rpc<BulkPreview>('attendance_policies_bulk_set', { p_profiles: profiles, ...choiceArgs(c), p_batch: batch, p_dry_run: true }),
  bulkApply: (profiles: string[], c: PolicyChoice, batch: string) =>
    rpc<BulkResult>('attendance_policies_bulk_set', { p_profiles: profiles, ...choiceArgs(c), p_batch: batch, p_dry_run: false })
};
