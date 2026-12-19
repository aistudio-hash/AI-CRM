import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Clock3, Dumbbell, Gem, GraduationCap, ListChecks, Mail, MessageCircle, Phone, ShoppingBag, Sparkles, Stethoscope, Target, TrendingUp, Trophy, Users, UtensilsCrossed } from 'lucide-react';
import type { ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';

/**
 * The client's web proposal (/proposal/<token>): no login, one compact page in the business's own theme. Five parts: introduction, business
 * insights, recommended solutions, the investment, next steps (accept, ask for changes, contact the Business Associate). Everything comes from
 * the published snapshot; the server decides expiry and records the answer against the exact version shown.
 */

const FALLBACK: ProposalTheme = { preset: 'general', primary: '#1e3a8a', accent: '#f59e0b', background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', font: 'sans' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

const Shell: React.FC<{ theme: ProposalTheme | null; children: React.ReactNode }> = ({ theme, children }) => {
  const t = theme ?? FALLBACK;
  return (
    <div style={{ background: t.background, color: t.text, fontFamily: t.font === 'serif' ? 'Georgia, "Times New Roman", serif' : 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif', minHeight: '100vh' }}>
      <div className="max-w-3xl mx-auto px-4 py-6 sm:py-10 space-y-5">{children}</div>
    </div>
  );
};
const Block: React.FC<{ theme: ProposalTheme; step: number; title: string; lead?: string; children: React.ReactNode }> = ({ theme, step, title, lead, children }) => (
  <section className="rounded-3xl p-5 sm:p-8 shadow-sm border" style={{ background: theme.surface, borderColor: `${theme.accent}33` }} aria-label={title}>
    <p className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: theme.accent }}>{String(step).padStart(2, '0')}</p>
    <h2 className="mt-1 text-xl sm:text-2xl font-bold" style={{ color: theme.primary }}>{title}</h2>
    {lead && <p className="mt-1 text-sm" style={{ color: theme.muted }}>{lead}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

/** One picture per industry, drawn with the theme's colours (no stock photos: nothing to load or license). */
const INDUSTRY_ICON: Record<string, typeof Gem> = {
  jewellery: Gem, restaurant: UtensilsCrossed, healthcare: Stethoscope, salon: Sparkles, realestate: Building2, retail: ShoppingBag, education: GraduationCap, fitness: Dumbbell
};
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

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', name: string, note: string, website: string) => Promise<void>; preview?: boolean }> = ({ data, onAnswer, preview }) => {
  const t = data.theme ?? FALLBACK;
  const ins = data.insights ?? {};
  const inv = data.investment;
  const a = data.associate;
  const phone = a?.phone ? a.phone.replace(/\D/g, '') : '';
  const Icon = INDUSTRY_ICON[t.preset] ?? Sparkles;
  const biz = data.business;
  // the person's first name only when it is not already the business name ("Ridhima, here is your plan for Ridhima" never)
  const person = biz.contactName && !biz.name.toLowerCase().includes(biz.contactName.toLowerCase()) ? biz.contactName : null;
  const strengths = ins.strengths ?? [];
  const growth = [...(ins.weaknesses ?? []), ...(ins.opportunities ?? [])];
  const competitors = (ins.competitors ?? []).map(split);
  const research = (ins.recommendations ?? []).map(split);
  // a selected service is explained by the research point that names it; the research points no selected service covers are extra suggestions
  const included = data.solutions.map(s => ({ ...s, why: research.find(r => r.title && overlaps(r.title, s.name)) }));
  const extra = research.filter(r => !included.some(s => s.why === r));
  const hasAnalysis = strengths.length + growth.length > 0;

  const [mode, setMode] = useState<'none' | 'accept' | 'changes'>('none');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!onAnswer || busy) return;
    if (mode === 'changes' && note.trim().length < 3) { setError('Tell us what you would like to change.'); return; }
    setBusy(true); setError(null);
    try { await onAnswer(mode === 'accept' ? 'ACCEPTED' : 'CHANGES_REQUESTED', name.trim(), note.trim(), website); setMode('none'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  };
  const field = 'w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2';
  const tile = { background: t.background, borderColor: `${t.accent}33` };

  return (
    <Shell theme={t}>
      {/* 1. Personalised introduction: Amuwa branding, the business, the objective, date and validity */}
      <header className="rounded-3xl overflow-hidden shadow-md" style={{ background: t.surface }}>
        <div className="flex flex-wrap items-center gap-3 px-5 sm:px-8 py-4 border-b" style={{ borderColor: `${t.accent}33` }}>
          <img src="/amuwa-logo.png" alt="Amuwa Corporation" width={56} height={56} className="w-14 h-14 object-contain" />
          <div className="min-w-[9rem] flex-1">
            <p className="text-lg font-extrabold leading-tight" style={{ color: t.primary }}>Amuwa Corporation</p>
            <p className="text-xs" style={{ color: t.muted }}>We Help The World To Find You</p>
          </div>
          <div className="text-xs sm:text-right" style={{ color: t.muted }}>
            <p className="font-bold" style={{ color: t.text }}>{data.quotationNo}{data.revision > 1 ? ` · rev. ${data.revision}` : ''}{preview ? ' · preview' : ''}</p>
            {data.quotationDate && <p>{day(data.quotationDate)}</p>}
          </div>
        </div>
        <div className="relative px-5 sm:px-8 py-8 sm:py-10 text-white" style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.primary}e6 60%, ${t.accent})` }}>
          <Icon aria-hidden className="absolute right-4 sm:right-8 top-1/2 -translate-y-1/2 w-24 h-24 sm:w-36 sm:h-36 opacity-15" />
          <p className="relative text-xs font-semibold uppercase tracking-[0.2em] opacity-85">Business growth proposal</p>
          <h1 className="relative mt-2 text-3xl sm:text-4xl font-extrabold leading-tight">{biz.name}</h1>
          {(biz.category || biz.city) && <p className="relative mt-1 text-sm opacity-90">{[biz.category, biz.city].filter(Boolean).join(' · ')}</p>}
          <p className="relative mt-4 max-w-xl text-sm sm:text-base opacity-95">
            {person ? `${person}, ` : ''}{ins.overview || `this proposal looks at where ${biz.name} stands today and how Amuwa can help you reach more customers and turn more enquiries into sales.`}
          </p>
          <p className="relative mt-5 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold"><Clock3 className="w-3.5 h-3.5" aria-hidden="true" /> Valid until {day(data.validUntil ?? data.expiresAt)}</p>
        </div>
      </header>

      {/* 2. Your business analysis: strengths, then growth opportunities (only what the research verified) */}
      <Block theme={t} step={2} title="Your Business Analysis" lead={hasAnalysis ? 'What we found when we reviewed your business online.' : undefined}>
        {hasAnalysis ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[{ title: 'Your Business Strengths', icon: Trophy, items: strengths, empty: 'We will go through your strengths with you on our call.' },
              { title: 'Growth Opportunities', icon: TrendingUp, items: growth, empty: 'We will go through the opportunities with you on our call.' }].map(c => (
              <div key={c.title} className="rounded-2xl border p-5" style={tile}>
                <p className="flex items-center gap-2 font-bold" style={{ color: t.primary }}><c.icon className="w-5 h-5" aria-hidden="true" style={{ color: t.accent }} /> {c.title}</p>
                {c.items.length ? (
                  <ul className="mt-3 space-y-2.5 text-sm">{c.items.map((x, i) => { const p = split(x); return (
                    <li key={i} className="flex gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" style={{ color: t.accent }} />
                      <span>{p.title && <b style={{ color: t.text }}>{p.title}. </b>}<span style={{ color: t.muted }}>{p.body}</span></span></li>); })}</ul>
                ) : <p className="mt-3 text-sm" style={{ color: t.muted }}>{c.empty}</p>}
              </div>
            ))}
          </div>
        ) : <p className="text-sm" style={{ color: t.muted }}>Your detailed business review is being prepared. {a?.name ?? 'Your Business Associate'} will walk you through it on your next call.</p>}
      </Block>

      {/* 3. Competitor insights: confirmed competitors only */}
      {competitors.length > 0 && (
        <Block theme={t} step={3} title="Competitor Insights" lead="Businesses near you that your customers also see.">
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {competitors.map((c, i) => (
              <li key={i} className="rounded-2xl border p-4" style={tile}>
                <p className="flex items-center gap-2 text-sm font-bold" style={{ color: t.primary }}>{c.title === 'Opportunity' ? <Target className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} /> : <Users className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} />}{c.title || 'Competitor'}</p>
                <p className="mt-1 text-sm" style={{ color: t.muted }}>{c.body}</p>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {/* 4. Our recommendations: each selected service with what it solves, then extra suggestions (not in the quotation) */}
      <Block theme={t} step={competitors.length ? 4 : 3} title="Our Recommendations for Your Business" lead="Why each part of this proposal matters for you.">
        {(ins.requirements ?? []).length > 0 && (
          <div className="mb-4 rounded-2xl border p-4" style={tile}>
            <p className="flex items-center gap-2 text-sm font-bold" style={{ color: t.primary }}><ListChecks className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} /> What you told us you need</p>
            <ul className="mt-2 space-y-1 text-sm list-disc pl-5" style={{ color: t.muted }}>{ins.requirements!.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
        <ul className="space-y-3">
          {included.map((s, i) => (
            <li key={i} className="rounded-2xl border p-4 sm:p-5" style={{ ...tile, borderLeftWidth: 4, borderLeftColor: t.accent }}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold" style={{ color: t.primary }}>{s.name}</p>
                {s.plan && <span className="text-xs" style={{ color: t.muted }}>{s.plan}</span>}
                <span className="ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: t.primary }}>In your quotation</span>
              </div>
              <p className="mt-2 text-sm" style={{ color: t.muted }}>{s.why?.body || s.benefit || CATEGORY_VALUE[s.category ?? ''] || 'Part of the plan we built for your business.'}</p>
            </li>
          ))}
        </ul>
        {extra.length > 0 && (
          <div className="mt-5">
            <p className="text-sm font-bold" style={{ color: t.text }}>Also worth considering (not included in this quotation)</p>
            <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">{extra.map((r, i) => (
              <li key={i} className="rounded-2xl border border-dashed p-4 text-sm" style={{ borderColor: `${t.muted}55` }}><b style={{ color: t.primary }}>{r.title || 'Suggestion'}</b><span className="block mt-1" style={{ color: t.muted }}>{r.body}</span></li>
            ))}</ul>
          </div>
        )}
      </Block>

      {/* 5. Your quotation: only after the reasons */}
      <Block theme={t} step={competitors.length ? 5 : 4} title="Your Quotation">
        <ul className="divide-y" style={{ borderColor: `${t.muted}22` }}>
          {inv.lines.map((l, i) => (
            <li key={i} className="py-3 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm">{l.name}</p>
                <p className="text-xs" style={{ color: t.muted }}>{[l.plan, `Qty ${l.quantity}`, l.quantity > 1 ? `${money(l.unitPrice)} each` : ''].filter(Boolean).join(' · ')}</p>
                {l.discount > 0 && <p className="text-xs" style={{ color: t.accent }}>{l.discountPct}% off: you save {money(l.discount)}</p>}
              </div>
              <p className="text-sm font-bold whitespace-nowrap">{money(l.total - l.gst)}</p>
            </li>
          ))}
        </ul>
        <dl className="mt-3 ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><dt style={{ color: t.muted }}>Subtotal</dt><dd>{money(inv.subtotal)}</dd></div>
          {inv.discountTotal > 0 && <div className="flex justify-between"><dt style={{ color: t.muted }}>Discount</dt><dd>- {money(inv.discountTotal)}</dd></div>}
          <div className="flex justify-between"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(inv.taxTotal) : 'Not applicable'}</dd></div>
        </dl>
        <div className="mt-4 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-2 text-white" style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.primary}e6)` }}>
          <span className="font-semibold">Total quotation amount</span><span className="text-2xl sm:text-3xl font-extrabold">{money(inv.total)}</span>
        </div>
        <div className="mt-3 space-y-1 text-sm" style={{ color: t.muted }}>
          {data.paymentTerms && <p><b style={{ color: t.text }}>Payment terms:</b> {data.paymentTerms}</p>}
          {data.timeline && <p><b style={{ color: t.text }}>Timeline:</b> {data.timeline}</p>}
          <p className="flex items-center gap-1"><Clock3 className="w-4 h-4" aria-hidden="true" /> This quotation is valid until {day(data.validUntil ?? data.expiresAt)}.</p>
        </div>
      </Block>

      {/* 6. Next steps */}
      <Block theme={t} step={competitors.length ? 6 : 5} title="Next Steps">
        {data.response === 'ACCEPTED' ? (
          <p className="flex items-center gap-2 font-semibold" style={{ color: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} will contact you about the next steps.</p>
        ) : (
          <>
            {data.response === 'CHANGES_REQUESTED' && <p className="mb-3 text-sm" style={{ color: t.muted }}>Thank you, we received your change request. {a?.name ?? 'Your associate'} will send you an updated proposal on this same link.</p>}
            {mode === 'none' ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <button type="button" disabled={!onAnswer} onClick={() => setMode('accept')} className="flex-1 h-12 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: t.primary }}>Accept quotation</button>
                <button type="button" disabled={!onAnswer} onClick={() => setMode('changes')} className="flex-1 h-12 rounded-xl font-bold border-2 disabled:opacity-60" style={{ borderColor: t.primary, color: t.primary }}>Request changes</button>
              </div>
            ) : (
              <form className="space-y-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
                <p className="text-sm font-semibold">{mode === 'accept' ? `Accept proposal ${data.quotationNo} for ${money(inv.total)}?` : 'What would you like us to change?'}</p>
                <label className="block text-xs" style={{ color: t.muted }}>Your name (optional)
                  <input className={field} style={{ borderColor: `${t.muted}55`, background: t.surface, color: t.text }} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
                {/* spam trap: people never see or fill this */}
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
                <label className="block text-xs" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'Your changes'}
                  <textarea className={`${field} min-h-[84px]`} style={{ borderColor: `${t.muted}55`, background: t.surface, color: t.text }} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} required={mode === 'changes'} /></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className="h-10 px-5 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: t.primary }}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : 'Send request'}</button>
                  <button type="button" disabled={busy} onClick={() => { setMode('none'); setError(null); }} className="h-10 px-4 rounded-xl font-semibold" style={{ color: t.muted }}>Cancel</button>
                </div>
                {mode === 'accept' && <p className="text-xs" style={{ color: t.muted }}>Accepting confirms this proposal; payment is arranged separately with our accounts team.</p>}
              </form>
            )}
          </>
        )}
        {a && (a.name || phone || a.email) && (
          <div className="mt-5 pt-5 border-t text-sm" style={{ borderColor: `${t.muted}33` }}>
            <p className="font-semibold">Talk to {a.name ?? 'your Business Associate'}{phone ? ` · +91 ${phone.slice(-10)}` : ''}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {phone && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`https://wa.me/91${phone.slice(-10)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4" aria-hidden="true" /> WhatsApp</a>}
              {phone && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`tel:+91${phone.slice(-10)}`}><Phone className="w-4 h-4" aria-hidden="true" /> Call</a>}
              {a.email && <a className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`mailto:${a.email}`}><Mail className="w-4 h-4" aria-hidden="true" /> E-mail</a>}
            </div>
          </div>
        )}
      </Block>
      <p className="text-center text-xs pb-4" style={{ color: t.muted }}>Prepared by Amuwa Corporation for {biz.name}</p>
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

  if (error) return <Shell theme={null}><div className="rounded-2xl bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">This proposal could not be opened</h1><p className="mt-2 text-sm text-slate-600">{error}</p></div></Shell>;
  if (!data) return <Shell theme={null}><p className="text-center text-sm text-slate-500 py-20">Loading your proposal…</p></Shell>;
  if (data.expired) {
    const t = data.theme ?? FALLBACK;
    return (
      <Shell theme={data.theme}>
        <div className="rounded-2xl p-8 text-center shadow-sm" style={{ background: t.surface }}>
          <Clock3 className="w-8 h-8 mx-auto" aria-hidden="true" style={{ color: t.accent }} />
          <h1 className="mt-3 text-xl font-bold" style={{ color: t.primary }}>This proposal{data.business ? ` for ${data.business.name}` : ''} has expired</h1>
          <p className="mt-2 text-sm" style={{ color: t.muted }}>It was valid until {day(data.expiresAt)}. {data.associate?.name ? `Contact ${data.associate.name}` : 'Contact your Business Associate'} for an updated proposal{data.associate?.phone ? ` on ${data.associate.phone}` : ''}.</p>
        </div>
      </Shell>
    );
  }
  const answer = async (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', name: string, note: string, website: string) => {
    const r = await publicProposalApi.respond(token, { version: data.version, kind, name: name || undefined, note: note || undefined, website: website || undefined });
    setData({ ...data, response: r.response, respondedAt: r.respondedAt });
  };
  return <ProposalView data={data} onAnswer={preview ? undefined : answer} preview={preview} />;
};

export default PublicProposalPage;
