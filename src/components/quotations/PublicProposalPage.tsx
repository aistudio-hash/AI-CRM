import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, Building2, CakeSlice, Car, ChevronDown, ConciergeBell, Cpu, Factory, Check, CheckCircle2, Clock3, Dumbbell, Gem, Gift, GraduationCap, Handshake, Lightbulb, ListChecks, Lock, Mail, MessageCircle, Phone, Plus, Shirt, ShoppingBag, Sparkles, Stethoscope, TrendingUp, Trophy, Users, UtensilsCrossed, X } from 'lucide-react';
import type { ProposalOffer, ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';
import { Ambient, CineTitle, DrawnCheck, Magnet, Reveal, Roll, STYLE, Scene, Tilt, Words, deepWash, fill, loadFx, reduced } from './ProposalMotion';
import { ProposalConversation } from './ProposalConversation';
import { OfferSheet } from './ProposalOfferSheet';
import { Emblem } from './ProposalEmblem';
import { dress, pageTheme } from './proposalPalette';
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
  jewellery: { display: '"Cormorant Garamond"', body: 'Manrope', load: 'Cormorant+Garamond:wght@500;600', motif: 'diamond', icon: Gem, weight: 600, skin: 'luxe', r: 10, br: 8, edge: 'notch' },
  fashion: { display: '"Bodoni Moda"', body: 'Manrope', load: 'Bodoni+Moda:opsz,wght@6..96,500;6..96,600', motif: 'lines', icon: Shirt, weight: 500, skin: 'luxe', r: 2, br: 2, edge: 'slant' },
  restaurant: { display: 'Fraunces', body: 'Manrope', load: 'Fraunces:opsz,wght@9..144,500;9..144,600', motif: 'dots', icon: UtensilsCrossed, weight: 500, skin: 'fresh', r: 16, br: 12, edge: 'wave' },
  healthcare: { display: 'Figtree', body: 'Figtree', load: 'Figtree:wght@400;500;600;700', motif: 'plus', icon: Stethoscope, weight: 600, skin: 'fresh', r: 14, br: 12, edge: 'curve' },
  bakery: { display: '"DM Serif Display"', body: 'Manrope', load: 'DM+Serif+Display', motif: 'petal', icon: CakeSlice, weight: 400, skin: 'sweet', r: 18, br: 999, edge: 'scallop' },
  salon: { display: 'Lora', body: 'Manrope', load: 'Lora:wght@500;600', motif: 'petal', icon: Sparkles, weight: 500, skin: 'soft', r: 20, br: 999, edge: 'curve' },
  realestate: { display: '"Playfair Display"', body: 'Manrope', load: 'Playfair+Display:wght@500;600', motif: 'grid', icon: Building2, weight: 500, skin: 'luxe', r: 4, br: 4, edge: 'slant' },
  technology: { display: '"Space Grotesk"', body: 'Manrope', load: 'Space+Grotesk:wght@500;600', motif: 'grid', icon: Cpu, weight: 500, skin: 'tech', r: 10, br: 8, edge: 'trace' },
  manufacturing: { display: 'Archivo', body: 'Manrope', load: 'Archivo:wght@500;600', motif: 'lines', icon: Factory, weight: 600, skin: 'plate', r: 4, br: 4, edge: 'slant' },
  retail: { display: 'Outfit', body: 'Manrope', load: 'Outfit:wght@500;600', motif: 'dots', icon: ShoppingBag, weight: 500, skin: 'fresh', r: 14, br: 999, edge: 'wave' },
  education: { display: '"Source Serif 4"', body: 'Manrope', load: 'Source+Serif+4:opsz,wght@8..60,500;8..60,600', motif: 'grid', icon: GraduationCap, weight: 600, skin: 'fresh', r: 10, br: 8, edge: 'wave' },
  fitness: { display: '"Barlow Semi Condensed"', body: 'Manrope', load: 'Barlow+Semi+Condensed:wght@500;600', motif: 'lines', icon: Dumbbell, weight: 600, skin: 'plate', r: 6, br: 6, edge: 'slant' },
  automobile: { display: 'Sora', body: 'Manrope', load: 'Sora:wght@500;600', motif: 'lines', icon: Car, weight: 500, skin: 'tech', r: 8, br: 6, edge: 'slant' },
  hospitality: { display: 'Marcellus', body: 'Manrope', load: 'Marcellus', motif: 'petal', icon: ConciergeBell, weight: 400, skin: 'luxe', r: 12, br: 999, edge: 'curve' },
  general: { display: 'Manrope', body: 'Manrope', motif: 'grid', icon: Sparkles, weight: 600, skin: 'fresh', r: 14, br: 10, edge: 'wave' }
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

/** The page's type scale: a business name of any length stays between 22 and 32 pixels, a section title between 18 and 22. */
const nameSize = (name: string) => (name.length > 30 ? 'text-[22px] sm:text-[28px]' : 'text-[24px] sm:text-[32px]');
const H2 = 'text-[19px] sm:text-[22px] leading-snug';

/** One part of the page: the industry's mark, a title in the theme's display font and an optional one-line lead. */
const Part: React.FC<{ theme: Dress; id: string; title: string; lead?: string; children: React.ReactNode; tint?: boolean }> = ({ theme: t, id, title, lead, children, tint }) => {
  const look = lookOf(t);
  const Mark = look.icon;
  return (
    <section id={id} aria-label={title} className="scroll-mt-2 py-4 sm:py-6" style={tint ? { backgroundImage: `linear-gradient(${t.accent}00, ${t.accent}10 12%, ${t.accent}10 88%, ${t.accent}00)` } : undefined}>
      <Wrap className="pp-reveal">
        <div className="flex items-start gap-2">
          <Mark className="mt-1 h-[18px] w-[18px] shrink-0 sm:mt-1.5" strokeWidth={1.6} aria-hidden="true" style={{ color: t.accent }} />
          <div className="min-w-0">
            <h2 className={H2} style={{ color: t.primary, fontFamily: stack(look.display, t.font === 'serif'), fontWeight: look.weight }}><Words text={title} delay={60} /></h2>
            {lead && <p className="mt-0.5 max-w-2xl text-[13px] leading-relaxed sm:text-sm" style={{ color: t.muted }}>{lead}</p>}
          </div>
        </div>
        <div className="mt-3">{children}</div>
      </Wrap>
    </section>
  );
};

/** True on a screen wide enough for the research to stand side by side; on a phone it folds. */
const useWide = () => {
  const q = '(min-width: 768px)';
  const [wide, setWide] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setWide(m.matches);
    on(); m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return wide;
};

/** "Service: detail" (how the research drafts a point) as a title and a body. */
const split = (x: string) => { const i = x.indexOf(': '); return i > 0 && i < 80 ? { title: x.slice(0, i), body: x.slice(i + 2) } : { title: '', body: x }; };
/** One research finding: its name and its evidence, on as few lines as it needs. */
const Point: React.FC<{ x: string; t: Dress; evidence: (x: string) => React.ReactNode; clamp?: boolean; delay?: number }> = ({ x, t, evidence, clamp, delay }) => { const p = split(x); return (
  <li className={`text-[13px] leading-snug${delay === undefined ? '' : ' pp-pt'}`} style={delay === undefined ? undefined : { transitionDelay: `${delay}ms` }}>
    {p.title && <p className="font-semibold" style={{ color: t.text }}>{p.title}</p>}
    <p className={clamp ? 'line-clamp-3' : ''} title={clamp ? p.body : undefined} style={{ color: t.muted }}>{evidence(p.body)}</p>
  </li>); };
const NUMBER = /(₹?\d[\d,.]*\+?%?(?:\s(?:reviews|followers|stars?|years?))?)/;

/** One row of "Your challenges. Our solutions.": a research challenge (may be empty) and the Amuwa service for it. */
interface Row { key: number; challenge: string; service: string; benefit: string | null; plan: string | null; price: number | null; gstRate: number | null; included: boolean; noProduct?: boolean; offerEligible?: boolean }

export type ProposalAnswer = (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', b: { name: string; note: string; website: string; addons: number[]; expectedPrice?: number }) => Promise<void>;

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons, no fixed cart bar there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: ProposalAnswer; onMessage?: (text: string) => Promise<void>; preview?: boolean }> = ({ data, onAnswer, onMessage, preview }) => {
  const t = dress(pageTheme(data.theme ?? FALLBACK, data.business));
  const look = lookOf(t);
  const ins = data.insights ?? {};
  const inv = data.investment;
  const a = data.associate;
  const ba = a?.name ?? 'your Business Associate';
  const phone = a?.phone ? a.phone.replace(/\D/g, '').slice(-10) : '';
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

  const field = 'mt-1 w-full rounded-xl border px-3 py-2.5 text-base sm:text-[15px] focus:outline-none focus:ring-2';
  const fieldStyle = { borderColor: `${t.muted}55`, background: t.surface, color: t.text };
  const cardCls = 'pp-card rounded-[14px] border';
  const card = { background: t.surface, borderColor: `${t.primary}1a` };
  const primaryBtn = 'inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl text-[15px] font-semibold text-white transition-transform hover:-translate-y-0.5 motion-reduce:transform-none disabled:opacity-60 disabled:hover:translate-y-0';
  const ghostBtn = 'inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl text-[15px] font-semibold border transition-colors disabled:opacity-60';
  const contact = 'inline-flex min-h-[44px] flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-1.5 text-[13px] font-semibold';
  const gstTotal = inv.taxTotal + addTax + (neg ? neg.addons.reduce((x, o) => x + o.gst, 0) : 0);
  const validText = day(data.validUntil ?? data.expiresAt);
  /** Research evidence with its numbers in bold ("222 Google reviews"). */
  const evidence = (x: string) => x.split(NUMBER).map((p, i) => (i % 2 ? <b key={i} className="pp-num font-semibold" style={{ color: t.text }}>{p}</b> : p));

  const count = inv.lines.length + added.length + (neg?.addons.length ?? 0);
  // the right half of the receipt: how the lines become the amount
  const Summary = (
    <div className="flex flex-col justify-center p-3.5 sm:p-4" data-testid="quote-summary">
      <dl className="space-y-1 text-[13px]">
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Subtotal</dt><dd className="tabular-nums">{money(inv.subtotal)}</dd></div>
        {inv.discountTotal > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Discounts</dt><dd className="tabular-nums">- {money(inv.discountTotal)}</dd></div>}
        {neg && neg.addons.length > 0 && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Services in the revised offer ({neg.addons.length})</dt><dd className="tabular-nums">{money(neg.addons.reduce((x, o) => x + o.price, 0))}</dd></div>}
        {added.length > 0 && <div className="pp-row flex justify-between gap-3"><dt style={{ color: t.muted }}>Added by you ({added.length})</dt><dd className="tabular-nums">{money(addNet)}</dd></div>}
        <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>GST</dt><dd className="tabular-nums">{inv.gstApplicable ? money(gstTotal) : 'Not applicable'}</dd></div>
        {neg && neg.saving > 0 && <div className="flex justify-between gap-3 font-semibold" style={{ color: t.primary }}><dt>Negotiated discount{inv.gstApplicable ? ' incl. GST' : ''}</dt><dd className="tabular-nums">- {money(neg.saving)}</dd></div>}
      </dl>
      <div className="pp-panel mt-2.5 rounded-xl px-3.5 py-2.5 text-white" style={{ ...fill(t), backgroundImage: `${pattern(look.motif)}, ${fill(t).backgroundImage}`, backgroundSize: '32px 32px, 220% 100%' }}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-[13px] font-medium opacity-90">Final quotation value</p>
          <p className="text-[20px] font-semibold tabular-nums" data-testid="quote-total"><Roll text={money(neg ? payable : total)} /></p>
        </div>
        {neg && neg.saving > 0 && <p className="text-[13px] font-medium opacity-95">Your negotiated price, was {money(total)}</p>}
        {!neg && saving > 0 && <p className="text-[13px] font-medium opacity-95">With your {offer?.pct}% offer you pay {money(payable)}</p>}
      </div>
      <p className="sr-only" aria-live="polite">Final quotation value {money(neg ? payable : total)}</p>
    </div>
  );

  const shine = shineOf(t);
  // what the page holds, in one line under the introduction: only facts the page itself shows
  const insightCount = strengths.length + growth.length + competitors.length + recommendations.length;
  const fits = addable.length + unpriced.length;
  const facts = [insightCount > 0 ? `${insightCount} research insight${insightCount === 1 ? '' : 's'}` : '', fits > 0 ? `${fits} recommended service${fits === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const researchCards = [
    { title: 'Strengths', icon: Trophy, items: strengths },
    { title: 'Growth opportunities', icon: TrendingUp, items: growth.length ? growth : found },
    { title: 'Competitor insights', icon: Users, items: competitors },
    { title: 'Recommendations', icon: Lightbulb, items: recommendations }
  ].filter(c => c.items.length > 0);
  const wide = useWide();
  const [openCard, setOpenCard] = useState(0);

  return (
    <Shell theme={t}>
      <Ambient theme={t} motif={pattern(look.motif, t.primary, 0.13)} preview={preview} />
      {!preview && <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[3px]"><div ref={barRef} className="pp-progress h-full origin-left" style={{ background: `linear-gradient(90deg, ${t.btn[1]}, ${t.accent}, ${t.glow})`, boxShadow: `0 0 12px ${t.accent}`, transform: 'scaleX(0)' }} /></div>}
      <div ref={rootRef} className="pp-go">
        {/* 1. Amuwa branding and the client's business, over the industry's own animated scene */}
        <header className="relative overflow-hidden text-white" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t) }}>
          <Scene theme={t} shade="side" />
          <Wrap className="relative">
            <div className="pp-topbar flex items-center gap-2.5 border-b border-white/15 py-2">
              <span className="h-8 w-8 shrink-0 rounded-lg bg-white p-1"><img src="/amuwa-logo.png" alt="Amuwa Corporation" width={32} height={32} className="h-full w-full object-contain" /></span>
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold leading-tight">Amuwa Corporation</p><p className="text-[10px] leading-tight opacity-80 min-[375px]:text-[11px]">We Help The World To Find You</p></div>
              <p className="shrink-0 text-right text-[11px] leading-tight opacity-85">{data.quotationNo}{data.revision > 1 ? ` · rev. ${data.revision}` : ''}{preview ? ' · preview' : ''}{data.quotationDate ? <><br />{day(data.quotationDate)}</> : null}</p>
            </div>
            <div ref={heroRef} className="pp-depth relative flex items-center gap-8 pb-6 pt-3 sm:pb-9 sm:pt-5">
              <div className="pp-hero min-w-0 flex-1 md:max-w-[42rem]">
                <p className="text-[13px] opacity-85">{person ? `${person}, a growth plan prepared for` : 'A growth plan prepared for'}</p>
                <h1 className={`mt-0.5 ${nameSize(biz.name)} leading-[1.15]`} style={{ ...display, ['--pp-shine' as string]: shine[0], ['--pp-shine2' as string]: shine[1] }}><CineTitle text={biz.name} delay={120} /></h1>
                <p className="mt-1 text-sm leading-snug opacity-95 line-clamp-3 sm:mt-1.5 sm:text-[15px] sm:leading-relaxed">
                  {ins.overview || `How ${biz.name} can win more customers, answer every enquiry on time and grow with smart automation.`}
                </p>
                <p className="mt-1 pr-24 text-[13px] leading-snug opacity-85 sm:mt-1.5 md:pr-0">{facts ? `${facts}. ` : ''}Valid until {validText}.</p>
                <div className="mt-2.5 sm:mt-3"><a href="#solutions" onClick={goTo('solutions')} className="pp-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold" style={{ color: t.primary }}>See your plan <ArrowRight className="pp-head h-4 w-4" aria-hidden="true" /></a></div>
              </div>
              {/* the trade's own emblem, drawing itself: beside the words on a wide screen, in the free corner by the button on a phone */}
              <Emblem theme={t} className="pp-emblem absolute bottom-4 right-0 h-[88px] w-[88px] md:static md:ml-auto md:mr-6 md:h-[176px] md:w-[176px] md:shrink-0" />
            </div>
          </Wrap>
          <svg aria-hidden="true" viewBox="0 0 1200 60" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -bottom-px block h-4 w-full sm:h-6">
            <path d={EDGES[look.edge].fill} fill={t.background} />
            {EDGES[look.edge].line && <path d={EDGES[look.edge].line} fill="none" stroke={t.accent} strokeWidth="2" vectorEffect="non-scaling-stroke" />}
          </svg>
        </header>

        {/* 1b. Amuwa in one breath, so the client's own research comes quickly */}
        <section id="amuwa" aria-label="Meet Amuwa Corporation" className="py-3 sm:py-4">
          <Wrap className="pp-reveal flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between md:gap-8">
            <h2 className="text-[17px] leading-snug sm:text-[18px] md:max-w-[22rem]" style={{ color: t.primary, ...display }}>You're in the right place. Let's make your business smarter.</h2>
            <ul className="flex flex-wrap justify-between gap-x-2 gap-y-1 md:flex-nowrap md:gap-7">
              {[{ icon: Bot, title: 'Automation', body: 'Replies and reminders that run themselves' },
                { icon: MessageCircle, title: 'Engagement', body: 'Reach customers where they already are' },
                { icon: TrendingUp, title: 'Digital growth', body: 'Be found online and sell more' }].map((x, i) => (
                <Reveal tag="li" fx="zoom" delay={i * 90} key={x.title} className="flex items-center gap-1 min-[375px]:gap-1.5 md:items-start md:gap-2">
                  <x.icon className="h-3.5 w-3.5 shrink-0 min-[375px]:h-4 min-[375px]:w-4 md:mt-0.5" strokeWidth={1.7} aria-hidden="true" style={{ color: t.accent }} />
                  <div className="min-w-0"><p className="whitespace-nowrap text-[11px] font-semibold leading-tight min-[375px]:text-[13px]" style={{ color: t.primary }}>{x.title}</p><p className="mt-0.5 hidden max-w-[11rem] text-[13px] leading-snug lg:block" style={{ color: t.muted }}>{x.body}</p></div>
                </Reveal>
              ))}
            </ul>
          </Wrap>
        </section>

        {/* 3. The research: only what it verified; a card only when the research supports it */}
        <Part theme={t} id="research" title={`What we found about ${biz.name}`} tint
          lead={hasResearch ? 'From the research we ran on your business online.' : undefined}>
          {hasResearch ? (<>
            {ins.overview && researchCards.length === 0 && <p className="text-sm leading-relaxed" style={{ color: t.text }} data-testid="research-overview">{ins.overview}</p>}
            {wide ? <div className={`grid gap-3 ${['', '', 'md:grid-cols-2', 'md:grid-cols-3', 'md:grid-cols-2 lg:grid-cols-4'][researchCards.length]}`}>
              {researchCards.map((c, ci) => (
                <Reveal key={c.title} fx="flip" delay={ci * 90}>
                <Tilt max={5} className={`${cardCls} h-full p-3.5`} style={card}>
                  <div className="pp-tile flex items-center gap-2"><c.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} aria-hidden="true" style={{ color: t.accent }} /><h3 className="text-[15px] font-semibold leading-tight" style={{ color: t.primary }}>{c.title}</h3></div>
                  <ul className="mt-2 space-y-1.5">{c.items.slice(0, 2).map((x, i) => <Point key={i} x={x} t={t} evidence={evidence} clamp delay={ci * 90 + 320 + i * 140} />)}</ul>
                  {c.items.length > 2 && <details className="group mt-1">
                    <summary className="inline-flex min-h-[32px] cursor-pointer list-none items-center gap-1 text-[13px] font-semibold" style={{ color: t.primary }}><span className="group-open:hidden">Show {c.items.length - 2} more</span><span className="hidden group-open:inline">Show less</span><ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
                    <ul className="mt-1 space-y-1.5">{c.items.slice(2, 6).map((x, i) => <Point key={i} x={x} t={t} evidence={evidence} />)}</ul>
                  </details>}
                </Tilt>
                </Reveal>
              ))}
            </div> : researchCards.length > 0 && <Reveal fx="up" className={`${cardCls} overflow-hidden`} style={card}>
              {/* a phone: one card, a line for each kind of finding with its first fact in view; a tap opens it, the others fold */}
              {researchCards.map((c, ci) => { const on = openCard === ci; const first = split(c.items[0]); return (
                <div key={c.title} className={ci ? 'border-t' : ''} style={{ borderColor: `${t.muted}26` }}>
                  <h3><button type="button" aria-expanded={on} aria-controls={`pp-find-${ci}`} onClick={() => setOpenCard(on ? -1 : ci)} className="flex min-h-[48px] w-full items-center gap-2.5 px-3.5 py-2 text-left">
                    <c.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} aria-hidden="true" style={{ color: t.accent }} />
                    <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold leading-tight" style={{ color: t.primary }}>{c.title}</span>
                      {!on && <span className="block truncate text-[13px] font-normal leading-snug" style={{ color: t.muted }}>{first.title || first.body}{c.items.length > 1 ? `, and ${c.items.length - 1} more` : ''}</span>}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-300 ${on ? 'rotate-180' : ''}`} aria-hidden="true" style={{ color: t.muted }} />
                  </button></h3>
                  <div id={`pp-find-${ci}`} className={`pp-fold${on ? ' pp-fold-on' : ''}`}><div><ul className="space-y-1.5 px-3.5 pb-3">{c.items.slice(0, 6).map((x, i) => <Point key={i} x={x} t={t} evidence={evidence} />)}</ul></div></div>
                </div>); })}
            </Reveal>}
          </>) : <p className={`${cardCls} p-3.5 text-sm`} style={{ ...card, color: t.muted }}>Your detailed business review is being prepared. {a?.name ?? 'Your Business Associate'} will walk you through it on your next call.</p>}
          {/* the centrepiece: each research challenge, an arrow, and the Amuwa solution (included, or an approved package to add) */}
          <div id="solutions" className="scroll-mt-2 mt-5">
            <h3 className="text-[17px] sm:text-[19px]" style={{ color: t.primary, ...display }}>Business problems. Our solutions.</h3>
            <p className="mt-0.5 mb-3 text-[13px] leading-relaxed sm:text-sm" style={{ color: t.muted }}>
              {(addable.length || askable) && !offers.some(o => o.challenge) ? `Suggested growth opportunities for a business like yours, outside your quotation.${addable.length ? ' Add one and it moves into your quotation.' : ` Use Request Price and ${ba} will send you the price.`}`
                : addable.length ? 'New Amuwa services, outside your quotation, for what we found. Add one and it moves into your quotation.'
                : askable ? `We found Amuwa services for these problems. Use Request Price and ${ba} will send you the price.`
                : unpriced.length ? `These problems have no matching Amuwa product yet. ${ba} will talk them through with you.`
                : hasResearch ? 'We found no additional services you need beyond your quotation. Your quotation is below.'
                : 'Your business research is not completed yet. Your quotation and its services are below.'}</p>
          {(available.length > 0 || unpriced.length > 0) && <ul className="space-y-3 md:space-y-2" data-testid="recommendations">
            {[...available, ...unpriced].map((o, i) => { const c = split(o.challenge || o.benefit || ''); return (
              <li key={o.key} className="pp-pair grid grid-cols-[14px_minmax(0,1fr)] items-stretch gap-x-2.5 md:grid-cols-[minmax(0,4fr)_72px_minmax(0,7fr)] md:items-center md:gap-x-3">
                {/* what joins the problem to its solution: a rail down the left of a phone, a line across a wide screen, one light travelling along it */}
                <span aria-hidden="true" className="pp-rail row-span-2 md:hidden"><i style={{ animationDelay: `${i * 380}ms` }} /></span>
                <Reveal fx="left" className="pb-1.5 md:pb-0">
                  <p className="text-xs" style={{ color: t.muted }}>{o.challenge ? 'Identified problem' : 'Growth opportunity'}</p>
                  <p className="text-sm font-medium leading-snug break-words line-clamp-4">{c.title || c.body}</p>
                </Reveal>
                <Reveal fx="zoom" delay={160} className="hidden md:block">
                  <svg viewBox="0 0 72 24" className="block h-6 w-full overflow-visible" fill="none" strokeLinecap="round" aria-hidden="true">
                    <circle cx="4" cy="12" r="3" fill={t.muted} fillOpacity=".5" />
                    <path d="M10 12H62" stroke={t.primary} strokeOpacity=".2" strokeWidth="1.5" />
                    <path className="pp-beam" d="M10 12H62" pathLength={1} stroke={t.accent} strokeWidth="2.4" style={{ animationDelay: `${i * 380}ms` }} />
                    <path d="M58 7l6 5l-6 5" stroke={t.accent} strokeWidth="1.8" strokeLinejoin="round" />
                  </svg>
                </Reveal>
                <Reveal fx="flip" delay={240} className="col-start-2 md:col-start-auto">
                <Tilt max={4} className={`${cardCls} flex items-center gap-3 p-3 md:px-4 md:py-2.5`} style={card}>
                  <div className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-4">
                    <div className="min-w-0 lg:flex-1">
                      <h4 className="text-[15px] font-semibold leading-snug" style={{ color: t.primary }}>{o.service}</h4>
                      {o.challenge && o.benefit && <p className="text-[13px] leading-snug line-clamp-3 lg:line-clamp-2" style={{ color: t.muted }}>{o.benefit}</p>}
                    </div>
                    {o.price !== null ? <div className="mt-1 flex flex-wrap items-baseline gap-x-2 lg:mt-0 lg:block lg:shrink-0 lg:text-right">
                      <p className="text-sm font-semibold tabular-nums">{money(o.price)}<span className="text-xs font-normal" style={{ color: t.muted }}>{inv.gstApplicable ? ' + GST' : ''}{o.plan ? `, ${o.plan.toLowerCase()}` : ''}</span></p>
                      {offer && o.offerEligible && <p className="text-xs font-semibold" style={{ color: ink(t.accent, t.surface, t.primary) }}>{offer.pct}% offer applies</p>}
                    </div> : <p className="mt-1 text-[13px] font-medium lg:mt-0 lg:shrink-0" style={{ color: t.muted }}>{o.noProduct ? `${ba} will advise you on this.` : `Price on request${o.plan ? `, ${o.plan.toLowerCase()}` : ''}`}</p>}
                  </div>
                  {o.price !== null ? <Magnet type="button" disabled={answered} onClick={e => add(o, e)} aria-label={`Add ${o.service}`}
                    className="pp-add inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border px-3 text-[13px] font-semibold disabled:opacity-60" style={{ borderColor: t.primary, color: t.primary }}><Plus className="h-4 w-4" aria-hidden="true" /> Add to Cart</Magnet>
                    : !o.noProduct && <Magnet type="button" disabled={answered || !onAnswer} onClick={() => askPrice(o)} aria-label={`Request price for ${o.service}`}
                    className="pp-add inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border px-3 text-[13px] font-semibold disabled:opacity-60" style={{ borderColor: t.primary, color: t.primary }}>Request Price</Magnet>}
                </Tilt>
                </Reveal>
              </li>); })}
          </ul>}
          {addable.length > 0 && available.length === 0 && <p className={`${cardCls} px-3.5 py-2.5 text-sm`} style={{ ...card, color: t.muted }}>Every recommended service is in your quotation now. Review it below.</p>}
          {(ins.requirements ?? []).length > 0 && (
            <div className={`${cardCls} mt-3 p-3.5`} style={card}>
              <p className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: t.primary }}><ListChecks className="w-5 h-5" aria-hidden="true" style={{ color: t.accent }} /> What you told us you need</p>
              <ul className="mt-1.5 space-y-0.5 text-sm list-disc pl-5" style={{ color: t.muted }}>{ins.requirements!.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          </div>
        </Part>


        {/* 5 and 6. The interactive price: the Business Associate's lines are fixed ("Included"); each extra service the database recommends
            (research, companions of quoted services, the industry; priced from the catalogue) is added with + and the total updates */}
        <Part theme={t} id="pricing" title="Your Final Quotation"
          lead={addable.length && !answered ? 'Your original quotation, plus each service you add above. The total updates instantly.' : 'Your quoted services and the final price.'}>
          <div className={`${cardCls} grid grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_21rem]`} style={card}>
            <div className="border-b p-3.5 sm:p-4 lg:border-b-0 lg:border-r" style={{ borderColor: `${t.muted}26` }} data-testid="quote-cart">
              <ul className="-mt-1.5 divide-y" style={{ borderColor: `${t.muted}26` }}>
                {inv.lines.map((l, i) => (
                  <li key={`l${i}`} className="flex items-start justify-between gap-3 py-2" style={{ borderColor: `${t.muted}26` }}>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold leading-snug">{l.name}</p>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-xs" style={{ color: t.muted }}>{[l.plan, l.quantity > 1 ? `Qty ${l.quantity}` : ''].filter(Boolean).join(', ')}<span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden="true" />Original quotation item</span></p>
                      {l.discount > 0 && <p className="text-xs font-semibold" style={{ color: ink(t.accent, t.surface, t.primary) }}>{l.discountPct}% off: you save {money(l.discount)}</p>}
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums">{money(l.total - l.gst)}</p>
                  </li>
                ))}
                {(neg?.addons ?? []).map((o, i) => (
                  <li key={`n${i}`} className="flex items-start justify-between gap-3 py-2" style={{ borderColor: `${t.muted}26` }}>
                    <div className="min-w-0"><p className="text-sm font-semibold leading-snug">{o.service}</p><p className="flex flex-wrap items-center gap-x-1.5 text-xs" style={{ color: t.muted }}>{o.plan}<span className="inline-flex items-center gap-1"><Check className="h-3 w-3" aria-hidden="true" />In your revised offer</span></p></div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums">{money(o.price)}</p>
                  </li>
                ))}
                {added.map(o => (
                  <li key={`o${o.key}`} className="pp-landed pp-added flex items-center justify-between gap-2 py-1.5" style={{ borderColor: `${t.muted}26` }}>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold leading-snug" style={{ color: t.primary }}>{o.service}</p>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-xs" style={{ color: t.muted }}>{o.plan}<span className="inline-flex items-center gap-1 font-semibold" style={{ color: t.primary }}><Check className="h-3 w-3" aria-hidden="true" />Added by you</span></p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums">{money(o.price ?? 0)}</p>
                    {!answered && <button type="button" onClick={() => toggle(o.key)} aria-label={`Remove ${o.service}`} className="-mr-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ color: t.muted }}><X className="h-4 w-4" aria-hidden="true" /></button>}
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between gap-3 border-t pt-2" style={{ borderColor: `${t.muted}40` }}>
                <p className="text-[13px]" style={{ color: t.muted }}>{count} selected service{count === 1 ? '' : 's'}, before GST</p>
                <p className="text-[15px] font-semibold tabular-nums" style={{ color: t.primary }} data-testid="quote-pretax"><Roll text={money(inv.total - inv.taxTotal + addNet + (neg?.addons.reduce((x, o) => x + o.price, 0) ?? 0))} /></p>
              </div>
              <div className="mt-2 space-y-0.5 text-xs leading-relaxed" style={{ color: t.muted }}>
                {data.paymentTerms && <p><b className="font-semibold" style={{ color: t.text }}>Payment terms:</b> {data.paymentTerms}</p>}
                {data.timeline && <p><b className="font-semibold" style={{ color: t.text }}>Timeline:</b> {data.timeline}</p>}
                <p>Prices are fixed. Want a different price? Use Negotiate below and {ba} will get back to you.</p>
              </div>
            </div>
            {Summary}
          </div>
          <TrustedBrands theme={t} heading={display} />
          <Reviews theme={t} />
        </Part>


        {/* 8. Customer reviews: none are approved yet (no testimonials or photo permissions in the data), so the section is not shown */}

        {/* 4. The final offer (a checkout-style sheet), then accept or negotiate */}
        <Part theme={t} id="answer" title={answered ? 'Thank you for choosing Amuwa' : 'Your smarter business starts here'} tint>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="min-w-0">
            {data.negotiation && data.negotiation.messages.length > 0 && <ProposalConversation theme={t} negotiation={data.negotiation} ba={ba} money={money} onMessage={onMessage} />}
            {answered ? (
              <div className={`${cardCls} pp-accepted p-5 text-center`} style={card} data-testid="accepted">
                <DrawnCheck color={t.primary} />
                <p className="mt-2 text-[15px] font-semibold" style={{ color: t.primary }}>You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} has been notified and will send your invoice with the payment details.</p>
              </div>
            ) : mode === 'none' ? (
              <>
                {data.response === 'CHANGES_REQUESTED' && !data.negotiation && <p role="status" className="mb-3 text-sm" style={{ color: t.muted }}>Negotiation request submitted successfully! Your Business Associate will review your request and get back to you shortly.</p>}
                <div className="pp-card relative mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 overflow-hidden rounded-[14px] px-4 py-3 text-white" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t) }}>
                  <Scene theme={t} shade="even" />
                  <div className="relative flex-1 basis-36" style={{ textShadow: '0 1px 12px rgba(0,0,0,.4)' }}><p className="text-[13px] opacity-90">Your personalised quotation</p>
                    <p className="text-[22px] font-semibold leading-tight tabular-nums"><Roll text={money(neg ? payable : total)} /></p>
                    {(neg && neg.saving > 0) || offer || inv.discountTotal > 0 ? <p className="text-xs opacity-90">{neg && neg.saving > 0 ? `Negotiated price, was ${money(total)}` : offer ? `${offer.pct}% offer until ${untilText}` : `Includes your discount of ${money(inv.discountTotal)}`}</p> : null}</div>
                  <Magnet type="button" onClick={() => setOfferOpen(true)} className="pp-cta relative inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-sm font-semibold" style={{ color: t.primary }}><Gift className={`h-4 w-4${wrapped ? ' pp-wiggle' : ''}`} aria-hidden="true" /> View Your Offer</Magnet>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button type="button" disabled={!onAnswer} onClick={() => open('accept')} className={`${primaryBtn} pp-fill`} style={fill(t)}><CheckCircle2 className="h-[18px] w-[18px]" aria-hidden="true" /> Accept &amp; Proceed to Payment</button>
                  <button type="button" disabled={!onAnswer} onClick={() => open('changes')} className={ghostBtn} style={{ borderColor: t.primary, color: t.primary, background: t.surface }}><Handshake className="h-[18px] w-[18px]" aria-hidden="true" /> Negotiate quotation</button>
                </div>
              </>
            ) : (
              <form className={`${cardCls} p-4 space-y-2.5`} style={card} onSubmit={e => { e.preventDefault(); void submit(); }}>
                <p className="text-[17px] font-semibold" style={{ color: t.primary }}>{mode === 'accept' ? `Accept ${data.quotationNo}` : 'Negotiate your quotation'}</p>
                {mode === 'accept' && <p className="text-[24px] font-semibold tabular-nums" style={{ color: t.primary }}>{money(payable)}{saving > 0 && <span className="ml-2 align-middle text-sm font-semibold" style={{ color: t.muted }}>{neg ? `negotiated price, was ${money(total)}` : `after your ${offer?.pct}% offer`}</span>}</p>}
                {added.length > 0 && <p className="text-sm" style={{ color: t.muted }}>Including the services you added: {added.map(o => o.service).join(', ')}.</p>}
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>Your name (optional)
                  <input className={field} style={fieldStyle} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
                {mode === 'changes' && <p className="text-sm" style={{ color: t.muted }}>{biz.name} · {data.quotationNo} · {inv.gstApplicable ? 'price today, GST included' : 'price today'}: <b style={{ color: t.text }}>{money(payable)}</b>. Your request goes to {ba}.</p>}
                {mode === 'changes' && <label className="block text-sm font-semibold" style={{ color: t.muted }}>The total price you expect, in rupees{inv.gstApplicable ? ' (GST included)' : ''}
                  <input className={field} style={fieldStyle} value={expected} inputMode="numeric" maxLength={14} onChange={e => setExpected(e.target.value)} placeholder="For example 25000" /></label>}
                {/* spam trap: people never see or fill this */}
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
                <label className="block text-sm font-semibold" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'What would you like changed? (optional with a price)'}
                  <textarea className={`${field} min-h-[76px]`} style={fieldStyle} value={note} maxLength={1500} onChange={e => setNote(e.target.value)} /></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={`${primaryBtn} pp-fill`} style={fill(t)}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : 'Submit negotiation request'}</button>
                  <button type="button" disabled={busy} onClick={() => { setMode('none'); setError(null); }} className="min-h-[48px] px-4 rounded-xl font-semibold" style={{ color: t.muted }}>Cancel</button>
                </div>
                {mode === 'accept' && <p className="text-sm" style={{ color: t.muted }}>Accepting confirms this quotation; payment is arranged separately with our accounts team.</p>}
              </form>
            )}
            </div>
            {a && (a.name || phone || a.email) && (
              <div className={`${cardCls} p-3.5`} style={card}>
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white" style={fill(t)}>{ba.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}</span>
                  <div className="min-w-0"><p className="text-[13px]" style={{ color: t.muted }}>Questions? Talk to</p><p className="text-[15px] font-semibold leading-tight">{ba}</p>{phone && <p className="text-[13px]" style={{ color: t.muted }}>+91 {phone}</p>}</div>
                </div>
                <div className="mt-3 flex gap-2">
                  {phone && <a className={contact} style={{ borderColor: `${t.primary}40`, color: t.primary }} href={`https://wa.me/91${phone}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp</a>}
                  {phone && <a className={contact} style={{ borderColor: `${t.primary}40`, color: t.primary }} href={`tel:+91${phone}`}><Phone className="h-4 w-4" aria-hidden="true" /> Call</a>}
                  {a.email && <a className={contact} style={{ borderColor: `${t.primary}40`, color: t.primary }} href={`mailto:${a.email}`}><Mail className="h-4 w-4" aria-hidden="true" /> E-mail</a>}
                </div>
              </div>
            )}
          </div>
        </Part>
        <footer className="flex items-center justify-center gap-2 px-4 py-3 text-xs" style={{ color: t.muted }}>
          <img src="/amuwa-logo.png" alt="" width={18} height={18} className="h-[18px] w-[18px] shrink-0 object-contain" /> Prepared by Amuwa Corporation
        </footer>
      </div>

      {/* the cart dock: the total and "View Your Offer" stay in reach (a bar on a phone, a floating card on a wide screen); the spacer keeps it off the content */}
      {!preview && !answered && <div className="h-[calc(5.5rem+env(safe-area-inset-bottom))] min-[375px]:h-[calc(4.25rem+env(safe-area-inset-bottom))] lg:h-24" aria-hidden="true" />}
      {!preview && !answered && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 lg:bottom-4 lg:px-4">
          <div className="relative pointer-events-auto mx-auto flex items-center gap-2 border-t px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:max-w-md lg:rounded-2xl lg:border lg:pb-2 lg:shadow-xl" style={{ background: t.surface, borderColor: `${t.muted}33` }} data-testid="cart-dock">
            {added.length > 0 && <i key={added.length} aria-hidden="true" className="pp-ringhit" />}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-xs" style={{ color: t.muted }}><ShoppingBag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Total{added.length ? <span key={added.length} className="pp-badge inline-block"> · {added.length} added</span> : null}</p>
              <p ref={cartRef} className="text-base min-[375px]:text-[17px] font-semibold leading-tight tabular-nums" style={{ color: t.primary }}><Roll text={money(payable)} />{saving > 0 && <span className="ml-1 whitespace-nowrap text-xs font-medium min-[375px]:ml-1.5" style={{ color: t.muted }}>{neg ? 'negotiated' : `${offer?.pct}% off`}</span>}</p>
            </div>
            <Magnet type="button" onClick={() => setOfferOpen(true)} className="pp-cta inline-flex items-center gap-1.5 min-h-[44px] shrink-0 whitespace-nowrap px-3 min-[375px]:px-4 rounded-xl text-sm font-semibold text-white" style={fill(t)}><Gift className={`w-4 h-4${wrapped ? ' pp-wiggle' : ''}`} aria-hidden="true" />View Your Offer</Magnet>
          </div>
        </div>
      )}
      {toast && <div className="pointer-events-none fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 lg:bottom-24" role="status" aria-live="polite">
        <p key={toast.id} className="pp-toast inline-flex max-w-full items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold text-white shadow-lg" style={fill(t)} data-testid="cart-toast"><Check className="w-4 h-4 shrink-0" aria-hidden="true" /><span className="truncate">{toast.text}</span></p>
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
    const t = dress(pageTheme(data.theme ?? FALLBACK, data.business));
    return (
      <Shell theme={t}>
        <div className="text-white" style={{ backgroundColor: t.primary, backgroundImage: `${pattern(lookOf(t).motif)}, linear-gradient(115deg, ${t.deep[0]}, ${t.btn[0]})` }}><Wrap className="py-6 flex items-center gap-3"><span className="w-10 h-10 rounded-lg bg-white p-1"><img src="/amuwa-logo.png" alt="Amuwa Corporation" className="w-full h-full object-contain" /></span><b>Amuwa Corporation</b></Wrap></div>
        <Narrow>
          <div className="rounded-[14px] border p-6 text-center" style={{ background: t.surface, borderColor: `${t.primary}1a` }}>
            <Clock3 className="w-9 h-9 mx-auto" aria-hidden="true" style={{ color: t.primary }} />
            <h1 className="mt-3 text-[22px] font-semibold" style={{ color: t.primary, fontFamily: stack(lookOf(t).display, t.font === 'serif') }}>This proposal{data.business ? ` for ${data.business.name}` : ''} has expired</h1>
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
