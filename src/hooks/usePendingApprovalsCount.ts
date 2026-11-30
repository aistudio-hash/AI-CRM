import { useCallback, useEffect, useState } from 'react';
import { approvalsApi } from '../lib/api/endpoints';
import { listenToTables } from '../lib/realtimeShared';
import { useAuth } from '../context/AuthContext';

export const APPROVALS_CHANGED_EVENT = 'crm:approvals-changed';

/**
 * Number of registration requests the current user may decide. The server
 * (RLS) decides which requests are visible; Realtime pings trigger a refetch.
 */
export function usePendingApprovalsCount(): number {
  const { profile } = useAuth();
  const isManager = !!profile && profile.role !== 'TEAM_MEMBER';
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!isManager) return setCount(0);
    try {
      setCount((await approvalsApi.list({ status: 'PENDING', pageSize: 1 })).total);
    } catch {
      setCount(0);
    }
  }, [isManager]);

  useEffect(() => {
    void refresh();
    if (!isManager) return;
    // the shared channel of this tab (the requests screens listen to the same table): one subscription for all of them, kept while the user moves around
    const stopListening = listenToTables(['approval_requests'], () => void refresh());
    window.addEventListener(APPROVALS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(APPROVALS_CHANGED_EVENT, refresh);
      stopListening();
    };
  }, [isManager, refresh]);

  return count;
}
