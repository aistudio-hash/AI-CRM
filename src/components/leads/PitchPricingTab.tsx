import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { CatalogPackage } from '../../../shared/contracts';
import {
  PITCH_STAGE_LABELS, PITCH_STAGES_ENTERABLE, type LeadPitches, type LeadPricePreview, type LeadPriceVersions, type PitchStage, type PitchStageEnterable, type PriceLine
} from '../../../shared/leadPricing';
import { leadPricingApi } from '../../lib/api/leadPricing';
import { catalogApi } from '../../lib/api/proposals';
import { userMessage } from '../../lib/feedback/errors';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, ErrorBanner, Pill, selectCls, useServiceCatalog } from '../team-member/pipeline/shared';

const inr = (n: number) => `Rs ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n)}`;
const STAGE_TONE: Record<PitchStage, 'slate' | 'indigo' | 'orange' | 'green' | 'red'> = {
  PITCHED: 'indigo', DECLINED: 'red', QUOTED: 'orange', PURCHASED: 'green', ACTIVATED: 'green'
};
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
 * Product pitch records and price versions of a lead (docs/LEAD_PITCH_PRICING.md). A pitch is recorded by a person; quoted, purchased and activated are written by
 * the quotation, payment and activation steps. The browser sends only package, quantity, discount % and GST yes/no: the database works every number out from the
 * catalogue, so what is shown here is the database's answer. A version is an internal working price: the customer only ever sees a quotation.
 */
