import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Presentation, X } from 'lucide-react';
import type { CrocodialDemoRequest, CrocodialDemoRequestList, CrocodialDemoRequestOptions, CrocodialDemoTab } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { promptInput, toast } from '../feedback/AppFeedback';

/**
 * Demos from Crocodial (croc_demo_requests, docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md section 3). A lead a Telecaller
 * marks "Demo scheduled" in Crocodial appears here for their Team Lead (or the Sales Department Head when there is none). Assign: a Business
 * Associate, a date and time, online / in person; the Telecaller is pre-filled and changing it needs a reason. It becomes a CRM demo in the
 * existing schedule. A closed demo shows "Crocodial not updated yet" until a sync sees the lead's status updated there; pay never waits.
 * mine: the read-only view for a Telecaller or Business Associate (hidden when they have none).
 */
const PAGE = 25;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const TABS: [CrocodialDemoTab, string, keyof CrocodialDemoRequestList['counts']][] = [
  ['OPEN', 'To assign', 'open'], ['ASSIGNED', 'Scheduled', 'assigned'], ['NOT_UPDATED', 'Crocodial not updated', 'notUpdated'], ['CLOSED', 'Closed', 'closed']
];
const STATUS_TONE: Record<string, string> = {
  OPEN: 'bg-amber-50 text-amber-800', ASSIGNED: 'bg-indigo-50 text-indigo-800', COMPLETED: 'bg-emerald-50 text-emerald-800',
  CANCELLED: 'bg-rose-50 text-rose-800', DISMISSED: 'bg-slate-100 text-slate-600'
};

