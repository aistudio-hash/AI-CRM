import React, { useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Boxes, CalendarCheck, Check, Clapperboard, Globe, Instagram, LayoutGrid, MapPin, MessageCircle, PhoneCall, Plug, Plus, QrCode, Users, X, Zap } from 'lucide-react';
import type { ProposalCatalogueItem } from '../../../shared/contracts';
import type { Dress } from './proposalPalette';
import { brief } from './proposalHooks';
import { usePhone } from './proposalPhone';
import { FAMILIES, FAMILY_ORDER, familyOf, outcomeOf, outcomesFor, shortName } from './proposalStory';
import type { FamilyId } from './proposalStory';

/**
 * "Your business. Smarter solutions.": one section, three tabs over the same products and the same cart.
 *   Industry            what suits this trade (proposalStory.ts), as far as the catalogue sells it
 *   Product             the whole catalogue in families; a family's tile turns over to its own services
 *   Expert Recommended  what the Business Associate reviewed (the research's recommendations)
 * Only the open tab is in the page. A product added in one tab is "Added" in all of them. Prices come from the server; one without a price is asked for.
 */
export interface Row { key: number; challenge: string; service: string; benefit: string | null; plan: string | null; price: number | null; gstRate: number | null; included: boolean; noProduct?: boolean; offerEligible?: boolean; from?: number | null; features?: string[] }
export interface Product { service: string; family: FamilyId; plans: Row[]; included: boolean }

/** The catalogue as products with their plans. A plan the Business Associate recommends is the recommendation itself (its key, and their price). */
export function productsOf(catalogue: ProposalCatalogueItem[] | undefined, offers: Row[], quoted: string[]): Product[] {
  const byName = new Map<string, Product>();
  const put = (service: string, row: Row, included: boolean) => {
    const k = service.toLowerCase(), p = byName.get(k) ?? { service, family: familyOf(service), plans: [], included: false };
    p.plans.push(row); p.included ||= included; byName.set(k, p);
  };
  for (const c of catalogue ?? []) {
    const o = c.offerKey ? offers.find(x => x.key === c.offerKey) : undefined;
    const more = { from: c.priceFrom ?? null, features: c.features };
    put(c.service, o ? { ...o, ...more } : { ...more, key: c.key, challenge: '', service: c.service, benefit: null, plan: c.plan, price: c.price, gstRate: c.gstRate, included: c.included, offerEligible: c.offerEligible }, c.included);
  }
  // before the catalogue reaches the page (an older database): the recommendations and the quoted services are the products
  for (const o of offers) if (!o.noProduct && !byName.has(o.service.toLowerCase())) put(o.service, o, false);
  if (!catalogue?.length) for (const q of quoted) if (!byName.has(q.toLowerCase())) put(q, { key: -1, challenge: '', service: q, benefit: null, plan: null, price: null, gstRate: null, included: true }, true);
  return [...byName.values()].map(p => ({ ...p, plans: p.plans.some(x => x.price !== null) ? p.plans.filter(x => x.price !== null || x.from) : p.plans.slice(0, 1) }));
}

