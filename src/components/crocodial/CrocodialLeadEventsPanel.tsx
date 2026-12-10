import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Zap } from 'lucide-react';
import type { CrocodialLeadEventsCreated, CrocodialLeadEventsLink } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { confirmAction } from '../feedback/AppFeedback';
import { btn } from '../team-member/pipeline/shared';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const primary = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 transition-colors';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

/**
 * Live updates from Crocodial (20270427000200): the link to paste in Crocodial (Calllog Ai Crm → Post Data → Leads → Lead edited). When a lead
 * changes in Crocodial, the CRM reads that account's changed leads at once instead of at the next scheduled sync. The link's key is shown
 * only right after it is created (the database keeps its hash); afterwards only its last 4 characters.
 */
export const CrocodialLeadEventsPanel: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const [link, setLink] = useState<CrocodialLeadEventsLink | null>(null);
  const [created, setCreated] = useState<CrocodialLeadEventsCreated | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setLink(await crocodialApi.leadEvents(connectionId));
      setError('');
    } catch (err) {
      // before the migration is run the route answers with the database's error: say so plainly
      setError(errText(err));
    } finally { setLoading(false); }
  }, [connectionId]);
  useEffect(() => { void load(); }, [load]);

  const url = created ? `${window.location.origin}/api/v1${created.path}?key=${created.key}` : '';

  const create = async () => {
    if (link?.active && !(await confirmAction({
      title: 'Create a new link?',
      description: 'The current link stops working at once. Paste the new one in Crocodial (Post Data → Lead edited) straight after.',
      confirmLabel: 'Create new link', cancelLabel: 'Keep the current one'
    }))) return;
    setBusy(true); setError(''); setCopied(false);
    try {
      const r = await crocodialApi.leadEventsCreate(connectionId);
      setCreated(r);
      setLink(r);
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    if (!(await confirmAction({
      title: 'Turn off live updates?',
      description: 'The link stops working. Changes made in Crocodial reach the CRM again only with the scheduled sync. Also remove the URL in Crocodial (Post Data → Lead edited).',
      confirmLabel: 'Turn off', cancelLabel: 'Keep on', variant: 'destructive'
    }))) return;
    setBusy(true); setError('');
    try {
      setLink(await crocodialApi.leadEventsClear(connectionId));
      setCreated(null);
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };

  return (
    <div className="space-y-2 min-w-0" data-testid="croc-lead-events">
      <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Zap className="w-3.5 h-3.5" aria-hidden /> Live updates from Crocodial</p>
      <p className="text-xs text-slate-600">
        When a telecaller changes a lead in Crocodial (its status, name, deal value…), the CRM reads that change within seconds instead of at the
        next scheduled sync. The CRM only reads; nothing is sent to Crocodial.
      </p>
      {loading ? <p className="text-xs text-slate-500">Loading…</p> : link ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          {link.active ? (
            <span data-testid="croc-lead-events-state">
              On: link <span className="font-mono">•••• {link.last4}</span>, created {when(link.createdAt)}.{' '}
              {link.lastReceivedAt ? <>Last event {when(link.lastReceivedAt)} ({link.receivedCount} received).</> : 'No event received yet.'}
              {link.pending ? ' Reading the latest change…' : ''}
            </span>
          ) : <span data-testid="croc-lead-events-state">Off: changes reach the CRM with the scheduled sync.</span>}
          <button type="button" className={link.active ? btn.secondary : primary} disabled={busy} onClick={() => void create()}>
            {busy ? 'Working…' : link.active ? 'Create new link' : 'Create link'}
          </button>
          {link.active ? <button type="button" className="font-semibold text-blue-600 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void load()}>Check again</button> : null}
          {link.active ? <button type="button" className={btn.danger} disabled={busy} onClick={() => void turnOff()}>Turn off</button> : null}
          {link.active && !link.syncable ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">This connection is switched off or not rolled out: events are kept and read once it is on</span>
          ) : null}
        </div>
      ) : null}
      {created ? (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs text-slate-700" data-testid="croc-lead-events-created">
          <label htmlFor={`croc-le-${connectionId}`} className="block font-semibold">Paste this URL in Crocodial</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id={`croc-le-${connectionId}`} readOnly value={url} onFocus={e => e.currentTarget.select()}
              className="min-w-0 flex-1 basis-64 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px]" />
            <button type="button" className={btn.secondary} onClick={() => void copy()}><Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy'}</button>
          </div>
          <ol className="list-decimal space-y-0.5 pl-4">
            <li>In Crocodial open <b>Calllog Ai Crm → Post Data</b>, find <b>Leads → Lead edited</b> and press <b>Set URL</b>.</li>
            <li>Choose <b>POST</b>, paste the URL, leave Sign-in on <b>No sign-in</b> and press <b>Save</b>.</li>
            <li>Change a lead's status in Crocodial, then press <b>Check again</b>: “Last event” above shows it within a few seconds.</li>
          </ol>
          <p className="text-slate-500">This URL is shown only now. Anyone who has it can only make the CRM re-read this account's leads; if it leaks, create a new link.</p>
        </div>
      ) : null}
      {error ? <p className="text-xs text-rose-700" role="alert">{error}</p> : null}
    </div>
  );
};

export default CrocodialLeadEventsPanel;
