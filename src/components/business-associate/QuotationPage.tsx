import { NegotiationsPanel, QuotationTabs, useNegotiations, type QuotationTab } from '../quotations/NegotiationsPanel';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, Eye, FilePlus2, FileText, Globe2, Pencil, Plus, Save, Send, ShieldCheck, Sparkles, Trash2, XCircle } from 'lucide-react';
import type { BaQuotationRow, CatalogPackage, QuotationDetail, ServicePrice } from '../../../shared/contracts';
import { catalogApi } from '../../lib/api/proposals';
import { CartBar, CartSheet, Catalogue, QuotationCart, planText, useCartBeside, type CartLine } from '../quotations/CatalogCart';
import { ProposalPanel } from '../quotations/ProposalPanel';
import { ProposalLinkCard } from '../quotations/ProposalLinkCard';
import { ResearchCard } from '../quotations/ResearchCard';
import { ClientResearchPanel } from '../quotations/ClientResearchPanel';
import { publishProposal } from '../../lib/proposalFlow';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, quotationsApi, type BaQuotationBody } from '../../lib/api/endpoints';
import { baQuotationSource, companyWebQuotationSource, type QuotationClient, type QuotationSource } from '../quotations/sources';
import { PageTitle } from '../layout/shell';
import { Card, CardHead } from '../tasks/head/headParts';
import { Avatar, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateText, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { DocBadge, approvalBadge, inr, notifyBaChanged, openFile } from './ui';

/** A price-list service line (serviceCode) or a catalogue package line (packageId: the database prices it from the catalogue). */
interface Line { packageId: string; serviceCode: string; description: string; quantity: string; unitPrice: string; discountPct: string; gstRate: string }
interface Form {
  lines: Line[];
  gstApplicable: boolean;
  validityDays: string;
  paymentTerms: string;
  timeline: string;
  notes: string;
  introduction: string;
  understanding: string;
  recommendedServices: string;
  scopeSummary: string;
  commercialTerms: string;
  implementationTimeline: string;
  exclusions: string;
  extraNotes: string;
  serviceDescriptions: Record<string, string>;
}
const TEXT_FIELDS: { key: keyof Form; label: string; rows?: number }[] = [
  { key: 'introduction', label: 'Quotation introduction' },
  { key: 'understanding', label: 'Understanding of the client\'s requirements' },
  { key: 'recommendedServices', label: 'Recommended services' },
  { key: 'scopeSummary', label: 'Scope summary' },
  { key: 'commercialTerms', label: 'Commercial terms (restating the terms entered above)' },
  { key: 'implementationTimeline', label: 'Implementation timeline (restating the timeline entered above)' }
];
const emptyForm = (): Form => ({
  lines: [], gstApplicable: false, validityDays: '', paymentTerms: '', timeline: '', notes: '', introduction: '', understanding: '', recommendedServices: '', scopeSummary: '',
  commercialTerms: '', implementationTimeline: '', exclusions: '', extraNotes: '', serviceDescriptions: {}
});
const toForm = (q: QuotationDetail): Form => ({
  lines: q.items.map(i => ({ packageId: i.packageId || '', serviceCode: i.serviceCode, description: i.description || '', quantity: String(i.quantity),
    // a draft saved before its package had a price holds 0: the field stays empty, so it is priced and never finalised at zero
    unitPrice: i.pricePending && !Number(i.unitPrice) ? '' : String(i.unitPrice), discountPct: String(i.discountPct), gstRate: String(i.gstRate) })),
  gstApplicable: q.gstApplicable, validityDays: q.validityDays ? String(q.validityDays) : '', paymentTerms: q.paymentTerms || '', timeline: q.timeline || '', notes: q.notes || '',
  introduction: q.content.introduction || '', understanding: q.content.understanding || '', recommendedServices: q.content.recommendedServices || '', scopeSummary: q.content.scopeSummary || '',
  commercialTerms: q.content.commercialTerms || '', implementationTimeline: q.content.implementationTimeline || '', exclusions: (q.content.exclusions || []).join('\n'), extraNotes: (q.content.notes || []).join('\n'),
  serviceDescriptions: q.content.serviceDescriptions || {}
});
const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean);
const toBody = (f: Form): BaQuotationBody => ({
  items: f.lines.map(l => l.packageId
    // the price, GST and name come from the catalogue; a typed price is only kept for a package with no confirmed price (flagged, blocks finalising)
    ? { packageId: l.packageId, description: l.description.trim() || null, quantity: Number(l.quantity), discountPct: Number(l.discountPct || 0), ...(l.unitPrice !== '' ? { unitPrice: Number(l.unitPrice) } : {}) }
    : { serviceCode: l.serviceCode, description: l.description.trim() || null, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct || 0), gstRate: Number(l.gstRate || 0) }),
  gstApplicable: f.gstApplicable,
  validityDays: f.validityDays ? Number(f.validityDays) : null,
  paymentTerms: f.paymentTerms.trim() || null,
  timeline: f.timeline.trim() || null,
  notes: f.notes.trim() || null,
  content: {
    introduction: f.introduction, understanding: f.understanding, recommendedServices: f.recommendedServices, scopeSummary: f.scopeSummary, commercialTerms: f.commercialTerms,
    implementationTimeline: f.implementationTimeline, exclusions: lines(f.exclusions), notes: lines(f.extraNotes), serviceDescriptions: f.serviceDescriptions
  }
});

/** The same arithmetic the database does (whole paise per line), only to show the figures while typing; the saved figures are the database's. */
function estimate(f: Form, catalog?: Map<string, CatalogPackage>) {
  let sub = 0, disc = 0, taxable = 0, tax = 0;
  const per = f.lines.map(l => {
    const pkg = l.packageId ? catalog?.get(l.packageId) : undefined;
    const unit = pkg ? (l.unitPrice !== '' ? Number(l.unitPrice) || 0 : pkg.price ?? 0) : (Number(l.unitPrice) || 0); // the selling price (the BA may edit it); a package with no price yet counts 0 until it is typed
    const gross = Math.round((Number(l.quantity) || 0) * unit * 100);
    const d = Math.round((gross * (Number(l.discountPct) || 0)) / 100);
    const base = gross - d;
    const g = f.gstApplicable ? Math.round((base * (pkg ? pkg.gstRate : Number(l.gstRate) || 0)) / 100) : 0;
    sub += gross; disc += d; taxable += base; tax += g;
    return (base + g) / 100;
  });
  return { per, subtotal: sub / 100, discount: disc / 100, taxable: taxable / 100, tax: tax / 100, total: (taxable + tax) / 100 };
}