export const SOLUTION_STYLE = `
.ppx-tabs{position:relative;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));isolation:isolate}
.ppx-tabs>i{position:absolute;z-index:-1;inset:4px auto 4px 4px;width:calc((100% - 8px)/3);border-radius:calc(var(--pp-br) - 2px)}
.ppx-deck{perspective:1100px}
@media (prefers-reduced-motion:no-preference){
.ppx-tabs>i{transition:transform .34s cubic-bezier(.2,.8,.2,1)}
.ppx-turn>*{animation:ppx-turn .42s cubic-bezier(.2,.75,.25,1) both;animation-delay:calc(var(--i,0)*42ms);transform-origin:50% 50%;backface-visibility:hidden}
.ppx-over{animation:ppx-over .44s cubic-bezier(.2,.75,.25,1) both}
.ppx-tile{transition:transform .22s ease}.ppx-tile:hover{transform:translateY(-2px)}.ppx-tile:active{transform:scale(.98)}
.ppx-faq{transition:grid-template-rows .28s cubic-bezier(.2,.8,.2,1),visibility .28s}
.ppx-faqmark{transition:transform .28s ease}
.ppx-new{animation:ppx-fade .35s ease both}
@keyframes ppx-turn{from{opacity:0;transform:rotateY(calc(var(--d,1)*72deg)) translateX(calc(var(--d,1)*14px))}to{opacity:1;transform:none}}
@keyframes ppx-over{from{opacity:0;transform:rotateY(-80deg) scale(.96)}to{opacity:1;transform:none}}
@keyframes ppx-fade{from{opacity:0}to{opacity:1}}
}
@media (max-width:639px) and (prefers-reduced-motion:no-preference){.ppx-turn>*{animation-duration:.32s;animation-delay:calc(var(--i,0)*26ms)}}
`;

export const ICON: Record<FamilyId, typeof Zap> = { whatsapp: MessageCircle, calling: PhoneCall, crm: Users, aiqr: QrCode, appointo: CalendarCheck, website: Globe, automation: Zap, messaging: Instagram, integrations: Plug, google: MapPin, creative: Clapperboard, more: Boxes };
const TABS = [['industry', 'Industry'], ['product', 'Product'], ['expert', 'Expert Recommended']] as const;
type Tab = (typeof TABS)[number][0];

export interface Shop {
  theme: Dress; trade: string; products: Product[]; expert: Row[]; picked: number[]; answered: boolean; canAsk: boolean; gst: boolean; ba: string; hasResearch: boolean;
  display: React.CSSProperties; card: React.CSSProperties; money: (n: number) => string;
  /** add, or change to another plan of the same service */
  onAdd: (o: Row, e: React.MouseEvent<HTMLElement>) => void; onRemove: (key: number) => void; onAsk: (o: Row) => void;
}

const plain = (s: string) => s.replace('.00', '');
const planName = (p: string | null) => (p ?? 'One plan').replace(/\s*\(.*\)$/, '');
/** "yearly" of "Startup (yearly)"; nothing where the plan's name is its period ("Annual (Yearly)"). */
const period = (p: string | null) => (/^(annual|monthly|semi)/i.test(p ?? '') ? '' : /\((yearly|monthly)\)$/i.exec(p ?? '')?.[1] ?? '');

