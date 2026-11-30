import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import type { LeadTag } from '../../../shared/contracts';
import { LEAD_STATUSES } from '../../../shared/contracts';
import { LEAD_STATUS_LABEL } from '../team-member/pipeline/shared';
import { TagChip } from './TagChip';

/**
 * Shared filter pieces for the Leads and Calls lists (20270322000100). Tags are always chosen by id; retired tags stay listed
 * (in their own group) so older leads and calls can still be found.
 */

export interface MultiOption {
  id: string;
  label: string;
  group?: string;
  /** how many records carry it (null: not counted yet) */
  count?: number | null;
  /** what the option shows instead of its label (e.g. a coloured chip) */
  render?: React.ReactNode;
}

/** A searchable multi-select popover with Select all and Clear. `onOpen` lets the caller count lazily. */
export const MultiSelect: React.FC<{
  label: string;
  options: MultiOption[];
  value: string[];
  onChange: (v: string[]) => void;
  onOpen?: () => void;
  searchPlaceholder?: string;
  emptyText?: string;
  testId?: string;
}> = ({ label, options, value, onChange, onOpen, searchPlaceholder = 'Search', emptyText = 'Nothing to choose from.', testId }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter(o => o.label.toLowerCase().includes(s)) : options;
  }, [options, q]);
  const groups = useMemo(() => {
    const m = new Map<string, MultiOption[]>();
    for (const o of shown) m.set(o.group || '', [...(m.get(o.group || '') || []), o]);
    return [...m.entries()];
  }, [shown]);
  const chosen = new Set(value);
  const toggle = (id: string) => onChange(chosen.has(id) ? value.filter(v => v !== id) : [...value, id]);
  return (
    <div className="relative" ref={ref} data-testid={testId}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => { if (!open) onOpen?.(); setOpen(o => !o); }}
        className={`w-full sm:w-auto inline-flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-sm ${value.length ? 'border-indigo-300 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white text-slate-700'}`}
      >
        <span>{label}{value.length ? ` (${value.length})` : ''}</span>
        <ChevronDown className="w-4 h-4" aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="absolute z-30 mt-1 left-0 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-lg p-2">
          <label className="relative block">
            <span className="sr-only">{`Search ${label.toLowerCase()}`}</span>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input autoFocus type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={searchPlaceholder} className="w-full pl-8 pr-2 py-2 rounded-lg border border-slate-200 text-sm" />
          </label>
          <div className="flex justify-between text-xs mt-2 px-1">
            <button type="button" className="font-semibold text-indigo-700" onClick={() => onChange([...new Set([...value, ...shown.map(o => o.id)])])}>Select all</button>
            <button type="button" className="font-semibold text-slate-600" onClick={() => onChange([])}>Clear</button>
          </div>
          <div role="listbox" aria-multiselectable="true" aria-label={label} className="mt-1 max-h-72 overflow-y-auto">
            {!shown.length && <p className="px-2 py-3 text-xs text-slate-500">{options.length ? 'No match.' : emptyText}</p>}
            {groups.map(([g, list]) => (
              <div key={g || '-'}>
                {g && <div className="px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">{g}</div>}
                {list.map(o => {
                  const on = chosen.has(o.id);
                  return (
                    <div
                      key={o.id}
                      role="option"
                      aria-selected={on}
                      tabIndex={0}
                      onClick={() => toggle(o.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(o.id); } }}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-slate-50 focus:bg-slate-50 focus:outline-none"
                    >
                      <span className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${on ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300'}`}>{on && <Check className="w-3 h-3" />}</span>
                      <span className="flex-1 min-w-0 truncate text-sm">{o.render ?? o.label}</span>
                      {o.count !== undefined && <span className="text-xs text-slate-400 tabular-nums">{o.count === null ? '…' : o.count}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/** The tag options: active tags grouped by what they count as (pipeline order), then the retired ones. */
export function tagOptions(tags: LeadTag[], counts?: Record<string, number> | null): MultiOption[] {
  const count = (id: string) => (counts === undefined ? undefined : counts === null ? null : counts[id] ?? 0);
  const active = LEAD_STATUSES.flatMap(stage =>
    tags.filter(t => !t.retired && t.stage === stage).map(t => ({ id: t.id, label: t.label, group: `Counts as ${LEAD_STATUS_LABEL[stage]}`, count: count(t.id), render: <TagChip tag={t} /> }))
  );
  const retired = tags.filter(t => t.retired).map(t => ({ id: t.id, label: t.label, group: 'Retired tags', count: count(t.id), render: <TagChip tag={t} /> }));
  return [...active, ...retired];
}

export interface FilterChip { key: string; label: string; onRemove: () => void }

/** The active filters as removable chips, with Clear all. */
export const FilterChips: React.FC<{ chips: FilterChip[]; onClearAll: () => void }> = ({ chips, onClearAll }) =>
  chips.length ? (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
      {chips.map(c => (
        <span key={c.key} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-indigo-50 text-indigo-800 text-xs font-medium">
          {c.label}
          <button type="button" aria-label={`Remove filter ${c.label}`} onClick={c.onRemove} className="p-0.5 rounded-full hover:bg-indigo-100">
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <button type="button" className="text-xs font-semibold text-slate-600 underline ml-1" onClick={onClearAll}>Clear all</button>
    </div>
  ) : null;

/**
 * The advanced filters: inline from the small-tablet width up, a bottom drawer on a phone (opened by "Filters (n)").
 */
export const FilterDrawer: React.FC<{ activeCount: number; children: React.ReactNode; label?: string }> = ({ activeCount, children, label = 'Filters' }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="sm:hidden inline-flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" aria-expanded={open} onClick={() => setOpen(true)}>
        <SlidersHorizontal className="w-4 h-4" /> {label}{activeCount ? ` (${activeCount})` : ''}
      </button>
      {open && <div className="sm:hidden fixed inset-0 z-30 bg-slate-900/30" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div
        role={open ? 'dialog' : undefined}
        aria-label={open ? label : undefined}
        className={`${open ? 'fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl flex flex-col gap-2' : 'hidden'} sm:static sm:z-auto sm:max-h-none sm:overflow-visible sm:rounded-none sm:bg-transparent sm:p-0 sm:shadow-none sm:flex sm:flex-row sm:flex-wrap sm:items-center sm:gap-2`}
      >
        {children}
        {open && (
          <button type="button" className="sm:hidden mt-2 w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold" onClick={() => setOpen(false)}>
            Show results
          </button>
        )}
      </div>
    </>
  );
};

/** State kept for this browser tab, so filters survive opening a lead and coming back. */
export function useSessionState<T>(key: string, init: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = sessionStorage.getItem(key);
      return s ? (JSON.parse(s) as T) : init;
    } catch {
      return init;
    }
  });
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: filters just are not kept */ }
  }, [key, v]);
  return [v, setV];
}
