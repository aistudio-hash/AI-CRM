import React, { useEffect, useMemo, useState } from 'react';
import type { CrocodialCallRow, CrocodialCallsPage, LeadStatus } from '../../../shared/contracts';
import { LEAD_STATUSES } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi, pipelineApi } from '../../lib/api/endpoints';
import { TagChip } from '../leadTags/TagChip';
import { FilterChips, FilterDrawer, MultiSelect, tagOptions, type FilterChip } from '../leadTags/TagFilters';
import { useLeadTags } from '../leadTags/useLeadTags';
import { CrocodialSourceFilters, NO_CROC_SOURCE, crocSourceChips, crocSourceParams, useCrocodialFilterOptions, type CrocSource } from './CrocodialSourceFilters';
import { LEAD_STATUS_LABEL } from '../team-member/pipeline/shared';

/**
 * (20270322000100) The Crocodial calls the signed-in person may see (croc_calls_search: the database decides whose calls, as for every
 * Crocodial figure), filtered and sorted in the database.
 *
 * "Lead tag" is the linked CRM lead's CURRENT tag, not the call's outcome; the call's own outcome (type, connected) is its own column.
 * A call whose Crocodial lead has no verified CRM lead is "Unlinked" and is never matched to a lead by name.
 */
const PAGE = 20;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const dur = (s: number | null) => (s === null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const CALL_TYPES = ['outgoing', 'incoming', 'missed', 'rejected', 'voicemail', 'blocked', 'answered_elsewhere', 'unknown'] as const;
const TYPE_LABEL: Record<string, string> = { outgoing: 'Outgoing', incoming: 'Incoming', missed: 'Missed', rejected: 'Rejected', voicemail: 'Voicemail', blocked: 'Blocked', answered_elsewhere: 'Answered elsewhere', unknown: 'Unknown' };
const SORTS = [
  ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['longest', 'Longest'], ['shortest', 'Shortest'], ['person', 'Employee name'], ['tagName', 'Lead tag name'], ['tagOrder', 'Lead tag order']
] as const;
const DURATIONS: Record<string, [number | undefined, number | undefined, string]> = {
  '': [undefined, undefined, 'Any duration'], short: [undefined, 29, 'Under 30 s'], mid: [30, 179, '30 s – 3 min'], long: [180, undefined, 'Over 3 min']
};

interface Filters {
  personIds: string[];
  tagIds: string[];
  stages: string[];
  crocStatuses: string[];
  callTypes: string[];
  connected: '' | 'YES' | 'NO' | 'UNKNOWN';
  linked: '' | 'LINKED' | 'UNLINKED';
  duration: keyof typeof DURATIONS | string;
  sort: string;
  source: CrocSource;
}
const NONE: Filters = { source: NO_CROC_SOURCE, personIds: [], tagIds: [], stages: [], crocStatuses: [], callTypes: [], connected: '', linked: '', duration: '', sort: 'newest' };
const sel = 'px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm';

export const CrocodialCallsPanel: React.FC<{
  from: string;
  to: string;
  departmentId?: string;
  /** the people offered in the Employee filter (those the caller may see); none: no Employee filter */
  people?: { id: string; name: string }[];
  /** one person's calls only (their activity page) */
  personId?: string;
}> = ({ from, to, departmentId, people, personId }) => {
  const [f, setF] = useState<Filters>(NONE);
  const set = (p: Partial<Filters>) => setF(x => ({ ...x, ...p }));
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CrocodialCallsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const { tags, byId } = useLeadTags(departmentId);
  // (20270402000100) Crocodial account / branch / division: real combinations only (not on one person's own page)
  const sourceOptions = useCrocodialFilterOptions(!personId);
  const key = JSON.stringify([f, from, to, departmentId, personId]);
  useEffect(() => setPage(1), [key]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    const [minSeconds, maxSeconds] = DURATIONS[f.duration] ?? [undefined, undefined];
    const csv = (a: string[]) => (a.length ? a.join(',') : undefined);
    crocodialApi
      .calls({
        from, to, departmentId, ...crocSourceParams(f.source),
        personIds: personId ?? csv(f.personIds),
        tagIds: csv(f.tagIds), stages: csv(f.stages), crocStatuses: csv(f.crocStatuses), callTypes: csv(f.callTypes),
        connected: f.connected || undefined, linked: f.linked || undefined, minSeconds, maxSeconds,
        sort: f.sort, page, pageSize: PAGE
      })
      .then(d => live && setData(d), e => live && setError(errText(e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [key, page, n]); // eslint-disable-line react-hooks/exhaustive-deps

  // the original Crocodial statuses of the leads the caller may see (each with its count)
  const [statuses, setStatuses] = useState<{ status: string; leads: number }[]>([]);
  useEffect(() => { pipelineApi.crocodialStatuses().then(setStatuses, () => setStatuses([])); }, []);
  const crocOptions = useMemo(() => statuses.map(x => ({ id: x.status, label: x.status })), [statuses]);

  const chips: FilterChip[] = [
    ...crocSourceChips(f.source, sourceOptions, p => set({ source: { ...f.source, ...p } })),
    ...f.personIds.map(id => ({ key: `p:${id}`, label: `Employee: ${people?.find(p => p.id === id)?.name ?? 'Employee'}`, onRemove: () => set({ personIds: f.personIds.filter(x => x !== id) }) })),
    ...f.tagIds.map(id => ({ key: `t:${id}`, label: `Lead tag: ${byId.get(id)?.label ?? 'Unknown tag'}`, onRemove: () => set({ tagIds: f.tagIds.filter(x => x !== id) }) })),
    ...f.stages.map(s => ({ key: `s:${s}`, label: `Counts as: ${LEAD_STATUS_LABEL[s as LeadStatus]}`, onRemove: () => set({ stages: f.stages.filter(x => x !== s) }) })),
    ...f.crocStatuses.map(c => ({ key: `c:${c}`, label: `Crocodial: ${c}`, onRemove: () => set({ crocStatuses: f.crocStatuses.filter(x => x !== c) }) })),
    ...f.callTypes.map(c => ({ key: `ct:${c}`, label: `Call: ${TYPE_LABEL[c]}`, onRemove: () => set({ callTypes: f.callTypes.filter(x => x !== c) }) })),
    ...(f.connected ? [{ key: 'conn', label: f.connected === 'YES' ? 'Connected' : f.connected === 'NO' ? 'Not connected' : 'Connection unknown', onRemove: () => set({ connected: '' }) }] : []),
    ...(f.linked ? [{ key: 'link', label: f.linked === 'LINKED' ? 'Linked to a lead' : 'Unlinked', onRemove: () => set({ linked: '' }) }] : []),
    ...(f.duration ? [{ key: 'dur', label: DURATIONS[f.duration]?.[2] ?? 'Duration', onRemove: () => set({ duration: '' }) }] : [])
  ];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3" aria-label="Calls" data-testid="croc-calls">
      <div>
        <h2 className="text-sm font-bold text-slate-800">Calls</h2>
        <p className="text-xs text-slate-500">"Lead tag" is the linked lead's tag now, not the outcome of the call. Calls without a verified CRM lead are shown as Unlinked.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FilterDrawer activeCount={chips.length} label="Call filters">
          {!personId && <CrocodialSourceFilters options={sourceOptions} departmentId={departmentId} value={f.source} onChange={source => set({ source })} />}
          {people && people.length > 1 && !personId && (
            <MultiSelect label="Employee" testId="croc-calls-person" options={people.map(p => ({ id: p.id, label: p.name }))} value={f.personIds} onChange={personIds => set({ personIds })} searchPlaceholder="Search employees" />
          )}
          {tags.length > 0 && (
            <MultiSelect label="Lead tag" testId="croc-calls-tag" options={tagOptions(tags)} value={f.tagIds} onChange={tagIds => set({ tagIds })} searchPlaceholder="Search tags" />
          )}
          <MultiSelect label="Counts as" options={LEAD_STATUSES.map(s => ({ id: s, label: LEAD_STATUS_LABEL[s] }))} value={f.stages} onChange={stages => set({ stages })} />
          {crocOptions.length > 0 && <MultiSelect label="Crocodial status" options={crocOptions} value={f.crocStatuses} onChange={crocStatuses => set({ crocStatuses })} />}
          <MultiSelect label="Call type" options={CALL_TYPES.map(t => ({ id: t, label: TYPE_LABEL[t] }))} value={f.callTypes} onChange={callTypes => set({ callTypes })} />
          <select aria-label="Connected" className={sel} value={f.connected} onChange={e => set({ connected: e.target.value as Filters['connected'] })}>
            <option value="">Connected or not</option>
            <option value="YES">Connected</option>
            <option value="NO">Not connected</option>
            <option value="UNKNOWN">Unknown</option>
          </select>
          <select aria-label="Linked to a lead" className={sel} value={f.linked} onChange={e => set({ linked: e.target.value as Filters['linked'] })}>
            <option value="">Linked or not</option>
            <option value="LINKED">Linked to a lead</option>
            <option value="UNLINKED">Unlinked</option>
          </select>
          <select aria-label="Call duration" className={sel} value={f.duration} onChange={e => set({ duration: e.target.value })}>
            {Object.entries(DURATIONS).map(([k, [, , label]]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </FilterDrawer>
        <select aria-label="Sort calls" className={sel} value={f.sort} onChange={e => set({ sort: e.target.value })}>
          {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      <FilterChips chips={chips} onClearAll={() => setF(x => ({ ...NONE, sort: x.sort }))} />
      {data && (
        <p className="text-xs text-slate-500" aria-live="polite" data-testid="croc-calls-count">
          {chips.length ? `Showing ${data.total} matching call${data.total === 1 ? '' : 's'} · ${chips.length} active filter${chips.length === 1 ? '' : 's'}` : `${data.total} call${data.total === 1 ? '' : 's'}`}
        </p>
      )}
      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={() => setN(x => x + 1)}>Try again</button></p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-xs min-w-[760px]">
          <thead className="text-left text-slate-500 bg-slate-50/60">
            <tr>
              <th scope="col" className="px-2.5 py-2 font-medium">When</th>
              {!personId && <th scope="col" className="px-2.5 py-2 font-medium">Employee</th>}
              <th scope="col" className="px-2.5 py-2 font-medium">Contact</th>
              <th scope="col" className="px-2.5 py-2 font-medium">Lead</th>
              <th scope="col" className="px-2.5 py-2 font-medium">Lead tag</th>
              <th scope="col" className="px-2.5 py-2 font-medium">Crocodial status</th>
              <th scope="col" className="px-2.5 py-2 font-medium">Call outcome</th>
              <th scope="col" className="px-2.5 py-2 font-medium">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100" aria-busy={loading}>
            {loading && !data ? (
              <tr><td colSpan={8} className="p-3"><div className="space-y-2" data-testid="croc-calls-skeleton" aria-hidden="true">{[0, 1, 2].map(i => <div key={i} className="h-7 rounded bg-slate-100 animate-pulse" />)}</div><span className="sr-only" role="status">Loading calls…</span></td></tr>
            ) : data && !data.items.length ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-500">
                {chips.length ? <>No calls match these filters. <button type="button" className="font-semibold text-indigo-700 underline" onClick={() => setF(x => ({ ...NONE, sort: x.sort }))}>Clear all filters</button></> : 'No calls in this period.'}
              </td></tr>
            ) : (
              data?.items.map(c => <CallRow key={c.id} c={c} showPerson={!personId} dim={loading} />)
            )}
          </tbody>
        </table>
      </div>
      {data && data.total > PAGE && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>Page {page} of {pages}</span>
          <span className="flex gap-1.5">
            <button type="button" className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
            <button type="button" className="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
          </span>
        </div>
      )}
    </div>
  );
};

const CallRow: React.FC<{ c: CrocodialCallRow; showPerson: boolean; dim: boolean }> = ({ c, showPerson, dim }) => (
  <tr className={dim ? 'opacity-60' : ''}>
    <td className="px-2.5 py-2 whitespace-nowrap">{when(c.callAt)}</td>
    {showPerson && <td className="px-2.5 py-2">{c.person.name}</td>}
    <td className="px-2.5 py-2">{c.contactName || '—'}{c.phone ? <div className="text-slate-400">{c.phone}</div> : null}</td>
    <td className="px-2.5 py-2">
      {!c.linked ? <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Unlinked</span> : c.lead ? c.lead.name : <span className="text-slate-500">Linked lead</span>}
    </td>
    <td className="px-2.5 py-2">{c.leadTag ? <TagChip tag={{ label: c.leadTag.label, colour: c.leadTag.colour as never, retired: c.leadTag.retired }} /> : <span className="text-slate-400">—</span>}</td>
    <td className="px-2.5 py-2">{c.crocodialStatus || '—'}</td>
    <td className="px-2.5 py-2 whitespace-nowrap">
      {TYPE_LABEL[c.callType ?? 'unknown'] ?? c.callType}
      {' · '}
      {c.connected === null ? 'connection unknown' : c.connected ? 'connected' : 'not connected'}
    </td>
    <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">{dur(c.durationSeconds)}</td>
  </tr>
);
