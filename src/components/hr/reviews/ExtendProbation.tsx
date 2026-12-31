import React, { useMemo, useState } from 'react';
import { CalendarPlus, Loader2 } from 'lucide-react';
import type { ReviewRow } from '../../../../shared/hrUpgrade';
import { Modal } from '../../hr-recruiter/ui';
import { btn, inputCls, selectCls } from '../../team-member/pipeline/shared';
import { fmtDate } from './reviewUi';

/** HR's Extend button on Employee Confirmations (20270423000300): the duration choices and the modal. The database checks who may and re-checks every date. */
export const EXTENSION_CHOICES = [15, 30, 60, 90] as const;

/** An ISO date (YYYY-MM-DD) plus whole days, in calendar days (no time zone: the dates are business days of the company). */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Open (not yet decided) records can be extended; a confirmed, closed or internship record cannot. */
export const extendable = (r: ReviewRow) => r.cycleType === 'PROBATION' && (r.status === 'PENDING' || r.status === 'ON_HOLD');

/** The Extend column: a button for authorized HR on an open record, "No access" for everybody else who can see the list, a dash when it is decided. */
export const ExtendCell: React.FC<{ r: ReviewRow; canExtend: boolean; disabled: boolean; onExtend: (r: ReviewRow) => void }> = ({ r, canExtend, disabled, onExtend }) => {
  if (!extendable(r)) return <span className="text-slate-400" data-testid="extend-closed">–</span>;
  // one's own probation is extended by another HR member (the database refuses it too)
  if (r.self) return <span className="text-slate-400" data-testid="extend-own">–</span>;
  if (!canExtend) return <span className="text-slate-400 whitespace-nowrap" title="Only HR can extend a probation period." data-testid="extend-no-access">No access</span>;
  return (
    <button type="button" className={`${btn.secondary} whitespace-nowrap`} disabled={disabled} onClick={() => onExtend(r)} aria-label={`Extend probation of ${r.employeeName}`} data-testid="extend-employee">
      <CalendarPlus className="w-3.5 h-3.5" aria-hidden />Extend
    </button>
  );
};

export interface ExtendInput { days?: number; newDate?: string; reason: string; expectedEnd: string }

export const ExtendModal: React.FC<{ r: ReviewRow; today: string; onClose: () => void; onSubmit: (r: ReviewRow, input: ExtendInput) => Promise<void> }> = ({ r, today, onClose, onSubmit }) => {
  const [choice, setChoice] = useState<string>('30');
  const [custom, setCustom] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentEnd = r.dueDate.slice(0, 10);
  const maxDate = addDaysIso(currentEnd, 365);
  const revised = useMemo(() => (choice === 'custom' ? custom : addDaysIso(currentEnd, Number(choice))), [choice, custom, currentEnd]);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(revised) && revised > currentEnd && revised <= maxDate;
  const reasonOk = reason.trim().length >= 5;
  const stillOverdue = dateOk && revised < today;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !dateOk || !reasonOk) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(r, { ...(choice === 'custom' ? { newDate: revised } : { days: Number(choice) }), reason: reason.trim(), expectedEnd: currentEnd });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The probation could not be extended. Please try again.');
      setBusy(false);
    }
  };
  return (
    <Modal title="Extend probation" onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={submit} className="space-y-3 px-5 py-4 text-sm" data-testid="extend-modal">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3 text-xs">
          <div><dt className="text-slate-500">Employee</dt><dd className="font-semibold text-slate-900" data-testid="extend-employee-name">{r.employeeName} <span className="font-normal text-slate-500">({r.employeeCode})</span></dd></div>
          <div><dt className="text-slate-500">Joining date</dt><dd className="font-semibold text-slate-900">{fmtDate(r.joiningDate)}</dd></div>
          <div><dt className="text-slate-500">Current probation end date</dt><dd className="font-semibold text-slate-900" data-testid="extend-current-end">{fmtDate(currentEnd)}</dd></div>
          <div><dt className="text-slate-500">Department</dt><dd className="font-semibold text-slate-900">{r.department ?? '–'}</dd></div>
        </dl>
        <label className="block text-xs font-semibold text-slate-600">Extension duration
          <select className={`${selectCls} mt-1 block w-full`} value={choice} onChange={e => setChoice(e.target.value)} disabled={busy} data-testid="extend-duration">
            {EXTENSION_CHOICES.map(n => <option key={n} value={n}>{n} days</option>)}
            <option value="custom">Custom date</option>
          </select></label>
        {choice === 'custom' && (
          <label className="block text-xs font-semibold text-slate-600">Revised end date
            <input type="date" className={`${inputCls} mt-1 block w-full`} min={addDaysIso(currentEnd, 1)} max={maxDate} value={custom} onChange={e => setCustom(e.target.value)} disabled={busy} data-testid="extend-custom-date" />
          </label>
        )}
        <p className="text-xs text-slate-600">Revised probation end date: <b className="text-slate-900" data-testid="extend-revised-end">{dateOk ? fmtDate(revised) : '–'}</b>
          {stillOverdue && <span className="block text-amber-700">This date has already passed, so the employee stays Overdue until it is extended further or confirmed.</span>}</p>
        <label className="block text-xs font-semibold text-slate-600">Reason for extension
          <textarea className={`${inputCls} mt-1 block w-full`} rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} disabled={busy}
            placeholder="Why is the probation being extended?" data-testid="extend-reason" /></label>
        <p className="text-[11px] text-slate-500">The employee is e-mailed the revised date (not the reason). The extension is saved in the history with your name.</p>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert" data-testid="extend-error">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className={btn.primary} disabled={busy || !dateOk || !reasonOk} data-testid="extend-confirm">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}{busy ? 'Extending…' : 'Confirm Extension'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
