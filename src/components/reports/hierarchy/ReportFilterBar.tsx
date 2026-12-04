import React from 'react';
import { RotateCcw } from 'lucide-react';
import { inputCls, selectCls } from '../../team-member/pipeline/shared';
import { Stat, todayIso } from '../reportUi';

/**
 * The one filter bar of every Daily Reports view (Operations Head, Department Head, Team Lead, Team Member): the same fields, spacing and
 * dropdown style at every level; only the first (hierarchy) filter changes with the role.
 */
export const FilterField: React.FC<{ label: string; htmlFor: string; children: React.ReactNode; grow?: boolean }> = ({ label, htmlFor, children, grow }) => (
  <div className={grow ? 'min-w-40 flex-1' : 'min-w-36'}>
    <label className="block text-[11px] font-semibold text-slate-600 mb-1" htmlFor={htmlFor}>{label}</label>
    {children}
  </div>
);

export const FilterSelect: React.FC<{ id: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }> = ({ id, value, onChange, options }) => (
  <select id={id} className={`${selectCls} w-full`} value={value} onChange={e => onChange(e.target.value)}>
    {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);

export const DateFilter: React.FC<{ id: string; value: string; onChange: (v: string) => void; allowEmpty?: boolean }> = ({ id, value, onChange, allowEmpty }) => (
  <input id={id} type="date" className={`${inputCls} !py-1.5`} value={value} max={todayIso()} onChange={e => (e.target.value || allowEmpty) && onChange(e.target.value)} />
);

export const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'PENDING', label: 'Not Submitted' }
];

export const ReportFilterBar: React.FC<{ children: React.ReactNode; canClear: boolean; onClear: () => void; note?: React.ReactNode }> = ({ children, canClear, onClear, note }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-3" data-testid="daily-report-filters">
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Daily report filters">
      {children}
      <button type="button" onClick={onClear} disabled={!canClear} data-testid="clear-filters"
        className="inline-flex h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-default">
        <RotateCcw className="w-3 h-3" aria-hidden="true" /> Clear Filters
      </button>
    </div>
    {note ? <p className="mt-2 text-[11px] text-slate-500">{note}</p> : null}
  </div>
);

/** Total Employees, Reports Submitted, Reports Pending: counted from the cards on screen, so they always match them. */
export const ReportSummary: React.FC<{ total: number; submitted: number; pending: number; totalLabel?: string }> = ({ total, submitted, pending, totalLabel = 'Total Employees' }) => (
  <div className="grid grid-cols-3 gap-2" data-testid="daily-report-summary">
    <Stat label={totalLabel} value={total} />
    <Stat label="Reports Submitted" value={submitted} tone="good" />
    <Stat label="Reports Pending" value={pending} tone={pending ? 'warn' : 'neutral'} />
  </div>
);
