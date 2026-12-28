import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import type { SalesMotivationRole, SalesMotivationRule, SalesMotivationSettings as Settings, SalesMotivationTarget } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesMotivationAdminApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, Spinner } from '../team-member/pipeline/shared';
import { ROLE_LABEL } from './SalesMotivationBoard';

/** The targets the engine measures, by role (the Telecaller's call target stays in the Telecaller targets, one truth). A Business Partner is not evaluated yet. */
export const TARGET_ROWS: { role: SalesMotivationRole; metric: string; label: string; unit: string; daily: boolean; monthly: boolean }[] = [
  { role: 'TELECALLER', metric: 'CONNECTED_CALLS', label: 'Successful calls', unit: 'calls', daily: true, monthly: false },
  { role: 'TELECALLER', metric: 'LEADS_GENERATED', label: 'Qualified leads', unit: 'leads', daily: true, monthly: false },
  { role: 'TELECALLER', metric: 'CONVERSIONS', label: 'Customers won', unit: 'customers', daily: false, monthly: true },
  { role: 'BUSINESS_ASSOCIATE', metric: 'DEMOS_COMPLETED', label: 'Demos completed', unit: 'demos', daily: true, monthly: false },
  { role: 'BUSINESS_ASSOCIATE', metric: 'CONVERSIONS', label: 'Customers won', unit: 'customers', daily: false, monthly: true },
  { role: 'BUSINESS_ASSOCIATE', metric: 'REVENUE', label: 'Revenue won', unit: 'rupees', daily: false, monthly: true },
  { role: 'SALES_EXECUTIVE', metric: 'DEMOS_COMPLETED', label: 'Demos completed', unit: 'demos', daily: true, monthly: false },
  { role: 'SALES_EXECUTIVE', metric: 'CONVERSIONS', label: 'Customers won', unit: 'customers', daily: false, monthly: true },
  { role: 'SALES_EXECUTIVE', metric: 'REVENUE', label: 'Revenue won', unit: 'rupees', daily: false, monthly: true }
];
const ALL_ROLES = Object.keys(ROLE_LABEL) as SalesMotivationRole[];

const Switch: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId?: string }> = ({ label, checked, onChange, disabled, testId }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} data-testid={testId} onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-emerald-600' : 'bg-slate-300'}`}>
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
  </button>
);