/** The price, the choice of plan, and the one button a product needs. */
const Buy: React.FC<{ shop: Shop; plans: Row[]; included: boolean; name: string; tight?: boolean }> = ({ shop: s, plans, included, name }) => {
  const t = s.theme;
  const inCart = plans.find(p => s.picked.includes(p.key));
  const [at, setAt] = useState(plans[0].key);
  const now = inCart ?? plans.find(p => p.key === at) ?? plans[0];
  const btn = 'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border px-3 text-[13px] font-semibold disabled:opacity-60';
  const muted = { color: t.muted };
  return (
    <div className="mt-auto">
      {plans.length > 1 && !included && <div role="group" aria-label={`Plan for ${name}`} className="mb-1 flex gap-1.5">
        {plans.map(p => <button key={p.key} type="button" disabled={s.answered} aria-pressed={p.key === now.key} onClick={e => { setAt(p.key); if (inCart && inCart.key !== p.key) s.onAdd(p, e); }}
          className="min-h-[44px] flex-auto rounded-lg border px-1.5 text-xs font-semibold" style={p.key === now.key ? { borderColor: t.primary, color: t.primary, background: `${t.accent}1f` } : { borderColor: `${t.muted}40`, color: t.muted }}>{planName(p.plan)}</button>)}
      </div>}
      {!included && !!now.features?.length && <details className="mb-1 text-[13px] leading-snug" style={muted}>
        <summary className="cursor-pointer py-1.5 font-medium" style={{ color: t.primary }}>What's included</summary>
        <ul className="mb-1.5 list-disc space-y-0.5 pl-4">{now.features.map(x => <li key={x}>{x}</li>)}</ul>
      </details>}
      <div className="flex min-h-[44px] items-center justify-between gap-2">
        {included ? <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: t.primary }}><Check className="h-4 w-4" aria-hidden="true" /> In your quotation</p>
          : now.noProduct ? <p className="text-[13px]" style={muted}>{s.ba} will advise you.</p>
          : <>
            <p className="min-w-0 text-[15px] font-semibold leading-tight tabular-nums">{now.price !== null ? <>{plain(s.money(now.price))}<span className="block text-xs font-normal" style={muted}>{[period(now.plan), s.gst ? '+ GST' : '', plans.length === 1 && now.plan ? planName(now.plan).toLowerCase() : ''].filter(Boolean).join(' · ')}</span></>
              : now.from ? <>From {plain(s.money(now.from))}<span className="block text-xs font-normal" style={muted}>{s.gst ? '+ GST' : 'final price on request'}</span></> : <span className="text-[13px] font-medium" style={muted}>Price on request</span>}</p>
            {now.price === null ? <button type="button" disabled={s.answered || !s.canAsk} onClick={() => s.onAsk(now)} aria-label={`Request price for ${name}`} className={btn} style={{ borderColor: `${t.primary}66`, color: t.primary }}>Request Price</button>
              : inCart ? <button type="button" disabled={s.answered} onClick={() => s.onRemove(inCart.key)} aria-label={`Take out of cart: ${name}`} className={`${btn} ppx-new`} style={{ borderColor: t.primary, background: t.primary, color: '#fff' }}><Check className="h-4 w-4" aria-hidden="true" /> Added <X className="ml-0.5 h-3.5 w-3.5 opacity-75" aria-hidden="true" /></button>
              : <button type="button" disabled={s.answered} onClick={e => s.onAdd(now, e)} aria-label={`Add to Cart: ${name}`} className={`pp-add ${btn}`} style={{ borderColor: t.primary, color: t.primary }}><Plus className="h-4 w-4" aria-hidden="true" /> Add to Cart</button>}
          </>}
      </div>
    </div>
  );
};

/** One solution: what the business gets, the product that does it, and Add to Cart. `why`: the researched problem it answers. */
const Card: React.FC<{ shop: Shop; i: number; title: string; why?: string; full?: string; name: string; plans: Row[]; included: boolean }> = ({ shop: s, i, title, why, full, name, plans, included }) => (
  <li className="pp-card flex flex-col rounded-[14px] border p-3.5 sm:p-4" style={{ ...s.card, ['--i' as string]: i }}>
    <p role="heading" aria-level={3} className="pp-display text-[18px] leading-snug sm:text-[20px]" style={{ ...s.display, color: s.theme.primary }}>{title}</p>
    {title !== name && <p className="mt-0.5 text-sm font-semibold" style={{ color: s.theme.text }}>{name}</p>}
    {why && <p className="mt-1 text-[13px] leading-snug" style={{ color: s.theme.muted }} title={full}>{why}</p>}
    <div className="h-2.5 shrink-0" />
    <Buy shop={s} plans={plans} included={included} name={name} />
  </li>
);

type Solution = { id: React.Key; title: string; why?: string; full?: string; name: string; plans: Row[]; included: boolean; family?: FamilyId };

/** The sign at the foot of a phone's box that it opens: a few words and a plus. */
const Tap: React.FC<{ t: Dress; text: string; className?: string }> = ({ t, text, className = '' }) => (
  <span className={`flex w-full items-center justify-between gap-2 border-t pt-2 ${className}`} style={{ borderColor: `${t.muted}26` }}>
    <span className="text-[12px] font-semibold leading-tight" style={{ color: t.primary }}>{text}</span>
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white" style={{ background: t.primary }}><Plus className="h-4 w-4" aria-hidden="true" /></span>
  </span>
);

