import type { CrmDeleteAccess, CrmDeletePreview, CrmDeleteResult, DeletedCrmProfileList, DeletedCrmProfilesQuery } from '../../../shared/crmProfileDeletion';
import { api } from './client';

/** Delete CRM Profile (20270418000100): every call is decided by the database (the Super Admin, the named HR members, a Department HR). */
export const crmProfilesApi = {
  access: () => api.get<CrmDeleteAccess>('/crm-profiles/delete-access'),
  preview: (id: string) => api.get<CrmDeletePreview>(`/crm-profiles/${id}/delete-preview`),
  remove: (id: string, reason: string) => api.post<CrmDeleteResult>(`/crm-profiles/${id}/delete`, { reason }),
  deleted: (f: DeletedCrmProfilesQuery = {}) => api.get<DeletedCrmProfileList>('/crm-profiles/deleted', { ...f })
};
