import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import type { ProposalRecommendation } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { proposalsApi } from '../../lib/api/proposals';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';

type Row = { ref: string; include: boolean; requestPrice: boolean; price: string };
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const toRow = (r: ProposalRecommendation): Row => ({ ref: r.ref, include: r.include, requestPrice: r.requestPrice, price: r.associatePrice === null ? '' : String(r.associatePrice) });

/** What the client will see for one row, from the BA's current entries (the database applies the same rule on save and publish). */
function clientSees(r: ProposalRecommendation, row: Row): string {
  if (!row.include) return 'Not shown to the client';
  if (r.product === 'NONE') return 'Client sees the problem; no Amuwa product to add yet';
  const typed = Number(row.price);
  const price = row.requestPrice ? null : row.price && typed > 0 ? Math.max(typed, r.standardPrice ?? r.priceFrom ?? 0) : r.standardPrice;
  return price === null ? 'Client sees Request Price' : `Client sees ${inr(price)} with + Add to Cart`;
}

/**
 * Additional Recommended Services: the research problems (and catalogue suggestions) outside this quotation, for the Business Associate to price.
 * Optional: the quotation can be finalised and published without them, and they are never added to it. A service with no standard price gets the
 * BA's selling price (no approval step, the same rule as the quotation); left empty, the client sees "Request Price". Shown after the next publish.
 */
export const ProposalRecommendations: React.FC<{ proposalId: string; editable: boolean; onSaved: () => void }> = ({ proposalId, editable, onSaved }) => {
  const [items, setItems] = useState<ProposalRecommendation[] | null | undefined>(undefined);
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);

  const take = (list: ProposalRecommendation[]) => { setItems(list); setRows(list.map(toRow)); setDirty(false); };
  const load = useCallback(() => {
    setError(null);
    proposalsApi.recommendations(proposalId).then(take, err => { setItems(null); setError(errorMessage(err)); });
  }, [proposalId]);
  useEffect(load, [load]);

  const set = (ref: string, patch: Partial<Row>) => { setRows(rs => rs.map(r => (r.ref === ref ? { ...r, ...patch } : r))); setDirty(true); setNotice(null); };
  const onSave = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      take(await proposalsApi.setRecommendations(proposalId, rows.map(r => ({ ref: r.ref, include: r.include, requestPrice: r.requestPrice, price: r.price.trim() === '' ? null : Number(r.price) }))));
      setNotice('Saved. Publish again to show these to the client.');
      onSaved();
    } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(false); }
  };

  if (items === undefined) return <Spinner label="Loading the recommended services…" />;
  return (
    <section className="space-y-2" aria-labelledby="pp-recs" data-testid="ba-recommendations">
      <h3 id="pp-recs" className="text-sm font-bold text-slate-900 flex items-center gap-1.5"><Lightbulb className="w-4 h-4 text-amber-500" aria-hidden="true" /> Additional Recommended Services <span className="text-xs font-semibold text-slate-500">· optional</span></h3>
      <p className="text-xs text-slate-500">New services for the problems the research found, never one already in this quotation. They are offered to the client as optional extras and are not added to the quotation. Where there is no standard price, enter your selling price; leave it empty and the client sees Request Price.</p>
      {error && <ErrorBanner message={error} />}
      {notice && <div role="status" className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>}
      {items && items.length === 0 && <p className="text-sm text-slate-600">No additional services: the saved research found nothing outside this quotation, or no research is saved yet.</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {items.map(r => {
            const row = rows.find(x => x.ref === r.ref) ?? toRow(r);
            const id = `pp-rec-${r.ref.replace(/[^A-Za-z0-9]/g, '-')}`;
            return (
              <li key={r.ref} className={`p-3 grid gap-2 md:grid-cols-[1fr_1fr_auto] md:items-start text-sm ${row.include ? '' : 'opacity-60'}`}>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{r.challenge ? 'Identified problem' : 'Growth opportunity'}</p>
                  <p className="text-slate-800 break-words">{r.challenge || r.benefit}</p>
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Recommended solution</p>
                  <p className="font-semibold text-slate-900">{r.service}{r.plan ? <span className="font-normal text-slate-500"> · {r.plan}</span> : null}</p>
                  {r.product === 'NONE' ? <p className="text-xs text-amber-700">No Amuwa catalogue product for this service yet.</p>
                    : r.standardPrice === null ? <p className="text-xs text-amber-700">{r.priceFrom ? `Starts at ${inr(r.priceFrom)}: set the price, or the client asks for it` : 'Standard package price unavailable'}</p>
                    : <p className="text-xs text-slate-600">Standard price {inr(r.standardPrice)}</p>}
                </div>
                <div className="space-y-1.5 md:w-56">
                  {r.product !== 'NONE' && (
                    <label htmlFor={id} className="block text-xs font-medium text-slate-600">{r.standardPrice === null ? 'Optional selling price (₹)' : 'Selling price (₹, at or above standard)'}
                      <input id={id} type="number" inputMode="numeric" min={r.standardPrice ?? r.priceFrom ?? 1} step="1" className={tcInput} disabled={!editable || busy || row.requestPrice}
                        placeholder={r.standardPrice === null ? 'Not set' : String(r.standardPrice)} value={row.price} onChange={e => set(r.ref, { price: e.target.value })} />
                    </label>
                  )}
                  <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" className="rounded border-slate-300" disabled={!editable || busy} checked={row.include} onChange={e => set(r.ref, { include: e.target.checked })} /> Include as optional recommendation</label>
                  {r.product !== 'NONE' && <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" className="rounded border-slate-300" disabled={!editable || busy} checked={row.requestPrice} onChange={e => set(r.ref, { requestPrice: e.target.checked })} /> Client must request pricing</label>}
                  <p className="text-[11px] text-slate-500" data-testid="client-sees">{clientSees(r, row)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editable && items && items.length > 0 && (
        <button type="button" className={tcBtn.secondary} disabled={busy || !dirty} onClick={() => void onSave()}>{busy ? 'Saving…' : 'Save recommendations'}</button>
      )}
    </section>
  );
};
