import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Filter, ListChecks, Search, X } from 'lucide-react';
import type { CrocodialLeadScope, CrocodialLeadsV2, CrocodialLeadsV2Item } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi, type CrocodialLeadsV2Query } from '../../lib/api/endpoints';

/**
 * The Crocodial Leads page (croc_leads_v2, docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md section 2): the leads exactly as
 * Crocodial assigns them, with Crocodial-style filters (date created, import, product, called, source, status chips with counts), search,
 * sorting and 25 / 50 / 100 per page, all done in the database over the whole set. The scope switch shows only what the person may use
 * (Mine; My team for a Team Lead; Department for a Department Head or CEO; All for the Super Admin). Read-only: leads are worked in Crocodial.
 * On a phone the table becomes a card list and the filters sit behind a "Filters" button.
 */
type Sort = NonNullable<CrocodialLeadsV2Query['sort']>;
type Created = NonNullable<CrocodialLeadsV2Query['created']>;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const money = (n: number | null) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const SCOPE_LABEL: Record<CrocodialLeadScope, string> = { MINE: 'Mine', TEAM: 'My team', DEPARTMENT: 'Department', ALL: 'All departments' };
const CREATED: [Created, string][] = [['ALL', 'All time'], ['TODAY', 'Today'], ['YESTERDAY', 'Yesterday'], ['7D', 'Last 7 days'], ['30D', 'Last 30 days'], ['THIS_MONTH', 'This month'], ['CUSTOM', 'Custom range']];
const SORTS: [Sort, string][] = [['lastActivity', 'Last activity'], ['created', 'Created'], ['name', 'Lead name'], ['status', 'Status'], ['calls', 'Calls'], ['dealValue', 'Deal value']];

