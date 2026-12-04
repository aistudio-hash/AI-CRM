import React, { useCallback, useEffect, useState } from 'react';
import type { CrocodialRefreshCapabilities } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { CrocodialActivityPanel } from './CrocodialActivity';
import { CrocodialLeadsPanel } from './CrocodialLeads';
import { CrocodialTeamPanel } from './CrocodialTeamPanel';

/** The menu id of the Crocodial page every Sales and Support dashboard has (design 2026-12-04, 5.5). */
export const CROCODIAL_SECTION_NAV_ID = 'crocodial-section';

const NOT_CONNECTED = "Your Crocodial account isn't connected yet. Ask your administrator.";
const WAITING = 'Your Crocodial account is waiting for administrator approval.';

interface View { self: boolean; team: boolean; selfState: CrocodialRefreshCapabilities['self']['state'] | null }

/**
 * The Crocodial page: the person's own calls when their Crocodial account is connected, the people they oversee when they are a manager
 * (the existing panels, read through the same database checks), and otherwise one line saying it is not connected yet. It never shows an
 * empty page or zeros. Performance scoring from Crocodial comes later.
 */
export const CrocodialSection: React.FC = () => {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    setView(null);
    Promise.allSettled([crocodialApi.refreshCapabilities(), crocodialApi.me()]).then(([capsR, meR]) => {
      const caps = capsR.status === 'fulfilled' ? capsR.value : null;
      // a person connected before the capabilities existed (an older database) still gets their own page
      const meEnabled = meR.status === 'fulfilled' && !!meR.value.enabled;
      if (!caps && !meEnabled && capsR.status === 'rejected') {
        const e = capsR.reason;
        setError(e instanceof ApiError ? e.message : 'Crocodial could not be loaded. Check your connection.');
        return;
      }
      const self = meEnabled || (!!caps && caps.active && caps.self.state === 'CONNECTED');
      const team = !!caps && caps.kind !== 'EMPLOYEE' && caps.active && (caps.eligible ?? (caps.departments.length > 0 || !!caps.team?.people));
      setView({ self, team, selfState: caps?.self.state ?? null });
    });
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-5" data-testid="crocodial-section">
      <PageTitle title="Crocodial" subtitle="Your calls from the Crocodial app (read-only)." />
      {error ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error} <button type="button" className="underline font-semibold" onClick={load}>Try again</button>
        </p>
      ) : !view ? (
        <p role="status" className="text-sm text-slate-500">Loading Crocodial…</p>
      ) : (
        <>
          {view.self && (
            <>
              <CrocodialActivityPanel title="My Crocodial Activity" />
              <CrocodialLeadsPanel title="My Crocodial Leads" hideWhenOff={false} />
            </>
          )}
          {view.team && <CrocodialTeamPanel title="Team Crocodial Activity" />}
          {!view.self && !view.team && (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700" data-testid="croc-section-not-connected">
              {view.selfState === 'PENDING_APPROVAL' ? WAITING : NOT_CONNECTED}
            </p>
          )}
        </>
      )}
    </div>
  );
};