export const CrocodialDemoRequests: React.FC<{ title?: string; mine?: boolean }> = ({ title = 'Demos to assign', mine = false }) => {
  const [tab, setTab] = useState<CrocodialDemoTab>(mine ? 'ALL' : 'OPEN');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CrocodialDemoRequestList | null>(null);
  const [error, setError] = useState('');
  const [assigning, setAssigning] = useState<CrocodialDemoRequest | null>(null);

  const load = useCallback(() => {
    setError('');
    crocodialApi.demoRequests({ tab, page, pageSize: PAGE }).then(setData).catch(e => setError(errText(e)));
  }, [tab, page]);
  useEffect(load, [load]);

  const dismiss = async (r: CrocodialDemoRequest) => {
    const reason = await promptInput({ title: `Dismiss the demo request for ${r.lead?.name ?? 'this lead'}?`, label: 'Why (the Telecaller is told)', required: true, multiline: true, confirmLabel: 'Dismiss' });
    if (!reason) return;
    try {
      await crocodialApi.dismissDemoRequest(r.id, reason);
      toast.success('Request dismissed.');
      load();
    } catch (e) { toast.error(errText(e)); }
  };

  // a Telecaller's home: nothing when they have no demos from Crocodial (or the server does not offer them yet)
  if (mine && ((data && data.counts.all === 0) || error)) return null;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <section aria-label={title} className="space-y-3" data-testid="crocodial-demo-requests">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2"><Presentation className="w-5 h-5 text-indigo-600" aria-hidden /> {title}</h2>
        <p className="text-xs text-slate-500">Leads marked "Demo scheduled" in Crocodial. {mine ? 'Remember to update the status in Crocodial after the demo.' : 'Assign a Business Associate and a time; the demo goes into the demo schedule.'}</p>
      </div>
      {!mine && data?.counts.notUpdated ? (
        <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="croc-demo-not-updated">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden /> {data.counts.notUpdated} finished demo{data.counts.notUpdated === 1 ? '' : 's'} not yet updated in Crocodial. Pay does not wait for this.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Requests">
        {(mine ? [['ALL', 'All', 'all'] as [CrocodialDemoTab, string, keyof CrocodialDemoRequestList['counts']], ...TABS.slice(2, 3)] : TABS).map(([id, label, key]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setPage(1); }}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${tab === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            {label} <span className="opacity-70">{data?.counts[key] ?? ''}</span>
          </button>
        ))}
      </div>
      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {data ? (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {data.items.map(r => (
            <article key={r.id} className="px-3 py-3 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2" data-testid="croc-demo-request">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold text-slate-800">{r.lead?.name ?? `Crocodial lead ${r.leadId}`}
                  {r.lead?.company ? <span className="font-normal text-slate-500"> · {r.lead.company}</span> : null}
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_TONE[r.status] ?? ''}`}>{r.status === 'ASSIGNED' ? 'SCHEDULED' : r.status}</span>
                  {r.crocodialNotUpdated ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Crocodial not updated yet</span> : null}
                </p>
                <p className="text-[11px] text-slate-500">
                  Telecaller: {r.creditedTelecaller?.name ?? r.telecaller?.name ?? 'not linked to a CRM person'}
                  {r.overrideReason ? ` (changed from ${r.telecaller?.name ?? 'unlinked'}: ${r.overrideReason})` : ''} · {r.lead?.phone ?? ''} · seen {when(r.seenAt)}
                  {r.backlog ? ' · from before launch' : ''}
                </p>
                {r.latestRemark ? <p className="text-xs text-slate-700">"{r.latestRemark}"</p> : null}
                {r.demo ? (
                  <p className="text-[11px] text-slate-600">Demo {when(r.demo.startsAt)} with {r.demo.businessAssociate?.name ?? '—'} · {r.demo.mode === 'ONLINE' ? 'Online' : 'In person'} · {r.demo.status}</p>
                ) : null}
                {r.closeReason ? <p className="text-[11px] text-slate-500">{r.closeReason}</p> : null}
              </div>
              {r.status === 'OPEN' && r.canAct ? (
                <div className="flex gap-2 shrink-0">
                  <button type="button" className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white" onClick={() => setAssigning(r)}>
                    <CalendarPlus className="w-3.5 h-3.5" aria-hidden /> Assign
                  </button>
                  <button type="button" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700" onClick={() => dismiss(r)}>Dismiss</button>
                </div>
              ) : null}
            </article>
          ))}
          {!data.items.length ? <p className="px-3 py-6 text-center text-xs text-slate-500">Nothing here.</p> : null}
          {total > PAGE ? (
            <div className="flex items-center justify-between px-3 py-2 text-xs text-slate-500">
              <span>{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, total)} of {total}</span>
              <span className="flex gap-1">
                <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(p => p - 1)} aria-label="Previous page"><ChevronLeft className="w-3.5 h-3.5" aria-hidden /></button>
                <button type="button" className="rounded-md border border-slate-200 p-1 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next page"><ChevronRight className="w-3.5 h-3.5" aria-hidden /></button>
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
      {assigning ? <AssignDialog request={assigning} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); load(); }} /> : null}
    </section>
  );
};

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const AssignDialog: React.FC<{ request: CrocodialDemoRequest; onClose: () => void; onDone: () => void }> = ({ request, onClose, onDone }) => {
  const [opts, setOpts] = useState<CrocodialDemoRequestOptions | null>(null);
  const [ba, setBa] = useState('');
  const tomorrow = new Date(Date.now() + 24 * 3600_000);
  tomorrow.setMinutes(0, 0, 0);
  const [start, setStart] = useState(localInput(tomorrow));
  const [minutes, setMinutes] = useState(45);
  const [mode, setMode] = useState<'ONLINE' | 'IN_PERSON'>('ONLINE');
  const [location, setLocation] = useState('');
  const [link, setLink] = useState('');
  const [service, setService] = useState('');
  const [note, setNote] = useState('');
  const [tc, setTc] = useState(request.creditedTelecaller?.id ?? request.telecaller?.id ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { crocodialApi.demoRequestOptions(request.id).then(setOpts).catch(e => setError(errText(e))); }, [request.id]);
  const changed = !!tc && tc !== (request.telecaller?.id ?? '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!ba) { setError('Choose a Business Associate.'); return; }
    if (!tc) { setError('Choose the Telecaller to credit.'); return; }
    if (changed && reason.trim().length < 5) { setError('Say why another Telecaller gets the credit.'); return; }
    setBusy(true);
    try {
      await crocodialApi.assignDemoRequest(request.id, {
        businessAssociate: ba, startsAt: new Date(start).toISOString(), durationMinutes: minutes, mode,
        location: location.trim() || undefined, meetingLink: link.trim() || undefined, note: note.trim() || undefined, service: service || undefined,
        telecaller: tc, overrideReason: changed ? reason.trim() : undefined
      });
      toast.success('Demo scheduled. The Business Associate and the Telecaller are told.');
      onDone();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const input = 'w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm';
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 sm:p-4" role="dialog" aria-modal="true" aria-label="Assign the demo">
      <form onSubmit={submit} className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-4 space-y-3" data-testid="croc-demo-assign">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Assign the demo</h3>
            <p className="text-xs text-slate-500">{request.lead?.name ?? `Crocodial lead ${request.leadId}`}{request.lead?.company ? ` · ${request.lead.company}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 hover:bg-slate-100"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        {request.latestRemark ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">"{request.latestRemark}"</p> : null}
        <label className="block text-xs font-semibold text-slate-700">Business Associate
          <select aria-label="Business Associate" className={input} value={ba} onChange={e => setBa(e.target.value)} required>
            <option value="">Choose…</option>
            {(opts?.businessAssociates ?? []).map(b => <option key={b.id} value={b.id}>{b.name}{b.teamName ? ` (${b.teamName})` : ''}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-semibold text-slate-700">Date and time<input type="datetime-local" className={input} value={start} onChange={e => setStart(e.target.value)} required /></label>
          <label className="block text-xs font-semibold text-slate-700">Length
            <select aria-label="Length" className={input} value={minutes} onChange={e => setMinutes(Number(e.target.value))}>{[30, 45, 60, 90, 120].map(m => <option key={m} value={m}>{m} minutes</option>)}</select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-semibold text-slate-700">Mode
            <select aria-label="Mode" className={input} value={mode} onChange={e => setMode(e.target.value as 'ONLINE' | 'IN_PERSON')}><option value="ONLINE">Online</option><option value="IN_PERSON">In person</option></select>
          </label>
          <label className="block text-xs font-semibold text-slate-700">Product
            <select aria-label="Product" className={input} value={service} onChange={e => setService(e.target.value)}><option value="">—</option>{(opts?.services ?? []).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}</select>
          </label>
        </div>
        {mode === 'ONLINE'
          ? <label className="block text-xs font-semibold text-slate-700">Meeting link (optional)<input type="url" className={input} value={link} onChange={e => setLink(e.target.value)} placeholder="https://…" maxLength={500} /></label>
          : <label className="block text-xs font-semibold text-slate-700">Place<input className={input} value={location} onChange={e => setLocation(e.target.value)} maxLength={300} /></label>}
        <label className="block text-xs font-semibold text-slate-700">Telecaller credited
          <select aria-label="Telecaller credited" className={input} value={tc} onChange={e => setTc(e.target.value)}>
            <option value="">Choose…</option>
            {request.telecaller && !(opts?.telecallers ?? []).some(t => t.id === request.telecaller!.id) ? <option value={request.telecaller.id}>{request.telecaller.name}</option> : null}
            {(opts?.telecallers ?? []).map(t => <option key={t.id} value={t.id}>{t.name}{t.id === request.telecaller?.id ? ' (from Crocodial)' : ''}</option>)}
          </select>
        </label>
        {changed ? (
          <label className="block text-xs font-semibold text-slate-700">Why another Telecaller (recorded)
            <input className={input} value={reason} onChange={e => setReason(e.target.value)} maxLength={300} required minLength={5} />
          </label>
        ) : null}
        <label className="block text-xs font-semibold text-slate-700">Note for the Business Associate (optional)
          <textarea className={input} rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={1000} />
        </label>
        {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm">Cancel</button>
          <button type="submit" disabled={busy || !opts} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Scheduling…' : 'Schedule demo'}</button>
        </div>
      </form>
    </div>
  );
};

export default CrocodialDemoRequests;
