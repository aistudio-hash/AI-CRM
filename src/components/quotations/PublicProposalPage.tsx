import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, Building2, CakeSlice, Cpu, Factory, Check, CheckCircle2, Clock3, Dumbbell, Gem, Gift, GraduationCap, Handshake, Lightbulb, ListChecks, Lock, Mail, MessageCircle, Phone, Plus, Shirt, ShoppingBag, Sparkles, Stethoscope, TrendingUp, Trophy, Users, UtensilsCrossed, X } from 'lucide-react';
import type { ProposalOffer, ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';
import { Reviews, TrustedBrands } from './ProposalProof';

/**
 * The client's web proposal (/proposal/<token>): no login, a single-scrolling sales page in the business's own industry theme (the server picks
 * the theme from the category: server/proposals/theme.ts industryTheme). Parts: introduction, Amuwa, the research (strengths, growth,
 * competitors, recommendations), each research challenge with its Amuwa solution (the client may add an approved package), the interactive
 * price, the brands Amuwa works with, the final offer, then accept or negotiate. Everything comes from the published snapshot; the server prices
 * any added service again, decides expiry and records the answer against the exact version shown.
 */

const FALLBACK: ProposalTheme = { preset: 'general', primary: '#1F2A44', accent: '#B08D57', background: '#F7F6F3', surface: '#FFFFFF', text: '#1A1D24', muted: '#575E6B', font: 'sans' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** Typography and hero motif per industry: at most two families (Manrope is already loaded by index.html), loaded from Google Fonts (allowed by the CSP). */
type Motif = 'diamond' | 'lines' | 'dots' | 'plus' | 'petal' | 'grid';
const LOOKS: Record<string, { display: string; body: string; load?: string; motif: Motif; icon: typeof Gem; weight: number }> = {
  jewellery: { display: '"Cormorant Garamond"', body: 'Manrope', load: 'Cormorant+Garamond:wght@500;600;700', motif: 'diamond', icon: Gem, weight: 600 },
  fashion: { display: '"Playfair Display"', body: 'Manrope', load: 'Playfair+Display:wght@500;600;700', motif: 'lines', icon: Shirt, weight: 600 },
  restaurant: { display: 'Nunito', body: 'Nunito', load: 'Nunito:wght@400;600;700;800', motif: 'dots', icon: UtensilsCrossed, weight: 800 },
  healthcare: { display: 'Manrope', body: 'Manrope', motif: 'plus', icon: Stethoscope, weight: 800 },
  bakery: { display: '"DM Serif Display"', body: 'Manrope', load: 'DM+Serif+Display', motif: 'petal', icon: CakeSlice, weight: 400 },
  salon: { display: 'Lora', body: 'Manrope', load: 'Lora:wght@500;600;700', motif: 'petal', icon: Sparkles, weight: 600 },
  realestate: { display: '"Playfair Display"', body: 'Manrope', load: 'Playfair+Display:wght@500;600;700', motif: 'grid', icon: Building2, weight: 600 },
  technology: { display: '"Space Grotesk"', body: 'Manrope', load: 'Space+Grotesk:wght@500;600;700', motif: 'grid', icon: Cpu, weight: 700 },
  manufacturing: { display: 'Archivo', body: 'Manrope', load: 'Archivo:wght@600;700;800', motif: 'lines', icon: Factory, weight: 800 },
  retail: { display: 'Poppins', body: 'Poppins', load: 'Poppins:wght@400;500;600;700', motif: 'dots', icon: ShoppingBag, weight: 700 },
  education: { display: 'Manrope', body: 'Manrope', motif: 'grid', icon: GraduationCap, weight: 800 },
  fitness: { display: 'Manrope', body: 'Manrope', motif: 'lines', icon: Dumbbell, weight: 800 },
  general: { display: 'Manrope', body: 'Manrope', motif: 'grid', icon: Sparkles, weight: 800 }
};
/** Industries whose name in the hero gets a slow metallic shimmer (gold, rose gold, brass). */
const LUXE = new Set(['jewellery', 'salon', 'realestate']);
const lookOf = (t: ProposalTheme) => LOOKS[t.preset] ?? (t.font === 'serif' ? { ...LOOKS.salon, motif: 'diamond' as Motif } : LOOKS.general);
const stack = (family: string, serif: boolean) => `${family}, ${serif ? 'Georgia, "Times New Roman", serif' : 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif'}`;

/** A faint white pattern for the hero (inline SVG: nothing to load or license). */
const MOTIF: Record<Motif, string> = {
  diamond: '<path d="M16 4l8 12-8 12-8-12z" fill="none" stroke="#fff" stroke-width="1"/>',
  lines: '<path d="M0 32L32 0" stroke="#fff" stroke-width="1"/>',
  dots: '<circle cx="16" cy="16" r="2" fill="#fff"/>',
  plus: '<path d="M16 10v12M10 16h12" stroke="#fff" stroke-width="1.5"/>',
  petal: '<circle cx="16" cy="11" r="4" fill="none" stroke="#fff"/><circle cx="16" cy="21" r="4" fill="none" stroke="#fff"/>',
  grid: '<path d="M32 0H0v32" fill="none" stroke="#fff" stroke-width="1"/>'
};
const pattern = (m: Motif) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" opacity="0.09">${MOTIF[m]}</svg>`)}")`;

/** WCAG contrast, so a decorative colour is used for text only where it is readable (4.5:1); otherwise the fallback. */
const lum = (h: string) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const hex = /^#[0-9a-f]{6}$/i;
const ink = (fg: string, bg: string, fallback: string) => { if (!hex.test(fg) || !hex.test(bg)) return fallback; const [x, y] = [lum(fg), lum(bg)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) >= 4.5 ? fg : fallback; };

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const goTo = (id: string) => (e: React.MouseEvent) => {
  const el = document.getElementById(id);
  if (!el) return;
  e.preventDefault();
  el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  history.replaceState(null, '', `#${id}`);
};

