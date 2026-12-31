import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Globe2, MessageCircle } from 'lucide-react';
import type { ProposalDetail, QuotationDetail } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { proposalLink, proposalsApi } from '../../lib/api/proposals';
import { publishProposal, sendQuotationWhatsApp, whatsAppLabel, whatsAppSent } from '../../lib/proposalFlow';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { dateText, tcBtn } from '../telecaller/ui';
import { ProposalBadge } from './ProposalPanel';

/**
 * Shown once a quotation is final: the personalised proposal URL with Open Proposal, Copy Link and Send via WhatsApp. If the proposal is not published
 * yet (the finalise step stopped half-way, or an older quotation), one button publishes it. Expiry, versions and client activity stay in the proposal
 * panel below; the database checks every step (owner only, final quotation, valid, not expired).
 */
export const ProposalLinkCard: React.FC<{ quotation: QuotationDetail; reloadKey: number }> = ({ quotation, reloadKey }) => {
  const [p, setP] = useState<ProposalDetail | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);
  const load = useCallback(() => { proposalsApi.forQuotation(quotation.id).then(setP, err => { setError(errorMessage(err)); setP(null); }); }, [quotation.id]);
  useEffect(load, [load, reloadKey]);

  const act = async (name: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(name); setError(null); setNotice(null);
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(null); }
  };

  if (p === undefined) return <Card><Spinner label="Loading the proposal link…" /></Card>;
  const live = !!p && p.lifecycle === 'PUBLISHED' && !p.expired && p.publishedQuotationId === quotation.id;
  const wa = p?.whatsapp;
  return (
    <Card>
      <div className="p-5 space-y-3" data-testid="proposal-link">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Globe2 className="w-4 h-4" aria-hidden="true" /> Proposal link {p && live && <ProposalBadge state={p.state} paid={!!p.paidAt} />}</h3>
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}
        {live && p ? (
          <>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 break-all select-all" data-testid="proposal-url">{proposalLink(p.token)}</p>
            <div className="flex flex-wrap gap-2">
              <a className={tcBtn.primary} href={proposalLink(p.token)} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4" aria-hidden="true" /> Open Proposal</a>
              <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void act('copy', async () => {
                await navigator.clipboard.writeText(proposalLink(p.token)); await proposalsApi.shared(p.id); load(); setNotice('Link copied.');
              })}><Copy className="w-4 h-4" aria-hidden="true" /> Copy Link</button>
              <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void act('wa', async () => {
                const r = await sendQuotationWhatsApp(p);
                if (!r) return;
                load(); (r.ok ? setNotice : setError)(r.text);
              })}><MessageCircle className="w-4 h-4" aria-hidden="true" /> {busy === 'wa' ? 'Sending…' : whatsAppSent(p) ? 'Send again on WhatsApp' : 'Send via WhatsApp'}</button>
            </div>
            <p className="text-xs text-slate-500">{p.expiresAt ? `Valid until ${dateText(p.expiresAt)} · ` : ''}{p.viewCount} view{p.viewCount === 1 ? '' : 's'}{wa ? ` · WhatsApp: ${whatsAppLabel(wa.status)}` : ''}</p>
          </>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <p className="text-sm text-slate-600 flex-1">{p?.expired ? 'The previous proposal link has expired. Create a revision with a new validity to publish it again.' : 'The proposal link has not been created yet.'}</p>
            {!p?.expired && <button type="button" className={tcBtn.primary} disabled={busy !== null} onClick={() => void act('publish', async () => { await publishProposal(quotation.id); load(); setNotice('Proposal link created.'); })}>
              <Globe2 className="w-4 h-4" aria-hidden="true" /> {busy === 'publish' ? 'Creating…' : 'Create proposal link'}</button>}
          </div>
        )}
      </div>
    </Card>
  );
};