/** A phone's view of a list of solutions: a box each, two in a line, like the products. A tap opens the one box with its plans and button. */
const Boxed: React.FC<{ shop: Shop; items: Solution[]; testid?: string }> = ({ shop: s, items, testid }) => {
  const t = s.theme;
  const [at, setAt] = useState<React.Key | null>(null);
  const open = items.find(x => x.id === at);
  if (open) return (
    <div className="ppx-over pp-card overflow-hidden rounded-[14px] border" style={s.card} data-testid={testid}>
      <div className="flex items-center gap-2 py-1 pl-1.5 pr-4 text-white" style={{ background: t.primary }}>
        <button type="button" autoFocus onClick={() => setAt(null)} aria-label="Back to all solutions" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><ArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
        <p role="heading" aria-level={3} className="pp-display py-1 text-[18px] leading-snug" style={s.display}>{open.title}</p>
      </div>
      <div className="flex flex-col p-3.5">
        {open.title !== open.name && <p className="text-[15px] font-semibold" style={{ color: t.primary }}>{open.name}</p>}
        {open.why && <p className="mt-1 text-sm leading-snug" style={{ color: t.muted }} title={open.full}>{open.why}</p>}
        <div className="h-2.5 shrink-0" />
        <Buy shop={s} plans={open.plans} included={open.included} name={open.name} />
      </div>
    </div>
  );
  return (
    <ul className="ppx-turn grid grid-cols-2 gap-2.5" data-testid={testid}>
      {items.map((x, i) => {
        const I = ICON[x.family ?? 'more'], inCart = x.plans.find(p => s.picked.includes(p.key)), now = inCart ?? x.plans[0];
        const price = x.included ? 'In your quotation' : now.price !== null ? plain(s.money(now.price)) : now.from ? `From ${plain(s.money(now.from))}` : 'Price on request';
        return (
          <li key={x.id} style={{ ['--i' as string]: i }}>
            <button type="button" onClick={() => setAt(x.id)} title={x.full} aria-label={`${x.title}: ${x.name}`} className="ppx-tile pp-card flex h-full min-h-[10rem] w-full flex-col items-start rounded-[14px] border p-3 text-left" style={s.card}>
              <span className="flex w-full items-center justify-between"><I className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" style={{ color: t.accent }} />
                {(inCart || x.included) && <span className="inline-flex items-center gap-0.5 text-xs font-semibold" style={{ color: t.primary }}><Check className="h-3.5 w-3.5" aria-hidden="true" />{inCart ? 'Added' : ''}</span>}</span>
              <span className="pp-display mt-2 text-[16px] leading-tight" style={{ ...s.display, color: t.primary }}>{x.title}</span>
              {x.title !== x.name && <span className="mt-1 text-[13px] leading-snug" style={{ color: t.muted }}>{x.name}</span>}
              <span className="mt-auto py-2 text-[14px] font-semibold tabular-nums" style={{ color: t.text }}>{price}</span>
              <Tap t={t} text={x.included || inCart ? 'Tap to view' : now.price !== null ? 'Tap to add' : 'Tap to explore'} />
            </button>
          </li>);
      })}
    </ul>
  );
};

