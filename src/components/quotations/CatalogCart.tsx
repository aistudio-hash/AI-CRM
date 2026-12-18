import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Minus, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react';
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
const rate = (n: number | null) => (n === null ? '' : `₹${Number(n).toFixed(n < 1 ? 2 : 2)}/msg`);

/** The price the cart shows while typing: the catalogue's when confirmed, else the proposal the Business Associate typed (flagged). */
export function cartUnitPrice(line: CartLine, pkg: CatalogPackage | undefined): number {
  return pkg?.price ?? (Number(line.unitPrice) || 0);
}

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
  busy?: boolean;
}

/**
 * The inventory quotation builder: category filters, search by service or package ID, service cards with their packages, Add to Cart, and a
 * sticky cart with quantities, discounts, GST and the payable amount. The figures shown are an estimate while typing; the saved figures are
 * the database's, which prices every package from the catalogue.
 */
export const CatalogCart: React.FC<Props> = ({ catalog, lines, readOnly, gstApplicable, totals, perLine, onAdd, onChange, onRemove, onSaveDraft, onReview, busy }) => {
  const [category, setCategory] = useState<CatalogCategory | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const byId = useMemo(() => new Map(catalog.map(p => [p.packageId, p])), [catalog]);
  const inCart = useMemo(() => new Set(lines.map(l => l.line.packageId)), [lines]);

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
    const c: Record<string, number> = { ALL: catalog.length };
    for (const p of catalog) c[p.category] = (c[p.category] ?? 0) + 1;
    return c;
  }, [catalog]);

  return (
    <div className={`grid grid-cols-1 gap-4 items-start ${readOnly ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)_360px]'}`}>
      {/* a final (read-only) quotation shows its cart only, not the whole catalogue */}
      {!readOnly && <div className="space-y-3 min-w-0">
        {/* on a phone the cart sits under the cards: a short summary with a jump to it */}
        <a href="#quotation-cart" className="lg:hidden flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800">
          <ShoppingCart className="w-4 h-4" aria-hidden="true" /> Cart · {lines.length} item{lines.length === 1 ? '' : 's'} · {inr(totals.total)} <span className="ml-auto underline">View cart</span>
        </a>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Service categories">
          {(['ALL', 'AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'] as const).map(c => (
            <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}
              className={`h-9 px-3 rounded-full text-xs font-bold border transition-colors ${category === c ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
              {c === 'ALL' ? 'All' : CATEGORY_LABEL[c]} <span className="opacity-70">{counts[c] ?? 0}</span>
            </button>
          ))}
        </div>
        <label className="relative block">
          <span className="sr-only">Search services or package ID</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input className={`${tcInput} pl-9`} value={q} maxLength={80} onChange={e => setQ(e.target.value)} placeholder="Search by service name or package ID" />
        </label>
        {groups.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No package matches.</p> : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {groups.map(g => {
              const sellable = g.pkgs.filter(p => p.purchasable);
              const policies = g.pkgs.filter(p => !p.purchasable);
              const pick = byId.get(chosen[g.key] ?? '') ?? sellable[0];
              const selected = g.pkgs.some(p => inCart.has(p.packageId));
              return (
                <article key={g.key} className={`rounded-xl border p-3 flex flex-col gap-2 bg-white ${selected ? 'border-blue-400 ring-1 ring-blue-200' : 'border-slate-200'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{CATEGORY_LABEL[g.category]}</p>
                      <h4 className="font-bold text-slate-900 text-sm leading-snug">{g.name}</h4>
                    </div>
                    {selected && <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 rounded-full px-2 py-0.5"><CheckCircle2 className="w-3 h-3" aria-hidden="true" /> In cart</span>}
                  </div>
                  {sellable.length > 0 && (
                    <div className={`grid gap-1.5 ${sellable.length >= 3 ? 'grid-cols-3' : sellable.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`} role="radiogroup" aria-label={`${g.name} packages`}>
                      {sellable.map(p => (
                        <button key={p.packageId} type="button" role="radio" aria-checked={pick?.packageId === p.packageId} onClick={() => setChosen(c => ({ ...c, [g.key]: p.packageId }))}
                          className={`text-left rounded-lg border px-2 py-1.5 text-xs leading-tight ${pick?.packageId === p.packageId ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                          <span className="font-semibold text-slate-800">{planText(p)}</span>
                          <span className="block font-bold text-slate-900 mt-0.5">{p.price === null ? <span className="text-amber-700 text-[10px] font-semibold">Price confirmation required</span> : inr(p.price)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {pick && (
                    <p className="text-[11px] text-slate-500">
                      Package {pick.packageId}
                      {pick.category === 'RECHARGE' && pick.ratePerMessage !== null ? ` · rate on the sheet ${rate(pick.ratePerMessage)}` : ''}
                      {pick.unitLabel ? ` · ${pick.unitLabel}` : ''}
                    </p>
                  )}
                  {pick?.description && <p className="text-[11px] text-slate-500">{pick.description}</p>}
                  {pick?.policyNote && pick.purchasable && <p className="text-[11px] text-slate-500">Note: {pick.policyNote}</p>}
                  {policies.length > 0 && (
                    <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2 py-1">
                      {policies.map(p => p.packageId).join(', ')}: {policies[0].policyNote || `Pricing policy${policies[0].ratePerMessage !== null ? `, minimum ${rate(policies[0].ratePerMessage)}` : ''}. Not sold as a package.`}
                    </p>
                  )}
                  {!readOnly && pick && (
                    <button type="button" className={`${tcBtn.secondary} h-9 mt-auto`} onClick={() => onAdd(pick.packageId)} aria-label={`Add ${g.name} ${planText(pick)} to cart`}>
                      <Plus className="w-4 h-4" aria-hidden="true" /> Add to cart
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>}

      <aside id="quotation-cart" className="lg:sticky lg:top-4 scroll-mt-4 rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Quotation cart">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-blue-600" aria-hidden="true" />
          <h4 className="font-bold text-slate-900 text-sm">Cart</h4>
          <span className="ml-auto text-xs text-slate-500">{lines.length} item{lines.length === 1 ? '' : 's'}</span>
        </div>
        <div className="max-h-[50vh] overflow-y-auto divide-y divide-slate-100">
          {lines.length === 0 ? <p className="p-4 text-sm text-slate-500">Add packages from the catalogue.</p> : lines.map(({ index, line }) => {
            const p = byId.get(line.packageId);
            const siblings = p ? catalog.filter(x => x.serviceName === p.serviceName && x.category === p.category && x.purchasable) : [];
            return (
              <div key={index} className="p-3 space-y-2">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 leading-snug">{p?.serviceName ?? line.packageId}</p>
                    {siblings.length > 1 && !readOnly ? (
                      <select className="mt-1 text-xs border border-slate-200 rounded-md px-1.5 py-1 bg-white" value={line.packageId} aria-label="Package"
                        onChange={e => onChange(index, { packageId: e.target.value, discountPct: '0' })}>
                        {siblings.map(s => <option key={s.packageId} value={s.packageId}>{planText(s)} · {s.packageId}</option>)}
                      </select>
                    ) : <p className="text-[11px] text-slate-500">{p ? `${planText(p)} · ${p.packageId}` : 'Not in the catalogue'}</p>}
                  </div>
                  {!readOnly && <button type="button" className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50" onClick={() => onRemove(index)} aria-label={`Remove ${p?.serviceName ?? line.packageId}`}><Trash2 className="w-4 h-4" aria-hidden="true" /></button>}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center rounded-lg border border-slate-200">
                    <button type="button" className="p-1.5 disabled:opacity-40" disabled={readOnly || Number(line.quantity) <= 1} onClick={() => onChange(index, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })} aria-label="Decrease quantity"><Minus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                    <input className="w-12 text-center text-sm border-x border-slate-200 py-1" inputMode="numeric" value={line.quantity} disabled={readOnly} aria-label="Quantity"
                      onChange={e => onChange(index, { quantity: e.target.value.replace(/[^0-9.]/g, '') })} />
                    <button type="button" className="p-1.5 disabled:opacity-40" disabled={readOnly} onClick={() => onChange(index, { quantity: String((Number(line.quantity) || 0) + 1) })} aria-label="Increase quantity"><Plus className="w-3.5 h-3.5" aria-hidden="true" /></button>
                  </div>
                  {p?.price === null ? (
                    <label className="text-[11px] text-amber-800 flex items-center gap-1">Proposed ₹
                      <input className="w-20 text-sm border border-amber-300 rounded-md px-1.5 py-1" inputMode="decimal" value={line.unitPrice} disabled={readOnly} aria-label="Proposed unit price"
                        onChange={e => onChange(index, { unitPrice: e.target.value.replace(/[^0-9.]/g, '') })} />
                    </label>
                  ) : (
                    <label className="text-[11px] text-slate-500 flex items-center gap-1">Disc %
                      <input className="w-14 text-sm border border-slate-200 rounded-md px-1.5 py-1" inputMode="decimal" value={line.discountPct} disabled={readOnly} aria-label="Discount percent"
                        onChange={e => onChange(index, { discountPct: e.target.value.replace(/[^0-9.]/g, '') })} />
                    </label>
                  )}
                  <span className="ml-auto text-sm font-bold text-slate-900">{inr(perLine(index))}</span>
                </div>
                <p className="text-[11px] text-slate-500">{p?.price !== null && p ? `${inr(p.price)} each` : ''}{p?.maxDiscountPct !== null && p?.maxDiscountPct !== undefined ? ` · discount up to ${p.maxDiscountPct}%` : ''}</p>
                {p?.price === null && <p className="text-[11px] text-amber-800 flex items-start gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> No confirmed price: you can save the draft, but it cannot be finalised or published until an authorised price is confirmed.</p>}
              </div>
            );
          })}
        </div>
        <dl className="px-4 py-3 border-t border-slate-100 text-sm space-y-1">
          <div className="flex justify-between"><dt className="text-slate-500">Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Discounts (need approval)</dt><dd>- {inr(totals.discount)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">GST{gstApplicable ? '' : ' (not applied)'}</dt><dd>{inr(totals.tax)}</dd></div>
          <div className="flex justify-between text-base font-extrabold text-slate-900 pt-1 border-t border-slate-100"><dt>Final payable</dt><dd>{inr(totals.total)}</dd></div>
        </dl>
        {!readOnly && (onSaveDraft || onReview) && (
          <div className="px-4 pb-4 grid grid-cols-2 gap-2">
            {onSaveDraft && <button type="button" className={`${tcBtn.secondary} h-10`} disabled={busy} onClick={onSaveDraft}>Save draft</button>}
            {onReview && <button type="button" className={`${tcBtn.primary} h-10`} disabled={busy || lines.length === 0} onClick={onReview}>Review Proposal</button>}
          </div>
        )}
      </aside>
    </div>
  );
};
