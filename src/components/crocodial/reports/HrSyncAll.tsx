import React, { useCallback, useState } from 'react';
import type { CrocodialRefreshRequest, HrSyncStatus } from '../../../../shared/contracts';
import { crocodialApi } from '../../../lib/api/endpoints';
import { CrocodialRefreshControl } from '../CrocodialRefreshControl';

/**
 * HR > Crocodial Activity > "Sync All Employee Data": the same read as an employee's "Sync My Data" (the existing refresh, scope HR), for every connected
 * employee HR may read in Sales and Support. The button, its progress and "Last synced" are the existing refresh control; once the read has finished the
 * figures reload (onCompleted) and each employee's result is listed here, so an employee whose data could not be read is named.
 */
const STATE_TEXT: Record<string, string> = {
  UP_TO_DATE: 'Synchronised', SYNC_FAILED: 'Sync failed', PARTIALLY_SYNCED: 'Partly synchronised', RATE_LIMITED: 'Crocodial asked us to slow down',
  TOKEN_MISSING: 'Connection needs the administrator', TOKEN_INVALID: 'Connection needs the administrator', DATA_UNAVAILABLE: 'Connection unavailable',
  NOT_SYNCED: 'No data read yet', SYNCING: 'Syncing', REFRESH_QUEUED: 'Waiting'
};

export const HrSyncAll: React.FC<{ lastSyncAt: string | null; onCompleted: () => void; label?: string; hideUnknownLast?: boolean }> = ({ lastSyncAt, onCompleted, label = 'Sync All Employee Data', hideUnknownLast }) => {
  const [status, setStatus] = useState<HrSyncStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const onRequest = useCallback((r: CrocodialRefreshRequest) => {
    if (r.id !== asked) { setAsked(r.id); setStatus(null); setFailed(false); }
    // the per-employee result once the read is over (also for "up to date": nothing needed reading)
    if (r.finished) crocodialApi.hrSyncStatus(r.id).then(s => { setStatus(s); setFailed(false); }).catch(() => setFailed(true));
  }, [asked]);

  const bad = status?.employees.filter(e => e.state !== 'UP_TO_DATE') ?? [];
  const ok = (status?.employees.length ?? 0) - bad.length;
  return (
    <div className="flex flex-col gap-1.5 sm:items-end" data-testid="hr-sync-all">
      <CrocodialRefreshControl scope="HR" label={label} hideUnknownLast={hideUnknownLast} lastSyncAt={lastSyncAt} variant="primary" onCompleted={onCompleted} onRequest={onRequest} />
      {status ? (
        <div className="max-w-md text-[11px] text-slate-600 sm:text-right" data-testid="hr-sync-result">
          <p className={bad.length ? 'text-amber-700' : 'text-emerald-700'}>
            {bad.length === 0 ? `All ${ok} connected employee${ok === 1 ? '' : 's'} synchronised.` : `${ok} of ${status.employees.length} connected employees synchronised; ${bad.length} could not be.`}
          </p>
          {bad.length ? (
            <ul className="mt-0.5 space-y-0.5" aria-label="Employees whose data could not be synchronised">
              {bad.map(e => <li key={e.profileId} data-testid="hr-sync-failure"><span className="font-semibold">{e.name}</span>{e.departmentName ? ` (${e.departmentName})` : ''}: {STATE_TEXT[e.state] ?? e.state}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
      {failed ? <p className="text-[11px] text-slate-500">The per-employee result could not be loaded.</p> : null}
    </div>
  );
};
export default HrSyncAll;
