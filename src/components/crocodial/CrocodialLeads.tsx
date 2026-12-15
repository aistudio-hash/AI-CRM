import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Users } from 'lucide-react';
import { DEMO_WORKFLOW_LABEL, type CrocodialLeadDemoRequired, type CrocodialLeads, type DemoWorkflowStatus } from '../../../shared/contracts';
import { BookDemoDialog } from '../demo-pipeline/BookDemo';
import { Dialog, ErrorBanner, Field } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { useLatestRequest } from '../../lib/latestRequest';

/**
 * "My Crocodial leads": the leads Crocodial assigns to the signed-in person's mapped Crocodial user (read-only; croc_leads decides whose
 * leads may be seen). Search, filters (never called, follow-up due), a page at a time; phone numbers are masked. Nothing is shown when the
 * person is not connected to Crocodial. Work on a lead (calls, follow-ups) still happens in the Crocodial app.
 */
type Filter = 'ALL' | 'NEVER_CALLED' | 'FOLLOW_UP_DUE';
const PAGE = 25;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
// the CRM lead this Crocodial lead is linked to, and its demo (20270426000300): the call status above stays Crocodial's, the demo status is the CRM's
type CrmLink = NonNullable<NonNullable<CrocodialLeads['items']>[number]['crm']>;
const linkText = (c: CrmLink | null | undefined) => !c ? 'Not linked' : c.leadId ? `Linked · ${c.leadId.slice(0, 8).toUpperCase()}` : c.linkStatus === 'CONFLICT' ? 'Needs review' : 'Not linked';
const demoText = (c: CrmLink | null | undefined) => (c?.demoStatus ? DEMO_WORKFLOW_LABEL[c.demoStatus as DemoWorkflowStatus] ?? c.demoStatus : null);
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

type Lead = NonNullable<CrocodialLeads['items']>[number];

/**
 * Demo required on a Crocodial lead (20270426000400): the database links the CRM lead with the same phone (or creates it, while the
 * department's lead import is Preview or Import) and sends it to Appointo and the Business Associate. Crocodial itself is not changed.
 */
