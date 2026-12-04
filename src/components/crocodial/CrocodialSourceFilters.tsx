import React, { useEffect, useMemo, useState } from 'react';
import type { CrocodialDivision, CrocodialFilterOption } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import type { FilterChip } from '../leadTags/TagFilters';

/**
 * (20270402000100) Crocodial Admin account -> Branch -> Division filters for Calls and Leads. The options are the real combinations the signed-in
 * person may see (croc_filter_options: the database decides), never a typed list; each level offers only what fits the levels above it, and a
 * level that no longer fits when a level above changes is cleared. The filtering itself happens in the database, before the page is cut.
 * Nothing is rendered for someone with no Crocodial people to filter by.
 */
export interface CrocSource { connectionId: string; branchId: string; division: '' | CrocodialDivision }
export const NO_CROC_SOURCE: CrocSource = { connectionId: '', branchId: '', division: '' };

const DIVISION_LABEL: Record<CrocodialDivision, string> = { SALES: 'Sales', SUPPORT: 'Support' };
const sel = 'px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm';

/** the options (loaded once per screen) */
export function useCrocodialFilterOptions(enabled = true): CrocodialFilterOption[] {
  const [options, setOptions] = useState<CrocodialFilterOption[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    crocodialApi.filterOptions().then(o => live && setOptions(o ?? []), () => live && setOptions([]));
    return () => { live = false; };
  }, [enabled]);
  return options;
}

/** The parameters the calls / leads queries take for a selection. */
export const crocSourceParams = (s: CrocSource) => ({
  connectionId: s.connectionId || undefined,
  branchId: s.branchId ? Number(s.branchId) : undefined,
  division: s.division || undefined
});

export const crocSourceChips = (s: CrocSource, options: CrocodialFilterOption[], onChange: (p: Partial<CrocSource>) => void): FilterChip[] => [
  ...(s.connectionId ? [{ key: 'ca', label: `Crocodial account: ${options.find(o => o.connectionId === s.connectionId)?.connection ?? 'Account'}`, onRemove: () => onChange({ connectionId: '', branchId: '' }) }] : []),
  ...(s.branchId ? [{ key: 'cb', label: `Branch: ${options.find(o => String(o.branchId) === s.branchId)?.branch ?? `#${s.branchId}`}`, onRemove: () => onChange({ branchId: '' }) }] : []),
  ...(s.division ? [{ key: 'cd', label: `Division: ${DIVISION_LABEL[s.division]}`, onRemove: () => onChange({ division: '' }) }] : [])
];

export const CrocodialSourceFilters: React.FC<{
  options: CrocodialFilterOption[];
  value: CrocSource;
  onChange: (next: CrocSource) => void;
  /** the screen's own department (when it is one department's page): only that department's combinations are offered */
  departmentId?: string;
  /** Leads already have their own department / division filters: offer the account and the branch only */
  noDivision?: boolean;
}> = ({ options, value, onChange, departmentId, noDivision }) => {
  const rows = useMemo(() => options.filter(o => !departmentId || o.departmentId === departmentId), [options, departmentId]);
  const accounts = useMemo(() => [...new Map(rows.map(o => [o.connectionId, o.connection])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  const inAccount = useMemo(() => rows.filter(o => !value.connectionId || o.connectionId === value.connectionId), [rows, value.connectionId]);
  // by name; two different branches with one name (in different accounts) are told apart by their Crocodial id
  const branches = useMemo(() => {
    const byId = new Map(inAccount.filter(o => o.branchId !== null).map(o => [String(o.branchId), o.branch ?? `Branch #${o.branchId}`]));
    const names = [...byId.values()];
    return [...byId.entries()].map(([id, name]): [string, string] => [id, names.filter(n => n === name).length > 1 ? `${name} (#${id})` : name])
      .sort((a, b) => a[1].localeCompare(b[1]));
  }, [inAccount]);
  const inBranch = useMemo(() => inAccount.filter(o => !value.branchId || String(o.branchId) === value.branchId), [inAccount, value.branchId]);
  const divisions = useMemo(() => [...new Set(inBranch.map(o => o.division))], [inBranch]);

  // a selection that no longer fits the levels above it is cleared (never silently kept)
  useEffect(() => {
    const next = { ...value };
    if (value.connectionId && !accounts.some(([id]) => id === value.connectionId)) next.connectionId = '';
    if (value.branchId && !branches.some(([id]) => id === value.branchId)) next.branchId = '';
    if (value.division && !divisions.includes(value.division)) next.division = '';
    if (next.connectionId !== value.connectionId || next.branchId !== value.branchId || next.division !== value.division) onChange(next);
  }, [accounts, branches, divisions]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows.length) return null;
  return (
    <>
      <select aria-label="Crocodial account" data-testid="croc-source-account" className={sel} value={value.connectionId} onChange={e => onChange({ ...value, connectionId: e.target.value, branchId: '' })}>
        <option value="">All Crocodial accounts</option>
        {accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select aria-label="Crocodial branch" data-testid="croc-source-branch" className={sel} value={value.branchId} onChange={e => onChange({ ...value, branchId: e.target.value })}>
        <option value="">All branches</option>
        {branches.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      {!noDivision && <select aria-label="Division" data-testid="croc-source-division" className={sel} value={value.division} onChange={e => onChange({ ...value, division: e.target.value as CrocSource['division'] })}>
        <option value="">Sales and Support</option>
        {divisions.map(d => <option key={d} value={d}>{DIVISION_LABEL[d]}</option>)}
      </select>}
    </>
  );
};
