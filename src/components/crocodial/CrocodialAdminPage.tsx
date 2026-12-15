import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CrocodialConnectionHealth } from './CrocodialConnectionHealth';
import { CrocodialLeadPipeline } from './CrocodialLeadPipeline';
import { CrocodialDemoReadyPanel } from './CrocodialDemoReadyPanel';
import { CrocodialKeyForm } from './CrocodialKeyForm';
import { CrocodialLeadEventsPanel } from './CrocodialLeadEventsPanel';
import { CrocodialAccountOverview } from './CrocodialAccountOverview';
import { CrocodialRemoveConnection } from './CrocodialRemoveConnection';
import { ConnectionMenu, HiddenConnections, useHiddenConnections } from './CrocodialHiddenConnections';
import { BranchLinks, BranchPicker, DIVISION_OPTIONS, NO_BRANCH, defaultBranchKey, divisionLabel, linkName, linksOfBranch } from './CrocodialBranchLinks';
import { AlertTriangle, Building2, CheckCircle2, Database, GitBranch, History, Info, Link2, Pencil, PlugZap, Power, RefreshCw, ShieldCheck, UserCheck, Users, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision, CrocodialMapping, CrocodialMappingCandidate, CrocodialMappingCheck, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, Card, ErrorBanner, Field, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { confirmAction, promptInput } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';
import { Badge, FormField, Hint, Step, Stat, initials, ui, type Tone } from './ui';

/**
 * Super Admin > Crocodial Integration. The read-only connector to Crocodial (a calling CRM), switched on step by step:
 *   1. Rollout: which department + function (Sales or Support) may use it. Nothing is allowed by default; the Super Admin allows each one.
 *   2. Connection: one Crocodial account; its token is a SERVER setting (CROCODIAL_TOKEN_...) - the CRM only stores the setting's name.
 *   3. Department link: the selected Crocodial branch of the account serves a department's Sales or Support (off until switched on).
 *   4. People: each Crocodial user is mapped to ONE CRM employee and approved here. Switching a department on switches nobody on.
 * Every rule is enforced by the database; this page only shows and asks.
 *
 * scope="CEO" (20270307000100): a CEO's Crocodial Integration page. The overview already holds only the connections they manage and the
 * departments they run; the page leaves out what only the MD uses (the rollout, the server credential name, connection health, sync status)
 * and never calls those endpoints. A connection or link the MD switched off says so, and has no "Switch on".
 */
const MD_OFF = 'Switched off by the Managing Director. Ask the Managing Director to switch it back on.';
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const HEALTH: Record<string, [string, Tone]> = {
  UNKNOWN: ['Not tested yet', 'neutral'],
  OK: ['Connected', 'success'],
  NO_CREDENTIAL: ['Token missing (at the last check)', 'warning'],
  AUTH_FAILED: ['Token refused by Crocodial', 'danger'],
  DISABLED_AT_SOURCE: ['Token turned off in Crocodial', 'danger'],
  RATE_LIMITED: ['Crocodial rate limit reached', 'warning'],
  ERROR: ['Error', 'danger'],
  KEY_UNREADABLE: ['Key needs to be entered again', 'warning']
};
const linkBadge = (l: { enabled: boolean; stage: string }) =>
  <Badge tone={l.enabled ? 'success' : 'neutral'}>{l.enabled ? `On · ${l.stage === 'PILOT' ? 'pilot' : 'production'}` : 'Linked, off'}</Badge>;

/**
 * Add / edit a connection. The MD names the server setting that holds the token; a CEO never does (their key is stored by the CRM, see
 * CrocodialKeyForm) and, when connecting, chooses the departments it serves from the ones they run (`departments`, from the overview).
 */
const ConnectionForm: React.FC<{ initial?: CrocodialConnection; isMd: boolean; departments?: { id: string; name: string }[]; onSaved: () => void; onCancel?: () => void }> = ({ initial, isMd, departments = [], onSaved, onCancel }) => {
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
                  <input type="checkbox" className="accent-blue-600" checked={depts.includes(d.id)}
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

const MappingForm: React.FC<{ data: CrocodialAdminOverview; connectionId: string; departmentId: string; departmentName?: string; division?: CrocodialDivision; onSaved: (text: string) => void }> = ({ data, connectionId, departmentId, departmentName = 'Department', division = 'SALES', onSaved }) => {
  const [people, setPeople] = useState<CrocodialMappingCandidate[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [ext, setExt] = useState('');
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
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600"><Users className="h-4 w-4" aria-hidden /></span>
          <p className="min-w-0 text-[13px] text-slate-500"><span className="block font-medium text-slate-900">{linkBranch === null ? 'No unmapped Crocodial users.' : 'No unmapped Crocodial users in this branch.'}</span> Test the connection to refresh the account’s user list.</p>
        </div>
      ) : null}
      {!loadingPeople && !people.length && !error ? <Hint testId="croc-no-employees">No eligible {fn} employees in {departmentName}.</Hint> : null}
      {p ? (
        <div className={`rounded-lg border p-4 text-[13px] ${clean ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/60'}`} data-testid="croc-mapping-check">
          <p className="font-semibold text-slate-900">Check before proposing</p>
          <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)] text-slate-700">
            <dt className="text-slate-500">CRM employee</dt>
            <dd className="min-w-0"><b className="font-medium text-slate-900">{p.name}</b> · {p.role}{p.salesSubRole ? ` · ${p.salesSubRole}` : ''} · {p.departmentName ?? 'no department'} · {p.teamName ?? 'no team'} ({p.teamDivision ?? '—'})</dd>
            <dt className="text-slate-500">Crocodial user</dt>
            <dd className="min-w-0"><b className="font-medium text-slate-900">{check?.externalEmployee?.name || '—'}</b> (id {check?.externalEmployee?.externalId})</dd>
          </dl>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-medium">
            {tick(p.active, 'Active', 'Not active')}
            {tick(p.inDepartment, 'In this department', 'Not in this department')}
            {tick(p.inFunction, fn, `Not ${fn}`)}
            {check?.externalAlreadyMapped ? tick(false, '', 'This Crocodial user is already mapped.') : null}
            {check?.profileAlreadyMapped ? tick(false, '', 'This employee already has a mapping on this connection.') : null}
          </ul>
          <p className="mt-3 text-slate-500">Names are not proof of identity: confirm in Crocodial that this user is this person before approving.</p>
        </div>
      ) : null}
      {error ? <p className="text-[13px] text-rose-700" role="alert">{error}</p> : null}
    </div>
  );
};

