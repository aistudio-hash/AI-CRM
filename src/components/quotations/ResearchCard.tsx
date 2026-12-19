import React, { useCallback, useEffect, useState } from 'react';
import { Microscope, RefreshCw, Sparkles } from 'lucide-react';
import type { BaResearchStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { confirmAction } from '../feedback/AppFeedback';
import { dateText, tcBtn } from '../telecaller/ui';

const RUNNING = ['QUEUED', 'IN_PROGRESS'];

/**
 * The client's business research on the quotation page. The paid n8n research never starts by itself (not when a quotation is created,
 * opened, saved or finalised): only "Generate business research" here starts it, once, and the database refuses a second run while one is
 * waiting or running. Saved research is reused for the proposal; the quotation can be finalised without it.
 */
export const ResearchCard: React.FC<{ contactId: string; onReview?: () => void }> = ({ contactId, onReview }) => {
  const [s, setS] = useState<BaResearchStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); businessAssociateApi.researchStatus(contactId).then(setS, () => setS(null)); }, [contactId]);
  useEffect(load, [load]);

  const start = async () => {
    if (busy) return;
    if (!(await confirmAction({ title: 'Generate business research?', description: 'This runs the paid business research once for this client. It takes a few minutes; you can finalise the quotation meanwhile.', confirmLabel: 'Generate', cancelLabel: 'Cancel' }))) return;
    setBusy(true); setError(null);
    try { await businessAssociateApi.requestResearch(contactId); load(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  if (s === undefined) return null;
  const running = !!s?.job && RUNNING.includes(s.job.status);
  const saved = s?.report ?? null;
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center gap-3" data-testid="research-card">
      <Microscope className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
      <p className="text-sm text-slate-700 flex-1">
        {saved ? <><b>Business research saved</b> · {dateText(saved.createdAt)}. The proposal uses it; you can review and edit it before publishing.</>
          : running ? <><b>Business research is running.</b> The proposal picks it up when it is done.</>
          : <><b>No business research yet.</b> The proposal can use the client's details without it.</>}
      </p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {saved && onReview && <button type="button" className={tcBtn.secondary} onClick={onReview}>Review research</button>}
        {!saved && !running && <button type="button" className={tcBtn.primary} disabled={busy} onClick={() => void start()}><Sparkles className="w-4 h-4" aria-hidden="true" /> {busy ? 'Starting…' : 'Generate business research'}</button>}
        {running && <button type="button" className={tcBtn.secondary} onClick={load}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Check again</button>}
      </div>
    </div>
  );
};
