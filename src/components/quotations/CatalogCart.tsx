import React, { useMemo, useState } from 'react';
import {
  BadgeCheck, Bot, Calculator, CalendarCheck, Camera, Coins, FileCheck, MessageCircle, MessageSquare, MessageSquareText,
  Minus, Package, PhoneCall, PiggyBank, Plus, QrCode, Search, ShoppingBag, ShoppingCart, Trash2, TrendingUp, Users, UtensilsCrossed, Wallet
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

// A small service icon chosen from the name (the price sheet has no product photos).
const ICONS: [RegExp, React.ElementType][] = [
  [/recharge/i, Wallet], [/chatbot/i, Bot], [/calling/i, PhoneCall], [/qr/i, QrCode], [/gold/i, Coins], [/booking/i, CalendarCheck], [/bishi/i, PiggyBank],
  [/sales/i, TrendingUp], [/rcs/i, MessageSquare], [/instagram/i, Camera], [/sms|text message/i, MessageSquareText], [/blue tick|registration/i, BadgeCheck],
  [/template/i, FileCheck], [/shopify/i, ShoppingBag], [/tally/i, Calculator], [/crm/i, Users], [/petpooja/i, UtensilsCrossed], [/whatsapp/i, MessageCircle]
];
const Icon: React.FC<{ name: string }> = ({ name }) => {
  const I = ICONS.find(([re]) => re.test(name))?.[1] ?? Package;
  return <span className="shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-lg bg-blue-50 text-blue-600" aria-hidden="true"><I className="w-4 h-4" /></span>;
};
const SUBSCRIPTION = new Set(['MONTHLY', 'SEMI_ANNUAL', 'ANNUAL']);
/**
 * A service the sheet bills once or per template ("Blue Tick – one-time", "Template Approval – per template", the registration) is one price,
 * not Monthly / Semi-Annual / Annual, even where the sheet lists several package IDs under it (the first is used until Finance says otherwise).
 */
const singleBilling = (pkgs: CatalogPackage[]): string | null =>
  pkgs.every(p => p.plan === 'ONE_TIME') || /one[- ]time/i.test(pkgs[0]?.serviceName ?? '') ? 'One-time'
    : /per template/i.test(pkgs[0]?.serviceName ?? '') ? 'Per template' : null;
const boxLabel = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || (SUBSCRIPTION.has(p.plan) ? PLAN_LABEL[p.plan] : planText(p));
const Pending = () => <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Price Pending</span>;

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
 * The quotation catalogue (BA › Quotations › New quotation), kept simple: category filters and search, compact cards (icon, name, plan boxes,
 * price, Add to cart) and a compact cart. Figures are an estimate while typing; the database prices every package from the catalogue.
 */
export const CatalogCart: React.FC<Props> = ({ catalog, lines, readOnly, gstApplicable, totals, perLine, onAdd, onChange, onRemove, onSaveDraft, onReview, reviewLabel, busy, emptyNote }) => {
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
      if (!p.purchasable || (category !== 'ALL' && p.category !== category)) continue;
      if (needle && !p.serviceName.toLowerCase().includes(needle) && !p.packageId.toLowerCase().includes(needle)) continue;
      const k = `${p.category}|${p.serviceName}`;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()].map(([key, pkgs]) => {
      const single = singleBilling(pkgs);
      return { key, name: pkgs[0].serviceName, single, pkgs: single ? pkgs.slice(0, 1) : pkgs };
    });
  }, [catalog, category, q]);

  return (
    <div className={`grid grid-cols-1 gap-4 items-start ${readOnly ? '' : 'lg:grid-cols-[minmax(0,1fr)_300px]'}`}>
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
            {(['ALL', 'AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'] as const).map(c => (
              <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}
                className={`h-8 px-3 rounded-full text-xs font-semibold border ${category === c ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                {c === 'ALL' ? 'All' : CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          {catalog.length === 0 ? (
            <p className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 text-center">{emptyNote ?? 'The price list is not loaded yet.'}</p>
          ) : groups.length === 0 ? <p className="text-sm text-slate-500 py-6 text-center">No service matches.</p> : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {groups.map(g => {
                const pick = byId.get(chosen[g.key] ?? '') ?? g.pkgs[0];
                const added = g.pkgs.some(p => inCart.has(p.packageId));
                return (
                  <article key={g.key} className={`rounded-xl border bg-white p-3 flex flex-col gap-2.5 ${added ? 'border-blue-400' : 'border-slate-200'}`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon name={g.name} />
                      <h4 className="text-sm font-semibold text-slate-900 leading-snug">{g.name}</h4>
                    </div>
                    {g.pkgs.length > 1 && (
                      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${g.name} packages`}>
                        {g.pkgs.map(p => (
                          <button key={p.packageId} type="button" role="radio" aria-checked={pick.packageId === p.packageId} onClick={() => setChosen(c => ({ ...c, [g.key]: p.packageId }))}
                            className={`h-7 px-2.5 rounded-md border text-xs font-medium whitespace-nowrap ${pick.packageId === p.packageId ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                            {boxLabel(p)}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-auto flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        {pick.price === null ? <Pending /> : <span className="text-base font-bold text-slate-900">{inr(pick.price)}</span>}
                        {g.single && <span className="ml-1.5 text-[11px] text-slate-500">{g.single.toLowerCase()}</span>}
                      </div>
                      <button type="button" className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700" onClick={() => onAdd(pick.packageId)}
                        aria-label={`${inCart.has(pick.packageId) ? 'Add more' : 'Add'} ${g.name} ${planText(pick)} to cart`}>
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {inCart.has(pick.packageId) ? 'Add more' : 'Add to cart'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <aside id="quotation-cart" className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] flex flex-col scroll-mt-4 rounded-xl border border-slate-200 bg-white min-w-0" aria-label="Quotation cart">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-blue-600" aria-hidden="true" />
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
                    <p className="text-sm font-semibold text-slate-900 leading-snug">{p?.serviceName ?? line.packageId}</p>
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
                  <span className="ml-auto text-sm font-semibold text-slate-900">{p?.price === null ? <Pending /> : inr(perLine(index))}</span>
                </div>
              </div>
            );
          })}
        </div>
        <dl className="px-4 py-3 border-t border-slate-100 text-sm space-y-1">
          <div className="flex justify-between text-slate-500"><dt>Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
          {totals.discount > 0 && <div className="flex justify-between text-slate-500"><dt>Discount</dt><dd>- {inr(totals.discount)}</dd></div>}
          {gstApplicable && <div className="flex justify-between text-slate-500"><dt>GST</dt><dd>{inr(totals.tax)}</dd></div>}
          <div className="flex justify-between pt-1.5 border-t border-slate-100 text-base font-bold text-slate-900"><dt>Total</dt><dd className="text-blue-700">{inr(totals.total)}</dd></div>
        </dl>
        {!readOnly && (onSaveDraft || onReview) && (
          <div className="px-4 pb-4 grid grid-cols-2 gap-2">
            {onSaveDraft && <button type="button" className={`${tcBtn.secondary} h-10 px-2`} disabled={busy} onClick={onSaveDraft}>Save Draft</button>}
            {onReview && <button type="button" className={`${tcBtn.primary} h-10 px-2`} disabled={busy || lines.length === 0} onClick={onReview}>{reviewLabel ?? 'Review Quotation'}</button>}
          </div>
        )}
      </aside>
    </div>
  );
};
