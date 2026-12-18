import React, { useMemo, useState } from 'react';
import {
  AlertTriangle, BadgeCheck, Bot, Calculator, CalendarCheck, Camera, CheckCircle2, Coins, FileCheck, MessageCircle, MessageSquare, MessageSquareText,
  Minus, Package, PhoneCall, PiggyBank, Plus, QrCode, Search, ShieldAlert, ShoppingBag, ShoppingCart, Trash2, TrendingUp, Users, UtensilsCrossed, Wallet
} from 'lucide-react';
import type { CatalogCategory, CatalogPackage } from '../../../shared/contracts';
import { inr } from '../business-associate/ui';
import { tcBtn, tcInput } from '../telecaller/ui';

/** One cart line as the quotation editor keeps it (a catalogue line: the database prices it from the package). */
export interface CartLine { packageId: string; quantity: string; discountPct: string; description: string; unitPrice: string }

export const CATEGORY_LABEL: Record<CatalogCategory, string> = { AUTOMATION: 'Automation', CHANNEL: 'Channel', RECHARGE: 'Recharges Plan', ADDON: 'Add-ons' };
const PLAN_LABEL: Record<string, string> = {
  MONTHLY: 'Monthly', SEMI_ANNUAL: 'Semi-Annual', ANNUAL: 'Annual', ONE_TIME: 'One-time', PER_TEMPLATE: 'Per template', QUANTITY: 'Per unit', RECHARGE: 'Recharge'
};
export const planText = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || p.planLabel || PLAN_LABEL[p.plan] || p.plan;
const rate = (n: number | null) => (n === null ? '' : `₹${Number(n).toFixed(2)}/msg`);

// A service illustration: an icon chosen from the service name (no stock photos), tinted by category.
const ICONS: [RegExp, React.ElementType][] = [
  [/floor|lowest/i, ShieldAlert], [/recharge/i, Wallet], [/ai chatbot|chatbot/i, Bot], [/calling/i, PhoneCall], [/qr/i, QrCode], [/gold/i, Coins],
  [/booking/i, CalendarCheck], [/bishi/i, PiggyBank], [/sales/i, TrendingUp], [/rcs/i, MessageSquare], [/instagram/i, Camera], [/sms|text message/i, MessageSquareText],
  [/blue tick|registration|verified/i, BadgeCheck], [/template/i, FileCheck], [/shopify/i, ShoppingBag], [/tally/i, Calculator], [/crm/i, Users],
  [/petpooja|restaurant/i, UtensilsCrossed], [/whatsapp/i, MessageCircle]
];
const BANNER: Record<CatalogCategory, string> = {
  AUTOMATION: 'from-violet-500 to-indigo-600', CHANNEL: 'from-emerald-500 to-teal-600', RECHARGE: 'from-sky-500 to-blue-600', ADDON: 'from-amber-500 to-orange-600'
};
/** The card's illustration: the service's pictogram on a category-coloured panel (the price sheet has no product photos). */
const ServiceBanner: React.FC<{ name: string; category: CatalogCategory; children?: React.ReactNode }> = ({ name, category, children }) => {
  const Icon = ICONS.find(([re]) => re.test(name))?.[1] ?? Package;
  return (
    <div className={`relative h-24 rounded-xl bg-gradient-to-br ${BANNER[category]} overflow-hidden`}>
      <Icon className="absolute -right-3 -bottom-4 w-24 h-24 text-white/15" aria-hidden="true" />
      <span className="absolute left-3 bottom-3 inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-white/95 shadow-sm" aria-hidden="true"><Icon className="w-6 h-6 text-slate-800" /></span>
      <div className="absolute right-3 top-3 flex gap-1.5">{children}</div>
    </div>
  );
};
const SUBSCRIPTION = new Set(['MONTHLY', 'SEMI_ANNUAL', 'ANNUAL']);
/**
 * A service the sheet bills once or per unit ("Blue Tick – one-time", "Template Approval – per template", the one-time registration), even
 * where it lists several package IDs under it: shown as that single billing, never as Monthly / Semi-Annual / Annual. Which of its IDs is the
 * real one is for Finance to confirm; until a price is confirmed the line is price-pending, so the quotation cannot be finalised.
 */
