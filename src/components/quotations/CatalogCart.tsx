import React, { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ChevronUp, Minus, Plus, Search, ShoppingCart, Trash2, X } from 'lucide-react';
import type { CatalogCategory, CatalogPackage } from '../../../shared/contracts';
import { inr as money } from '../business-associate/ui';
import { lockScroll } from '../../lib/scrollLock';
import { tcBtn, tcInput } from '../telecaller/ui';
import { serviceIcon } from './serviceIcon';

/** One cart line as the quotation editor keeps it (a catalogue line: the database prices it from the package). */
export interface CartLine { packageId: string; quantity: string; discountPct: string; description: string; unitPrice: string }

export const CATEGORY_LABEL: Record<CatalogCategory, string> = { AUTOMATION: 'Automation', CHANNEL: 'Channel', RECHARGE: 'Recharges Plan', ADDON: 'Add-ons' };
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
const boxLabel = (p: CatalogPackage) => (p.category === 'RECHARGE' && p.messageType) || (SUBSCRIPTION.has(p.plan) ? PLAN_LABEL[p.plan] : planText(p));

/**
 * The package catalogue and the quotation's cart (docs/QUOTATION_CART_AND_PROPOSALS.md, "Compact catalogue and one action area"), shared by every
 * quotation editor. Three parts, laid out by QuotationEditor: the catalogue cards, the cart (a sticky rail on a desktop, a sheet below 1024 px) and the
 * bar that opens the sheet. Figures are an estimate while typing; the database prices every package from the catalogue.
 */
export interface CartEntry { index: number; line: CartLine }
export interface CartTotals { subtotal: number; discount: number; tax: number; total: number }
const CATEGORIES: CatalogCategory[] = ['AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON'];
/** Whole rupees without ".00": the cards and the cart are read at a glance. */
const inr = (n: number) => money(n).replace(/\.00$/, '');
const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

