import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eye } from 'lucide-react';
import type { ProposalList } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { proposalLink, proposalsApi } from '../../lib/api/proposals';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateText, tcBtn } from '../telecaller/ui';
import { inr } from '../business-associate/ui';
import { ProposalBadge } from './ProposalPanel';

/** Tracking of the Business Associate's web proposals: state, link, dates, views and the client's answer. Paged in the database. */
export const ProposalsPage: React.FC<{ onOpen: (quotationId: string) => void }> = ({ onOpen }) => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<ProposalList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    proposalsApi.list({ mine: true, page, pageSize }).then(setData, err => { setError(errorMessage(err)); setData({ total: 0, items: [] }); });
  }, [page, pageSize]);
  useEffect(load, [load]);
  const copy = async (id: string, token: string) => {
    try { await navigator.clipboard.writeText(proposalLink(token)); await proposalsApi.shared(id); setCopied(id); setTimeout(() => setCopied(null), 2500); load(); }
    catch (err) { setError(errorMessage(err)); }
  };
  return (
    <div className="space-y-5">
      <PageTitle title="Web proposals" subtitle="The personalised proposal links you published: who opened them and what the client answered." />
      {error && <ErrorBanner message={error} onRetry={load} />}
      <Card>
        {data === null ? <Spinner label="Loading proposals…" /> : data.items.length === 0 ? (
          <EmptyState title="No web proposal yet">Open a final quotation and use <b>Web proposal</b> to prepare and publish one.</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm min-w-[980px]">
                <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">{['Client', 'Quotation', 'Status', 'Amount', 'Published', 'Sent', 'Valid until', 'Views', 'Client response', ''].map(h => <th key={h} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map(p => (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3"><div className="font-semibold text-slate-900">{p.client?.company || p.client?.name || '-'}</div>{p.client?.company && <div className="text-xs text-slate-500">{p.client.name}</div>}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{p.quotationNo}{p.version > 0 ? ` · v${p.version}` : ''}</td>
                      <td className="px-4 py-3"><ProposalBadge state={p.state} paid={!!p.paidAt} />{p.whatsapp && <div className="text-[11px] text-slate-500 mt-1">WhatsApp: {p.whatsapp.status.toLowerCase().replace('_', ' ')}</div>}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{inr(p.total)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">{dateText(p.publishedAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">{dateText(p.sentAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">{dateText(p.expiresAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">{p.viewCount}{p.lastViewedAt ? <div className="text-[11px]">last {dateText(p.lastViewedAt)}</div> : null}</td>
                      <td className="px-4 py-3 text-slate-600 max-w-[220px]">{p.response === 'NONE' ? '-' : <><b>{p.response === 'ACCEPTED' ? 'Accepted' : 'Changes requested'}</b>{p.responseVersion ? ` (v${p.responseVersion})` : ''}{p.responseNote ? <div className="text-xs truncate" title={p.responseNote}>{p.responseNote}</div> : null}</>}</td>
                      <td className="px-4 py-3 whitespace-nowrap"><div className="flex gap-1.5">
                        <button type="button" className={tcBtn.row} onClick={() => onOpen(p.quotationId)} aria-label={`Open ${p.quotationNo}`}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> Open</button>
                        {p.version > 0 && (!p.expired || p.response === 'ACCEPTED') && <button type="button" className={tcBtn.row} onClick={() => void copy(p.id, p.token)} aria-label={`Copy the link of ${p.quotationNo}`}><Copy className="w-3.5 h-3.5" aria-hidden="true" /> {copied === p.id ? 'Copied' : 'Link'}</button>}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={pageSize} total={data.total} noun="proposals" onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </Card>
    </div>
  );
};
