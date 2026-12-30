import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { BrandRecord } from '../../../shared/contracts';
import { BRAND_TRADES } from '../../../shared/brands';
import type { BrandSaveInput } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { brandsApi } from '../../lib/api/proposals';
import { confirmAction } from '../feedback/AppFeedback';
import { logoDataUrl } from '../../lib/brandLogo';
import { Card, CardHead } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';

type Draft = { id: string | null; name: string; trades: string[]; show: boolean; approved: boolean; logo?: string; current: string | null };
const EMPTY: Draft = { id: null, name: '', trades: [], show: true, approved: false, current: null };
const draftOf = (b: BrandRecord): Draft => ({ id: b.id, name: b.name, trades: b.trades, show: b.show, approved: b.approved, current: b.logo });
const inputOf = (d: Draft): BrandSaveInput => ({ name: d.name.trim(), trades: d.trades as BrandSaveInput['trades'], show: d.show, approved: d.approved, ...(d.logo ? { logo: d.logo } : {}) });
const industries = (b: BrandRecord) => b.trades.map(t => BRAND_TRADES.find(x => x[0] === t)?.[1] ?? t).join(', ');
const statusOf = (b: BrandRecord) => (!b.logo ? 'Logo needed' : !b.approved ? 'Waiting for approval' : b.show ? 'On quotations' : 'Hidden');

/**
 * The trusted brands of the client's quotation page (Super Admin and the Sales Department Head; the database checks). A brand shows only on
 * quotations of its industries, and only once it has a logo and has been approved here.
 */
export const BrandManager: React.FC = () => {
  const [items, setItems] = useState<BrandRecord[] | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const load = useCallback(() => brandsApi.list().then(r => setItems(r.items), err => {
    if ((err as { code?: string }).code === 'FORBIDDEN') setAllowed(false); else { setItems([]); setError(errorMessage(err)); }
  }), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (name: string, fn: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(name); setError(null);
    try { await fn(); await load(); } catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(null); }
  };
  const save = () => draft && act('save', async () => { await brandsApi.save(draft.id, inputOf(draft)); setDraft(null); });
  const approve = async (b: BrandRecord) => {
    if (!(await confirmAction({ title: `Show ${b.name} on quotations?`, description: `Approve only if ${b.name} is an Amuwa client that has agreed to be named. Its logo appears on quotations under "Trusted by".`, confirmLabel: 'Approve', cancelLabel: 'Cancel' }))) return;
    void act(b.id, () => brandsApi.save(b.id, inputOf({ ...draftOf(b), approved: true, show: true })));
  };
  const remove = async (b: BrandRecord) => {
    if (await confirmAction({ title: `Remove ${b.name}?`, description: 'It is taken off the brand list and off quotations.', confirmLabel: 'Remove', cancelLabel: 'Cancel' })) void act(b.id, () => brandsApi.remove(b.id));
  };
  const pick = (file: File | undefined) => file && act('logo', async () => {
    const logo = await logoDataUrl(file);
    setDraft(d => d && { ...d, logo });
  });

  if (!allowed) return null;
  return (
    <Card>
      <CardHead title="Trusted brands on quotations" hint={items ? `${items.filter(b => b.approved && b.show && b.logo).length} of ${items.length} on quotations` : undefined} />
      <div className="px-5 pb-5 space-y-4">
        {error && <ErrorBanner message={error} />}
        <p className="text-sm text-slate-600">A quotation shows the brands of the client’s industry. Approve a brand only if it is an Amuwa client that has agreed to be named.</p>
        {!draft && <button type="button" className={tcBtn.secondary} onClick={() => setDraft(EMPTY)}>Add brand</button>}
        {draft && (
          <form className="rounded-xl border border-slate-200 p-4 space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void save(); }}>
            <label className="block font-medium text-slate-700">Brand name
              <input className={`${tcInput} mt-1 w-full max-w-sm block`} required minLength={2} maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
            <fieldset><legend className="font-medium text-slate-700">Industries</legend>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{BRAND_TRADES.map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5"><input type="checkbox" className="rounded border-slate-300" checked={draft.trades.includes(key)}
                  onChange={e => setDraft({ ...draft, trades: e.target.checked ? [...draft.trades, key] : draft.trades.filter(t => t !== key) })} />{label}</label>))}</div></fieldset>
            <div className="flex flex-wrap items-center gap-3">
              {(draft.logo ?? draft.current) && <img src={draft.logo ?? draft.current!} alt="Logo preview" className="h-12 w-28 rounded-lg border border-slate-200 bg-white object-contain p-1" />}
              <label className={`${tcBtn.secondary} cursor-pointer inline-flex`}>{draft.logo || draft.current ? 'Replace logo' : 'Upload logo'}
                <input type="file" accept="image/png,image/webp,image/jpeg,image/svg+xml" className="sr-only" aria-label="Logo file" onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
              <span className="text-xs text-slate-500">The brand’s own original logo: PNG, WebP, JPEG or SVG.</span>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={draft.show} onChange={e => setDraft({ ...draft, show: e.target.checked })} /> Show on quotations</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={draft.approved} onChange={e => setDraft({ ...draft, approved: e.target.checked })} /> Approved: an Amuwa client that has agreed to be shown</label>
            <div className="flex gap-2">
              <button type="submit" className={tcBtn.primary} disabled={busy !== null || !draft.trades.length}>{busy === 'save' ? 'Saving…' : 'Save brand'}</button>
              <button type="button" className={tcBtn.row} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        )}
        {items === null ? <Spinner label="Loading the brands…" /> : (
          <ul className="divide-y divide-slate-100">
            {items.map(b => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 py-2">
                {b.logo ? <img src={b.logo} alt="" className="h-9 w-20 object-contain" /> : <span className="h-9 w-20 rounded-lg border border-dashed border-slate-300" aria-hidden="true" />}
                <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-slate-900">{b.name}</p><p className="text-xs text-slate-500">{industries(b)}</p></div>
                <span className={`text-xs font-medium ${statusOf(b) === 'On quotations' ? 'text-emerald-700' : 'text-amber-700'}`}>{statusOf(b)}</span>
                {b.logo && !b.approved && <button type="button" className={tcBtn.row} disabled={busy !== null} onClick={() => void approve(b)} aria-label={`Approve ${b.name}`}>Approve</button>}
                <button type="button" className={tcBtn.row} disabled={busy !== null} onClick={() => setDraft(draftOf(b))} aria-label={`Edit ${b.name}`}>Edit</button>
                <button type="button" className={tcBtn.row} disabled={busy !== null} onClick={() => void remove(b)} aria-label={`Remove ${b.name}`}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
};
