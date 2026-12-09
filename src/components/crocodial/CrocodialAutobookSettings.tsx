import React, { useEffect, useState } from 'react';
import type { CrocodialAutobookMode, CrocodialAutobookState, CrocodialDemoReady, ServiceCatalogItem } from '../../../shared/contracts';
import { crocodialAutobookSchema } from '../../../shared/validation';
import { ApiError } from '../../lib/api/client';
import { crocodialApi, pipelineApi } from '../../lib/api/endpoints';
import { LANGUAGES } from '../demo-pipeline/locales';
import { confirmAction } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls } from '../team-member/pipeline/shared';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

const MODES: { id: CrocodialAutobookMode; label: string; help: string }[] = [
  { id: 'OFF', label: 'Off', help: 'The Business Associate books every demo by hand.' },
  { id: 'PREVIEW', label: 'Preview', help: 'Each lead says which Business Associate and time would be booked. Nothing is booked.' },
  { id: 'ON', label: 'On', help: 'The earliest free time is booked and held. The client hears nothing until the Business Associate calls them and presses Confirm.' }
];
export const AUTOBOOK_STATE: Record<CrocodialAutobookState, string> = {
  PENDING: 'Waiting to book', PREVIEW: 'Preview', BOOKED: 'Booked, waiting for confirmation', SKIPPED: 'Not booked', FAILED: 'Failed'
};
const HOURS = [1, 2, 3, 4, 6, 12, 24, 48];
const CONFIRM = [15, 30, 60, 120, 180, 360, 720];
const minutesText = (m: number) => (m < 60 ? `${m} minutes` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${Math.floor(m / 60)} h ${m % 60} min`);

/**
 * Demo Ready › Auto-book (20270423000100, docs/superpowers/specs/2026-12-09-demo-autobook-design.md): the account's managers choose
 * whether the sync books the demo of a lead just put on a Business Associate's board, and with what defaults. The database checks who may
 * change it and the values again.
 */
export const CrocodialAutobookSettings: React.FC<{ connectionId: string; data: CrocodialDemoReady; onSaved: (d: CrocodialDemoReady) => void }> = ({ connectionId, data, onSaved }) => {
  const a = data.autobook;
  const [mode, setMode] = useState<CrocodialAutobookMode>(a?.mode ?? 'OFF');
  const [serviceCode, setServiceCode] = useState(a?.serviceCode ?? '');
  const [language, setLanguage] = useState(a?.language ?? '');
  const [leadMinutes, setLeadMinutes] = useState(a?.leadMinutes ?? 120);
  const [confirmMinutes, setConfirmMinutes] = useState(a?.confirmMinutes ?? 60);
  const [services, setServices] = useState<ServiceCatalogItem[] | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { pipelineApi.services().then(setServices, () => setServices([])); }, []);
  useEffect(() => {
    setMode(a?.mode ?? 'OFF'); setServiceCode(a?.serviceCode ?? ''); setLanguage(a?.language ?? '');
    setLeadMinutes(a?.leadMinutes ?? 120); setConfirmMinutes(a?.confirmMinutes ?? 60);
  }, [a?.mode, a?.serviceCode, a?.language, a?.leadMinutes, a?.confirmMinutes]);

  // before the migration is run the answer has no Auto-book part
  if (!a) return <p className="text-xs text-slate-600" role="status" data-testid="autobook-missing">Automatic booking is not installed yet: its database update has not been run.</p>;

  const save = async () => {
    if (busy) return;
    setError(''); setFlash('');
    const body = { mode, serviceCode: serviceCode || null, language: language || null, leadMinutes, confirmMinutes };
    const v = crocodialAutobookSchema.safeParse(body);
    if (!v.success) { setError(v.error.issues[0]?.message ?? 'Check the values.'); return; }
    if (mode === 'ON' && a.mode !== 'ON' && !(await confirmAction({
      title: 'Switch automatic booking on?',
      description: 'From now on, a lead the Demo Ready hand-over puts on a Business Associate’s board gets the earliest free demo time. The time is held: the client is invited only when the Business Associate calls them and presses Confirm.',
      details: [`At least ${minutesText(leadMinutes)} ahead`, `Released if not confirmed ${minutesText(confirmMinutes)} before the start`,
        `Default product: ${services?.find(s => s.code === serviceCode)?.name ?? (serviceCode || 'none (leads without a product are left to the Business Associate)')}`],
      confirmLabel: 'Switch on'
    }))) return;
    setBusy(true);
    try {
      const r = await crocodialApi.setAutobook(connectionId, body);
      onSaved(r);
      setFlash(`Automatic booking: ${MODES.find(m => m.id === r.autobook?.mode)?.label ?? 'saved'}.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const groupName = `autobook-mode-${connectionId}`;
  const counts = data.autobookCounts ?? {};
  return (
    <section className="rounded-lg border border-slate-200 p-3 space-y-3" aria-labelledby={`autobook-${connectionId}`} data-testid="croc-autobook">
      <div>
        <h3 id={`autobook-${connectionId}`} className="text-sm font-bold text-slate-800">Book the demo automatically</h3>
        <p className="text-xs text-slate-500">For leads the hand-over above puts on a Business Associate’s board. The lead’s own Business Associate first; if they are not free or do not speak the client’s language, the best free one of the department.</p>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {flash ? <p className="text-xs text-emerald-800" role="status">{flash}</p> : null}
      <fieldset>
        <legend className="text-xs font-bold text-slate-700 mb-1">Automatic booking</legend>
        <div className="space-y-1.5">
          {MODES.map(m => (
            <label key={m.id} className="flex items-start gap-2 min-h-[44px] py-1">
              <input type="radio" name={groupName} value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} disabled={busy} className="mt-1" />
              <span><span className="font-semibold">{m.label}</span><span className="block text-xs text-slate-500">{m.help}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="text-xs font-semibold text-slate-700">Default product (a lead without one)
          <select className={`${inputCls} mt-1`} value={serviceCode} onChange={e => setServiceCode(e.target.value)} disabled={busy || services === null}>
            <option value="">None: leave those to the Business Associate</option>
            {(services ?? []).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-700">Default language (a lead without one)
          <select className={`${inputCls} mt-1`} value={language} onChange={e => setLanguage(e.target.value)} disabled={busy}>
            <option value="">Any language</option>
            {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-700">Book at least
          <select className={`${inputCls} mt-1`} value={leadMinutes} onChange={e => setLeadMinutes(Number(e.target.value))} disabled={busy}>
            {HOURS.map(h => <option key={h} value={h * 60}>{h} hour{h === 1 ? '' : 's'} ahead</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-700">Release if not confirmed
          <select className={`${inputCls} mt-1`} value={confirmMinutes} onChange={e => setConfirmMinutes(Number(e.target.value))} disabled={busy}>
            {CONFIRM.map(m => <option key={m} value={m}>{minutesText(m)} before the start</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500" aria-label="Automatic booking, last 30 days">
          Last 30 days: {counts.BOOKED ?? 0} booked · {counts.PREVIEW ?? 0} previewed · {counts.SKIPPED ?? 0} not booked{counts.FAILED ? ` · ${counts.FAILED} failed` : ''}
        </p>
        <button type="button" className={`${btn.primary} min-h-[44px]`} onClick={() => void save()} disabled={busy} data-testid="autobook-save">{busy ? 'Saving…' : 'Save booking settings'}</button>
      </div>
    </section>
  );
};
