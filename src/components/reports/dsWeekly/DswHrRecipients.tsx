import React, { useCallback, useEffect, useState } from 'react';
import type { DswHrRecipients as Recipients } from '../../../../shared/contracts';
import { errorMessage } from '../../../lib/api/client';
import { dswApi } from '../../../lib/api/designStudioWeekly';
import { btn, Card, ErrorBanner, selectCls, Spinner } from '../../team-member/pipeline/shared';

/** The Superadmin names the HR members who receive the weekly reports sent to HR (20270328000100). Only active HR members can be named. */
export const DswHrRecipients: React.FC = () => {
  const [data, setData] = useState<Recipients | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); dswApi.hrRecipients().then(setData, e => setError(errorMessage(e))); }, []);
  useEffect(load, [load]);
  const set = async (id: string, allowed: boolean) => {
    setBusy(true); setError('');
    try { setData(await dswApi.setHrRecipient(id, allowed)); setPick(''); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Card className="p-4 space-y-3">
      <div>
        <h2 className="text-sm font-bold text-slate-900">HR recipients of weekly reports</h2>
        <p className="text-xs text-slate-500">The HR members who receive the reports a Department Head sends to HR, in HR &gt; Reports &gt; Department Weekly Reports.</p>
      </div>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!data && !error ? <Spinner /> : null}
      {data ? (
        <>
          {data.recipients.length === 0 ? <p className="text-sm text-amber-800">Nobody is named yet: a report cannot be sent to HR.</p> : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 text-sm" data-testid="dsw-hr-recipients">
              {data.recipients.map(r => (
                <li key={r.profileId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>{r.name} <span className="text-xs text-slate-500">{r.email}{r.active ? '' : ' · inactive'}</span></span>
                  <button type="button" className={btn.danger} onClick={() => void set(r.profileId, false)} disabled={busy}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select className={selectCls} value={pick} onChange={e => setPick(e.target.value)} aria-label="HR member to add">
              <option value="">Choose an HR member…</option>
              {data.candidates.map(c => <option key={c.profileId} value={c.profileId}>{c.name}</option>)}
            </select>
            <button type="button" className={btn.primary} onClick={() => void set(pick, true)} disabled={busy || !pick}>Add HR recipient</button>
          </div>
        </>
      ) : null}
    </Card>
  );
};
