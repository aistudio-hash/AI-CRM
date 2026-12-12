import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { History, RefreshCw, Save } from 'lucide-react';
import type { SupportMappingOverview, SupportMappingPreview, SupportMappingSalesDepartment, SupportMappingSupportDepartment, SupportStaffing } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { supportAllocationApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { btn, ErrorBanner, Field, inputCls, Pill, selectCls, Spinner } from '../team-member/pipeline/shared';

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const staffLine = (s: SupportStaffing) =>
  `${s.departmentHeads > 0 ? `Department Head ${s.departmentHead ?? ''}`.trim() : 'no Department Head'} · ${plural(s.teamLeads, 'Team Lead')} · ${plural(s.teamMembers, 'Team Member')} · ${plural(s.consultants, 'Technical Consultant')}`;
const servedBy = (d: SupportMappingSalesDepartment) => d.current?.supportDepartmentName ?? 'Its own department';

/**
 * Super Admin > Company > Support mapping (migration 20270501000400; docs/SUPPORT_ALLOCATION.md): which Support department serves each Sales
 * department's NEW customers. Entered by hand, from a date, with a preview before saving and the whole history kept. A mapping only applies to
 * customers whose payment Accounts confirms from its start on: nobody is moved and no existing customer changes. The database checks the role and
 * every rule; before its migration is run the server answers with an error, shown here.
 */
export const SupportMapping: React.FC = () => {
  const [data, setData] = useState<SupportMappingOverview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try { setData(await supportAllocationApi.overview()); } catch (e) { setData(null); setError(errorMessage(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-6" data-testid="support-mapping">
      <PageTitle
        title="Support mapping"
        subtitle="Choose which Support department serves each Sales department's new customers. It applies to customers whose payment Accounts confirms from the start time on: nobody is moved, and customers already served keep their Support."
        actions={<button type="button" className={btn.secondary} onClick={() => void load()}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Reload</button>}
      />
      {notice && <p role="status" data-testid="sm-notice" className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
      {error && (
        <div className="space-y-1">
          <ErrorBanner message={error} onRetry={() => void load()} />
          <p className="text-[11px] text-slate-500">If this keeps failing, the database migration 20270501000400_support_allocation_admin.sql may not have been run yet.</p>
        </div>
      )}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <section aria-labelledby="sm-sales" className="space-y-3">
            <h2 id="sm-sales" className="text-sm font-bold text-slate-900">Sales departments</h2>
            {data.salesDepartments.length === 0 && <p className="text-xs text-slate-500">No department has a Sales team yet.</p>}
            {data.salesDepartments.map(d => (
              <article key={d.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3" data-testid={`sm-row-${d.slug}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-bold text-slate-900">{d.name}</h3>
                    <p className="text-xs text-slate-600">
                      Served by <strong data-testid={`sm-current-${d.slug}`}>{servedBy(d)}</strong>
                      {d.current ? ` since ${when(d.current.effectiveFrom)} (version ${d.current.version})` : ' (no mapping)'}
                    </p>
                    {d.pending && (
                      <p className="text-xs text-orange-700" data-testid={`sm-pending-${d.slug}`}>
                        <Pill tone="orange">Waiting</Pill> From {when(d.pending.effectiveFrom)}: {d.pending.supportDepartmentName ?? 'its own department'}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500">{plural(d.routedAway, 'customer')} routed to another Support department · {d.servedByItself} served by its own</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.primary} onClick={() => { setEditing(editing === d.id ? null : d.id); setNotice(''); }}>Change</button>
                    <button type="button" className={btn.secondary} aria-expanded={historyOf === d.id} onClick={() => setHistoryOf(historyOf === d.id ? null : d.id)}>
                      <History className="w-4 h-4" aria-hidden="true" /> History
                    </button>
                  </div>
                </div>
                {editing === d.id && (
                  <ChangeForm
                    sales={d}
                    support={data.supportDepartments}
                    onCancel={() => setEditing(null)}
                    onSaved={(text, overview) => { setData(overview); setEditing(null); setNotice(text); }}
                  />
                )}
                {historyOf === d.id && <HistoryTable d={d} />}
              </article>
            ))}
          </section>
          <section aria-labelledby="sm-support" className="space-y-3">
            <h2 id="sm-support" className="text-sm font-bold text-slate-900">Support departments</h2>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <table className="w-full text-xs">
                <thead className="text-left text-slate-500"><tr>
                  <th className="px-3 py-2 font-semibold">Department</th><th className="px-3 py-2 font-semibold">Department Head</th>
                  <th className="px-3 py-2 font-semibold">Team Leads</th><th className="px-3 py-2 font-semibold">Team Members</th>
                  <th className="px-3 py-2 font-semibold">Consultants</th><th className="px-3 py-2 font-semibold">Customers from other departments</th>
                </tr></thead>
                <tbody>
                  {data.supportDepartments.map(s => (
                    <tr key={s.id} className="border-t border-slate-100" data-testid={`sm-support-${s.slug}`}>
                      <td className="px-3 py-2 font-semibold text-slate-800">{s.name}</td>
                      <td className="px-3 py-2">{s.staffing.departmentHead ?? <Pill tone="orange">None</Pill>}</td>
                      <td className="px-3 py-2">{s.staffing.teamLeads || <Pill tone="orange">None</Pill>}</td>
                      <td className="px-3 py-2">{s.staffing.teamMembers}</td>
                      <td className="px-3 py-2">{s.staffing.consultants}</td>
                      <td className="px-3 py-2">{s.servedFromOthers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};

const HistoryTable: React.FC<{ d: SupportMappingSalesDepartment }> = ({ d }) => (
  <div className="overflow-x-auto" data-testid={`sm-history-${d.slug}`}>
    {d.history.length === 0 ? <p className="text-xs text-slate-500">No mapping has ever been set: this department serves its own customers.</p> : (
      <table className="w-full text-xs">
        <thead className="text-left text-slate-500"><tr>
          <th className="py-1.5 pr-3 font-semibold">Version</th><th className="py-1.5 pr-3 font-semibold">Support department</th><th className="py-1.5 pr-3 font-semibold">From</th>
          <th className="py-1.5 pr-3 font-semibold">Reason</th><th className="py-1.5 pr-3 font-semibold">Set by</th><th className="py-1.5 font-semibold">State</th>
        </tr></thead>
        <tbody>
          {d.history.map(h => (
            <tr key={h.mappingId} className="border-t border-slate-100">
              <td className="py-1.5 pr-3">{h.version}</td>
              <td className="py-1.5 pr-3">{h.supportDepartmentName ?? 'Its own department (no mapping)'}</td>
              <td className="py-1.5 pr-3 whitespace-nowrap">{when(h.effectiveFrom)}</td>
              <td className="py-1.5 pr-3">{h.reason}</td>
              <td className="py-1.5 pr-3">{h.setBy ?? 'Unknown'}</td>
              <td className="py-1.5">{h.started ? <Pill tone="green">In force or past</Pill> : <Pill tone="orange">Waiting</Pill>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);

const ChangeForm: React.FC<{
  sales: SupportMappingSalesDepartment;
  support: SupportMappingSupportDepartment[];
  onCancel: () => void;
  onSaved: (text: string, overview: SupportMappingOverview) => void;
}> = ({ sales, support, onCancel, onSaved }) => {
  const [target, setTarget] = useState(sales.current?.supportDepartmentId ?? '');
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [local, setLocal] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<SupportMappingPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const [error, setError] = useState('');
  const options = useMemo(() => support.filter(s => s.id !== sales.id), [support, sales.id]);
  const effectiveFrom = mode === 'later' && local ? new Date(local).toISOString() : null;
  const request = { salesDepartmentId: sales.id, supportDepartmentId: target || null, effectiveFrom };
  const incomplete = mode === 'later' && !local;
  // any change to the form makes an earlier preview stale: it must be looked at again before saving
  const touch = () => { setPreview(null); setError(''); };

  const runPreview = async () => {
    setBusy('preview'); setError('');
    try { setPreview(await supportAllocationApi.preview(request)); } catch (e) { setPreview(null); setError(errorMessage(e)); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!preview?.canSave || reason.trim().length < 3) return;
    setBusy('save'); setError('');
    try {
      const r = await supportAllocationApi.save({ ...request, reason: reason.trim() });
      onSaved(r.unchanged
        ? `Nothing changed${r.cancelledPending ? ': the waiting change was cancelled' : ''}.`
        : `Saved: ${sales.name} is served by ${preview.servingAfter.own ? 'its own department' : preview.servingAfter.name} from ${when(preview.effectiveFrom)}.`, r.overview);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };

  return (
    <form className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-3" data-testid="sm-form" onSubmit={e => { e.preventDefault(); void runPreview(); }}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={`Support department for ${sales.name}'s new customers`} htmlFor="sm-target">
          <select id="sm-target" className={`${selectCls} w-full`} value={target} onChange={e => { setTarget(e.target.value); touch(); }}>
            <option value="">Its own department (no mapping)</option>
            {options.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <fieldset>
          <legend className="block text-xs font-medium text-slate-600 mb-1">Starts</legend>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5"><input type="radio" name="sm-when" checked={mode === 'now'} onChange={() => { setMode('now'); touch(); }} /> From now</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="sm-when" checked={mode === 'later'} onChange={() => { setMode('later'); touch(); }} /> From a date and time</label>
            {mode === 'later' && <input type="datetime-local" aria-label="Start date and time" className={`${inputCls} !w-auto`} value={local} onChange={e => { setLocal(e.target.value); touch(); }} />}
          </div>
        </fieldset>
      </div>
      <Field label="Reason (kept in the history and the audit log)" htmlFor="sm-reason">
        <textarea id="sm-reason" className={inputCls} rows={2} maxLength={1000} value={reason} onChange={e => { setReason(e.target.value); setError(''); }} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btn.secondary} disabled={busy !== null || incomplete}>{busy === 'preview' ? 'Checking…' : 'Preview'}</button>
        <button type="button" className={btn.primary} disabled={busy !== null || !preview?.canSave || reason.trim().length < 3} onClick={() => void save()}>
          <Save className="w-4 h-4" aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save mapping'}
        </button>
        <button type="button" className={btn.secondary} onClick={onCancel}>Cancel</button>
      </div>
      {!preview && <p className="text-[11px] text-slate-500">Preview first: saving is enabled once the preview shows nothing that blocks it and a reason is written.</p>}
      {error && <ErrorBanner message={error} />}
      {preview && <PreviewBox p={preview} />}
    </form>
  );
};

const PreviewBox: React.FC<{ p: SupportMappingPreview }> = ({ p }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs text-slate-700" data-testid="sm-preview">
    <p>
      From <strong>{when(p.effectiveFrom)}</strong>, new customers of <strong>{p.salesDepartment.name}</strong> are served by{' '}
      <strong>{p.servingAfter.own ? 'its own department' : p.servingAfter.name}</strong>
      {p.servingNow.id === p.servingAfter.id ? ' (as now)' : ` (now: ${p.servingNow.own ? 'its own department' : p.servingNow.name})`}.
    </p>
    <p>{plural(p.existingCustomersKept, 'customer')} already routed from this department keep their Support. Nobody is moved and no customer changes owner or department.</p>
    <p>
      Receiving department: {staffLine(p.staffing)}.{' '}
      {p.receivesVia === 'TEAM_LEAD' && 'The Department Head passes each customer to a Team Lead, who assigns a Team Member.'}
      {p.receivesVia === 'DEPARTMENT_HEAD' && 'With no Team Lead, the Department Head assigns each customer to a Team Member or takes it.'}
      {p.receivesVia === 'NOBODY' && 'Nobody there can take a customer yet.'}
    </p>
    {p.unchanged && <p className="text-slate-500">This is the same as now: saving changes nothing.</p>}
    {p.problems.length > 0 && <ul className="list-disc pl-5 text-rose-700" data-testid="sm-problems">{p.problems.map(t => <li key={t}>{t}</li>)}</ul>}
    {p.warnings.length > 0 && <ul className="list-disc pl-5 text-orange-700" data-testid="sm-warnings">{p.warnings.map(t => <li key={t}>{t}</li>)}</ul>}
  </div>
);
