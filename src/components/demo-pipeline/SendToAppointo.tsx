import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarCheck, Send } from 'lucide-react';
import { APPOINTO_STATUS_LABEL, type AppointoStatus, type AppointoStatusOrOther, type SeAppointoLead } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { openSync } from '../business-associate/syncEvents';

/**
 * Appointo for a Sales Executive's own leads (migration 20270502000200): "Send to Appointo" makes the lead Demo Ready and hands it to a
 * Business Associate of the same department (the database decides who may send, which lead and who receives it); once sent, the button
 * becomes "View in Appointo". The lead stays in My Leads and in the Sales Pipeline. Anyone who is not a Sales Executive gets
 * enabled = false and sees nothing, so the shared pipeline screens need no role check.
 */
export const SE_APPOINTO_CHANGED = 'crm:se-appointo-changed';
const IN_APPOINTO: readonly AppointoStatusOrOther[] = ['DEMO_READY', 'DEMO_SCHEDULED', 'DEMO_DONE'];
/** Sent and still in Appointo (Demo Ready, scheduled or done): View in Appointo. Cancelled or missed can be sent again. */
export const inAppointo = (s: SeAppointoLead | undefined) => !!s && (!s.canSend || IN_APPOINTO.includes(s.appointoStatus ?? 'OTHER'));

export const openAppointo = (leadId?: string) => openSync({ audience: 'ba', page: 'appointments', leadId });

/** The Appointo state of the given leads (one request), kept current when a Business Associate schedules, moves or completes a demo. */
export function useSeAppointo(leadIds: string[]) {
  const [enabled, setEnabled] = useState(false);
  const [byLead, setByLead] = useState<Record<string, SeAppointoLead>>({});
  const key = [...leadIds].sort().join(',');
  const seq = useRef(0);
  // someone who is not a Sales Executive is answered enabled = false once; their role does not change while the page is open, so stop asking
  const notSe = useRef(false);
  const load = useCallback(() => {
    if (!key || notSe.current) { setByLead({}); return; }
    const n = ++seq.current;
    demoPipelineApi.appointoStatus(key.split(',').slice(0, 100)).then(
      r => { if (n !== seq.current) return; notSe.current = !r.enabled; setEnabled(r.enabled); setByLead(Object.fromEntries(r.items.map(i => [i.leadId, i]))); },
      () => { if (n === seq.current) setEnabled(false); } // the trigger is an extra: a failure hides it, the lead screens keep working
    );
  }, [key]);
  useEffect(load, [load]);
  // the Sales Executive is told of every demo change by a notification (they cannot read the Business Associate's rows)
  useLiveReload(load, ['notifications'], [SE_APPOINTO_CHANGED]);
  return { enabled, byLead, reload: load };
}

const STATUS_TONE: Record<AppointoStatus, string> = {
  DEMO_READY: 'bg-rose-50 text-rose-700 ring-rose-200', DEMO_SCHEDULED: 'bg-blue-50 text-blue-700 ring-blue-200', DEMO_DONE: 'bg-emerald-50 text-emerald-700 ring-emerald-200'
};
export const AppointoStatusPill: React.FC<{ status: AppointoStatusOrOther | null | undefined; demoStatus?: string | null }> = ({ status, demoStatus }) => {
  if (!status) return null;
  const known = status !== 'OTHER';
  const label = known ? APPOINTO_STATUS_LABEL[status] : demoStatus === 'DEMO_CANCELLED' ? 'Demo cancelled' : demoStatus === 'CLIENT_NO_SHOW' ? 'Client did not attend' : 'Follow-up required';
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset ${known ? STATUS_TONE[status] : 'bg-slate-100 text-slate-600 ring-slate-200'}`}
      data-testid="appointo-status">
      {label}
    </span>
  );
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The demo against the lead: date and time, who presents, and the status. */
export const AppointoSummary: React.FC<{ state: SeAppointoLead }> = ({ state }) => (
  <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600" data-testid="appointo-summary">
    <AppointoStatusPill status={state.appointoStatus} demoStatus={state.demoStatus} />
    {state.demo && state.demo.status !== 'CANCELLED' && <span>{when(state.demo.startsAt)}</span>}
    {(state.demo?.presenter || state.businessAssociate) && <span>BA: {state.demo?.presenter ?? state.businessAssociate?.name}</span>}
  </span>
);

/** The trigger itself. `compact`: the row button in the My Leads list. */
export const SendToAppointoButton: React.FC<{
  lead: { id: string; name: string };
  state: SeAppointoLead | undefined;
  className: string;
  compact?: boolean;
  onSent?: (s: SeAppointoLead, message: string) => void;
  onError?: (message: string) => void;
}> = ({ lead, state, className, compact, onSent, onError }) => {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  if (!state) return null;
  if (inAppointo(state)) {
    return (
      <button type="button" className={className} onClick={() => openAppointo(lead.id)} aria-label={`View ${lead.name} in Appointo`} data-testid="view-in-appointo">
        <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" /> {compact ? 'Appointo' : 'View in Appointo'}
      </button>
    );
  }
  if (state.appointoStatus === null && !state.canSend) return null; // not a lead any more
  const send = async () => {
    if (lock.current) return; // a double click sends once (the database also answers "already sent")
    lock.current = true;
    setBusy(true);
    try {
      const r = await demoPipelineApi.sendToAppointo(lead.id);
      onSent?.(r, r.alreadySent ? `${lead.name} is already in Appointo.` : `${lead.name} was sent to Appointo: Demo Ready${r.businessAssociate ? ` with ${r.businessAssociate.name}` : ''}.`);
      window.dispatchEvent(new Event(SE_APPOINTO_CHANGED));
    } catch (err) {
      onError?.(errorMessage(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <button type="button" className={className} onClick={() => void send()} disabled={busy} aria-label={`Send ${lead.name} to Appointo`} data-testid="send-to-appointo">
      <Send className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? 'Sending…' : 'Send to Appointo'}
    </button>
  );
};
