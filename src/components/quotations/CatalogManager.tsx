import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import type { CatalogPackage, ServiceCatalogItem } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { pipelineApi } from '../../lib/api/endpoints';
import { catalogApi } from '../../lib/api/proposals';
import { parseCatalogWorkbook, type CatalogParse } from '../../lib/catalogWorkbook';
import { readXlsx } from '../../lib/xlsxReader';
import { Card, CardHead } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { CATEGORY_LABEL, planText } from './CatalogCart';
import { PackageForm, PackageHistory } from './PackageForm';

/**
 * The package catalogue of the quotation cart (Super Admin and the Sales Department Head; the database checks). Import the pricing workbook
 * (adds and updates by package ID, never deletes), and confirm a price where the workbook has none. Unpriced packages can sit in a draft but
 * block finalising and publishing until a price is confirmed here. One package can be added or changed by hand, and every price change is kept.
 * `all`: start with the whole list (the Managing Director's page), not only the packages waiting for a price.
 */
export const CatalogManager: React.FC<{ all?: boolean }> = ({ all = false }) => {
  const [items, setItems] = useState<CatalogPackage[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [parsed, setParsed] = useState<CatalogParse | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(!all);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ what: 'add' } | { what: 'edit' | 'history'; item: CatalogPackage } | null>(null);
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const lock = useRef(false);
  const load = useCallback(() => { catalogApi.list().then(c => { setItems(c.items); setCanManage(c.canManage); }, e => { setItems([]); if (all) { setCanManage(true); setError(errorMessage(e)); } }); }, [all]);
  useEffect(load, [load]);
  useEffect(() => { pipelineApi.services().then(setServices, () => undefined); }, []);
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
  const pending = items.filter(p => p.purchasable && p.price === null);
  const term = q.trim().toLowerCase();
  const shown = (onlyPending ? pending : items).filter(p => !term || `${p.packageId} ${p.serviceName} ${CATEGORY_LABEL[p.category]}`.toLowerCase().includes(term));
  const serviceName = (code: string | null) => (code ? services.find(s => s.code === code)?.name ?? code : null);
  const siblings = (name: string) => items.filter(p => p.purchasable && p.serviceName.trim().toLowerCase() === name.trim().toLowerCase() && (open?.what !== 'edit' || p.packageId !== open.item.packageId)).length;
  const show = (o: typeof open) => { setOpen(o); setNotice(null); setError(null); };
  return (
    <Card>
      <CardHead title={all ? 'All packages' : 'Package catalogue (quotation cart)'} hint={`${items.length} packages · ${pending.length} waiting for a confirmed price`} />
      <div className="px-5 pb-5 space-y-4">
        {error && <ErrorBanner message={error} />}
        {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}
        {open?.what === 'history' ? <PackageHistory item={open.item} onClose={() => show(null)} />
          : open ? <PackageForm key={open.what === 'edit' ? open.item.packageId : 'new'} item={open.what === 'edit' ? open.item : undefined} services={services} siblings={siblings} onCancel={() => show(null)}
              onDone={m => { setOpen(null); setNotice(m); setEdit({}); load(); }} />
          : <button type="button" className={tcBtn.primary} onClick={() => show({ what: 'add' })} data-testid="pkg-add"><Plus className="w-4 h-4" aria-hidden="true" /> Add package</button>}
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
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <input type="search" className={`${tcInput} max-w-xs`} value={q} onChange={e => setQ(e.target.value)} placeholder="Search packages" aria-label="Search packages" data-testid="pkg-search" />
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="rounded border-slate-300" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} /> Show only packages waiting for a price</label>
        </div>
        {shown.length === 0 ? <p className="text-sm text-slate-500">{items.length === 0 ? 'The catalogue is empty: add a package or import the pricing workbook.' : term ? `No package matches “${q.trim()}”.` : 'Every package has a confirmed price.'}</p> : (
          <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
            <table className="w-full text-left text-sm min-w-[760px]">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">{['Package', 'Service', 'Category', 'Plan', 'Price', ''].map(h => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(p => (
                  <tr key={p.packageId} className={p.isActive ? '' : 'text-slate-400'}>
                    <td className="px-3 py-2 font-mono text-xs">{p.packageId}</td>
                    <td className="px-3 py-2">{p.serviceName}{!p.isActive && <span className="ml-1.5 text-[11px] font-semibold">Not offered</span>}{p.purchasable && serviceName(p.serviceCode) && <div className="text-[11px] text-slate-500">{serviceName(p.serviceCode)}</div>}{!p.purchasable && <div className="text-[11px] text-slate-500">Policy: {p.policyNote || 'not sold'}</div>}</td>
                    <td className="px-3 py-2">{CATEGORY_LABEL[p.category]}</td>
                    <td className="px-3 py-2">{planText(p)}{p.ratePerMessage !== null ? ` · ₹${p.ratePerMessage}/msg` : ''}</td>
                    <td className="px-3 py-2">{!p.purchasable ? '-' : <input type="number" min="0" step="0.01" className={`${tcInput} w-32`} value={edit[p.packageId] ?? (p.price === null ? '' : String(p.price))} onChange={e => setEdit(x => ({ ...x, [p.packageId]: e.target.value }))} aria-label={`Confirmed price of ${p.packageId}`} />}</td>
                    <td className="px-3 py-2">{p.purchasable && <button type="button" className={tcBtn.row} disabled={busy !== null || edit[p.packageId] === undefined} onClick={() => void onPrice(p)}>{busy === p.packageId ? 'Saving…' : 'Confirm price'}</button>}
                      {p.purchasable && <>
                        <button type="button" className={`${tcBtn.row} ml-2`} disabled={busy !== null} onClick={() => show({ what: 'edit', item: p })} data-testid="pkg-edit" aria-label={`Change ${p.packageId}`}>Change</button>
                        <button type="button" className={`${tcBtn.link} ml-3`} onClick={() => show({ what: 'history', item: p })} data-testid="pkg-history-open" aria-label={`Price history of ${p.packageId}`}>History</button>
                      </>}</td>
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
