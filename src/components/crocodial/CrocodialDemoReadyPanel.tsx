import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import type { CrocodialDemoReady, CrocodialDemoReadyMode, CrocodialDemoReadyOutcome } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { confirmAction } from '../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, Spinner } from '../team-member/pipeline/shared';
import { AUTOBOOK_STATE, CrocodialAutobookSettings } from './CrocodialAutobookSettings';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '-');

const MODES: { id: CrocodialDemoReadyMode; label: string; help: string }[] = [
  { id: 'OFF', label: 'Off', help: 'Nothing is recorded and nothing happens.' },
  { id: 'PREVIEW', label: 'Preview', help: 'Each change into a Demo Ready status is listed with what would happen. No lead is handed over.' },
  { id: 'ON', label: 'On', help: 'From now on, a lead that moves into a Demo Ready status is marked Demo required: a Telecaller’s lead goes to a Business Associate; a Business Associate’s own lead goes on their own Demos board.' }
];
export const DEMO_READY_OUTCOME: Record<CrocodialDemoReadyOutcome, string> = {
  PENDING: 'Waiting',
  PREVIEW: 'Preview',
  HANDED_OVER: 'Handed over',
  OWN_LEAD: 'Business Associate’s own lead',
  NO_BA: 'No Business Associate',
  NOT_TELECALLER: 'Not a Telecaller’s or Business Associate’s lead',
  NOT_A_LEAD: 'Not a lead any more',
  NO_CRM_LEAD: 'No CRM lead',
  SWITCHED_OFF: 'Switched off',
  FAILED: 'Failed'
};

/**
 * Crocodial Integration > an account > "Demo Ready → Business Associate" (20270413000100, design
 * docs/superpowers/specs/2026-12-06-crocodial-demo-ready-handover-design.md). Off by default; Preview lists what would happen; On hands over only
 * changes seen after it was switched on. The account's managers (MD, a CEO running all its departments) only: the database checks.
 */