const RESOURCE_LABEL: Record<string, string> = { leads: 'Leads', 'call-logs': 'Call logs', followups: 'Follow-ups', remarks: 'Remarks' };
/** 5. Sync: what was read, when, what is waiting to be mapped. Old data is labelled stale, never shown as current. */
const SyncPanel: React.FC<{ status: CrocodialSyncStatus | undefined; busy: boolean; onSync: () => void }> = ({ status, busy, onSync }) => {
  if (!status) return null;
  const lastOk = status.resources.map(r => r.lastOkAt).filter(Boolean).sort()[0] ?? null;
  const stale = !lastOk || Date.now() - new Date(lastOk).getTime() > 24 * 3600_000;
  const state = (r: CrocodialSyncStatus['resources'][number]): [string, Tone] =>
    r.lastError ? ['Failed', 'danger'] : r.running ? ['Running', 'info'] : r.inProgress ? ['First read in progress', 'warning'] : ['Up to date', 'success'];
  const th = 'px-4 py-2.5 text-xs font-medium text-slate-500 whitespace-nowrap';
  return (
    <Step n={5} title="Synchronization" testId="croc-sync"
      hint="Read-only. Sync now reads the whole account and counts only people with an approved mapping."
      action={<button type="button" className={ui.btn.secondary} disabled={busy || !status.syncable} onClick={onSync} title={status.syncable ? undefined : 'Switch the connection and its department on first'}>
        <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {busy ? 'Syncing…' : 'Sync now'}
      </button>}>
      <div className="space-y-4">
        {!status.syncable ? <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-[13px] text-slate-600"><Power className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden /><span>Not synced: the connection or its department is switched off. Crocodial is not contacted.</span></div> : null}
        {lastOk && stale ? <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span>The last complete read is more than 24 hours old: the activity shown is not current.</span></div> : null}
        {status.resources.length ? (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200"><tr><th className={`${th} w-[30%]`}>Dataset</th><th className={th}>Last complete read</th><th className={`${th} text-right w-24`}>Rows</th><th className={`${th} w-48`}>State</th></tr></thead>
              <tbody className="divide-y divide-slate-200">
                {status.resources.map(r => {
                  const [label, tone] = state(r);
                  return (
                    <tr key={r.resource} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-slate-900">{RESOURCE_LABEL[r.resource] ?? r.resource}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500">{when(r.lastOkAt)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-900">{r.rowsLastRun ?? '—'}{r.skippedLastRun ? <span className="block text-xs text-amber-700">{r.skippedLastRun} unreadable</span> : null}</td>
                      <td className="px-4 py-3">
                        <Badge tone={tone}>{label}</Badge>
                        {r.lastError ? <span className="mt-1 block text-xs text-rose-700">{r.lastError}</span> : r.inProgress && !r.running ? <span className="mt-1 block text-xs text-slate-500">Continues on the next run</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Hint>Not synced yet.</Hint>}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 px-4 py-3 text-[13px] text-slate-600">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500"><Database className="h-3.5 w-3.5" aria-hidden /> Stored from Crocodial</p>
            <p className="tabular-nums">Stored: {status.counts.leads} leads · {status.counts.calls} calls · {status.counts.followups} follow-ups · {status.counts.remarks} remarks
              {status.counts.missing ? ` · ${status.counts.missing} no longer in Crocodial (kept, marked missing)` : ''}</p>
          </div>
          <div className="rounded-lg border border-slate-200 px-4 py-3 text-[13px] text-slate-600" data-testid="croc-unmatched">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500"><Users className="h-3.5 w-3.5" aria-hidden /> Not attributed to anyone</p>
            <p className="tabular-nums">No approved mapping: {status.unmatched.calls} calls · {status.unmatched.followups} follow-ups · {status.unmatched.leads} leads.
              These are kept and never counted for any employee.</p>
            {status.unmatchedByUser.length ? (
              <ul className="mt-2 space-y-0.5 border-t border-slate-200 pt-2 text-xs">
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
const CountFrom: React.FC<{ mapping: CrocodialMapping; disabled: boolean; onSet: (from: string | null) => void }> = ({ mapping, disabled, onSet }) => {
  const [day, setDay] = useState('');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-slate-600" data-testid="croc-count-from">
      <span>Counting activity from <b className="font-semibold text-slate-900">{mapping.effectiveFrom ? new Date(mapping.effectiveFrom).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—'}</b></span>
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
      <input type="date" className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30" value={day} max={today} onChange={e => setDay(e.target.value)} aria-label={`Count ${mapping.profileName}'s activity from`} />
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
const MappingCard: React.FC<{
  m: CrocodialMapping; busy: string | null; withDivision?: boolean; onCountFrom: (from: string | null) => void;
  run: (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => Promise<void>;
}> = ({ m, busy, withDivision, onCountFrom, run }) => {
  const approved = m.status === 'APPROVED';
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white" data-testid="croc-mapping">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-semibold text-blue-600" aria-hidden>{initials(m.profileName)}</span>
          <div className="min-w-0">
            <p className="break-words font-medium text-slate-900">{m.profileName}</p>
            <p className="text-xs text-slate-500">{m.departmentName} {divisionLabel(m.division)}{m.roleSnapshot.salesSubRole ? ` · ${m.roleSnapshot.salesSubRole}` : ''}</p>
          </div>
        </div>
        <Link2 className="hidden h-4 w-4 shrink-0 text-slate-300 md:block" aria-label="mapped to" />
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="break-words font-medium text-slate-900">Crocodial “{m.externalName || '—'}”</p>
          <p className="text-xs text-slate-500">id {m.externalEmployeeId}{m.branchExternalId ? ` · branch ${m.branchName ?? ''} (id ${m.branchExternalId})` : ''}</p>
        </div>
        <div className="min-w-0 flex-[1_1_12rem]">
          {approved ? <Badge tone={m.live ? 'success' : 'warning'} title={m.live ? undefined : 'Not in effect: the connection or department is switched off'}>{m.live ? 'Approved · In effect' : 'Approved · Not in effect'}</Badge>
            : <Badge tone="warning">Pending</Badge>}
          <p className="mt-1 text-xs text-slate-500">{approved ? `Approved by ${m.approvedByName ?? '—'} on ${when(m.approvedAt)}` : 'Waiting for approval'}</p>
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
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-b-lg border-t border-slate-200 bg-slate-50/70 px-4 py-2.5">
          <CountFrom mapping={m} disabled={busy !== null} onSet={onCountFrom} />
          <span className="text-xs text-slate-500" data-testid="croc-mapping-sync">Last successful sync: {m.lastSyncAt ? when(m.lastSyncAt) : 'not yet'}</span>
        </div>
      ) : null}
    </div>
  );
};

export const CrocodialAdminPage: React.FC<{ scope?: 'MD' | 'CEO'; userId?: string }> = ({ scope = 'MD', userId = '' }) => {
  const isMd = scope === 'MD';
  // hiding a connection is this person's view only (kept in this browser); it never changes the connection
  const { hidden, restored, hide, unhide } = useHiddenConnections(userId);
  // one setting for both lists: hiding here or in Connection health hides it in both
  const hideConn = (c: CrocodialConnection) => { hide(c.id); setFlash(`${c.name} is hidden from your list. It keeps working; find it under Hidden connections.`); };
  const unhideConn = (c: CrocodialConnection) => { unhide(c.id); setFlash(`${c.name} is back in your list.`); };
  const [data, setData] = useState<CrocodialAdminOverview | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, CrocodialTestResult>>({});
  const [sync, setSync] = useState<CrocodialSyncStatus[]>([]);
  const [reloads, setReloads] = useState(0);
  // a refusal of an action on one connection, shown in that connection's card
  const [cardError, setCardError] = useState<{ id: string; text: string } | null>(null);
  // the department whose people are mapped, per connection (a connection may serve several)
  const [mapDept, setMapDept] = useState<Record<string, string>>({});
  // the Crocodial branch each connection is looking at (sections 3 to 5), and the department / division whose people are mapped for it.
  // Both are only a view: choosing never writes. Keyed by connection + branch, so a new branch starts from its own defaults (no stale selection).
  const [branchSel, setBranchSel] = useState<Record<string, string>>({});
  const [mapSel, setMapSel] = useState<Record<string, { dept?: string; division?: CrocodialDivision }>>({});
  const [allBranches, setAllBranches] = useState<Record<string, boolean>>({});
  // the rollout form: which department + division to allow
  const [roDept, setRoDept] = useState('');
  const [roDiv, setRoDiv] = useState<CrocodialDivision>('SALES');
  const load = useCallback(() => {
    crocodialApi.overview().then(d => { setData(d); setError(''); }).catch(e => setError(errText(e)));
    // sync status is the MD's (a CEO is refused it): not asked for on a CEO's page
    if (isMd) crocodialApi.syncStatus().then(setSync).catch(() => setSync([]));
    setReloads(n => n + 1);
  }, [isMd]);
  useEffect(load, [load]);
  const run = async (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => {
    setBusy(key);
    setFlash('');
    setCardError(null);
    try {
      await fn();
      if (text) setFlash(text);
      load();
    } catch (e) { if (at) setCardError({ id: at, text: errText(e) }); else setError(errText(e)); } finally { setBusy(null); }
  };
  // the departments a connection may serve: the MD's allowed rollout; a CEO's own departments (from the overview)
  const allowed = useMemo(() => (isMd
    ? (data?.rollout ?? []).filter(r => r.allowed).map(r => ({ departmentId: r.departmentId, departmentName: r.departmentName }))
    : (data?.departments ?? []).map(d => ({ departmentId: d.id, departmentName: d.name }))), [data, isMd]);

  if (error && !data) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <Spinner />;
  const card = 'rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)] min-w-0';
  const mappingProps = { busy, run };
  return (
    <div className="space-y-6 text-slate-900" data-testid="crocodial-admin">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-7 tracking-tight text-slate-900">Crocodial Integration</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-500">{isMd ? 'Read-only calling activity from Crocodial. Only the departments you allow, and only the employees you approve here, are used.'
            : 'Read-only calling activity from Crocodial for the Sales departments you run. Only the employees you approve here are counted.'}</p>
        </div>
        <button type="button" className={ui.btn.secondary} onClick={load}><RefreshCw className="w-4 h-4" aria-hidden /> Refresh</button>
      </div>
      {flash ? <p className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800" role="status"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0">{flash}</span></p> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {isMd ? <CrocodialConnectionHealth reloadKey={reloads} hidden={hidden} restored={restored} onHide={hideConn} onUnhide={unhideConn} /> : null}

      {isMd ? (
        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-5 pb-4 sm:px-6">
            <div className="flex min-w-0 gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><ShieldCheck className="h-[18px] w-[18px]" aria-hidden /></span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-6">1. Rollout</h2>
                <p className="mt-0.5 text-[13px] text-slate-500">Only these departments and divisions may use Crocodial. Every other one is <b className="font-medium text-slate-700">not configured</b> and is never contacted. Allowing one only gives permission: nothing is linked or switched on by it.</p>
              </div>
            </div>
          </div>
          <div className="space-y-4 px-4 pb-6 sm:px-6">
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 text-sm" data-testid="croc-rollout">
              {data.rollout.map(r => (
                <li key={`${r.departmentId}-${r.division}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0 font-medium">{r.departmentName} · {divisionLabel(r.division)} {r.note ? <span className="text-[13px] font-normal text-slate-500">({r.note})</span> : null}</span>
                  <span className="flex items-center gap-3">
                    <Badge tone={r.allowed ? 'success' : 'neutral'}>{r.allowed ? 'Allowed' : 'Paused'}</Badge>
                    <button type="button" className={r.allowed ? ui.btn.dangerSm : ui.btn.secondarySm} disabled={busy !== null}
                      onClick={async () => { if (!r.allowed || await confirmAction({ title: `Pause Crocodial for ${r.departmentName} ${divisionLabel(r.division)}?`, description: `Its ${divisionLabel(r.division)} link is switched off and nobody's Crocodial data is shown or synced for it. Other divisions and branches are not touched. Nothing is deleted; you can allow it again.`, confirmLabel: 'Pause Crocodial', cancelLabel: 'Keep running', variant: 'destructive' })) void run(`ro-${r.departmentId}-${r.division}`, () => crocodialApi.setRollout({ departmentId: r.departmentId, division: r.division, allowed: !r.allowed })); }}>
                      {r.allowed ? 'Pause' : 'Allow again'}
                    </button>
                  </span>
                </li>
              ))}
              {!data.rollout.length ? <li className="px-4 py-3 text-[13px] text-slate-500">Nothing is allowed yet.</li> : null}
            </ul>
            <div className={`${ui.panel} grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-end`} data-testid="croc-rollout-form">
              <FormField label="CRM department" htmlFor="croc-ro-dept">
                <select id="croc-ro-dept" className={ui.select} value={roDept} onChange={e => setRoDept(e.target.value)}>
                  <option value="">Choose the department…</option>
                  {(data.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </FormField>
              <FormField label="Division" htmlFor="croc-ro-div">
                <select id="croc-ro-div" className={ui.select} value={roDiv} onChange={e => setRoDiv(e.target.value as CrocodialDivision)}>
                  {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </FormField>
              {(() => {
                const row = data.rollout.find(r => r.departmentId === roDept && r.division === roDiv);
                return <button type="button" className={ui.btn.primary} disabled={busy !== null || !roDept || !!row?.allowed}
                  onClick={() => void run(`ro-add`, () => crocodialApi.setRollout({ departmentId: roDept, division: roDiv, allowed: true }), `${(data.departments ?? []).find(d => d.id === roDept)?.name ?? 'The department'} ${divisionLabel(roDiv)} is allowed. Link a branch to it below; nothing is switched on yet.`)}>
                  {row?.allowed ? 'Already allowed' : row ? 'Allow again' : 'Allow Crocodial'}
                </button>;
              })()}
            </div>
          </div>
        </section>
      ) : null}

      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold leading-6"><PlugZap className="h-[18px] w-[18px] text-slate-500" aria-hidden /> {isMd ? '2. Connections' : 'Connections'}</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">{isMd ? 'Each Crocodial account, the departments it serves, its people and its sync.' : 'Your Crocodial accounts, the departments they serve and their people.'}</p>
          </div>
          {!adding ? <button type="button" className={ui.btn.secondary} onClick={() => setAdding(true)}>{isMd ? 'Add connection' : 'Connect Crocodial'}</button> : null}
        </div>
        {adding ? <div className={`${card} p-4 sm:p-6`}><ConnectionForm isMd={isMd} departments={(data.departments ?? []).map(d => ({ id: d.id, name: d.name }))}
          onSaved={() => { setAdding(false); setFlash(isMd ? 'Connection added (switched off). Test it next.' : 'Connection added (switched off). Save its Crocodial key next.'); load(); }} onCancel={() => setAdding(false)} /></div> : null}
        {data.connections.length > 0 && !adding && data.connections.every(c => hidden.includes(c.id)) ? (
          <div className={`${card} px-6 py-6 text-center text-[13px] text-slate-500`} data-testid="croc-all-hidden">Every connection is hidden from your list. Unhide one below to see it here.</div>
        ) : null}
        {!data.connections.length && !adding ? (
          <div className={`${card} flex flex-col items-center gap-2 px-6 py-10 text-center`}>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-600"><PlugZap className="h-5 w-5" aria-hidden /></span>
            <p className="text-[13px] text-slate-500">{isMd ? 'No connection yet.' : 'No connection yet. Use “Connect Crocodial” to connect a department you run.'}</p>
          </div>
        ) : null}
        {(() => {
        // one connection's card: in the list, or in place of its Hidden connections entry right after Unhide (kept indented as before)
        const connectionCard = (c: CrocodialConnection) => {
          const [hl, tone] = HEALTH[c.health] ?? HEALTH.ERROR;
          const t = tests[c.id];
          const links = data.departmentLinks.filter(l => l.connectionId === c.id);
          const branches = data.externalBranches.filter(b => b.connectionId === c.id && !b.missingSince);
          // only the MD switches on what the MD switched off
          const mdOff = !!c.mdDisabledAt;
          // the CEO's page keeps its per-department Sales list; the Super Admin works from the selected Crocodial branch
          const salesLinks = links.filter(l => l.division === 'SALES');
          const mapLink = salesLinks.find(l => l.departmentId === mapDept[c.id]) ?? salesLinks[0];
          const branchOpts = branches.map(b => ({ externalId: b.externalId, name: b.name }));
          const picked = branchSel[c.id];
          const sel = !isMd ? '' : picked !== undefined && (picked === NO_BRANCH || branchOpts.some(b => String(b.externalId) === picked)) ? picked : defaultBranchKey(branchOpts, links);
          const branchLabel = sel === NO_BRANCH ? 'not tied to a branch' : sel ? `${branchOpts.find(b => String(b.externalId) === sel)?.name ?? 'Branch'} (id ${sel})` : '';
          const branchLinks = isMd ? linksOfBranch(links, sel) : [];
          const mapKey = `${c.id}|${sel}`;
          const mapPick = mapSel[mapKey] ?? {};
          const mapDepts = branchLinks.filter((l, i, a) => a.findIndex(x => x.departmentId === l.departmentId) === i);
          const mapDeptId = branchLinks.some(l => l.departmentId === mapPick.dept) ? (mapPick.dept as string) : branchLinks[0]?.departmentId ?? '';
          const deptLinks = branchLinks.filter(l => l.departmentId === mapDeptId);
          const mapDivision: CrocodialDivision = mapPick.division ?? (deptLinks.some(l => l.division === 'SALES') ? 'SALES' : deptLinks[0]?.division ?? 'SALES');
          const mapLinkMd = deptLinks.find(l => l.division === mapDivision);
          const everyBranch = !!allBranches[c.id] || !isMd || sel === '';
          const connMappings = data.mappings.filter(m => m.connectionId === c.id && m.status !== 'REVOKED');
          const inBranch = (m: CrocodialMapping) => (sel === NO_BRANCH ? m.branchExternalId == null : m.branchExternalId === Number(sel));
          const shownMappings = everyBranch ? connMappings : connMappings.filter(inBranch);
          const hiddenMappings = connMappings.length - connMappings.filter(inBranch).length;
          const branchUsers = sel && sel !== NO_BRANCH ? data.externalEmployees.filter(e => e.connectionId === c.id && !e.missingSince && e.branchIds.includes(Number(sel))) : [];
          const branchSync = connMappings.filter(m => m.status === 'APPROVED' && m.lastSyncAt && inBranch(m)).map(m => m.lastSyncAt as string).sort().pop() ?? null;
          const accountUsers = data.externalEmployees.filter(e => e.connectionId === c.id && !e.missingSince);
          const notLive = shownMappings.some(m => m.status === 'APPROVED' && !m.live);
          const setFrom = (m: CrocodialMapping) => (from: string | null) => void run(`f-${m.id}`, () => crocodialApi.countMappingFrom(m.id, from),
            from ? `${m.profileName}'s activity now counts from ${from}.` : `${m.profileName}'s past activity now counts.`);
          const notLiveCallout = notLive ? (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span><b className="font-semibold">Approved mappings are not in effect yet.</b> The connection or its department link is switched off, so nothing is counted for them until both are on.</span>
            </div>
          ) : null;
          return (
            <article key={c.id} className={`${card} overflow-hidden`} data-testid="croc-connection">
              {editing === c.id ? <div className="p-4 sm:p-6"><ConnectionForm initial={c} isMd={isMd} onSaved={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} /></div> : (
                <div className="flex flex-wrap items-start gap-4 px-4 py-5 sm:px-6">
                  <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 sm:grid"><PlugZap className="h-5 w-5" aria-hidden /></span>
                  <div className="min-w-0 flex-1 basis-64 break-words">
                    <h3 className="text-base font-semibold leading-6 text-slate-900">{c.name} {c.externalAccountLabel ? <span className="font-normal text-slate-500">· {c.externalAccountLabel}</span> : null}</h3>
                    {isMd && c.credentialRef ? <p className="mt-1 text-xs text-slate-500"><span className="font-mono break-all">{c.credentialRef}</span> {c.credentialConfigured ? <span className="text-emerald-700">(set on this server)</span> : <span className="text-amber-700">(not set on this server: see Connection health)</span>}</p> : null}
                    {isMd ? (
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] text-slate-500">
                        <p data-testid="croc-managed-by">Managed by: {c.managedBy?.length ? c.managedBy.map(m => m.name).join(', ') : 'Managing Director only'}</p>
                        <p data-testid="croc-key-source">Key: {c.keySource === 'DATABASE' ? `Stored (•••• ${c.keyLast4 ?? '????'})` : (c.keySource === 'SERVER_SETTING' || (!c.keySource && c.credentialRef)) ? 'Server setting' : 'No key'}</p>
                      </div>
                    ) : null}
                    {mdOff && !isMd ? <p className="mt-1 text-[13px] text-amber-800" role="status">{MD_OFF}</p> : null}
                    {mdOff && isMd && !c.enabled ? <p className="mt-1 text-[13px] text-slate-500">Switched off by you. A CEO cannot switch it back on.</p> : null}
                    <p className="mt-1 text-xs text-slate-500">Last test / sync: {when(c.lastAttemptAt)} · last success: {when(c.lastSuccessAt)}{c.timezone ? ` · ${c.timezone}` : ''}</p>
                    {c.lastError ? <p className="mt-1 text-[13px] text-rose-700">{c.health === 'NO_CREDENTIAL' && c.credentialConfigured ? `Recorded ${when(c.lastAttemptAt)} (this server has the token now; Test connection clears it): ` : ''}{c.lastError}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={tone}>{hl}</Badge>
                    <Badge tone={c.enabled ? 'success' : 'neutral'}>{c.enabled ? 'On' : 'Off'}</Badge>
                    <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:block" aria-hidden />
                    <button type="button" className={ui.btn.secondarySm} disabled={busy !== null} data-testid="croc-test"
                      onClick={() => void run(`t-${c.id}`, async () => { const r = await crocodialApi.testConnection(c.id); setTests(x => ({ ...x, [c.id]: r })); })}>
                      {busy === `t-${c.id}` ? 'Testing…' : 'Test connection'}
                    </button>
                    {isMd || c.enabled || !mdOff ? <button type="button" className={ui.btn.secondarySm} disabled={busy !== null}
                      onClick={() => void run(`e-${c.id}`, () => crocodialApi.saveConnection(isMd
                        ? { id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, credentialRef: c.credentialRef ?? undefined, enabled: !c.enabled }
                        : { id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, enabled: !c.enabled }), undefined, c.id)}>
                      <Power className="h-3.5 w-3.5" aria-hidden />{c.enabled ? 'Switch off' : 'Switch on'}
                    </button> : null}
                    <button type="button" className={ui.btn.ghostSm} onClick={() => setEditing(c.id)}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</button>
                    <ConnectionMenu connection={c} onHide={() => hideConn(c)} />
                  </div>
                </div>
              )}
              {isMd ? (
                <div className="grid grid-cols-2 gap-px border-t border-slate-200 bg-slate-200 lg:grid-cols-4 [&>*]:bg-white">
                  <Stat label="Crocodial users" value={accountUsers.length} sub={`· ${accountUsers.filter(e => e.mappingStatus === 'APPROVED').length} mapped`} />
                  <Stat label="Branches" value={branches.length} />
                  <Stat label="Departments linked" value={links.length} sub={`· ${links.filter(l => l.enabled).length} on`} />
                  <Stat label="Last success" icon={c.lastSuccessAt ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden /> : null}
                    value={<span className="text-[15px]">{c.lastSuccessAt ? new Date(c.lastSuccessAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Not yet'}</span>} />
                </div>
              ) : null}
              {cardError?.id === c.id || t ? (
                <div className="space-y-2 px-4 pb-4 sm:px-6">
                  {cardError?.id === c.id ? <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700" role="alert"><XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{cardError.text}</p> : null}
                  {t ? <p className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-[13px] ${t.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`} role="status" data-testid="croc-test-result">{t.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />} {t.message}</p> : null}
                </div>
              ) : null}
              <div className="space-y-5 border-t border-slate-200 px-4 py-5 sm:px-6">
                <CrocodialKeyForm connectionId={c.id} keySource={c.keySource ?? (c.credentialRef ? 'SERVER_SETTING' : 'NONE')} keyLast4={c.keyLast4} health={c.health}
                  onSaved={text => { if (text) setFlash(text); load(); }} />
                <CrocodialLeadEventsPanel connectionId={c.id} />
                {isMd ? <CrocodialAccountOverview connectionId={c.id} /> : null}
                {isMd ? <CrocodialRemoveConnection connection={c} onRemoved={text => { setFlash(text); load(); }} /> : null}
              </div>

              {isMd ? (<>
              <div className="space-y-3 border-t border-slate-200 bg-slate-50/70 px-4 py-5 sm:px-6">
                <p className="flex items-center gap-2 text-[13px] font-medium text-slate-700"><GitBranch className="h-4 w-4 text-slate-500" aria-hidden /> Working on a Crocodial branch</p>
                <BranchPicker connectionId={c.id} branches={branchOpts} links={links} value={sel}
                  onChange={v => setBranchSel(x => ({ ...x, [c.id]: v }))} />
                {sel ? (
                  <p className="text-[13px] text-slate-600" data-testid="croc-branch-sync">
                    {sel === NO_BRANCH ? 'Links not tied to a branch' : <>Branch <b className="font-semibold text-slate-900">{branchLabel}</b>: {branchUsers.length} users · {branchUsers.filter(e => e.mappingStatus === 'APPROVED').length} mapped · {branchUsers.filter(e => e.mappingStatus === 'PENDING').length} waiting for approval</>}
                    {branchLinks.length ? ` · ${branchLinks.map(l => `${linkName(l)} ${l.enabled ? 'on' : 'off'}`).join(', ')}` : ' · no department mapped'}.
                    {' '}Last successful sync of its mapped people: {branchSync ? when(branchSync) : 'not yet'}.
                    {!c.enabled ? ' This connection is switched off: nothing is synced until you switch it on.' : ''}
                    <span className="mt-1 block text-xs text-slate-500">Choosing a branch never starts a sync and changes nothing; it only selects what steps 3 to 5 show.</span>
                  </p>
                ) : null}
              </div>

              <BranchLinks data={data} connection={c} sel={sel} busy={busy} mdOffText={MD_OFF} run={run} />

              <Step n={4} title="Employee mapping" testId="croc-people" branch={sel}
                hint={<>Each Crocodial user is mapped to one CRM employee and approved here.{branchLabel ? <> Branch {branchLabel}.</> : null}</>}
                action={sel !== '' && hiddenMappings > 0 ? (
                  <label className="flex items-center gap-2 text-[13px] text-slate-600">
                    <input type="checkbox" className="h-4 w-4 rounded accent-blue-600" checked={everyBranch} onChange={e => setAllBranches(x => ({ ...x, [c.id]: e.target.checked }))} />
                    Show people of every branch ({hiddenMappings} in other branches are hidden)
                  </label>
                ) : null}>
                {notLiveCallout}
                <div className="space-y-3">
                  {shownMappings.map(m => <MappingCard key={m.id} m={m} {...mappingProps} withDivision onCountFrom={setFrom(m)} />)}
                  {!shownMappings.length ? (
                    <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-4 py-4 text-[13px] text-slate-500">
                      <Users className="h-4 w-4 shrink-0" aria-hidden />No people are mapped {branchLabel && !everyBranch ? 'in this branch' : 'on this connection'} yet.
                    </div>
                  ) : null}
                </div>
                <div className={`${ui.panel} mt-5 space-y-3`}>
                  <p className="text-[13px] font-semibold text-slate-900">Propose a new mapping</p>
                  {branchLinks.length ? (
                    <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-3">
                      {mapDepts.length > 1 ? (
                        <FormField label="Map people of" htmlFor={`croc-map-dept-${c.id}`}>
                          <select id={`croc-map-dept-${c.id}`} className={ui.select} value={mapDeptId} onChange={e => setMapSel(x => ({ ...x, [mapKey]: { dept: e.target.value } }))}>
                            {mapDepts.map(d => <option key={d.departmentId} value={d.departmentId}>{d.departmentName}</option>)}
                          </select>
                        </FormField>
                      ) : null}
                      <FormField label="Division" htmlFor={`croc-map-div-${c.id}`}>
                        <select id={`croc-map-div-${c.id}`} className={ui.select} value={mapDivision} data-testid="croc-map-division"
                          onChange={e => setMapSel(x => ({ ...x, [mapKey]: { dept: mapDeptId, division: e.target.value as CrocodialDivision } }))}>
                          {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}{deptLinks.some(l => l.division === d.value) ? '' : ' (not linked to this branch)'}</option>)}
                        </select>
                      </FormField>
                    </div>
                  ) : null}
                  {mapLinkMd ? <MappingForm key={`${c.id}|${sel}|${mapLinkMd.id}`} data={data} connectionId={c.id} departmentId={mapLinkMd.departmentId} departmentName={mapLinkMd.departmentName} division={mapLinkMd.division}
                      onSaved={text => { setFlash(text); load(); }} />
                    : <Hint testId="croc-map-blocked" icon={<Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />}>{branchLinks.length
                      ? `${divisionLabel(mapDivision)} is not linked to this branch for ${mapDepts.find(d => d.departmentId === mapDeptId)?.departmentName ?? 'this department'}. Link it in section 3 first.`
                      : 'No CRM department is mapped to this branch. Map the branch to a department and division in section 3 first; people are mapped within it.'}</Hint>}
                </div>
              </Step>

              </>) : (<>
              <Step title="Departments this connection serves" hint="Each Sales department you run, linked to this Crocodial account and switched on separately.">
                <div className="space-y-2">
                {allowed.map(r => {
                  const l = links.find(x => x.departmentId === r.departmentId && x.division === 'SALES');
                  const linkMdOff = !!l?.mdDisabledAt;
                  return (
                    <div key={r.departmentId} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 px-4 py-3 text-sm" data-testid="croc-link">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><Building2 className="h-4 w-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1 basis-48">
                        <span className="flex flex-wrap items-center gap-2 font-medium">{r.departmentName} · Sales {l ? linkBadge(l) : <Badge tone="neutral">Not linked</Badge>}</span>
                        {linkMdOff && !l?.enabled && !isMd ? <span className="mt-0.5 block text-[13px] text-amber-800">{MD_OFF}</span> : null}
                        {linkMdOff && !l?.enabled && isMd ? <span className="mt-0.5 block text-[13px] text-slate-500">Switched off by you</span> : null}
                      </span>
                      {l && branches.length > 0 ? (
                        <label className="flex items-center gap-2 text-[13px] text-slate-600">Crocodial branch
                          <select className={`${ui.select} w-auto`} aria-label={`Crocodial branch of ${r.departmentName} Sales`} value={l.branchExternalId ?? ''} disabled={busy !== null}
                            onChange={e => { const v = e.target.value ? Number(e.target.value) : null; void run(`b-${l.id}`, async () => {
                              const res = await crocodialApi.setDepartmentLinkBranch(l.id, v);
                              const outside = res.mappedOutsideBranch.length ? ` Check ${res.mappedOutsideBranch.map(x => x.externalName ?? 'a mapping').join(', ')}: mapped from another branch.` : '';
                              setFlash(`${r.departmentName} Sales now serves ${v === null ? 'every branch' : `the branch ${branches.find(b => b.externalId === v)?.name ?? v}`}.${outside}`);
                            }, undefined, c.id); }}>
                            <option value="">Every branch</option>
                            {branches.map(b => <option key={b.externalId} value={b.externalId}>{b.name || 'Branch'} (id {b.externalId})</option>)}
                          </select>
                        </label>
                      ) : null}
                      {isMd || !linkMdOff || l?.enabled ? <button type="button" className={l ? ui.btn.secondarySm : ui.btn.primary.replace('h-9 px-3.5 text-[13px]', 'h-8 px-3 text-xs')} disabled={busy !== null}
                        onClick={() => void run(`l-${c.id}-${r.departmentId}`, () => crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: r.departmentId, division: 'SALES', enabled: l ? !l.enabled : false, stage: l?.stage ?? 'PILOT' }), undefined, c.id)}>
                        {!l ? 'Link (stays off)' : l.enabled ? 'Switch off' : 'Switch on'}
                      </button> : null}
                    </div>
                  );
                })}
                </div>
              </Step>

              <Step title="People" hint="Each Crocodial user is mapped to one CRM employee and approved here. Only approved mappings are counted.">
                {notLiveCallout}
                <div className="space-y-3">
                  {connMappings.map(m => <MappingCard key={m.id} m={m} {...mappingProps} onCountFrom={setFrom(m)} />)}
                </div>
                <div className={`${ui.panel} mt-5 space-y-3`}>
                  <p className="text-[13px] font-semibold text-slate-900">Propose a new mapping</p>
                  {salesLinks.length > 1 ? (
                    <FormField label="Map people of" htmlFor={`croc-map-dept-${c.id}`} className="md:max-w-sm">
                      <select id={`croc-map-dept-${c.id}`} className={ui.select} value={mapLink.departmentId} onChange={e => setMapDept(x => ({ ...x, [c.id]: e.target.value }))}>
                        {salesLinks.map(l => <option key={l.departmentId} value={l.departmentId}>{l.departmentName} Sales</option>)}
                      </select>
                    </FormField>
                  ) : null}
                  {mapLink ? <MappingForm key={mapLink.departmentId} data={data} connectionId={c.id} departmentId={mapLink.departmentId} departmentName={mapLink.departmentName} division="SALES" onSaved={text => { setFlash(text); load(); }} />
                    : <Hint icon={<Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />}>Link a department first; people are mapped within it.</Hint>}
                </div>
              </Step>

              </>)}

              <SyncPanel status={sync.find(s => s.connectionId === c.id)} busy={busy === `s-${c.id}`}
                onSync={() => void run(`s-${c.id}`, async () => {
                  const r = await crocodialApi.syncNow(c.id);
                  const rs = r.connections[0]?.resources ?? [];
                  setFlash(rs.length ? `Sync: ${rs.map(x => `${RESOURCE_LABEL[x.resource]} ${x.outcome === 'DONE' ? `${x.rows} rows` : x.outcome === 'PARTIAL' ? 'continues on the next run' : x.outcome.toLowerCase()}`).join(' · ')}.` : (r.connections[0]?.error ?? r.note ?? 'Nothing to sync.'));
                })} />
              <div className="border-t border-slate-200 px-4 py-5 sm:px-6 empty:hidden"><CrocodialLeadPipeline connectionId={c.id} /></div>
              <div className="border-t border-slate-200 px-4 py-5 sm:px-6"><CrocodialDemoReadyPanel connectionId={c.id} /></div>
            </article>
          );
        };
        return <>
          {data.connections.filter(c => !hidden.includes(c.id) && !restored.includes(c.id)).map(connectionCard)}
          <HiddenConnections connections={data.connections.filter(c => hidden.includes(c.id) || restored.includes(c.id))} hidden={hidden} renderRestored={connectionCard}
            onUnhide={id => { const c = data.connections.find(x => x.id === id); if (c) unhideConn(c); }} />
        </>;
        })()}
      </div>

      <section className={card}>
        <div className="flex items-center gap-2 px-4 pt-5 pb-3 sm:px-6">
          <History className="h-[18px] w-[18px] text-slate-500" aria-hidden />
          <h2 className="text-base font-semibold leading-6">History</h2>
        </div>
        <div className="px-4 pb-5 sm:px-6">
          {!data.audit.length ? <p className="text-[13px] text-slate-500">No changes yet.</p> : (
            <Paged items={data.audit} noun="changes">{rows => (
            <ul className="divide-y divide-slate-200 text-[13px]" data-testid="croc-audit">
              {rows.map((a, i) => <li key={i} className="flex flex-wrap gap-x-2 py-2.5"><span className="w-40 shrink-0 tabular-nums text-slate-500">{when(a.at)}</span><span className="min-w-0">{a.action === 'CROCODIAL_MAPPING_COUNT_FROM_SET' ? 'activity start date changed' : a.action.replace(/^CROCODIAL_/, '').replace(/_/g, ' ').toLowerCase()} · {a.actorName ?? 'system'}</span></li>)}
            </ul>
            )}</Paged>
          )}
        </div>
      </section>
    </div>
  );
};

export default CrocodialAdminPage;
