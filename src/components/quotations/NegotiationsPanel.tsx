import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, ExternalLink, MessageCircle, Pencil, Phone, Send, XCircle } from 'lucide-react';
import type { Negotiation, NegotiationDetail, NegotiationList } from '../../../shared/contracts';
import { useNotificationSignal } from '../../context/NotificationContext';
import { errorMessage } from '../../lib/api/client';
import { negotiationsApi, proposalLink } from '../../lib/api/proposals';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, tcBtn, tcInput } from '../telecaller/ui';
import { inr } from '../business-associate/ui';
import { MESSAGE_LABEL, NEGOTIATION_NOTIFICATIONS, NEGOTIATION_STATUS, isWaiting } from './negotiationShared';

const PAGE = 20;
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const nameOf = (n: Negotiation) => n.client?.company || n.client?.name || 'Client';
const StatusBadge: React.FC<{ n: Negotiation }> = ({ n }) => {
  const [label, cls] = NEGOTIATION_STATUS[n.status];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset ${cls}`}>{n.closed ? 'Accepted by client' : label}</span>;
};

/** The first page of negotiations: the tab's badge and the list. Read again when a negotiation notification arrives. */
export function useNegotiations(mine: boolean, page = 1) {
  const [data, setData] = useState<NegotiationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signal = useNotificationSignal(NEGOTIATION_NOTIFICATIONS);
  const load = useCallback(() => {
    setError(null);
    negotiationsApi.list({ mine, page, pageSize: PAGE }).then(setData, e => { setError(errorMessage(e)); setData(d => d ?? { total: 0, pending: 0, items: [] }); });
  }, [mine, page]);
  useEffect(load, [load, signal]);
  return { data, error, load };
}

export type QuotationTab = 'all' | 'DRAFT' | 'SENT' | 'negotiations' | 'ACCEPTED' | 'approvals';
/** The filters of a quotation list, with the number of negotiations waiting for an answer. */
export const QuotationTabs: React.FC<{ tab: QuotationTab; pending: number; approvals?: boolean; onSelect: (t: QuotationTab) => void }> = ({ tab, pending, approvals, onSelect }) => (
  <WorkspaceTabs label="Quotation lists" active={tab} onSelect={id => onSelect(id as QuotationTab)}
    tabs={[{ id: 'all', label: 'All quotations' }, { id: 'DRAFT', label: 'Drafts' }, { id: 'SENT', label: 'Published' }, { id: 'negotiations', label: 'Negotiations', badge: pending },
      { id: 'ACCEPTED', label: 'Accepted' }, ...(approvals ? [{ id: 'approvals', label: 'Approvals' }] : [])]} />
);

const ContactClient: React.FC<{ n: Negotiation }> = ({ n }) => {
  if (!n.client?.phone) return <span className="text-xs text-slate-500">No mobile number on the CRM record</span>;
  const text = encodeURIComponent(`Hello ${n.client.name.split(' ')[0]}, about your quotation ${n.quotationNo}: `);
  return (
    <>
      <a className={tcBtn.row} href={`https://wa.me/91${n.client.phone}?text=${text}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp</a>
      <a className={tcBtn.row} href={`tel:+91${n.client.phone}`}><Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call</a>
    </>
  );
};

/**
 * Negotiation requests of the person's own quotations (`mine`) or those they may see: what was quoted, what the client expects and their words,
 * the ones waiting for an answer first. "View & Respond" opens the conversation.
 */
