import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import type { SalesOhLeadFilterOptions, SalesOhLeadScope } from '../../../shared/contracts';
import { useAuth } from '../../context/AuthContext';
import { salesHeadApi } from '../../lib/api/endpoints';
import { tcSelect } from '../telecaller/ui';

/**
 * Sales Operations Head: leads by employee. One bar for the Lead List and the Leads pages: (a department, when the head supervises several), an employee view
 * (My Leads / All Department Leads / Department Head / Team Lead / Team Member) and, for a designation, the people of that designation. Every department and
 * name comes from the database (public.sales_oh_lead_filter_options, which checks the caller); nothing is listed here by hand. The bar only chooses what to ask
 * for: the database decides what the Operations Head may read, so a choice can never widen it.
 */
export interface OhLeadSelection { departmentId: string; scope: SalesOhLeadScope; personId: string }
type Designation = Exclude<SalesOhLeadScope, 'ALL' | 'MINE'>;

export const OH_SCOPE_LABEL: Record<SalesOhLeadScope, string> = {
  MINE: 'My Leads', ALL: 'All Department Leads', DEPARTMENT_HEAD: 'Department Head', TEAM_LEAD: 'Team Lead', TEAM_MEMBER: 'Team Member'
};
const VIEW_ORDER: SalesOhLeadScope[] = ['MINE', 'ALL', 'DEPARTMENT_HEAD', 'TEAM_LEAD', 'TEAM_MEMBER'];
const PLURAL: Record<Designation, string> = { DEPARTMENT_HEAD: 'Department Heads', TEAM_LEAD: 'Team Leads', TEAM_MEMBER: 'Team Members' };
export const isDesignation = (s: SalesOhLeadScope): s is Designation => s !== 'ALL' && s !== 'MINE';

/** A short sentence for the list header: whose leads are shown. */
export function selectionLabel(options: SalesOhLeadFilterOptions, sel: OhLeadSelection): string {
  const dept = options.departments.find(d => d.id === sel.departmentId)?.name;
  const where = options.departments.length > 1 && dept ? ` in ${dept}` : '';
  if (sel.scope === 'MINE') return `Your own leads${where}`;
  if (sel.scope === 'ALL') return `Every lead of the department${dept ? ` (${dept})` : ''}`;
  const person = options.people.find(p => p.id === sel.personId)?.name;
  return person ? `Leads of ${person}${where}` : `Leads of every ${OH_SCOPE_LABEL[sel.scope]}${where}`;
}

const storeKey = (userId: string, page: string) => `crm:oh-lead-filter:${userId}:${page}`;
function readStored(key: string): Partial<OhLeadSelection> | null {
  try { const v = JSON.parse(sessionStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** What to show for a stored or default choice: only departments, designations and people the database offered; anything else falls back. */
function settle(options: SalesOhLeadFilterOptions, wanted: Partial<OhLeadSelection> | null, fallbackScope: SalesOhLeadScope): OhLeadSelection {
  const active = options.activeDepartmentId && options.departments.some(d => d.id === options.activeDepartmentId) ? options.activeDepartmentId : options.departments[0]?.id ?? '';
  const departmentId = wanted?.departmentId && options.departments.some(d => d.id === wanted.departmentId) ? wanted.departmentId : active;
  const scope = wanted?.scope && VIEW_ORDER.includes(wanted.scope) ? wanted.scope : fallbackScope;
  const person = wanted?.personId && isDesignation(scope) && options.people.some(p => p.id === wanted.personId && p.designation === scope && p.departmentId === departmentId) ? wanted.personId : '';
  return { departmentId, scope, personId: person };
}

/**
 * Loads the options and keeps the choice (per page, per browser tab). Not an Operations Head, an older database without the migration, or any failure:
 * `status` is 'unavailable' and the page shows what it always showed. The department is the one open in the header: choosing another one here switches the
 * dashboard to it (the same switch as the header's), so every action on the page (assign, field visit, lead details) works in that department too.
 */
export function useOhLeadFilter(page: string, enabled: boolean, defaultScope: SalesOhLeadScope) {
  const { user, profile, chooseDepartment } = useAuth();
  const userId = user?.id || profile?.id || '';
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'unavailable'; options: SalesOhLeadFilterOptions | null }>({ status: enabled ? 'loading' : 'unavailable', options: null });
  const [selection, setSelectionState] = useState<OhLeadSelection | null>(null);

  useEffect(() => {
    if (!enabled) { setState({ status: 'unavailable', options: null }); return; }
    let live = true;
    salesHeadApi.ohLeadFilterOptions().then(
      options => {
        if (!live) return;
        if (!options.departments.length) { setState({ status: 'unavailable', options: null }); return; }
        setState({ status: 'ready', options });
        setSelectionState(settle(options, readStored(storeKey(userId, page)), defaultScope));
      },
      () => live && setState({ status: 'unavailable', options: null })
    );
    return () => { live = false; };
  }, [enabled, userId, page, defaultScope]);

  const setSelection = useCallback((next: OhLeadSelection) => {
    const options = state.options;
    if (!options) return;
    const settled = settle(options, next, defaultScope);
    try { sessionStorage.setItem(storeKey(userId, page), JSON.stringify(settled)); } catch { /* private mode: the choice lasts until the page is left */ }
    setSelectionState(settled);
    // another department: the dashboard follows (it reloads for that department; the stored choice above is read again, without a person from the old one)
    if (settled.departmentId && settled.departmentId !== options.activeDepartmentId) chooseDepartment(settled.departmentId);
  }, [state.options, userId, page, defaultScope, chooseDepartment]);

  return { status: state.status, options: state.options, selection, setSelection };
}

export const OhLeadFilterBar: React.FC<{ options: SalesOhLeadFilterOptions; selection: OhLeadSelection; onChange: (next: OhLeadSelection) => void }> = ({ options, selection, onChange }) => {
  const people = useMemo(
    () => (isDesignation(selection.scope) ? options.people.filter(p => p.designation === selection.scope && p.departmentId === selection.departmentId) : []),
    [options.people, selection.scope, selection.departmentId]
  );
  const designation = isDesignation(selection.scope) ? selection.scope : null;
  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filter leads by employee" data-testid="oh-lead-filter">
      <Users className="w-4 h-4 text-slate-400 mb-3 hidden sm:block" aria-hidden="true" />
      {options.departments.length > 1 && (
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500 min-w-[10rem]">
          Department
          <select className={tcSelect} value={selection.departmentId} onChange={e => onChange({ departmentId: e.target.value, scope: selection.scope, personId: '' })} data-testid="oh-filter-department">
            {options.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500 min-w-[11rem]">
        Employee view
        <select className={tcSelect} value={selection.scope} onChange={e => onChange({ ...selection, scope: e.target.value as SalesOhLeadScope, personId: '' })} data-testid="oh-filter-view">
          {VIEW_ORDER.map(v => <option key={v} value={v}>{OH_SCOPE_LABEL[v]}</option>)}
        </select>
      </label>
      {designation && (
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500 min-w-[12rem]">
          {OH_SCOPE_LABEL[designation]} name
          <select className={tcSelect} value={selection.personId} onChange={e => onChange({ ...selection, personId: e.target.value })} data-testid="oh-filter-person">
            <option value="">{`All ${PLURAL[designation]}`}</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name}{p.team ? ` · ${p.team}` : ''}</option>)}
          </select>
          {people.length === 0 && <span className="font-normal text-slate-500" data-testid="oh-filter-none">{`No active ${OH_SCOPE_LABEL[designation]} in this department.`}</span>}
        </label>
      )}
    </div>
  );
};
