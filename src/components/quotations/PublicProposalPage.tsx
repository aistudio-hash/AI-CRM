import React, { useEffect, useState } from 'react';
import { ArrowRight, Bot, Building2, Check, CheckCircle2, Clock3, Dumbbell, Gem, Gift, GraduationCap, Handshake, Lightbulb, ListChecks, Lock, Mail, MessageCircle, Phone, Plus, ShoppingBag, Sparkles, Stethoscope, TrendingUp, Trophy, Users, UtensilsCrossed, X } from 'lucide-react';
import type { ProposalOffer, ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';

/**
 * The client's web proposal (/proposal/<token>): no login, a single-scrolling sales page in the business's own theme. Ten parts: introduction,
 * Amuwa, the research (strengths, growth, competitors, recommendations), the research's problems with the Amuwa service for each (the client may
 * add an approved package), the interactive price, the Amuwa group's brands, the final offer, then accept or negotiate. Everything comes from
 * the published snapshot; the server prices any added service again, decides expiry and records the answer against the exact version shown.
 */

const FALLBACK: ProposalTheme = { preset: 'general', primary: '#1e3a8a', accent: '#f59e0b', background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', font: 'sans' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const fontOf = (t: ProposalTheme) => (t.font === 'serif' ? 'Georgia, "Times New Roman", serif' : 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif');

const Shell: React.FC<{ theme: ProposalTheme | null; children: React.ReactNode }> = ({ theme, children }) => {
  const t = theme ?? FALLBACK;
  return <div style={{ background: t.background, color: t.text, fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif', minHeight: '100vh' }}>{children}</div>;
};
const Narrow: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="max-w-3xl mx-auto px-4 py-6 sm:py-10 space-y-5">{children}</div>;
/** One part of the page: a kicker, a heading in the theme's display font and an optional one-line lead. */
const Part: React.FC<{ theme: ProposalTheme; id: string; kicker: string; title: string; lead?: string; children: React.ReactNode; tint?: boolean }> = ({ theme: t, id, kicker, title, lead, children, tint }) => (
  <section id={id} aria-label={title} className="scroll-mt-4 py-12 sm:py-16" style={tint ? { background: `${t.primary}08` } : undefined}>
    <div className="max-w-6xl mx-auto px-4 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.2em]" style={{ color: t.accent }}>{kicker}</p>
      <h2 className="mt-2 text-2xl sm:text-3xl font-bold leading-tight" style={{ color: t.primary, fontFamily: fontOf(t) }}>{title}</h2>
      {lead && <p className="mt-2 max-w-2xl text-sm sm:text-base" style={{ color: t.muted }}>{lead}</p>}
      <div className="mt-6 sm:mt-8">{children}</div>
    </div>
  </section>
);

/** One picture per industry, drawn with the theme's colours (no stock photos: nothing to load or license). */
const INDUSTRY_ICON: Record<string, typeof Gem> = {
  jewellery: Gem, restaurant: UtensilsCrossed, healthcare: Stethoscope, salon: Sparkles, realestate: Building2, retail: ShoppingBag, education: GraduationCap, fitness: Dumbbell
};
/** The Amuwa group's own brands (the logos the CRM already ships in /public/logos). */
const GROUP_BRANDS = [['amuwa', 'Amuwa Corporation'], ['wabastore', 'Wabastore'], ['wabastar', 'Wabastar'], ['whatsbox', 'WhatsBox'], ['dtalk', 'DTalk'], ['digitree', 'Digitree'], ['mpillar', 'MPillar'], ['designstudio', 'Design Studio']];
/** "Service: detail" (how the research drafts a point) as a title and a body. */
const split = (x: string) => { const i = x.indexOf(': '); return i > 0 && i < 80 ? { title: x.slice(0, i), body: x.slice(i + 2) } : { title: '', body: x }; };
const words = (x: string) => new Set(x.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3 && !['panel', 'package', 'monthly', 'annual', 'service', 'services'].includes(w)));
const overlaps = (a: string, b: string) => { const w = words(b); return [...words(a)].some(x => w.has(x)); };
/** What a selected service does for the business when the research has no matching point: plain product copy, never a claim about the client. */
const CATEGORY_VALUE: Record<string, string> = {
  AUTOMATION: 'Answers and follows up with your customers automatically, so no enquiry waits and your team saves time.',
  CHANNEL: 'Lets you reach customers where they already are, with your brand name and verified messages.',
  RECHARGE: 'The message credit to run your campaigns and customer updates.',
  ADDON: 'Connects the solution to the tools you already use, so it fits your daily work.'
};

export type ProposalAnswer = (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', b: { name: string; note: string; website: string; addons: number[]; expectedPrice?: number }) => Promise<void>;

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons, no fixed cart bar there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: ProposalAnswer; preview?: boolean }> = ({ data, onAnswer, preview }) => {
  const t = data.theme ?? FALLBACK;
  const ins = data.insights ?? {};
  const inv = data.investment;
  const a = data.associate;
  const phone = a?.phone ? a.phone.replace(/\D/g, '') : '';
  const Icon = INDUSTRY_ICON[t.preset] ?? Sparkles;
  const biz = data.business;
  const display = { fontFamily: fontOf(t) };
  // the person's first name only when it is not already the business name ("Ridhima, here is your plan for Ridhima" never)
  const person = biz.contactName && !biz.name.toLowerCase().includes(biz.contactName.toLowerCase()) ? biz.contactName : null;
  const strengths = ins.strengths ?? [];
  const growth = [...(ins.weaknesses ?? []), ...(ins.opportunities ?? [])];
  const competitors = (ins.competitors ?? []).map(split);
  const research = (ins.recommendations ?? []).map(split);
  const offers = data.offers ?? [];
  const addable = offers.filter(o => !o.included && o.price !== null);
  // a quoted service is explained by the research point that names it
  const included = data.solutions.map(s => ({ ...s, why: research.find(r => r.title && overlaps(r.title, s.name)) }));
  const hasResearch = strengths.length + growth.length + competitors.length + research.length > 0;
  const answered = data.response === 'ACCEPTED';

  const [picked, setPicked] = useState<number[]>([]);
  const toggle = (k: number) => setPicked(p => (p.includes(k) ? p.filter(x => x !== k) : [...p, k]));
  const added = addable.filter(o => picked.includes(o.key));
  // shown to the client as an estimate; the database prices the chosen packages again from the published version
  const addGst = (o: ProposalOffer) => (inv.gstApplicable ? Math.round((o.price ?? 0) * (o.gstRate ?? 18)) / 100 : 0);
  const addNet = added.reduce((s, o) => s + (o.price ?? 0), 0);
  const addTax = added.reduce((s, o) => s + addGst(o), 0);
  const total = inv.total + addNet + addTax;

  const [offerOpen, setOfferOpen] = useState(false);
  const [mode, setMode] = useState<'none' | 'accept' | 'changes'>('none');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [expected, setExpected] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = (m: 'accept' | 'changes') => { setMode(m); setError(null); window.setTimeout(() => document.getElementById('answer')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); };
  const submit = async () => {
    if (!onAnswer || busy) return;
    const price = expected.trim() ? Number(expected.replace(/[,\s₹]/g, '')) : undefined;
    if (mode === 'changes' && price !== undefined && !(price > 0 && price <= 1e9)) { setError('Enter the price you expect in rupees, for example 25000.'); return; }
    if (mode === 'changes' && note.trim().length < 3 && price === undefined) { setError('Tell us what you would like to change, or the price you expect.'); return; }
    setBusy(true); setError(null);
    try {
      await onAnswer(mode === 'accept' ? 'ACCEPTED' : 'CHANGES_REQUESTED', { name: name.trim(), note: note.trim(), website, addons: added.map(o => o.key), expectedPrice: mode === 'changes' ? price : undefined });
      setMode('none');
    } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); }
  };
  const field = 'mt-1 w-full rounded-xl border px-3 py-2.5 text-sm focus:outline-none focus:ring-2';
  const fieldStyle = { borderColor: `${t.muted}55`, background: t.surface, color: t.text };
  const card = { background: t.surface, borderColor: `${t.accent}33` };
  const primaryBtn = 'inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl font-bold text-white shadow-sm transition-transform hover:-translate-y-0.5 disabled:opacity-60 disabled:hover:translate-y-0';
  const ghostBtn = 'inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl font-bold border-2 transition-colors disabled:opacity-60';
  const validText = day(data.validUntil ?? data.expiresAt);

  const Summary = (
    <div className="rounded-3xl border p-5 sm:p-6 shadow-sm" style={card} data-testid="quote-summary">
      <p className="text-sm font-bold" style={{ color: t.primary }}>Your quotation summary</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Quoted services</dt><dd>{money(inv.subtotal)}</dd></div>
        {inv.discountTotal > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Discount</dt><dd>- {money(inv.discountTotal)}</dd></div>}
        {added.length > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Added by you ({added.length})</dt><dd>{money(addNet)}</dd></div>}
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(inv.taxTotal + addTax) : 'Not applicable'}</dd></div>
      </dl>
      <div className="mt-4 rounded-2xl p-4 text-white" style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.primary}e6 65%, ${t.accent})` }}>
        <p className="text-xs font-semibold opacity-90">Final quotation value</p>
        <p className="text-2xl sm:text-3xl font-extrabold" data-testid="quote-total">{money(total)}</p>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-xs" style={{ color: t.muted }}><Clock3 className="w-3.5 h-3.5" aria-hidden="true" /> Valid until {validText}</p>
      <button type="button" onClick={() => setOfferOpen(true)} className={`${primaryBtn} mt-4 w-full`} style={{ background: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" /> View your final offer</button>
    </div>
  );

  return (
    <Shell theme={t}>
      {/* 1. Amuwa branding and the client's business */}
      <header className="relative overflow-hidden text-white" style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.primary}f0 55%, ${t.accent})` }}>
        <Icon aria-hidden className="absolute -right-6 sm:right-10 bottom-0 sm:top-1/2 sm:-translate-y-1/2 w-40 h-40 sm:w-72 sm:h-72 opacity-10" />
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-3 py-4 border-b border-white/15">
            <span className="w-12 h-12 rounded-xl bg-white p-1.5 shrink-0"><img src="/amuwa-logo.png" alt="Amuwa Corporation" width={48} height={48} className="w-full h-full object-contain" /></span>
            <div className="flex-1 min-w-[9rem]"><p className="font-extrabold leading-tight">Amuwa Corporation</p><p className="text-xs opacity-80">We Help The World To Find You</p></div>
            <p className="text-xs opacity-85 text-right">{data.quotationNo}{data.revision > 1 ? ` · rev. ${data.revision}` : ''}{preview ? ' · preview' : ''}{data.quotationDate ? <><br />{day(data.quotationDate)}</> : null}</p>
          </div>
          <div className="py-12 sm:py-20 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] opacity-85">A growth plan prepared for</p>
            <h1 className="mt-3 text-4xl sm:text-6xl font-extrabold leading-[1.05]" style={display}>{biz.name}</h1>
            {(biz.category || biz.city) && <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-sm">{[biz.category, biz.city].filter(Boolean).join(' · ')}</p>}
            <p className="mt-5 text-base sm:text-lg opacity-95 leading-relaxed">
              {person ? `${person}, ` : ''}{ins.overview || `${person ? 'here' : 'Here'} is how ${biz.name} can win more customers, answer every enquiry on time and grow with smart automation.`}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href="#solutions" className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-white font-bold" style={{ color: t.primary }}>See your plan <ArrowRight className="w-4 h-4" aria-hidden="true" /></a>
              <span className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/15 text-sm font-semibold"><Clock3 className="w-4 h-4" aria-hidden="true" /> Valid until {validText}</span>
            </div>
          </div>
        </div>
      </header>

      {/* 2. Meet Amuwa Corporation */}
      <Part theme={t} id="amuwa" kicker="Meet Amuwa Corporation" title="You're in the right place. Let's make your business smarter."
        lead="Amuwa helps businesses answer every customer instantly, follow up automatically and grow online, all from one simple platform.">
        <ul className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[{ icon: Bot, title: 'Business automation', body: 'Replies, reminders and follow-ups that run themselves.' },
            { icon: MessageCircle, title: 'Customer engagement', body: 'Reach customers on WhatsApp and messages they already use.' },
            { icon: TrendingUp, title: 'Digital growth', body: 'Be found online and turn more enquiries into sales.' }].map(x => (
            <li key={x.title} className="rounded-2xl border p-5" style={card}>
              <span className="inline-flex w-10 h-10 items-center justify-center rounded-xl" style={{ background: `${t.accent}22`, color: t.primary }}><x.icon className="w-5 h-5" aria-hidden="true" /></span>
              <p className="mt-3 font-bold" style={{ color: t.primary }}>{x.title}</p>
              <p className="mt-1 text-sm" style={{ color: t.muted }}>{x.body}</p>
            </li>
          ))}
        </ul>
      </Part>

      {/* 3. The research: only what it verified */}
      <Part theme={t} id="research" kicker="Your business research" title={`What we found about ${biz.name}`} tint
        lead={hasResearch ? 'A short review of your business online, from the research we ran for you.' : undefined}>
        {hasResearch ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[{ title: 'Business strengths', icon: Trophy, items: strengths },
              { title: 'Growth opportunities', icon: TrendingUp, items: growth },
              { title: 'Competitor insights', icon: Users, items: ins.competitors ?? [] },
              { title: 'Recommendations', icon: Lightbulb, items: ins.recommendations ?? [] }].filter(c => c.items.length > 0).map(c => (
              <div key={c.title} className="rounded-2xl border p-5" style={card}>
                <p className="flex items-center gap-2 font-bold" style={{ color: t.primary }}><span className="inline-flex w-8 h-8 items-center justify-center rounded-lg" style={{ background: `${t.accent}22` }}><c.icon className="w-4 h-4" aria-hidden="true" style={{ color: t.primary }} /></span>{c.title}</p>
                <ul className="mt-3 space-y-2 text-sm">{c.items.map((x, i) => { const p = split(x); return (
                  <li key={i} className="flex gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" style={{ color: t.accent }} />
                    <span>{p.title && <b style={{ color: t.text }}>{p.title}: </b>}<span style={{ color: t.muted }}>{p.body}</span></span></li>); })}</ul>
              </div>
            ))}
          </div>
        ) : <p className="rounded-2xl border p-5 text-sm" style={{ ...card, color: t.muted }}>Your detailed business review is being prepared. {a?.name ?? 'Your Business Associate'} will walk you through it on your next call.</p>}
      </Part>

      {/* 4 and 5. The research's problems with the Amuwa service for each; an approved package can be added to the quotation */}
      <Part theme={t} id="solutions" kicker="Your challenges. Our solutions." title="How Amuwa solves what is holding you back"
        lead={offers.length ? 'Each challenge comes from your research, with the Amuwa service that fixes it.' : 'The services in your quotation and what each one does for you.'}>
        <ul className="space-y-4">
          {(offers.length ? offers : included.map((s, i) => ({ key: -i - 1, challenge: s.why?.body ?? '', benefit: s.benefit ?? CATEGORY_VALUE[s.category ?? ''] ?? null, service: s.name, included: true, plan: s.plan, description: null, price: null, gstRate: null }))).map(o => {
            const on = picked.includes(o.key);
            return (
              <li key={o.key} className={`grid grid-cols-1 ${o.challenge ? 'md:grid-cols-[1fr_auto_1.3fr]' : ''} gap-3 md:items-stretch`}>
                {o.challenge && <div className="rounded-2xl border p-5" style={{ background: t.background, borderColor: `${t.muted}33` }}>
                  <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: t.muted }}>Business challenge</p>
                  <p className="mt-1.5 font-semibold">{o.challenge}</p>
                </div>}
                {o.challenge && <div className="flex items-center justify-center" aria-hidden="true"><span className="w-10 h-10 rounded-full flex items-center justify-center text-white rotate-90 md:rotate-0" style={{ background: t.accent }}><ArrowRight className="w-5 h-5" /></span></div>}
                <div className="rounded-2xl border p-5 flex flex-col" style={{ ...card, borderLeftWidth: 4, borderLeftColor: t.accent }}>
                  <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: t.accent }}>Recommended solution</p>
                  <p className="mt-1 text-lg font-bold" style={{ color: t.primary }}>{o.service}{o.plan && <span className="ml-2 text-xs font-medium" style={{ color: t.muted }}>{o.plan}</span>}</p>
                  {(o.benefit || o.description) && <p className="mt-1 text-sm" style={{ color: t.muted }}>{o.benefit || o.description}</p>}
                  <div className="mt-4 flex flex-wrap items-center gap-3 md:mt-auto md:pt-4">
                    {o.included ? <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold" style={{ background: `${t.primary}14`, color: t.primary }}><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Already included</span>
                      : <>
                        <span className="text-sm font-bold">{money(o.price ?? 0)}<span className="font-normal text-xs" style={{ color: t.muted }}>{inv.gstApplicable ? ' + GST' : ''}</span></span>
                        <button type="button" disabled={answered} aria-pressed={on} onClick={() => toggle(o.key)} className="ml-auto inline-flex items-center gap-1.5 h-10 px-4 rounded-xl text-sm font-bold border-2 transition-colors disabled:opacity-60"
                          style={on ? { background: t.primary, borderColor: t.primary, color: '#fff' } : { borderColor: t.primary, color: t.primary }}>
                          {on ? <><Check className="w-4 h-4" aria-hidden="true" /> Added</> : <><Plus className="w-4 h-4" aria-hidden="true" /> Add to my quotation</>}
                        </button>
                      </>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {(ins.requirements ?? []).length > 0 && (
          <div className="mt-5 rounded-2xl border p-5" style={card}>
            <p className="flex items-center gap-2 text-sm font-bold" style={{ color: t.primary }}><ListChecks className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} /> What you told us you need</p>
            <ul className="mt-2 space-y-1 text-sm list-disc pl-5" style={{ color: t.muted }}>{ins.requirements!.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
      </Part>

      {/* 6. The interactive price: the Business Associate's quotation is fixed; the client's additions update the total */}
      <Part theme={t} id="pricing" kicker="Your quotation" title="Your plan and price" tint lead="Your quoted services are fixed. Add any recommended service above and the total updates here.">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_22rem] gap-6 items-start">
          <div className="rounded-3xl border p-5 sm:p-6" style={card}>
            <p className="text-sm font-bold" style={{ color: t.primary }}>In your quotation</p>
            <ul className="mt-2 divide-y" style={{ borderColor: `${t.muted}22` }}>
              {inv.lines.map((l, i) => (
                <li key={i} className="py-3 flex items-start gap-3">
                  <Lock className="w-4 h-4 mt-0.5 shrink-0" aria-label="Fixed price" style={{ color: t.muted }} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-sm">{l.name}</p>
                    <p className="text-xs" style={{ color: t.muted }}>{[l.plan, `Qty ${l.quantity}`, l.quantity > 1 ? `${money(l.unitPrice)} each` : ''].filter(Boolean).join(' · ')}</p>
                    {l.discount > 0 && <p className="text-xs font-semibold" style={{ color: t.accent }}>{l.discountPct}% off: you save {money(l.discount)}</p>}
                  </div>
                  <p className="text-sm font-bold whitespace-nowrap">{money(l.total - l.gst)}</p>
                </li>
              ))}
            </ul>
            {added.length > 0 && <>
              <p className="mt-4 text-sm font-bold" style={{ color: t.primary }}>Added by you</p>
              <ul className="mt-2 divide-y" style={{ borderColor: `${t.muted}22` }}>
                {added.map(o => (
                  <li key={o.key} className="py-3 flex items-start gap-3">
                    <Plus className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" style={{ color: t.accent }} />
                    <div className="min-w-0 flex-1"><p className="font-semibold text-sm">{o.service}</p><p className="text-xs" style={{ color: t.muted }}>{[o.plan, 'Qty 1'].filter(Boolean).join(' · ')}</p></div>
                    <p className="text-sm font-bold whitespace-nowrap">{money(o.price ?? 0)}</p>
                    {!answered && <button type="button" onClick={() => toggle(o.key)} className="p-1 rounded-lg" style={{ color: t.muted }} aria-label={`Remove ${o.service}`}><X className="w-4 h-4" /></button>}
                  </li>
                ))}
              </ul>
            </>}
            {(data.paymentTerms || data.timeline) && <div className="mt-4 space-y-1 text-sm" style={{ color: t.muted }}>
              {data.paymentTerms && <p><b style={{ color: t.text }}>Payment terms:</b> {data.paymentTerms}</p>}
              {data.timeline && <p><b style={{ color: t.text }}>Timeline:</b> {data.timeline}</p>}
            </div>}
            <p className="mt-4 text-xs" style={{ color: t.muted }}>Want a different price? Use Negotiate below and {a?.name ?? 'your Business Associate'} will get back to you.</p>
          </div>
          <div className={preview ? '' : 'lg:sticky lg:top-4'}>{Summary}</div>
        </div>
      </Part>

      {/* 7. The Amuwa group's brands */}
      <Part theme={t} id="brands" kicker="Trusted brands" title="Part of the Amuwa group" lead="The brands behind the solutions in your plan.">
        <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {GROUP_BRANDS.map(([f, n]) => (
            <li key={f} className="rounded-2xl border bg-white h-24 flex items-center justify-center p-4" style={{ borderColor: `${t.muted}22` }}>
              <img src={`/logos/${f}.png`} alt={n} loading="lazy" className="max-h-16 max-w-full object-contain" />
            </li>
          ))}
        </ul>
      </Part>

      {/* 8 to 10. The final offer, then accept or negotiate */}
      <Part theme={t} id="answer" kicker="Next steps" title={answered ? 'Thank you for choosing Amuwa' : 'Ready to grow?'} tint
        lead={answered ? undefined : 'View your final offer, then accept it or tell us what you would like changed.'}>
        <div className="max-w-2xl">
          {answered ? (
            <p className="flex items-center gap-2 font-semibold" style={{ color: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} will contact you about the next steps.</p>
          ) : mode === 'none' ? (
            <>
              {data.response === 'CHANGES_REQUESTED' && <p className="mb-4 text-sm" style={{ color: t.muted }}>Thank you, we received your request. {a?.name ?? 'Your associate'} will send you an updated proposal on this same link.</p>}
              <button type="button" onClick={() => setOfferOpen(true)} className={`${ghostBtn} w-full mb-3`} style={{ borderColor: t.accent, color: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" /> View your final offer</button>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button type="button" disabled={!onAnswer} onClick={() => open('accept')} className={primaryBtn} style={{ background: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> Accept quotation</button>
                <button type="button" disabled={!onAnswer} onClick={() => open('changes')} className={ghostBtn} style={{ borderColor: t.primary, color: t.primary }}><Handshake className="w-5 h-5" aria-hidden="true" /> Negotiate quotation</button>
              </div>
            </>
          ) : (
            <form className="rounded-3xl border p-5 sm:p-6 space-y-3" style={card} onSubmit={e => { e.preventDefault(); void submit(); }}>
              <p className="font-bold" style={{ color: t.primary }}>{mode === 'accept' ? `Accept ${data.quotationNo} for ${money(total)}` : 'Negotiate your quotation'}</p>
              {added.length > 0 && <p className="text-sm" style={{ color: t.muted }}>Including the services you added: {added.map(o => o.service).join(', ')}.</p>}
              <label className="block text-xs font-semibold" style={{ color: t.muted }}>Your name (optional)
                <input className={field} style={fieldStyle} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
              {mode === 'changes' && <label className="block text-xs font-semibold" style={{ color: t.muted }}>The price you expect, in rupees (optional)
                <input className={field} style={fieldStyle} value={expected} inputMode="numeric" maxLength={14} onChange={e => setExpected(e.target.value)} placeholder="For example 25000" /></label>}
              {/* spam trap: people never see or fill this */}
              <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
              <label className="block text-xs font-semibold" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'What would you like changed?'}
                <textarea className={`${field} min-h-[96px]`} style={fieldStyle} value={note} maxLength={1500} onChange={e => setNote(e.target.value)} /></label>
              {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={primaryBtn} style={{ background: t.primary }}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : `Send to ${a?.name ?? 'your associate'}`}</button>
                <button type="button" disabled={busy} onClick={() => { setMode('none'); setError(null); }} className="h-12 px-4 rounded-xl font-semibold" style={{ color: t.muted }}>Cancel</button>
              </div>
              {mode === 'accept' && <p className="text-xs" style={{ color: t.muted }}>Accepting confirms this quotation; payment is arranged separately with our accounts team.</p>}
            </form>
          )}
          {a && (a.name || phone || a.email) && (
            <div className="mt-6 pt-5 border-t text-sm" style={{ borderColor: `${t.muted}33` }}>
              <p className="font-semibold">Questions? Talk to {a.name ?? 'your Business Associate'}{phone ? ` · +91 ${phone.slice(-10)}` : ''}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {phone && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`https://wa.me/91${phone.slice(-10)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4" aria-hidden="true" /> WhatsApp</a>}
                {phone && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`tel:+91${phone.slice(-10)}`}><Phone className="w-4 h-4" aria-hidden="true" /> Call</a>}
                {a.email && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`mailto:${a.email}`}><Mail className="w-4 h-4" aria-hidden="true" /> E-mail</a>}
              </div>
            </div>
          )}
        </div>
      </Part>
      <footer className="py-8 text-center text-xs" style={{ color: t.muted }}>Prepared by Amuwa Corporation for {biz.name}</footer>

      {/* mobile: a compact cart bar (the summary card is beside the price on a wide screen) */}
      {!preview && !answered && <div className="lg:hidden h-20" aria-hidden="true" />}
      {!preview && !answered && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t px-4 py-3 flex items-center gap-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]" style={{ background: t.surface, borderColor: `${t.muted}33` }}>
          <div className="min-w-0 flex-1"><p className="text-[11px]" style={{ color: t.muted }}>Total{added.length ? ` · ${added.length} added` : ''}</p><p className="font-extrabold" style={{ color: t.primary }}>{money(total)}</p></div>
          <button type="button" onClick={() => setOfferOpen(true)} className="h-11 px-4 rounded-xl text-sm font-bold text-white" style={{ background: t.primary }}>View final offer</button>
        </div>
      )}

      {/* the final offer: what is chosen, the amount and the validity (no invented discounts, deadlines or countdowns) */}
      {offerOpen && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="final-offer-title" onClick={() => setOfferOpen(false)}>
          <div className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-6" style={{ background: t.surface, color: t.text }} onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <h2 id="final-offer-title" className="flex-1 text-xl font-bold" style={{ color: t.primary, ...display }}>Your final offer</h2>
              <button type="button" onClick={() => setOfferOpen(false)} className="p-1 rounded-lg" aria-label="Close"><X className="w-5 h-5" /></button>
            </div>
            <ul className="mt-4 space-y-2 text-sm">
              {inv.lines.map((l, i) => <li key={`l${i}`} className="flex justify-between gap-3"><span>{l.name}{l.plan ? ` (${l.plan})` : ''}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</span><span className="font-semibold whitespace-nowrap">{money(l.total - l.gst)}</span></li>)}
              {added.map(o => <li key={`a${o.key}`} className="flex justify-between gap-3"><span>{o.service}{o.plan ? ` (${o.plan})` : ''} <em className="not-italic text-xs" style={{ color: t.accent }}>added</em></span><span className="font-semibold whitespace-nowrap">{money(o.price ?? 0)}</span></li>)}
            </ul>
            <dl className="mt-4 pt-3 border-t space-y-1 text-sm" style={{ borderColor: `${t.muted}33` }}>
              {inv.discountTotal > 0 && <div className="flex justify-between"><dt style={{ color: t.muted }}>Your discount</dt><dd style={{ color: t.accent }}>- {money(inv.discountTotal)}</dd></div>}
              <div className="flex justify-between"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(inv.taxTotal + addTax) : 'Not applicable'}</dd></div>
              <div className="flex justify-between text-lg font-extrabold pt-1" style={{ color: t.primary }}><dt>Total</dt><dd>{money(total)}</dd></div>
            </dl>
            <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold" style={{ color: t.primary }}><Clock3 className="w-4 h-4" aria-hidden="true" /> This offer is valid until {validText}.</p>
            {!answered && <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button type="button" disabled={!onAnswer} onClick={() => { setOfferOpen(false); open('accept'); }} className={primaryBtn} style={{ background: t.primary }}>Accept quotation</button>
              <button type="button" disabled={!onAnswer} onClick={() => { setOfferOpen(false); open('changes'); }} className={ghostBtn} style={{ borderColor: t.primary, color: t.primary }}>Negotiate</button>
            </div>}
          </div>
        </div>
      )}
    </Shell>
  );
};

const PublicProposalPage: React.FC<{ token: string }> = ({ token }) => {
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const [data, setData] = useState<PublicProposal | PublicProposalExpired | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    document.title = 'Your proposal';
    // never indexed; the server also sends noindex
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m);
    publicProposalApi.view(token, preview).then(setData, e => setError(e instanceof Error ? e.message : 'This proposal could not be opened.'));
  }, [token, preview]);

  if (error) return <Shell theme={null}><Narrow><div className="rounded-2xl bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">This proposal could not be opened</h1><p className="mt-2 text-sm text-slate-600">{error}</p></div></Narrow></Shell>;
  if (!data) return <Shell theme={null}><p className="text-center text-sm text-slate-500 py-20">Loading your proposal…</p></Shell>;
  if (data.expired) {
    const t = data.theme ?? FALLBACK;
    return (
      <Shell theme={data.theme}><Narrow>
        <div className="rounded-2xl p-8 text-center shadow-sm" style={{ background: t.surface }}>
          <Clock3 className="w-8 h-8 mx-auto" aria-hidden="true" style={{ color: t.accent }} />
          <h1 className="mt-3 text-xl font-bold" style={{ color: t.primary }}>This proposal{data.business ? ` for ${data.business.name}` : ''} has expired</h1>
          <p className="mt-2 text-sm" style={{ color: t.muted }}>It was valid until {day(data.expiresAt)}. {data.associate?.name ? `Contact ${data.associate.name}` : 'Contact your Business Associate'} for an updated proposal{data.associate?.phone ? ` on ${data.associate.phone}` : ''}.</p>
        </div>
      </Narrow></Shell>
    );
  }
  const answer: ProposalAnswer = async (kind, b) => {
    const r = await publicProposalApi.respond(token, { version: data.version, kind, name: b.name || undefined, note: b.note || undefined, website: b.website || undefined,
      addons: b.addons.length ? b.addons : undefined, expectedPrice: b.expectedPrice });
    setData({ ...data, response: r.response, respondedAt: r.respondedAt });
  };
  return <ProposalView data={data} onAnswer={preview ? undefined : answer} preview={preview} />;
};

export default PublicProposalPage;