export const NegotiationsPanel: React.FC<{ mine: boolean; openFor?: string | null; onEdit: (quotationId: string) => void; onChanged?: () => void }> = ({ mine, openFor, onEdit, onChanged }) => {
  const [page, setPage] = useState(1);
  const { data, error, load } = useNegotiations(mine, page);
  const [open, setOpen] = useState<string | null>(null);
  const [wanted, setWanted] = useState(openFor ?? null);
  // a notification names the quotation: open its negotiation once the list is here
  useEffect(() => { setWanted(openFor ?? null); }, [openFor]);
  useEffect(() => {
    if (!wanted || !data) return;
    const n = data.items.find(x => x.quotationId === wanted);
    if (n) setOpen(n.id);
    setWanted(null);
  }, [wanted, data]);
  const changed = () => { load(); onChanged?.(); };
  if (open) return <NegotiationView key={open} id={open} onBack={() => { setOpen(null); changed(); }} onEdit={onEdit} />;
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Negotiation requests</h2>
        {data && <span className="text-sm font-semibold text-amber-700">{data.pending} pending</span>}
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {data === null ? <Card><Spinner label="Loading negotiations…" /></Card> : data.items.length === 0 ? (
        !error && <Card><EmptyState title="No negotiation yet">When a client negotiates on their proposal link, the request appears here.</EmptyState></Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2" data-testid="negotiations">
          {data.items.map(n => (
            <li key={n.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4" data-testid="negotiation">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-bold text-slate-900 truncate">{nameOf(n)}</p><p className="text-xs text-slate-500">{n.quotationNo} · {when(n.updatedAt)}</p></div>
                <StatusBadge n={n} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div><dt className="text-xs text-slate-500">Quoted amount</dt><dd className="text-lg font-bold tabular-nums text-slate-900">{inr(n.quoted)}</dd></div>
                <div><dt className="text-xs text-slate-500">Client's expected amount</dt><dd className="text-lg font-bold tabular-nums text-blue-700">{n.expectedAmount === null ? 'Not given' : inr(n.expectedAmount)}</dd></div>
              </dl>
              {n.message && <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2"><p className="text-xs text-slate-500">Client message</p><p className="text-sm text-slate-800 line-clamp-3 break-words">{n.message}</p></div>}
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                <button type="button" className={tcBtn.primary} onClick={() => setOpen(n.id)} aria-label={`${isWaiting(n.status) && n.isMine ? 'View and respond to' : 'View'} ${n.quotationNo}`}>{isWaiting(n.status) && n.isMine ? 'View & Respond' : 'View'}</button>
                <ContactClient n={n} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > PAGE && <Pager page={page} pageSize={PAGE} total={data.total} noun="negotiations" onPage={setPage} />}
    </div>
  );
};

type Action = 'ACCEPT' | 'COUNTER' | 'DECLINE' | 'MESSAGE';
const DONE: Record<Action, string> = {
  ACCEPT: 'Price approved. The client sees it on the same link and can accept it.', COUNTER: 'Counteroffer sent. The client sees it on the same link.',
  DECLINE: 'Request declined. The client sees your reason on the same link.', MESSAGE: 'Message added to the conversation.'
};

const NegotiationView: React.FC<{ id: string; onBack: () => void; onEdit: (quotationId: string) => void }> = ({ id, onBack, onEdit }) => {
  const [n, setN] = useState<NegotiationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [amount, setAmount] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const signal = useNotificationSignal(NEGOTIATION_NOTIFICATIONS);
  // the owner's reading puts a new request under review (the database ignores anyone else's)
  const load = useCallback(() => { negotiationsApi.review(id).then(d => { setN(d); setError(null); }, e => setError(errorMessage(e))); }, [id]);
  useEffect(load, [load, signal]);

  const choose = (a: Action) => { setAction(a); setError(null); setNotice(null); setText(''); setAmount(''); };
  const send = async () => {
    if (!n || !action || busy) return;
    const value = Number(amount.replace(/[,\s₹]/g, ''));
    if (action === 'COUNTER' && !(value > 0)) { setError('Enter the revised total in rupees.'); return; }
    if ((action === 'DECLINE' || action === 'MESSAGE') && text.trim().length < 3) { setError(action === 'DECLINE' ? 'Give the client a reason.' : 'Write a message.'); return; }
    setBusy(true); setError(null);
    try {
      const d = await negotiationsApi.respond(n.id, { action, amount: action === 'COUNTER' ? value : undefined, message: text.trim() || undefined, seen: n.lastSeq });
      setN(d); setNotice(DONE[action]); setAction(null);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const back = <button type="button" className={tcBtn.row} onClick={onBack}><ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Negotiations</button>;
  if (!n) return <div className="space-y-4">{back}{error ? <ErrorBanner message={error} onRetry={load} /> : <Card><Spinner label="Loading the negotiation…" /></Card>}</div>;
  const waiting = isWaiting(n.status);
  const canAnswer = n.isMine && !n.closed;
  const allowed = n.expectedAmount !== null && n.expectedAmount >= n.lowest;
  const fact = (label: string, value: React.ReactNode) => <div><dt className="text-xs text-slate-500">{label}</dt><dd className="font-bold tabular-nums text-slate-900">{value}</dd></div>;
  return (
    <div className="space-y-4" data-testid="negotiation-detail">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold text-slate-900">{nameOf(n)}</h2>
          <p className="text-sm text-slate-600">{[n.client?.company ? n.client.name : null, n.client?.phone ? `+91 ${n.client.phone}` : null, n.quotationNo].filter(Boolean).join(' · ')}</p></div>
        <StatusBadge n={n} />
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</p>}
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr] items-start">
        <div className="space-y-4">
          <Card>
            <dl className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3">
              {fact(n.addons.length ? 'Quotation with added services' : 'Original quotation', inr(n.quoted))}
              {fact(n.negotiated !== null ? 'Agreed price now' : 'Discount now', n.negotiated !== null ? inr(n.negotiated) : n.offerPct ? `${n.offerPct}% (client pays ${inr(n.payable)})` : 'None')}
              {fact("Client's expected amount", <span className="text-blue-700">{n.expectedAmount === null ? 'Not given' : inr(n.expectedAmount)}</span>)}
              {n.isMine && fact('Lowest you can approve', inr(n.lowest))}
              {fact('Version on the link', `v${n.version}`)}
            </dl>
            <p className="px-4 pb-4 text-xs text-slate-500">Amounts include GST where it applies. The lowest amount comes from the approved discount limit of each service.</p>
          </Card>
          <Card>
            <h3 className="px-4 pt-4 text-sm font-bold text-slate-900">Services</h3>
            <ul className="divide-y divide-slate-100 px-4 pb-3 text-sm">
              {n.items.map((i, k) => <li key={k} className="flex justify-between gap-3 py-2"><span className="min-w-0">{i.name}{i.plan ? ` · ${i.plan}` : ''}{i.quantity > 1 ? ` × ${i.quantity}` : ''}{i.discountPct > 0 ? ` · ${i.discountPct}% off` : ''}</span><span className="font-semibold tabular-nums whitespace-nowrap">{inr(i.total)}</span></li>)}
              {n.addons.map((a, k) => <li key={`a${k}`} className="flex justify-between gap-3 py-2"><span className="min-w-0">{a.service}{a.plan ? ` · ${a.plan}` : ''} <em className="not-italic text-xs font-semibold text-blue-700">added by the client</em></span><span className="font-semibold tabular-nums whitespace-nowrap">{inr(a.price + a.gst)}</span></li>)}
            </ul>
          </Card>
          <Card>
            <h3 className="px-4 pt-4 text-sm font-bold text-slate-900">Conversation</h3>
            <ol className="space-y-3 p-4" data-testid="negotiation-messages">
              {n.messages.map(m => {
                const ours = m.side === 'ASSOCIATE';
                return (
                  <li key={m.seq} className={`flex ${ours ? 'justify-end' : ''}`}>
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${ours ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-900'}`}>
                      {MESSAGE_LABEL[m.kind] && <p className="font-bold">{MESSAGE_LABEL[m.kind]}{m.amount !== null ? `: ${inr(m.amount)}` : ''}</p>}
                      {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                      <p className={`mt-1 text-[11px] ${ours ? 'text-blue-100' : 'text-slate-500'}`}>{ours ? m.author ?? 'Amuwa' : nameOf(n)} · {when(m.at)} · v{m.version}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
        <div className="space-y-4">
          {canAnswer && (
            <Card>
              <div className="space-y-3 p-4">
                <h3 className="text-sm font-bold text-slate-900">Respond</h3>
                {n.expired && <p className="text-sm text-amber-700">This proposal has expired. Use Edit quotation to publish a revision with a new validity.</p>}
                <div className="flex flex-wrap gap-2">
                  {waiting && !n.expired && n.expectedAmount !== null && <button type="button" className={tcBtn.primary} disabled={!allowed || busy} onClick={() => choose('ACCEPT')}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Accept {inr(n.expectedAmount)}</button>}
                  {!n.expired && <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => choose('COUNTER')}>Send counteroffer</button>}
                  {n.quotationId && <button type="button" className={tcBtn.secondary} onClick={() => onEdit(n.quotationId as string)}><Pencil className="w-4 h-4" aria-hidden="true" /> Edit quotation</button>}
                  {waiting && !n.expired && <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => choose('DECLINE')}><XCircle className="w-4 h-4" aria-hidden="true" /> Decline request</button>}
                  <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => choose('MESSAGE')}><Send className="w-4 h-4" aria-hidden="true" /> Message</button>
                </div>
                {waiting && n.expectedAmount !== null && !allowed && <p className="text-sm text-amber-700">The requested price is below the {inr(n.lowest)} your approved discount limits allow. Send a counteroffer, or use Edit quotation: a larger discount goes through its usual approval.</p>}
                {action && (
                  <form className="space-y-3 rounded-xl border border-slate-200 p-3" onSubmit={e => { e.preventDefault(); void send(); }}>
                    {action === 'ACCEPT' && <p className="text-sm text-slate-700">The proposal link will show <b>{inr(Math.min(n.expectedAmount ?? 0, n.quoted))}</b>. The client then confirms by accepting it.</p>}
                    {action === 'COUNTER' && <label className="block text-sm font-medium text-slate-700">Revised total, GST included (₹)
                      <input className={`${tcInput} mt-1`} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} autoFocus /></label>}
                    <label className="block text-sm font-medium text-slate-700">{action === 'DECLINE' ? 'Reason (the client sees it)' : action === 'MESSAGE' ? 'Message to the client' : 'Message to the client (optional)'}
                      <textarea className={`${tcInput} mt-1 min-h-[88px] py-2`} maxLength={2000} value={text} onChange={e => setText(e.target.value)} /></label>
                    <div className="flex gap-2">
                      <button type="submit" className={tcBtn.primary} disabled={busy}>{busy ? 'Sending…' : { ACCEPT: 'Approve this price', COUNTER: 'Send counteroffer', DECLINE: 'Decline request', MESSAGE: 'Send message' }[action]}</button>
                      <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => setAction(null)}>Cancel</button>
                    </div>
                    {action !== 'MESSAGE' && <p className="text-xs text-slate-500">The client is also told on WhatsApp.</p>}
                  </form>
                )}
              </div>
            </Card>
          )}
          <Card>
            <div className="space-y-3 p-4">
              <h3 className="text-sm font-bold text-slate-900">Client and proposal</h3>
              <div className="flex flex-wrap gap-2"><ContactClient n={n} />
                <a className={tcBtn.row} href={`${proposalLink(n.token)}?preview=1`} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> View proposal</a></div>
              {n.whatsapp && <p className="text-xs text-slate-600">Last WhatsApp to the client: <b>{n.whatsapp.status.toLowerCase().replace('_', ' ')}</b>{n.whatsapp.detail ? ` · ${n.whatsapp.detail}` : ''}</p>}
              <details className="text-sm text-slate-700"><summary className="cursor-pointer font-semibold">Price history ({n.versions.length})</summary>
                <ul className="mt-2 space-y-1 text-xs">{n.versions.map(v => <li key={v.version}>v{v.version} · revision {v.revision} · {inr(v.total)}{v.agreed ? ' (negotiated)' : ''} · {when(v.publishedAt)}</li>)}</ul></details>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