const DESKTOP = '(min-width: 1024px)';
const watchDesktop = (cb: () => void) => { const m = window.matchMedia(DESKTOP); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
/** One cart on the page at a time: beside the editor, or in the sheet. */
export const useCartBeside = () => useSyncExternalStore(watchDesktop, () => window.matchMedia(DESKTOP).matches, () => true);

// ---------------------------------------------------------------------------------------------------------------------------- the catalogue
interface CatalogueProps {
  catalog: CatalogPackage[];
  lines: CartEntry[];
  onAdd: (packageId: string) => void;
  /** a save is running: nothing can be added meanwhile, and the cards stay where they are */
  disabled?: boolean;
  /** shown in place of the cards when the catalogue is empty or could not be loaded */
  emptyNote?: string;
  /** Business Associate: a package with no standard price is priced in the cart */
  editPrice?: boolean;
}

export const Catalogue: React.FC<CatalogueProps> = ({ catalog, lines, onAdd, disabled, emptyNote, editPrice }) => {
  const [category, setCategory] = useState<CatalogCategory | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const quantity = useMemo(() => new Map(lines.map(l => [l.line.packageId, l.line.quantity])), [lines]);

  // one card per service that can be sold (the sheet's floor-price rule rows are enforced by the database, not shown as products)
  const found = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, CatalogPackage[]>();
    for (const p of catalog) {
      if (!p.purchasable) continue;
      if (needle && !p.serviceName.toLowerCase().includes(needle) && !p.packageId.toLowerCase().includes(needle)) continue;
      const k = `${p.category}|${p.serviceName}`;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()].map(([key, pkgs]) => {
      const single = singleBilling(pkgs);
      return { key, name: pkgs[0].serviceName, category: pkgs[0].category, single, pkgs: single ? pkgs.slice(0, 1) : pkgs };
    });
  }, [catalog, q]);
  const shown = CATEGORIES.filter(c => category === 'ALL' || c === category).map(c => ({ category: c, services: found.filter(g => g.category === c) })).filter(c => c.services.length);

  if (catalog.length === 0) return <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-700">{emptyNote ?? 'The price list is not loaded yet.'}</p>;
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input className={`${tcInput} pl-10 pr-11`} value={q} maxLength={80} onChange={e => setQ(e.target.value)} placeholder="Search services" aria-label="Search services" />
          {q && <button type="button" className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" onClick={() => setQ('')} aria-label="Clear search"><X className="h-4 w-4" aria-hidden="true" /></button>}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Service categories">
          {(['ALL', ...CATEGORIES] as const).map(c => {
            const on = category === c, n = c === 'ALL' ? found.length : found.filter(g => g.category === c).length;
            return (
              <button key={c} type="button" aria-pressed={on} onClick={() => setCategory(c)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold lg:h-8 lg:px-3 ${on ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}>
                {c === 'ALL' ? 'All' : CATEGORY_LABEL[c]} <span className={`text-[11px] font-medium tabular-nums ${on ? 'text-blue-700' : 'text-slate-500'}`}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      {shown.length === 0 && (
        <div className="py-8 text-center text-sm text-slate-600" role="status">
          {q.trim() ? <>No service matches “{q.trim()}”{category === 'ALL' ? '' : ` in ${CATEGORY_LABEL[category]}`}.</> : 'No service in this category.'}
          <button type="button" className={`${tcBtn.link} ml-2`} onClick={() => { setQ(''); setCategory('ALL'); }}>Show all services</button>
        </div>
      )}
      {shown.map(section => (
        <section key={section.category} aria-label={CATEGORY_LABEL[section.category]}>
          {category === 'ALL' && <h3 className="mb-2 text-[13px] font-bold text-slate-700">{CATEGORY_LABEL[section.category]}</h3>}
          {/* as many columns as fit the space beside the cart, whatever the sidebar takes */}
          <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 15rem), 1fr))' }}>
            {section.services.map(g => {
              const pick = g.pkgs.find(p => p.packageId === chosen[g.key]) ?? g.pkgs[0];
              const added = g.pkgs.some(p => quantity.has(p.packageId));
              const have = quantity.get(pick.packageId);
              const Icon = serviceIcon(g.name, g.category);
              return (
                <article key={g.key} data-testid="service-card"
                  className={`flex flex-col gap-2.5 rounded-xl border bg-white p-3 transition-[border-color,box-shadow] duration-150 hover:shadow-[0_4px_14px_rgba(15,23,42,0.07)] ${added ? 'border-blue-500' : 'border-slate-200 hover:border-slate-300'}`}>
                  <div className="flex items-start gap-2.5">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                    <h4 className="min-w-0 flex-1 self-center break-words text-sm font-bold leading-snug text-slate-900">{g.name}</h4>
                    {added && <span className="mt-1.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white" title="In the cart"><Check className="h-3 w-3" aria-hidden="true" /><span className="sr-only">In the cart</span></span>}
                  </div>
                  {g.pkgs.length > 1 ? (
                    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`${g.name} packages`}>
                      {g.pkgs.map(p => {
                        const on = pick.packageId === p.packageId;
                        return (
                          <button key={p.packageId} type="button" role="radio" aria-checked={on} aria-label={boxLabel(p)} title={p.price === null ? undefined : inr(p.price)}
                            onClick={() => setChosen(c => ({ ...c, [g.key]: p.packageId }))}
                            className={`h-10 flex-auto whitespace-nowrap rounded-lg border px-2 text-xs font-semibold lg:h-7 ${on ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}>
                            {boxLabel(p)}
                          </button>
                        );
                      })}
                    </div>
                  ) : <p className="text-xs text-slate-600">{g.single ? (g.single === 'One-time' ? 'One-time service' : g.single) : boxLabel(pick)}</p>}
                  <div className="mt-auto flex items-center justify-between gap-2">
                    {pick.price === null ? <span className="text-xs font-medium text-slate-600">{editPrice ? 'Set price in cart' : 'Price pending'}</span>
                      : <span className="text-[17px] font-extrabold tabular-nums text-slate-900">{inr(pick.price)}</span>}
                    <button type="button" disabled={disabled} onClick={() => onAdd(pick.packageId)} aria-label={`${have ? 'Add more' : 'Add'} ${g.name} ${planText(pick)} to cart`}
                      className={`inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-lg px-3 text-[13px] font-bold disabled:opacity-50 lg:h-8 ${have ? 'border border-blue-600 text-blue-700 hover:bg-blue-50' : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {have ? <>Add more <span className="tabular-nums">({have})</span></> : 'Add to Cart'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------------- the cart
interface CartProps {
  catalog: CatalogPackage[];
  lines: CartEntry[];
  /** lines that are not catalogue packages (older quotations): listed on the page, counted in the total */
  otherLines?: number;
  readOnly: boolean;
  disabled?: boolean;
  gstApplicable: boolean;
  totals: CartTotals;
  perLine: (index: number) => number;
  onChange: (index: number, patch: Partial<CartLine>) => void;
  onRemove: (index: number) => void;
  /** Business Associate: the selling price of a line can be edited (at or above the standard price) */
  editPrice?: boolean;
  /** Business Associate: GST is chosen in the cart */
  onGst?: (on: boolean) => void;
  /** every action of the draft, under the total (one place, always in view) */
  actions?: React.ReactNode;
  /** set in the sheet: a close button in the head */
  onClose?: () => void;
}

/** A key that stays with a line when another one is removed (the same package can be on an older quotation twice). */
const keyed = (lines: CartEntry[]) => {
  const seen = new Map<string, number>();
  return lines.map(l => { const n = seen.get(l.line.packageId) ?? 0; seen.set(l.line.packageId, n + 1); return { ...l, key: `${l.line.packageId}#${n}` }; });
};
const iconBtn = 'inline-flex h-11 w-11 items-center justify-center disabled:opacity-40 lg:h-8 lg:w-8';

export const QuotationCart: React.FC<CartProps> = ({ catalog, lines, otherLines = 0, readOnly, disabled, gstApplicable, totals, perLine, onChange, onRemove, editPrice, onGst, actions, onClose }) => {
  const byId = useMemo(() => new Map(catalog.map(p => [p.packageId, p])), [catalog]);
  const items = keyed(lines);
  const locked = readOnly || !!disabled;
  const count = lines.length + otherLines;
  // the lines that were there when the cart opened do not slide in; only what is added afterwards does
  const [opened] = useState(() => ({ keys: new Set(items.map(i => i.key)), total: totals.total }));
  // a removed line leaves the figures at once; its place closes a moment later (this copy holds no data of the quotation)
  const [gone, setGone] = useState<{ id: number; at: number; name: string; plan: string }[]>([]);
  const goneId = useRef(0);
  const nameOf = (l: CartLine) => byId.get(l.packageId)?.serviceName ?? l.packageId;
  const planOf = (l: CartLine) => {
    const p = byId.get(l.packageId);
    if (!p) return '';
    return singleBilling(catalog.filter(x => x.serviceName === p.serviceName && x.category === p.category)) ?? boxLabel(p);
  };
  const remove = (at: number, e: CartEntry) => {
    const id = ++goneId.current;
    setGone(g => [...g, { id, at, name: nameOf(e.line), plan: planOf(e.line) }]);
    setTimeout(() => setGone(g => g.filter(x => x.id !== id)), 220);
    opened.keys.delete(items[at].key);
    onRemove(e.index);
  };
  const closing = (here: typeof gone) => here.map(g => (
    <li key={`gone-${g.id}`} className="cart-line-out" aria-hidden="true"><div><div className="px-4 py-3 text-sm font-semibold text-slate-400">{g.name}<span className="block text-xs font-normal">{g.plan}</span></div></div></li>
  ));

  return (
    <aside id="quotation-cart" className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Quotation cart">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
        <h3 className="text-base font-extrabold text-slate-900">Your cart</h3>
        <span className="ml-auto text-xs font-medium text-slate-600" aria-live="polite">{plural(count)}</span>
        {onClose && <button type="button" className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100" onClick={onClose} aria-label="Close cart"><X className="h-5 w-5" aria-hidden="true" /></button>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {count === 0 && gone.length === 0 && (
          <div className="px-6 py-8 text-center">
            <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><ShoppingCart className="h-5 w-5" aria-hidden="true" /></span>
            <p className="mt-3 text-sm font-bold text-slate-900">{readOnly ? 'No services on this quotation' : 'Your cart is empty'}</p>
            {!readOnly && <p className="mt-1 text-xs text-slate-600">Pick a plan on a service and press Add to Cart. The total updates here.</p>}
          </div>
        )}
        <ul className="divide-y divide-slate-100">
          {items.map((e, at) => {
            const { index, line, key } = e;
            const p = byId.get(line.packageId);
            const name = nameOf(line);
            const std = p?.price ?? null;
            const sell = line.unitPrice === '' ? null : Number(line.unitPrice);
            const diff = std !== null && sell !== null ? Math.round((sell - std) * 100) / 100 : null;
            const low = std !== null && sell !== null && sell < std;
            const missing = std === null && sell === null;
            return (
              <React.Fragment key={key}>
                {closing(gone.filter(g => g.at === at))}
                <li className={opened.keys.has(key) ? '' : 'cart-line-in'}><div><div className="space-y-2 px-4 py-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-bold leading-snug text-slate-900">{name}</p>
                      {p && <p className="text-xs text-slate-600">{planOf(line)}</p>}
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{p?.price === null && !editPrice ? <span className="text-xs font-medium text-slate-600">Price pending</span> : inr(perLine(index))}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex items-center rounded-lg border border-slate-200">
                      <button type="button" className={iconBtn} disabled={locked || Number(line.quantity) <= 1} onClick={() => onChange(index, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })} aria-label={`Decrease quantity of ${name}`}><Minus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      <span className="min-w-[1.75rem] text-center text-sm font-semibold tabular-nums"><span className="sr-only">Quantity </span>{line.quantity}</span>
                      <button type="button" className={iconBtn} disabled={locked} onClick={() => onChange(index, { quantity: String((Number(line.quantity) || 0) + 1) })} aria-label={`Increase quantity of ${name}`}><Plus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                    </div>
                    {/* a discount stays possible on a priced line (it still needs the CEO's approval of the quotation) */}
                    {p?.price != null && !readOnly && (
                      <label className="inline-flex h-11 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 focus-within:border-blue-600 lg:h-8">Disc.
                        <input className="w-9 bg-transparent text-right text-xs font-semibold text-slate-900 outline-none" style={{ outline: 'none' }} inputMode="decimal" disabled={disabled} value={line.discountPct === '0' ? '' : line.discountPct} placeholder="0" aria-label={`Discount percent on ${name}`}
                          onChange={ev => onChange(index, { discountPct: ev.target.value.replace(/[^0-9.]/g, '') || '0' })} />%
                      </label>
                    )}
                    {readOnly && Number(line.discountPct) > 0 && <span className="text-xs text-slate-600">{line.discountPct}% discount</span>}
                    {!readOnly && <button type="button" className={`${iconBtn} ml-auto rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700`} disabled={disabled} onClick={() => remove(at, e)} aria-label={`Remove ${name}`}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>}
                  </div>
                  {editPrice && p && (
                    <div className="space-y-1">
                      <label className="flex items-center justify-between gap-3 text-xs font-medium text-slate-600">Selling price (₹)
                        <input className={`h-11 w-28 rounded-lg border bg-white px-2 text-right text-sm font-bold tabular-nums text-slate-900 disabled:bg-slate-50 lg:h-8 ${low || missing ? 'border-rose-500' : 'border-slate-300'}`} inputMode="decimal" disabled={locked}
                          value={line.unitPrice} placeholder={std === null ? 'Enter price' : String(std)} aria-invalid={low || missing}
                          onChange={ev => onChange(index, { unitPrice: ev.target.value.replace(/[^0-9.]/g, '') })} />
                      </label>
                      {(low || missing) && <p role="alert" className="text-xs text-rose-700">{low ? `Cannot be below the standard price ${inr(std!)}.` : 'Enter the selling price for this service.'}</p>}
                      <dl className="space-y-0.5 text-xs text-slate-600">
                        <div className="flex justify-between"><dt>Standard price</dt><dd className="tabular-nums">{std === null ? 'None' : inr(std)}</dd></div>
                        {!!diff && <div className="flex justify-between"><dt>Price difference</dt><dd className="tabular-nums">{diff > 0 ? '+' : '-'}{inr(Math.abs(diff))}</dd></div>}
                      </dl>
                    </div>
                  )}
                </div></div></li>
              </React.Fragment>
            );
          })}
          {closing(gone.filter(g => g.at >= items.length))}
        </ul>
        {otherLines > 0 && <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-600">{plural(otherLines)} from the older price list, shown on the page and counted below.</p>}
      </div>
      <div className="border-t border-slate-200 px-4 py-3">
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between text-slate-600"><dt>Subtotal</dt><dd className="tabular-nums">{inr(totals.subtotal)}</dd></div>
          {totals.discount > 0 && <div className="flex justify-between text-slate-600"><dt>Discount</dt><dd className="tabular-nums">- {inr(totals.discount)}</dd></div>}
          {onGst && <div><label className="flex min-h-[44px] items-center gap-2 text-slate-600 lg:min-h-0"><input type="checkbox" className="rounded border-slate-300" disabled={locked} checked={gstApplicable} onChange={e => onGst(e.target.checked)} /> Add GST</label></div>}
          {gstApplicable && <div className="flex justify-between text-slate-600"><dt>GST</dt><dd className="tabular-nums">{inr(totals.tax)}</dd></div>}
          <div className="flex items-baseline justify-between border-t border-slate-100 pt-2 font-extrabold text-slate-900"><dt>Total</dt>
            {/* a new key restarts the short highlight each time the figure changes */}
            <dd key={totals.total} className={`text-xl tabular-nums ${totals.total === opened.total ? '' : 'cart-total-changed'}`} data-testid="cart-total">{inr(totals.total)}</dd></div>
        </dl>
        {actions && <div className="mt-3">{actions}</div>}
      </div>
    </aside>
  );
};

// ---------------------------------------------------------------------------------------------------------------------------- phones and tablets
/** The total and the next step, above the phone's tab bar. It is part of the page's flow (sticky), so it never hides the last card. */
export const CartBar: React.FC<{ count: number; total: number; message?: { text: string; error: boolean } | null; onOpen: () => void; action: { label: string; onClick: () => void; disabled?: boolean } }> = ({ count, total, message, onOpen, action }) => (
  <div data-testid="cart-bar" className="sticky z-20 -mx-4 border-y border-slate-200 bg-white px-4 py-2.5 shadow-[0_-4px_14px_rgba(15,23,42,0.06)] sm:mx-0 sm:rounded-2xl sm:border"
    style={{ bottom: 'calc(var(--tabbar-h, 0px) + env(safe-area-inset-bottom))' }}>
    {message && <p role={message.error ? 'alert' : 'status'} className={`mb-2 text-xs font-medium ${message.error ? 'text-rose-700' : 'text-emerald-700'}`}>{message.text}</p>}
    <div className="flex items-center gap-3">
      <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`Open cart, ${plural(count)}, total ${inr(total)}`} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left">
        <span className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700"><ShoppingCart className="h-5 w-5" aria-hidden="true" />
          {count > 0 && <span key={count} className="cart-total-changed absolute -right-1.5 -top-1.5 min-w-[1.25rem] rounded-full bg-blue-600 px-1 text-center text-[11px] font-bold leading-5 text-white">{count}</span>}</span>
        <span className="min-w-0"><span className="block text-[11px] font-medium text-slate-600">Total</span><span className="block truncate text-base font-extrabold tabular-nums text-slate-900">{inr(total)}</span></span>
        <ChevronUp className="hidden h-4 w-4 shrink-0 text-slate-500 min-[380px]:block" aria-hidden="true" />
      </button>
      <button type="button" className={`${tcBtn.primary} shrink-0 max-[379px]:px-3`} disabled={action.disabled} onClick={action.onClick}>{action.label}</button>
    </div>
  </div>
);

/** The cart as a sheet from the bottom of the screen. Escape, the backdrop and the close button close it; focus stays inside and goes back. */
export const CartSheet: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const id = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const release = lockScroll();
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]')];
      if (!all.length) return;
      const edge = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === edge || (e.shiftKey && document.activeElement === box.current)) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); release(); before?.focus?.(); };
  }, []);
  return (
    <div className="cart-sheet-back fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/40" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div ref={box} id={id} role="dialog" aria-modal="true" aria-label="Your cart" tabIndex={-1} className="cart-sheet flex max-h-[88vh] w-full max-w-xl flex-col rounded-t-2xl bg-white outline-none" style={{ maxHeight: '88dvh', paddingBottom: 'env(safe-area-inset-bottom)', outline: 'none' }}>
        {children}
      </div>
    </div>
  );
};