export const CrocodialDemoReadyPanel: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<CrocodialDemoReady | null>(null);
  const [mode, setMode] = useState<CrocodialDemoReadyMode>('OFF');
  const [statuses, setStatuses] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    crocodialApi.demoReady(connectionId).then(r => { setD(r); setMode(r.mode); setStatuses(r.statuses); setMissing(false); }, e => {
      // before the migration is run the server has no such function
      if (e instanceof ApiError && (e.status === 404 || /croc_demo_ready_get|function/i.test(e.message))) setMissing(true);
      else setError(errText(e));
    });
  }, [connectionId]);
  useEffect(() => { if (open) load(); }, [open, load]);

  const toggle = (s: string) => setStatuses(v => (v.includes(s) ? v.filter(x => x !== s) : [...v, s]));
  const add = () => {
    const s = typed.trim().toLowerCase();
    if (!s) return;
    if (s.length > 120) { setError('A status can be at most 120 characters.'); return; }
    if (!statuses.includes(s)) setStatuses(v => [...v, s]);
    setTyped('');
  };
  const save = async () => {
    if (busy) return;
    setError(''); setFlash('');
    if (mode !== 'OFF' && statuses.length === 0) { setError('Choose at least one Crocodial status that means Demo Ready.'); return; }
    if (mode === 'ON' && d?.mode !== 'ON' && !(await confirmAction({
      title: 'Switch the Demo Ready hand-over on?',
      description: 'From now on, a lead that moves into one of these statuses in Crocodial is marked Demo required: a Telecaller’s lead is handed to a Business Associate, and a Business Associate’s own lead goes on their own Demos board. Changes before now are not acted on. Check the Preview first.',
      details: [`Statuses: ${statuses.join(', ')}`, `${d?.counts.PREVIEW ?? 0} previewed in the last 30 days`],
      confirmLabel: 'Switch on'
    }))) return;
    setBusy(true);
    try {
      const r = await crocodialApi.setDemoReady(connectionId, { mode, statuses });
      setD(r); setMode(r.mode); setStatuses(r.statuses);
      setFlash(`Demo Ready hand-over: ${MODES.find(m => m.id === r.mode)?.label}.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const choices = Array.from(new Set([...(d?.statusesSeen ?? []), ...statuses])).sort();
  const groupName = `demo-ready-mode-${connectionId}`;
  return (
    <div className="rounded-lg border border-slate-200" data-testid="croc-demo-ready">
      <button type="button" className="w-full flex items-center justify-between px-3 py-2 text-sm font-bold text-slate-800 min-h-[44px]" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span className="flex items-center gap-2"><CalendarCheck className="w-4 h-4" aria-hidden /> Demo Ready → Business Associate</span>
        <span className="text-xs font-normal text-slate-500">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open ? (
        <div className="p-3 pt-0 space-y-3 text-sm">
          {missing ? <p className="text-xs text-slate-600" role="status">Not installed yet: the database update for the Demo Ready hand-over has not been run.</p> : null}
          {error ? <ErrorBanner message={error} /> : null}
          {flash ? <p className="text-xs text-emerald-800" role="status">{flash}</p> : null}
          {missing ? null : !d ? <Spinner /> : (
            <>
              <fieldset>
                <legend className="text-xs font-bold text-slate-700 mb-1">Hand-over</legend>
                <div className="space-y-1.5">
                  {MODES.map(m => (
                    <label key={m.id} className="flex items-start gap-2 min-h-[44px] py-1">
                      <input type="radio" name={groupName} value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} disabled={busy} className="mt-1" />
                      <span><span className="font-semibold">{m.label}</span><span className="block text-xs text-slate-500">{m.help}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-xs font-bold text-slate-700 mb-1">Crocodial statuses that mean Demo Ready</legend>
                {choices.length === 0 ? <p className="text-xs text-slate-500">No status has been seen on this account yet. Type one below.</p> : (
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {choices.map(s => (
                      <label key={s} className="inline-flex items-center gap-1.5 min-h-[44px]">
                        <input type="checkbox" checked={statuses.includes(s)} onChange={() => toggle(s)} disabled={busy} /> {s}
                      </label>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex gap-2">
                  <label className="sr-only" htmlFor={`demo-ready-add-${connectionId}`}>Another status</label>
                  <input id={`demo-ready-add-${connectionId}`} className={`${inputCls} max-w-xs`} value={typed} maxLength={120} placeholder="Another status"
                    onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
                  <button type="button" className={`${btn.secondary} min-h-[44px]`} onClick={add} disabled={busy || !typed.trim()}>Add</button>
                </div>
              </fieldset>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">
                  {d.mode === 'OFF' ? 'Off.' : `${MODES.find(m => m.id === d.mode)?.label} since ${when(d.activatedAt)}.`}{d.updatedBy ? ` Last changed by ${d.updatedBy}.` : ''}
                </p>
                <button type="button" className={`${btn.primary} min-h-[44px]`} onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>

              <CrocodialAutobookSettings connectionId={connectionId} data={d} onSaved={r => setD(r)} />

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Last 30 days">
                {(['HANDED_OVER', 'OWN_LEAD', 'PREVIEW', 'PENDING', 'NO_CRM_LEAD', 'NOT_TELECALLER', 'NO_BA', 'NOT_A_LEAD', 'FAILED'] as CrocodialDemoReadyOutcome[]).map(k => (
                  <div key={k} className="rounded-lg bg-slate-50 px-2 py-1.5"><p className="text-[11px] text-slate-500">{DEMO_READY_OUTCOME[k]}</p><p className="font-bold tabular-nums">{d.counts[k] ?? 0}</p></div>
                ))}
              </div>
              <div>
                <p className="text-xs font-bold text-slate-700 mb-1">Latest changes into Demo Ready</p>
                {d.recent.length === 0 ? <p className="text-xs text-slate-500">None yet.</p> : (
                  <ul className="divide-y divide-slate-100" data-testid="demo-ready-recent">
                    {d.recent.map(t => (
                      <li key={t.id} className="py-2">
                        <p className="font-semibold text-slate-800 break-words">{t.leadName ?? `Crocodial lead ${t.externalLeadId}`} <span className="font-normal text-slate-500">· {DEMO_READY_OUTCOME[t.outcome] ?? t.outcome}</span></p>
                        <p className="text-xs text-slate-500 break-words">{t.fromStatus ?? 'new'} → {t.toStatus} · {when(t.observedAt)}{t.mode === 'PREVIEW' ? ' · seen in Preview' : ''}{t.detail ? ` · ${t.detail}` : ''}</p>
                        {t.autobookState ? (
                          <p className="text-xs text-slate-600 break-words" data-testid="demo-ready-autobook">
                            <span className="font-semibold">Booking: {AUTOBOOK_STATE[t.autobookState] ?? t.autobookState}</span>{t.autobookDetail ? ` · ${t.autobookDetail}` : ''}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
};
