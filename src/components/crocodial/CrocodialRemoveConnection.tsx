import React, { useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { CrocodialConnection } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { ui } from './ui';

/**
 * Super Admin > Crocodial Integration > one connection: remove it to set it up again (migration 20270428000300).
 * The database decides: Super Admin only, the connection switched off, the name typed, nobody ever approved on it and no Crocodial lead
 * linked to a CRM lead through it. What it stored (branches, Crocodial users, calls, leads, department links, pending requests) goes with it;
 * CRM leads, people, departments and the rollout stay. Before the migration is run the server answers with an error, shown here.
 */
export const CrocodialRemoveConnection: React.FC<{ connection: CrocodialConnection; onRemoved: (text: string) => void }> = ({ connection: c, onRemoved }) => {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim().toLowerCase() === c.name.trim().toLowerCase();
  const remove = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setError('');
    try {
      await crocodialApi.removeConnection(c.id, typed);
      onRemoved(`${c.name} was removed. Add it again with Add connection; its server setting (${c.credentialRef ?? 'none'}) can be used again.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The connection could not be removed. Try again.');
    } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate-500" data-testid="croc-remove">
        <button type="button" className={ui.btn.dangerSm} disabled={c.enabled} onClick={() => { setOpen(true); setTyped(''); setError(''); }}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />Remove connection
        </button>
        <span>{c.enabled ? 'Switch the connection off to remove it.' : 'Removes this Crocodial account from the CRM so it can be set up again.'}</span>
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-4 text-[13px] text-rose-900" data-testid="croc-remove" role="group" aria-label={`Remove ${c.name}`}>
      <p className="flex items-start gap-2 font-semibold"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Remove {c.name} permanently?</p>
      <p>Everything the CRM stored for this account is deleted: its branches, Crocodial users, synced calls and leads, department links and requests
        not yet approved. CRM leads, employees, departments and the rollout are not touched. It is refused if anybody was ever approved on it or a
        Crocodial lead is linked to a CRM lead through it; switch it off instead then.</p>
      <label className="block" htmlFor={`croc-remove-name-${c.id}`}>
        <span className="mb-1 block font-medium">Type <b>{c.name}</b> to confirm</span>
        <input id={`croc-remove-name-${c.id}`} className={`${ui.input} bg-white`} value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      {error ? <p className="font-medium text-rose-700" role="alert">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ui.btn.dangerSm} disabled={!matches || busy} onClick={() => void remove()}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />{busy ? 'Removing…' : 'Remove permanently'}
        </button>
        <button type="button" className={ui.btn.secondarySm} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
};
