import React, { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw, Save } from 'lucide-react';
import type { SalesMotivationRole, SalesPerformancePolicy, SalesPerformanceSettings as Settings, SalesPerformanceTarget } from '../../../shared/contracts';
import { salesPerformancePolicySchema, salesPerformanceTargetSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { salesPerformanceApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, Spinner } from '../team-member/pipeline/shared';
import { ROLE_LABEL } from '../sales-motivation/SalesMotivationBoard';
import { CATEGORIES, openTarget, pointsThatCount, TARGET_FIELDS } from './performanceTargets';

type Period = 'daily' | 'weekly' | 'monthly';
const PERIODS: { key: Period; label: string }[] = [{ key: 'daily', label: 'Per day' }, { key: 'weekly', label: 'Per week' }, { key: 'monthly', label: 'Per month' }];
const RATINGS: { key: keyof SalesPerformancePolicy['ratings']; label: string }[] = [
  { key: 'outstanding', label: 'Outstanding' }, { key: 'excellent', label: 'Excellent' }, { key: 'good', label: 'Good' }, { key: 'needsImprovement', label: 'Needs Improvement' }
];
const METRIC_LABEL: Record<string, string> = Object.fromEntries(TARGET_FIELDS.map(f => [f.metric, f.label]));
const inr = new Intl.NumberFormat('en-IN');
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
/** An empty field is no number (not 0). */
const num = (v: string): number => (v.trim() === '' ? NaN : Number(v));
const total = (weights: Record<string, string>) => Math.round(Object.values(weights).reduce((sum, v) => sum + (Number(v) || 0), 0) * 100) / 100;
const strings = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));