const singleBilling = (pkgs: CatalogPackage[]): string | null =>
  pkgs.every(p => p.plan === 'ONE_TIME') || /one[- ]time/i.test(pkgs[0]?.serviceName ?? '') ? 'One-time'
    : /per template/i.test(pkgs[0]?.serviceName ?? '') ? 'Per template' : null;
/** The short name on a package box: "Annual", not "Annual (Yearly)"; a recharge's message type. */
const boxLabel = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || (SUBSCRIPTION.has(p.plan) ? PLAN_LABEL[p.plan] : planText(p));
const perText = (p: CatalogPackage) => ({ MONTHLY: '/ month', SEMI_ANNUAL: '/ 6 months', ANNUAL: '/ year', PER_TEMPLATE: '/ template', QUANTITY: '/ unit' } as Record<string, string>)[p.plan] ?? (p.plan === 'ONE_TIME' ? 'one-time' : '');
const TINT: Record<CatalogCategory, string> = { AUTOMATION: 'bg-violet-50 text-violet-700', CHANNEL: 'bg-emerald-50 text-emerald-700', RECHARGE: 'bg-sky-50 text-sky-700', ADDON: 'bg-amber-50 text-amber-700' };
export const ServiceArt: React.FC<{ name: string; category: CatalogCategory; size?: 'sm' | 'md' }> = ({ name, category, size = 'md' }) => {
  const Icon = ICONS.find(([re]) => re.test(name))?.[1] ?? Package;
  return (
    <span className={`shrink-0 inline-flex items-center justify-center rounded-xl ${TINT[category]} ${size === 'sm' ? 'w-9 h-9' : 'w-11 h-11'}`} aria-hidden="true">
      <Icon className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} />
    </span>
  );
};
/** The sheet's title-row amount, said as what it is: a service-level reference, never a package price. */
const referenceText = (d: string | null) => {
  const m = d?.match(/^Reference on the price sheet: (.+) for the service \(not a quoted price\)\.$/);
  return m ? `Sheet lists ${m[1]} at service level. Not applied to any duration.` : d;
};
const Pill: React.FC<{ tone: 'green' | 'amber' | 'grey' | 'dark'; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${tone === 'green' ? 'bg-emerald-50 text-emerald-700' : tone === 'amber' ? 'bg-amber-100 text-amber-800' : tone === 'dark' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{children}</span>
);
const status = (p: CatalogPackage | undefined) => (!p ? null : !p.purchasable ? <Pill tone="grey">Pricing rule, not purchasable</Pill> : p.price === null ? <Pill tone="amber">Price Confirmation Required</Pill> : <Pill tone="green">Sheet price</Pill>);

interface Props {
  catalog: CatalogPackage[];
  lines: { index: number; line: CartLine }[];
  readOnly: boolean;
  gstApplicable: boolean;
  totals: { subtotal: number; discount: number; tax: number; total: number };
  perLine: (index: number) => number;
  onAdd: (packageId: string) => void;
  onChange: (index: number, patch: Partial<CartLine>) => void;
  onRemove: (index: number) => void;
  onSaveDraft?: () => void;
  onReview?: () => void;
  reviewLabel?: string;
  busy?: boolean;
  /** shown in place of the cards when the catalogue is empty or could not be loaded */
  emptyNote?: string;
}

/**
 * The quotation catalogue (BA › Quotations › New quotation): category tabs and search, one card per service from the price sheet, its
 * packages as boxes only where the sheet has a choice (a one-time or per-template service shows its single billing), Add to cart / Add more,
 * and a sticky, separately scrolling cart. The figures are an estimate while typing; the database prices every package from the catalogue.
 */
export const CatalogCart: React.FC<Props> = ({ catalog, lines, readOnly, gstApplicable, totals, perLine, onAdd, onChange, onRemove, onSaveDraft, onReview, reviewLabel, busy, emptyNote }) => {
  const [category, setCategory] = useState<CatalogCategory | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const byId = useMemo(() => new Map(catalog.map(p => [p.packageId, p])), [catalog]);
  const qtyOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l.line.packageId, (m.get(l.line.packageId) ?? 0) + (Number(l.line.quantity) || 0));
    return m;
  }, [lines]);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, CatalogPackage[]>();
    for (const p of catalog) {
      if (category !== 'ALL' && p.category !== category) continue;
      if (needle && !p.serviceName.toLowerCase().includes(needle) && !p.packageId.toLowerCase().includes(needle)) continue;
      const k = `${p.category}|${p.serviceName}`;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()].map(([key, pkgs]) => ({ key, name: pkgs[0].serviceName, category: pkgs[0].category, pkgs }));
  }, [catalog, category, q]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: 0 };
    const seen = new Set<string>();
    for (const p of catalog) { const k = `${p.category}|${p.serviceName}`; if (seen.has(k)) continue; seen.add(k); c.ALL++; c[p.category] = (c[p.category] ?? 0) + 1; }
    return c;
  }, [catalog]);
  const pending = lines.filter(l => byId.get(l.line.packageId)?.price === null).length;

  return (
    <div className={`grid grid-cols-1 gap-5 items-start ${readOnly ? '' : 'lg:grid-cols-[minmax(0,1fr)_340px]'}`}>
      {/* a final (read-only) quotation shows its cart only, not the whole catalogue */}
      {!readOnly && (
        <div className="space-y-4 min-w-0">
          <a href="#quotation-cart" className="lg:hidden flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800">
            <ShoppingCart className="w-4 h-4" aria-hidden="true" /> Cart · {lines.length} item{lines.length === 1 ? '' : 's'} · {inr(totals.total)} <span className="ml-auto underline">View cart</span>
          </a>
          <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-3">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Service categories">
              {(['ALL', 'AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'] as const).map(c => (
                <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}
                  className={`h-9 px-3 rounded-full text-xs font-bold border transition-colors ${category === c ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                  {c === 'ALL' ? 'All services' : CATEGORY_LABEL[c]} <span className="opacity-70">{counts[c] ?? 0}</span>
                </button>
              ))}
            </div>
            <label className="relative block">
              <span className="sr-only">Search services or package ID</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input className={`${tcInput} pl-9`} value={q} maxLength={80} onChange={e => setQ(e.target.value)} placeholder="Search by service name or package ID" />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone="green">Priced in sheet</Pill><Pill tone="amber">Price Confirmation Required</Pill><Pill tone="grey">Pricing rule, not purchasable</Pill>
              <span className="ml-auto text-xs text-slate-500">Showing {groups.length} item{groups.length === 1 ? '' : 's'}</span>
            </div>
          </div>
          {catalog.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-amber-300 bg-amber-50 p-6 text-sm text-amber-900 text-center">{emptyNote ?? 'The price list is not loaded yet.'}</p>
          ) : groups.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No service matches.</p> : (
            // three cards only where each still gets about 340 px (a wide desktop); two on a laptop, one on a phone
            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
              {groups.map(g => {
                const single = singleBilling(g.pkgs);
                const allSellable = g.pkgs.filter(p => p.purchasable);
                const sellable = single ? allSellable.slice(0, 1) : allSellable;
                const pick = byId.get(chosen[g.key] ?? '') ?? sellable[0];
                const inCart = g.pkgs.reduce((n, p) => n + (qtyOf.get(p.packageId) ?? 0), 0);
                const note = g.pkgs.find(p => p.policyNote)?.policyNote;
                const ref = referenceText(g.pkgs.find(p => p.description)?.description ?? null);
                return (
                  <article key={g.key} className={`h-full rounded-2xl border bg-white p-3 flex flex-col gap-3 shadow-sm ${inCart ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200'}`}>
                    <ServiceBanner name={g.name} category={g.category}>
                      <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">{CATEGORY_LABEL[g.category]}</span>
                      {inCart > 0 && <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white">In cart × {inCart}</span>}
                    </ServiceBanner>
                    <div className="px-1 min-w-0">
                      <h4 className="text-base font-bold text-slate-900 leading-snug">{g.name}</h4>
                      {note && <p className="mt-1 text-sm text-slate-600">{note}</p>}
                    </div>
                    {/* a choice of packages only where the sheet has one; a one-time or per-template service shows its single billing */}
                    {sellable.length > 1 && (
                      <div className="grid gap-2 px-1 grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))]" role="radiogroup" aria-label={`${g.name} packages`}>
                        {sellable.map(p => {
                          const on = pick?.packageId === p.packageId;
                          return (
                            <button key={p.packageId} type="button" role="radio" aria-checked={on} onClick={() => setChosen(c => ({ ...c, [g.key]: p.packageId }))}
                              className={`rounded-xl border-2 px-2.5 py-2 text-left transition-colors ${on ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:border-slate-300'}`}>
                              <span className={`block text-xs font-semibold whitespace-nowrap ${on ? 'text-blue-700' : 'text-slate-600'}`}>{boxLabel(p)}</span>
                              <span className="block mt-0.5 text-sm font-bold text-slate-900 whitespace-nowrap">{p.price === null ? <span className="text-[11px] font-semibold text-amber-700">Confirm price</span> : inr(p.price)}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {sellable.length === 0 && g.pkgs[0].ratePerMessage !== null && <p className="px-1 text-sm text-slate-700">Lowest price allowed: <b>{rate(g.pkgs[0].ratePerMessage)}</b></p>}
                    {pick && (
                      <div className="mx-1 flex items-end justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-slate-500">{single ?? (sellable.length > 1 ? boxLabel(pick) : planText(pick))}{pick.category === 'RECHARGE' && pick.ratePerMessage !== null ? ` · ${rate(pick.ratePerMessage)}` : ''}</p>
                          {pick.price === null
                            ? <p className="text-sm font-bold text-amber-700">Price Confirmation Required</p>
                            : <p className="text-xl font-extrabold text-slate-900">{inr(pick.price)} <span className="text-xs font-medium text-slate-500">{perText(pick)}</span></p>}
                        </div>
                        <span className="shrink-0 text-[10px] font-medium text-slate-400">{pick.packageId}</span>
                      </div>
                    )}
                    {ref && pick?.price === null && <p className="px-1 text-xs text-slate-500">{ref}</p>}
                    {single && allSellable.length > 1 && pick?.price === null && <p className="px-1 text-xs text-amber-800">The sheet lists {allSellable.length} package IDs for this {single.toLowerCase()} service; Finance confirms which one applies with its price.</p>}
                    <div className="mt-auto px-1 pb-1 flex items-center justify-between gap-2">
                      {/* the price panel already says when a price is awaited; the pill marks a sheet price or a pricing rule */}
                      {pick?.price === null ? <span /> : status(pick ?? g.pkgs[0])}
                      {pick && (
                        <button type="button" className={`${tcBtn.primary} h-10 px-4 shrink-0`} onClick={() => onAdd(pick.packageId)} aria-label={`${qtyOf.has(pick.packageId) ? 'Add more' : 'Add'} ${g.name} ${planText(pick)} to cart`}>
                          <Plus className="w-4 h-4" aria-hidden="true" /> {qtyOf.has(pick.packageId) ? 'Add more' : 'Add to cart'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <aside id="quotation-cart" className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] flex flex-col scroll-mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm min-w-0" aria-label="Quotation cart">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-blue-600" aria-hidden="true" />
          <h4 className="font-bold text-slate-900">Quotation cart</h4>
          <span className="ml-auto text-xs text-slate-500">{lines.length} item{lines.length === 1 ? '' : 's'}</span>
        </div>
        <div className="flex-1 min-h-0 max-h-[60vh] lg:max-h-none overflow-y-auto divide-y divide-slate-100">
          {lines.length === 0 ? <p className="p-4 text-sm text-slate-500">Add services from the catalogue.</p> : lines.map(({ index, line }) => {
            const p = byId.get(line.packageId);
            const service = p ? catalog.filter(x => x.serviceName === p.serviceName && x.category === p.category) : [];
            const siblings = p && !singleBilling(service) ? service.filter(x => x.purchasable) : [];
            return (
              <div key={index} className="p-3 space-y-2">
                <div className="flex items-start gap-2.5">
                  {p && <ServiceArt name={p.serviceName} category={p.category} size="sm" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 leading-snug">{p?.serviceName ?? line.packageId}</p>
                    <p className="text-xs text-slate-500">{p ? `${singleBilling(service) ?? planText(p)} · ${line.packageId}` : 'Not in the catalogue'}</p>
                  </div>
                  {!readOnly && <button type="button" className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50" onClick={() => onRemove(index)} aria-label={`Remove ${p?.serviceName ?? line.packageId}`}><Trash2 className="w-4 h-4" aria-hidden="true" /></button>}
                </div>
                {siblings.length > 1 && !readOnly && (
                  <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`Package for ${p?.serviceName}`}>
                    {siblings.map(s => (
                      <button key={s.packageId} type="button" role="radio" aria-checked={s.packageId === line.packageId} onClick={() => onChange(index, { packageId: s.packageId, discountPct: '0' })}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${s.packageId === line.packageId ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{boxLabel(s)}</button>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center rounded-lg border border-slate-200">
                    <button type="button" className="p-2 disabled:opacity-40" disabled={readOnly || Number(line.quantity) <= 1} onClick={() => onChange(index, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })} aria-label="Decrease quantity"><Minus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <span className="w-9 text-center text-sm font-semibold" aria-label="Quantity">{line.quantity}</span>
                    <button type="button" className="p-2 disabled:opacity-40" disabled={readOnly} onClick={() => onChange(index, { quantity: String((Number(line.quantity) || 0) + 1) })} aria-label="Increase quantity"><Plus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </div>
                  {p?.price !== null && p && (
                    <label className="text-[11px] text-slate-500 flex items-center gap-1">Disc %
                      <input className="w-14 text-sm border border-slate-200 rounded-md px-1.5 py-1" inputMode="decimal" value={line.discountPct} disabled={readOnly} aria-label="Discount percent"
                        onChange={e => onChange(index, { discountPct: e.target.value.replace(/[^0-9.]/g, '') })} />
                    </label>
                  )}
                  <span className="ml-auto text-sm font-bold text-slate-900">{p?.price === null ? '—' : inr(perLine(index))}</span>
                </div>
                {p?.price !== null && p ? <p className="text-[11px] text-slate-500">{inr(p.price)} each{p.maxDiscountPct !== null ? ` · discount up to ${p.maxDiscountPct}%` : ''}</p>
                  : <p className="text-[11px] text-amber-800 flex items-start gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Price Confirmation Required: not in the total, and the quotation cannot be finalised until it is confirmed.</p>}
              </div>
            );
          })}
        </div>
        <dl className="px-4 py-3 border-t border-slate-100 text-sm space-y-1">
          <div className="flex justify-between"><dt className="text-slate-500">Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Discount (needs approval)</dt><dd>- {inr(totals.discount)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">GST{gstApplicable ? '' : ' (not applied)'}</dt><dd>{inr(totals.tax)}</dd></div>
          <div className="mt-2 flex items-center justify-between rounded-xl bg-blue-600 px-3 py-2.5 text-white"><dt className="text-sm font-semibold">Final quotation value</dt><dd className="text-lg font-extrabold">{inr(totals.total)}</dd></div>
          {pending > 0 && <p className="pt-1 text-[11px] text-amber-800 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> {pending} item{pending === 1 ? '' : 's'} waiting for price confirmation (not in the total)</p>}
        </dl>
        {!readOnly && (onSaveDraft || onReview) && (
          <div className="px-4 pb-4 grid gap-2">
            {onReview && <button type="button" className={`${tcBtn.primary} w-full`} disabled={busy || lines.length === 0} onClick={onReview}>{reviewLabel ?? 'Review Quotation'}</button>}
            {onSaveDraft && <button type="button" className={`${tcBtn.secondary} w-full`} disabled={busy} onClick={onSaveDraft}>Save draft</button>}
          </div>
        )}
      </aside>
    </div>
  );
};
