import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, Building2, CakeSlice, Cpu, Factory, Check, CheckCircle2, Clock3, Dumbbell, Gem, Gift, GraduationCap, Handshake, Lightbulb, ListChecks, Lock, Mail, MessageCircle, Phone, Plus, Shirt, ShoppingBag, Sparkles, Stethoscope, TrendingUp, Trophy, Users, UtensilsCrossed, X } from 'lucide-react';
import type { ProposalOffer, ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';
import { Ambient, CineTitle, DrawnCheck, Magnet, Reveal, Roll, STYLE, Scene, Tilt, Words, deepWash, fill, loadFx, reduced, useCountTo } from './ProposalMotion';
import { ProposalConversation } from './ProposalConversation';
import { OfferSheet } from './ProposalOfferSheet';
import { dress } from './proposalPalette';
import type { Dress } from './proposalPalette';
import { Reviews, TrustedBrands } from './ProposalProof';

/**
 * The client's web proposal (/proposal/<token>): no login, a single-scrolling sales page in the business's own industry theme (the server picks
 * the theme from the category: server/proposals/theme.ts industryTheme; proposalPalette.ts dresses it in that industry's full palette). Parts: introduction, Amuwa, the research (strengths, growth,
 * competitors, recommendations), each research challenge with its Amuwa solution (the client may add an approved package), the interactive
 * price, the brands Amuwa works with, the final offer, then accept or negotiate. Everything comes from the published snapshot; the server prices
 * any added service again, decides expiry and records the answer against the exact version shown.
 * The motion (the industry scenes, the living background, the title, the reveals, the flight to the cart, the offer being opened, the
 * celebration) is in ProposalMotion.tsx, proposalFx.ts and proposalShaders.ts: decoration over a page that is complete without it.
 */

const FALLBACK: ProposalTheme = { preset: 'general', primary: '#1F2A44', accent: '#B08D57', background: '#F7F6F3', surface: '#FFFFFF', text: '#1A1D24', muted: '#575E6B', font: 'sans' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/**
 * The look per industry. Type: at most two families (Manrope is already loaded by index.html), loaded from Google Fonts (allowed by the CSP).
 * Surface: how its cards, buttons and the hero's lower edge are cut, and which family of finish and motion it takes (the "skin", styled in
 * ProposalMotion.tsx): luxe = a hairline inner frame and slow, settled motion; soft and sweet = round, springy; tech = lit edges, quick;
 * plate = hard shadows; fresh = the plain modern default.
 */
type Motif = 'diamond' | 'lines' | 'dots' | 'plus' | 'petal' | 'grid';
type Edge = 'wave' | 'curve' | 'scallop' | 'slant' | 'trace' | 'notch';
interface Look { display: string; body: string; load?: string; motif: Motif; icon: typeof Gem; weight: number; skin: 'luxe' | 'soft' | 'sweet' | 'tech' | 'plate' | 'fresh'; r: number; br: number; edge: Edge }
const LOOKS: Record<string, Look> = {
  jewellery: { display: '"Cormorant Garamond"', body: 'Manrope', load: 'Cormorant+Garamond:wght@500;600;700', motif: 'diamond', icon: Gem, weight: 600, skin: 'luxe', r: 12, br: 8, edge: 'notch' },
  fashion: { display: '"Playfair Display"', body: 'Manrope', load: 'Playfair+Display:wght@500;600;700', motif: 'lines', icon: Shirt, weight: 600, skin: 'luxe', r: 6, br: 4, edge: 'slant' },
  restaurant: { display: 'Nunito', body: 'Nunito', load: 'Nunito:wght@400;600;700;800', motif: 'dots', icon: UtensilsCrossed, weight: 800, skin: 'fresh', r: 20, br: 14, edge: 'wave' },
  healthcare: { display: 'Manrope', body: 'Manrope', motif: 'plus', icon: Stethoscope, weight: 800, skin: 'fresh', r: 16, br: 12, edge: 'curve' },
  bakery: { display: '"DM Serif Display"', body: 'Manrope', load: 'DM+Serif+Display', motif: 'petal', icon: CakeSlice, weight: 400, skin: 'sweet', r: 24, br: 999, edge: 'scallop' },
  salon: { display: 'Lora', body: 'Manrope', load: 'Lora:wght@500;600;700', motif: 'petal', icon: Sparkles, weight: 600, skin: 'soft', r: 26, br: 999, edge: 'curve' },
  realestate: { display: '"Playfair Display"', body: 'Manrope', load: 'Playfair+Display:wght@500;600;700', motif: 'grid', icon: Building2, weight: 600, skin: 'luxe', r: 6, br: 4, edge: 'slant' },
  technology: { display: '"Space Grotesk"', body: 'Manrope', load: 'Space+Grotesk:wght@500;600;700', motif: 'grid', icon: Cpu, weight: 700, skin: 'tech', r: 12, br: 8, edge: 'trace' },
  manufacturing: { display: 'Archivo', body: 'Manrope', load: 'Archivo:wght@600;700;800', motif: 'lines', icon: Factory, weight: 800, skin: 'plate', r: 6, br: 4, edge: 'slant' },
  retail: { display: 'Poppins', body: 'Poppins', load: 'Poppins:wght@400;500;600;700', motif: 'dots', icon: ShoppingBag, weight: 700, skin: 'fresh', r: 16, br: 999, edge: 'wave' },
  education: { display: 'Manrope', body: 'Manrope', motif: 'grid', icon: GraduationCap, weight: 800, skin: 'fresh', r: 14, br: 10, edge: 'wave' },
  fitness: { display: 'Manrope', body: 'Manrope', motif: 'lines', icon: Dumbbell, weight: 800, skin: 'plate', r: 8, br: 6, edge: 'slant' },
  general: { display: 'Manrope', body: 'Manrope', motif: 'grid', icon: Sparkles, weight: 800, skin: 'fresh', r: 18, br: 12, edge: 'wave' }
};
/** The lower edge of the hero, cut in the trade's own shape (drawn 1200 x 60, stretched to the width); a hairline in the accent follows the two drawn ones. */
const EDGES: Record<Edge, { fill: string; line?: string }> = {
  wave: { fill: 'M0 60V34C150 10 300 10 450 30S750 54 900 34S1100 12 1200 26V60Z' },
  curve: { fill: 'M0 60V46Q600 -14 1200 46V60Z' },
  scallop: { fill: `M0 60V36${'q50 -46 100 0'.repeat(12)}V60Z` },
  slant: { fill: 'M0 60V52L1200 8V60Z' },
  trace: { fill: 'M0 60V40H260L300 16H640L680 40H980L1010 24H1200V60Z', line: 'M0 40H260L300 16H640L680 40H980L1010 24H1200' },
  notch: { fill: 'M0 60V44H560L600 14L640 44H1200V60Z', line: 'M0 44H560L600 14L640 44H1200' }
};
/** What the business name catches as it glints: the industry's own light, except technology's two-colour hologram. */
const shineOf = (t: Dress): [string, string] => (t.preset === 'technology' ? ['#5CEBFF', '#D3B8FF'] : [t.accent, t.glow]);
const lookOf = (t: ProposalTheme) => LOOKS[t.preset] ?? (t.font === 'serif' ? { ...LOOKS.salon, motif: 'diamond' as Motif } : LOOKS.general);
const stack = (family: string, serif: boolean) => `${family}, ${serif ? 'Georgia, "Times New Roman", serif' : 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif'}`;

/** A faint repeating pattern in the trade's motif (inline SVG: nothing to load or license): white on the dark blocks, the primary on the tinted sections. */
const MOTIF: Record<Motif, string> = {
  diamond: '<path d="M16 4l8 12-8 12-8-12z" fill="none" stroke="INK" stroke-width="1"/>',
  lines: '<path d="M0 32L32 0" stroke="INK" stroke-width="1"/>',
  dots: '<circle cx="16" cy="16" r="2" fill="INK"/>',
  plus: '<path d="M16 10v12M10 16h12" stroke="INK" stroke-width="1.5"/>',
  petal: '<circle cx="16" cy="11" r="4" fill="none" stroke="INK"/><circle cx="16" cy="21" r="4" fill="none" stroke="INK"/>',
  grid: '<path d="M32 0H0v32" fill="none" stroke="INK" stroke-width="1"/>'
};
const pattern = (m: Motif, ink = '#fff', opacity = 0.09) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" opacity="${opacity}">${MOTIF[m].split('INK').join(ink)}</svg>`)}")`;

/** WCAG contrast, so a decorative colour is used for text only where it is readable (4.5:1); otherwise the fallback. */
const lum = (h: string) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const hex = /^#[0-9a-f]{6}$/i;
const ink = (fg: string, bg: string, fallback: string) => { if (!hex.test(fg) || !hex.test(bg)) return fallback; const [x, y] = [lum(fg), lum(bg)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) >= 4.5 ? fg : fallback; };

const goTo = (id: string) => (e: React.MouseEvent) => {
  const el = document.getElementById(id);
  if (!el) return;
  e.preventDefault();
  el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  history.replaceState(null, '', `#${id}`);
};

