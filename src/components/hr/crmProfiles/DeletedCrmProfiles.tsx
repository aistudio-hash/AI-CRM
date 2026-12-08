import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, UserX } from 'lucide-react';
import { CRM_ACCOUNT_STATUS_LABEL, type DeletedCrmProfile, type DeletedCrmProfileList, type DeletedCrmProfilesQuery } from '../../../../shared/crmProfileDeletion';
import { crmProfilesApi } from '../../../lib/api/crmProfiles';
import { errorMessage } from '../../../lib/api/client';
import { CRM_PROFILE_DELETED_EVENT } from '../../../lib/crmDeleteAccess';
import { btn, Dialog, ErrorBanner, inputCls, selectCls, Spinner } from '../../team-member/pipeline/shared';

const PAGE_SIZE = 50;
// the business day and time are India's, whatever the browser's clock says
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
const fmtDate = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : '–');
const fmtTime = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '–');

/**
 * Deleted CRM Profiles: every CRM profile deleted with Delete CRM, newest first, with who deleted it, when and why. Only the Super Admin and
 * authorised HR (a Department HR: their department) can open it: the database refuses everybody else, and the screens show the tab only to them.
 * `departmentId` pre-selects a department (Team Members & Access opens on its own department); the person can still choose another or all.
 */
export const DeletedCrmProfiles: React.FC<{ departmentId?: string }> = ({ departmentId }) => {
  const [filters, setFilters] = useState<DeletedCrmProfilesQuery>({ page: 1, pageSize: PAGE_SIZE, departmentId });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<DeletedCrmProfileList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<DeletedCrmProfile | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await crmProfilesApi.deleted(filters);
      if (mine === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(errorMessage(e) || 'The deleted CRM profiles could not be loaded.');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(CRM_PROFILE_DELETED_EVENT, on);
    return () => window.removeEventListener(CRM_PROFILE_DELETED_EVENT, on);
  }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setFilters(f => (f.q ?? '') === search.trim() ? f : { ...f, q: search.trim() || undefined, page: 1 }), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const rows = data?.rows ?? [];
  const page = data?.page ?? 1;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const set = (patch: Partial<DeletedCrmProfilesQuery>) => setFilters(f => ({ ...f, ...patch, page: patch.page ?? 1 }));

  return (
    <div className="space-y-3" data-testid="deleted-crm-profiles">
      <fieldset className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-2">
        <legend className="sr-only">Filters</legend>
        <label className="text-xs font-semibold text-slate-600">Search
          <input className={`${inputCls} mt-1`} value={search} placeholder="Name, e-mail or employee ID" maxLength={80} onChange={e => setSearch(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Department
          <select className={`${selectCls} mt-1 w-full`} value={filters.departmentId ?? ''} onChange={e => set({ departmentId: e.target.value || undefined })}>
            {(data?.departments.length ?? 0) !== 1 ? <option value="">All Departments</option> : null}
            {(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      </fieldset>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!data && loading ? <Spinner label="Loading deleted CRM profiles…" /> : null}
      {data && rows.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500" role="status">
          <UserX className="mx-auto mb-2 h-6 w-6 text-slate-300" aria-hidden="true" />
          {filters.q || filters.departmentId ? 'No deleted CRM profile matches these filters.' : 'No CRM profile has been deleted yet.'}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm" data-testid="deleted-crm-table">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Employee Name</th><th className="px-3 py-2">Employee ID</th><th className="px-3 py-2">Email Address</th>
                <th className="px-3 py-2">Department</th><th className="px-3 py-2">Designation</th><th className="px-3 py-2">Deleted By</th>
                <th className="px-3 py-2">Deleted Date</th><th className="px-3 py-2">Deleted Time</th><th className="px-3 py-2">Reason for Deletion</th>
                <th className="px-3 py-2">Account Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => (
                <tr key={r.id} data-testid={`deleted-crm-row-${r.id}`}>
                  <td className="px-3 py-2 font-semibold text-slate-900">
                    <button type="button" className="text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 rounded" onClick={() => setDetail(r)}
                      aria-label={`Deletion details of ${r.name}`}>{r.name}</button>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.employeeId}</td>
                  <td className="px-3 py-2 break-all">{r.email}</td>
                  <td className="px-3 py-2">{r.department ?? '–'}</td>
                  <td className="px-3 py-2">{r.designation ?? '–'}</td>
                  <td className="px-3 py-2">{r.deletedBy ?? '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.deletedAt)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtTime(r.deletedAt)}</td>
                  <td className="px-3 py-2 max-w-xs"><span className="line-clamp-2 break-words" title={r.reason ?? ''}>{r.reason ?? '–'}</span></td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                      {CRM_ACCOUNT_STATUS_LABEL[r.status] ?? r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {data && data.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>{data.total} deleted CRM profile{data.total === 1 ? '' : 's'} · page {page} of {pages}</span>
          <div className="flex gap-2">
            <button type="button" className={btn.secondary} onClick={() => void load()} disabled={loading}><RefreshCw size={13} aria-hidden="true" /> Refresh</button>
            <button type="button" className={btn.secondary} disabled={page <= 1 || loading} onClick={() => set({ page: page - 1 })} aria-label="Previous page"><ChevronLeft size={13} aria-hidden="true" /></button>
            <button type="button" className={btn.secondary} disabled={page >= pages || loading} onClick={() => set({ page: page + 1 })} aria-label="Next page"><ChevronRight size={13} aria-hidden="true" /></button>
          </div>
        </div>
      ) : null}

      {detail ? (
        <Dialog title={`Deleted CRM profile · ${detail.name}`} onClose={() => setDetail(null)} size="lg">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2" data-testid="deleted-crm-detail">
            {([
              ['Employee Name', detail.name], ['Employee ID', detail.employeeId], ['Email Address', detail.email], ['Department', detail.department ?? '–'],
              ['Designation', detail.designation ?? '–'], ['Account Status', CRM_ACCOUNT_STATUS_LABEL[detail.status] ?? detail.status],
              ['Deleted By', detail.deletedBy ?? '–'], ['Deleted On', `${fmtDate(detail.deletedAt)}, ${fmtTime(detail.deletedAt)} (IST)`]
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k}</dt><dd className="break-words font-medium text-slate-900">{v}</dd></div>
            ))}
            <div className="sm:col-span-2"><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Reason for Deletion</dt>
              <dd className="whitespace-pre-wrap break-words text-slate-900">{detail.reason ?? '–'}</dd></div>
          </dl>
          <p className="text-xs text-slate-500">The account cannot sign in. Its attendance, reports, salary, performance and business records are kept; the deletion is in the audit log.</p>
          <div className="flex justify-end"><button type="button" className={btn.secondary} onClick={() => setDetail(null)}>Close</button></div>
        </Dialog>
      ) : null}
    </div>
  );
};