const TargetRow: React.FC<{ spec: (typeof TARGET_ROWS)[number]; current: SalesMotivationTarget | undefined; onChanged: () => void }> = ({ spec, current, onChanged }) => {
  const [daily, setDaily] = useState('');
  const [monthly, setMonthly] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setDaily(current?.dailyValue != null ? String(current.dailyValue) : '');
    setMonthly(current?.monthlyValue != null ? String(current.monthlyValue) : '');
  }, [current]);
  const key = `${spec.role}-${spec.metric}`;
  const value = spec.daily ? daily : monthly;
  const save = async () => {
    const n = Number(value);
    if (!value.trim() || !Number.isFinite(n) || n <= 0) { toast.error('Enter a number above zero.'); return; }
    setBusy(true);
    try {
      await salesMotivationAdminApi.setTarget({ salesRole: spec.role, metric: spec.metric, dailyValue: spec.daily ? n : null, monthlyValue: spec.monthly ? n : null });
      toast.success(`${ROLE_LABEL[spec.role]}: ${spec.label.toLowerCase()} target saved.`);
      onChanged();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    const yes = await confirmAction({ title: 'Remove this target?', description: `${ROLE_LABEL[spec.role]} will see their ${spec.label.toLowerCase()} without a percentage until you set a new one.`, confirmLabel: 'Remove', variant: 'destructive' });
    if (!yes) return;
    setBusy(true);
    try { await salesMotivationAdminApi.endTarget({ salesRole: spec.role, metric: spec.metric }); toast.success('Target removed.'); onChanged(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <li className="flex flex-wrap items-end gap-2 py-2" data-testid={`target-${key}`}>
      <div className="min-w-[10rem] flex-1">
        <div className="text-sm font-semibold text-slate-800">{spec.label}</div>
        <div className="text-[11px] text-slate-500">{spec.daily ? 'per day' : 'per month'}{current ? '' : ' · no target set'}</div>
      </div>
      <label className="text-xs text-slate-600">Target ({spec.unit})
        <input type="number" min={1} inputMode="numeric" className={`${inputCls} w-32 block`} value={value} aria-label={`${ROLE_LABEL[spec.role]} ${spec.label} target`}
          onChange={e => (spec.daily ? setDaily(e.target.value) : setMonthly(e.target.value))} />
      </label>
      <button type="button" className={btn.secondary} disabled={busy} onClick={() => void save()} aria-label={`Save ${ROLE_LABEL[spec.role]} ${spec.label} target`}><Save className="w-3.5 h-3.5" aria-hidden="true" /> Save</button>
      {current && <button type="button" className={btn.danger} disabled={busy} onClick={() => void remove()} aria-label={`Remove ${ROLE_LABEL[spec.role]} ${spec.label} target`}>Remove</button>}
    </li>
  );
};

const RuleRow: React.FC<{ rule: SalesMotivationRule; onChanged: () => void }> = ({ rule, onChanged }) => {
  const [points, setPoints] = useState(String(rule.points));
  const [threshold, setThreshold] = useState(String(rule.threshold));
  const [max, setMax] = useState(String(rule.maxAwardsPerDay));
  const [active, setActive] = useState(rule.active);
  const [roles, setRoles] = useState<SalesMotivationRole[]>(rule.salesRoles);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPoints(String(rule.points)); setThreshold(String(rule.threshold)); setMax(String(rule.maxAwardsPerDay)); setActive(rule.active); setRoles(rule.salesRoles); }, [rule]);
  const save = async () => {
    setBusy(true);
    try {
      await salesMotivationAdminApi.setRule(rule.code, { points: Number(points), threshold: Number(threshold), maxAwardsPerDay: Number(max), active, salesRoles: roles });
      toast.success(`${rule.name}: saved. Points already earned keep the value they were given.`);
      onChanged();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <li className="py-3 space-y-2" data-testid={`rule-${rule.code}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><div className="text-sm font-bold text-slate-900">{rule.name}</div>{rule.description && <div className="text-xs text-slate-500">{rule.description}</div>}</div>
        <label className="flex items-center gap-2 text-xs text-slate-600">Active <Switch label={`${rule.name} active`} checked={active} onChange={setActive} /></label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600">Points<input type="number" min={0} max={1000} className={`${inputCls} w-24 block`} value={points} onChange={e => setPoints(e.target.value)} aria-label={`${rule.name} points`} /></label>
        <label className="text-xs text-slate-600">Threshold<input type="number" min={0} max={1000} className={`${inputCls} w-24 block`} value={threshold} onChange={e => setThreshold(e.target.value)} aria-label={`${rule.name} threshold`} /></label>
        <label className="text-xs text-slate-600">At most a day<input type="number" min={1} max={100} className={`${inputCls} w-24 block`} value={max} onChange={e => setMax(e.target.value)} aria-label={`${rule.name} awards a day`} /></label>
        <fieldset className="text-xs text-slate-600"><legend className="sr-only">Roles</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {ALL_ROLES.map(r => (
              <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={roles.includes(r)} onChange={e => setRoles(e.target.checked ? [...roles, r] : roles.filter(x => x !== r))} aria-label={`${rule.name} for ${ROLE_LABEL[r]}`} /> {ROLE_LABEL[r]}</label>
            ))}
          </div>
        </fieldset>
        <button type="button" className={btn.secondary} disabled={busy || roles.length === 0} onClick={() => void save()} aria-label={`Save ${rule.name}`}><Save className="w-3.5 h-3.5" aria-hidden="true" /> Save</button>
      </div>
    </li>
  );
};

/** The Managing Director's Sales Motivation settings: switch the system on, the quiet hours and limits, the targets of each Sales role and the points of each activity. */
export const SalesMotivationSettings: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [targets, setTargets] = useState<SalesMotivationTarget[] | null>(null);
  const [rules, setRules] = useState<SalesMotivationRule[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ quietStart: '21:00', quietEnd: '09:00', dailyCap: '4', cooldownMinutes: '60', successfulCallSeconds: '60', pushEnabled: true, reminderTime: '17:30', summariesEnabled: true, morningTime: '10:00' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    Promise.all([salesMotivationAdminApi.settings(), salesMotivationAdminApi.targets(), salesMotivationAdminApi.rules()]).then(
      ([s, t, r]) => {
        setSettings(s); setTargets(t); setRules(r);
        setForm({ quietStart: s.quietStart, quietEnd: s.quietEnd, dailyCap: String(s.dailyCap), cooldownMinutes: String(s.cooldownMinutes), successfulCallSeconds: String(s.successfulCallSeconds), pushEnabled: s.pushEnabled, reminderTime: s.reminderTime ?? '17:30', summariesEnabled: s.summariesEnabled ?? true, morningTime: s.morningTime ?? '10:00' });
      },
      e => setError(errorMessage(e))
    );
  }, []);
  useEffect(load, [load]);

  const toggleEnabled = async (on: boolean) => {
    const yes = await confirmAction({
      title: on ? 'Switch Sales Motivation on?' : 'Switch Sales Motivation off?',
      description: on ? 'Telecallers, Business Associates and Sales Executives will start earning points and receiving motivation notices.' : 'Nobody earns points or receives motivation notices until it is switched on again. Points already earned stay.',
      confirmLabel: on ? 'Switch on' : 'Switch off', variant: on ? 'default' : 'destructive'
    });
    if (!yes) return;
    setBusy(true);
    try { setSettings(await salesMotivationAdminApi.updateSettings({ enabled: on })); toast.success(on ? 'Sales Motivation is on.' : 'Sales Motivation is off.'); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const saveSettings = async () => {
    setBusy(true);
    try {
      const s = await salesMotivationAdminApi.updateSettings({
        quietStart: form.quietStart, quietEnd: form.quietEnd, dailyCap: Number(form.dailyCap), cooldownMinutes: Number(form.cooldownMinutes),
        successfulCallSeconds: Number(form.successfulCallSeconds), pushEnabled: form.pushEnabled,
        // before the stage 5 migration is run the database does not know these two: send them only when it reported them
        ...(settings?.reminderTime !== undefined ? { reminderTime: form.reminderTime, summariesEnabled: form.summariesEnabled } : {}),
        ...(settings?.morningTime !== undefined ? { morningTime: form.morningTime } : {})
      });
      setSettings(s);
      toast.success('Settings saved.');
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  const forbidden = /managing director|forbidden|permission/i.test(error);
  const open = (role: SalesMotivationRole, metric: string) => targets?.find(t => t.salesRole === role && t.metric === metric && t.effectiveTo === null);

  return (
    <div className="space-y-6" data-testid="motivation-settings">
      <PageTitle title="Sales motivation" subtitle="Switch the system on, set the targets and the points. Points are recognition only: they never become salary, wallet or incentive money."
        actions={<button type="button" className={btn.secondary} onClick={load} aria-label="Reload settings"><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Reload</button>} />
      {error && <ErrorBanner message={forbidden ? 'Only the Managing Director can change the Sales Motivation settings.' : error} onRetry={forbidden ? undefined : load} />}
      {!error && !settings && <Spinner />}

      {settings && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4" aria-label="System settings">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Sales Motivation is {settings.enabled ? 'on' : 'off'}</h3>
              <p className="text-xs text-slate-500">Only Telecallers, Business Associates, Business Partners and Sales Executives are part of it. Nobody in Support, Technical, Accounts or HR is ever sent a motivation notice.</p>
            </div>
            <Switch label="Sales Motivation on" checked={settings.enabled} onChange={v => void toggleEnabled(v)} disabled={busy} testId="motivation-enabled" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-slate-600">Quiet hours start (India time)<input type="time" className={inputCls} value={form.quietStart} onChange={e => setForm({ ...form, quietStart: e.target.value })} /></label>
            <label className="text-xs text-slate-600">Quiet hours end<input type="time" className={inputCls} value={form.quietEnd} onChange={e => setForm({ ...form, quietEnd: e.target.value })} /></label>
            <label className="text-xs text-slate-600">Notices a day, at most (1 to 20)<input type="number" min={1} max={20} className={inputCls} value={form.dailyCap} onChange={e => setForm({ ...form, dailyCap: e.target.value })} /></label>
            <label className="text-xs text-slate-600">Minutes between two notices (0 to 1440)<input type="number" min={0} max={1440} className={inputCls} value={form.cooldownMinutes} onChange={e => setForm({ ...form, cooldownMinutes: e.target.value })} /></label>
            <label className="text-xs text-slate-600">A successful call lasts at least (seconds)<input type="number" min={5} max={3600} className={inputCls} value={form.successfulCallSeconds} onChange={e => setForm({ ...form, successfulCallSeconds: e.target.value })} /></label>
            {settings.morningTime !== undefined && (
              <label className="text-xs text-slate-600">Morning message with today's target (06:00 to 11:30, outside the quiet hours)<input type="time" className={inputCls} value={form.morningTime} onChange={e => setForm({ ...form, morningTime: e.target.value })} /></label>
            )}
            {settings.reminderTime !== undefined && (
              <label className="text-xs text-slate-600">Daily reminder time (India time, outside the quiet hours)<input type="time" className={inputCls} value={form.reminderTime} onChange={e => setForm({ ...form, reminderTime: e.target.value })} /></label>
            )}
            <div className="text-xs text-slate-600 space-y-2">
              {settings.summariesEnabled !== undefined && (
                <div className="flex items-center justify-between gap-2"><span>{settings.morningTime !== undefined ? 'Morning message, daily reminder' : 'Daily reminder'}, weekly and monthly summaries, best score and better week</span><Switch label="Reminder and summaries" checked={form.summariesEnabled} onChange={v => setForm({ ...form, summariesEnabled: v })} testId="motivation-summaries" /></div>
              )}
              <div className="flex items-center justify-between gap-2"><span>Push notifications</span><Switch label="Push notifications" checked={form.pushEnabled} onChange={v => setForm({ ...form, pushEnabled: v })} /></div>
              <div className="flex items-center justify-between gap-2 text-slate-400"><span>E-mail notifications</span><span>Not available yet</span></div>
            </div>
          </div>
          <div className="flex justify-end"><button type="button" className={btn.primary} disabled={busy} onClick={() => void saveSettings()}><Save className="w-3.5 h-3.5" aria-hidden="true" /> Save settings</button></div>
        </section>
      )}

      {targets && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Targets">
          <h3 className="text-sm font-bold text-slate-900">Targets by role</h3>
          <p className="text-xs text-slate-500 mt-1">A role with no target shows the number without a percentage. A new target starts today; the old one stays in the history. The Telecaller&apos;s daily call target is set in the Telecaller targets, not here. The demo number here is the general one: a target set for a department, a team or a Business Associate (Telecaller Performance, Demo targets) counts first.</p>
          {(['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'] as SalesMotivationRole[]).map(r => (
            <div key={r} className="mt-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">{ROLE_LABEL[r]}</h4>
              <ul className="divide-y divide-slate-100">
                {TARGET_ROWS.filter(t => t.role === r).map(t => <TargetRow key={`${t.role}-${t.metric}`} spec={t} current={open(t.role, t.metric)} onChanged={load} />)}
              </ul>
            </div>
          ))}
          <p className="mt-3 text-xs text-slate-500">Business Partner: not evaluated yet.</p>
        </section>
      )}

      {rules && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Points rules">
          <h3 className="text-sm font-bold text-slate-900">Points for each activity</h3>
          <p className="text-xs text-slate-500 mt-1">Changing points affects new activity only. Points already earned keep the value they were given, and a cancelled or invalid activity is reversed, never edited.</p>
          <ul className="divide-y divide-slate-100" data-testid="rules">{rules.map(r => <RuleRow key={r.code} rule={r} onChanged={load} />)}</ul>
        </section>
      )}
    </div>
  );
};