export const QuotationPage: React.FC<{ go: BaNavigate; initialContactId?: string; initialQuotationId?: string; negotiationFor?: string }> = ({ go, initialContactId, initialQuotationId, negotiationFor }) => {
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'edit'; id: string | null; contactId: string | null; company?: boolean }>(
    initialQuotationId ? { kind: 'edit', id: initialQuotationId, contactId: null } : initialContactId ? { kind: 'edit', id: null, contactId: initialContactId } : { kind: 'list' }
  );
  if (view.kind === 'edit') return <QuotationEditor source={view.company ? companyWebQuotationSource : baQuotationSource} id={view.id} contactId={view.contactId} onResearch={view.company ? undefined : id => go('research', { contactId: id })} onClose={() => setView({ kind: 'list' })} onOpen={id => setView({ kind: 'edit', id, contactId: null, company: view.company })} />;
  return <QuotationList negotiationFor={negotiationFor} onNew={() => setView({ kind: 'edit', id: null, contactId: null })} onOpen={(id, company) => setView({ kind: 'edit', id, contactId: null, company })} />;
};

const QuotationList: React.FC<{ negotiationFor?: string; onNew: () => void; onOpen: (id: string, company?: boolean) => void }> = ({ negotiationFor, onNew, onOpen }) => {
  const [tab, setTab] = useState<QuotationTab>(negotiationFor ? 'negotiations' : 'all');
  const { data: negotiations, load: recount } = useNegotiations(true);
  const [all, setRows] = useState<BaQuotationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = all && (tab === 'all' ? all : all.filter(q => q.status === tab));
  const load = useCallback(() => { setError(null); businessAssociateApi.quotations().then(setRows, err => (setError(errorMessage(err)), setRows([]))); }, []);
  useEffect(load, [load]);
  const download = async (id: string) => { const m = await openFile(() => businessAssociateApi.quotationFile(id, 'download')); if (m) setError(m); };
  // a negotiation can also be about a quotation made for a lead without a contact: that one is saved as the company's
  const openNegotiated = (id: string) => quotationsApi.get(id).then(q => onOpen(id, !q.contactId), () => onOpen(id));
  return (
    <div className="space-y-5">
      <PageTitle title="Quotation" subtitle="Build client quotations from the price list, then share them as a personalised web proposal." actions={<button type="button" className={tcBtn.primary} onClick={onNew}><Plus className="w-4 h-4" aria-hidden="true" /> New quotation</button>} />
      <QuotationTabs tab={tab} pending={negotiations?.pending ?? 0} onSelect={setTab} />
      {tab === 'negotiations' ? <NegotiationsPanel mine openFor={negotiationFor} onEdit={id => void openNegotiated(id)} onChanged={recount} /> : <>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <Card>
        {rows === null ? <Spinner label="Loading quotations…" /> : rows.length === 0 && tab !== 'all' ? <EmptyState title="Nothing here yet">No quotation has this status.</EmptyState> : rows.length === 0 ? (
          <EmptyState title="No quotation yet">Open one of your contacts and create the first quotation.<div className="mt-4"><button type="button" className={tcBtn.primary} onClick={onNew}><Plus className="w-4 h-4" aria-hidden="true" /> New quotation</button></div></EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm min-w-[900px]">
              <thead><tr className="text-left text-[11px] text-slate-500 bg-slate-50/60">{['Quotation', 'Client', 'Company', 'Status', 'Total', 'Valid until', 'Updated', 'Actions'].map(h => <th key={h} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(q => (
                  <tr key={q.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{q.number} · r{q.revision}</td>
                    <td className="px-4 py-3"><div className="flex items-center gap-3"><Avatar name={q.client || q.number} /><span className="font-semibold text-slate-900 text-[13px] whitespace-nowrap">{q.client}</span></div></td>
                    <td className="px-4 py-3 text-slate-600">{q.company || '-'}</td>
                    <td className="px-4 py-3"><DocBadge status={q.status} aiGenerated={q.aiGenerated} reviewed={q.reviewed} /></td>
                    <td className="px-4 py-3 whitespace-nowrap">{inr(q.total)}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(q.validUntil)}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(q.updatedAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button type="button" className={tcBtn.row} onClick={() => onOpen(q.id)} aria-label={`Open ${q.number} revision ${q.revision}`}>{q.status === 'DRAFT' ? <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />} {q.status === 'DRAFT' ? 'Edit' : 'View'}</button>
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
      </>}
    </div>
  );
};

const Section: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <Card>
    <CardHead title={title} hint={hint} />
    <div className="px-5 pb-5">{children}</div>
  </Card>
);

/** The quotation editor of every role: the Business Associate's (its contacts) and the company's (leads and customers), by `source`. */
export const QuotationEditor: React.FC<{ source: QuotationSource; id: string | null; contactId: string | null; onClose: () => void; onOpen: (id: string) => void; closeLabel?: string; onResearch?: (contactId: string) => void }> = ({ source, id, contactId: startContact, onClose, onOpen, closeLabel, onResearch }) => {
  const [search, setSearch] = useState('');
  const contacts = source.useClients(search);
  const [prices, setPrices] = useState<ServicePrice[]>([]);
  const [catalog, setCatalog] = useState<CatalogPackage[]>([]);
  const [q, setQ] = useState<QuotationDetail | null>(null);
  const [contactId, setContactId] = useState(startContact || '');
  const [contact, setContact] = useState<QuotationClient | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [form, setForm] = useState<Form>(emptyForm);
  const [instructions, setInstructions] = useState('');
  const [loading, setLoading] = useState(!!id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const lock = useRef(false);
  const beside = useCartBeside();
  const [sheet, setSheet] = useState(false);

  const final = !!q && q.status !== 'DRAFT';
  const priceOf = useMemo(() => new Map(prices.map(p => [p.serviceCode, p])), [prices]);
  const catalogById = useMemo(() => new Map(catalog.map(p => [p.packageId, p])), [catalog]);
  const est = useMemo(() => estimate(form, catalogById), [form, catalogById]);
  // the saved figures are the database's; the moment a line or the GST choice changes, the estimate takes over until the next save
  const totals = useMemo(() => {
    const priced = (f: Form) => JSON.stringify([toBody(f).items, f.gstApplicable]);
    return q && priced(form) === priced(toForm(q)) ? { saved: true, subtotal: q.subtotal, discount: q.discountTotal, tax: q.taxTotal, total: q.total } : { saved: false, ...est };
  }, [q, form, est]);

  useEffect(() => { source.prices().then(setPrices, err => setError(errorMessage(err))); }, [source]);
  // an older database (migration not run) or a role without the price list: the cart is simply not shown
  const [catalogError, setCatalogError] = useState<string | null>(null);
  // show why the price list did not load (permission, server), not a generic "not loaded" note
  useEffect(() => { catalogApi.list().then(c => setCatalog(c.items.filter(p => p.isActive)), err => { setCatalog([]); setCatalogError(errorMessage(err)); }); }, []);
  useEffect(() => {
    if (!id) return;
    setLoading(true);
    source.get(id).then(d => { setQ(d); setForm(toForm(d)); setContactId(source.keyOf(d)); setLoading(false); }, err => { setError(errorMessage(err)); setLoading(false); });
  }, [id, source]);
  useEffect(() => {
    if (!contactId) { setContact(null); return; }
    source.client(contactId).then(setContact, err => { setContact(null); setError(errorMessage(err)); });
    setReviewing(false);
  }, [contactId, source]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }));
  const setLine = (i: number, patch: Partial<Line>) => setForm(f => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const addLine = (code?: string) => {
    const p = code ? priceOf.get(code) : undefined;
    setForm(f => ({ ...f, lines: [...f.lines, { packageId: '', serviceCode: code || '', description: '', quantity: '1', unitPrice: p?.priced ? String(p.unitPrice) : '', discountPct: '0', gstRate: p?.priced ? String(p.gstRate) : '0' }] }));
  };
  const chooseService = (i: number, code: string) => {
    const p = priceOf.get(code);
    setLine(i, { serviceCode: code, unitPrice: p?.priced ? String(p.unitPrice) : '', gstRate: p?.priced ? String(p.gstRate) : '0', discountPct: '0' });
  };
  const addPackage = (packageId: string) => setForm(f => {
    const at = f.lines.findIndex(l => l.packageId === packageId);
    if (at >= 0) return { ...f, lines: f.lines.map((l, j) => (j === at ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l)) };
    const price = catalogById.get(packageId)?.price;
    return { ...f, lines: [...f.lines, { packageId, serviceCode: '', description: '', quantity: '1', unitPrice: price == null ? '' : String(price), discountPct: '0', gstRate: '0' }] };
  });
  const addInterested = () => {
    const have = new Set(form.lines.map(l => l.serviceCode));
    (contact?.services ?? []).filter(code => !have.has(code)).forEach(code => addLine(code));
  };

  const say = (m: string) => { setNotice(m); setTimeout(() => setNotice(null), 4500); };
  /** Runs one action at a time (a double click must not save twice or call the AI twice). */
  const act = async (name: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    setError(null);
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(null); }
  };
  const apply = (d: QuotationDetail) => { setQ(d); setForm(toForm(d)); notifyBaChanged(); };
  const validate = () => {
    if (!contactId) return 'Select the client first.';
    if (form.lines.length === 0) return 'Add at least one service.';
    if (form.lines.some(l => !l.packageId && !l.serviceCode)) return 'Choose a service on every line.';
    if (form.lines.some(l => !(Number(l.quantity) > 0))) return 'Enter a quantity above 0 on every line.';
    if (form.lines.some(l => !l.packageId && (l.unitPrice === '' || Number(l.unitPrice) < 0))) return 'Enter the unit price on every line.';
    if (source.proposalFirst) {
      for (const l of form.lines) {
        const std = l.packageId ? catalogById.get(l.packageId)?.price : undefined;
        if (std != null && l.unitPrice !== '' && Number(l.unitPrice) < std) return `The selling price cannot be below the standard price ${inr(std)}.`;
        if (l.packageId && std == null && (l.unitPrice === '' || !(Number(l.unitPrice) >= 0))) return 'Enter the selling price of every service that has no standard price.';
      }
    }
    return null;
  };
  const save = async (): Promise<QuotationDetail | null> => {
    const problem = validate();
    if (problem) { setError(problem); return null; }
    const saved = q ? await source.save(q.id, toBody(form)) : await source.create(contactId, toBody(form));
    // a database without migration 20270526000100 reprices every package at the standard price: say so instead of showing a different price quietly
    if (source.proposalFirst && form.lines.some((l, i) => l.packageId && l.unitPrice !== '' && Number(saved.items[i]?.unitPrice) !== Number(l.unitPrice))) {
      throw new Error('Your selling price was not saved: this server\'s database is missing update 20270526000100. Ask the CRM owner to run it, then save again.');
    }
    apply(saved);
    return saved;
  };

  const onSave = () => act('save', async () => { const s = await save(); if (s) { say('Draft saved.'); if (!q) onOpen(s.id); } });
  const onAi = () => act('ai', async () => {
    const s = await save();
    if (!s) return;
    apply(await source.ai(s.id, instructions.trim() || undefined));
    say('The AI drafted the text. Read it, edit it and mark it as reviewed. The prices and totals are unchanged.');
  });
  const onReview = () => act('review', async () => { const s = await save(); if (s) { apply(await source.review(s.id)); say('Marked as reviewed.'); } });
  const onFinalize = () => act('final', async () => {
    const s = await save();
    if (!s) return;
    apply(await source.finalize(s.id));
    say(source.proposalFirst ? 'The quotation is final. Now review the web proposal below, preview it and publish it.' : 'The quotation is final and its PDF is saved against the client.');
  });
  const [linkKey, setLinkKey] = useState(0);
  /** The web flow: Finalise Quotation = save, finalise and publish the personalised proposal in one step (the link appears below). */
  const onFinalise = () => act('final', async () => {
    const s = q && final ? q : await save();
    if (!s) return;
    const d = s.status === 'DRAFT' ? await source.finalize(s.id) : s;
    apply(d);
    if (!q) onOpen(d.id);
    await publishProposal(d.id);
    setLinkKey(k => k + 1);
    say('Quotation finalised. Your proposal link is ready.');
    setTimeout(() => document.getElementById('proposal-link-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  });
  // the web flow's client step is the web proposal (Review Proposal → Preview → Approve & Publish → Send on WhatsApp)
  const toProposal = () => setTimeout(() => document.getElementById('proposal-link-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  const onRevise = () => act('revise', async () => { if (q) { const d = await source.revise(q.id); apply(d); onOpen(d.id); say(`Revision ${d.revision} started.`); } });
  const onFile = (action: 'view' | 'download') => act(action, async () => { if (q) { const m = await openFile(() => source.file(q.id, action)); if (m) setError(m); } });

  // the discount gate (the database enforces it; the buttons only say so)
  const approval = q ? approvalBadge(q) : null;
  const blocked = !!q && q.status === 'DRAFT' && (q.approvalRequired ?? q.needsApproval) && q.approvalStatus !== 'APPROVED';
  const onRequestApproval = () => act('approval', async () => { const s = await save(); if (s) { apply(await quotationsApi.requestApproval(s.id)); say('Sent to the CEO for approval.'); } });
  const onDecide = (approve: boolean) => act(approve ? 'approve' : 'refuse', async () => {
    if (!q) return;
    if (!approve && !decisionNote.trim()) { setError('Add a note for the person who made it.'); return; }
    apply(await quotationsApi.decide(q.id, approve, decisionNote.trim() || undefined));
    setDecisionNote('');
    say(approve ? 'Discount approved.' : 'Discount refused.');
  });
  const onSend = () => act('send', async () => {
    if (!q) return;
    const r = await quotationsApi.send(q.id);
    apply(r.quotation);
    if (r.delivery.email.outcome === 'SENT') say(`Sent to ${r.delivery.email.to}.`); else setError(`Not sent: ${r.delivery.email.detail}`);
  });
  const onOutcome = (o: 'ACCEPTED' | 'REJECTED') => act(o, async () => { if (q) { apply(await quotationsApi.outcome(q.id, o)); say(o === 'ACCEPTED' ? 'Marked as accepted.' : 'Marked as rejected.'); } });
  const client = contact ?? (q?.client ? { name: q.client.name, company: q.client.company, requirements: q.requirements } : null);
  const flags = q?.priceFlags ?? [];
  const reviewed = !!q?.reviewed;
  const needsReview = !!q?.aiGenerated && !reviewed;
  const notMine = !!q && q.isMine === false;
  const ro = !!final || busy !== null || notMine;

  // ---- the cart: beside the whole draft on a desktop, in a sheet behind a bar below 1024 px, plain in the page when nothing can be changed
  const draft = !final && !notMine;
  const hasCart = catalog.length > 0 || !!source.proposalFirst;
  const place = !hasCart ? 'none' : draft ? (beside ? 'side' : 'sheet') : 'page';
  const showPreview = () => {
    setSheet(false);
    setPreview(true);
    setTimeout(() => document.getElementById('quotation-preview')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }), 60);
  };
  const previewButton = <button type="button" className={tcBtn.secondary} onClick={() => (preview ? setPreview(false) : showPreview())}><Eye className="w-4 h-4" aria-hidden="true" /> {preview ? 'Hide preview' : 'Preview'}</button>;
  const saveButton = <button type="button" className={tcBtn.secondary} onClick={() => void onSave()} disabled={busy !== null}><Save className="w-4 h-4" aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save Draft'}</button>;
  const reviewedButton = q && <button type="button" className={tcBtn.secondary} onClick={() => void onReview()} disabled={busy !== null || reviewed}>{reviewed ? <><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Reviewed</> : 'I have reviewed this draft'}</button>;
  const pdfButton = <button type="button" className={hasCart ? tcBtn.secondary : tcBtn.primary} onClick={() => void onFinalize()} disabled={busy !== null || needsReview || !q || blocked}><FileText className="w-4 h-4" aria-hidden="true" /> {busy === 'final' ? 'Generating…' : 'Generate PDF'}</button>;
  const waiting = needsReview ? `Review the AI draft before ${source.proposalFirst ? 'finalising' : 'generating the PDF'}.`
    : blocked ? `The CEO approves the discount before ${source.proposalFirst ? 'it is finalised' : 'the PDF'}.`
    : !q && !source.proposalFirst && form.lines.length > 0 ? 'Save the draft to generate its PDF.' : null;
  const wideButtons = '[&>button]:w-full [&>button]:px-2';
  const cart = place !== 'none' && (
    <QuotationCart catalog={catalog} readOnly={!draft} disabled={busy !== null} gstApplicable={form.gstApplicable}
      lines={form.lines.map((line, index) => ({ index, line: line as CartLine })).filter(x => x.line.packageId)} otherLines={form.lines.filter(l => !l.packageId).length}
      totals={totals} perLine={i => est.per[i]} onChange={setLine} onRemove={i => set('lines', form.lines.filter((_, j) => j !== i))}
      editPrice={!!source.proposalFirst} onGst={source.proposalFirst ? v => set('gstApplicable', v) : undefined} onClose={place === 'sheet' ? () => setSheet(false) : undefined}
      actions={draft && (
        // the one place for every action of a draft
        <div role="group" aria-label="Quotation actions" className="space-y-2">
          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
          {notice && !error && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">{notice}</p>}
          {source.proposalFirst
            ? <button type="button" className={`${tcBtn.primary} w-full`} disabled={busy !== null || form.lines.length === 0 || needsReview} onClick={() => void onFinalise()}>{busy === 'final' ? 'Finalising…' : 'Finalise Quotation'}</button>
            : <button type="button" className={`${tcBtn.primary} w-full`} disabled={busy !== null || form.lines.length === 0} onClick={showPreview}>Review Proposal</button>}
          {source.proposalFirst
            ? <div className={`grid gap-2 ${wideButtons}`}>{saveButton}{needsReview && <>{previewButton}{reviewedButton}</>}</div>
            : <><div className={`grid grid-cols-2 gap-2 ${wideButtons}`}>{saveButton}{previewButton}</div>
              <div className={`grid gap-2 ${wideButtons}`}>{reviewedButton}{pdfButton}</div></>}
          {waiting && <p className="text-xs text-amber-700">{waiting}</p>}
        </div>
      )} />
  );

  if (loading) return <Spinner label="Loading the quotation…" />;
  return (
    <div className="space-y-5">
      <button type="button" className={tcBtn.secondary} onClick={onClose}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> {closeLabel ?? 'View previous quotations'}</button>
      <PageTitle
        title={q ? `${q.number} · revision ${q.revision}` : 'New quotation'}
        subtitle={q ? undefined : source.proposalFirst ? 'Choose the client, add the services, set your selling prices and finalise: the proposal link is created for you.' : 'Choose the client, confirm the services and prices, then let the AI draft the text.'}
        actions={q && <DocBadge status={q.status} aiGenerated={q.aiGenerated} reviewed={q.reviewed} approval={approval} />}
      />
      {error && !(hasCart && draft) && <ErrorBanner message={error} />}
      {notice && !(hasCart && draft) && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}
      {final && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-sm">This quotation is final and cannot be changed. To change it, create a new revision; this one is kept.{q?.sentAt ? ` Sent to ${q.sentTo ?? 'the client'} on ${dateText(q.sentAt)}.` : ''}</div>}
      {q && q.status === 'DRAFT' && (q.approvalRequired ?? q.needsApproval) && (
        <div data-testid="quote-approval" className={`p-3 rounded-xl border text-sm ${q.approvalStatus === 'APPROVED' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : q.approvalStatus === 'REJECTED' ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <p className="font-semibold flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {q.approvalStatus === 'APPROVED' ? `Discount approved${q.approvedBy ? ` by ${q.approvedBy}` : ''}. ${source.proposalFirst ? 'You can finalise it.' : 'You can generate the PDF.'}`
              : q.approvalStatus === 'PENDING' ? 'Waiting for the CEO\'s approval of the discount.'
              : q.approvalStatus === 'REJECTED' ? `The discount was refused${q.approvalNote ? `: ${q.approvalNote}` : '.'} Change the prices, then ask again.`
              : 'Needs the CEO\'s approval: this quotation has a discount or a price below the price list.'}
          </p>
          {q.isMine && (q.approvalStatus === 'NONE' || q.approvalStatus === 'REJECTED') && (
            <button type="button" className={`${tcBtn.primary} mt-2`} disabled={busy !== null} onClick={() => void onRequestApproval()}>{busy === 'approval' ? 'Sending…' : 'Request approval'}</button>
          )}
          {q.canDecide && q.approvalStatus === 'PENDING' && (
            <div className="mt-2 flex flex-col sm:flex-row gap-2">
              <input className={tcInput} value={decisionNote} maxLength={2000} onChange={e => setDecisionNote(e.target.value)} placeholder="Note (needed to refuse)" aria-label="Decision note" />
              <button type="button" className={tcBtn.primary} disabled={busy !== null} onClick={() => void onDecide(true)}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Approve</button>
              <button type="button" className={tcBtn.secondary} disabled={busy !== null} onClick={() => void onDecide(false)}><XCircle className="w-4 h-4" aria-hidden="true" /> Refuse</button>
            </div>
          )}
        </div>
      )}

      {/* a draft keeps its cart, total and actions in view beside every section */}
      <div className={place === 'side' ? 'grid grid-cols-[minmax(0,1fr)_320px] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]' : ''}>
      <div className="min-w-0 space-y-5">
      <Section title="Client">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Select client" htmlFor="qt-client" required>
            {source.searchable && !q && <input className={`${tcInput} mb-2`} value={search} maxLength={100} onChange={e => setSearch(e.target.value)} placeholder="Search leads and customers by name, company or phone" aria-label="Search leads and customers" />}
            <select id="qt-client" className={tcInput} value={contactId} disabled={!!q || contacts.items === null} onChange={e => setContactId(e.target.value)}>
              <option value="">{contacts.items === null ? 'Loading…' : source.pickerLabel}</option>
              {q && !(contacts.items ?? []).some(c => c.id === contactId) && <option value={contactId}>{q.client?.name ?? 'Client'}{q.client?.company ? ` · ${q.client.company}` : ''}</option>}
              {/* opened for one lead (the lead workspace): it is the chosen client even when it is not in the searched list */}
              {!q && contact && contactId && !(contacts.items ?? []).some(c => c.id === contactId) && <option value={contactId}>{contact.name}{contact.company ? ` · ${contact.company}` : ''}</option>}
              {(contacts.items ?? []).map(c => <option key={c.id} value={c.id}>{c.name}{c.company ? ` · ${c.company}` : ''}</option>)}
            </select>
          </Field>
          {contact && (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs font-medium text-slate-500">Company</dt><dd>{contact.company || '-'}</dd></div>
              <div className="min-w-0"><dt className="text-xs font-medium text-slate-500">Contact</dt><dd className="[overflow-wrap:anywhere]">{contact.phone || '-'}{contact.email ? ` · ${contact.email}` : ''}</dd></div>
              {contact.context ? contact.context.map(r => (
                <div key={r.label} className="col-span-2 sm:col-span-1"><dt className="text-xs font-medium text-slate-500">{r.label}</dt>
                  <dd className="break-words">{r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">{r.value}</a> : r.value}</dd></div>
              )) : <div className="col-span-2"><dt className="text-xs font-medium text-slate-500">Business details</dt><dd className="whitespace-pre-wrap">{contact.details || '-'}</dd></div>}
              <div className="col-span-2"><dt className="text-xs font-medium text-slate-500">Requirements</dt><dd className="whitespace-pre-wrap">{client && 'requirements' in client && client.requirements ? client.requirements : source.searchable && source.proposalFirst ? 'Not recorded on the lead.' : source.searchable ? 'Write them in the notes below so the AI can use them.' : 'Not written yet. Add them in Tasks so the AI can use them.'}</dd></div>
            </dl>
          )}
        </div>
        {source.research && contactId && <ResearchCard key={contactId} access={source.research} clientKey={contactId} readOnly={notMine} reviewing={!onResearch && reviewing}
          onReview={onResearch ? () => onResearch(contactId) : () => setReviewing(v => !v)} />}
        {source.research && !onResearch && contactId && reviewing && <ClientResearchPanel key={`r-${contactId}`} customerId={contactId} readOnly={notMine} />}
        {!q && contacts.items?.length === 0 && <p className="text-sm text-amber-700 mt-2">{source.searchable ? 'No lead or customer found.' : 'You have no contacts yet.'}</p>}
      </Section>

      <Section title="Services and pricing" hint={source.proposalFirst ? 'Standard prices come from the pricing sheet. Set your own selling price in the cart.' : 'Prices start from the approved price list. A price that differs, or a service with no approved price, is flagged for review.'}>
        {prices.length > 0 && prices.every(p => !p.priced) && <p className="mb-3 text-sm text-amber-700">No approved prices have been set up yet. Ask your Department Head to add them; prices you type are flagged.</p>}
        {hasCart && (
          <div className="mb-4">
            {draft && <Catalogue catalog={catalog} lines={form.lines.map((line, index) => ({ index, line: line as CartLine })).filter(x => x.line.packageId)} disabled={busy !== null} onAdd={addPackage} editPrice={!!source.proposalFirst}
              emptyNote={catalogError ? `The price list could not be loaded: ${catalogError}` : 'The company price list is not available on this server yet. It is installed centrally for the whole Sales team; refresh the page in a moment, and if it stays empty, tell the CRM administrator.'} />}
            {place === 'page' && <div className="flex max-w-xl overflow-hidden rounded-xl border border-slate-200">{cart}</div>}
            {form.lines.some(l => !l.packageId) && <p className="mt-3 text-xs font-semibold text-slate-500">Price-list services</p>}
          </div>
        )}
        <div className="space-y-3">
          {form.lines.map((l, i) => {
            if (l.packageId) return null;
            const p = priceOf.get(l.serviceCode);
            if (source.proposalFirst) return (
              <div key={i} className="rounded-xl border border-slate-200 p-3 flex items-center gap-3 text-sm">
                <div className="min-w-0 flex-1"><p className="font-semibold text-slate-900">{p?.name || l.serviceCode}</p><p className="text-xs text-slate-500">Older price-list line · {l.quantity} × {inr(Number(l.unitPrice))}{Number(l.discountPct) > 0 ? ` · ${l.discountPct}% discount` : ''}</p></div>
                <span className="font-bold">{inr(est.per[i])}</span>
                {!ro && <button type="button" className={`${tcBtn.link} text-rose-600`} onClick={() => set('lines', form.lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`}><Trash2 className="w-4 h-4 inline" aria-hidden="true" /></button>}
              </div>
            );
            return (
              <div key={i} className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="grid grid-cols-2 lg:grid-cols-12 gap-2 items-end">
                  <div className="col-span-2 lg:col-span-4"><label className="text-xs font-medium text-slate-500" htmlFor={`qt-svc-${i}`}>Service</label>
                    <select id={`qt-svc-${i}`} className={tcInput} disabled={ro} value={l.serviceCode} onChange={e => chooseService(i, e.target.value)}>
                      <option value="">Choose a service…</option>
                      {prices.map(s => <option key={s.serviceCode} value={s.serviceCode}>{s.name}{s.priced ? '' : ' (no approved price)'}</option>)}
                    </select></div>
                  <div className="lg:col-span-1"><label className="text-xs font-medium text-slate-500" htmlFor={`qt-qty-${i}`}>Qty</label><input id={`qt-qty-${i}`} type="number" min="0" step="any" className={tcInput} disabled={ro} value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} /></div>
                  <div className="lg:col-span-2"><label className="text-xs font-medium text-slate-500" htmlFor={`qt-price-${i}`}>Unit price</label><input id={`qt-price-${i}`} type="number" min="0" step="0.01" className={tcInput} disabled={ro} value={l.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} /></div>
                  <div className="lg:col-span-1"><label className="text-xs font-medium text-slate-500" htmlFor={`qt-disc-${i}`}>Disc. %</label><input id={`qt-disc-${i}`} type="number" min="0" max="100" step="0.01" className={tcInput} disabled={ro || !p?.priced || !(p.maxDiscountPct ?? 0)} value={l.discountPct} onChange={e => setLine(i, { discountPct: e.target.value })} title={p?.priced ? (p.maxDiscountPct ? `Up to ${p.maxDiscountPct}% is allowed` : 'No discount is allowed on this service') : 'Discounts need an approved price'} /></div>
                  <div className="lg:col-span-1"><label className="text-xs font-medium text-slate-500" htmlFor={`qt-gst-${i}`}>GST %</label><input id={`qt-gst-${i}`} type="number" min="0" max="100" step="0.01" className={tcInput} disabled={ro || !form.gstApplicable} value={form.gstApplicable ? l.gstRate : '0'} onChange={e => setLine(i, { gstRate: e.target.value })} /></div>
                  <div className="lg:col-span-2 text-right"><div className="text-xs font-medium text-slate-500">Line total</div><div className="text-sm font-bold text-slate-900 py-2.5">{inr(est.per[i])}</div></div>
                  <div className="lg:col-span-1 text-right">{!ro && <button type="button" className={`${tcBtn.link} text-rose-600`} onClick={() => set('lines', form.lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`}><Trash2 className="w-4 h-4 inline" aria-hidden="true" /></button>}</div>
                </div>
                {p && <p className="text-[11px] text-slate-500">{p.priced ? `Approved price: ${inr(p.unitPrice)} ${p.unitLabel || ''}${p.gstRate !== null ? ` · GST ${p.gstRate}%` : ''}` : 'This service has no approved price: the price you type will be flagged.'}</p>}
                <input className={tcInput} disabled={ro} value={l.description} maxLength={1500} onChange={e => setLine(i, { description: e.target.value })} placeholder="Service description for this client (optional)" aria-label={`Description of line ${i + 1}`} />
              </div>
            );
          })}
          {!ro && (
            <div className="flex flex-wrap gap-2">
              {/* with the package catalogue the cart above is the only way to add services; the old rows stay only for older quotations */}
              {catalog.length === 0 && !source.proposalFirst && <button type="button" className={tcBtn.secondary} onClick={() => addLine()}><Plus className="w-4 h-4" aria-hidden="true" /> Add service</button>}
              {catalog.length === 0 && !source.proposalFirst && contact && contact.services.length > 0 && <button type="button" className={tcBtn.secondary} onClick={addInterested}>Add the services the client asked for</button>}
            </div>
          )}
          {!source.proposalFirst && <label className="flex items-center gap-2 text-sm text-slate-700 pt-1"><input type="checkbox" className="rounded border-slate-300" disabled={ro} checked={form.gstApplicable} onChange={e => set('gstApplicable', e.target.checked)} /> GST applies to this quotation (no tax is added unless you tick this)</label>}
        </div>
        {flags.length > 0 && <ul className="mt-3 space-y-1" aria-label="Price review">{flags.map((f, i) => <li key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">{f.message}</li>)}</ul>}
        {!hasCart && <dl className="mt-4 ml-auto max-w-xs space-y-1 text-sm" data-testid="quote-totals">
          <div className="flex justify-between"><dt className="text-slate-500">Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
          {totals.discount > 0 && <div className="flex justify-between"><dt className="text-slate-500">Discount</dt><dd>- {inr(totals.discount)}</dd></div>}
          {form.gstApplicable && <div className="flex justify-between"><dt className="text-slate-500">GST</dt><dd>{inr(totals.tax)}</dd></div>}
          <div className="flex justify-between border-t border-slate-200 pt-1.5 font-extrabold text-slate-900"><dt>Total quotation value</dt><dd data-testid="quote-total">{inr(totals.total)}</dd></div>
          <p className="text-[11px] text-slate-500 text-right">{totals.saved ? 'Calculated by the system when you save.' : 'Estimate; the system calculates the real figures when you save.'}</p>
        </dl>}
      </Section>

      {!source.proposalFirst && <Section title="Commercial terms">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Field label="Validity period (days)" htmlFor="qt-valid" required><input id="qt-valid" type="number" min="1" max="365" className={tcInput} disabled={ro} value={form.validityDays} onChange={e => set('validityDays', e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Payment terms" htmlFor="qt-pay" required><input id="qt-pay" className={tcInput} disabled={ro} maxLength={2000} value={form.paymentTerms} onChange={e => set('paymentTerms', e.target.value)} placeholder="Type the agreed terms. The AI will not make them up." /></Field></div>
          <div className="md:col-span-3"><Field label="Delivery / implementation timeline" htmlFor="qt-time"><input id="qt-time" className={tcInput} disabled={ro} maxLength={1000} value={form.timeline} onChange={e => set('timeline', e.target.value)} /></Field></div>
          <div className="md:col-span-3"><Field label="Additional notes" htmlFor="qt-notes"><textarea id="qt-notes" className={`${tcInput} min-h-[70px]`} disabled={ro} maxLength={3000} value={form.notes} onChange={e => set('notes', e.target.value)} /></Field></div>
        </div>
      </Section>}

      {!final && !notMine && !source.proposalFirst && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-5 flex flex-col lg:flex-row lg:items-end gap-3">
          <div className="flex-1"><label htmlFor="qt-ai-notes" className="text-sm font-bold text-slate-900 flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-blue-600" aria-hidden="true" /> Generate with AI</label>
            <p className="text-xs text-slate-600 mb-2">The AI writes the introduction, the requirements, the service descriptions and the terms text from this client's data. It cannot change prices, tax or totals, and it does not invent terms.</p>
            <input id="qt-ai-notes" className={tcInput} value={instructions} maxLength={600} onChange={e => setInstructions(e.target.value)} placeholder="Anything to emphasise? (optional)" /></div>
          <button type="button" className={`${tcBtn.primary} shrink-0`} disabled={busy !== null} onClick={() => void onAi()}>{busy === 'ai' ? 'Drafting…' : <><Sparkles className="w-4 h-4" aria-hidden="true" /> {q?.aiGenerated ? 'Regenerate with AI' : 'Generate with AI'}</>}</button>
        </div>
      )}

      {!source.proposalFirst && <Section title="Quotation text" hint="Review and edit everything the AI wrote. It is a draft until you finalise it.">
        {(q?.content.missingInformation?.length ?? 0) > 0 && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-bold mb-1">The AI needs you to confirm</p><ul className="list-disc pl-5">{q!.content.missingInformation!.map(m => <li key={m}>{m}</li>)}</ul></div>
        )}
        <div className="space-y-4">
          {TEXT_FIELDS.map(f => (
            <Field key={f.key} label={f.label} htmlFor={`qt-${f.key}`}><textarea id={`qt-${f.key}`} className={`${tcInput} min-h-[84px]`} disabled={ro} maxLength={3000} value={form[f.key] as string} onChange={e => set(f.key, e.target.value as never)} /></Field>
          ))}
          {form.lines.some(l => l.serviceCode) && (
            <div>
              <span className={`${'block text-xs font-medium text-slate-600 mb-1'}`}>Service descriptions</span>
              <div className="space-y-2">{form.lines.filter(l => l.serviceCode).map(l => (
                <div key={l.serviceCode}><label className="text-xs font-medium text-slate-500" htmlFor={`qt-sd-${l.serviceCode}`}>{priceOf.get(l.serviceCode)?.name || (l.packageId && catalogById.get(l.packageId) ? `${catalogById.get(l.packageId)!.serviceName} (${planText(catalogById.get(l.packageId)!)})` : l.serviceCode)}</label>
                  <textarea id={`qt-sd-${l.serviceCode}`} className={`${tcInput} min-h-[60px]`} disabled={ro} maxLength={1500} value={form.serviceDescriptions[l.serviceCode] || ''} onChange={e => set('serviceDescriptions', { ...form.serviceDescriptions, [l.serviceCode]: e.target.value })} /></div>
              ))}</div>
            </div>
          )}
          <Field label="Exclusions (one per line)" htmlFor="qt-excl"><textarea id="qt-excl" className={`${tcInput} min-h-[70px]`} disabled={ro} value={form.exclusions} onChange={e => set('exclusions', e.target.value)} /></Field>
          <Field label="Other notes for the client (one per line)" htmlFor="qt-xnotes"><textarea id="qt-xnotes" className={`${tcInput} min-h-[70px]`} disabled={ro} value={form.extraNotes} onChange={e => set('extraNotes', e.target.value)} /></Field>
        </div>
      </Section>}

      {source.proposalFirst
        ? q && q.isMine && final && (
          <>
            <div id="proposal-link-card" className="scroll-mt-4"><ProposalLinkCard quotation={q} reloadKey={linkKey} /></div>
            <details id="web-proposal" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white">
              <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-slate-700">Proposal details: insights, theme, versions and client activity</summary>
              <div className="pb-2"><ProposalPanel quotation={q} /></div>
            </details>
          </>
        )
        : q && q.isMine && <div id="web-proposal" className="scroll-mt-4"><ProposalPanel quotation={q} /></div>}

      {preview && <QuotationPreview form={form} q={q} est={est} total={totals.total} names={{ ...Object.fromEntries(prices.map(p => [p.serviceCode, p.name])), ...Object.fromEntries(catalog.map(p => [p.packageId, `${p.serviceName} (${p.planLabel || p.plan})`])) }} client={client ? { name: client.name, company: client.company ?? null } : null} />}

      </div>
      {place === 'side' && <div className="sticky top-20 flex max-h-[calc(100vh-6rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white">{cart}</div>}
      </div>

      {place === 'sheet' && <CartBar count={form.lines.length} total={totals.total} message={sheet ? null : error ? { text: error, error: true } : notice ? { text: notice, error: false } : null} onOpen={() => setSheet(true)}
        action={source.proposalFirst ? { label: 'Review cart', onClick: () => setSheet(true) } : { label: 'Review Proposal', onClick: showPreview, disabled: busy !== null || form.lines.length === 0 }} />}
      {place === 'sheet' && sheet && <CartSheet onClose={() => setSheet(false)}>{cart}</CartSheet>}

      {/* without the cart (an older price list), on somebody else's draft and once final: the actions stay in one bar above the phone's tab bar */}
      {(!draft || !hasCart) && <div className="sticky z-10 -mx-4 sm:mx-0 border-t sm:border sm:rounded-2xl border-slate-200 bg-white p-3 flex flex-wrap items-center gap-2 shadow-sm" style={{ bottom: 'var(--tabbar-h, 0px)' }}>
        {notMine && !final ? previewButton : !final ? (
          <>
            {saveButton}{previewButton}{reviewedButton}
            <span className="flex-1" />
            {waiting && <span className="text-xs text-amber-700">{waiting}</span>}
            {pdfButton}
          </>
        ) : (
          <>
            {source.proposalFirst && q?.isMine && <button type="button" className={tcBtn.primary} onClick={toProposal}><Globe2 className="w-4 h-4" aria-hidden="true" /> Proposal link</button>}
            <button type="button" className={source.proposalFirst ? tcBtn.secondary : tcBtn.primary} onClick={() => void onFile('download')} disabled={busy !== null}><Download className="w-4 h-4" aria-hidden="true" /> {source.proposalFirst ? 'PDF copy' : 'Download PDF'}</button>
            {!source.proposalFirst && <button type="button" className={tcBtn.secondary} onClick={() => void onFile('view')} disabled={busy !== null}><Eye className="w-4 h-4" aria-hidden="true" /> View PDF</button>}
            {source.proposalFirst && source.emailPdf && q?.isMine && (q.status === 'FINAL' || q.status === 'SENT') && <button type="button" className={tcBtn.secondary} onClick={() => void onSend()} disabled={busy !== null}><Send className="w-4 h-4" aria-hidden="true" /> {busy === 'send' ? 'Sending…' : 'E-mail PDF'}</button>}
            {q?.isMine !== false && <button type="button" className={tcBtn.secondary} onClick={() => void onRevise()} disabled={busy !== null}><FilePlus2 className="w-4 h-4" aria-hidden="true" /> Create revision</button>}
            <span className="flex-1" />
            {!source.proposalFirst && q?.isMine && (q.status === 'FINAL' || q.status === 'SENT') && <button type="button" className={tcBtn.primary} onClick={() => void onSend()} disabled={busy !== null}><Send className="w-4 h-4" aria-hidden="true" /> {busy === 'send' ? 'Sending…' : q.status === 'SENT' ? 'Send again' : 'Send to client'}</button>}
            {q?.status === 'SENT' && <>
              <button type="button" className={tcBtn.secondary} onClick={() => void onOutcome('ACCEPTED')} disabled={busy !== null}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Client accepted</button>
              <button type="button" className={tcBtn.secondary} onClick={() => void onOutcome('REJECTED')} disabled={busy !== null}><XCircle className="w-4 h-4" aria-hidden="true" /> Client rejected</button>
            </>}
          </>
        )}
      </div>}
    </div>
  );
};

const QuotationPreview: React.FC<{ form: Form; q: QuotationDetail | null; est: ReturnType<typeof estimate>; total: number; names: Record<string, string>; client: { name: string; company: string | null } | null }> = ({ form, q, est, total, names, client }) => (
  <section id="quotation-preview" className="scroll-mt-20 rounded-2xl border-2 border-dashed border-slate-300 bg-white p-4 sm:p-6 space-y-3" aria-label="Quotation preview">
    <p className="text-xs font-medium text-slate-400">Preview (draft; the PDF is made when you generate it)</p>
    <h2 className="text-xl font-extrabold text-slate-900">Quotation {q ? q.number : ''}</h2>
    {client && <p className="text-sm text-slate-600">Prepared for {client.company || client.name}</p>}
    {form.introduction && <p className="text-sm whitespace-pre-wrap">{form.introduction}</p>}
    {form.understanding && <><h3 className="font-bold text-sm">Understanding of your requirements</h3><p className="text-sm whitespace-pre-wrap">{form.understanding}</p></>}
    <div className="overflow-x-auto"><table className="w-full text-left text-sm min-w-[440px]"><thead><tr className="text-left text-xs text-slate-500"><th>Service</th><th className="text-right">Qty</th><th className="text-right">Unit price</th><th className="text-right">Total</th></tr></thead>
      <tbody>{form.lines.map((l, i) => <tr key={i} className="border-t border-slate-100"><td className="py-1.5">{names[l.packageId] || names[l.serviceCode] || l.serviceCode}{form.serviceDescriptions[l.serviceCode] ? <div className="text-xs text-slate-500">{form.serviceDescriptions[l.serviceCode]}</div> : null}</td><td className="text-right">{l.quantity}</td><td className="text-right">{inr(Number(l.unitPrice))}</td><td className="text-right">{inr(est.per[i])}</td></tr>)}</tbody></table></div>
    <p className="text-right font-bold">Total {inr(total)}{form.gstApplicable ? ' (including GST)' : ' (GST not applied)'}</p>
    {form.paymentTerms && <p className="text-sm"><b>Payment terms:</b> {form.paymentTerms}</p>}
    {form.validityDays && <p className="text-sm"><b>Valid for:</b> {form.validityDays} days</p>}
    {form.timeline && <p className="text-sm"><b>Timeline:</b> {form.timeline}</p>}
  </section>
);
