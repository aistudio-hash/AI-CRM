import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, Pencil, Plus } from 'lucide-react';
import type { QuotationList } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { quotationClientsApi, quotationsApi } from '../../lib/api/endpoints';
import { FEED_PAGE_SIZE } from '../../lib/paging';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateText, tcBtn, tcSelect } from '../telecaller/ui';
import { QuotationEditor } from '../business-associate/QuotationPage';
import { DocBadge, approvalBadge, inr, openFile } from '../business-associate/ui';
import { NegotiationsPanel, QuotationTabs, useNegotiations, type QuotationTab } from './NegotiationsPanel';
import { companyQuotationSource, companyWebQuotationSource } from './sources';

const STATUSES: [string, string][] = [['', 'All statuses'], ['DRAFT', 'Draft'], ['FINAL', 'Final'], ['SENT', 'Sent'], ['ACCEPTED', 'Accepted'], ['REJECTED', 'Rejected'], ['EXPIRED', 'Expired']];

/**
 * Quotations of every sales role (Team Member, Team Lead, Department Head, CEO, MD) in the company's one standard format. The list shows what
 * the person may see (their own; a head's team or department; a CEO's departments; the MD everything), paged; an "Approvals" tab lists the
 * discounts waiting for the caller's decision (the CEO, the MD). A quotation opens in the complete web flow (client details, business research,
 * cart, proposal link) for everyone the database allows it to, and in the earlier PDF flow for the others or before migration 20270616000100 is run.
 */
export const QuotationsPage: React.FC<{ canApprove?: boolean; negotiationFor?: string }> = ({ canApprove = false, negotiationFor }) => {
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'edit'; id: string | null }>({ kind: 'list' });
  const [tab, setTab] = useState<QuotationTab>(negotiationFor ? 'negotiations' : 'all');
  const { data: negotiations, load: recount } = useNegotiations(false);
  const [web, setWeb] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadFlow = useCallback(() => { setError(null); quotationClientsApi.workflow().then(w => setWeb(w.webProposal), e => setError(errorMessage(e))); }, []);
  useEffect(loadFlow, [loadFlow]);
  if (view.kind === 'edit') {
    if (web === null) return error ? <ErrorBanner message={error} onRetry={loadFlow} /> : <Spinner label="Loading the quotation…" />;
    return <QuotationEditor source={web ? companyWebQuotationSource : companyQuotationSource} id={view.id} contactId={null} closeLabel="Back to quotations" onClose={() => setView({ kind: 'list' })} onOpen={id => setView({ kind: 'edit', id })} />;
  }
  return (
    <div className="space-y-5">
      <PageTitle title="Quotations" subtitle={web ? 'Build client quotations, then share them as a personalised web proposal. A discount needs the CEO\'s approval.' : 'Quotations for your leads and customers in the company\'s standard format. A discount needs the CEO\'s approval before the PDF.'}
        actions={<button type="button" className={tcBtn.primary} onClick={() => setView({ kind: 'edit', id: null })}><Plus className="w-4 h-4" aria-hidden="true" /> New quotation</button>} />
      <QuotationTabs tab={tab} pending={negotiations?.pending ?? 0} approvals={canApprove} onSelect={setTab} />
      {tab === 'negotiations' ? <NegotiationsPanel mine={false} openFor={negotiationFor} onEdit={id => setView({ kind: 'edit', id })} onChanged={recount} />
        : <QuotationTable key={tab} approvals={tab === 'approvals'} fixed={tab === 'all' || tab === 'approvals' ? undefined : tab} onOpen={id => setView({ kind: 'edit', id })} />}
    </div>
  );
};

const QuotationTable: React.FC<{ approvals: boolean; fixed?: string; onOpen: (id: string) => void }> = ({ approvals, fixed, onOpen }) => {
  const [status, setStatus] = useState(fixed ?? '');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<QuotationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    quotationsApi.list({ status: approvals ? undefined : status || undefined, approval: approvals ? 'PENDING' : undefined, page, pageSize: FEED_PAGE_SIZE })
      .then(setData, err => (setError(errorMessage(err)), setData({ total: 0, items: [] })));
  }, [approvals, status, page]);
  useEffect(load, [load]);
  const download = async (id: string) => { const m = await openFile(() => quotationsApi.file(id, 'download')); if (m) setError(m); };
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!approvals && !fixed && (
        <div className="flex flex-wrap gap-2">
          <select className={`${tcSelect} w-auto`} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} aria-label="Status">
            {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      )}
      <Card>
        {data === null ? <Spinner label="Loading quotations…" /> : data.items.length === 0 ? (
          <EmptyState title={approvals ? 'Nothing to approve' : 'No quotation yet'}>{approvals ? 'Discounts waiting for your approval appear here.' : 'Create the first quotation for one of your leads or customers.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm min-w-[860px]">
              <thead><tr className="text-left text-[11px] text-slate-500 bg-slate-50/60">{['Quotation', 'Client', 'Made by', 'Status', 'Total', 'Valid until', 'Updated', 'Actions'].map(h => <th key={h} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(q => (
                  <tr key={q.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{q.number} · r{q.revision}</td>
                    <td className="px-4 py-3"><div className="font-semibold text-slate-900 text-[13px]">{q.client}</div>{q.company && <div className="text-xs text-slate-500">{q.company}</div>}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{q.isMine ? 'You' : q.owner?.name ?? '-'}</td>
                    <td className="px-4 py-3"><DocBadge status={q.status} aiGenerated={q.aiGenerated} reviewed={q.reviewed} approval={approvalBadge(q)} /></td>
                    <td className="px-4 py-3 whitespace-nowrap">{inr(q.total)}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(q.validUntil)}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(q.updatedAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button type="button" className={tcBtn.row} onClick={() => onOpen(q.id)} aria-label={`Open ${q.number} revision ${q.revision}`}>{q.status === 'DRAFT' && q.isMine ? <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />} {approvals ? 'Review' : q.status === 'DRAFT' && q.isMine ? 'Edit' : 'View'}</button>
                        {q.hasPdf && <button type="button" className={tcBtn.row} onClick={() => void download(q.id)} aria-label={`Download ${q.number}`}><Download className="w-3.5 h-3.5" aria-hidden="true" /> PDF</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data && data.total > FEED_PAGE_SIZE && <Pager page={page} pageSize={FEED_PAGE_SIZE} total={data.total} noun="quotations" onPage={setPage} />}
    </>
  );
};