/** A total that counts to its new value in about 200 ms (instantly when the visitor asked for less motion). */
function useCountUp(value: number): number {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current; last.current = value;
    if (from === value || reduced()) { setShown(value); return; }
    let raf = 0; const t0 = performance.now();
    const step = (now: number) => { const k = Math.min(1, (now - t0) / 200); setShown(k < 1 ? from + (value - from) * k : value); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return shown;
}

/** Page-wide styles the utility classes cannot express: scroll reveal, hover lift (both only without reduced motion) and the themed focus ring. */
const STYLE = `
.pp-root :focus-visible{outline:3px solid var(--pp-ring);outline-offset:2px}
@media (prefers-reduced-motion: no-preference){
  .pp-reveal{opacity:0;transform:translateY(16px);transition:opacity .55s ease,transform .55s ease}
  .pp-reveal.pp-in{opacity:1;transform:none}
  .pp-lift{transition:transform .2s ease,box-shadow .2s ease}
  .pp-lift:hover{transform:translateY(-3px);box-shadow:0 2px 4px rgba(0,0,0,.04),0 18px 36px -18px rgba(0,0,0,.22)}
  .pp-backdrop{animation:pp-fade .2s ease-out}
  .pp-sheet{animation:pp-up .34s cubic-bezier(.2,.8,.2,1)}
  .pp-pop{animation:pp-pop .32s ease-out}
  .pp-arrow{animation:pp-nudge 1.8s ease-in-out infinite}
  .pp-hero>*{animation:pp-up .6s cubic-bezier(.2,.8,.2,1) both}
  .pp-hero>*:nth-child(2){animation-delay:.08s}.pp-hero>*:nth-child(3){animation-delay:.16s}.pp-hero>*:nth-child(4){animation-delay:.24s}.pp-hero>*:nth-child(5){animation-delay:.32s}
  .pp-save{animation:pp-glow 2.4s ease-in-out infinite}
  .pp-bump{animation:pp-pop .36s ease-out}
  .pp-aurora{animation:pp-drift 18s ease-in-out infinite alternate}
  .pp-shimmer{background:linear-gradient(110deg,#fff 42%,var(--pp-shine) 50%,#fff 58%);background-size:260% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:pp-shine 7s ease-in-out infinite}
  .pp-marquee{animation:pp-scroll 32s linear infinite}
  .pp-marquee:hover{animation-play-state:paused}
  .pp-logo{transition:transform .25s ease,box-shadow .25s ease}
  .pp-logo:hover{transform:translateY(-3px);box-shadow:0 10px 20px -14px rgba(0,0,0,.35)}
  .pp-row{animation:pp-up .5s cubic-bezier(.2,.8,.2,1) both}
  .pp-cta{position:relative;overflow:hidden}
  .pp-cta::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 35%,rgba(255,255,255,.35) 50%,transparent 65%);transform:translateX(-100%);animation:pp-sweep 3.2s ease-in-out infinite}
}
@media (prefers-reduced-motion: reduce){.pp-marquee{flex-wrap:wrap;justify-content:center;width:100%!important}.pp-logo{margin-bottom:.75rem}.pp-dupe{display:none}}
@keyframes pp-drift{0%{transform:translate3d(-4%,-3%,0) scale(1)}100%{transform:translate3d(4%,3%,0) scale(1.12)}}
@keyframes pp-shine{0%,100%{background-position:100% 0}50%{background-position:0 0}}
@keyframes pp-scroll{from{transform:translateX(0)}to{transform:translateX(-50%)}}
@keyframes pp-sweep{0%,60%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
@keyframes pp-glow{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}50%{box-shadow:0 0 0 6px var(--pp-ring)}}
@keyframes pp-fade{from{opacity:0}to{opacity:1}}
@keyframes pp-up{from{opacity:0;transform:translateY(28px) scale(.98)}to{opacity:1;transform:none}}
@keyframes pp-pop{0%{transform:scale(1)}40%{transform:scale(1.14)}100%{transform:scale(1)}}
@keyframes pp-nudge{0%,100%{transform:translateX(0)}50%{transform:translateX(3px)}}`;

const Shell: React.FC<{ theme: ProposalTheme | null; children: React.ReactNode }> = ({ theme, children }) => {
  const t = theme ?? FALLBACK;
  const look = lookOf(t);
  useEffect(() => {
    if (!look.load) return;
    const id = `pp-font-${t.preset}`;
    if (document.getElementById(id)) return;
    const l = document.createElement('link'); l.id = id; l.rel = 'stylesheet'; l.href = `https://fonts.googleapis.com/css2?family=${look.load}&display=swap`;
    document.head.appendChild(l);
  }, [look.load, t.preset]);
  return (
    // src/index.css sets every element's font from these variables (headings with !important): the theme's families go there
    <div className="pp-root" style={{ background: t.background, color: t.text, fontFamily: stack(look.body, false), minHeight: '100vh', ['--pp-ring' as string]: t.primary,
      ['--font-heading' as string]: stack(look.display, t.font === 'serif'), ['--font-body' as string]: stack(look.body, false) }}>
      <style>{STYLE}</style>
      {children}
    </div>
  );
};
const Narrow: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="max-w-xl mx-auto px-4 py-16 sm:py-24">{children}</div>;
const Wrap: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => <div className={`max-w-[70rem] mx-auto px-4 sm:px-6 ${className}`}>{children}</div>;

/** One part of the page: an uppercase eyebrow, a title in the theme's display font and an optional one-line lead. */
const Part: React.FC<{ theme: ProposalTheme; id: string; kicker: string; title: string; lead?: string; children: React.ReactNode; tint?: boolean }> = ({ theme: t, id, kicker, title, lead, children, tint }) => {
  const look = lookOf(t);
  return (
    <section id={id} aria-label={title} className="scroll-mt-2 py-6 lg:py-10" style={tint ? { backgroundColor: t.background, backgroundImage: `linear-gradient(${t.primary}0b, ${t.primary}0b)` } : undefined}>
      <Wrap className="pp-reveal">
        <p className="text-xs font-bold uppercase tracking-[0.22em]" style={{ color: ink(t.accent, t.background, t.primary) }}>{kicker}</p>
        <h2 className="mt-1 text-[22px] sm:text-[28px] leading-tight" style={{ color: t.primary, fontFamily: stack(look.display, t.font === 'serif'), fontWeight: look.weight }}>{title}</h2>
        {lead && <p className="mt-1.5 max-w-2xl text-sm sm:text-[15px] line-clamp-2" style={{ color: t.muted }}>{lead}</p>}
        <div className="mt-3 sm:mt-5">{children}</div>
      </Wrap>
    </section>
  );
};

/** "Service: detail" (how the research drafts a point) as a title and a body. */
const split = (x: string) => { const i = x.indexOf(': '); return i > 0 && i < 80 ? { title: x.slice(0, i), body: x.slice(i + 2) } : { title: '', body: x }; };
const NUMBER = /(₹?\d[\d,.]*\+?%?(?:\s(?:reviews|followers|stars?|years?))?)/;

/** One row of "Your challenges. Our solutions.": a research challenge (may be empty) and the Amuwa service for it. */
interface Row { key: number; challenge: string; service: string; benefit: string | null; plan: string | null; price: number | null; gstRate: number | null; included: boolean; noProduct?: boolean; offerEligible?: boolean }

export type ProposalAnswer = (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', b: { name: string; note: string; website: string; addons: number[]; expectedPrice?: number }) => Promise<void>;

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons, no fixed cart bar there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: ProposalAnswer; preview?: boolean }> = ({ data, onAnswer, preview }) => {
  const t = data.theme ?? FALLBACK;
  const look = lookOf(t);
  const ins = data.insights ?? {};
  const inv = data.investment;
  const a = data.associate;
  const ba = a?.name ?? 'your Business Associate';
  const phone = a?.phone ? a.phone.replace(/\D/g, '').slice(-10) : '';
  const Icon = look.icon;
  const biz = data.business;
  const display: React.CSSProperties = { fontFamily: stack(look.display, t.font === 'serif'), fontWeight: look.weight };
  const eyebrow = ink(t.accent, t.surface, t.primary);
  // the person's first name only when it is not already the business name ("Ridhima, here is your plan for Ridhima" never)
  const person = biz.contactName && !biz.name.toLowerCase().includes(biz.contactName.toLowerCase()) ? biz.contactName : null;
  const strengths = ins.strengths ?? [];
  const growth = [...(ins.weaknesses ?? []), ...(ins.opportunities ?? [])];
  const research = (ins.recommendations ?? []).map(split);
  // the challenges the saved research found (from the published offers), shown even when the Business Associate approved no written insights
  const found = [...new Set((data.offers ?? []).filter(o => o.challenge).map(o => o.challenge))];
  const hasResearch = strengths.length + growth.length + (ins.competitors ?? []).length + research.length + found.length > 0 || !!ins.overview;

  // challenges and solutions: the research's offers first, then every quoted service the offers do not cover ("Included in your plan")
  const offers = data.offers ?? [];
  // recommendations: only the new, priced services the database offers (the catalogue minus every quoted service, matched with the research);
  // never the quotation's own lines. An offer an older version still marks "included" is not offered.
  const shownOffers = offers.filter((o: ProposalOffer) => !o.included && (o.price !== null || o.status === 'REQUEST_PRICE' || o.status === 'NO_PRODUCT')).slice(0, 4);
  const addable: Row[] = shownOffers.filter((o: ProposalOffer) => o.price !== null)
    .map(o => ({ key: o.key, challenge: o.challenge, service: o.service ?? 'Amuwa service', benefit: o.benefit || o.description, plan: o.plan, price: o.price, gstRate: o.gstRate, included: false, offerEligible: !!o.offerEligible }));
  // problems with a recommended service the client asks the price of (no standard price, none set by the BA), or with no Amuwa product yet
  // (20270602000100): never hidden for want of a price
  const unpriced: Row[] = shownOffers.filter((o: ProposalOffer) => o.price === null)
    .map(o => ({ key: o.key, challenge: o.challenge, service: o.service ?? 'Amuwa service', benefit: o.benefit || o.description, plan: o.plan, price: null, gstRate: null, included: false, noProduct: o.status === 'NO_PRODUCT' }));
  const askable = unpriced.some(o => !o.noProduct);
  const competitors = ins.competitors ?? [];
  // research recommendations only for services the quotation does not have yet (what is quoted is in the cart already)
  const recommendations = (ins.recommendations ?? []).filter(x => { const n = split(x).title; const m = n.toLowerCase(); return !m || !inv.lines.some(l => l.name.toLowerCase().includes(m) || m.includes(l.name.toLowerCase())); });
  const answered = data.response === 'ACCEPTED';

  const [picked, setPicked] = useState<number[]>([]);
  // one package per service: choosing a second offer for the same service replaces the first (the database checks again)
  const toggle = (k: number) => setPicked(p => {
    if (p.includes(k)) return p.filter(x => x !== k);
    const svc = addable.find(r => r.key === k)?.service.toLowerCase();
    return [...p.filter(x => addable.find(r => r.key === x)?.service.toLowerCase() !== svc), k];
  });
  const added = addable.filter(o => picked.includes(o.key));
  const available = addable.filter(o => !picked.includes(o.key));
  // shown to the client as an estimate; the database prices the chosen packages again from the published version
  const addGst = (o: Row) => (inv.gstApplicable ? Math.round((o.price ?? 0) * (o.gstRate ?? 18)) / 100 : 0);
  const addNet = added.reduce((s, o) => s + (o.price ?? 0), 0);
  const addTax = added.reduce((s, o) => s + addGst(o), 0);
  const total = inv.total + addNet + addTax;
  const shownTotal = useCountUp(total);
  // the Business Associate's offer while it lasts: each eligible line loses pct % before GST and its GST in proportion (an estimate here;
  // the database computes the payable amount again when the client answers, and applies nothing after the deadline)
  const offer = data.offer && new Date(data.offer.until).getTime() > Date.now() ? data.offer : null;
  const cut = (base: number, gst: number) => { const p = offer?.pct ?? 0; const d = Math.round(base * p) / 100; return { d, s: d + gst - Math.round(gst * (100 - p)) / 100 }; };
  const offerParts = offer ? [
    ...inv.lines.filter((_, i) => offer.lines[i]).map(l => cut(l.total - l.gst, l.gst)),
    ...added.filter(o => o.offerEligible).map(o => cut(o.price ?? 0, addGst(o)))
  ] : [];
  const offerDiscount = offerParts.reduce((x, p) => x + p.d, 0);
  const saving = offerParts.reduce((x, p) => x + p.s, 0);
  const payable = total - saving;
  const shownPayable = useCountUp(payable);
  const shownSaving = useCountUp(saving);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!offer) return; const id = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(id); }, [offer]);
  const left = offer ? Math.max(0, new Date(offer.until).getTime() - now) : 0;
  const leftText = left > 86400000 ? `${Math.floor(left / 86400000)}d ${Math.floor((left % 86400000) / 3600000)}h left` : `${Math.floor(left / 3600000)}h ${Math.floor((left % 3600000) / 60000)}m left`;
  const untilText = offer ? new Date(offer.until).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : '';

  const [offerOpen, setOfferOpen] = useState(false);
  const [mode, setMode] = useState<'none' | 'accept' | 'changes'>('none');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [expected, setExpected] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // the browser looked for #solutions before the page existed: scroll to the hash once the content is rendered
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id || preview) return;
    const r = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(r);
  }, [preview]);
  // fade and slide up on scroll (the CSS does nothing when reduced motion is asked for)
  useEffect(() => {
    const els = rootRef.current?.querySelectorAll('.pp-reveal') ?? [];
    if (typeof IntersectionObserver === 'undefined') { els.forEach(e => e.classList.add('pp-in')); return; }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('pp-in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!offerOpen) return;
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOfferOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [offerOpen]);

  const open = (m: 'accept' | 'changes') => { setMode(m); setError(null); window.setTimeout(() => document.getElementById('answer')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }), 0); };
  // "Request Price": the client's request goes to the Business Associate as a negotiation note (the existing answer and notification)
  const askPrice = (o: Row) => {
    const line = `Please share the price for ${o.service}${o.plan ? ` (${o.plan})` : ''}.`;
    setNote(n => (n.includes(line) ? n : n.trim() ? `${n.trim()}\n${line}` : line));
    open('changes');
  };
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

  const field = 'mt-1 w-full rounded-xl border px-3 py-3 text-[15px] focus:outline-none focus:ring-2';
  const fieldStyle = { borderColor: `${t.muted}55`, background: t.surface, color: t.text };
  const cardCls = 'rounded-[18px] border shadow-[0_1px_2px_rgba(0,0,0,0.04),0_10px_28px_-18px_rgba(0,0,0,0.18)]';
  const card = { background: t.surface, borderColor: `${t.primary}1a` };
  const primaryBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl font-bold text-white shadow-sm transition-transform hover:-translate-y-0.5 motion-reduce:transform-none disabled:opacity-60 disabled:hover:translate-y-0';
  const ghostBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl font-bold border-2 transition-colors disabled:opacity-60';
  const chip = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold';
  const validText = day(data.validUntil ?? data.expiresAt);
  const tile = (C: typeof Gem) => <span className="inline-flex w-9 h-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${t.accent}26`, color: t.primary }}><C className="w-[18px] h-[18px]" aria-hidden="true" /></span>;
  /** Research evidence with its numbers in bold ("222 Google reviews"). */
  const evidence = (x: string) => x.split(NUMBER).map((p, i) => (i % 2 ? <b key={i} className="font-bold" style={{ color: t.text }}>{p}</b> : p));

  const Summary = (
    <div className={`${cardCls} p-4 sm:p-5`} style={card} data-testid="quote-summary">
      <p className="text-xs font-bold uppercase tracking-[0.18em]" style={{ color: eyebrow }}>Your quotation summary</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Subtotal</dt><dd>{money(inv.subtotal)}</dd></div>
        {inv.discountTotal > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Discounts</dt><dd>- {money(inv.discountTotal)}</dd></div>}
        {added.length > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Added by you ({added.length})</dt><dd>{money(addNet)}</dd></div>}
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(inv.taxTotal + addTax) : 'Not applicable'}</dd></div>
      </dl>
      <div className="mt-3 rounded-2xl p-4 text-white" style={{ background: t.primary, backgroundImage: pattern(look.motif) }}>
        <p className="text-xs font-semibold uppercase tracking-wider opacity-90">Final quotation value</p>
        <p key={Math.round(total)} className="pp-bump mt-0.5 text-[28px] font-extrabold tabular-nums" data-testid="quote-total">{money(shownTotal)}</p>
        {saving > 0 && <p className="text-sm font-semibold opacity-95">{offer?.pct}% offer: pay {money(payable)}</p>}
      </div>
      <p className="sr-only" aria-live="polite">Final quotation value {money(total)}</p>
      <p className="mt-3 flex items-center gap-1.5 text-sm" style={{ color: t.muted }}><Clock3 className="w-4 h-4" aria-hidden="true" /> Valid until {validText}</p>
      <button type="button" onClick={() => setOfferOpen(true)} className="mt-3 inline-flex w-full items-center justify-center gap-1.5 min-h-[44px] rounded-xl border-2 text-sm font-bold" style={{ borderColor: t.primary, color: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" /> View Your Offer{offer ? ` · ${offer.pct}% off` : ''}</button>
    </div>
  );

  const researchCards = [
    { title: 'Strengths', icon: Trophy, items: strengths },
    { title: 'Growth opportunities', icon: TrendingUp, items: growth.length ? growth : found },
    { title: 'Competitor insights', icon: Users, items: competitors },
    { title: 'Recommendations', icon: Lightbulb, items: recommendations }
  ].filter(c => c.items.length > 0);

  return (
    <Shell theme={t}>
      <div ref={rootRef}>
        {/* 1. Amuwa branding and the client's business */}
        <header className="relative overflow-hidden text-white" style={{ backgroundColor: t.primary, backgroundImage: pattern(look.motif) }}>
          {/* the animated industry background: two soft accent glows drifting slowly (still when the visitor asked for less motion) */}
          <div aria-hidden="true" className="pp-aurora pointer-events-none absolute -inset-[15%]" style={{ backgroundImage: `radial-gradient(ellipse at 82% 28%, ${t.accent}55, transparent 50%), radial-gradient(ellipse at 10% 95%, ${t.accent}2e, transparent 45%)` }} />
          <Wrap className="relative">
            <div className="flex flex-wrap items-center gap-3 py-3 border-b border-white/15">
              <span className="w-10 h-10 rounded-xl bg-white p-1 shrink-0"><img src="/amuwa-logo.png" alt="Amuwa Corporation" width={48} height={48} className="w-full h-full object-contain" /></span>
              <div className="flex-1 min-w-[9rem]"><p className="font-extrabold leading-tight">Amuwa Corporation</p><p className="text-xs opacity-80">We Help The World To Find You</p></div>
              <p className="text-xs opacity-85 text-right">{data.quotationNo}{data.revision > 1 ? ` · rev. ${data.revision}` : ''}{preview ? ' · preview' : ''}{data.quotationDate ? <><br />{day(data.quotationDate)}</> : null}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] items-center gap-6 py-7 sm:py-10 lg:py-12">
              <div className="pp-hero max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.24em] opacity-85">A growth plan prepared for</p>
                <h1 className={`mt-2 text-[30px] sm:text-[40px] lg:text-[48px] leading-[1.05] break-words${LUXE.has(t.preset) ? ' pp-shimmer' : ''}`} style={{ ...display, ['--pp-shine' as string]: t.accent }}>{biz.name}</h1>
                {(biz.category || biz.city) && <div className="mt-3 flex flex-wrap gap-2">
                  {[biz.category, biz.city].filter(Boolean).map(x => <span key={x} className={`${chip} bg-white/15`}>{x}</span>)}
                </div>}
                <p className="mt-3 text-[15px] sm:text-base opacity-95 leading-relaxed line-clamp-3">
                  {person ? `${person}, ` : ''}{ins.overview || `${person ? 'here' : 'Here'} is how ${biz.name} can win more customers, answer every enquiry on time and grow with smart automation.`}
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <a href="#solutions" onClick={goTo('solutions')} className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-white font-bold" style={{ color: t.primary }}>See your plan <ArrowRight className="w-4 h-4" aria-hidden="true" /></a>
                  <span className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl bg-white/15 text-sm font-semibold"><Clock3 className="w-4 h-4" aria-hidden="true" /> Valid until {validText}</span>
                </div>
              </div>
              {/* industry artwork: the theme's icon in rings drawn with the accent colour */}
              <div aria-hidden="true" className="relative hidden md:flex items-center justify-center w-36 h-36 lg:w-44 lg:h-44">
                <svg viewBox="0 0 240 240" className="absolute inset-0 w-full h-full">
                  <circle cx="120" cy="120" r="116" fill="none" stroke={t.accent} strokeOpacity="0.55" strokeWidth="1.5" />
                  <circle cx="120" cy="120" r="92" fill="none" stroke="#fff" strokeOpacity="0.2" strokeDasharray="2 8" />
                  <circle cx="120" cy="120" r="66" fill="#fff" fillOpacity="0.08" />
                </svg>
                <Icon className="relative w-12 h-12 lg:w-16 lg:h-16" color="#fff" strokeWidth={1.25} />
              </div>
            </div>
          </Wrap>
        </header>

        {/* 1b. Meet Amuwa Corporation: one compact strip, so the client's own research comes quickly */}
        <section id="amuwa" aria-label="Meet Amuwa Corporation" className="py-5 sm:py-6 border-b" style={{ borderColor: `${t.primary}14` }}>
          <Wrap className="pp-reveal grid grid-cols-1 md:grid-cols-[2fr_3fr] md:items-center gap-3 md:gap-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: ink(t.accent, t.background, t.primary) }}>Meet Amuwa Corporation</p>
              <h2 className="mt-1 text-lg sm:text-xl leading-snug" style={{ color: t.primary, ...display }}>You're in the right place. Let's make your business smarter.</h2>
            </div>
            <ul className="grid grid-cols-3 gap-2 sm:gap-3">
              {[{ icon: Bot, title: 'Automation', body: 'Replies, reminders and follow-ups that run themselves.' },
                { icon: MessageCircle, title: 'Engagement', body: 'Reach customers on the channels they already use.' },
                { icon: TrendingUp, title: 'Digital growth', body: 'Be found online and turn enquiries into sales.' }].map(x => (
                <li key={x.title} className={`${cardCls} pp-lift p-3 sm:p-4 flex flex-col sm:flex-row items-center sm:items-start gap-2 sm:gap-3 text-center sm:text-left`} style={card}>
                  {tile(x.icon)}
                  <div><p className="text-sm sm:text-base font-bold" style={{ color: t.primary }}>{x.title}</p><p className="hidden sm:block mt-0.5 text-sm" style={{ color: t.muted }}>{x.body}</p></div>
                </li>
              ))}
            </ul>
          </Wrap>
        </section>

        {/* 3. The research: only what it verified; a card only when the research supports it */}
        <Part theme={t} id="research" kicker="Business analysis" title={`What we found about ${biz.name}`} tint
          lead={hasResearch ? 'From the research we ran on your business online.' : undefined}>
          {hasResearch ? (<>
            {ins.overview && researchCards.length === 0 && <p className="mb-3 text-[15px] leading-relaxed" style={{ color: t.text }} data-testid="research-overview">{ins.overview}</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {researchCards.map((c, ci) => (
                <div key={c.title} className={`${cardCls} pp-reveal pp-lift p-4`} style={{ ...card, transitionDelay: `${ci * 70}ms` }}>
                  <div className="flex items-center gap-2.5">{tile(c.icon)}<h3 className="text-base font-bold" style={{ color: t.primary }}>{c.title}</h3></div>
                  <ul className="mt-3 space-y-2">{c.items.slice(0, 2).map((x, i) => { const p = split(x); return (
                    <li key={i} className="flex gap-2.5"><CheckCircle2 className="w-4 h-4 shrink-0 mt-1" aria-hidden="true" style={{ color: t.accent }} />
                      <div className="min-w-0">
                        {p.title && <p className="font-bold text-sm" style={{ color: t.text }}>{p.title}</p>}
                        <p className="text-sm line-clamp-2" title={p.body} style={{ color: t.muted }}>{evidence(p.body)}</p>
                      </div></li>); })}</ul>
                  {c.items.length > 2 && <details className="group mt-2">
                    <summary className="cursor-pointer list-none min-h-[32px] inline-flex items-center text-sm font-semibold underline underline-offset-2" style={{ color: t.primary }}><span className="group-open:hidden">Show {c.items.length - 2} more</span><span className="hidden group-open:inline">Show less</span></summary>
                    <ul className="mt-2 space-y-2">{c.items.slice(2, 6).map((x, i) => { const p = split(x); return (
                      <li key={i} className="flex gap-2.5"><CheckCircle2 className="w-4 h-4 shrink-0 mt-1" aria-hidden="true" style={{ color: t.accent }} />
                        <p className="text-sm min-w-0" style={{ color: t.muted }}>{p.title && <b style={{ color: t.text }}>{p.title}: </b>}{evidence(p.body)}</p></li>); })}</ul>
                  </details>}
                </div>
              ))}
            </div>
          </>) : <p className={`${cardCls} p-5 text-[15px]`} style={{ ...card, color: t.muted }}>Your detailed business review is being prepared. {a?.name ?? 'Your Business Associate'} will walk you through it on your next call.</p>}
          {/* the centrepiece: each research challenge, an arrow, and the Amuwa solution (included, or an approved package to add) */}
          <div id="solutions" className="scroll-mt-2 mt-6">
            <h3 className="text-lg sm:text-xl" style={{ color: t.primary, ...display }}>Business problems. Our solutions.</h3>
            <p className="mt-0.5 mb-3 text-sm" style={{ color: t.muted }}>
              {(addable.length || askable) && !offers.some(o => o.challenge) ? `Suggested growth opportunities for a business like yours, outside your quotation.${addable.length ? ' Add one and it moves into your quotation.' : ` Use Request Price and ${ba} will send you the price.`}`
                : addable.length ? 'New Amuwa services, outside your quotation, for what we found. Add one and it moves into your quotation.'
                : askable ? `We found Amuwa services for these problems. Use Request Price and ${ba} will send you the price.`
                : unpriced.length ? `These problems have no matching Amuwa product yet. ${ba} will talk them through with you.`
                : hasResearch ? 'We found no additional services you need beyond your quotation. Your quotation is below.'
                : 'Your business research is not completed yet. Your quotation and its services are below.'}</p>
          {(available.length > 0 || unpriced.length > 0) && <ul className="space-y-2.5" data-testid="recommendations">
            {[...available, ...unpriced].map(o => (
              <li key={o.key} className="pp-reveal pp-in grid grid-cols-[1fr_auto_1.2fr] items-center gap-1.5 sm:gap-3">
                <div className={`${cardCls} p-3 sm:p-4`} style={{ background: t.background, borderColor: `${t.muted}33` }}>
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider" style={{ color: t.muted }}>{o.challenge ? 'Identified problem' : 'Growth opportunity'}</p>
                  {(() => { const c = split(o.challenge || o.benefit || ''); return <p className="mt-1 text-sm sm:text-[15px] font-semibold leading-snug line-clamp-5 break-words">{c.title || c.body}</p>; })()}
                </div>
                <div className="flex items-center justify-center" aria-hidden="true"><span className="w-7 h-7 rounded-full flex items-center justify-center text-white shadow-sm" style={{ background: t.primary }}><ArrowRight className="pp-arrow w-3.5 h-3.5" /></span></div>
                <div className={`${cardCls} pp-lift p-3 sm:p-4 flex flex-col`} style={{ ...card, borderTopWidth: 3, borderTopColor: t.accent }}>
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider" style={{ color: eyebrow }}>Recommended solution</p>
                  <h4 className="mt-0.5 text-[15px] sm:text-lg font-bold leading-snug" style={{ color: t.primary }}>{o.service}</h4>
                  {o.challenge && o.benefit && <p className="mt-0.5 text-xs sm:text-sm line-clamp-2" style={{ color: t.muted }}>{o.benefit}</p>}
                  {o.price !== null ? (<>
                    <p className="mt-1 text-sm font-bold tabular-nums">{money(o.price)}<span className="font-normal" style={{ color: t.muted }}>{o.plan ? ` · ${o.plan}` : ''}{inv.gstApplicable ? ' + GST' : ''}</span></p>
                    {offer && o.offerEligible && <span className="mt-1 self-start rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: t.accent === t.primary ? t.text : t.primary }}>{offer.pct}% offer applies</span>}
                    <button type="button" disabled={answered} onClick={() => toggle(o.key)} aria-label={`Add ${o.service}`}
                      className="mt-2 sm:mt-auto inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-xl text-sm font-bold border-2 transition-colors disabled:opacity-60"
                      style={{ borderColor: t.primary, color: t.primary }}><Plus className="w-4 h-4" aria-hidden="true" /> Add to Cart</button>
                  </>) : o.noProduct ? (
                    <p className="mt-1 text-xs sm:text-sm" style={{ color: t.muted }}>{ba} will advise you on this.</p>
                  ) : (<>
                    <p className="mt-1 text-sm font-semibold" style={{ color: t.muted }}>Price on request{o.plan ? ` · ${o.plan}` : ''}</p>
                    <button type="button" disabled={answered || !onAnswer} onClick={() => askPrice(o)} aria-label={`Request price for ${o.service}`}
                      className="mt-2 sm:mt-auto inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-xl text-sm font-bold border-2 transition-colors disabled:opacity-60"
                      style={{ borderColor: t.primary, color: t.primary }}>Request Price</button>
                  </>)}
                </div>
              </li>
            ))}
          </ul>}
          {addable.length > 0 && available.length === 0 && <p className={`${cardCls} p-4 text-sm`} style={{ ...card, color: t.muted }}>Every recommended service is in your quotation now. Review it below.</p>}
          {(ins.requirements ?? []).length > 0 && (
            <div className={`${cardCls} mt-3 p-4`} style={card}>
              <p className="flex items-center gap-2 font-bold" style={{ color: t.primary }}><ListChecks className="w-5 h-5" aria-hidden="true" style={{ color: t.accent }} /> What you told us you need</p>
              <ul className="mt-1.5 space-y-0.5 text-sm list-disc pl-5" style={{ color: t.muted }}>{ins.requirements!.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          </div>
        </Part>


        {/* 5 and 6. The interactive price: the Business Associate's lines are fixed ("Included"); each extra service the database recommends
            (research, companions of quoted services, the industry; priced from the catalogue) is added with + and the total updates */}
        <Part theme={t} id="pricing" kicker="Your package" title="Your Final Quotation"
          lead={addable.length && !answered ? 'Your original quotation, plus each service you add above. The total updates instantly.' : 'Your quoted services and the final price.'}>
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_22rem] gap-4 lg:gap-6 items-start">
            <div className={`${cardCls} p-3 sm:p-4`} style={card} data-testid="quote-cart">
              <ul className="space-y-2">
                {inv.lines.map((l, i) => (
                  <li key={`l${i}`} className="flex items-center gap-3 rounded-xl border p-3" style={{ borderColor: `${t.muted}26`, background: t.background }}>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[15px] leading-snug">{l.name}</p>
                      <p className="text-sm" style={{ color: t.muted }}>{[l.plan, l.quantity > 1 ? `Qty ${l.quantity}` : '', money(l.total - l.gst)].filter(Boolean).join(' · ')}</p>
                      {l.discount > 0 && <p className="text-xs font-semibold" style={{ color: ink(t.accent, t.background, t.primary) }}>{l.discountPct}% off: you save {money(l.discount)}</p>}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold shrink-0" style={{ background: `${t.primary}12`, color: t.primary }}><Lock className="w-3.5 h-3.5" aria-hidden="true" /> Original quotation item</span>
                  </li>
                ))}
                {added.map(o => (
                  <li key={`o${o.key}`} className="pp-pop flex items-center gap-3 rounded-xl border-2 p-3" style={{ borderColor: t.primary, background: t.surface }}>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[15px] leading-snug">{o.service}</p>
                      <p className="text-sm" style={{ color: t.muted }}>{[o.plan, `${money(o.price ?? 0)}${inv.gstApplicable ? ' + GST' : ''}`].filter(Boolean).join(' · ')}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold shrink-0 text-white" style={{ background: t.primary }}><Check className="w-3.5 h-3.5" aria-hidden="true" /> Added</span>
                    {!answered && <button type="button" onClick={() => toggle(o.key)} aria-label={`Remove ${o.service}`} className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-full border" style={{ borderColor: `${t.muted}55`, color: t.muted }}><X className="w-4 h-4" aria-hidden="true" /></button>}
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-end justify-between gap-3 rounded-xl px-3 py-2.5" style={{ background: `${t.primary}0d` }}>
                <div><p className="text-xs font-semibold uppercase tracking-wider" style={{ color: t.muted }}>Quotation total</p>
                  <p className="text-xs" style={{ color: t.muted }}>{inv.lines.length + added.length} selected services · Before applicable GST</p></div>
                <p className="text-xl font-extrabold tabular-nums" style={{ color: t.primary }} data-testid="quote-pretax">{money(inv.total - inv.taxTotal + addNet)}</p>
              </div>
              {(data.paymentTerms || data.timeline) && <div className="mt-3 space-y-0.5 text-sm" style={{ color: t.muted }}>
                {data.paymentTerms && <p><b style={{ color: t.text }}>Payment terms:</b> {data.paymentTerms}</p>}
                {data.timeline && <p><b style={{ color: t.text }}>Timeline:</b> {data.timeline}</p>}
              </div>}
              <p className="mt-2 text-xs" style={{ color: t.muted }}>Prices are fixed. Want a different price? Use Negotiate below and {ba} will get back to you.</p>
            </div>
            <div className={preview ? '' : 'lg:sticky lg:top-4'}>{Summary}</div>
          </div>
          <TrustedBrands theme={t} heading={display} />
          <Reviews theme={t} />
        </Part>


        {/* 8. Customer reviews: none are approved yet (no testimonials or photo permissions in the data), so the section is not shown */}

        {/* 4. The final offer (a checkout-style sheet), then accept or negotiate */}
        <Part theme={t} id="answer" kicker="Final offer" title={answered ? 'Thank you for choosing Amuwa' : 'Your smarter business starts here'} tint>
          <div className="max-w-2xl">
            {answered ? (
              <div className={`${cardCls} p-6 flex items-start gap-3`} style={card}>
                <CheckCircle2 className="w-6 h-6 shrink-0" aria-hidden="true" style={{ color: t.primary }} />
                <p className="font-semibold" style={{ color: t.primary }}>You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} has been notified and will send your invoice with the payment details.</p>
              </div>
            ) : mode === 'none' ? (
              <>
                {data.response === 'CHANGES_REQUESTED' && <p className="mb-4 text-[15px]" style={{ color: t.muted }}>Thank you, we received your request. {a?.name ?? 'Your associate'} will send you an updated proposal on this same link.</p>}
                <div className="mb-3 rounded-2xl p-4 sm:p-5 text-white flex flex-wrap items-center gap-4" style={{ background: t.primary, backgroundImage: `radial-gradient(ellipse at 90% 0%, ${t.accent}55, transparent 60%), ${pattern(look.motif)}` }}>
                  <div className="flex-1 min-w-[10rem]"><p className="text-sm font-bold">Your personalised quotation</p><p className="mt-1 text-xs font-semibold uppercase tracking-wider opacity-90">Quotation amount</p>
                    <p className="text-[28px] font-extrabold tabular-nums leading-tight">{money(shownTotal)}</p>
                    <p className="text-xs opacity-90">{offer ? `${offer.pct}% offer until ${untilText} · ` : inv.discountTotal > 0 ? `Includes your discount of ${money(inv.discountTotal)} · ` : ''}Valid until {validText}</p></div>
                  <button type="button" onClick={() => setOfferOpen(true)} className="pp-cta inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-xl bg-white font-bold shadow-lg" style={{ color: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" /> View Your Offer</button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button type="button" disabled={!onAnswer} onClick={() => open('accept')} className={`${primaryBtn} min-h-[52px] text-base`} style={{ background: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> Accept &amp; Proceed to Payment</button>
                  <button type="button" disabled={!onAnswer} onClick={() => open('changes')} className={`${ghostBtn} min-h-[52px] text-base`} style={{ borderColor: t.primary, color: t.primary, background: t.surface }}><Handshake className="w-5 h-5" aria-hidden="true" /> Negotiate quotation</button>
                </div>
              </>
            ) : (
              <form className={`${cardCls} p-5 sm:p-6 space-y-3`} style={card} onSubmit={e => { e.preventDefault(); void submit(); }}>
                <p className="text-lg font-bold" style={{ color: t.primary }}>{mode === 'accept' ? `Accept ${data.quotationNo}` : 'Negotiate your quotation'}</p>
                {mode === 'accept' && <p className="text-3xl font-extrabold tabular-nums" style={{ color: t.primary }}>{money(payable)}{saving > 0 && <span className="ml-2 align-middle text-sm font-semibold" style={{ color: t.muted }}>after your {offer?.pct}% offer</span>}</p>}
                {added.length > 0 && <p className="text-sm" style={{ color: t.muted }}>Including the services you added: {added.map(o => o.service).join(', ')}.</p>}
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>Your name (optional)
                  <input className={field} style={fieldStyle} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
                {mode === 'changes' && <label className="block text-sm font-semibold" style={{ color: t.muted }}>The price you expect, in rupees (optional)
                  <input className={field} style={fieldStyle} value={expected} inputMode="numeric" maxLength={14} onChange={e => setExpected(e.target.value)} placeholder="For example 25000" /></label>}
                {/* spam trap: people never see or fill this */}
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'What would you like changed?'}
                  <textarea className={`${field} min-h-[96px]`} style={fieldStyle} value={note} maxLength={1500} onChange={e => setNote(e.target.value)} /></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={primaryBtn} style={{ background: t.primary }}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : `Send to ${ba}`}</button>
                  <button type="button" disabled={busy} onClick={() => { setMode('none'); setError(null); }} className="min-h-[48px] px-4 rounded-xl font-semibold" style={{ color: t.muted }}>Cancel</button>
                </div>
                {mode === 'accept' && <p className="text-sm" style={{ color: t.muted }}>Accepting confirms this quotation; payment is arranged separately with our accounts team.</p>}
              </form>
            )}
            {a && (a.name || phone || a.email) && (
              <div className="mt-5 pt-4 border-t" style={{ borderColor: `${t.muted}33` }}>
                <p className="font-semibold">Questions? Talk to {ba}{phone ? ` · +91 ${phone}` : ''}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {phone && <a className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary, background: t.surface }} href={`https://wa.me/91${phone}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4" aria-hidden="true" /> WhatsApp</a>}
                  {phone && <a className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary, background: t.surface }} href={`tel:+91${phone}`}><Phone className="w-4 h-4" aria-hidden="true" /> Call</a>}
                  {a.email && <a className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary, background: t.surface }} href={`mailto:${a.email}`}><Mail className="w-4 h-4" aria-hidden="true" /> E-mail</a>}
                </div>
              </div>
            )}
          </div>
        </Part>
        <footer className="py-6 flex items-center justify-center gap-2 text-sm" style={{ color: t.muted }}>
          <img src="/amuwa-logo.png" alt="" width={20} height={20} className="w-5 h-5 object-contain" /> Prepared by Amuwa Corporation for {biz.name}
        </footer>
      </div>

      {/* mobile: a compact cart bar (the summary card is beside the price on a wide screen); the spacer keeps it off the content */}
      {!preview && !answered && <div className="lg:hidden h-24" aria-hidden="true" />}
      {!preview && !answered && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]" style={{ background: t.surface, borderColor: `${t.muted}33` }}>
          <div className="min-w-0 flex-1"><p className="text-xs" style={{ color: t.muted }}>Total{added.length ? ` · ${added.length} added` : ''}</p><p className="text-lg font-extrabold tabular-nums" style={{ color: t.primary }}>{money(shownPayable)}{saving > 0 && <span className="ml-1.5 text-xs font-bold" style={{ color: t.muted }}>{offer?.pct}% off</span>}</p></div>
          <button type="button" onClick={() => setOfferOpen(true)} className="pp-cta inline-flex items-center gap-1.5 min-h-[48px] px-5 rounded-xl text-sm font-bold text-white shadow-md" style={{ background: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" />View Your Offer</button>
        </div>
      )}

      {/* the final offer: what is chosen, the real discount, the amount and the real validity (no invented discounts, deadlines or countdowns) */}
      {offerOpen && (
        <div className="pp-backdrop fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="final-offer-title" onClick={() => setOfferOpen(false)}>
          <div className="pp-sheet w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl" style={{ background: t.surface, color: t.text }} onClick={e => e.stopPropagation()}>
            <div className="relative px-5 pt-5 pb-6 text-white rounded-t-3xl" style={{ background: t.primary, backgroundImage: `radial-gradient(ellipse at 100% 0%, ${t.accent}66, transparent 60%), ${pattern(look.motif)}` }}>
              <button ref={closeRef} type="button" onClick={() => setOfferOpen(false)} className="absolute right-3 top-3 w-11 h-11 inline-flex items-center justify-center rounded-full bg-white/15" aria-label="Close"><X className="w-5 h-5" /></button>
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] opacity-90">{offer ? 'Your exclusive business offer' : inv.discountTotal > 0 ? 'Approved offer' : 'Your proposal'} · {data.quotationNo}</p>
              <h2 id="final-offer-title" className="mt-1 text-[28px] leading-tight" style={display}>{offer ? `Unlock ${offer.pct}% Savings` : 'Your offer'}</h2>
              <p className="mt-1 text-sm opacity-90">{offer ? `Accept on or before ${untilText} to unlock your exclusive offer.` : 'Your smarter business starts here.'}</p>
              {offer && <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-bold"><Clock3 className="w-3.5 h-3.5" aria-hidden="true" /> {leftText}</p>}
            </div>
            <div className="p-5">
              <ul className="space-y-2 text-[15px]">
                {inv.lines.map((l, i) => <li key={`l${i}`} className="flex justify-between gap-3"><span className="min-w-0">{l.name}{l.plan ? <span style={{ color: t.muted }}> · {l.plan}</span> : null}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</span><span className="font-semibold whitespace-nowrap tabular-nums">{money(l.total - l.gst)}</span></li>)}
                {added.map(o => <li key={`a${o.key}`} className="flex justify-between gap-3"><span className="min-w-0">{o.service}{o.plan ? <span style={{ color: t.muted }}> · {o.plan}</span> : null} <em className="not-italic text-xs font-semibold" style={{ color: t.primary }}>added</em></span><span className="font-semibold whitespace-nowrap tabular-nums">{money(o.price ?? 0)}</span></li>)}
              </ul>
              <dl className="mt-4 pt-3 border-t space-y-1 text-[15px]" style={{ borderColor: `${t.muted}33` }} data-testid="offer-breakdown">
                <div className="flex justify-between"><dt style={{ color: t.muted }}>{saving > 0 ? 'Quoted services' : 'Original quotation value'}</dt><dd className="tabular-nums">{money(inv.subtotal)}</dd></div>
                <div className="flex justify-between"><dt style={{ color: t.muted }}>Additional services{added.length ? ` (${added.length})` : ''}</dt><dd className="tabular-nums">{added.length ? `+ ${money(addNet)}` : money(0)}</dd></div>
                {inv.discountTotal > 0 && <div className="flex justify-between font-semibold" style={{ color: t.primary }}><dt>Approved discount</dt><dd className="tabular-nums">− {money(inv.discountTotal)}</dd></div>}
                <div className="flex justify-between"><dt style={{ color: t.muted }}>GST</dt><dd className="tabular-nums">{inv.gstApplicable ? money(inv.taxTotal + addTax) : 'Not applicable'}</dd></div>
                <div className="pp-row flex justify-between font-semibold" style={{ animationDelay: '.15s' }}><dt>{saving > 0 ? 'Original quotation' : 'Total'}</dt><dd className={`tabular-nums${saving > 0 ? ' line-through opacity-70' : ''}`}>{money(total)}</dd></div>
                {saving > 0 && <div className="pp-row flex justify-between font-bold" style={{ color: t.primary, animationDelay: '.3s' }}><dt>Special discount ({offer?.pct}%){inv.gstApplicable ? ' incl. GST' : ''}</dt><dd className="tabular-nums">− {money(saving)}</dd></div>}
              </dl>
              {offer && offerDiscount === 0 && <p className="mt-2 text-xs" style={{ color: t.muted }}>The {offer.pct}% offer applies to eligible services only; none of the selected services is eligible.</p>}
              <div className="pp-row mt-3 rounded-2xl p-4" style={{ background: `${t.primary}0f`, animationDelay: '.45s' }}>
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: t.muted }}>Final payable amount</p>
                <p key={Math.round(payable)} className="pp-bump text-[34px] font-extrabold tabular-nums leading-tight" style={{ color: t.primary }} data-testid="offer-payable">{money(shownPayable)}</p>
                {saving > 0 && <p className="pp-save mt-2 inline-flex items-baseline gap-2 rounded-full px-3 py-1 text-white" style={{ background: t.primary }} data-testid="offer-saving"><span className="text-xs font-semibold uppercase tracking-wider">You save</span><span className="text-lg font-extrabold tabular-nums">{money(shownSaving)}</span></p>}
                {!offer && <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold" style={{ color: t.primary }}><Clock3 className="w-4 h-4" aria-hidden="true" /> {inv.discountTotal > 0 ? 'This discounted offer is valid until' : 'This quotation is valid until'} {validText}.</p>}
              </div>
              {!answered && <div className="mt-4 grid grid-cols-1 gap-2">
                <button type="button" disabled={!onAnswer} onClick={() => { setOfferOpen(false); open('accept'); }} className={`${primaryBtn} pp-cta`} style={{ background: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> {offer ? 'Accept Offer' : 'Accept & Proceed to Payment'}</button>
                <button type="button" disabled={!onAnswer} onClick={() => { setOfferOpen(false); open('changes'); }} className={ghostBtn} style={{ borderColor: t.primary, color: t.primary }}><Handshake className="w-5 h-5" aria-hidden="true" /> {offer ? 'Negotiate Offer' : `Negotiate with ${ba}`}</button>
                <p className="text-xs text-center" style={{ color: t.muted }}>After you accept, {ba} is notified and sends your invoice with the payment details. Accepting is not a payment.</p>
              </div>}
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
};

/** A placeholder in the page's own shape while it loads. */
const Skeleton: React.FC = () => (
  <Shell theme={null}>
    <div role="status" aria-label="Loading your proposal" className="animate-pulse motion-reduce:animate-none">
      <div className="bg-slate-300/70 h-[420px] sm:h-[480px]"><Wrap><div className="pt-28 space-y-4 max-w-xl"><div className="h-3 w-40 rounded bg-white/60" /><div className="h-12 w-4/5 rounded bg-white/60" /><div className="h-4 w-3/5 rounded bg-white/50" /></div></Wrap></div>
      <Wrap className="py-16 space-y-4"><div className="h-3 w-32 rounded bg-slate-200" /><div className="h-8 w-2/3 rounded bg-slate-200" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">{[0, 1, 2].map(i => <div key={i} className="h-24 rounded-[18px] bg-slate-200/80" />)}</div></Wrap>
      <span className="sr-only">Loading your proposal…</span>
    </div>
  </Shell>
);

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

  if (error) return <Shell theme={null}><Narrow><div className="rounded-[18px] border border-slate-200 bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">This proposal could not be opened</h1><p className="mt-2 text-[15px] text-slate-600">{error}</p><p className="mt-4 text-sm text-slate-500">Please check the link, or ask your Business Associate to send it again.</p></div></Narrow></Shell>;
  if (!data) return <Skeleton />;
  if (data.expired) {
    const t = data.theme ?? FALLBACK;
    return (
      <Shell theme={t}>
        <div className="text-white" style={{ backgroundColor: t.primary, backgroundImage: pattern(lookOf(t).motif) }}><Wrap className="py-6 flex items-center gap-3"><span className="w-10 h-10 rounded-lg bg-white p-1"><img src="/amuwa-logo.png" alt="Amuwa Corporation" className="w-full h-full object-contain" /></span><b>Amuwa Corporation</b></Wrap></div>
        <Narrow>
          <div className="rounded-[18px] border p-8 text-center shadow-sm" style={{ background: t.surface, borderColor: `${t.primary}1a` }}>
            <Clock3 className="w-9 h-9 mx-auto" aria-hidden="true" style={{ color: t.primary }} />
            <h1 className="mt-3 text-2xl font-bold" style={{ color: t.primary, fontFamily: stack(lookOf(t).display, t.font === 'serif') }}>This proposal{data.business ? ` for ${data.business.name}` : ''} has expired</h1>
            <p className="mt-2 text-[15px]" style={{ color: t.muted }}>It was valid until {day(data.expiresAt)}. {data.associate?.name ? `Contact ${data.associate.name}` : 'Contact your Business Associate'} for an updated proposal{data.associate?.phone ? ` on ${data.associate.phone}` : ''}.</p>
          </div>
        </Narrow>
      </Shell>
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
