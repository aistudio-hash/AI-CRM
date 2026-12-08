import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { CrocodialSchedulingRequest } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { dayText, clockText } from '../business-associate/SyncParts';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { tcBtn } from '../telecaller/ui';
import { BookDemoDialog } from './BookDemo';

/**
 * Appointo › My appointments, for the Telecaller: the leads they marked "Scheduled" in Crocodial that the sync could not book on its own
 * (migration 20270422000200). Either a detail was missing (the date and time, the product, who interprets) or the time asked for was not
 * free; the second case shows the next free times. "Book now" opens the usual booking, where every allocation rule applies again.
 * Nothing shows when there is nothing to complete (or before the migration is run: the API answers an empty list).
 */
const MISSING: Record<string, string> = { TIME: 'the date and time', PRODUCT: 'the product', INTERPRETER: 'who interprets' };

export const SchedulingRequestsPanel: React.FC<{ onBooked?: () => void }> = ({ onBooked }) => {
  const [items, setItems] = useState<CrocodialSchedulingRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => {
    demoPipelineApi.schedulingRequests().then(
      r => { if (alive.current) { setItems(r); setError(null); } },
      e => { if (alive.current) setError(errorMessage(e)); });
  }, []);
  useEffect(load, [load]);
  // the sync's notice (or a booking elsewhere) refreshes the list
  useLiveReload(load, ['notifications', 'ba_demos']);

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!items || items.length === 0) return null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60" aria-labelledby="sched-req-title" data-testid="scheduling-requests">
      <div className="px-4 pt-4">
        <h2 id="sched-req-title" className="text-sm font-bold text-slate-900">Marked Scheduled in Crocodial, not booked yet ({items.length})</h2>
        <p className="text-xs text-slate-600 mt-0.5">The CRM books these on its own once Crocodial has the date, the time and the product. You can also book them here now.</p>
      </div>
      <ul className="divide-y divide-amber-100 mt-2">
        {items.map(r => (
          <li key={r.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-3" data-testid="scheduling-request" data-lead-id={r.leadId}>
            <div className="min-w-0 text-sm">
              <div className="font-semibold text-slate-900 break-words">{r.company || r.leadName}{r.company ? <span className="font-normal text-slate-500"> · {r.leadName}</span> : null}</div>
              {r.outcome === 'PENDING_DETAILS' ? (
                <div className="text-xs text-amber-800 mt-0.5">Waiting for {r.missing.map(m => MISSING[m] ?? m.toLowerCase()).join(', ') || 'the scheduling details'}.</div>
              ) : (
                <div className="text-xs text-amber-800 mt-0.5">
                  {r.requestedAt ? `${dayText(r.requestedAt)}, ${clockText(r.requestedAt)} is not free. ` : 'The time asked for is not free. '}
                  {r.alternatives.length ? `Free: ${r.alternatives.map(a => a.localLabel).join(' · ')}` : 'No free time in the next few days.'}
                </div>
              )}
            </div>
            <button type="button" className={tcBtn.primary} onClick={() => setBooking(r.leadId)} aria-label={`Book the demo for ${r.company || r.leadName}`}>Book now</button>
          </li>
        ))}
      </ul>
      {booking && <BookDemoDialog leadId={booking} onClose={() => { setBooking(null); load(); }} onBooked={() => { onBooked?.(); }} />}
    </section>
  );
};