export const Solutions: React.FC<{ shop: Shop }> = ({ shop: s }) => {
  const t = s.theme, uid = useId();
  const phone = usePhone();
  // the tab the client meets first is never an empty one
  const industry = useMemo(() => {
    const used = new Set<string>();
    // of the products that would do: the one the expert chose, then one with a price, then the one the pattern names first ("appointo|booking")
    const fit = (p: Product, re: RegExp) => (s.expert.some(o => o.service.toLowerCase() === p.service.toLowerCase()) ? 4 : 0) + (p.included || p.plans.some(x => x.price !== null) ? 2 : 0) + (new RegExp(re.source.split('|')[0], 'i').test(p.service) ? 1 : 0);
    return outcomesFor(s.trade).flatMap(([title, re]) => { const p = s.products.filter(x => re.test(x.service) && !used.has(x.service)).sort((a, b) => fit(b, re) - fit(a, re))[0]; if (!p) return []; used.add(p.service); return [{ title, p }]; }).slice(0, 4);
  }, [s.products, s.trade, s.expert]);
  const [tab, setTab] = useState<Tab>('industry');
  const [family, setFamily] = useState<FamilyId | null>(null);
  const [dir, setDir] = useState(1);
  const bar = useRef<HTMLDivElement>(null);
  const at = TABS.findIndex(x => x[0] === tab);
  const go = (next: Tab) => { if (next === tab) return; setDir(TABS.findIndex(x => x[0] === next) > at ? 1 : -1); setTab(next); setFamily(null); };
  const key = (e: React.KeyboardEvent) => {
    const n = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : null;
    if (n === null) return;
    e.preventDefault(); const next = (n + 3) % 3; go(TABS[next][0]); bar.current?.querySelectorAll('button')[next]?.focus();
  };
  const grid = (n: number) => `ppx-turn grid gap-2.5 sm:grid-cols-2 sm:gap-3 ${n === 3 ? 'lg:grid-cols-3' : n >= 4 ? 'lg:grid-cols-4' : ''}`;
  const families = FAMILY_ORDER.map(id => ({ ...FAMILIES.find(f => f.id === id)!, items: s.products.filter(p => p.family === id) })).filter(f => f.items.length);
  const open = families.find(f => f.id === family);
  const count = (items: Product[]) => items.filter(p => p.included || p.plans.some(x => s.picked.includes(x.key))).length;
  // a recommendation is the catalogue's product: with its start price and what it includes
  const expert = s.expert.map(x => { const p = s.products.find(p => p.service.toLowerCase() === x.service.toLowerCase()); return { o: p?.plans.find(q => q.key === x.key) ?? x, p }; });
  const advice: Solution[] = expert.map(({ o, p }) => ({
    id: o.key, title: o.noProduct ? brief(o.challenge) : outcomeOf(s.trade, o.service) || shortName(o.service), why: o.noProduct ? undefined : o.challenge ? brief(o.challenge) : o.benefit ? brief(o.benefit) : undefined,
    full: o.challenge || undefined, name: o.noProduct ? brief(o.challenge) : shortName(o.service), plans: o.price !== null && p ? [o, ...p.plans.filter(x => x.key !== o.key && (x.price !== null || x.from))] : [o], included: false, family: p?.family
  }));
  return (
    <div>
      <div ref={bar} role="tablist" aria-label="Solutions" onKeyDown={key} className="ppx-tabs mx-auto max-w-xl rounded-xl border p-1" style={{ background: t.surface, borderColor: `${t.primary}26`, borderRadius: 'var(--pp-br)' }}>
        <i aria-hidden="true" style={{ background: t.primary, transform: `translateX(${at * 100}%)` }} />
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`${uid}-${id}`} aria-selected={tab === id} aria-controls={`${uid}-panel`} tabIndex={tab === id ? 0 : -1} onClick={() => go(id)}
            className="min-h-[44px] px-1 text-[13px] font-semibold leading-tight transition-colors sm:text-sm" style={{ color: tab === id ? '#fff' : t.primary }}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-${tab}`} className="ppx-deck mt-3" data-testid={`solutions-${tab}`} style={{ ['--d' as string]: dir }}>
        {tab === 'industry' && phone && industry.length > 0 && <Boxed key="industry" shop={s} items={industry.map(({ title, p }) => {
          const o = s.expert.find(x => x.service.toLowerCase() === p.service.toLowerCase());
          return { id: p.service, title, why: o?.challenge ? brief(o.challenge) : undefined, full: o?.challenge, name: shortName(p.service), plans: p.plans, included: p.included, family: p.family };
        })} />}
        {tab === 'industry' && !(phone && industry.length > 0) && (industry.length ? <ul key="industry" className={grid(industry.length)}>{industry.map(({ title, p }, i) => {
          const o = s.expert.find(x => x.service.toLowerCase() === p.service.toLowerCase());
          return <Card key={p.service} shop={s} i={i} title={title} why={o?.challenge ? brief(o.challenge) : undefined} full={o?.challenge} name={shortName(p.service)} plans={p.plans} included={p.included} />;
        })}</ul> : <p className="text-center text-sm" style={{ color: t.muted }}>Open Product to see everything Amuwa offers.</p>)}
        {tab === 'product' && !open && <ul key="families" className="ppx-turn grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
          {families.map((f, i) => { const I = ICON[f.id], n = count(f.items); return (
            <li key={f.id} style={{ ['--i' as string]: i }}>
              <button type="button" onClick={() => setFamily(f.id)} aria-label={`${f.name}: ${f.items.length} ${f.items.length === 1 ? 'service' : 'services'}`} className="ppx-tile pp-card flex h-full w-full flex-col items-start rounded-[14px] border p-3 text-left sm:p-3.5" style={s.card}>
                <span className="flex w-full items-center justify-between"><I className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" style={{ color: t.accent }} />
                  {n > 0 && <span className="inline-flex items-center gap-0.5 text-xs font-semibold" style={{ color: t.primary }}><Check className="h-3.5 w-3.5" aria-hidden="true" />{n}</span>}</span>
                <span className="mt-2 text-[15px] font-semibold leading-tight" style={{ color: t.primary }}>{f.name}</span>
                <span className="mt-0.5 text-[13px] leading-snug" style={{ color: t.muted }}>{f.line}</span>
                <span className="mt-auto block w-full pt-2.5 sm:hidden"><Tap t={t} text="Tap to explore" /></span>
              </button>
            </li>); })}
        </ul>}
        {tab === 'product' && open && <div key={open.id} className="ppx-over pp-card overflow-hidden rounded-[14px] border" style={s.card} data-testid="family">
          <div className="flex items-center gap-2 py-1 pl-1.5 pr-4 text-white" style={{ background: t.primary }}>
            <button type="button" autoFocus onClick={() => setFamily(null)} aria-label="Back to all products" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><ArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
            <p role="heading" aria-level={3} className="pp-display text-[18px]" style={s.display}>{open.name}</p>
          </div>
          <ul className={`grid gap-px ${open.items.length > 1 ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:max-w-md'}`} style={{ background: `${t.muted}26` }}>
            {open.items.map(p => <li key={p.service} className="flex flex-col px-3.5 py-2.5" style={{ background: t.surface }}>
              <p className="mb-1 text-[15px] font-semibold leading-snug" style={{ color: t.primary }}>{shortName(p.service)}</p>
              <Buy shop={s} plans={p.plans} included={p.included} name={shortName(p.service)} />
            </li>)}
            {/* the empty cells of the last row keep the paper's colour */}
            {[2, 3].map(c => (open.items.length > 1 && open.items.length % c ? Array.from({ length: c - (open.items.length % c) }, (_, k) => <li key={`${c}${k}`} aria-hidden="true" className={c === 2 ? 'hidden sm:block lg:hidden' : 'hidden lg:block'} style={{ background: t.surface }} />) : null))}
          </ul>
        </div>}
        {tab === 'expert' && (advice.length ? phone ? <Boxed key="expert" shop={s} items={advice} testid="recommendations" />
          : <ul key="expert" className={grid(advice.length)} data-testid="recommendations">{advice.map(({ id, family: _, ...x }, i) => <Card key={id} shop={s} i={i} {...x} />)}</ul>
          : <p className="pp-card mx-auto max-w-xl rounded-[14px] border p-4 text-center text-sm" style={{ ...s.card, color: t.muted }}>{s.hasResearch ? `${s.ba} has already put what you need in your quotation.` : `${s.ba} is still reviewing your business. Your quotation is below.`}</p>)}
      </div>
      {tab === 'expert' && expert.length > 0 && <p className="mt-2 flex items-center justify-center gap-1.5 text-[13px]" style={{ color: t.muted }}><LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" /> Chosen for you by {s.ba}</p>}
    </div>
  );
};