export const PitchPricingTab: React.FC<{ leadId: string }> = ({ leadId }) => {
  const { items: services } = useServiceCatalog();
  const [pitches, setPitches] = useState<LeadPitches | null>(null);
  const [prices, setPrices] = useState<LeadPriceVersions | null>(null);
  const [packages, setPackages] = useState<CatalogPackage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [service, setService] = useState('');
  const [pkg, setPkg] = useState('');
  const [stage, setStage] = useState<PitchStageEnterable>('PITCHED');
  const [notes, setNotes] = useState('');
  const [pitchBusy, setPitchBusy] = useState(false);
  const [pitchError, setPitchError] = useState<string | null>(null);

  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [gst, setGst] = useState(true);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<LeadPricePreview | null>(null);
  const [priceBusy, setPriceBusy] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const load = useCallback(() => {
    leadPricingApi.pitches(leadId).then(d => { setPitches(d); setError(null); }, e => setError(userMessage(e)));
    leadPricingApi.prices(leadId).then(d => {
      setPrices(d);
      if (d.canView) catalogApi.list().then(c => setPackages(c.items), () => setPackages([]));
    }, e => setError(userMessage(e)));
  }, [leadId]);
  useEffect(load, [load]);

  const sellable = useMemo(() => packages.filter(p => p.isActive && p.purchasable && p.price !== null), [packages]);
  const servicePackages = useMemo(() => packages.filter(p => p.isActive && p.purchasable && p.serviceCode === service), [packages, service]);
  const current = prices?.items.find(v => v.status === 'CURRENT') ?? null;

  const body = () => ({
    gstApplicable: gst,
    reason: reason.trim() || undefined,
    items: rows.map(r => ({ packageId: r.packageId, quantity: Number(r.quantity), discountPct: r.discountPct === '' ? undefined : Number(r.discountPct) }))
  });
  const setRow = (i: number, patch: Partial<Row>) => { setRows(rs => rs.map((r, n) => (n === i ? { ...r, ...patch } : r))); setPreview(null); };
  const rowsReady = rows.length > 0 && rows.every(r => r.packageId && Number(r.quantity) > 0);

  const savePitch = async (e: React.FormEvent) => {
    e.preventDefault();
    setPitchBusy(true); setPitchError(null);
    try {
      setPitches(await leadPricingApi.addPitch(leadId, { serviceCode: service, packageId: pkg || undefined, stage, notes: notes.trim() || undefined }));
      setService(''); setPkg(''); setStage('PITCHED'); setNotes('');
    } catch (err) { setPitchError(userMessage(err)); } finally { setPitchBusy(false); }
  };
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

  if (!pitches && !prices && error) return <ErrorBanner message={error} />;
  if (!pitches || !prices) return <p className="text-xs text-slate-500">Loading pitch and pricing...</p>;

  return (
    <div className="space-y-6" data-testid="pitch-pricing">
      {error && <ErrorBanner message={error} />}

      <section aria-labelledby="pitch-h" className="space-y-3" data-testid="pitch-section">
        <h3 id="pitch-h" className="text-xs font-bold text-slate-800">Product pitch</h3>
        {pitches.latest.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Where each product stands" data-testid="pitch-latest">
            {pitches.latest.map(l => <li key={l.serviceCode}><Pill tone={STAGE_TONE[l.stage]}>{l.serviceName}: {PITCH_STAGE_LABELS[l.stage]}</Pill></li>)}
          </ul>
        )}
        {pitches.canAdd && (
          <form onSubmit={e => void savePitch(e)} className="rounded-xl border border-slate-200 p-3 space-y-3" aria-label="Record a pitch" data-testid="pitch-form">
            <div className="grid sm:grid-cols-3 gap-3">
              <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                <span>Product *</span>
                <select className={inputCls} value={service} onChange={e => { setService(e.target.value); setPkg(''); }} disabled={pitchBusy} data-testid="pitch-service">
                  <option value="">Choose</option>
                  {services.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                <span>Package (optional)</span>
                <select className={inputCls} value={pkg} onChange={e => setPkg(e.target.value)} disabled={pitchBusy || servicePackages.length === 0} data-testid="pitch-package">
                  <option value="">Not decided</option>
                  {servicePackages.map(p => <option key={p.packageId} value={p.packageId}>{p.serviceName}{p.planLabel ? ` · ${p.planLabel}` : ''}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
                <span>What happened *</span>
                <select className={inputCls} value={stage} onChange={e => setStage(e.target.value as PitchStageEnterable)} disabled={pitchBusy} data-testid="pitch-stage">
                  {PITCH_STAGES_ENTERABLE.map(s => <option key={s} value={s}>{s === 'PITCHED' ? 'Pitched to the customer' : 'Customer declined'}</option>)}
                </select>
              </label>
            </div>
            <label className="text-[11px] font-semibold text-slate-600 space-y-1 block">
              <span>{stage === 'DECLINED' ? 'Why did they decline? *' : 'Notes'}</span>
              <textarea className={`${inputCls} min-h-[3rem]`} value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} disabled={pitchBusy} data-testid="pitch-notes" />
            </label>
            {pitchError && <ErrorBanner message={pitchError} />}
            <button type="submit" className={btn.primary} disabled={pitchBusy || !service || (stage === 'DECLINED' && notes.trim().length < 3)} data-testid="pitch-save">
              {pitchBusy ? 'Saving...' : 'Record'}
            </button>
          </form>
        )}
        {pitches.items.length === 0 ? (
          <p className="text-xs text-slate-500" data-testid="pitch-empty">No product has been pitched to this lead yet.</p>
        ) : (
          <ol className="space-y-2" aria-label="Pitch history" data-testid="pitch-list">
            {pitches.items.map(i => (
              <li key={i.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{i.serviceName}</span>
                  <Pill tone={STAGE_TONE[i.stage]}>{PITCH_STAGE_LABELS[i.stage]}</Pill>
                  <span className="text-slate-500">{i.by ?? 'Someone'} · {fmtDateTime(i.at)}</span>
                </div>
                {i.notes && <p className="text-slate-700 whitespace-pre-line break-words">{i.notes}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>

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
                      <select className={inputCls} value={r.packageId} onChange={e => setRow(i, { packageId: e.target.value })} disabled={priceBusy} data-testid={`price-package-${i}`}>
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
