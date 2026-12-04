import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BranchLinks, BranchPicker, DIVISION_OPTIONS, NO_BRANCH, defaultBranchKey, divisionLabel, linkName, linksOfBranch } from './CrocodialBranchLinks';
import { AlertTriangle, Building2, CheckCircle2, Database, GitBranch, History, Info, Link2, Pencil, PlugZap, Power, RefreshCw, ShieldCheck, UserCheck, Users, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision, CrocodialMapping, CrocodialMappingCandidate, CrocodialMappingCheck, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, Card, ErrorBanner, Field, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { confirmAction, promptInput } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';
import { Badge, FormField, Hint, Step, Stat, initials, ui, type Tone } from './ui';


/** Pieces of Super Admin / CEO > Crocodial Integration shared by its sections (moved out of CrocodialAdminPage.tsx; behaviour unchanged). */
export type Run = (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => Promise<void>;
export const MD_OFF = 'Switched off by the Managing Director. Ask the Managing Director to switch it back on.';
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const HEALTH: Record<string, [string, Tone]> = {
  UNKNOWN: ['Not tested yet', 'neutral'],
  OK: ['Connected', 'success'],
  NO_CREDENTIAL: ['Token missing (at the last check)', 'warning'],
  AUTH_FAILED: ['Token refused by Crocodial', 'danger'],
  DISABLED_AT_SOURCE: ['Token turned off in Crocodial', 'danger'],
  RATE_LIMITED: ['Crocodial rate limit reached', 'warning'],
  ERROR: ['Error', 'danger'],
  KEY_UNREADABLE: ['Key needs to be entered again', 'warning']
};
export const linkBadge = (l: { enabled: boolean; stage: string }) =>
  <Badge tone={l.enabled ? 'success' : 'neutral'}>{l.enabled ? `On · ${l.stage === 'PILOT' ? 'pilot' : 'production'}` : 'Linked, off'}</Badge>;

/**
 * Add / edit a connection. The MD names the server setting that holds the token; a CEO never does (their key is stored by the CRM, see
 * CrocodialKeyForm) and, when connecting, chooses the departments it serves from the ones they run (`departments`, from the overview).
 */
export const ConnectionForm: React.FC<{ initial?: CrocodialConnection; isMd: boolean; departments?: { id: string; name: string }[]; onSaved: () => void; onCancel?: () => void }> = ({ initial, isMd, departments = [], onSaved, onCancel }) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [label, setLabel] = useState(initial?.externalAccountLabel ?? '');
  // a connection without a server setting (a CEO's, with a stored key) starts empty: the MD can rename it without inventing a setting
  const [ref, setRef] = useState(initial ? initial.credentialRef ?? '' : 'CROCODIAL_TOKEN_');
  const [depts, setDepts] = useState<string[]>(() => (departments.length === 1 ? [departments[0].id] : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choosing = !isMd && !initial;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (choosing && !depts.length) { setError('Choose at least one department you run.'); return; }
    setBusy(true);
    setError('');
    try {
      await crocodialApi.saveConnection(isMd
        ? { id: initial?.id, name, externalAccountLabel: label || null, ...(ref.trim() ? { credentialRef: ref } : {}), enabled: initial?.enabled }
        : { id: initial?.id, name, externalAccountLabel: label || null, enabled: initial?.enabled, ...(choosing ? { departmentIds: depts } : {}) });
      onSaved();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const addLabel = isMd ? 'Add connection' : 'Connect Crocodial';
  return (
    <form onSubmit={save} className="grid gap-3 md:grid-cols-3" data-testid="croc-connection-form">
      <Field label="Connection name" htmlFor="croc-name" required><input id="croc-name" className={inputCls} value={name} onChange={e => setName(e.target.value)} maxLength={120} /></Field>
      <Field label="Crocodial account (as named in Crocodial)" htmlFor="croc-label"><input id="croc-label" className={inputCls} value={label} onChange={e => setLabel(e.target.value)} maxLength={200} /></Field>
      {isMd ? (
        <>
          <Field label="Server setting that holds the token" htmlFor="croc-ref" required>
            <input id="croc-ref" className={`${inputCls} font-mono`} value={ref} onChange={e => setRef(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} maxLength={56} autoComplete="off" spellCheck={false} />
          </Field>
          <p className="md:col-span-3 text-[11px] text-slate-500">
            Never type the token here. Create it in Crocodial (Setup → Outbound API, with “Allow changes” off) and add it to the server’s environment
            under this name; the CRM only stores the name.
          </p>
        </>
      ) : null}
      {choosing ? (
        <fieldset className="md:col-span-3 min-w-0">
          <legend className="block text-xs font-medium text-slate-600 mb-1">Departments it serves (Sales)</legend>
          {departments.length ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {departments.map(d => (
                <label key={d.id} className="flex items-center gap-1.5 text-sm text-slate-800">
                  <input type="checkbox" className="accent-[#2F5BEA]" checked={depts.includes(d.id)}
                    onChange={e => setDepts(x => (e.target.checked ? [...x, d.id] : x.filter(y => y !== d.id)))} />
                  {d.name}
                </label>
              ))}
            </div>
          ) : <p className="text-xs text-slate-500">You do not run a Sales department, so there is nothing to connect.</p>}
          <p className="mt-1 text-[11px] text-slate-500">The connection starts switched off. Save its Crocodial key next, then switch it on.</p>
        </fieldset>
      ) : null}
      {error ? <p className="md:col-span-3 text-xs text-rose-700" role="alert">{error}</p> : null}
      <div className="md:col-span-3 flex flex-wrap gap-2">
        <button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : initial ? 'Save connection' : addLabel}</button>
        {onCancel ? <button type="button" className={btn.secondary} onClick={onCancel}>Cancel</button> : null}
      </div>
    </form>
  );
};

export const MappingForm: React.FC<{ data: CrocodialAdminOverview; connectionId: string; departmentId: string; departmentName?: string; division?: CrocodialDivision; onSaved: (text: string) => void; initialExternalId?: number }> = ({ data, connectionId, departmentId, departmentName = 'Department', division = 'SALES', onSaved, initialExternalId }) => {
  const [people, setPeople] = useState<CrocodialMappingCandidate[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(true);
  // a Crocodial user chosen with "Map" in the People table (the parent remounts the form when it changes)
  const [ext, setExt] = useState(initialExternalId !== undefined ? String(initialExternalId) : '');
  const [profile, setProfile] = useState('');
  const [check, setCheck] = useState<CrocodialMappingCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fn = divisionLabel(division);
  useEffect(() => {
    // the active people of the department and division who can be mapped there (croc_mapping_candidates: the same check as proposing, by department id
    // and team division, never by name). Not the users list: a CEO can read profiles only of their home department. The check below still applies.
    // The form is remounted for every branch / department / division (its key), and an answer for an earlier selection is ignored.
    let alive = true;
    setLoadingPeople(true);
    setPeople([]);
    crocodialApi.mappingCandidates(connectionId, departmentId, division)
      .then(r => { if (alive) setPeople([...r].sort((a, b) => a.fullName.localeCompare(b.fullName))); })
      .catch(e => alive && setError(errText(e)))
      .finally(() => { if (alive) setLoadingPeople(false); });
    return () => { alive = false; };
  }, [connectionId, departmentId, division]);
  // a department linked to one Crocodial branch is mapped only from that branch's users (20270321000100; the database checks it too)
  const linkBranch = data.departmentLinks.find(l => l.connectionId === connectionId && l.departmentId === departmentId && l.division === division)?.branchExternalId ?? null;
  const unmapped = data.externalEmployees.filter(e => e.connectionId === connectionId && !e.mappingStatus && !e.missingSince && (linkBranch === null || (e.branchIds ?? []).includes(linkBranch)));
  useEffect(() => {
    setCheck(null);
    if (!ext || !profile) return;
    let alive = true;
    crocodialApi.checkMapping({ connectionId, externalEmployeeId: Number(ext), profileId: profile, departmentId, division })
      .then(r => { if (alive) setCheck(r); }).catch(e => alive && setError(errText(e)));
    return () => { alive = false; };
  }, [ext, profile, connectionId, departmentId, division]);
  const propose = async () => {
    setBusy(true);
    setError('');
    try {
      await crocodialApi.createMapping({ connectionId, externalEmployeeId: Number(ext), profileId: profile, departmentId, division });
      setExt(''); setProfile('');
      onSaved('Mapping proposed. Check it and approve it below.');
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const p = check?.profile;
  const clean = !!p && p.eligible && !check?.externalAlreadyMapped && !check?.profileAlreadyMapped;
  const tick = (ok: boolean, yes: string, no: string) => (
    <li className={ok ? 'text-emerald-700' : 'text-rose-700'}>{ok ? `✓ ${yes}` : `✗ ${no}`}</li>
  );
  return (
    <div className="space-y-3" data-testid="croc-mapping-form" data-division={division}>
      <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end">
        <FormField label={linkBranch === null ? 'Crocodial user' : 'Crocodial user (of the selected branch)'} htmlFor={`croc-ext-${connectionId}`}>
          <select id={`croc-ext-${connectionId}`} className={ui.select} value={ext} onChange={e => setExt(e.target.value)}>
            <option value="">{unmapped.length ? 'Choose a Crocodial user…' : 'No unmapped Crocodial users'}</option>
            {unmapped.map(e => <option key={e.externalId} value={e.externalId}>{e.name || 'No name'} · Crocodial id {e.externalId}{e.isActive === false ? ' · inactive' : ''}</option>)}
          </select>
        </FormField>
        <FormField label={`CRM employee (${departmentName} ${fn})`} htmlFor={`croc-profile-${connectionId}`}>
          <select id={`croc-profile-${connectionId}`} className={ui.select} value={profile} onChange={e => setProfile(e.target.value)} disabled={loadingPeople} aria-busy={loadingPeople}>
            <option value="">{loadingPeople ? 'Loading employees…' : 'Choose the CRM employee…'}</option>
            {people.map(x => <option key={x.id} value={x.id}>{x.fullName}{x.email ? ` · ${x.email}` : ''}</option>)}
          </select>
        </FormField>
        <button type="button" className={ui.btn.primary} disabled={busy || !ext || !profile || !p?.eligible || !!check?.externalAlreadyMapped || !!check?.profileAlreadyMapped} onClick={propose}>
          <UserCheck className="w-4 h-4" aria-hidden /> Propose mapping
        </button>
      </div>
      {!unmapped.length ? (
        <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-[#315BEF]"><Users className="h-4 w-4" aria-hidden /></span>
          <p className="min-w-0 text-[13px] text-[#64748B]"><span className="block font-medium text-[#172033]">{linkBranch === null ? 'No unmapped Crocodial users.' : 'No unmapped Crocodial users in this branch.'}</span> Test the connection to refresh the account’s user list.</p>
        </div>
      ) : null}
      {!loadingPeople && !people.length && !error ? <Hint testId="croc-no-employees">No eligible {fn} employees in {departmentName}.</Hint> : null}
      {p ? (
        <div className={`rounded-lg border p-4 text-[13px] ${clean ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/60'}`} data-testid="croc-mapping-check">
          <p className="font-semibold text-[#172033]">Check before proposing</p>
          <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)] text-slate-700">
            <dt className="text-[#64748B]">CRM employee</dt>
            <dd className="min-w-0"><b className="font-medium text-[#172033]">{p.name}</b> · {p.role}{p.salesSubRole ? ` · ${p.salesSubRole}` : ''} · {p.departmentName ?? 'no department'} · {p.teamName ?? 'no team'} ({p.teamDivision ?? '—'})</dd>
            <dt className="text-[#64748B]">Crocodial user</dt>
            <dd className="min-w-0"><b className="font-medium text-[#172033]">{check?.externalEmployee?.name || '—'}</b> (id {check?.externalEmployee?.externalId})</dd>
          </dl>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-medium">
            {tick(p.active, 'Active', 'Not active')}
            {tick(p.inDepartment, 'In this department', 'Not in this department')}
            {tick(p.inFunction, fn, `Not ${fn}`)}
            {check?.externalAlreadyMapped ? tick(false, '', 'This Crocodial user is already mapped.') : null}
            {check?.profileAlreadyMapped ? tick(false, '', 'This employee already has a mapping on this connection.') : null}
          </ul>
          <p className="mt-3 text-[#64748B]">Names are not proof of identity: confirm in Crocodial that this user is this person before approving.</p>
        </div>
      ) : null}
      {error ? <p className="text-[13px] text-rose-700" role="alert">{error}</p> : null}
    </div>
  );
};

export const RESOURCE_LABEL: Record<string, string> = { leads: 'Leads', 'call-logs': 'Call logs', followups: 'Follow-ups', remarks: 'Remarks' };
/** 5. Sync: what was read, when, what is waiting to be mapped. Old data is labelled stale, never shown as current. */
export const SyncPanel: React.FC<{ status: CrocodialSyncStatus | undefined; busy: boolean; onSync: () => void }> = ({ status, busy, onSync }) => {
  if (!status) return null;
  const lastOk = status.resources.map(r => r.lastOkAt).filter(Boolean).sort()[0] ?? null;
  const stale = !lastOk || Date.now() - new Date(lastOk).getTime() > 24 * 3600_000;
  const state = (r: CrocodialSyncStatus['resources'][number]): [string, Tone] =>
    r.lastError ? ['Failed', 'danger'] : r.running ? ['Running', 'info'] : r.inProgress ? ['First read in progress', 'warning'] : ['Up to date', 'success'];
  const th = 'px-4 py-2.5 text-xs font-medium text-[#64748B] whitespace-nowrap';
  return (
    <Step n={5} title="Synchronization" testId="croc-sync"
      hint="Read-only. Sync now reads the whole account and counts only people with an approved mapping."
      action={<button type="button" className={ui.btn.secondary} disabled={busy || !status.syncable} onClick={onSync} title={status.syncable ? undefined : 'Switch the connection and its department on first'}>
        <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {busy ? 'Syncing…' : 'Sync now'}
      </button>}>
      <div className="space-y-4">
        {!status.syncable ? <div className="flex items-start gap-2.5 rounded-lg border border-[#E5EAF1] bg-slate-50 px-4 py-3 text-[13px] text-slate-600"><Power className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden /><span>Not synced: the connection or its department is switched off. Crocodial is not contacted.</span></div> : null}
        {lastOk && stale ? <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>The last complete read is more than 24 hours old: the activity shown is not current.</span></div> : null}
        {status.resources.length ? (
          <div className="overflow-x-auto rounded-lg border border-[#E5EAF1]">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-slate-50 border-b border-[#E5EAF1]"><tr><th className={`${th} w-[30%]`}>Dataset</th><th className={th}>Last complete read</th><th className={`${th} text-right w-24`}>Rows</th><th className={`${th} w-48`}>State</th></tr></thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {status.resources.map(r => {
                  const [label, tone] = state(r);
                  return (
                    <tr key={r.resource} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-[#172033]">{RESOURCE_LABEL[r.resource] ?? r.resource}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-[#64748B]">{when(r.lastOkAt)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-[#172033]">{r.rowsLastRun ?? '—'}{r.skippedLastRun ? <span className="block text-xs text-amber-700">{r.skippedLastRun} unreadable</span> : null}</td>
                      <td className="px-4 py-3">
                        <Badge tone={tone}>{label}</Badge>
                        {r.lastError ? <span className="mt-1 block text-xs text-rose-700">{r.lastError}</span> : r.inProgress && !r.running ? <span className="mt-1 block text-xs text-[#64748B]">Continues on the next run</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Hint>Not synced yet.</Hint>}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-[#E5EAF1] px-4 py-3 text-[13px] text-slate-600">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#64748B]"><Database className="h-3.5 w-3.5" aria-hidden /> Stored from Crocodial</p>
            <p className="tabular-nums">Stored: {status.counts.leads} leads · {status.counts.calls} calls · {status.counts.followups} follow-ups · {status.counts.remarks} remarks
              {status.counts.missing ? ` · ${status.counts.missing} no longer in Crocodial (kept, marked missing)` : ''}</p>
          </div>
          <div className="rounded-lg border border-[#E5EAF1] px-4 py-3 text-[13px] text-slate-600" data-testid="croc-unmatched">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#64748B]"><Users className="h-3.5 w-3.5" aria-hidden /> Not attributed to anyone</p>
            <p className="tabular-nums">No approved mapping: {status.unmatched.calls} calls · {status.unmatched.followups} follow-ups · {status.unmatched.leads} leads.
              These are kept and never counted for any employee.</p>
            {status.unmatchedByUser.length ? (
              <ul className="mt-2 space-y-0.5 border-t border-[#E5EAF1] pt-2 text-xs">
                {status.unmatchedByUser.slice(0, 10).map(u => <li key={u.externalId}>Crocodial user {u.name ? `“${u.name}” ` : ''}(id {u.externalId}{u.name ? '' : ', not in the account’s user list'}): {u.calls} calls</li>)}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
    </Step>
  );
};

/**
 * When an approved mapping starts counting activity. Approval counts from that moment; the Super Admin may move the start back to the first
 * activity stored for that Crocodial user, or to a chosen day, so earlier calls, follow-ups and remarks count for the person. The database
 * refuses a date that overlaps another mapping of the same Crocodial user or person, and audits every change.
 */
export const CountFrom: React.FC<{ mapping: CrocodialMapping; disabled: boolean; onSet: (from: string | null) => void }> = ({ mapping, disabled, onSet }) => {
  const [day, setDay] = useState('');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-slate-600" data-testid="croc-count-from">
      <span>Counting activity from <b className="font-semibold text-[#172033]">{mapping.effectiveFrom ? new Date(mapping.effectiveFrom).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—'}</b></span>
      <span className="text-slate-300" aria-hidden>|</span>
      <button type="button" className={ui.btn.link} disabled={disabled}
        onClick={async () => { if (await confirmAction({
          title: `Count all past activity for ${mapping.profileName}?`,
          description: `All stored activity of Crocodial user “${mapping.externalName}” (from their first record) is counted as ${mapping.profileName}'s. Only do this if nobody else used this Crocodial login.`,
          confirmLabel: 'Count all past activity'
        })) onSet(null); }}>
        Count all past activity
      </button>
      <span className="text-slate-400">or from</span>
      <input type="date" className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[13px] text-[#172033] focus:outline-none focus:ring-2 focus:ring-[#315BEF]/30" value={day} max={today} onChange={e => setDay(e.target.value)} aria-label={`Count ${mapping.profileName}'s activity from`} />
      <button type="button" className={ui.btn.link} disabled={disabled || !day}
        onClick={async () => { if (await confirmAction({ title: `Count ${mapping.profileName}'s activity from ${day}?`, description: 'Crocodial activity from the start of that day is counted as theirs.', confirmLabel: 'Use this date' })) onSet(day); }}>
        Use this date
      </button>
    </div>
  );
};

/**
 * One person's mapping: the CRM employee and the Crocodial user side by side, its status, and its actions. An approved mapping also shows when
 * its activity starts counting and its last successful sync. `withDivision` adds the department + division to the approval's details (MD page).
 */
export const MappingCard: React.FC<{
  m: CrocodialMapping; busy: string | null; withDivision?: boolean; onCountFrom: (from: string | null) => void;
  run: (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => Promise<void>;
}> = ({ m, busy, withDivision, onCountFrom, run }) => {
  const approved = m.status === 'APPROVED';
  return (
    <div className="min-w-0 rounded-lg border border-[#E5EAF1] bg-white" data-testid="croc-mapping">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-semibold text-[#315BEF]" aria-hidden>{initials(m.profileName)}</span>
          <div className="min-w-0">
            <p className="break-words font-medium text-[#172033]">{m.profileName}</p>
            <p className="text-xs text-[#64748B]">{m.departmentName} {divisionLabel(m.division)}{m.roleSnapshot.salesSubRole ? ` · ${m.roleSnapshot.salesSubRole}` : ''}</p>
          </div>
        </div>
        <Link2 className="hidden h-4 w-4 shrink-0 text-slate-300 md:block" aria-label="mapped to" />
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="break-words font-medium text-[#172033]">Crocodial “{m.externalName || '—'}”</p>
          <p className="text-xs text-[#64748B]">id {m.externalEmployeeId}{m.branchExternalId ? ` · branch ${m.branchName ?? ''} (id ${m.branchExternalId})` : ''}</p>
        </div>
        <div className="min-w-0 flex-[1_1_12rem]">
          {approved ? <Badge tone={m.live ? 'success' : 'warning'} title={m.live ? undefined : 'Not in effect: the connection or department is switched off'}>{m.live ? 'Approved · In effect' : 'Approved · Not in effect'}</Badge>
            : <Badge tone="warning">Pending</Badge>}
          <p className="mt-1 text-xs text-[#64748B]">{approved ? `Approved by ${m.approvedByName ?? '—'} on ${when(m.approvedAt)}` : 'Waiting for approval'}</p>
        </div>
        <div className="ml-auto flex shrink-0 gap-2">
          {m.status === 'PENDING' ? <button type="button" className={ui.btn.successSm} disabled={busy !== null}
            onClick={async () => { if (await confirmAction({ title: `Approve this Crocodial mapping?`, description: `${m.profileName}'s Crocodial activity will come from this Crocodial user. Confirm in Crocodial that it really is them.`, details: [`CRM employee: ${m.profileName}`, `Crocodial user: ${m.externalName} (id ${m.externalEmployeeId})`, ...(withDivision ? [`${m.departmentName} ${divisionLabel(m.division)}`] : [])], confirmLabel: 'Approve mapping' })) void run(`a-${m.id}`, () => crocodialApi.approveMapping(m.id), `${m.profileName} approved.`); }}>Approve</button> : null}
          <button type="button" className={ui.btn.dangerSm} disabled={busy !== null}
            onClick={async () => { const reason = await promptInput({ title: m.status === 'PENDING' ? `Withdraw ${m.profileName}'s proposed mapping?` : `End ${m.profileName}'s Crocodial mapping?`, description: 'Activity before now stays theirs. Nothing new is counted for them after this.', label: 'Reason', multiline: true, maxLength: 500, confirmLabel: m.status === 'PENDING' ? 'Withdraw mapping' : 'End mapping', cancelLabel: 'Keep mapping', variant: 'destructive' }); if (reason !== null) void run(`r-${m.id}`, () => crocodialApi.revokeMapping(m.id, reason), 'Mapping ended.'); }}>
            {m.status === 'PENDING' ? 'Withdraw' : 'Revoke'}
          </button>
        </div>
      </div>
      {approved ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-b-lg border-t border-[#E5EAF1] bg-slate-50/70 px-4 py-2.5">
          <CountFrom mapping={m} disabled={busy !== null} onSet={onCountFrom} />
          <span className="text-xs text-[#64748B]" data-testid="croc-mapping-sync">Last successful sync: {m.lastSyncAt ? when(m.lastSyncAt) : 'not yet'}</span>
        </div>
      ) : null}
    </div>
  );
};

/** The message after "Sync now": what each resource read, or why nothing was read. */
export const syncRunText = (r: Awaited<ReturnType<typeof crocodialApi.syncNow>>) => {
  const rs = r.connections[0]?.resources ?? [];
  return rs.length ? `Sync: ${rs.map(x => `${RESOURCE_LABEL[x.resource]} ${x.outcome === 'DONE' ? `${x.rows} rows` : x.outcome === 'PARTIAL' ? 'continues on the next run' : x.outcome.toLowerCase()}`).join(' · ')}.` : (r.connections[0]?.error ?? r.note ?? 'Nothing to sync.');
};
