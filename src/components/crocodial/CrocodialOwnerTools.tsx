import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Presentation, UserSearch, X } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialDemoRole, CrocodialDemoStatuses, CrocodialExtCounts, CrocodialMapping, CrocodialMappingMove, CrocodialUnlistedUser } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { confirmAction, toast } from '../feedback/AppFeedback';

/**
 * Per connection on the Crocodial Integration page (docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md sections 1 and 3):
 *  - Found in records: Crocodial users that appear on calls, leads, follow-ups or remarks but not in the account's employee list (the
 *    account's owner login, for example), with their record counts; "Add to the list" (then map or move a mapping onto it).
 *  - Lead owner fallback: a lead with no assignee counts as its creator's (switch on only after checking Crocodial does that).
 *  - Demo statuses: which Crocodial status means "Demo scheduled" and which "Demo done" (other departments name them differently).
 * MoveMappingDialog: move an approved mapping to another Crocodial user with its history, after a before / after preview.
 * The database checks who may do each.
 */
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const countLine = (c: CrocodialExtCounts) => `${c.calls} calls (${c.connectedCalls} connected) · ${c.leads} leads · ${c.followups} follow-ups · ${c.remarks} remarks`;

export const CrocodialOwnerTools: React.FC<{ connectionId: string; departmentId: string | null; leadOwnerFallback?: boolean; onChanged: () => void }> = ({ connectionId, departmentId, leadOwnerFallback, onChanged }) => {
  const [users, setUsers] = useState<CrocodialUnlistedUser[] | null>(null);
  const [demo, setDemo] = useState<CrocodialDemoStatuses | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fallback, setFallback] = useState(!!leadOwnerFallback);
  const load = useCallback(() => {
    crocodialApi.unlistedUsers(connectionId).then(setUsers).catch(e => setError(errText(e)));
    crocodialApi.demoStatuses(connectionId).then(setDemo).catch(() => undefined);
  }, [connectionId]);
  useEffect(load, [load]);
  useEffect(() => setFallback(!!leadOwnerFallback), [leadOwnerFallback]);

  const add = async (u: CrocodialUnlistedUser) => {
    if (!departmentId) { toast.error('Link a department first.'); return; }
    const ok = await confirmAction({
      title: `Add Crocodial user ${u.externalId} to the list?`,
      description: 'It is not in Crocodial\'s employee list but appears on this account\'s records. Once added you can map it to a CRM person, or move a person\'s mapping onto it.',
      details: [`Name on records: ${u.name ?? '—'}`, countLine(u.counts)], confirmLabel: 'Add to the list'
    });
    if (!ok) return;
    setBusy(true);
    try {
      await crocodialApi.linkUnlistedUser(connectionId, { externalEmployeeId: u.externalId, profileId: null, departmentId });
      toast.success(`Crocodial user ${u.externalId} added. Map it under People, or move a mapping onto it.`);
      load();
      onChanged();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const setRole = async (status: string, role: CrocodialDemoRole | null) => {
    setBusy(true);
    try { setDemo(await crocodialApi.setDemoStatus(connectionId, status, role)); toast.success('Saved.'); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const toggleFallback = async () => {
    const next = !fallback;
    if (next && !(await confirmAction({ title: 'Count a lead with no assignee as its creator\'s?', description: 'Switch this on only after checking in Crocodial that the owner\'s own leads have no "assigned to".', confirmLabel: 'Switch on' }))) return;
    setBusy(true);
    try { await crocodialApi.setOwnerFallback(connectionId, next); setFallback(next); toast.success(next ? 'Leads with no assignee now count as their creator\'s.' : 'Switched off.'); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  };
  const roleOf = (s: string) => demo?.mapped.find(m => m.status === s)?.role ?? '';
  const statuses = Array.from(new Set([...(demo?.seen ?? []).map(s => s.status), ...(demo?.mapped ?? []).map(m => m.status)]));

  return (
    <div className="space-y-3" data-testid="croc-owner-tools">
      {error ? <p className="text-xs text-rose-700" role="alert">{error}</p> : null}
      <div className="space-y-1.5">
        <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><UserSearch className="w-3.5 h-3.5" aria-hidden /> Found in records, not in the employee list</p>
        {users && !users.length ? <p className="text-xs text-slate-500">None. Every Crocodial user on this account's records is in its employee list.</p> : null}
        {(users ?? []).map(u => (
          <div key={u.externalId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm" data-testid="croc-unlisted-user">
            <span>
              <b>{u.name ?? 'No name'}</b> (Crocodial id {u.externalId})
              <span className="block text-xs text-slate-600">{countLine(u.counts)}</span>
              {u.mapping ? <span className="block text-xs text-slate-600">Mapped to {u.mapping.profileName} ({u.mapping.status.toLowerCase()})</span> : null}
            </span>
            {u.added ? <span className="text-xs font-semibold text-emerald-700">In the list</span>
              : <button type="button" disabled={busy} className="rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-semibold text-amber-900" onClick={() => void add(u)}>Add to the list</button>}
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-700">
        <input type="checkbox" checked={fallback} disabled={busy} onChange={() => void toggleFallback()} />
        A lead with no assignee counts as its creator's (the owner login's own leads)
      </label>
      <div className="space-y-1.5">
        <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Presentation className="w-3.5 h-3.5" aria-hidden /> Demo statuses</p>
        <p className="text-[11px] text-slate-500">A lead moved to the "Demo scheduled" status goes to the Telecaller's Team Lead to assign a Business Associate. "Demo done" tells the CRM Crocodial was updated after the demo.</p>
        {!statuses.length ? <p className="text-xs text-slate-500">No statuses seen yet. Sync first.</p> : null}
        <div className="grid gap-1.5 sm:grid-cols-2">
          {statuses.map(s => (
            <label key={s} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
              <span className="truncate">{s} <span className="text-slate-400">{demo?.seen.find(x => x.status === s)?.count ?? 0}</span></span>
              <select className="border border-slate-200 rounded-md px-1.5 py-1 text-xs bg-white" disabled={busy} value={roleOf(s)}
                onChange={e => void setRole(s, (e.target.value || null) as CrocodialDemoRole | null)} aria-label={`Demo step for ${s}`}>
                <option value="">—</option><option value="DEMO_SCHEDULED">Demo scheduled</option><option value="DEMO_DONE">Demo done</option>
              </select>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
};

/** Move an approved mapping to another Crocodial user, with its history: a preview first, then a reason. */
export const MoveMappingDialog: React.FC<{ mapping: CrocodialMapping; data: CrocodialAdminOverview; onClose: () => void; onDone: (text: string) => void }> = ({ mapping, data, onClose, onDone }) => {
  const targets = data.externalEmployees.filter(e => e.connectionId === mapping.connectionId && e.externalId !== mapping.externalEmployeeId && !e.mappingStatus);
  const [to, setTo] = useState<number | ''>('');
  const [preview, setPreview] = useState<CrocodialMappingMove | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setPreview(null);
    setError('');
    if (to === '') return;
    crocodialApi.moveMapping(mapping.id, { toExternalEmployeeId: to }).then(setPreview).catch(e => setError(errText(e)));
  }, [to, mapping.id]);
  const apply = async () => {
    if (to === '' || reason.trim().length < 5) { setError('Say why the mapping is moved.'); return; }
    setBusy(true);
    try {
      await crocodialApi.moveMapping(mapping.id, { toExternalEmployeeId: to, reason: reason.trim(), apply: true });
      onDone(`${mapping.profileName}'s mapping moved to Crocodial user ${to}, with its history.`);
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const row = (label: string, k: keyof CrocodialExtCounts) => (
    <tr key={k}><td className="py-1 pr-3 text-slate-600">{label}</td><td className="py-1 pr-3 tabular-nums">{preview?.personBefore[k]}</td><td className="py-1 tabular-nums font-semibold">{preview?.personAfter[k]}</td></tr>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 sm:p-4" role="dialog" aria-modal="true" aria-label="Move the mapping">
      <div className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-4 space-y-3" data-testid="croc-move-mapping">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2"><ArrowRightLeft className="w-4 h-4" aria-hidden /> Move {mapping.profileName}'s mapping</h3>
            <p className="text-xs text-slate-500">From Crocodial "{mapping.externalName}" (id {mapping.externalEmployeeId}). The old link ends as if it never covered them; the new one starts on the same day, so that user's records in the period become theirs.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 hover:bg-slate-100"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        <label className="block text-xs font-semibold text-slate-700">Move to
          <select className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm" value={to} onChange={e => setTo(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Choose a Crocodial user…</option>
            {targets.map(e => <option key={e.externalId} value={e.externalId}>{e.name || 'No name'} (id {e.externalId})</option>)}
          </select>
        </label>
        {preview ? (
          <div className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
            <p className="text-slate-600">Period: since {new Date(preview.period.from).toLocaleDateString('en-IN', { dateStyle: 'medium' })}. Weeks of telecaller performance recalculated: {preview.weeksToRecalculate}.</p>
            <table className="w-full text-left">
              <thead className="text-[11px] uppercase text-slate-500"><tr><th className="pr-3">{preview.person.name}</th><th className="pr-3">Before</th><th>After</th></tr></thead>
              <tbody>{row('Calls', 'calls')}{row('Connected calls', 'connectedCalls')}{row('Leads', 'leads')}{row('Follow-ups', 'followups')}{row('Remarks', 'remarks')}</tbody>
            </table>
            <p className="text-slate-500">Crocodial user {preview.fromUser.externalId} ("{preview.fromUser.name}") stays unmapped until you link it to its real user; that link's start can be set back with "Count from".</p>
          </div>
        ) : null}
        {preview ? (
          <label className="block text-xs font-semibold text-slate-700">Why (recorded)
            <input className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm" value={reason} onChange={e => setReason(e.target.value)} maxLength={250} />
          </label>
        ) : null}
        {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm">Cancel</button>
          <button type="button" disabled={!preview || busy} onClick={() => void apply()} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Moving…' : 'Move with history'}</button>
        </div>
      </div>
    </div>
  );
};

export default CrocodialOwnerTools;
