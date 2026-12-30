import React, { useCallback, useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { LeadDemoStatus } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { BookDemoDialog } from '../demo-pipeline/BookDemo';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill } from '../team-member/pipeline/shared';

/**
 * The demo of a lead: its current or latest demo, the Business Associate and where it stands, and the CRM's own "Book demo" window (docs/DEMO_PIPELINE.md).
 * Rescheduling and the demo's notes stay in the demo screens. The database lets the same people read it who may book, so a role that cannot book is told so.
 */
export const LeadDemoTab: React.FC<{
  leadId: string;
  /** Raised by "Schedule demo": opens the booking window. */
  start?: number;
  onBooked?: () => void;
  onOverlay?: (open: boolean) => void;
}> = ({ leadId, start = 0, onBooked, onOverlay }) => {
  const [data, setData] = useState<LeadDemoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const load = useCallback(() => {
    setError(null);
    demoPipelineApi.leadDemo(leadId).then(setData, e => (e instanceof ApiError && e.status === 403 ? setClosed(userMessage(e)) : setError(userMessage(e))));
  }, [leadId]);
  useEffect(() => { setData(null); setClosed(null); load(); }, [load]);
  const ready = !!data;
  useEffect(() => { if (start && ready) setBooking(true); }, [start, ready]);
  useEffect(() => {
    onOverlay?.(booking);
    return () => onOverlay?.(false);
  }, [booking]); // eslint-disable-line react-hooks/exhaustive-deps

  if (closed) return <p className="text-xs text-slate-500" data-testid="demo-closed">{closed}</p>;
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <p className="text-xs text-slate-500">Loading the demo...</p>;
  const d = data.demo;
  return (
    <section aria-labelledby="demo-h" className="space-y-3" data-testid={d ? 'demo-section' : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="demo-h" className="text-sm font-bold text-slate-900">Demo</h3>
        <button type="button" className={btn.primary} onClick={() => setBooking(true)} data-testid="demo-book"><CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> Schedule demo</button>
      </div>
      {booking && <BookDemoDialog leadId={leadId} onClose={() => { setBooking(false); load(); }} onBooked={() => { load(); onBooked?.(); }} />}
      {!d ? <p className="text-xs text-slate-500" data-testid="demo-empty">No demo has been booked for this lead yet.</p> : (
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
        <div><dt className="text-slate-500">Status</dt><dd data-testid="demo-lifecycle"><Pill tone={d.lifecycle === 'COMPLETED' || d.lifecycle === 'CONVERTED' ? 'green' : d.lifecycle === 'CANCELLED' || d.lifecycle === 'NOT_INTERESTED' || d.lifecycle === 'CUSTOMER_DID_NOT_ATTEND' ? 'red' : 'indigo'}>{d.lifecycle.replace(/_/g, ' ').toLowerCase()}</Pill></dd></div>
        <div><dt className="text-slate-500">When</dt><dd className="font-medium text-slate-900">{fmtDateTime(d.startsAt)}</dd></div>
        <div><dt className="text-slate-500">Business Associate</dt><dd className="font-medium text-slate-900">{data.businessAssociate?.name ?? 'Not assigned'}</dd></div>
        <div><dt className="text-slate-500">Service</dt><dd className="font-medium text-slate-900">{d.service ?? 'Not set'}</dd></div>
        <div><dt className="text-slate-500">Language</dt><dd className="font-medium text-slate-900">{d.language ?? 'Not set'}</dd></div>
        <div><dt className="text-slate-500">Client did not attend</dt><dd className="font-medium text-slate-900">{d.noShow === 'CLIENT' ? 'Yes' : 'No'}</dd></div>
        {d.allocationReason && <div className="sm:col-span-2"><dt className="text-slate-500">Why this Business Associate</dt><dd className="font-medium text-slate-900">{d.allocationReason}</dd></div>}
      </dl>
      )}
    </section>
  );
};
