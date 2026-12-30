import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type { CatalogPackage } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { catalogApi } from '../../lib/api/proposals';
import { parseCatalogWorkbook, type CatalogParse } from '../../lib/catalogWorkbook';
import { readXlsx } from '../../lib/xlsxReader';
import { Card, CardHead } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { CATEGORY_LABEL, planText, rangeText } from './CatalogCart';

/**
 * The package catalogue of the quotation cart (Super Admin and the Sales Department Head; the database checks). Import the pricing workbook
 * (adds and updates by package ID, never deletes), and confirm a price where the workbook has none. Unpriced packages can sit in a draft but
 * block finalising and publishing until a price is confirmed here.
 */
export const CatalogManager: React.FC = () => {
  const [items, setItems] = useState<CatalogPackage[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [parsed, setParsed] = useState<CatalogParse | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(true);
  const lock = useRef(false);
  const load = useCallback(() => { catalogApi.list().then(c => { setItems(c.items); setCanManage(c.canManage); }, () => setItems([])); }, []);
  useEffect(load, [load]);
  const act = async (name: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(name); setError(null); setNotice(null);
    try { await fn(); } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(null); }
  };
  const onFile = (f: File | undefined) => f && act('read', async () => { setParsed(parseCatalogWorkbook(await readXlsx(f))); });
  const onImport = () => act('import', async () => {
    if (!parsed) return;
    const r = await catalogApi.import(parsed.rows);
    setNotice(`Imported: ${r.added} added, ${r.updated} updated. The catalogue now holds ${r.total} packages.`);
    setParsed(null); load();
  });
  const onPrice = (p: CatalogPackage) => act(p.packageId, async () => {
    const v = edit[p.packageId];
    if (v === undefined || v === '' || !(Number(v) >= 0)) throw new Error(`Enter the confirmed price of ${p.packageId}.`);
    await catalogApi.setPrice(p.packageId, { price: Number(v), gstRate: p.gstRate, maxDiscountPct: p.maxDiscountPct, isActive: p.isActive });
    setNotice(`${p.packageId}: price confirmed.`); load();
  });

  if (items === null) return <Card><Spinner label="Loading the package catalogue…" /></Card>;
  if (!canManage) return null;
  const pending = items.filter(p => p.isActive && p.purchasable && p.price === null);
  const shown = onlyPending ? pending : items;
  return (
    <Card>
      <CardHead title="Package catalogue (quotation cart)" hint={`${items.filter(p => p.isActive).length} packages · ${pending.length} waiting for a confirmed price`} />
      <div className="px-5 pb-5 space-y-4">
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}
        <div className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 space-y-2">
          <p>Import the pricing workbook (.xlsx). Each sheet needs a heading row with <b>Package ID</b>, <b>Service</b>, <b>Plan</b> (Monthly, Semi-Annual, Annual, One-time, Per template, Quantity) and <b>Price</b>; optional: Category (or the sheet name), GST, Max discount, Tier, Message type, Rate per message, Notes. An empty price stays pending. Rows are added or updated by package ID; nothing is deleted.</p>
          <label className={`${tcBtn.secondary} cursor-pointer inline-flex`}><Upload className="w-4 h-4" aria-hidden="true" /> {busy === 'read' ? 'Reading…' : 'Choose workbook'}
            <input type="file" accept=".xlsx" className="sr-only" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
          {parsed && (
            <div className="space-y-2">
              <p className="font-semibold text-slate-900">{parsed.rows.length} packages read: {(Object.keys(parsed.byCategory) as (keyof typeof parsed.byCategory)[]).map(k => `${CATEGORY_LABEL[k]} ${parsed.byCategory[k]}`).join(' · ')}
                {' · '}{parsed.rows.filter(r => !r.purchasable).length} policy rows · {parsed.rows.filter(r => r.purchasable && r.price === undefined).length} without a price</p>
              {parsed.problems.length > 0 && <ul className="text-xs text-amber-800 bg-amber-50 rounded-lg p-2 max-h-40 overflow-y-auto list-disc pl-5">{parsed.problems.map((x, i) => <li key={i}>{x}</li>)}</ul>}
              <button type="button" className={tcBtn.primary} disabled={busy !== null || parsed.rows.length === 0} onClick={() => void onImport()}>{busy === 'import' ? 'Importing…' : `Import ${parsed.rows.length} packages`}</button>
            </div>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="rounded border-slate-300" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} /> Show only packages waiting for a price</label>
        {shown.length === 0 ? <p className="text-sm text-slate-500">{items.length === 0 ? 'The catalogue is empty: import the pricing workbook.' : 'Every package has a confirmed price.'}</p> : (
          <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
            <table className="w-full text-left text-sm min-w-[760px]">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">{['Package', 'Service', 'Category', 'Plan', 'Price', ''].map(h => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(p => (
                  <tr key={p.packageId}>
                    <td className="px-3 py-2 font-mono text-xs">{p.packageId}</td>
                    <td className="px-3 py-2">{p.serviceName}{!p.purchasable ? <div className="text-[11px] text-slate-500">Policy: {p.policyNote || 'not sold'}</div>
                      : <div className={`text-[11px] ${p.isActive ? 'text-slate-500' : 'text-rose-700'}`}>{[p.isActive ? null : 'No longer sold.', p.price === null && rangeText(p), p.policyNote].filter(Boolean).join(' ')}</div>}</td>
                    <td className="px-3 py-2">{CATEGORY_LABEL[p.category]}</td>
                    <td className="px-3 py-2">{planText(p)}{p.ratePerMessage !== null ? ` · ₹${p.ratePerMessage}/msg` : ''}</td>
                    <td className="px-3 py-2">{!p.purchasable ? '-' : <input type="number" min="0" step="0.01" className={`${tcInput} w-32`} value={edit[p.packageId] ?? (p.price === null ? '' : String(p.price))} onChange={e => setEdit(x => ({ ...x, [p.packageId]: e.target.value }))} aria-label={`Confirmed price of ${p.packageId}`} />}</td>
                    <td className="px-3 py-2">{p.purchasable && <button type="button" className={tcBtn.row} disabled={busy !== null || edit[p.packageId] === undefined} onClick={() => void onPrice(p)}>{busy === p.packageId ? 'Saving…' : 'Confirm price'}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
};
