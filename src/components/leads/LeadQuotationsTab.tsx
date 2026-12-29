import React, { useCallback, useEffect, useState } from 'react';
import type { QuotationList, QuotationRow } from '../../../shared/contracts';
import { quotationsApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDate } from '../payments/PaymentBits';
import { ErrorBanner, Pill } from '../team-member/pipeline/shared';

const STATUS_TONE: Record<string, 'slate' | 'indigo' | 'orange' | 'green' | 'red'> = { DRAFT: 'slate', FINAL: 'indigo', SENT: 'indigo', ACCEPTED: 'green', REJECTED: 'red', EXPIRED: 'orange' };
const APPROVAL_LABEL: Record<string, string> = { PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Not approved' };
const inr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;

/**
 * The quotations of a lead, read only: the same list the Quotations screen shows, filtered to this lead. Making, approving and sending stay in that screen
 * (docs/QUOTATIONS.md), so a discount cannot skip its approval from here; the database decides which quotations the caller may see.
 */
export const LeadQuotationsTab: React.FC<{ leadId: string }> = ({ leadId }) => {
  const [data, setData] = useState<QuotationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    quotationsApi.list({ customerId: leadId, pageSize: 50 }).then(setData, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(() => { setData(null); load(); }, [load]);

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <p className="text-xs text-slate-500">Loading the quotations...</p>;
  if (data.items.length === 0) return <p className="text-xs text-slate-500" data-testid="quotes-empty">No quotation has been made for this lead yet.</p>;
  return (
    <section aria-labelledby="quotes-h" className="space-y-3" data-testid="quotes-section">
      <h3 id="quotes-h" className="text-sm font-bold text-slate-900">Quotations ({data.total})</h3>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {data.items.map((q: QuotationRow) => (
          <li key={q.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs" data-testid="quote-row">
            <span className="font-semibold text-slate-900">{q.number}{q.revision > 1 ? ` (revision ${q.revision})` : ''}</span>
            <Pill tone={STATUS_TONE[q.status] ?? 'slate'}>{q.status.toLowerCase()}</Pill>
            {q.needsApproval && q.approvalStatus !== 'NONE' && <span className="text-slate-600">{APPROVAL_LABEL[q.approvalStatus] ?? q.approvalStatus}</span>}
            <span className="ml-auto font-medium text-slate-900">{inr(q.total)}</span>
            <span className="text-slate-500">{fmtDate(q.sentAt ?? q.createdAt)}{q.owner ? `, ${q.owner.name}` : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};
