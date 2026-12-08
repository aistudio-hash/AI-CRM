import { useEffect, useState } from 'react';
import type { CrmDeleteAccess } from '../../shared/crmProfileDeletion';
import { crmProfilesApi } from './api/crmProfiles';

/** Fired after a CRM profile is deleted, so every open list (Team Members, Team Members & Access, Deleted CRM Profiles) reloads. */
export const CRM_PROFILE_DELETED_EVENT = 'crm-profile-deleted';

const NONE: CrmDeleteAccess = { allowed: false, scope: null, departmentId: null };
const cache = new Map<string, Promise<CrmDeleteAccess>>();

/**
 * Whether the signed-in person may delete CRM profiles (the Super Admin, the HR members named for Team Members, a Department HR for their
 * department). The database decides (crm_delete_access); this only shows the Delete CRM button and the Deleted CRM Profiles tab, and every
 * call is checked again. Operations Heads, Department Heads, Team Leads and everybody else get allowed = false, so nothing is shown to them.
 * Asked once per person and session; null while the database is asked.
 */
export function useCrmDeleteAccess(userId: string | undefined, enabled = true): CrmDeleteAccess | null {
  const [access, setAccess] = useState<CrmDeleteAccess | null>(null);
  useEffect(() => {
    if (!enabled || !userId) { setAccess(NONE); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = crmProfilesApi.access().catch(() => NONE);
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAccess(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return access;
}
