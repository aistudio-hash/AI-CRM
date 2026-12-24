import React, { useCallback, useEffect, useState } from 'react';
import { Microscope, RefreshCw, Sparkles } from 'lucide-react';
import type { BaResearchStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { confirmAction } from '../feedback/AppFeedback';
import { dateText, tcBtn } from '../telecaller/ui';
import type { ResearchAccess } from './sources';

const RUNNING = ['QUEUED', 'IN_PROGRESS'];
/** n8n answers within minutes; a run with no answer for this long may be stopped and started again (the database checks the same 30 minutes). */
const STUCK_MS = 30 * 60_000;

/**
 * The client's business research on the quotation page. The paid n8n research never starts by itself (not when a client is chosen or a quotation is
 * created, opened, saved or finalised): only "Generate Business Research" here starts it, once, and the database refuses a second run while one is
 * waiting or running. Saved research is reused for the proposal; the quotation can be finalised without it.
 */
export const ResearchCard: React.FC<{ access: ResearchAccess; clientKey: string; onReview?: () => void; reviewing?: boolean; readOnly?: boolean }> = ({ access, clientKey, onReview, reviewing, readOnly }) => {
  const [s, setS] = useState<BaResearchStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); access.status(clientKey).then(setS, e => { setS(null); setError(errorMessage(e)); }); }, [access, clientKey]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); load(); } catch (e) { const m = errorMessage(e); access.status(clientKey).then(setS, () => undefined); setError(m); } finally { setBusy(false); }
  };
  const start = async () => {
    if (busy) return;
    if (!(await confirmAction({ title: 'Generate business research?', description: 'This runs the paid business research once for this client. It takes a few minutes; you can finalise the quotation meanwhile.', confirmLabel: 'Generate', cancelLabel: 'Cancel' }))) return;
    await run(() => access.request(clientKey));
  };

  if (s === undefined) return null;
  const job = s?.job ?? null;
  const running = !!job && RUNNING.includes(job.status);
  const stuck = running && Date.now() - Date.parse(job.startedAt ?? job.createdAt) > STUCK_MS;
  const saved = s?.report ?? null;
  const state = saved ? ['Saved', 'bg-emerald-50 text-emerald-700'] : running ? ['Running', 'bg-blue-50 text-blue-700'] : s ? ['Not generated', 'bg-slate-200 text-slate-700'] : null;
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center gap-3" data-testid="research-card">
      <Microscope className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
      <div className="text-sm text-slate-700 flex-1 min-w-0">
        <p className="flex flex-wrap items-center gap-2"><b className="text-slate-900">Business Research</b>
          {state && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state[1]}`}>{state[0]}</span>}
          {saved && <span className="text-xs text-slate-500">Saved on {dateText(saved.createdAt)}</span>}</p>
        <p className="mt-0.5">
          {saved ? 'Research is available for this client and will be used in the personalised proposal.'
            : running ? 'The research is running. The proposal uses it when it is done.'
            : s ? 'No business research yet. The proposal can use the client\'s details without it.'
            : 'The research could not be checked right now.'}
        </p>
        {!saved && !error && job?.status === 'FAILED' && <p className="mt-0.5 text-xs text-amber-800">The last run did not finish{job.error ? `: ${job.error}` : '.'}</p>}
        {error && <p role="alert" className="mt-0.5 text-rose-700">{error}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {saved && onReview && <button type="button" className={tcBtn.secondary} onClick={onReview} aria-expanded={reviewing}>{reviewing ? 'Close Research' : 'Review Research'}</button>}
        {s && !saved && !running && !readOnly && <button type="button" className={tcBtn.primary} disabled={busy} onClick={() => void start()}><Sparkles className="w-4 h-4" aria-hidden="true" /> {busy ? 'Starting…' : 'Generate Business Research'}</button>}
        {(running || !s) && <button type="button" className={tcBtn.secondary} disabled={busy} onClick={load}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Check again</button>}
        {stuck && !readOnly && access.cancel && <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => void run(() => access.cancel!(clientKey))}>Stop this run</button>}
      </div>
    </div>
  );
};