const PolicyForm: React.FC<{ policy: SalesPerformancePolicy; onSaved: (s: Settings) => void }> = ({ policy, onSaved }) => {
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [ratings, setRatings] = useState<Record<string, string>>({});
  const [minCoverage, setMinCoverage] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = () => { setWeights(strings(policy.weights)); setRatings(strings(policy.ratings)); setMinCoverage(String(policy.minCoverage)); };
  // by value: every save on this page answers with new objects, and must not wipe what is being typed here
  const inForce = JSON.stringify([policy.weights, policy.ratings, policy.minCoverage]);
  useEffect(reset, [inForce]);
  const sum = total(weights);

  const save = async () => {
    const body = salesPerformancePolicySchema.safeParse({
      weights: Object.fromEntries(CATEGORIES.map(c => [c.key, num(weights[c.key] ?? '')])),
      ratings: Object.fromEntries(RATINGS.map(r => [r.key, num(ratings[r.key] ?? '')])),
      minCoverage: num(minCoverage)
    });
    if (!body.success) { toast.error(body.error.issues[0]?.message ?? 'Check the numbers.'); return; }
    const yes = await confirmAction({
      title: 'Change how the score is calculated?',
      description: 'The new numbers count from today, so the current week and month are rated with them. Weeks and months that are over keep the old ones.',
      confirmLabel: 'Change'
    });
    if (!yes) return;
    setBusy(true);
    try { onSaved(await salesPerformanceApi.setPolicy(body.data)); toast.success('Weights and rating limits saved.'); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-5" aria-label="Weights and ratings">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Weights</h3>
        <p className="text-xs text-slate-500 mt-1">How many of the 100 points each part of the work is worth. A part that does not apply to somebody is left out and the rest is scaled to 100.</p>
        <div className="mt-3 grid gap-3 grid-cols-2 lg:grid-cols-6">
          {CATEGORIES.map(c => (
            <label key={c.key} className="text-xs text-slate-600 flex flex-col justify-end gap-1">{c.label}
              <input type="number" min={0} max={100} step="any" inputMode="decimal" className={inputCls} aria-label={`${c.label} weight`} value={weights[c.key] ?? ''}
                onChange={e => setWeights({ ...weights, [c.key]: e.target.value })} />
            </label>
          ))}
        </div>
        <p className={`mt-2 text-xs font-semibold ${sum === 100 ? 'text-emerald-700' : 'text-rose-700'}`} role="status" data-testid="weights-total">
          Together: {sum} of 100{sum === 100 ? '' : '. The six weights must add up to 100'}
        </p>
      </div>
      <div>
        <h3 className="text-sm font-bold text-slate-900">Ratings</h3>
        <p className="text-xs text-slate-500 mt-1">The lowest score of each rating. Below &quot;Needs Improvement&quot; the rating is &quot;Requires Attention&quot;.</p>
        <div className="mt-3 grid gap-3 grid-cols-2 lg:grid-cols-6">
          {RATINGS.map(r => (
            <label key={r.key} className="text-xs text-slate-600 flex flex-col justify-end gap-1">{r.label} from
              <input type="number" min={0} max={100} step="any" inputMode="decimal" className={inputCls} aria-label={`${r.label} from`} value={ratings[r.key] ?? ''}
                onChange={e => setRatings({ ...ratings, [r.key]: e.target.value })} />
            </label>
          ))}
          <label className="text-xs text-slate-600 col-span-2 flex flex-col justify-end gap-1">No rating when fewer than this many points apply
            <input type="number" min={1} max={100} step="any" inputMode="decimal" className={inputCls} aria-label="Points that must apply for a rating" value={minCoverage} onChange={e => setMinCoverage(e.target.value)} />
          </label>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{policy.setBy ? `In force since ${day(policy.effectiveFrom)}, set by ${policy.setBy}.` : 'These are the values the system started with.'}</p>
        <div className="flex gap-2">
          <button type="button" className={btn.secondary} disabled={busy} onClick={reset}>Undo changes</button>
          <button type="button" className={btn.primary} disabled={busy || sum !== 100} onClick={() => void save()}><Save className="w-3.5 h-3.5" aria-hidden="true" /> Save weights and ratings</button>
        </div>
      </div>
    </section>
  );
};

const TargetRow: React.FC<{
  field: (typeof TARGET_FIELDS)[number];
  role: SalesMotivationRole;
  department: { id: string; name: string } | null;
  own: SalesPerformanceTarget | undefined;
  general: SalesPerformanceTarget | undefined;
  onSaved: (s: Settings) => void;
}> = ({ field, role, department, own, general, onSaved }) => {
  const [values, setValues] = useState<Record<Period, string>>({ daily: '', weekly: '', monthly: '' });
  const [busy, setBusy] = useState(false);
  const { daily = null, weekly = null, monthly = null } = own ?? {};
  // by value: saving another row must not wipe what is being typed in this one
  useEffect(() => setValues({ daily: daily === null ? '' : String(daily), weekly: weekly === null ? '' : String(weekly), monthly: monthly === null ? '' : String(monthly) }), [daily, weekly, monthly]);
  const who = `${ROLE_LABEL[role]}${department ? `, ${department.name}` : ''}`;

  const save = async () => {
    const read = (v: string) => (v.trim() === '' ? null : Number(v));
    const body = salesPerformanceTargetSchema.safeParse({ salesRole: role, metric: field.metric, departmentId: department?.id ?? null, daily: read(values.daily), weekly: read(values.weekly), monthly: read(values.monthly) });
    if (!body.success) { toast.error(body.error.issues[0]?.message ?? 'Check the numbers.'); return; }
    setBusy(true);
    try { onSaved(await salesPerformanceApi.setTarget(body.data)); toast.success(`${who}: ${field.label} saved.`); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!own) return;
    const yes = await confirmAction({
      title: 'Remove this target?',
      description: department && general ? `${department.name} will follow the target of all departments from today.` : `From today, ${field.label.toLowerCase()} no longer has a target for ${who}. Earlier days keep it.`,
      confirmLabel: 'Remove', variant: 'destructive'
    });
    if (!yes) return;
    setBusy(true);
    try { onSaved(await salesPerformanceApi.endTarget(own.id)); toast.success('Target removed.'); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <li className="flex flex-wrap items-end gap-3 py-3" data-testid={`performance-target-${field.metric}`}>
      <div className="min-w-[13rem] flex-1">
        <div className="text-sm font-semibold text-slate-800">{field.label}</div>
        <div className="text-xs text-slate-500">{field.hint}</div>
        {!own && department && general && <div className="text-xs text-slate-500">Follows the target of all departments</div>}
      </div>
      <div className="grid w-full grid-cols-3 gap-3 sm:w-[22.5rem]">
        {PERIODS.map(p => (
          <label key={p.key} className="text-xs text-slate-600">{p.label}
            <input type="number" min={1} step={1} inputMode="numeric" className={inputCls} value={values[p.key]} aria-label={`${field.label} ${p.label.toLowerCase()}`}
              placeholder={department && general?.[p.key] != null ? inr.format(general[p.key] as number) : ''} onChange={e => setValues({ ...values, [p.key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" className={btn.secondary} disabled={busy} onClick={() => void save()} aria-label={`Save ${field.label}`}><Save className="w-3.5 h-3.5" aria-hidden="true" /> Save</button>
        {own && <button type="button" className={btn.danger} disabled={busy} onClick={() => void remove()} aria-label={`Remove ${field.label}`}>Remove</button>}
      </div>
    </li>
  );
};

const HistoryPanel: React.FC<{ version: number }> = ({ version }) => {
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); salesPerformanceApi.settings(true).then(setData, e => setError(errorMessage(e))); }, []);
  useEffect(load, [load, version]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <Spinner />;
  const ended = data.targets.filter(t => t.effectiveTo !== null);
  const span = (x: { effectiveFrom: string; effectiveTo: string | null }) => `${x.effectiveFrom < '2001-01-01' ? 'Start' : day(x.effectiveFrom)} to ${x.effectiveTo ? day(x.effectiveTo) : 'today'}`;
  return (
    <div className="mt-3 space-y-4">
      <div>
        <h4 className="text-xs font-bold text-slate-700">Earlier weights and ratings</h4>
        {data.policyHistory.length === 0 ? <p className="text-xs text-slate-500 mt-1">None yet. The weights have not been changed.</p> : (
          <ul className="mt-1 divide-y divide-slate-100 text-xs text-slate-600">
            {data.policyHistory.map(p => (
              <li key={p.id} className="py-2"><span className="font-semibold text-slate-800">{span(p)}</span>: {CATEGORIES.map(c => `${c.label} ${p.weights[c.key]}`).join(', ')}. Ratings from {RATINGS.map(r => p.ratings[r.key]).join(', ')}.{p.setBy ? ` Set by ${p.setBy}.` : ''}</li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h4 className="text-xs font-bold text-slate-700">Earlier targets</h4>
        {ended.length === 0 ? <p className="text-xs text-slate-500 mt-1">None yet.</p> : (
          <ul className="mt-1 divide-y divide-slate-100 text-xs text-slate-600">
            {ended.map(t => (
              <li key={t.id} className="py-2"><span className="font-semibold text-slate-800">{span(t)}</span>: {ROLE_LABEL[t.salesRole]}, {t.departmentName ?? 'all departments'}, {METRIC_LABEL[t.metric] ?? t.metric.replace(/_/g, ' ').toLowerCase()}:{' '}
                {PERIODS.filter(p => t[p.key] != null).map(p => `${inr.format(t[p.key] as number)} ${p.label.toLowerCase()}`).join(', ')}.{t.setBy ? ` Set by ${t.setBy}.` : ''}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

/** The Managing Director's settings of the Sales performance score: the weights, the rating limits and the targets of each Sales role, for everybody or for one department. */
export const SalesPerformanceSettings: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [role, setRole] = useState<SalesMotivationRole>('TELECALLER');
  const [departmentId, setDepartmentId] = useState('');
  const [history, setHistory] = useState(false);
  const [version, setVersion] = useState(0);
  const load = useCallback(() => { setError(''); salesPerformanceApi.settings().then(setSettings, e => setError(errorMessage(e))); setVersion(v => v + 1); }, []);
  useEffect(load, [load]);
  const saved = (s: Settings) => { setSettings(s); setVersion(v => v + 1); };

  const forbidden = /managing director|forbidden|permission/i.test(error);
  const department = settings?.departments.find(d => d.id === departmentId) ?? null;
  const count = settings ? pointsThatCount(settings.policy, settings.targets, role, department?.id ?? null) : null;
  const enough = !!settings && !!count && count.points >= settings.policy.minCoverage;

  return (
    <div className="space-y-6" data-testid="performance-settings">
      <PageTitle title="Sales performance" subtitle="How the score of Telecallers, Business Associates, Sales Executives and Business Partners is calculated. The numbers come from the CRM; nobody types in a score."
        actions={<button type="button" className={btn.secondary} onClick={load} aria-label="Reload settings"><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Reload</button>} />
      {error && <ErrorBanner message={forbidden ? 'Only the Managing Director can see or change the Sales performance settings.' : error} onRetry={forbidden ? undefined : load} />}
      {!error && !settings && <Spinner />}

      {settings && !error && (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Targets">
            <h3 className="text-sm font-bold text-slate-900">Targets</h3>
            <p className="text-xs text-slate-500 mt-1">Fill in one, two or all three periods. A missing one is worked out over the working days, and approved leave lowers the target. A new target counts from today; earlier days keep the old one. The motivation notices use the same numbers.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <label className="text-xs text-slate-600 w-full sm:w-56">Sales role
                <select className={inputCls} value={role} onChange={e => setRole(e.target.value as SalesMotivationRole)}>
                  {(Object.keys(ROLE_LABEL) as SalesMotivationRole[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-600 w-full sm:w-64">Department
                <select className={inputCls} value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
                  <option value="">All departments</option>
                  {settings.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
            </div>
            {count && (
              <p className={`mt-3 rounded-xl px-3 py-2 text-xs ${enough ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`} role="status" data-testid="points-that-count">
                Up to {count.points} of 100 points can count for a {ROLE_LABEL[role]}{department ? ` in ${department.name}` : ''}.
                {count.missing.length > 0 && ` Without a target: ${count.missing.join(', ')}.`}
                {!enough && ` Below ${settings.policy.minCoverage} points there is no rating.`}
              </p>
            )}
            {role === 'TELECALLER' && <p className="mt-2 text-xs text-slate-500">Without a target for leads contacted, Telecallers are measured by calls against their call target, which stays in the Telecaller targets. Demos are those held with the leads they handed over.</p>}
            {role === 'BUSINESS_ASSOCIATE' && <p className="mt-2 text-xs text-slate-500">A demo target set for a department, a team or one person (Telecaller Performance, Demo targets) counts before the one here, and also when there is none here.</p>}
            <ul className="mt-1 divide-y divide-slate-100">
              {TARGET_FIELDS.map(f => (
                <TargetRow key={`${role}-${departmentId}-${f.metric}`} field={f} role={role} department={department} own={openTarget(settings.targets, role, f.metric, department?.id ?? null)}
                  general={openTarget(settings.targets, role, f.metric, null)} onSaved={saved} />
              ))}
            </ul>
          </section>

          <PolicyForm policy={settings.policy} onSaved={saved} />

          <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="History">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">History</h3>
              <button type="button" className={btn.secondary} aria-expanded={history} onClick={() => setHistory(!history)}><History className="w-3.5 h-3.5" aria-hidden="true" /> {history ? 'Hide history' : 'Show history'}</button>
            </div>
            {history && <HistoryPanel version={version} />}
          </section>
        </>
      )}
    </div>
  );
};
