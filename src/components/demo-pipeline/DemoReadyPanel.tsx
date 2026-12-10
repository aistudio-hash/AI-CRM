import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { TelecallerDemoRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { QualificationBadge, stampText } from '../business-associate/SyncParts';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { TELECALLER_CHANGED, tcBtn } from '../telecaller/ui';
import { BookDemoDialog } from './BookDemo';

/**
 * Appointo › My appointments, for the Telecaller: the leads that are Demo Ready (marked "Demo ready" in Crocodial, or "Demo required" in the
 * CRM) and have no demo booked yet. They are already with a Business Associate of the department (the hand-over keeps the lead id), who sees
 * them in their "To schedule" list. "Schedule demo" opens the usual booking, where the Telecaller may choose the Business Associate and the
 * slot; the lead becomes Demo Scheduled only when that booking is made. Reads the same rows as My Demos (status Demo Required).
 */
export const DemoReadyPanel: React.FC<{ onBooked?: () => void }> = ({ onBooked }) => {
  const [items, setItems] = useState<TelecallerDemoRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<TelecallerDemoRow | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => {
    businessAssociateApi.telecallerDemos({ status: 'DEMO_REQUIRED', page: 1, pageSize: 20 }).then(
      r => {
        if (!alive.current) return;
        const open = r.items.filter(d => !d.demo || (d.demo.status !== 'SCHEDULED' && d.demo.status !== 'RESCHEDULED'));
        setItems(open); setTotal(r.total - (r.items.length - open.length)); setError(null);
      },
      e => { if (alive.current) setError(errorMessage(e)); });
  }, []);
  useEffect(load, [load]);
  // a hand-over from the Crocodial sync, a booking by the Business Associate or another page wakes this list
  useLiveReload(load, ['notifications', 'customers', 'ba_demos'], [TELECALLER_CHANGED]);

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!items || items.length === 0) return null;
  return (
    <section className="rounded-2xl border border-rose-200 bg-rose-50/50" aria-labelledby="demo-ready-title" data-testid="demo-ready-panel">
      <div className="px-4 pt-4">
        <h2 id="demo-ready-title" className="text-sm font-bold text-slate-900">Demo Ready, not scheduled yet ({total})</h2>
        <p className="text-xs text-slate-600 mt-0.5">These leads are with the Business Associate. Book the demo here while you have the client's time; it shows on the Business Associate's dashboard and calendar at once.</p>
      </div>
      <ul className="divide-y divide-rose-100 mt-2">
        {items.map(d => (
          <li key={d.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-3" data-testid="demo-ready-lead" data-lead-id={d.leadId}>
            <div className="min-w-0 text-sm">
              <div className="font-semibold text-slate-900 break-words">{d.businessName || d.clientName}{d.businessName ? <span className="font-normal text-slate-500"> · {d.clientName}</span> : null}</div>
              <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                {d.phone && <span>{d.phone}</span>}
                <QualificationBadge value={d.leadTemperature} />
                <span>Business Associate: {d.businessAssociate?.name ?? 'not assigned'}</span>
                {d.demoStatusChangedAt && <span>Demo Ready since {stampText(d.demoStatusChangedAt)}</span>}
              </div>
            </div>
            <button type="button" className={tcBtn.primary} onClick={() => setBooking(d)} aria-label={`Schedule the demo for ${d.businessName || d.clientName}`}>Schedule demo</button>
          </li>
        ))}
      </ul>
      {booking && <BookDemoDialog leadId={booking.leadId} onClose={() => { setBooking(null); load(); }} onBooked={() => { onBooked?.(); }} />}
    </section>
  );
};
