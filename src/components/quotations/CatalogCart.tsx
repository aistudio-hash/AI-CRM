import React, { useMemo, useState } from 'react';
import { Minus, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react';
import type { CatalogCategory, CatalogPackage } from '../../../shared/contracts';
import { inr } from '../business-associate/ui';
import { tcInput } from '../telecaller/ui';

/** One cart line as the quotation editor keeps it (a catalogue line: the database prices it from the package). */
export interface CartLine { packageId: string; quantity: string; discountPct: string; description: string; unitPrice: string; /** the saved line's own name: a plan that is no longer in the list keeps it */ name?: string }

export const CATEGORY_LABEL: Record<CatalogCategory, string> = { PRODUCT: 'Main Products', MARKETING: 'Video, Social & Ads', AUTOMATION: 'Automation', CHANNEL: 'Channel', RECHARGE: 'Recharges Plan', ADDON: 'Add-ons' };
const PLAN_LABEL: Record<string, string> = {
  MONTHLY: 'Monthly', SEMI_ANNUAL: 'Semi-Annual', ANNUAL: 'Annual', ONE_TIME: 'One-time', PER_TEMPLATE: 'Per template', QUANTITY: 'Per unit', RECHARGE: 'Recharge'
};
export const planText = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || p.planLabel || PLAN_LABEL[p.plan] || p.plan;

const SUBSCRIPTION = new Set(['MONTHLY', 'SEMI_ANNUAL', 'ANNUAL']);
/**
 * A service the sheet bills once or per template ("Blue Tick – one-time", "Template Approval – per template", the registration) is one price,
 * not Monthly / Semi-Annual / Annual, even where the sheet lists several package IDs under it (the first is used until Finance says otherwise).
 */
const singleBilling = (pkgs: CatalogPackage[]): string | null =>
  pkgs.every(p => p.plan === 'ONE_TIME') || /one[- ]time/i.test(pkgs[0]?.serviceName ?? '') ? 'One-time'
    : /per template/i.test(pkgs[0]?.serviceName ?? '') ? 'Per template' : null;
/** "Annual" for a duration; the plan's own name where several plans share one ("Basic (yearly)", "Startup (yearly)"). */
const boxLabel = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || (SUBSCRIPTION.has(p.plan) && (!p.planLabel || p.planLabel.startsWith(PLAN_LABEL[p.plan])) ? PLAN_LABEL[p.plan] : planText(p));
/** Two durations or plans of one service are one product: choosing the other one changes the line (messages and one-off services may repeat). */
export const samePlanGroup = (a: CatalogPackage | undefined, b: CatalogPackage | undefined) =>
  !!a && !!b && a.packageId !== b.packageId && a.category === b.category && a.serviceName === b.serviceName && SUBSCRIPTION.has(a.plan) && SUBSCRIPTION.has(b.plan);
/** "From ₹5,000" or "₹5,000 – ₹25,000": the price list's start or range, not a price. */
export const rangeText = (p: Pick<CatalogPackage, 'priceFrom' | 'priceTo'>) => (p.priceFrom == null ? null : p.priceTo ? `${inr(p.priceFrom)} – ${inr(p.priceTo)}` : `From ${inr(p.priceFrom)}`);
const ORDER = Object.keys(CATEGORY_LABEL);
const Pending: React.FC<{ edit?: boolean }> = ({ edit }) => <span className="inline-flex rounded-full border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-600">{edit ? 'Set price in cart' : 'Price Pending'}</span>;

const Open: React.FC<{ p: CatalogPackage; edit?: boolean }> = ({ p, edit }) => { const r = rangeText(p); return r ? <span className="text-right font-semibold text-slate-900">{r}</span> : <Pending edit={edit} />; };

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
  /** Business Associate: the selling price of a line can be edited (at or above the standard price) and a package with no standard price is priced here */
  editPrice?: boolean;
  /** Business Associate: GST is chosen in the cart; the last error of a save / finalise is shown next to the buttons */
  onGst?: (on: boolean) => void;
  error?: string | null;
}