const DemoRequiredDialog: React.FC<{ lead: Lead; onClose: () => void; onDone: () => void }> = ({ lead, onClose, onDone }) => {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<CrocodialLeadDemoRequired | null>(null);
  const [booking, setBooking] = useState(false);
  const send = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { setDone(await crocodialApi.leadDemoRequired(lead.id, note.trim() || undefined)); onDone(); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };
  const name = lead.company || lead.name || `Crocodial lead ${lead.id}`;
  if (booking && done) return <BookDemoDialog leadId={done.leadId} assign={{ remarks: note.trim() || null, department: done.department?.name ?? null }} onClose={onClose} onBooked={onDone} />;
  return (
    <Dialog title="Demo required" description={name} onClose={onClose}>
      {done ? (
        <div className="space-y-3" data-testid="croc-demo-sent">
          <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium">
            Sent to Appointo{done.businessAssociate ? `. ${done.businessAssociate.name} (Business Associate) has it` : ''}.{done.imported ? ' The lead was added to your CRM leads.' : ''}
          </p>
          <p className="text-sm text-slate-600">Schedule the demo now while you have the client, or later from Appointo › My appointments.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={tcBtn.secondary} onClick={onClose}>Done</button>
            <button type="button" className={tcBtn.primary} onClick={() => setBooking(true)}>Schedule the demo now</button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {error && <ErrorBanner message={error} />}
          <p className="text-sm text-slate-600">The lead goes to Appointo and to your department's Business Associate. Crocodial is not changed.</p>
          <Field label="Note for the Business Associate" htmlFor="croc-demo-note">
            <textarea id="croc-demo-note" rows={3} className={tcInput} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="What the client wants to see (optional)" />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
            <button type="button" className={tcBtn.primary} onClick={() => void send()} disabled={busy}>{busy ? 'Sending…' : 'Send to Appointo'}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
};

export const CrocodialLeadsPanel: React.FC<{ profileId?: string; title?: string; hideWhenOff?: boolean; demoRequest?: boolean }> = ({ profileId, title = 'My Crocodial leads', hideWhenOff = true, demoRequest = false }) => {
  const [requesting, setRequesting] = useState<Lead | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CrocodialLeads | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // search after a short pause in typing
  useEffect(() => {
    const t = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [typed]);
  const latest = useLatestRequest();
  const load = useCallback(() => {
    // only the newest request may fill the list: an older answer that arrives late is dropped
    const isCurrent = latest();
    setLoading(true);
    setError('');
    crocodialApi.leads({ profileId, search: search || undefined, filter, page, pageSize: PAGE })
      .then(d => { if (isCurrent()) setData(d); }).catch(e => { if (isCurrent()) setError(errText(e)); }).finally(() => { if (isCurrent()) setLoading(false); });
  }, [profileId, search, filter, page, latest]);
  useEffect(load, [load]);

  // on a home page: nothing at all until the database says the person is connected (no error box for everyone else, nor before the
  // migration is run)
  if (hideWhenOff && !data?.enabled) return null;
  if (data && !data.enabled) {
    return hideWhenOff ? null : <p className="text-sm text-slate-500" data-testid="croc-leads-off">You are not connected to Crocodial yet. The Managing Director connects your Crocodial login.</p>;
  }
  const counts = data?.counts;
  // the CRM columns only once the database sends them (before 20270426000300 no item has the key)
  const hasCrm = (data?.items ?? []).some(i => 'crm' in i);
  // the Telecaller's own leads only (never another person's list), once the database sends the CRM link
  const canRequest = demoRequest && !profileId && hasCrm;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const chips: [Filter, string, number | undefined][] = [['ALL', 'All', counts?.all], ['FOLLOW_UP_DUE', 'Follow-up due', counts?.followUpDue], ['NEVER_CALLED', 'Never called', counts?.neverCalled]];

  const action = (l: NonNullable<NonNullable<typeof data>['items']>[number]) => (
    demoText(l.crm) ? <span className="text-[11px] font-semibold text-emerald-700">In Appointo</span>
      // linked to a CRM record past the lead stage: Demo required works on leads only (the database refuses it too)
      : l.crm?.linkStatus === 'PROTECTED' ? <span className="text-[11px] font-semibold text-slate-500" title="This client is already past the lead stage in the CRM.">Past lead stage</span> : (
      <button type="button" className="rounded-lg border border-blue-600 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50" onClick={() => setRequesting(l)}
        aria-label={`Demo required for ${l.company || l.name || `Crocodial lead ${l.id}`}`}>Demo required</button>)
  );
  return (
    <section aria-label={title} className="space-y-3" data-testid="crocodial-leads">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2"><Users className="w-5 h-5 text-indigo-600" aria-hidden /> {title}</h2>
          <p className="text-xs text-slate-500">Assigned to you in Crocodial · Source: Crocodial (read-only){data?.lastSyncAt ? ` · synced ${when(data.lastSyncAt)}` : ''}. Call and update leads in the Crocodial app.</p>
        </div>
        <label className="relative block w-full sm:w-72">
          <span className="sr-only">Search Crocodial leads</span>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search name, company, city, status or phone"
            className="w-full border border-slate-200 rounded-lg pl-8 pr-2 py-1.5 text-xs" maxLength={100} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
        {chips.map(([id, label, n]) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(1); }}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${filter === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
            {label} <span className="opacity-70">{n ?? ''}</span>
          </button>
        ))}
      </div>
      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {data?.enabled ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          {/* a phone gets one card per lead (status, follow-up and the action without swiping); the table from 768 px up */}
          {(data.items ?? []).length ? (
          <ul className="md:hidden divide-y divide-slate-100" data-testid="croc-leads-cards">
            {(data.items ?? []).map(l => (
              <li key={l.id} className="px-3 py-2.5 space-y-1 text-xs" data-testid="croc-lead-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><span className="font-semibold text-sm text-slate-800">{l.name || '—'}</span>
                    {(l.company || l.city) && <span className="block text-[11px] text-slate-500">{[l.company, l.city].filter(Boolean).join(' · ')}</span>}</div>
                  <span className="font-mono whitespace-nowrap text-slate-600">{l.phone ?? '—'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                  <span>{l.status ?? '—'}{l.called === false ? <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">never called</span> : null}</span>
                  <span>Calls: {l.calls}</span>
                  {l.nextFollowupAt && <span className={l.followUpDue ? 'text-rose-700 font-semibold' : ''}>Follow-up {when(l.nextFollowupAt)}{l.followUpDue ? ' (due)' : ''}</span>}
                  {hasCrm && demoText(l.crm) && <span className="font-semibold text-slate-800">{demoText(l.crm)}</span>}
                </div>
                {canRequest && <div>{action(l)}</div>}
              </li>
            ))}
          </ul>
          ) : null}
          <table className={`w-full text-left text-xs ${(data.items ?? []).length ? 'hidden md:table' : ''}`} data-testid="croc-leads-table">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>{['Lead', 'Phone', 'Status', 'Calls by you', 'Next follow-up', 'Last activity', ...(hasCrm ? ['CRM lead', 'Demo'] : []), ...(canRequest ? ['Action'] : [])].map(h => <th key={h} className="px-2.5 py-2 font-semibold whitespace-nowrap">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data.items ?? []).map(l => (
                <tr key={l.id} data-testid="croc-lead-row">
                  <td className="px-2.5 py-2"><span className="font-semibold text-slate-800">{l.name || '—'}</span>
                    <span className="block text-[11px] text-slate-500">{[l.company, l.city].filter(Boolean).join(' · ') || ' '}</span></td>
                  <td className="px-2.5 py-2 font-mono whitespace-nowrap">{l.phone ?? '—'}</td>
                  <td className="px-2.5 py-2 whitespace-nowrap">{l.status ?? '—'}{l.called === false ? <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">never called</span> : null}</td>
                  <td className="px-2.5 py-2">{l.calls}</td>
                  <td className={`px-2.5 py-2 whitespace-nowrap ${l.followUpDue ? 'text-rose-700 font-semibold' : ''}`}>{l.nextFollowupAt ? `${when(l.nextFollowupAt)}${l.followUpDue ? ' (due)' : ''}` : '—'}</td>
                  <td className="px-2.5 py-2 whitespace-nowrap">{when(l.lastInteractionAt)}</td>
                  {hasCrm && <td className={`px-2.5 py-2 whitespace-nowrap ${l.crm?.leadId ? 'text-emerald-700' : 'text-slate-500'}`} title={l.crm?.leadId ?? undefined}>{linkText(l.crm)}</td>}
                  {hasCrm && <td className="px-2.5 py-2 whitespace-nowrap" data-testid="croc-lead-demo">{demoText(l.crm) ? <><span className="font-semibold text-slate-800">{demoText(l.crm)}</span>
                    <span className="block text-[11px] text-slate-500">{[l.crm?.businessAssociate, l.crm?.demoStartsAt ? when(l.crm.demoStartsAt) : null].filter(Boolean).join(' · ') || ' '}</span></> : '—'}</td>}
                  {canRequest && <td className="px-2.5 py-2 whitespace-nowrap">{action(l)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!(data.items ?? []).length ? <p className="px-3 py-6 text-center text-xs text-slate-500" data-testid="croc-leads-empty">{search || filter !== 'ALL' ? 'No leads match.' : 'No leads are assigned to you in Crocodial.'}</p> : null}
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
            <span>{total ? `Showing ${(page - 1) * PAGE + 1}–${Math.min(page * PAGE, total)} of ${total}` : 'Showing 0 of 0'}{loading ? ' · loading…' : ''}</span>
            <span className="flex gap-1">
              <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(p => p - 1)} aria-label="Previous page"><ChevronLeft className="w-3.5 h-3.5" aria-hidden /></button>
              <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next page"><ChevronRight className="w-3.5 h-3.5" aria-hidden /></button>
            </span>
          </div>
        </div>
      ) : null}
      {requesting && <DemoRequiredDialog lead={requesting} onClose={() => setRequesting(null)} onDone={load} />}
    </section>
  );
};

export default CrocodialLeadsPanel;
