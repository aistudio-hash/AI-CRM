import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import {
  CRM_ACCOUNT_STATUS_LABEL, CRM_DELETE_REASON_MAX, crmProfileDeleteSchema, type CrmDeletePreview, type CrmDeleteResult
} from '../../../../shared/crmProfileDeletion';
import { crmProfilesApi } from '../../../lib/api/crmProfiles';
import { errorMessage } from '../../../lib/api/client';
import { CRM_PROFILE_DELETED_EVENT } from '../../../lib/crmDeleteAccess';
import { toast } from '../../../lib/feedback/feedbackStore';
import { btn, Dialog } from '../../team-member/pipeline/shared';

export const DELETE_CRM_WARNING = "Are you sure you want to delete this employee's CRM profile? The employee will no longer be able to access the CRM.";

/** The red Delete CRM trigger, the same everywhere it appears (HR Team Members, Team Members & Access). */
export const DeleteCrmButton: React.FC<{ name: string; onClick: () => void; disabled?: boolean; compact?: boolean; testId?: string }> = ({ name, onClick, disabled, compact, testId }) => (
  <button type="button" onClick={onClick} disabled={disabled} aria-label={`Delete CRM profile of ${name}`} data-testid={testId ?? 'delete-crm'}
    className={`inline-flex items-center gap-1 rounded-md bg-rose-600 font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'}`}>
    <Trash2 size={compact ? 11 : 12} aria-hidden="true" /> Delete CRM
  </button>
);

/**
 * The Delete CRM confirmation: who the person is (from the database, never from the row on screen), the warning, the mandatory reason, Cancel and
 * Confirm Delete. Nothing is deleted before Confirm Delete; the button is disabled while the request runs, so a double click sends one request, and
 * the database's row lock turns any second request into "already deleted". The database checks the caller again (HR / Managing Director only).
 */
export const DeleteCrmDialog: React.FC<{ person: { id: string; name: string }; onClose: () => void; onDeleted?: (r: CrmDeleteResult) => void }> = ({ person, onClose, onDeleted }) => {
  const [preview, setPreview] = useState<CrmDeletePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try { setPreview(await crmProfilesApi.preview(person.id)); } catch (e) { setLoadError(errorMessage(e)); }
  }, [person.id]);
  useEffect(() => { void load(); }, [load]);

  const close = () => { if (!busy) onClose(); };

  const confirm = async () => {
    if (busy || sent.current || !preview) return;
    const parsed = crmProfileDeleteSchema.safeParse({ reason });
    if (!parsed.success) { setReasonError(parsed.error.issues[0]?.message ?? 'Enter the reason.'); return; }
    setReasonError(null); setError(null); setBusy(true); sent.current = true;
    try {
      const res = await crmProfilesApi.remove(person.id, parsed.data.reason);
      window.dispatchEvent(new Event(CRM_PROFILE_DELETED_EVENT));
      toast.success(`${res.name}'s CRM profile was deleted. Their access is revoked${res.queued > 0 ? ` and ${res.queued} open item${res.queued === 1 ? '' : 's'} wait${res.queued === 1 ? 's' : ''} in the Reassignment Required queue` : ''}.`);
      onDeleted?.(res);
      onClose();
    } catch (e) {
      sent.current = false;
      const msg = errorMessage(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const work = preview?.work;
  const queued = work ? work.customers + work.verifications + work.openTasks + work.directReports : 0;
  const rows: [string, React.ReactNode][] = preview ? [
    ['Employee Name', preview.name], ['Employee ID', preview.employeeId], ['Email Address', preview.email], ['Department', preview.department ?? '–'],
    ['Designation', preview.designation ?? '–'], ['Current Account Status', CRM_ACCOUNT_STATUS_LABEL[preview.status] ?? preview.status]
  ] : [];

  return (
    <Dialog title={`Delete CRM profile · ${person.name}`} onClose={close} persistent={busy} size="lg">
      <div className="space-y-4" data-testid="delete-crm-dialog">
        {loadError ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm font-semibold text-rose-700">{loadError}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn.secondary} onClick={() => void load()}>Try again</button>
              <button type="button" className={btn.secondary} onClick={onClose}>Close</button>
            </div>
          </div>
        ) : !preview ? (
          <p role="status" className="flex items-center gap-2 py-6 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the employee…</p>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2" data-testid="delete-crm-details">
              {rows.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k}</dt>
                  <dd className="break-words font-medium text-slate-900">{v}</dd>
                </div>
              ))}
            </dl>

            <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="font-semibold">{DELETE_CRM_WARNING}</p>
            </div>
            <p className="text-xs text-slate-600">
              Their sign-in is disabled and open sessions end. Attendance, daily reports, salary, incentives, performance records, customers and tasks are kept.
              {queued > 0 ? ` ${queued} open item${queued === 1 ? '' : 's'} (clients, verifications, tasks, team members) will wait in the Reassignment Required queue for a manager.` : ''}
              {work && work.leadsOwned > 0 ? ` ${work.leadsOwned} lead${work.leadsOwned === 1 ? '' : 's'} / customer${work.leadsOwned === 1 ? '' : 's'} they own stay available to their managers for reassignment.` : ''}
            </p>

            <div>
              <label htmlFor="delete-crm-reason" className="mb-1 block text-xs font-semibold text-slate-700">
                Reason for deleting the CRM profile <span className="text-rose-600" aria-hidden="true">*</span>
              </label>
              <textarea id="delete-crm-reason" rows={3} required maxLength={CRM_DELETE_REASON_MAX} value={reason} disabled={busy}
                aria-invalid={reasonError ? true : undefined} aria-describedby={reasonError ? 'delete-crm-reason-error' : 'delete-crm-reason-count'}
                onChange={e => { setReason(e.target.value); if (reasonError) setReasonError(null); }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-200 disabled:bg-slate-50"
                placeholder="For example: resigned, last working day 30 November" data-testid="delete-crm-reason" />
              <div className="mt-1 flex justify-between gap-2 text-[11px]">
                <span id="delete-crm-reason-error" className="text-rose-600">{reasonError ?? ''}</span>
                <span id="delete-crm-reason-count" className="text-slate-400">{reason.length}/{CRM_DELETE_REASON_MAX}</span>
              </div>
            </div>

            {error ? <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p> : null}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={btn.secondary} onClick={close} disabled={busy} data-testid="delete-crm-cancel">Cancel</button>
              <button type="button" onClick={() => void confirm()} disabled={busy} aria-busy={busy} data-testid="delete-crm-confirm"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                {busy ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
};
