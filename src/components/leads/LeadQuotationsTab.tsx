import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { QuotationList, QuotationRow } from '../../../shared/contracts';
import { quotationsApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { lazyPage } from '../../lib/lazyPage';
import { fmtDate } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill } from '../team-member/pipeline/shared';

const STATUS_TONE: Record<string, 'slate' | 'indigo' | 'orange' | 'green' | 'red'> = { DRAFT: 'slate', FINAL: 'indigo', SENT: 'indigo', ACCEPTED: 'green', REJECTED: 'red', EXPIRED: 'orange' };
const APPROVAL_LABEL: Record<string, string> = { PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Not approved' };
const inr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;

// the editor brings the catalogue, the cart and the proposal screens: only loaded when a quotation is opened
const LeadQuotationEditor = lazyPage(() => import('./LeadQuotationEditor'), 'LeadQuotationEditor');

/**
 * The quotations of a lead: the same list the Quotations screen shows, filtered to this lead. "New quotation" and "Open" use that screen's own editor
 * (docs/QUOTATIONS.md), so a discount cannot skip its approval from here; the database decides which quotations the caller may see and make.
 */
export const LeadQuotationsTab: React.FC<{
  leadId: string;
  /** Raised by "Create quotation": opens a new one. */
  start?: number;
  onChanged?: () => void;
  onOverlay?: (open: boolean) => void;
}> = ({ leadId, start = 0, onChanged, onOverlay }) => {
  const [data, setData] = useState<QuotationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    quotationsApi.list({ customerId: leadId, pageSize: 50 }).then(setData, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(() => { setData(null); load(); }, [load]);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  useEffect(() => { if (start) setEditing({ id: null }); }, [start]);
  useEffect(() => {
    onOverlay?.(!!editing);
    return () => onOverlay?.(false);
  }, [!!editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = <button type="button" className={btn.primary} onClick={() => setEditing({ id: null })} data-testid="quote-new"><Plus className="w-3.5 h-3.5" aria-hidden="true" /> New quotation</button>;

  let body: React.ReactNode;
  if (error) body = <ErrorBanner message={error} onRetry={load} />;
  else if (!data) body = <p className="text-xs text-slate-500">Loading the quotations...</p>;
  else if (data.items.length === 0) body = <><p className="text-xs text-slate-500" data-testid="quotes-empty">No quotation has been made for this lead yet.</p>{create}</>;
  else {
    body = (
      <section aria-labelledby="quotes-h" className="space-y-3" data-testid="quotes-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="quotes-h" className="text-sm font-bold text-slate-900">Quotations ({data.total})</h3>
          {create}
        </div>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {data.items.map((q: QuotationRow) => (
            <li key={q.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs" data-testid="quote-row">
              <span className="font-semibold text-slate-900">{q.number}{q.revision > 1 ? ` (revision ${q.revision})` : ''}</span>
              <Pill tone={STATUS_TONE[q.status] ?? 'slate'}>{q.status.toLowerCase()}</Pill>
              {q.needsApproval && q.approvalStatus !== 'NONE' && <span className="text-slate-600">{APPROVAL_LABEL[q.approvalStatus] ?? q.approvalStatus}</span>}
              <span className="ml-auto font-medium text-slate-900">{inr(q.total)}</span>
              <span className="text-slate-500">{fmtDate(q.sentAt ?? q.createdAt)}{q.owner ? `, ${q.owner.name}` : ''}</span>
              <button type="button" className={btn.secondary} onClick={() => setEditing({ id: q.id })} aria-label={`Open quotation ${q.number}`}>Open</button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  // the editor keeps its place while the list behind it loads, so nothing typed in it is lost
  return (
    <div className="space-y-3">
      {editing && <LeadQuotationEditor leadId={leadId} quotationId={editing.id} onClose={() => { setEditing(null); load(); onChanged?.(); }} />}
      {body}
    </div>
  );
};