const Shell: React.FC<{ theme: ProposalTheme | null; children: React.ReactNode }> = ({ theme, children }) => {
  const t = dress(theme ?? FALLBACK);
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
    <div className="pp-root" data-skin={look.skin} style={{ background: t.background, color: t.text, fontFamily: stack(look.body, false), minHeight: '100vh', overflowX: 'clip', ['--pp-ring' as string]: t.primary, ['--pp-glow' as string]: `${t.accent}80`,
      ['--pp-accent' as string]: t.accent, ['--pp-light' as string]: t.glow, ['--pp-deep' as string]: t.deep[0], ['--pp-mark' as string]: `${t.accent}4d`, ['--pp-line' as string]: `${t.accent}80`, ['--pp-r' as string]: `${look.r}px`, ['--pp-ri' as string]: `${Math.max(4, Math.min(14, look.r - 6))}px`, ['--pp-br' as string]: `${look.br}px`,
      ['--font-heading' as string]: stack(look.display, t.font === 'serif'), ['--font-body' as string]: stack(look.body, false) }}>
      <style>{STYLE}</style>
      {children}
    </div>
  );
};
const Narrow: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="max-w-xl mx-auto px-4 py-16 sm:py-24">{children}</div>;
const Wrap: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => <div className={`max-w-[70rem] mx-auto px-4 sm:px-6 ${className}`}>{children}</div>;

/** One part of the page: an uppercase eyebrow, a title in the theme's display font and an optional one-line lead. */
const Part: React.FC<{ theme: Dress; id: string; kicker: string; title: string; lead?: string; children: React.ReactNode; tint?: boolean }> = ({ theme: t, id, kicker, title, lead, children, tint }) => {
  const look = lookOf(t);
  const Mark = look.icon;
  return (
    <section id={id} aria-label={title} className="scroll-mt-2 py-6 lg:py-10" style={tint ? { backgroundImage: `linear-gradient(${t.accent}00, ${t.accent}10 12%, ${t.accent}10 88%, ${t.accent}00)` } : undefined}>
      <Wrap className="pp-reveal">
        <p className="pp-kicker flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.22em]" style={{ color: ink(t.accent, t.background, t.primary) }}><Mark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {kicker}</p>
        <h2 className="mt-1 text-[22px] sm:text-[28px] leading-tight" style={{ color: t.primary, fontFamily: stack(look.display, t.font === 'serif'), fontWeight: look.weight }}><Words text={title} delay={60} /></h2>
        <span aria-hidden="true" className="pp-rule mt-2 block h-[3px] w-12 rounded-full" style={{ background: t.accent }} />
        {lead && <p className="mt-1.5 max-w-2xl text-sm sm:text-[15px] line-clamp-2" style={{ color: t.muted }}>{lead}</p>}
        <div className="mt-3 sm:mt-5">{children}</div>
      </Wrap>
    </section>
  );
};

