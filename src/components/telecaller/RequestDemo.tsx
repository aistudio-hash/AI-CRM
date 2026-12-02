import React, { useRef, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { TelecallerLead } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { Dialog, ErrorBanner, Field } from '../team-member/pipeline/shared';
import { notifyTelecallerChanged, tcBtn, tcInput } from './ui';

/**
 * "Demo required": the Telecaller tells the Business Associate this client wants a demo. The Business Associate then coordinates and schedules it;
 * the Telecaller follows the status in My Demos. One demo record per lead: asking again changes nothing.
 */
export const RequestDemo: React.FC<{ lead: TelecallerLead; onDone: () => void }> = ({ lead, onDone }) => {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const busy = useRef(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current) return; // a double click must not ask twice
    busy.current = true; setSaving(true); setError(null);
    try {
      await businessAssociateApi.demoRequired(lead.id, true, note.trim() || null);
      setSent(true); setOpen(false); notifyTelecallerChanged(); onDone();
    } catch (err) { setError(errorMessage(err)); }
    busy.current = false; setSaving(false);
  };
  if (sent) return <span className="inline-flex px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap bg-rose-50 text-rose-700">Demo requested</span>;
  return (
    <>
      <button type="button" className={tcBtn.row} onClick={() => setOpen(true)} aria-label={`Request a demo for ${lead.name}`}><CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> Demo required</button>
      {open && (
        <Dialog title="Demo required" description={`${lead.name}${lead.company ? ` · ${lead.company}` : ''}`} onClose={() => setOpen(false)} persistent>
          <form onSubmit={submit} className="space-y-3" noValidate>
            <p className="text-sm text-slate-600">Your Business Associate gets this lead with “Demo Required” and coordinates the demo with the client. You will see every status change in My Demos.</p>
            <Field label="What the client wants to see (optional)" htmlFor="rd-note"><textarea id="rd-note" className={`${tcInput} min-h-[80px]`} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></Field>
            {error && <ErrorBanner message={error} />}
            <div className="flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={() => setOpen(false)} disabled={saving}>Cancel</button><button type="submit" className={tcBtn.primary} disabled={saving}>{saving ? 'Sending…' : 'Request demo'}</button></div>
          </form>
        </Dialog>
      )}
    </>
  );
};
