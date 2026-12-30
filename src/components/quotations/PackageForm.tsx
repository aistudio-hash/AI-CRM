import React, { useEffect, useId, useState } from 'react';
import type { CatalogPackage, CatalogPackageChange, CatalogPriceTerms, ServiceCatalogItem } from '../../../shared/contracts';
import { catalogPackageCreateSchema, catalogPackageUpdateSchema, type CatalogPackageInput } from '../../../shared/validation';
import { userMessage } from '../../lib/feedback/errors';
import { catalogApi } from '../../lib/api/proposals';
import { fmtDateTime } from '../payments/PaymentBits';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import { CATEGORY_LABEL } from './CatalogCart';

const PLANS = [
  ['MONTHLY', 'Monthly'], ['SEMI_ANNUAL', 'Every 6 months'], ['ANNUAL', 'Yearly'], ['ONE_TIME', 'One time'], ['QUANTITY', 'Per unit'], ['PER_TEMPLATE', 'Per template']
] as const;
const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));

/** Add a package, or change one (`item`). The price rules (who may, the limits) are the database's; the same checks run here first. */
export const PackageForm: React.FC<{ item?: CatalogPackage; services: ServiceCatalogItem[]; /** Other packages with the same service name. */ siblings: (serviceName: string) => number; onDone: (message: string) => void; onCancel: () => void }> = ({ item, services, siblings, onDone, onCancel }) => {
  const [v, setV] = useState({
    packageId: '', category: item?.category ?? 'AUTOMATION', serviceName: item?.serviceName ?? '', serviceCode: item?.serviceCode ?? '', plan: item?.plan ?? 'MONTHLY', planLabel: item?.planLabel ?? '',
    unitLabel: item?.unitLabel ?? '', description: item?.description ?? '', price: text(item?.price), gstRate: text(item?.gstRate ?? 18), maxDiscountPct: text(item?.maxDiscountPct), isActive: item?.isActive ?? true, reason: '', sameService: true
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const recharge = item?.category === 'RECHARGE' || item?.plan === 'RECHARGE';
  const linkChanged = v.serviceCode !== (item?.serviceCode ?? '');
  const others = v.serviceCode && linkChanged ? siblings(v.serviceName) : 0;
  const priceChanged = !!item && (v.price !== text(item.price) || v.gstRate !== text(item.gstRate) || v.maxDiscountPct !== text(item.maxDiscountPct) || v.isActive !== item.isActive);
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => { setV(o => ({ ...o, [k]: x })); setError(null); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const now: Record<string, unknown> = {
      category: v.category, serviceName: v.serviceName, serviceCode: v.serviceCode || null, plan: v.plan, planLabel: v.planLabel, unitLabel: v.unitLabel, description: v.description,
      price: v.price, gstRate: v.gstRate, maxDiscountPct: v.maxDiscountPct, isActive: v.isActive
    };
    let body = now;
    if (item) {
      // only what changed, so a form left open does not write an old price back over a newer one
      const was: Record<string, unknown> = { ...now, category: item.category, serviceName: item.serviceName, serviceCode: item.serviceCode, plan: item.plan, planLabel: text(item.planLabel), unitLabel: text(item.unitLabel),
        description: text(item.description), price: text(item.price), gstRate: text(item.gstRate), maxDiscountPct: text(item.maxDiscountPct), isActive: item.isActive };
      body = Object.fromEntries(Object.entries(now).filter(([k, x]) => x !== was[k]));
      if (Object.keys(body).length === 0) return onCancel();
    } else if (v.packageId.trim()) body.packageId = v.packageId;
    if (v.gstRate.trim() === '') return setError('Enter the GST rate (0 to 100).');
    if (v.reason.trim()) body.reason = v.reason;
    if (others > 0 && v.sameService) body.sameService = true;
    const parsed = (item ? catalogPackageUpdateSchema : catalogPackageCreateSchema).safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setBusy(true);
    setError(null);
    try {
      const r = item ? await catalogApi.update(item.packageId, parsed.data as Partial<CatalogPackageInput>) : await catalogApi.add(parsed.data as CatalogPackageInput);
      onDone(`${r.serviceName} (${r.packageId}) ${item ? 'saved' : 'added'}.${r.othersLinked ? ` The service was also set for ${r.othersLinked} other ${r.othersLinked === 1 ? 'package' : 'packages'} of this name.` : ''}`);
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };

  const F = (k: string, label: string, child: React.ReactElement, hint?: string) => (
    <div>
      <label htmlFor={`${id}-${k}`} className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      {React.cloneElement(child, { id: `${id}-${k}`, disabled: busy || child.props.disabled, 'data-testid': `pkg-${k}` })}
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
  return (
    <form noValidate onSubmit={e => void submit(e)} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3" aria-label={item ? `Change ${item.packageId}` : 'Add a package'} data-testid="pkg-form">
      <h3 className="text-sm font-bold text-slate-900">{item ? <>Change {item.serviceName} <span className="font-mono text-xs font-normal text-slate-500">{item.packageId}</span></> : 'Add a package'}</h3>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {F('serviceName', 'Package name *', <input className={tcInput} maxLength={200} value={v.serviceName} onChange={e => set('serviceName', e.target.value)} autoFocus />)}
        {F('category', 'Category *', <select className={`${tcSelect} w-full`} value={v.category} disabled={recharge} onChange={e => set('category', e.target.value as typeof v.category)}>
          {([...new Set(['AUTOMATION', 'CHANNEL', 'ADDON', ...(item ? [item.category] : []), ...(recharge ? ['RECHARGE'] : [])])] as (keyof typeof CATEGORY_LABEL)[]).map(c => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>)}
        {F('serviceCode', 'Service in the CRM', <select className={`${tcSelect} w-full`} value={v.serviceCode} onChange={e => set('serviceCode', e.target.value)}>
          <option value="">Not linked</option>{services.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}</select>, 'Linked packages can be chosen on Product Pitch.')}
        {F('plan', 'Billed *', <select className={`${tcSelect} w-full`} value={v.plan} disabled={recharge} onChange={e => setV(o => ({ ...o, plan: e.target.value as typeof v.plan, planLabel: '' }))}>
          {PLANS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}{recharge && <option value="RECHARGE">Recharge</option>}</select>)}
        {F('planLabel', 'Plan name', <input className={tcInput} maxLength={120} placeholder="Shown instead of the billing" value={v.planLabel} onChange={e => set('planLabel', e.target.value)} />)}
        {F('unitLabel', 'Unit', <input className={tcInput} maxLength={60} placeholder="e.g. per number" value={v.unitLabel} onChange={e => set('unitLabel', e.target.value)} />)}
        {F('price', 'Price before GST (₹)', <input type="number" min="0" step="0.01" className={tcInput} value={v.price} onChange={e => set('price', e.target.value)} />, 'Empty: no confirmed price, so it cannot be quoted yet.')}
        {F('gstRate', 'GST % *', <input type="number" min="0" max="100" step="0.01" className={tcInput} value={v.gstRate} onChange={e => set('gstRate', e.target.value)} />)}
        {F('maxDiscountPct', 'Largest discount %', <input type="number" min="0" max="100" step="0.01" className={tcInput} value={v.maxDiscountPct} onChange={e => set('maxDiscountPct', e.target.value)} />, 'A larger discount is refused. Empty: no limit.')}
        {!item && F('packageId', 'Package ID', <input className={tcInput} maxLength={60} placeholder="Made for you when empty" value={v.packageId} onChange={e => set('packageId', e.target.value)} />)}
      </div>
      {F('description', 'Description', <textarea className={`${tcInput} min-h-[4rem]`} maxLength={1000} value={v.description} onChange={e => set('description', e.target.value)} />)}
      {priceChanged && F('reason', 'Why does the price change?', <input className={tcInput} maxLength={500} placeholder="Kept in the price history" value={v.reason} onChange={e => set('reason', e.target.value)} />)}
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
        <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={v.isActive} disabled={busy} onChange={e => set('isActive', e.target.checked)} data-testid="pkg-isActive" /> Sales can offer it</label>
        {others > 0 && <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={v.sameService} disabled={busy} onChange={e => set('sameService', e.target.checked)} data-testid="pkg-sameService" /> Link the {others} other {others === 1 ? 'package' : 'packages'} named “{v.serviceName.trim()}” too</label>}
      </div>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={tcBtn.primary} disabled={busy} data-testid="pkg-save">{busy ? 'Saving…' : item ? 'Save changes' : 'Add package'}</button>
        <button type="button" className={tcBtn.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
};

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const PARTS: { label: string; of: (t: CatalogPriceTerms) => string }[] = [
  { label: 'Price', of: t => (t.price === null ? 'not confirmed' : rupees(t.price)) },
  { label: 'GST', of: t => `${t.gstRate}%` },
  { label: 'Largest discount', of: t => (t.maxDiscountPct === null ? 'not set' : `${t.maxDiscountPct}%`) },
  { label: 'Offered', of: t => (t.isActive ? 'yes' : 'no') }
];

/** Who changed the price, when, from what to what, and why. */
export const PackageHistory: React.FC<{ item: CatalogPackage; onClose: () => void }> = ({ item, onClose }) => {
  const [list, setList] = useState<CatalogPackageChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setList(null); setError(null);
    catalogApi.history(item.packageId).then(d => live && setList(d), e => live && setError(userMessage(e)));
    return () => { live = false; };
  }, [item.packageId]);
  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 text-sm" aria-label={`Price history of ${item.packageId}`} data-testid="pkg-history">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-bold text-slate-900">Price history of {item.serviceName} <span className="font-mono text-xs font-normal text-slate-500">{item.packageId}</span></h3>
        <button type="button" className={tcBtn.link} onClick={onClose}>Close</button>
      </div>
      {error ? <ErrorBanner message={error} /> : !list ? <p className="text-slate-500">Loading…</p> : list.length === 0 ? <p className="text-slate-500">The price has not been changed since the history began.</p> : (
        <ol className="space-y-2">
          {list.map((h, i) => (
            <li key={i} className="border-l-2 border-slate-200 pl-3">
              <p className="text-xs text-slate-500">{fmtDateTime(h.at)} · {h.by ?? 'System'}</p>
              {PARTS.filter(x => !h.before || x.of(h.before) !== x.of(h.after)).map(x => <p key={x.label} className="text-slate-800">{x.label}: {h.before ? `${x.of(h.before)} → ` : ''}<b>{x.of(h.after)}</b></p>)}
              {h.reason && <p className="text-slate-600 break-words">Reason: {h.reason}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};