export const CrocodialLeadsPage: React.FC<{ title?: string; defaultScope?: CrocodialLeadScope; profileId?: string }> = ({ title = 'Crocodial Leads', defaultScope = 'MINE', profileId }) => {
  const [scope, setScope] = useState<CrocodialLeadScope>(defaultScope);
  const [typed, setTyped] = useState('');
  const [f, setF] = useState<CrocodialLeadsV2Query>({ created: 'ALL', called: 'ALL', source: 'ALL', sort: 'lastActivity', dir: 'desc', page: 1, pageSize: 25 });
  const [data, setData] = useState<CrocodialLeadsV2 | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [open, setOpen] = useState<CrocodialLeadsV2Item | null>(null);
  const set = (patch: Partial<CrocodialLeadsV2Query>) => setF(x => ({ ...x, ...patch, page: patch.page ?? 1 }));

  useEffect(() => {
    const t = setTimeout(() => setF(x => (x.search === (typed.trim() || undefined) ? x : { ...x, search: typed.trim() || undefined, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [typed]);
  const query = useMemo<CrocodialLeadsV2Query>(() => {
    const q: CrocodialLeadsV2Query = { ...f, ...(profileId ? { profile: profileId } : { scope }) };
    if (q.created !== 'CUSTOM') { delete q.from; delete q.to; }
    else if (!q.from || !q.to) q.created = 'ALL';
    (Object.keys(q) as (keyof CrocodialLeadsV2Query)[]).forEach(k => (q[k] === undefined || q[k] === '') && delete q[k]);
    return q;
  }, [f, scope, profileId]);
  const load = useCallback(() => {
    setLoading(true);
    setError('');
    crocodialApi.leadsV2(query)
      .then(d => { setData(d); if (!profileId && d.scopes && !d.scopes.includes(scope)) setScope('MINE'); })
      // a scope the person may not use (their role changed): back to their own leads
      .catch(e => { if (!profileId && scope !== 'MINE' && e instanceof ApiError && e.code === 'FORBIDDEN') setScope('MINE'); else setError(errText(e)); })
      .finally(() => setLoading(false));
  }, [query, profileId, scope]);
  useEffect(load, [load]);

  const total = data?.total ?? 0;
  const size = f.pageSize ?? 25;
  const page = f.page ?? 1;
  const pages = Math.max(1, Math.ceil(total / size));
  const activeFilters = [f.created !== 'ALL', !!f.importBatch, !!f.product, f.called !== 'ALL', f.source !== 'ALL', !!f.owner].filter(Boolean).length;
  const sortBy = (s: Sort) => set({ sort: s, dir: f.sort === s && f.dir === 'desc' ? 'asc' : 'desc' });
  const SortHead: React.FC<{ s: Sort; label: string }> = ({ s, label }) => (
    <button type="button" onClick={() => sortBy(s)} className="inline-flex items-center gap-0.5 font-semibold uppercase" aria-label={`Sort by ${label}`}>
      {label}{f.sort === s ? (f.dir === 'asc' ? <ArrowUp className="w-3 h-3" aria-hidden /> : <ArrowDown className="w-3 h-3" aria-hidden />) : null}
    </button>
  );
  const select = 'border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white w-full';

  const filters = (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" data-testid="croc-leads-filters">
      <label className="text-[11px] text-slate-500">Created
        <select className={select} value={f.created} onChange={e => set({ created: e.target.value as Created })}>{CREATED.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </label>
      {f.created === 'CUSTOM' ? (
        <>
          <label className="text-[11px] text-slate-500">From<input type="date" className={select} value={f.from ?? ''} onChange={e => set({ from: e.target.value || undefined })} /></label>
          <label className="text-[11px] text-slate-500">To<input type="date" className={select} value={f.to ?? ''} onChange={e => set({ to: e.target.value || undefined })} /></label>
        </>
      ) : null}
      <label className="text-[11px] text-slate-500">Import
        <select className={select} value={f.importBatch ?? ''} onChange={e => set({ importBatch: e.target.value || undefined })}>
          <option value="">All imports</option>{(data?.importBatches ?? []).map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      </label>
      <label className="text-[11px] text-slate-500">Product
        <select className={select} value={f.product ?? ''} onChange={e => set({ product: e.target.value || undefined })}>
          <option value="">All products</option>{(data?.products ?? []).map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label className="text-[11px] text-slate-500">Called
        <select className={select} value={f.called} onChange={e => set({ called: e.target.value as CrocodialLeadsV2Query['called'] })}>
          <option value="ALL">All</option><option value="CALLED">Called</option><option value="NOT_CALLED">Not called</option>
        </select>
      </label>
      <label className="text-[11px] text-slate-500">Source
        <select className={select} value={f.source} onChange={e => set({ source: e.target.value as CrocodialLeadsV2Query['source'] })}>
          <option value="ALL">All</option><option value="IMPORT">From an import</option><option value="DIRECT">Direct (no import)</option>
        </select>
      </label>
      {(data?.owners?.length ?? 0) > 1 ? (
        <label className="text-[11px] text-slate-500">Person
          <select className={select} value={f.owner ?? ''} onChange={e => set({ owner: e.target.value || undefined })}>
            <option value="">Everyone</option>{data!.owners!.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      ) : null}
      {activeFilters ? (
        <button type="button" className="self-end text-xs text-indigo-700 underline justify-self-start py-1.5"
          onClick={() => set({ created: 'ALL', from: undefined, to: undefined, importBatch: undefined, product: undefined, called: 'ALL', source: 'ALL', owner: undefined })}>Clear filters</button>
      ) : null}
    </div>
  );

  return (
    <section aria-label={title} className="space-y-3" data-testid="crocodial-leads-page">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2"><ListChecks className="w-5 h-5 text-indigo-600" aria-hidden /> {data?.person ? `${data.person.name}'s Crocodial leads` : title}</h2>
          <p className="text-xs text-slate-500">Source: Crocodial (read-only){data?.lastSyncAt ? ` · synced ${when(data.lastSyncAt)}` : ''}. Call and update leads in the Crocodial app.</p>
        </div>
        {!profileId && (data?.scopes?.length ?? 0) > 1 ? (
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Whose leads">
            {data!.scopes.map(s => (
              <button key={s} type="button" aria-pressed={scope === s} onClick={() => { setScope(s); set({ owner: undefined }); }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold ${scope === s ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{SCOPE_LABEL[s]}</button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block flex-1 min-w-[12rem]">
          <span className="sr-only">Search Crocodial leads</span>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search name, phone, company or e-mail" maxLength={100}
            className="w-full border border-slate-200 rounded-lg pl-8 pr-2 py-1.5 text-xs" />
        </label>
        <button type="button" className="sm:hidden inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
          onClick={() => setShowFilters(v => !v)} aria-expanded={showFilters}><Filter className="w-3.5 h-3.5" aria-hidden /> Filters{activeFilters ? ` (${activeFilters})` : ''}</button>
        <label className="sm:hidden text-xs">
          <span className="sr-only">Sort by</span>
          <select className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white" value={f.sort} onChange={e => set({ sort: e.target.value as Sort, dir: 'desc' })}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className={`${showFilters ? 'block' : 'hidden'} sm:block`}>{filters}</div>

      {data?.enabled ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status">
          <button type="button" aria-pressed={!f.status} onClick={() => set({ status: undefined })}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${!f.status ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            All <span className="opacity-70">{(data.statusCounts ?? []).reduce((a, s) => a + s.count, 0)}</span>
          </button>
          {(data.statusCounts ?? []).map(s => (
            <button key={s.status} type="button" aria-pressed={f.status === s.status} onClick={() => set({ status: f.status === s.status ? undefined : s.status })}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${f.status === s.status ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
              {s.status || 'No status'} <span className="opacity-70">{s.count}</span>
            </button>
          ))}
        </div>
      ) : null}

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {data && !data.enabled ? (
        <p className="rounded-xl border border-slate-200 bg-white px-3 py-6 text-center text-sm text-slate-500" data-testid="croc-leads-off">
          {scope === 'MINE' ? 'You are not connected to Crocodial yet. The Managing Director connects your Crocodial login.' : 'Nobody in this view is connected to Crocodial yet.'}
        </p>
      ) : null}

      {data?.enabled ? (
        <div className="rounded-xl border border-slate-200 bg-white">
          {/* desktop: a table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-xs" data-testid="croc-leads-v2-table">
              <thead className="bg-slate-50 text-[11px] text-slate-500">
                <tr>
                  <th className="px-2.5 py-2"><SortHead s="name" label="Lead" /></th>
                  <th className="px-2.5 py-2"><SortHead s="status" label="Status" /></th>
                  <th className="px-2.5 py-2"><SortHead s="calls" label="Calls" /></th>
                  <th className="px-2.5 py-2 font-semibold uppercase">Owner</th>
                  <th className="px-2.5 py-2 font-semibold uppercase">Phone</th>
                  <th className="px-2.5 py-2 font-semibold uppercase">Product</th>
                  <th className="px-2.5 py-2"><SortHead s="dealValue" label="Deal value" /></th>
                  <th className="px-2.5 py-2"><SortHead s="lastActivity" label="Last activity" /></th>
                  <th className="px-2.5 py-2"><SortHead s="created" label="Created" /></th>
                  <th className="px-2.5 py-2 font-semibold uppercase">Import</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.items ?? []).map(l => (
                  <tr key={`${l.connectionId}:${l.id}`} data-testid="croc-lead-v2-row" className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(l)}>
                    <td className="px-2.5 py-2"><span className="font-semibold text-slate-800">{l.name || '—'}</span>
                      <span className="block text-[11px] text-slate-500">{l.company || ' '}</span></td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{l.status ?? '—'}</td>
                    <td className="px-2.5 py-2">{l.calls}{!l.called ? <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">not called</span> : null}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{l.owner?.name ?? '—'}{l.ownerFromCreator ? <span className="block text-[10px] text-slate-400">creator</span> : null}</td>
                    <td className="px-2.5 py-2 font-mono whitespace-nowrap">{l.phone ?? '—'}</td>
                    <td className="px-2.5 py-2 max-w-[10rem] truncate" title={l.products ?? ''}>{l.products ?? '—'}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{money(l.dealValue)}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{when(l.lastActivityAt)}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{when(l.createdAt)}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">{l.importBatch ?? 'Direct'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* phone: cards */}
          <ul className="sm:hidden divide-y divide-slate-100" data-testid="croc-leads-v2-cards">
            {(data.items ?? []).map(l => (
              <li key={`${l.connectionId}:${l.id}`}>
                <button type="button" className="w-full text-left px-3 py-2.5" onClick={() => setOpen(l)}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-800">{l.name || '—'}</span>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{l.status ?? '—'}</span>
                  </span>
                  <span className="block text-[11px] text-slate-500">{[l.company, l.phone, l.owner?.name].filter(Boolean).join(' · ')}</span>
                  <span className="block text-[11px] text-slate-500">{l.calls} calls · {when(l.lastActivityAt)}{l.dealValue != null ? ` · ${money(l.dealValue)}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          {!(data.items ?? []).length ? <p className="px-3 py-6 text-center text-xs text-slate-500" data-testid="croc-leads-empty">No leads match.</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
            <span>{total ? `Showing ${(page - 1) * size + 1}–${Math.min(page * size, total)} of ${total}` : 'Showing 0 of 0'}{loading ? ' · loading…' : ''}</span>
            <span className="flex items-center gap-2">
              <label>Per page <select className="border border-slate-200 rounded-md px-1 py-0.5" value={size} onChange={e => set({ pageSize: Number(e.target.value) as 25 | 50 | 100 })}>
                {[25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
              <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page <= 1} onClick={() => set({ page: page - 1 })} aria-label="Previous page"><ChevronLeft className="w-3.5 h-3.5" aria-hidden /></button>
              <span>{page} / {pages}</span>
              <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page >= pages} onClick={() => set({ page: page + 1 })} aria-label="Next page"><ChevronRight className="w-3.5 h-3.5" aria-hidden /></button>
            </span>
          </div>
        </div>
      ) : null}

      {open ? <LeadDetail lead={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
};

/** One lead's details as Crocodial gives them (read-only). */
const LeadDetail: React.FC<{ lead: CrocodialLeadsV2Item; onClose: () => void }> = ({ lead, onClose }) => {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const rows: [string, React.ReactNode][] = [
    ['Status', lead.status ?? '—'], ['Owner', lead.owner?.name ?? '—'], ['In Crocodial', lead.crocodialOwner || '—'], ['Phone', lead.phone ?? '—'],
    ['Company', lead.company ?? '—'], ['E-mail', lead.email ?? '—'], ['City', lead.city ?? '—'], ['Product', lead.products ?? '—'],
    ['Deal value', money(lead.dealValue)], ['Calls', lead.calls], ['Remarks', lead.remarkCount ?? 0], ['Next follow-up', when(lead.nextFollowupAt)],
    ['Last activity', when(lead.lastActivityAt)], ['Created', when(lead.createdAt)], ['Import', lead.importBatch ?? 'Direct']
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={lead.name ?? 'Lead'} onClick={onClose}>
      <div className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-4 space-y-3" onClick={e => e.stopPropagation()} data-testid="croc-lead-detail">
        <div className="flex items-start justify-between gap-2">
          <div><h3 className="text-base font-extrabold text-slate-900">{lead.name || 'Lead'}</h3><p className="text-[11px] text-slate-500">Crocodial lead {lead.id} · read-only</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 hover:bg-slate-100"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        {lead.latestRemark ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900"><span className="font-semibold">Latest remark: </span>{lead.latestRemark}</p> : null}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
          {rows.map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd className="text-slate-800 break-words">{v}</dd></React.Fragment>)}
        </dl>
      </div>
    </div>
  );
};

export default CrocodialLeadsPage;
