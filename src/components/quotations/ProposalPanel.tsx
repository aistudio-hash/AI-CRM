import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Eye, Globe2, MessageCircle, Palette, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import type { BaResearchStatus, ProposalDetail, ProposalInsightSection, ProposalInsights, ProposalState, QuotationDetail } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { proposalLink, proposalsApi } from '../../lib/api/proposals';
import { insightsFromResearch, prepareProposalDraft } from '../../lib/proposalFlow';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { Card, CardHead } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { dateText, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import { ProposalView } from './PublicProposalPage';
import { ProposalOfferEditor } from './ProposalOfferEditor';
import { ClientLogoField } from './ClientLogoField';
import { ProposalRecommendations } from './ProposalRecommendations';
import { confirmAction } from '../feedback/AppFeedback';

const PRESETS = ['jewellery', 'restaurant', 'healthcare', 'salon', 'retail', 'education', 'realestate', 'fitness', 'general'];
const KEYS: { key: ProposalInsightSection; label: string }[] = [
  { key: 'strengths', label: 'Business strengths (verified)' },
  { key: 'weaknesses', label: 'Verified weaknesses' },
  { key: 'opportunities', label: 'Improvement opportunities' },
  { key: 'competitors', label: 'Competitor analysis' },
  { key: 'recommendations', label: 'Recommended services' },
  { key: 'requirements', label: 'Additional business requirements' }
];

export const STATE_LABEL: Record<ProposalState, string> = {
  DRAFT: 'Draft', PUBLISHED: 'Published', SENT: 'Sent', VIEWED: 'Viewed', ACCEPTED: 'Accepted', CHANGES_REQUESTED: 'Changes requested', EXPIRED: 'Expired',
  DELIVERY_FAILED: 'Delivery failed'
};
export const STATE_TONE: Record<ProposalState, string> = {
  DRAFT: 'bg-slate-100 text-slate-700', PUBLISHED: 'bg-blue-50 text-blue-700', SENT: 'bg-indigo-50 text-indigo-700', VIEWED: 'bg-violet-50 text-violet-700',
  ACCEPTED: 'bg-emerald-50 text-emerald-700', CHANGES_REQUESTED: 'bg-amber-50 text-amber-800', EXPIRED: 'bg-rose-50 text-rose-700',
  DELIVERY_FAILED: 'bg-rose-50 text-rose-700'
};
export const ProposalBadge: React.FC<{ state: ProposalState; paid?: boolean }> = ({ state, paid }) => (
  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${paid ? 'bg-emerald-600 text-white' : STATE_TONE[state]}`}>{paid ? 'Paid' : STATE_LABEL[state]}</span>
);

type InsightText = { overview: string; hidden: ProposalInsightSection[] } & Record<ProposalInsightSection, string>;
const toText = (i: ProposalInsights): InsightText => ({
  overview: i.overview ?? '', hidden: i.hidden ?? [],
  ...(Object.fromEntries(KEYS.map(k => [k.key, (i[k.key] ?? []).join('\n')])) as Record<ProposalInsightSection, string>)
});
const fromText = (t: InsightText): ProposalInsights => {
  const list = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 6).map(x => x.slice(0, 300));
  return { overview: t.overview.trim().slice(0, 600), hidden: t.hidden, ...Object.fromEntries(KEYS.map(k => [k.key, list(t[k.key])])) };
};

/** Where the client's research stands, in one line for the Business Associate. */
function researchLine(contactId: string | null, r: BaResearchStatus | null | 'error' | undefined): string {
  if (!contactId) return 'Research: this proposal is not linked to a Business Associate contact, so its saved research cannot be found. If the client is in your contacts, the latest proposal database update links it; otherwise add the client as a contact and run Generate Business Research there.';
  if (r === undefined) return 'Research: checking…';
  if (r === 'error' || r === null) return 'Research: could not be checked right now. Reload the page to try again.';
  const j = r.job;
  if (j && (j.status === 'QUEUED' || j.status === 'IN_PROGRESS')) return `Research: running${j.stage ? ` (${j.stage})` : ''}. Reload saved research when it finishes.`;
  const failed = j && (j.status === 'FAILED' || j.status === 'CANCELLED') ? ` The last run ${j.status === 'FAILED' ? 'failed' : 'was cancelled'}${j.error ? `: ${j.error}` : ''}.` : '';
  if (r.report) return `Research: saved on ${dateText(r.report.createdAt)} and used for this proposal.${failed}`;
  return `Research: none saved yet.${failed} Open the contact and use Generate Business Research (a paid run), then Reload saved research.`;
}

/**
 * The web proposal of one quotation, for the Business Associate who owns it: edit and approve the research insights, choose the theme, preview,
 * approve and publish (same link for every revision), copy the link and send it on WhatsApp. Nothing is published or sent without a click here;
 * the database checks every step again (owner only, final quotation, confirmed prices, approved discount, approved insights, not expired).
 */
export const ProposalPanel: React.FC<{ quotation: QuotationDetail }> = ({ quotation }) => {
  const [p, setP] = useState<ProposalDetail | null | undefined>(undefined);
  const [text, setText] = useState(toText({}));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preset, setPreset] = useState('');
  // the client's saved n8n research, so the Business Associate sees why the proposal has none (never starts a new, paid run)
  const [research, setResearch] = useState<BaResearchStatus | null | 'error' | undefined>(undefined);
  const [showPreview, setShowPreview] = useState(false);
  const lock = useRef(false);

  const take = (d: ProposalDetail) => { setP(d); setText(toText(d.insights)); setDirty(false); setPreset(d.theme?.preset ?? ''); };
  const load = useCallback(() => {
    setError(null);
    proposalsApi.forQuotation(quotation.id).then(d => (d ? take(d) : setP(null)), err => { setError(errorMessage(err)); setP(null); });
  }, [quotation.id]);
  useEffect(load, [load]);
  const contactId = p?.contactId ?? null;
  useEffect(() => {
    if (!contactId) { setResearch(undefined); return; }
    let live = true;
    businessAssociateApi.researchStatus(contactId).then(r => live && setResearch(r), () => live && setResearch('error'));
    return () => { live = false; };
  }, [contactId]);

  const act = async (name: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(name); setError(null); setNotice(null);
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(null); }
  };

  /** First prepare: the insights are drafted from the stored research (verified items only) and the theme from the client's industry. */
  const onPrepare = () => act('prepare', async () => {
    take(await prepareProposalDraft(quotation.id));
    setNotice('Proposal draft prepared from the research. Check every insight, edit it and approve it.');
  });
  /** Redraft the insights from the saved research into the fields (the Business Associate reviews and saves them). */
  const onReload = () => act('reload', async () => {
    if (!p?.contactId) return;
    const status = await businessAssociateApi.researchStatus(p.contactId);
    setResearch(status);
    if (!status.report) { setError('No saved research for this client yet. Open the contact and use Generate Business Research, then reload.'); return; }
    const next = toText({ ...(await insightsFromResearch(p.contactId)), hidden: text.hidden });
    setText(next); setDirty(true);
    setNotice('Insights redrafted from the saved research. Review them, then save and publish.');
  });
  const onSaveInsights = () => act('insights', async () => { take(await proposalsApi.prepare(quotation.id, { insights: fromText(text) })); setNotice('Insights saved. Approve them before publishing.'); });
  const onApprove = () => act('approve', async () => {
    if (!p) return;
    if (dirty) await proposalsApi.prepare(quotation.id, { insights: fromText(text) });
    take(await proposalsApi.approveInsights(p.id));
    setNotice('Insights approved.');
  });
  const onTheme = (mode: 'AI' | 'PRESET') => act(`theme-${mode}`, async () => {
    take(await proposalsApi.theme(quotation.id, mode, mode === 'PRESET' ? preset || undefined : undefined));
    setNotice(mode === 'AI' ? 'Theme designed for this business (checked for readability).' : 'Theme updated.');
  });
  const onPublish = () => act('publish', async () => {
    if (!p) return;
    const again = p.version > 0;
    if (!(await confirmAction({ title: again ? 'Publish this revision?' : 'Approve and publish this proposal?', description: again ? 'The client sees the new version on the same link.' : 'The client can open it with the link. Nothing is sent until you copy the link or send it on WhatsApp.', confirmLabel: 'Publish', cancelLabel: 'Cancel' }))) return;
    take(await proposalsApi.publish(p.id));
    setNotice('Published. Copy the link or send it on WhatsApp.');
  });
  const onCopy = () => act('copy', async () => {
    if (!p) return;
    await navigator.clipboard.writeText(proposalLink(p.token));
    await proposalsApi.shared(p.id);
    load();
    setNotice('Link copied.');
  });
  const onWhatsApp = (resend: boolean) => act('wa', async () => {
    if (!p) return;
    const r = await proposalsApi.whatsapp(p.id, resend);
    setNotice(`WhatsApp: ${r.status.toLowerCase().replace('_', ' ')}${r.detail ? ` (${r.detail})` : ''}. ${r.delivery.note}`);
    load();
  });

  if (p === undefined) return <Card><Spinner label="Loading the proposal…" /></Card>;
  const final = quotation.status === 'FINAL' || quotation.status === 'SENT';
  const live = !!p && p.lifecycle === 'PUBLISHED';
  const stale = !!p && live && p.publishedQuotationId !== quotation.id;
  const wa = p?.whatsapp;
  const canPublish = !!p && final && !!p.theme && !dirty;
  const why = !p ? '' : !final ? 'Generate the final quotation first (prices confirmed and any discount approved).'
    : dirty ? 'Save the edited insights first.' : !p.theme ? 'Choose a theme first.' : '';

  return (
    <Card>
      <CardHead title="Web proposal" hint="A personalised page the client opens from a link, instead of a PDF. Only what you approve here is shown to the client." />
      <div className="px-5 pb-5 space-y-4">
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}
        {!p ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <p className="text-sm text-slate-600 flex-1">Prepare the proposal: the insights are drafted from the business research (only verified points) and the design from the client's industry. Nothing is published yet.</p>
            <button type="button" className={tcBtn.primary} disabled={busy !== null} onClick={() => void onPrepare()}><Sparkles className="w-4 h-4" aria-hidden="true" /> {busy === 'prepare' ? 'Preparing…' : 'Prepare proposal'}</button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <ProposalBadge state={p.state} paid={!!p.paidAt} />
              {p.version > 0 && <span className="text-slate-600">Version {p.version}{p.publishedAt ? ` · published ${dateText(p.publishedAt)}` : ''}{p.expiresAt ? ` · valid until ${dateText(p.expiresAt)}` : ''}</span>}
              {p.version > 0 && <span className="text-slate-600">· {p.viewCount} view{p.viewCount === 1 ? '' : 's'}{p.lastViewedAt ? `, last ${dateText(p.lastViewedAt)}` : ''}</span>}
              {stale && <span className="text-amber-700 font-semibold">· The client still sees the previous revision: publish this one.</span>}
            </div>
            {p.response === 'CHANGES_REQUESTED' && p.responseNote && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900"><b>The client asked for changes{p.responseAt ? ` on ${dateText(p.responseAt)}` : ''}:</b> {p.responseNote}<br /><span className="text-xs">Create a revision, change it, generate it and publish it again: the link stays the same.</span></div>
            )}
            {p.response === 'ACCEPTED' && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"><b>The client accepted version {p.responseVersion}</b>{p.responseAt ? ` on ${dateText(p.responseAt)}` : ''}{p.paidAt ? <>. <b>Paid online</b> on {dateText(p.paidAt)}: the invoice is made and sent automatically.</> : '. Not paid yet: the client can pay from the same link, or Accounts raises the invoice as usual.'}</div>}

            <p className="text-sm text-slate-700" data-testid="research-status">{researchLine(p.contactId, research)}</p>
            <fieldset className="space-y-3" disabled={busy !== null}>
              <legend className="text-sm font-bold text-slate-900 flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-blue-600" aria-hidden="true" /> Business insights {p.insightsApproved ? <span className="text-xs font-semibold text-emerald-700">· approved</span> : <span className="text-xs font-semibold text-amber-700">· not approved</span>}</legend>
              <p className="text-xs text-slate-500">Drafted only from what the research verified; research that was missing or could not be checked is never listed as a weakness. Keep anything unconfirmed out: the client sees these as facts. One point per line, at most 6. Untick "Show in proposal" to keep a section for yourself.</p>
              <label className="block"><span className="text-xs font-medium text-slate-600">Overview</span>
                <textarea className={`${tcInput} min-h-[60px]`} maxLength={600} value={text.overview} onChange={e => { setText(t => ({ ...t, overview: e.target.value })); setDirty(true); }} /></label>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {KEYS.map(k => {
                  const shown = !text.hidden.includes(k.key);
                  return (
                    <div key={k.key} className={shown ? '' : 'opacity-70'}>
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor={`pp-${k.key}`} className="text-xs font-medium text-slate-600">{k.label}</label>
                        <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" className="rounded border-slate-300" checked={shown}
                          onChange={e => { setText(t => ({ ...t, hidden: e.target.checked ? t.hidden.filter(x => x !== k.key) : [...t.hidden, k.key] })); setDirty(true); }} /> Show in proposal</label>
                      </div>
                      <textarea id={`pp-${k.key}`} className={`${tcInput} min-h-[100px]`} value={text[k.key]} onChange={e => { setText(t => ({ ...t, [k.key]: e.target.value })); setDirty(true); }} />
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                {p.contactId && <button type="button" className={tcBtn.secondary} onClick={() => void onReload()}><RefreshCw className="w-4 h-4" aria-hidden="true" /> {busy === 'reload' ? 'Reloading…' : 'Reload saved research'}</button>}
                <button type="button" className={tcBtn.secondary} disabled={!dirty} onClick={() => void onSaveInsights()}>{busy === 'insights' ? 'Saving…' : 'Save insights'}</button>
                <button type="button" className={tcBtn.secondary} disabled={p.insightsApproved && !dirty} onClick={() => void onApprove()}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> {busy === 'approve' ? 'Approving…' : 'Approve insights'}</button>
              </div>
            </fieldset>

            <ProposalRecommendations proposalId={p.id} editable={p.isMine} onSaved={load} />
            <ProposalOfferEditor proposalId={p.id} editable={p.isMine} />
            {p.isMine && <ClientLogoField proposalId={p.id} />}

            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex items-center gap-2 flex-1">
                <Palette className="w-4 h-4 text-slate-500" aria-hidden="true" />
                {p.theme && <span className="flex gap-1" aria-label="Theme colours">{[p.theme.primary, p.theme.accent, p.theme.background, p.theme.text].map((c, i) => <span key={i} className="w-5 h-5 rounded-full border border-slate-200" style={{ background: c }} />)}</span>}
                <label className="sr-only" htmlFor="pp-preset">Theme preset</label>
                <select id="pp-preset" className={`${tcSelect} max-w-[180px]`} value={preset} onChange={e => setPreset(e.target.value)}>
                  <option value="">Match the industry</option>
                  {PRESETS.map(x => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
                </select>
                <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void onTheme('PRESET')}>{busy === 'theme-PRESET' ? 'Applying…' : 'Apply'}</button>
              </div>
              <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void onTheme('AI')}><Sparkles className="w-4 h-4" aria-hidden="true" /> {busy === 'theme-AI' ? 'Designing…' : 'Design with AI'}</button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <button type="button" className={tcBtn.secondary} disabled={!p.preview || dirty} onClick={() => setShowPreview(v => !v)} title={dirty ? 'Save the insights to preview them' : undefined}><Eye className="w-4 h-4" aria-hidden="true" /> {showPreview ? 'Hide preview' : 'Preview proposal'}</button>
              <button type="button" className={tcBtn.primary} disabled={busy !== null || !canPublish} onClick={() => void onPublish()} title={why || undefined}><Globe2 className="w-4 h-4" aria-hidden="true" /> {busy === 'publish' ? 'Publishing…' : p.version > 0 ? 'Publish this revision' : 'Approve and publish'}</button>
              {live && !p.expired && <>
                <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void onCopy()}><Copy className="w-4 h-4" aria-hidden="true" /> Copy link</button>
                <button type="button" className={tcBtn.secondary} disabled={busy !== null || stale} onClick={() => void onWhatsApp(!!wa && wa.version === p.version)}><MessageCircle className="w-4 h-4" aria-hidden="true" /> {busy === 'wa' ? 'Sending…' : wa && wa.version === p.version ? 'Send again on WhatsApp' : 'Send via WhatsApp'}</button>
              </>}
              <button type="button" className={tcBtn.link} onClick={load} aria-label="Refresh proposal"><RefreshCw className="w-4 h-4" aria-hidden="true" /></button>
              {why && <span className="text-xs text-amber-700">{why}</span>}
            </div>
            {showPreview && p.preview && <div className="rounded-2xl border-2 border-dashed border-slate-300 overflow-hidden max-h-[80vh] overflow-y-auto" aria-label="Proposal preview"><ProposalView data={{ ...p.preview, expired: false, response: 'NONE', respondedAt: null }} preview /></div>}
            {live && <p className="text-xs text-slate-500 break-all">Link: {proposalLink(p.token)}</p>}
            {wa && <p className="text-xs text-slate-600">WhatsApp (version {wa.version}): <b>{wa.status}</b>{wa.recipient ? ` to ${wa.recipient}` : ''}{wa.detail ? ` · ${wa.detail}` : ''} · {wa.attempts} attempt{wa.attempts === 1 ? '' : 's'} · {dateText(wa.updatedAt)}</p>}
            {p.versions.length > 0 && (
              <details className="text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Versions and responses</summary>
                <ul className="mt-2 space-y-1">
                  {p.versions.map(v => <li key={v.version}>Version {v.version}: revision {v.revision}, total ₹{v.total.toLocaleString('en-IN')}, published {dateText(v.publishedAt)}, valid until {dateText(v.expiresAt)}</li>)}
                  {p.responses.map((r, i) => <li key={`r${i}`}>{r.kind === 'ACCEPTED' ? 'Accepted' : 'Changes requested'} on version {r.version}{r.name ? ` by ${r.name}` : ''} · {dateText(r.at)}{r.note ? `: ${r.note}` : ''}</li>)}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </Card>
  );
};