/**
 * The quotation catalogue (BA › Quotations › New quotation), kept simple: category filters and search, monochrome text cards (category, name, package
 * rows with prices, Add to Cart) and a compact cart. Figures are an estimate while typing; the database prices every package from the catalogue.
 */
export const CatalogCart: React.FC<Props> = ({ catalog, lines, readOnly, gstApplicable, totals, perLine, onAdd, onChange, onRemove, onSaveDraft, onReview, reviewLabel, busy, emptyNote, editPrice, onGst, error }) => {
  const [category, setCategory] = useState<CatalogCategory | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const byId = useMemo(() => new Map(catalog.map(p => [p.packageId, p])), [catalog]);
  const inCart = useMemo(() => new Set(lines.map(l => l.line.packageId)), [lines]);

  // one card per service that can be sold (the sheet's floor-price rule rows are enforced by the database, not shown as products)
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, CatalogPackage[]>();
    for (const p of catalog) {
      // a manager's list also holds the plans that are no longer sold
      if (!p.purchasable || !p.isActive || (category !== 'ALL' && p.category !== category)) continue;
      if (needle && !p.serviceName.toLowerCase().includes(needle) && !p.packageId.toLowerCase().includes(needle)) continue;
      const k = `${p.category}|${p.serviceName}`;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()].sort((a, b) => ORDER.indexOf(a[1][0].category) - ORDER.indexOf(b[1][0].category)).map(([key, pkgs]) => {
      const single = singleBilling(pkgs);
      return { key, name: pkgs[0].serviceName, single, pkgs: single ? pkgs.slice(0, 1) : pkgs };
    });
  }, [catalog, category, q]);

  return (
    <div className={`grid grid-cols-1 gap-4 items-start ${readOnly ? '' : 'lg:grid-cols-[minmax(0,1fr)_330px]'}`}>
      {!readOnly && (
        <div className="space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row gap-2">
            <label className="relative flex-1">
              <span className="sr-only">Search services</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input className={`${tcInput} pl-9`} value={q} maxLength={80} onChange={e => setQ(e.target.value)} placeholder="Search services" />
            </label>
            <a href="#quotation-cart" className="lg:hidden inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 h-11 text-sm font-semibold text-slate-800">
              <ShoppingCart className="w-4 h-4" aria-hidden="true" /> Cart ({lines.length}) · {inr(totals.total)}
            </a>
          </div>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Service categories">
            {(['ALL', 'PRODUCT', 'MARKETING', 'AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'] as const).filter(c => c === 'ALL' || catalog.some(p => p.category === c && p.isActive)).map(c => (
              <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}
                className={`h-8 px-3 rounded-full text-xs font-semibold border ${category === c ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                {c === 'ALL' ? 'All' : CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          {catalog.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-700 text-center">{emptyNote ?? 'The price list is not loaded yet.'}</p>
          ) : groups.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No service matches.</p> : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {groups.map(g => {
                const pick = byId.get(chosen[g.key] ?? '') ?? g.pkgs[0];
                const added = g.pkgs.some(p => inCart.has(p.packageId));
                return (
                  <article key={g.key} className={`rounded-lg border bg-white p-4 flex flex-col gap-3 ${added ? 'border-slate-900' : 'border-slate-200'}`}>
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{CATEGORY_LABEL[pick.category]}</p>
                      <h4 className="mt-0.5 text-sm font-semibold text-slate-900 leading-snug">{g.name}</h4>
                    </div>
                    {g.pkgs.length > 1 ? (
                      <div className="space-y-1.5" role="radiogroup" aria-label={`${g.name} packages`}>
                        {g.pkgs.map(p => {
                          const on = pick.packageId === p.packageId;
                          return (
                            <button key={p.packageId} type="button" role="radio" aria-checked={on} aria-label={boxLabel(p)} onClick={() => setChosen(c => ({ ...c, [g.key]: p.packageId }))}
                              className={`w-full flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm ${on ? 'border-slate-900 border-2 px-[11px] py-[7px]' : 'border-slate-200 hover:border-slate-400'}`}>
                              <span className="text-slate-700">{boxLabel(p)}</span>
                              {p.price === null ? <Open p={p} edit={editPrice} /> : <span className="font-semibold text-slate-900">{inr(p.price)}</span>}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
                        <span className="text-slate-700">{g.single ?? boxLabel(pick)}</span>
                        {pick.price === null ? <Open p={pick} edit={editPrice} /> : <span className="font-semibold text-slate-900">{inr(pick.price)}</span>}
                      </div>
                    )}
                    {!!pick.features?.length && (
                      <details className="text-xs text-slate-600">
                        <summary className="cursor-pointer font-medium text-slate-700">What's included</summary>
                        <ul className="mt-1.5 list-disc space-y-0.5 pl-4">{pick.features.map(x => <li key={x}>{x}</li>)}</ul>
                      </details>
                    )}
                    <button type="button" className="mt-auto w-full inline-flex items-center justify-center gap-1 h-9 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-700" onClick={() => onAdd(pick.packageId)}
                      aria-label={`${inCart.has(pick.packageId) ? 'Add more' : 'Add'} ${g.name} ${planText(pick)} to cart`}>
                      <Plus className="w-4 h-4" aria-hidden="true" /> {inCart.has(pick.packageId) ? 'Add more' : 'Add to Cart'}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <aside id="quotation-cart" className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] flex flex-col scroll-mt-4 rounded-lg border border-slate-200 bg-white min-w-0" aria-label="Quotation cart">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-slate-900" aria-hidden="true" />
          <h4 className="text-sm font-bold text-slate-900">Cart</h4>
          <span className="ml-auto text-xs text-slate-500">{lines.length} item{lines.length === 1 ? '' : 's'}</span>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
          {lines.length === 0 ? <p className="p-4 text-sm text-slate-500">Your cart is empty.</p> : lines.map(({ index, line }) => {
            const p = byId.get(line.packageId);
            const single = p ? singleBilling(catalog.filter(x => x.serviceName === p.serviceName && x.category === p.category)) : null;
            return (
              <div key={index} className="px-4 py-3 space-y-2">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 leading-snug">{p?.serviceName ?? line.name ?? line.packageId}</p>
                    {(!p || !p.isActive) && !readOnly && <p className="text-xs text-rose-700">No longer in the price list. Remove it and add the current plan.</p>}
                    {p && <p className="text-xs text-slate-500">{single ?? boxLabel(p)}</p>}
                  </div>
                  {!readOnly && <button type="button" className="p-1 rounded text-slate-400 hover:text-rose-600" onClick={() => onRemove(index)} aria-label={`Remove ${p?.serviceName ?? line.packageId}`}><Trash2 className="w-4 h-4" aria-hidden="true" /></button>}
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center rounded-lg border border-slate-200">
                    <button type="button" className="p-1.5 disabled:opacity-40" disabled={readOnly || Number(line.quantity) <= 1} onClick={() => onChange(index, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })} aria-label="Decrease quantity"><Minus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <span className="w-8 text-center text-sm font-medium" aria-label="Quantity">{line.quantity}</span>
                    <button type="button" className="p-1.5 disabled:opacity-40" disabled={readOnly} onClick={() => onChange(index, { quantity: String((Number(line.quantity) || 0) + 1) })} aria-label="Increase quantity"><Plus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </div>
                  {/* a discount stays possible on a priced line (it still needs the CEO's approval of the quotation) */}
                  {p?.price != null && !readOnly && (
                    <input className="w-14 text-xs border border-slate-200 rounded-md px-1.5 py-1" inputMode="decimal" value={line.discountPct === '0' ? '' : line.discountPct} placeholder="Disc %" aria-label="Discount percent"
                      onChange={e => onChange(index, { discountPct: e.target.value.replace(/[^0-9.]/g, '') || '0' })} />
                  )}
                  <span className="ml-auto text-sm font-semibold text-slate-900">{p?.price === null && !editPrice && p.priceFrom == null ? <Pending /> : inr(perLine(index))}</span>
                </div>
                {(editPrice || (p?.price === null && p.priceFrom != null)) && p && (() => {
                  const std = p.price;
                  const sell = line.unitPrice === '' ? null : Number(line.unitPrice);
                  const diff = std != null && sell != null ? Math.round((sell - std) * 100) / 100 : null;
                  const least = std ?? p.priceFrom ?? null;
                  const low = least != null && sell != null && sell < least;
                  const missing = std == null && sell == null;
                  return (
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-600">Selling price (₹)
                        <input className={`mt-1 w-full h-9 rounded-md border px-2 text-sm font-semibold text-slate-900 disabled:bg-slate-50 ${low || missing ? 'border-rose-400' : 'border-slate-300'}`} inputMode="decimal" disabled={readOnly}
                          value={line.unitPrice} placeholder={std == null ? rangeText(p) ?? 'Enter price' : String(std)} aria-invalid={low || missing}
                          onChange={e => onChange(index, { unitPrice: e.target.value.replace(/[^0-9.]/g, '') })} />
                      </label>
                      {(low || missing) && <p role="alert" className="text-xs text-rose-700">{low ? `Cannot be below the ${std == null ? 'starting' : 'standard'} price ${inr(least!)}.` : 'Enter the selling price for this service.'}</p>}
                      <dl className="text-xs text-slate-500 space-y-0.5">
                        <div className="flex justify-between"><dt>{std == null && p.priceFrom != null ? 'Price list' : 'Standard price'}</dt><dd>{std == null ? rangeText(p) ?? 'None' : inr(std)}</dd></div>
                        {diff !== null && <div className="flex justify-between"><dt>Price difference</dt><dd>{diff > 0 ? '+' : diff < 0 ? '-' : ''}{inr(Math.abs(diff))}</dd></div>}
                        <div className="flex justify-between font-semibold text-slate-700"><dt>Final quotation value</dt><dd>{inr(perLine(index))}</dd></div>
                      </dl>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
        <dl className="px-4 py-3 border-t border-slate-100 text-sm space-y-1">
          <div className="flex justify-between text-slate-500"><dt>Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
          {totals.discount > 0 && <div className="flex justify-between text-slate-500"><dt>Discount</dt><dd>- {inr(totals.discount)}</dd></div>}
          {gstApplicable && <div className="flex justify-between text-slate-500"><dt>GST</dt><dd>{inr(totals.tax)}</dd></div>}
          {onGst && <div className="pt-1"><label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" className="rounded border-slate-300" disabled={readOnly} checked={gstApplicable} onChange={e => onGst(e.target.checked)} /> Add GST</label></div>}
          <div className="flex justify-between pt-1.5 border-t border-slate-100 text-base font-bold text-slate-900"><dt>Total</dt><dd>{inr(totals.total)}</dd></div>
        </dl>
        {!readOnly && error && <p role="alert" className="mx-4 mb-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
        {!readOnly && (onSaveDraft || onReview) && (
          <div className="px-4 pb-4 grid grid-cols-2 gap-2">
            {onSaveDraft && <button type="button" className="h-10 px-2 rounded-md border border-slate-300 bg-white text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50" disabled={busy} onClick={onSaveDraft}>Save Draft</button>}
            {onReview && <button type="button" className="h-10 px-2 rounded-md bg-slate-900 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50" disabled={busy || lines.length === 0} onClick={onReview}>{reviewLabel ?? 'Review Quotation'}</button>}
          </div>
        )}
      </aside>
    </div>
  );
};
