import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogPackage } from '../../../shared/contracts';
import type { LeadPricePreview, LeadPriceVersions, PriceLine } from '../../../shared/leadPricing';
import { leadPricingApi } from '../../lib/api/leadPricing';
import { catalogApi } from '../../lib/api/proposals';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill, selectCls } from '../team-member/pipeline/shared';

const inr = (n: number) => `Rs ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n)}`;
const inputCls = `${selectCls} w-full`;
interface Row { packageId: string; quantity: string; discountPct: string }
const emptyRow = (): Row => ({ packageId: '', quantity: '1', discountPct: '' });

const LinesTable: React.FC<{ lines: PriceLine[]; gst: boolean }> = ({ lines, gst }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-[11px]">
      <thead>
        <tr className="text-left text-slate-500">
          <th className="py-1 pr-2 font-semibold">Package</th><th className="py-1 pr-2 font-semibold text-right">Qty</th>
          <th className="py-1 pr-2 font-semibold text-right">Price</th><th className="py-1 pr-2 font-semibold text-right">Discount</th>
          {gst && <th className="py-1 pr-2 font-semibold text-right">GST</th>}<th className="py-1 font-semibold text-right">Total</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(l => (
          <tr key={l.position} className="border-t border-slate-100 text-slate-800">
            <td className="py-1 pr-2">{l.name}{l.planLabel ? ` (${l.planLabel})` : ''}</td>
            <td className="py-1 pr-2 text-right">{l.quantity}</td>
            <td className="py-1 pr-2 text-right">{inr(l.unitPrice)}</td>
            <td className="py-1 pr-2 text-right">{l.discountPct > 0 ? `${l.discountPct} % (${inr(l.discount)})` : '-'}</td>
            {gst && <td className="py-1 pr-2 text-right">{l.gstRate} % ({inr(l.gst)})</td>}
            <td className="py-1 text-right font-semibold">{inr(l.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const Totals: React.FC<{ t: { subtotal: number; discountTotal: number; taxTotal: number; total: number; needsApproval: boolean }; gst: boolean; testid: string }> = ({ t, gst, testid }) => (
  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1" data-testid={testid}>
    <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{inr(t.subtotal)}</span></div>
    {t.discountTotal > 0 && <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>- {inr(t.discountTotal)}</span></div>}
    {gst && <div className="flex justify-between"><span className="text-slate-500">GST</span><span>{inr(t.taxTotal)}</span></div>}
    <div className="flex justify-between font-bold text-slate-900"><span>Total</span><span>{inr(t.total)}</span></div>
    {t.needsApproval && <p className="text-[11px] text-orange-700">A discount needs the Department Head's approval on the quotation before the customer sees any price.</p>}
  </div>
);

/**
 * Price versions of a lead (docs/LEAD_PRICE_VERSIONS.md). The browser sends only package, quantity, discount % and GST yes/no: the database works every number
 * out from the catalogue, so what is shown here is the database's answer. A version is an internal working price: the customer only ever sees a quotation.
 */
export const PricingTab: React.FC<{ leadId: string; /** Raised by "Add package & price": puts the cursor in the form. */ start?: number }> = ({ leadId, start = 0 }) => {
  const [prices, setPrices] = useState<LeadPriceVersions | null>(null);
  const [packages, setPackages] = useState<CatalogPackage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [gst, setGst] = useState(true);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<LeadPricePreview | null>(null);
  const [priceBusy, setPriceBusy] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const load = useCallback(() => {
    leadPricingApi.prices(leadId).then(d => {
      setPrices(d);
      setError(null);
      if (d.canView) catalogApi.list().then(c => setPackages(c.items), () => setPackages([]));
    }, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(load, [load]);
  const first = useRef<HTMLSelectElement>(null);
  const ready = !!prices?.canEdit;
  useEffect(() => { if (start && ready) first.current?.focus(); }, [start, ready]);

  const sellable = useMemo(() => packages.filter(p => p.isActive && p.purchasable && p.price !== null), [packages]);
  const current = prices?.items.find(v => v.status === 'CURRENT') ?? null;

  const body = () => ({
    gstApplicable: gst,
    reason: reason.trim() || undefined,
    items: rows.map(r => ({ packageId: r.packageId, quantity: Number(r.quantity), discountPct: r.discountPct === '' ? undefined : Number(r.discountPct) }))
  });
  const setRow = (i: number, patch: Partial<Row>) => { setRows(rs => rs.map((r, n) => (n === i ? { ...r, ...patch } : r))); setPreview(null); };
  const rowsReady = rows.length > 0 && rows.every(r => r.packageId && Number(r.quantity) > 0);

  const work = async () => {
    setPriceBusy(true); setPriceError(null);
    try { setPreview(await leadPricingApi.preview(leadId, body())); } catch (err) { setPriceError(userMessage(err)); setPreview(null); } finally { setPriceBusy(false); }
  };
  const savePrice = async () => {
    setPriceBusy(true); setPriceError(null);
    try {
      setPrices(await leadPricingApi.savePrice(leadId, body()));
      setPreview(null); setRows([emptyRow()]); setReason('');
    } catch (err) { setPriceError(userMessage(err)); } finally { setPriceBusy(false); }
  };

  if (!prices && error) return <ErrorBanner message={error} />;
  if (!prices) return <p className="text-xs text-slate-500">Loading prices...</p>;

  return (
    <div className="space-y-6" data-testid="pricing-tab">
      {error && <ErrorBanner message={error} />}

      <section aria-labelledby="price-h" className="space-y-3" data-testid="price-section">
        <h3 id="price-h" className="text-xs font-bold text-slate-800">Package and pricing</h3>
        {!prices.canView ? (
          <p className="text-xs text-slate-500" data-testid="price-closed">The price list is not open to your role. Ask your Team Lead for a price.</p>
        ) : (
          <>
            <p className="text-[11px] text-slate-500">Prices and GST come from the catalogue. This is an internal working price: the customer only sees a quotation.</p>
            {prices.canEdit && (
              <div className="rounded-xl border border-slate-200 p-3 space-y-3" role="group" aria-label="Work out a price" data-testid="price-form">
                {rows.map((r, i) => (
                  <div key={i} className="grid grid-cols-[1fr_5rem_5rem_auto] gap-2 items-end">
                    <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                      <span>Package {i + 1}</span>
                      <select ref={i === 0 ? first : undefined} className={inputCls} value={r.packageId} onChange={e => setRow(i, { packageId: e.target.value })} disabled={priceBusy} data-testid={`price-package-${i}`}>
                        <option value="">Choose</option>
                        {sellable.map(p => <option key={p.packageId} value={p.packageId}>{p.serviceName}{p.planLabel ? ` · ${p.planLabel}` : ''} ({inr(p.price ?? 0)})</option>)}
                      </select>
                    </label>
                    <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                      <span>Qty</span>
                      <input type="number" min={1} className={inputCls} value={r.quantity} onChange={e => setRow(i, { quantity: e.target.value })} disabled={priceBusy} data-testid={`price-qty-${i}`} />
                    </label>
                    <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                      <span>Disc. %</span>
                      <input type="number" min={0} max={100} className={inputCls} value={r.discountPct} onChange={e => setRow(i, { discountPct: e.target.value })} disabled={priceBusy} data-testid={`price-disc-${i}`} />
                    </label>
                    <button type="button" className={btn.secondary} onClick={() => { setRows(rs => rs.filter((_, n) => n !== i)); setPreview(null); }} disabled={priceBusy || rows.length === 1} aria-label={`Remove package ${i + 1}`}>Remove</button>
                  </div>
                ))}
                <button type="button" className={btn.secondary} onClick={() => setRows(rs => [...rs, emptyRow()])} disabled={priceBusy || rows.length >= 30} data-testid="price-add-row">Add a package</button>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input type="checkbox" checked={gst} onChange={e => { setGst(e.target.checked); setPreview(null); }} disabled={priceBusy} data-testid="price-gst" /> GST applies
                </label>
                {current && (
                  <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                    <span>Why is the price changing? *</span>
                    <input className={inputCls} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} disabled={priceBusy} data-testid="price-reason" />
                  </label>
                )}
                {priceError && <ErrorBanner message={priceError} />}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btn.secondary} onClick={() => void work()} disabled={priceBusy || !rowsReady} data-testid="price-preview">Work out the price</button>
                  <button type="button" className={btn.primary} onClick={() => void savePrice()} disabled={priceBusy || !preview || (!!current && reason.trim().length < 3)} data-testid="price-save">
                    {priceBusy ? 'Saving...' : `Save as version ${(prices.items[0]?.version ?? 0) + 1}`}
                  </button>
                </div>
                {preview && (
                  <div className="space-y-2" data-testid="price-preview-result">
                    <LinesTable lines={preview.lines} gst={gst} />
                    <Totals t={preview} gst={gst} testid="price-preview-totals" />
                  </div>
                )}
              </div>
            )}
            {prices.items.length === 0 ? (
              <p className="text-xs text-slate-500" data-testid="price-empty">No price has been worked out for this lead yet.</p>
            ) : (
              <ol className="space-y-3" aria-label="Price versions" data-testid="price-list">
                {prices.items.map(v => (
                  <li key={v.id} className="rounded-xl border border-slate-200 p-3 space-y-2" data-testid={`price-version-${v.version}`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">Version {v.version}</span>
                      <Pill tone={v.status === 'CURRENT' ? 'green' : 'slate'}>{v.status === 'CURRENT' ? 'Current' : 'Superseded'}</Pill>
                      <span className="text-slate-500">{v.by ?? 'Someone'} · {fmtDateTime(v.at)}</span>
                    </div>
                    <LinesTable lines={v.lines} gst={v.gstApplicable} />
                    <Totals t={v} gst={v.gstApplicable} testid={`price-totals-${v.version}`} />
                    {v.previousTotal !== null && <p className="text-[11px] text-slate-600">Was {inr(v.previousTotal)}{v.reason ? `. Reason: ${v.reason}` : ''}</p>}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>
    </div>
  );
};
