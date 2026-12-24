import React, { useCallback, useEffect, useState } from 'react';
import type { SalesDemoTarget, SalesDemoTargets } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesMotivationAdminApi } from '../../lib/api/endpoints';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { fmtDate } from '../hr/reviews/reviewUi';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';

const SCOPE_LABEL: Record<SalesDemoTarget['scopeType'], string> = { EMPLOYEE: 'Business Associate', TEAM: 'Team', DEPARTMENT: 'Department' };
const SCOPE_TEXT: Record<SalesDemoTarget['scopeType'], string> = { EMPLOYEE: 'Business Associate', TEAM: 'team', DEPARTMENT: 'department' };
const labelCls = 'text-xs font-semibold text-slate-600';

/**
 * The demo targets of Business Associates: the history of each scope and, for whoever sets the call targets (the department's head, its CEO, HR leadership or
 * the Super Admin), a form to set one. The database decides who sees and who changes what; `canManage` only hides what would be refused.
 */
export const DemoTargetsTab: React.FC = () => {
  const [data, setData] = useState<SalesDemoTargets | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ scopeType: 'EMPLOYEE' as SalesDemoTarget['scopeType'], scopeId: '', dailyDemos: '', effectiveFrom: '', note: '' });
  const load = useCallback(async () => {
    try { const d = await salesMotivationAdminApi.demoTargets(); setData(d); setF(x => ({ ...x, effectiveFrom: x.effectiveFrom || d.today })); setError(''); }
    catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!data) return <Spinner label="Loading demo targets…" />;
  if (!data.available) return <p className="text-sm text-slate-500 rounded-2xl border border-dashed border-slate-200 p-4 text-center" data-testid="demo-targets">Demo targets are not set up in the database yet. Ask the administrator to run the pending migration.</p>;

  const choices = f.scopeType === 'DEPARTMENT' ? data.options.departments.map(d => ({ id: d.id, label: d.name }))
    : f.scopeType === 'TEAM' ? data.options.teams.map(t => ({ id: t.id, label: `${t.name} (${t.department})` }))
      : data.options.people.map(p => ({ id: p.id, label: `${p.name} (${p.team})` }));

  const save = async () => {
    const daily = Number(f.dailyDemos);
    if (!f.scopeId) { toast.error(`Choose the ${SCOPE_TEXT[f.scopeType]} first.`); return; }
    if (!Number.isInteger(daily) || daily < 1 || daily > 100) { toast.error('The daily target is a whole number of demos (1 to 100).'); return; }
    if (!f.effectiveFrom || f.effectiveFrom < data.today) { toast.error('Choose today or a later date for the start.'); return; }
    const name = choices.find(c => c.id === f.scopeId)?.label ?? '';
    if (!(await confirmAction({ title: `Set a target of ${daily} ${daily === 1 ? 'demo' : 'demos'} a day?`, description: `For ${name}, from ${fmtDate(f.effectiveFrom)}. The current target of the same ${SCOPE_TEXT[f.scopeType]} ends the day before. The people it applies to get a message.`, confirmLabel: 'Set target' }))) return;
    setBusy(true);
    try {
      setData(await salesMotivationAdminApi.setDemoTarget({
        scopeType: f.scopeType, dailyDemos: daily, effectiveFrom: f.effectiveFrom, ...(f.note.trim() ? { note: f.note.trim() } : {}),
        ...(f.scopeType === 'DEPARTMENT' ? { departmentId: f.scopeId } : f.scopeType === 'TEAM' ? { teamId: f.scopeId } : { profileId: f.scopeId })
      }));
      setF(x => ({ ...x, scopeId: '', dailyDemos: '', note: '' }));
      toast.success('Demo target saved.');
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async (t: SalesDemoTarget) => {
    if (!(await confirmAction({ title: 'Remove this demo target?', description: `${SCOPE_LABEL[t.scopeType]}: ${t.name ?? '–'}, ${t.dailyDemos} a day. The next wider target (team, department, or the general one) applies again.`, confirmLabel: 'Remove target', variant: 'destructive' }))) return;
    setBusy(true);
    try { setData(await salesMotivationAdminApi.endDemoTarget(t.id)); toast.success('Demo target removed.'); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3" data-testid="demo-targets">
      <p className="text-xs text-slate-500">Demos a day for Business Associates. A person's own target counts first, then the team's, then the department's. A demo counts when it is completed and the authorised person attended.</p>
      {data.canManage && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
          <p className="text-sm font-bold text-slate-800">Set a demo target</p>
          <div className="grid sm:grid-cols-3 gap-2">
            <label className={labelCls}>Applies to
              <select className={`${selectCls} w-full mt-1`} value={f.scopeType} onChange={e => setF({ ...f, scopeType: e.target.value as SalesDemoTarget['scopeType'], scopeId: '' })}>
                <option value="EMPLOYEE">One Business Associate</option><option value="TEAM">A team</option><option value="DEPARTMENT">A department</option>
              </select></label>
            <label className={labelCls}>{SCOPE_LABEL[f.scopeType]}
              <select className={`${selectCls} w-full mt-1`} value={f.scopeId} onChange={e => setF({ ...f, scopeId: e.target.value })}>
                <option value="">Choose…</option>{choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
            <label className={labelCls}>Demos a day
              <input type="number" min={1} max={100} className={`${inputCls} mt-1`} value={f.dailyDemos} onChange={e => setF({ ...f, dailyDemos: e.target.value })} /></label>
            <label className={labelCls}>Starts on
              <input type="date" min={data.today} className={`${inputCls} mt-1`} value={f.effectiveFrom} onChange={e => setF({ ...f, effectiveFrom: e.target.value })} /></label>
            <label className={`${labelCls} sm:col-span-2`}>Note (optional)
              <input className={`${inputCls} mt-1`} maxLength={500} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
          </div>
          <div className="flex justify-end"><button type="button" className={btn.primary} disabled={busy} onClick={() => void save()}>Save demo target</button></div>
        </div>
      )}
      {data.items.length === 0 ? <p className="text-sm text-slate-500 rounded-2xl border border-dashed border-slate-200 p-4 text-center">No demo targets are set yet.</p> : (
        <div className="relative overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left p-2">Applies to</th><th className="text-right p-2">Demos a day</th><th className="text-left p-2">From</th>
              <th className="text-left p-2">To</th><th className="text-left p-2">Set by</th><th className="text-left p-2">Note</th><th className="p-2"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{data.items.map(t => (
              <tr key={t.id} className={`border-t border-slate-100 ${t.state === 'ENDED' ? 'text-slate-400' : ''}`}>
                <td className="p-2">{SCOPE_LABEL[t.scopeType]}: {t.name ?? '–'}</td><td className="p-2 text-right font-semibold">{t.dailyDemos}</td><td className="p-2">{fmtDate(t.effectiveFrom)}</td>
                <td className="p-2">{t.effectiveTo ? fmtDate(t.effectiveTo) : t.state === 'PLANNED' ? 'Planned' : 'Current'}</td><td className="p-2">{t.by ?? '–'}</td><td className="p-2">{t.note ?? ''}</td>
                <td className="p-2 text-right">{t.canManage && t.state !== 'ENDED' && (
                  <button type="button" className={btn.secondary} disabled={busy} aria-label={`Remove the target of ${t.name ?? 'this scope'}`} onClick={() => void remove(t)}>Remove</button>)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
};