/** A figure that counts up from nothing as the hero makes its entrance. */
const CountOnce: React.FC<{ value: number }> = ({ value }) => <>{Math.round(useCountTo(value, 1500, 0))}</>;

/** "Service: detail" (how the research drafts a point) as a title and a body. */
const split = (x: string) => { const i = x.indexOf(': '); return i > 0 && i < 80 ? { title: x.slice(0, i), body: x.slice(i + 2) } : { title: '', body: x }; };
const NUMBER = /(₹?\d[\d,.]*\+?%?(?:\s(?:reviews|followers|stars?|years?))?)/;

/** One row of "Your challenges. Our solutions.": a research challenge (may be empty) and the Amuwa service for it. */
interface Row { key: number; challenge: string; service: string; benefit: string | null; plan: string | null; price: number | null; gstRate: number | null; included: boolean; noProduct?: boolean; offerEligible?: boolean }

export type ProposalAnswer = (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', b: { name: string; note: string; website: string; addons: number[]; expectedPrice?: number }) => Promise<void>;

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons, no fixed cart bar there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: ProposalAnswer; onMessage?: (text: string) => Promise<void>; preview?: boolean }> = ({ data, onAnswer, onMessage, preview }) => {
  const t = dress(data.theme ?? FALLBACK);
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
  // a price agreed with the Business Associate (a counteroffer, or the client's request approved): it covers the quotation and the services named in it
  const neg = data.negotiated ?? null;
  const total = (neg ? neg.was : inv.total) + addNet + addTax;
  const [tick, setTick] = useState(0);
  // the Business Associate's offer while it lasts: each eligible line loses pct % before GST and its GST in proportion (an estimate here;
  // the database computes the payable amount again when the client answers, and applies nothing after the deadline)
  const offer = !neg && data.offer && new Date(data.offer.until).getTime() > Date.now() ? data.offer : null;
  const cut = (base: number, gst: number) => { const p = offer?.pct ?? 0; return { s: Math.round(base * p) / 100 + gst - Math.round(gst * (100 - p)) / 100 }; };
  const offerParts = offer ? [
    ...inv.lines.filter((_, i) => offer.lines[i]).map(l => cut(l.total - l.gst, l.gst)),
    ...added.filter(o => o.offerEligible).map(o => cut(o.price ?? 0, addGst(o)))
  ] : [];
  const saving = neg ? neg.saving : offerParts.reduce((x, p) => x + p.s, 0);
  const payable = total - saving;
  // re-render at the deadline, so the offer leaves the page when it ends (the countdown in the pop-up does the same while it is open)
  const offerUntil = offer?.until;
  useEffect(() => {
    if (!offerUntil) return;
    const id = window.setTimeout(() => setTick(x => x + 1), Math.min(new Date(offerUntil).getTime() - Date.now() + 50, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [offerUntil, tick]);
  // an offer the client has not opened yet (the pop-up remembers the opening for this browser tab)
  const offerKey = `pp-offer-${data.quotationNo}-${data.version}-${offer?.until ?? ''}`;
  const wrapped = !!offer && saving > 0 && (() => { try { return window.sessionStorage.getItem(offerKey) !== '1'; } catch { return true; } })();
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
  const closeOffer = useCallback(() => setOfferOpen(false), []);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const cartRef = useRef<HTMLParagraphElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  /** The industry's confetti from a point of the screen (shares of its width and height). */
  const boom = useCallback((x: number, y: number, more?: { angle?: number; spread?: number; power?: number; n?: number }) => {
    const c = fxRef.current;
    if (c) loadFx().then(fx => fx.burst(c, { preset: t.preset, accent: t.accent, primary: t.primary, deep: t.deep, glow: t.glow, x, y, ...more }), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the palette is decided by the preset and its tokens
  }, [t.preset, t.accent, t.primary]);
  /** + Add to Cart: the service moves into the quotation at once; a pill flies from the button to the cart total and a line confirms it. */
  const add = (o: Row, e: React.MouseEvent<HTMLElement>) => {
    const from = e.currentTarget.getBoundingClientRect(), to = cartRef.current?.getBoundingClientRect();
    toggle(o.key);
    if (preview) return;
    setToast({ id: Date.now(), text: `${o.service} added to your quotation` });
    // sparks where it was pressed, the pill on its arc, and sparks again where it lands
    const spark = (r: DOMRect, n: number) => boom((r.left + r.width / 2) / window.innerWidth, (r.top + r.height / 2) / window.innerHeight, { n, power: 460, spread: 1.5 });
    if (!reduced()) spark(from, 26);
    if (to) loadFx().then(fx => fx.flyTo(from, to, { label: `+ ${o.service}`, bg: t.primary, fg: '#fff', host: rootRef.current, glow: t.accent, onLand: () => spark(to, 18) }), () => undefined);
  };
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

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
    if (preview) return;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const y = window.scrollY, max = document.documentElement.scrollHeight - window.innerHeight;
      if (barRef.current) barRef.current.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max).toFixed(4) : 0})`;
      // the hero's words fall back and fade as the page moves on, while the scene passes at its own speeds (depth); only while the hero is in view
      if (heroRef.current && y < 900) heroRef.current.style.setProperty('--pp-sy', String(Math.round(y)));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(draw); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [preview]);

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
    if (mode === 'changes' && price !== undefined && price >= payable) { setError(`Your price is already ${money(payable)}. Enter a lower amount, or leave it empty and tell us what to change.`); return; }
    if (mode === 'changes' && note.trim().length < 3 && price === undefined) { setError('Tell us what you would like to change, or the price you expect.'); return; }
    setBusy(true); setError(null);
    const accepting = mode === 'accept';
    try {
      await onAnswer(accepting ? 'ACCEPTED' : 'CHANGES_REQUESTED', { name: name.trim(), note: note.trim(), website, addons: added.map(o => o.key), expectedPrice: mode === 'changes' && price !== undefined ? Math.round(price * 100) / 100 : undefined });
      setMode('none'); setNote(''); setExpected('');
      if (accepting) { boom(0.1, 1, { angle: -Math.PI / 2 + 0.42, spread: 0.5, power: 1250 }); boom(0.9, 1, { angle: -Math.PI / 2 - 0.42, spread: 0.5, power: 1250 }); boom(0.5, 0.55, { n: 60 }); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); }
  };

  const field = 'mt-1 w-full rounded-xl border px-3 py-3 text-[15px] focus:outline-none focus:ring-2';
  const fieldStyle = { borderColor: `${t.muted}55`, background: t.surface, color: t.text };
  const cardCls = 'pp-card rounded-[18px] border shadow-[0_1px_2px_rgba(0,0,0,0.04),0_10px_28px_-18px_rgba(0,0,0,0.18)]';
  const card = { background: t.surface, borderColor: `${t.primary}1a` };
  const primaryBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl font-bold text-white shadow-sm transition-transform hover:-translate-y-0.5 motion-reduce:transform-none disabled:opacity-60 disabled:hover:translate-y-0';
  const ghostBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl font-bold border-2 transition-colors disabled:opacity-60';
  const chip = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold';
  const gstTotal = inv.taxTotal + addTax + (neg ? neg.addons.reduce((x, o) => x + o.gst, 0) : 0);
  const validText = day(data.validUntil ?? data.expiresAt);
  const tile = (C: typeof Gem) => <span className="pp-tile inline-flex w-9 h-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${t.accent}26`, color: t.primary }}><C className="w-[18px] h-[18px]" aria-hidden="true" /></span>;
  /** Research evidence with its numbers in bold ("222 Google reviews"). */
  const evidence = (x: string) => x.split(NUMBER).map((p, i) => (i % 2 ? <b key={i} className="pp-num font-bold" style={{ color: t.text }}>{p}</b> : p));

  const Summary = (
    <div className={`${cardCls} p-4 sm:p-5`} style={card} data-testid="quote-summary">
      <p className="text-xs font-bold uppercase tracking-[0.18em]" style={{ color: eyebrow }}>Your quotation summary</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Subtotal</dt><dd>{money(inv.subtotal)}</dd></div>
        {inv.discountTotal > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Discounts</dt><dd>- {money(inv.discountTotal)}</dd></div>}
        {neg && neg.addons.length > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Services in the revised offer ({neg.addons.length})</dt><dd>{money(neg.addons.reduce((x, o) => x + o.price, 0))}</dd></div>}
        {added.length > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Added by you ({added.length})</dt><dd>{money(addNet)}</dd></div>}
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(gstTotal) : 'Not applicable'}</dd></div>
        {neg && neg.saving > 0 && <div className="flex justify-between gap-3 font-semibold" style={{ color: t.primary }}><dt>Negotiated discount{inv.gstApplicable ? ' incl. GST' : ''}</dt><dd>- {money(neg.saving)}</dd></div>}
      </dl>
      <div className="pp-panel mt-3 rounded-2xl p-4 text-white" style={{ ...fill(t), backgroundImage: `${pattern(look.motif)}, ${fill(t).backgroundImage}`, backgroundSize: '32px 32px, 220% 100%' }}>
        <p className="text-xs font-semibold uppercase tracking-wider opacity-90">Final quotation value</p>
        <p className="mt-0.5 text-[28px] font-extrabold tabular-nums" data-testid="quote-total"><Roll text={money(neg ? payable : total)} /></p>
        {neg && neg.saving > 0 && <p className="text-sm font-semibold opacity-95">Your negotiated price, was {money(total)}</p>}
        {!neg && saving > 0 && <p className="text-sm font-semibold opacity-95">{offer?.pct}% offer: pay {money(payable)}</p>}
      </div>
      <p className="sr-only" aria-live="polite">Final quotation value {money(neg ? payable : total)}</p>
      <p className="mt-3 flex items-center gap-1.5 text-sm" style={{ color: t.muted }}><Clock3 className="w-4 h-4" aria-hidden="true" /> Valid until {validText}</p>
      <button type="button" onClick={() => setOfferOpen(true)} className="mt-3 inline-flex w-full items-center justify-center gap-1.5 min-h-[44px] rounded-xl border-2 text-sm font-bold" style={{ borderColor: t.primary, color: t.primary }}><Gift className="w-4 h-4" aria-hidden="true" /> View Your Offer{offer ? ` · ${offer.pct}% off` : ''}</button>
    </div>
  );

  const shine = shineOf(t);
  // the hero's glass card: only facts the page itself shows
  const glance = ([[strengths.length + growth.length + competitors.length + recommendations.length, 'research insights'], [addable.length + unpriced.length, 'recommended solutions'],
    [inv.lines.length, inv.lines.length === 1 ? 'service quoted' : 'services quoted']] as [number, string][]).filter(([n]) => n > 0).slice(0, 2);
  const researchCards = [
    { title: 'Strengths', icon: Trophy, items: strengths },
    { title: 'Growth opportunities', icon: TrendingUp, items: growth.length ? growth : found },
    { title: 'Competitor insights', icon: Users, items: competitors },
    { title: 'Recommendations', icon: Lightbulb, items: recommendations }
  ].filter(c => c.items.length > 0);

  return (
    <Shell theme={t}>
      <Ambient theme={t} motif={pattern(look.motif, t.primary, 0.13)} preview={preview} />
      {!preview && <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[3px]"><div ref={barRef} className="pp-progress h-full origin-left" style={{ background: `linear-gradient(90deg, ${t.btn[1]}, ${t.accent}, ${t.glow})`, boxShadow: `0 0 12px ${t.accent}`, transform: 'scaleX(0)' }} /></div>}
      <div ref={rootRef} className="pp-go">
        {/* 1. Amuwa branding and the client's business, over the industry's own animated scene */}
        <header className="relative overflow-hidden text-white" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t) }}>
          <Scene theme={t} shade="side" />
          <Wrap className="relative">
            <div className="pp-topbar flex flex-wrap items-center gap-3 py-3 border-b border-white/15">
              <span className="w-10 h-10 rounded-xl bg-white p-1 shrink-0"><img src="/amuwa-logo.png" alt="Amuwa Corporation" width={48} height={48} className="w-full h-full object-contain" /></span>
              <div className="flex-1 min-w-[9rem]"><p className="font-extrabold leading-tight">Amuwa Corporation</p><p className="text-xs opacity-80">We Help The World To Find You</p></div>
              <p className="text-xs opacity-85 text-right">{data.quotationNo}{data.revision > 1 ? ` · rev. ${data.revision}` : ''}{preview ? ' · preview' : ''}{data.quotationDate ? <><br />{day(data.quotationDate)}</> : null}</p>
            </div>
            <div ref={heroRef} className="pp-hero-h pp-depth grid grid-cols-1 md:grid-cols-[1fr_auto] items-center gap-6 pt-8 pb-12 sm:pt-10 sm:pb-16 lg:pt-12">
              <div className="pp-hero max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.24em] opacity-85">A growth plan prepared for</p>
                <h1 className="mt-2 text-[34px] sm:text-[44px] lg:text-[56px] leading-[1.04]" style={{ ...display, ['--pp-shine' as string]: shine[0], ['--pp-shine2' as string]: shine[1] }}><CineTitle text={biz.name} delay={150} /></h1>
                {(biz.category || biz.city) && <div className="mt-3 flex flex-wrap gap-2">
                  {[biz.category, biz.city].filter(Boolean).map((x, i) => <span key={x} className={`${chip} pp-chip pp-glass`} style={{ animationDelay: `${560 + i * 90}ms` }}>{x}</span>)}
                </div>}
                <p className="mt-3 text-[15px] sm:text-base opacity-95 leading-relaxed line-clamp-3">
                  {person ? `${person}, ` : ''}{ins.overview || `${person ? 'here' : 'Here'} is how ${biz.name} can win more customers, answer every enquiry on time and grow with smart automation.`}
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <a href="#solutions" onClick={goTo('solutions')} className="pp-cta inline-flex items-center gap-2 min-h-[48px] px-5 rounded-xl bg-white font-bold shadow-lg" style={{ color: t.primary }}>See your plan <ArrowRight className="pp-head w-4 h-4" aria-hidden="true" /></a>
                  <span className="pp-glass inline-flex items-center gap-1.5 min-h-[48px] px-3 rounded-xl text-sm font-semibold"><Clock3 className="w-4 h-4" aria-hidden="true" /> Valid until {validText}</span>
                </div>
              </div>
              {/* at a glance, on a wide screen: a glass card that floats over the scene (the same facts are in the page below) */}
              <div aria-hidden="true" className="pp-glance hidden md:block w-64 lg:w-72">
                <div className="pp-float pp-glass rounded-3xl p-5 shadow-2xl">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex w-12 h-12 shrink-0 items-center justify-center rounded-2xl bg-white/15"><Icon className="w-6 h-6" strokeWidth={1.5} /></span>
                    <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.2em] opacity-80">Prepared for</p><p className="font-bold leading-tight line-clamp-2">{biz.name}</p></div>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-2">
                    {glance.map(([n, label]) => <div key={label} className="rounded-2xl bg-white/10 px-3 py-2.5"><dd className="text-2xl font-extrabold tabular-nums" style={display}><CountOnce value={n} /></dd><dt className="text-[11px] leading-tight opacity-85">{label}</dt></div>)}
                  </dl>
                  <p className="mt-4 flex items-center gap-1.5 text-xs opacity-85"><Clock3 className="w-3.5 h-3.5" /> Valid until {validText}</p>
                </div>
              </div>
            </div>
          </Wrap>
          <svg aria-hidden="true" viewBox="0 0 1200 60" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -bottom-px block h-5 w-full sm:h-8">
            <path d={EDGES[look.edge].fill} fill={t.background} />
            {EDGES[look.edge].line && <path d={EDGES[look.edge].line} fill="none" stroke={t.accent} strokeWidth="2" vectorEffect="non-scaling-stroke" />}
          </svg>
        </header>

        {/* 1b. Meet Amuwa Corporation: one compact strip, so the client's own research comes quickly */}
        <section id="amuwa" aria-label="Meet Amuwa Corporation" className="py-5 sm:py-6 border-b" style={{ borderColor: `${t.primary}14`, backgroundImage: `linear-gradient(${t.background}, ${t.background}00)` }}>
          <Wrap className="pp-reveal grid grid-cols-1 md:grid-cols-[2fr_3fr] md:items-center gap-3 md:gap-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: ink(t.accent, t.background, t.primary) }}>Meet Amuwa Corporation</p>
              <h2 className="mt-1 text-lg sm:text-xl leading-snug" style={{ color: t.primary, ...display }}>You're in the right place. Let's make your business smarter.</h2>
            </div>
            <ul className="grid grid-cols-3 gap-2 sm:gap-3">
              {[{ icon: Bot, title: 'Automation', body: 'Replies, reminders and follow-ups that run themselves.' },
                { icon: MessageCircle, title: 'Engagement', body: 'Reach customers on the channels they already use.' },
                { icon: TrendingUp, title: 'Digital growth', body: 'Be found online and turn enquiries into sales.' }].map((x, i) => (
                <Reveal tag="li" fx="zoom" delay={i * 90} key={x.title}>
                  <div className={`${cardCls} pp-lift pp-edge h-full p-3 sm:p-4 flex flex-col sm:flex-row items-center sm:items-start gap-2 sm:gap-3 text-center sm:text-left`} style={card}>
                    {tile(x.icon)}
                    <div><p className="text-sm sm:text-base font-bold" style={{ color: t.primary }}>{x.title}</p><p className="hidden sm:block mt-0.5 text-sm" style={{ color: t.muted }}>{x.body}</p></div>
                  </div>
                </Reveal>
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
                <Reveal key={c.title} fx="flip" delay={ci * 90}>
                <Tilt max={6} className={`${cardCls} h-full p-4`} style={card}>
                  <div className="flex items-center gap-2.5">{tile(c.icon)}<h3 className="text-base font-bold" style={{ color: t.primary }}>{c.title}</h3></div>
                  <ul className="mt-3 space-y-2">{c.items.slice(0, 2).map((x, i) => { const p = split(x); return (
                    <li key={i} className="pp-pt flex gap-2.5" style={{ transitionDelay: `${ci * 90 + 320 + i * 140}ms` }}><CheckCircle2 className="w-4 h-4 shrink-0 mt-1" aria-hidden="true" style={{ color: t.accent }} />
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
                </Tilt>
                </Reveal>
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
              <li key={o.key} className="grid grid-cols-[1fr_auto_1.2fr] items-center gap-1.5 sm:gap-3">
                <Reveal fx="left">
                <div className={`${cardCls} p-3 sm:p-4`} style={{ background: t.background, borderColor: `${t.muted}33` }}>
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider" style={{ color: t.muted }}>{o.challenge ? 'Identified problem' : 'Growth opportunity'}</p>
                  {(() => { const c = split(o.challenge || o.benefit || ''); return <p className="mt-1 text-sm sm:text-[15px] font-semibold leading-snug line-clamp-5 break-words">{c.title || c.body}</p>; })()}
                </div>
                </Reveal>
                <Reveal fx="zoom" delay={180} className="flex items-center justify-center">
                  <svg viewBox="0 0 40 24" className="w-8 sm:w-12 h-6 overflow-visible" fill="none" strokeLinecap="round" aria-hidden="true">
                    <path d="M-1 12H33" stroke={t.primary} strokeOpacity=".22" strokeWidth="2" />
                    <path className="pp-beam" d="M-1 12H34" pathLength={1} stroke={t.accent} strokeOpacity=".38" strokeWidth="9" />
                    <path className="pp-beam" d="M-1 12H34" pathLength={1} stroke={t.accent} strokeWidth="3.4" />
                    <g stroke={t.primary} strokeWidth="2.6" strokeLinejoin="round"><path className="pp-chev" d="M22 6l6 6l-6 6" /><path className="pp-chev pp-chev-2" d="M30 5l7 7l-7 7" /></g>
                    <circle className="pp-runner" cx="0" cy="12" r="6.5" fill={t.accent} fillOpacity=".3" style={{ ['--pp-run' as string]: '34px' }} />
                    <circle className="pp-runner" cx="0" cy="12" r="3.2" fill={t.glow} stroke={t.accent} strokeWidth="1.4" style={{ ['--pp-run' as string]: '34px' }} />
                  </svg>
                </Reveal>
                <Reveal fx="flip" delay={280}>
                <Tilt className={`${cardCls} p-3 sm:p-4 flex flex-col`} style={{ ...card, borderTopWidth: 3, borderTopColor: t.accent }}>
                  <i aria-hidden="true" className="pp-hit" />
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider" style={{ color: eyebrow }}>Recommended solution</p>
                  <h4 className="mt-0.5 text-[15px] sm:text-lg font-bold leading-snug" style={{ color: t.primary }}>{o.service}</h4>
                  {o.challenge && o.benefit && <p className="mt-0.5 text-xs sm:text-sm line-clamp-2" style={{ color: t.muted }}>{o.benefit}</p>}
                  {o.price !== null ? (<>
                    <p className="mt-1 text-sm font-bold tabular-nums">{money(o.price)}<span className="font-normal" style={{ color: t.muted }}>{o.plan ? ` · ${o.plan}` : ''}{inv.gstApplicable ? ' + GST' : ''}</span></p>
                    {offer && o.offerEligible && <span className="mt-1 self-start rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: t.accent === t.primary ? t.text : t.primary }}>{offer.pct}% offer applies</span>}
                    <Magnet type="button" disabled={answered} onClick={e => add(o, e)} aria-label={`Add ${o.service}`}
                      className="mt-2 sm:mt-auto inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-xl text-sm font-bold border-2 disabled:opacity-60"
                      style={{ borderColor: t.primary, color: t.primary }}><Plus className="w-4 h-4" aria-hidden="true" /> Add to Cart</Magnet>
                  </>) : o.noProduct ? (
                    <p className="mt-1 text-xs sm:text-sm" style={{ color: t.muted }}>{ba} will advise you on this.</p>
                  ) : (<>
                    <p className="mt-1 text-sm font-semibold" style={{ color: t.muted }}>Price on request{o.plan ? ` · ${o.plan}` : ''}</p>
                    <Magnet type="button" disabled={answered || !onAnswer} onClick={() => askPrice(o)} aria-label={`Request price for ${o.service}`}
                      className="mt-2 sm:mt-auto inline-flex items-center justify-center gap-1 min-h-[44px] px-3 rounded-xl text-sm font-bold border-2 disabled:opacity-60"
                      style={{ borderColor: t.primary, color: t.primary }}>Request Price</Magnet>
                  </>)}
                </Tilt>
                </Reveal>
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
                {(neg?.addons ?? []).map((o, i) => (
                  <li key={`n${i}`} className="flex items-center gap-3 rounded-xl border p-3" style={{ borderColor: `${t.muted}26`, background: t.background }}>
                    <div className="min-w-0 flex-1"><p className="font-semibold text-[15px] leading-snug">{o.service}</p><p className="text-sm" style={{ color: t.muted }}>{[o.plan, money(o.price)].filter(Boolean).join(' · ')}</p></div>
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold shrink-0" style={{ background: `${t.primary}12`, color: t.primary }}><Check className="w-3.5 h-3.5" aria-hidden="true" /> In your revised offer</span>
                  </li>
                ))}
                {added.map(o => (
                  <li key={`o${o.key}`} className="pp-pop pp-added flex items-center gap-3 rounded-xl border-2 p-3" style={{ borderColor: t.primary, background: t.surface }}>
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
                  <p className="text-xs" style={{ color: t.muted }}>{inv.lines.length + added.length + (neg?.addons.length ?? 0)} selected service{inv.lines.length + added.length + (neg?.addons.length ?? 0) === 1 ? '' : 's'} · Before applicable GST</p></div>
                <p className="text-xl font-extrabold tabular-nums" style={{ color: t.primary }} data-testid="quote-pretax"><Roll text={money(inv.total - inv.taxTotal + addNet + (neg?.addons.reduce((x, o) => x + o.price, 0) ?? 0))} /></p>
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
            {data.negotiation && data.negotiation.messages.length > 0 && <ProposalConversation theme={t} negotiation={data.negotiation} ba={ba} money={money} onMessage={onMessage} />}
            {answered ? (
              <div className={`${cardCls} pp-accepted p-6 text-center`} style={card} data-testid="accepted">
                <DrawnCheck color={t.primary} />
                <p className="mt-3 font-semibold" style={{ color: t.primary }}>You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} has been notified and will send your invoice with the payment details.</p>
              </div>
            ) : mode === 'none' ? (
              <>
                {data.response === 'CHANGES_REQUESTED' && !data.negotiation && <p role="status" className="mb-4 text-[15px]" style={{ color: t.muted }}>Negotiation request submitted successfully! Your Business Associate will review your request and get back to you shortly.</p>}
                <div className="relative overflow-hidden mb-3 rounded-2xl p-4 sm:p-5 text-white flex flex-wrap items-center gap-4" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t) }}>
                  <Scene theme={t} shade="even" />
                  <div className="relative flex-1 min-w-[10rem]" style={{ textShadow: '0 1px 12px rgba(0,0,0,.4)' }}><p className="text-sm font-bold">Your personalised quotation</p><p className="mt-1 text-xs font-semibold uppercase tracking-wider opacity-90">Quotation amount</p>
                    <p className="text-[28px] font-extrabold tabular-nums leading-tight"><Roll text={money(neg ? payable : total)} /></p>
                    <p className="text-xs opacity-90">{neg && neg.saving > 0 ? `Negotiated price, was ${money(total)} · ` : offer ? `${offer.pct}% offer until ${untilText} · ` : inv.discountTotal > 0 ? `Includes your discount of ${money(inv.discountTotal)} · ` : ''}Valid until {validText}</p></div>
                  <Magnet type="button" onClick={() => setOfferOpen(true)} className="pp-cta pp-halo inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-xl bg-white font-bold shadow-lg" style={{ color: t.primary }}><Gift className={`w-4 h-4${wrapped ? ' pp-wiggle' : ''}`} aria-hidden="true" /> View Your Offer</Magnet>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button type="button" disabled={!onAnswer} onClick={() => open('accept')} className={`${primaryBtn} pp-fill pp-sheen min-h-[52px] text-base`} style={fill(t)}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> Accept &amp; Proceed to Payment</button>
                  <button type="button" disabled={!onAnswer} onClick={() => open('changes')} className={`${ghostBtn} min-h-[52px] text-base`} style={{ borderColor: t.primary, color: t.primary, background: t.surface }}><Handshake className="w-5 h-5" aria-hidden="true" /> Negotiate quotation</button>
                </div>
              </>
            ) : (
              <form className={`${cardCls} p-5 sm:p-6 space-y-3`} style={card} onSubmit={e => { e.preventDefault(); void submit(); }}>
                <p className="text-lg font-bold" style={{ color: t.primary }}>{mode === 'accept' ? `Accept ${data.quotationNo}` : 'Negotiate your quotation'}</p>
                {mode === 'accept' && <p className="text-3xl font-extrabold tabular-nums" style={{ color: t.primary }}>{money(payable)}{saving > 0 && <span className="ml-2 align-middle text-sm font-semibold" style={{ color: t.muted }}>{neg ? `negotiated price, was ${money(total)}` : `after your ${offer?.pct}% offer`}</span>}</p>}
                {added.length > 0 && <p className="text-sm" style={{ color: t.muted }}>Including the services you added: {added.map(o => o.service).join(', ')}.</p>}
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>Your name (optional)
                  <input className={field} style={fieldStyle} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
                {mode === 'changes' && <p className="text-sm" style={{ color: t.muted }}>{biz.name} · {data.quotationNo} · {inv.gstApplicable ? 'price today, GST included' : 'price today'}: <b style={{ color: t.text }}>{money(payable)}</b>. Your request goes to {ba}.</p>}
                {mode === 'changes' && <label className="block text-sm font-semibold" style={{ color: t.muted }}>The total price you expect, in rupees{inv.gstApplicable ? ' (GST included)' : ''}
                  <input className={field} style={fieldStyle} value={expected} inputMode="numeric" maxLength={14} onChange={e => setExpected(e.target.value)} placeholder="For example 25000" /></label>}
                {/* spam trap: people never see or fill this */}
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'What would you like changed? (optional with a price)'}
                  <textarea className={`${field} min-h-[96px]`} style={fieldStyle} value={note} maxLength={1500} onChange={e => setNote(e.target.value)} /></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={`${primaryBtn} pp-fill`} style={fill(t)}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : 'Submit negotiation request'}</button>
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

      {/* the cart dock: the total and "View Your Offer" stay in reach (a bar on a phone, a floating card on a wide screen); the spacer keeps it off the content */}
      {!preview && !answered && <div className="h-24" aria-hidden="true" />}
      {!preview && !answered && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 lg:bottom-4 lg:px-4">
          <div className="relative pointer-events-auto mx-auto flex items-center gap-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] lg:max-w-xl lg:rounded-2xl lg:border lg:pb-3 lg:shadow-2xl" style={{ background: t.surface, borderColor: `${t.muted}33` }} data-testid="cart-dock">
            {added.length > 0 && <i key={added.length} aria-hidden="true" className="pp-ringhit" />}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-xs" style={{ color: t.muted }}><ShoppingBag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Total{added.length ? <span key={added.length} className="pp-badge inline-block"> · {added.length} added</span> : null}</p>
              <p ref={cartRef} className="text-lg font-extrabold tabular-nums" style={{ color: t.primary }}><Roll text={money(payable)} />{saving > 0 && <span className="ml-1.5 text-xs font-bold" style={{ color: t.muted }}>{neg ? 'negotiated' : `${offer?.pct}% off`}</span>}</p>
            </div>
            <Magnet type="button" onClick={() => setOfferOpen(true)} className="pp-cta pp-halo inline-flex items-center gap-1.5 min-h-[48px] px-5 rounded-xl text-sm font-bold text-white shadow-md" style={fill(t)}><Gift className={`w-4 h-4${wrapped ? ' pp-wiggle' : ''}`} aria-hidden="true" />View Your Offer</Magnet>
          </div>
        </div>
      )}
      {toast && <div className="pointer-events-none fixed inset-x-0 bottom-24 z-30 flex justify-center px-4 lg:bottom-28" role="status" aria-live="polite">
        <p key={toast.id} className="pp-toast inline-flex max-w-full items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-xl" style={fill(t)} data-testid="cart-toast"><Check className="w-4 h-4 shrink-0" aria-hidden="true" /><span className="truncate">{toast.text}</span></p>
      </div>}

      {/* "View Your Offer": the real offer, wrapped until the client opens it; without a live offer, the plain summary (no invented discount or deadline) */}
      {offerOpen && <OfferSheet theme={t} font={display} money={money} quotationNo={data.quotationNo} storeKey={offerKey}
        lines={inv.lines.map(l => ({ name: l.name, plan: l.plan, quantity: l.quantity, net: l.total - l.gst }))}
        added={[...(neg?.addons ?? []).map((o, i) => ({ key: -1 - i, service: o.service, plan: o.plan, price: o.price })), ...added.map(o => ({ key: o.key, service: o.service, plan: o.plan, price: o.price ?? 0 }))]} agreed={!!neg}
        subtotal={inv.subtotal} discountTotal={inv.discountTotal} addNet={addNet + (neg?.addons.reduce((x, o) => x + o.price, 0) ?? 0)} gstText={inv.gstApplicable ? money(gstTotal) : 'Not applicable'} gst={inv.gstApplicable}
        total={total} saving={saving} payable={payable} offer={offer} untilText={untilText} validText={validText} ba={ba} answered={answered} canAnswer={!!onAnswer}
        onClose={closeOffer} onAccept={() => { setOfferOpen(false); open('accept'); }} onNegotiate={() => { setOfferOpen(false); open('changes'); }} onExpire={() => setTick(x => x + 1)} boom={boom} />}
      {/* the confetti (offer opened, proposal accepted) is drawn over everything and takes no clicks */}
      {!preview && <canvas ref={fxRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] h-full w-full" />}
    </Shell>
  );
};

/** A placeholder in the page's own shape while it loads. */
const Skeleton: React.FC = () => (
  <Shell theme={null}>
    <div role="status" aria-label="Loading your proposal" className="animate-pulse motion-reduce:animate-none">
      <div className="h-[420px] sm:h-[480px]" style={{ backgroundColor: '#161922', backgroundImage: 'linear-gradient(115deg, #10131B, #2A3040)' }}><Wrap><div className="pt-28 space-y-4 max-w-xl"><div className="h-3 w-40 rounded bg-white/20" /><div className="h-12 w-4/5 rounded bg-white/20" /><div className="h-4 w-3/5 rounded bg-white/15" /></div></Wrap></div>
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

  // the Business Associate may have answered: read again when the client comes back to the page (not counted as a view)
  const live = !!data && !data.expired;
  const refresh = useCallback(() => publicProposalApi.view(token, true).then(setData, () => undefined), [token]);
  useEffect(() => {
    if (!live || preview) return;
    const on = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [live, preview, refresh]);

  if (error) return <Shell theme={null}><Narrow><div className="rounded-[18px] border border-slate-200 bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">This proposal could not be opened</h1><p className="mt-2 text-[15px] text-slate-600">{error}</p><p className="mt-4 text-sm text-slate-500">Please check the link, or ask your Business Associate to send it again.</p></div></Narrow></Shell>;
  if (!data) return <Skeleton />;
  if (data.expired) {
    const t = dress(data.theme ?? FALLBACK);
    return (
      <Shell theme={t}>
        <div className="text-white" style={{ backgroundColor: t.primary, backgroundImage: `${pattern(lookOf(t).motif)}, linear-gradient(115deg, ${t.deep[0]}, ${t.btn[0]})` }}><Wrap className="py-6 flex items-center gap-3"><span className="w-10 h-10 rounded-lg bg-white p-1"><img src="/amuwa-logo.png" alt="Amuwa Corporation" className="w-full h-full object-contain" /></span><b>Amuwa Corporation</b></Wrap></div>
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
    try {
      const r = await publicProposalApi.respond(token, { version: data.version, kind, name: b.name || undefined, note: b.note || undefined, website: b.website || undefined,
        addons: b.addons.length ? b.addons : undefined, expectedPrice: b.expectedPrice });
      // only the server's saved answer changes the page
      setData({ ...data, response: r.response, respondedAt: r.respondedAt, negotiation: r.negotiation ?? data.negotiation });
    } catch (e) {
      // the price was changed meanwhile: show the current one next to the message
      if (e instanceof Error && /was updated/.test(e.message)) await refresh();
      throw e;
    }
  };
  const message = async (text: string) => { const n = await publicProposalApi.message(token, text); setData(d => (d && !d.expired ? { ...d, negotiation: n } : d)); };
  return <ProposalView data={data} onAnswer={preview ? undefined : answer} onMessage={preview ? undefined : message} preview={preview} />;
};

export default PublicProposalPage;
