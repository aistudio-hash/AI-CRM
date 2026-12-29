import React, { useCallback, useEffect, useState } from 'react';
import type { LeadDemoStatus } from '../../../shared/contracts';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { ErrorBanner, Pill } from '../team-member/pipeline/shared';

/**
 * The demo of a lead, read only: its current or latest demo, the Business Associate and where it stands. It shows what the demo pipeline already holds
 * (docs/DEMO_PIPELINE.md): booking, rescheduling and notes stay in the demo screens. The database decides who may see it (the same people who may book).
 */
export const LeadDemoTab: React.FC<{ leadId: string }> = ({ leadId }) => {
  const [data, setData] = useState<LeadDemoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    demoPipelineApi.leadDemo(leadId).then(setData, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(() => { setData(null); load(); }, [load]);

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <p className="text-xs text-slate-500">Loading the demo...</p>;
  const d = data.demo;
  if (!d) return <p className="text-xs text-slate-500" data-testid="demo-empty">No demo has been booked for this lead yet.</p>;
  return (
    <section aria-labelledby="demo-h" className="space-y-3" data-testid="demo-section">
      <h3 id="demo-h" className="text-sm font-bold text-slate-900">Demo</h3>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
        <div><dt className="text-slate-500">Status</dt><dd data-testid="demo-lifecycle"><Pill tone={d.lifecycle === 'COMPLETED' || d.lifecycle === 'CONVERTED' ? 'green' : d.lifecycle === 'CANCELLED' || d.lifecycle === 'NOT_INTERESTED' || d.lifecycle === 'CUSTOMER_DID_NOT_ATTEND' ? 'red' : 'indigo'}>{d.lifecycle.replace(/_/g, ' ').toLowerCase()}</Pill></dd></div>
        <div><dt className="text-slate-500">When</dt><dd className="font-medium text-slate-900">{fmtDateTime(d.startsAt)}</dd></div>
        <div><dt className="text-slate-500">Business Associate</dt><dd className="font-medium text-slate-900">{data.businessAssociate?.name ?? 'Not assigned'}</dd></div>
        <div><dt className="text-slate-500">Service</dt><dd className="font-medium text-slate-900">{d.service ?? 'Not set'}</dd></div>
        <div><dt className="text-slate-500">Language</dt><dd className="font-medium text-slate-900">{d.language ?? 'Not set'}</dd></div>
        <div><dt className="text-slate-500">Client did not attend</dt><dd className="font-medium text-slate-900">{d.noShow === 'CLIENT' ? 'Yes' : 'No'}</dd></div>
        {d.allocationReason && <div className="sm:col-span-2"><dt className="text-slate-500">Why this Business Associate</dt><dd className="font-medium text-slate-900">{d.allocationReason}</dd></div>}
      </dl>
    </section>
  );
};
