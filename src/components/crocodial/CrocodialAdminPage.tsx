import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CrocodialConnectionHealth } from './CrocodialConnectionHealth';
import { CrocodialLeadPipeline } from './CrocodialLeadPipeline';
import { CrocodialKeyForm } from './CrocodialKeyForm';
import { CrocodialAccountOverview } from './CrocodialAccountOverview';
import { BranchLinks, BranchPicker, DIVISION_OPTIONS, NO_BRANCH, defaultBranchKey, divisionLabel, linkName, linksOfBranch } from './CrocodialBranchLinks';
import { CheckCircle2, PlugZap, RefreshCw, ShieldCheck, UserCheck, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision, CrocodialMapping, CrocodialMappingCandidate, CrocodialMappingCheck, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, Card, ErrorBanner, Field, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { confirmAction, promptInput } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';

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
const HEALTH: Record<string, [string, string]> = {
  UNKNOWN: ['Not tested yet', 'bg-slate-100 text-slate-700'],
  OK: ['Connected', 'bg-emerald-50 text-emerald-800'],
  NO_CREDENTIAL: ['Token missing (at the last check)', 'bg-amber-50 text-amber-800'],
  AUTH_FAILED: ['Token refused by Crocodial', 'bg-rose-50 text-rose-800'],
  DISABLED_AT_SOURCE: ['Token turned off in Crocodial', 'bg-rose-50 text-rose-800'],
  RATE_LIMITED: ['Crocodial rate limit reached', 'bg-amber-50 text-amber-800'],
  ERROR: ['Error', 'bg-rose-50 text-rose-800'],
  KEY_UNREADABLE: ['Key needs to be entered again', 'bg-amber-50 text-amber-800']
};
const Pill: React.FC<{ tone: string; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${tone}`}>{children}</span>
);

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
  return (
    <div className="space-y-3" data-testid="croc-mapping-form" data-division={division}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={linkBranch === null ? 'Crocodial user' : 'Crocodial user (of the selected branch)'} htmlFor={`croc-ext-${connectionId}`}>
          <select id={`croc-ext-${connectionId}`} className={`${selectCls} w-full`} value={ext} onChange={e => setExt(e.target.value)}>
            <option value="">Choose a Crocodial user…</option>
            {unmapped.map(e => <option key={e.externalId} value={e.externalId}>{e.name || 'No name'} · Crocodial id {e.externalId}{e.isActive === false ? ' · inactive' : ''}</option>)}
          </select>
        </Field>
        <Field label={`CRM employee (${departmentName} ${fn})`} htmlFor={`croc-profile-${connectionId}`}>
          <select id={`croc-profile-${connectionId}`} className={`${selectCls} w-full`} value={profile} onChange={e => setProfile(e.target.value)} disabled={loadingPeople} aria-busy={loadingPeople}>
            <option value="">{loadingPeople ? 'Loading employees…' : 'Choose the CRM employee…'}</option>
            {people.map(x => <option key={x.id} value={x.id}>{x.fullName}{x.email ? ` · ${x.email}` : ''}</option>)}
          </select>
        </Field>
      </div>
      {!unmapped.length ? <p className="text-xs text-slate-500">{linkBranch === null ? 'No unmapped Crocodial users.' : 'No unmapped Crocodial users in this branch.'} Test the connection to refresh the account’s user list.</p> : null}
      {!loadingPeople && !people.length && !error ? <p className="text-xs text-slate-500" data-testid="croc-no-employees">No eligible {fn} employees in {departmentName}.</p> : null}
      {p ? (
        <div className={`rounded-xl border p-3 text-xs ${p.eligible && !check?.externalAlreadyMapped && !check?.profileAlreadyMapped ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/60'}`} data-testid="croc-mapping-check">
          <p className="font-semibold text-slate-800">Check before proposing</p>
          <ul className="mt-1 space-y-0.5 text-slate-700">
            <li>CRM employee: <b>{p.name}</b> · {p.role}{p.salesSubRole ? ` · ${p.salesSubRole}` : ''} · {p.departmentName ?? 'no department'} · {p.teamName ?? 'no team'} ({p.teamDivision ?? '—'})</li>
            <li>Crocodial user: <b>{check?.externalEmployee?.name || '—'}</b> (id {check?.externalEmployee?.externalId})</li>
            <li>{p.active ? '✓ Active' : '✗ Not active'} · {p.inDepartment ? '✓ In this department' : '✗ Not in this department'} · {p.inFunction ? `✓ ${fn}` : `✗ Not ${fn}`}</li>
            {check?.externalAlreadyMapped ? <li>✗ This Crocodial user is already mapped.</li> : null}
            {check?.profileAlreadyMapped ? <li>✗ This employee already has a mapping on this connection.</li> : null}
          </ul>
          <p className="mt-1 text-slate-500">Names are not proof of identity: confirm in Crocodial that this user is this person before approving.</p>
        </div>
      ) : null}
      {error ? <p className="text-xs text-rose-700" role="alert">{error}</p> : null}
      <button type="button" className={btn.primary} disabled={busy || !ext || !profile || !p?.eligible || !!check?.externalAlreadyMapped || !!check?.profileAlreadyMapped} onClick={propose}>
        <UserCheck className="w-3.5 h-3.5" aria-hidden /> Propose mapping
      </button>
    </div>
  );
};

const RESOURCE_LABEL: Record<string, string> = { leads: 'Leads', 'call-logs': 'Call logs', followups: 'Follow-ups', remarks: 'Remarks' };
/** 5. Sync: what was read, when, what is waiting to be mapped. Old data is labelled stale, never shown as current. */
const SyncPanel: React.FC<{ status: CrocodialSyncStatus | undefined; busy: boolean; onSync: () => void }> = ({ status, busy, onSync }) => {
  if (!status) return null;
  const lastOk = status.resources.map(r => r.lastOkAt).filter(Boolean).sort()[0] ?? null;
  const stale = !lastOk || Date.now() - new Date(lastOk).getTime() > 24 * 3600_000;
  return (
    <div className="space-y-2" data-testid="croc-sync">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-700">5. Sync (read-only)</p>
        <button type="button" className={btn.secondary} disabled={busy || !status.syncable} onClick={onSync} title={status.syncable ? undefined : 'Switch the connection and its department on first'}>
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {busy ? 'Syncing…' : 'Sync now'}
        </button>
      </div>
      {!status.syncable ? <p className="text-xs text-slate-500">Not synced: the connection or its department is switched off. Crocodial is not contacted.</p> : null}
      {status.resources.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] uppercase text-slate-500"><tr><th className="py-1 pr-3">Data</th><th className="py-1 pr-3">Last complete read</th><th className="py-1 pr-3">Rows</th><th className="py-1">State</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {status.resources.map(r => (
                <tr key={r.resource}>
                  <td className="py-1.5 pr-3 font-semibold">{RESOURCE_LABEL[r.resource] ?? r.resource}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{when(r.lastOkAt)}</td>
                  <td className="py-1.5 pr-3">{r.rowsLastRun ?? '—'}{r.skippedLastRun ? <span className="text-amber-700"> · {r.skippedLastRun} unreadable</span> : null}</td>
                  <td className="py-1.5">{r.lastError ? <span className="text-rose-700">{r.lastError}</span> : r.running ? 'Running' : r.inProgress ? 'First read in progress (continues on the next run)' : 'Up to date'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-xs text-slate-500">Not synced yet.</p>}
      <p className="text-xs text-slate-600">
        Stored: {status.counts.leads} leads · {status.counts.calls} calls · {status.counts.followups} follow-ups · {status.counts.remarks} remarks
        {status.counts.missing ? ` · ${status.counts.missing} no longer in Crocodial (kept, marked missing)` : ''}
      </p>
      {lastOk && stale ? <p className="text-xs text-amber-800" role="status">The last complete read is more than 24 hours old: the activity shown is not current.</p> : null}
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="croc-unmatched">
        <p><b>Not attributed to anyone</b> (no approved mapping): {status.unmatched.calls} calls · {status.unmatched.followups} follow-ups · {status.unmatched.leads} leads.
          These are kept and never counted for any employee.</p>
        {status.unmatchedByUser.length ? (
          <ul className="mt-1 list-disc pl-4">
            {status.unmatchedByUser.slice(0, 10).map(u => <li key={u.externalId}>Crocodial user {u.name ? `“${u.name}” ` : ''}(id {u.externalId}{u.name ? '' : ', not in the account’s user list'}): {u.calls} calls</li>)}
          </ul>
        ) : null}
      </div>
    </div>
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
    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600" data-testid="croc-count-from">
      <span>Counting activity from <b>{mapping.effectiveFrom ? new Date(mapping.effectiveFrom).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—'}</b>.</span>
      <button type="button" className="font-semibold text-indigo-700 hover:underline disabled:opacity-50" disabled={disabled}
        onClick={async () => { if (await confirmAction({
          title: `Count all past activity for ${mapping.profileName}?`,
          description: `All stored activity of Crocodial user “${mapping.externalName}” (from their first record) is counted as ${mapping.profileName}'s. Only do this if nobody else used this Crocodial login.`,
          confirmLabel: 'Count all past activity'
        })) onSet(null); }}>
        Count all past activity
      </button>
      <span aria-hidden>·</span>
      <label className="flex items-center gap-1">or from
        <input type="date" className="border border-slate-200 rounded-md px-1.5 py-0.5 text-xs" value={day} max={today} onChange={e => setDay(e.target.value)} aria-label={`Count ${mapping.profileName}'s activity from`} />
      </label>
      <button type="button" className="font-semibold text-indigo-700 hover:underline disabled:opacity-50" disabled={disabled || !day}
        onClick={async () => { if (await confirmAction({ title: `Count ${mapping.profileName}'s activity from ${day}?`, description: 'Crocodial activity from the start of that day is counted as theirs.', confirmLabel: 'Use this date' })) onSet(day); }}>
        Use this date
      </button>
    </span>
  );
};

export const CrocodialAdminPage: React.FC<{ scope?: 'MD' | 'CEO' }> = ({ scope = 'MD' }) => {
  const isMd = scope === 'MD';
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
  return (
    <div className="space-y-5" data-testid="crocodial-admin">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">Crocodial Integration</h1>
          <p className="text-sm text-slate-500 mt-0.5">{isMd ? 'Read-only calling activity from Crocodial. Only the departments you allow, and only the employees you approve here, are used.'
            : 'Read-only calling activity from Crocodial for the Sales departments you run. Only the employees you approve here are counted.'}</p>
        </div>
        <button type="button" className={btn.secondary} onClick={load}><RefreshCw className="w-3.5 h-3.5" aria-hidden /> Refresh</button>
      </div>
      {flash ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800" role="status">{flash}</p> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {isMd ? <CrocodialConnectionHealth reloadKey={reloads} /> : null}

      {isMd ? <Card className="p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4" aria-hidden /> 1. Rollout</h2>
        <p className="text-xs text-slate-500">Only these departments and divisions may use Crocodial. Every other one is <b>not configured</b> and is never contacted. Allowing one only gives permission: nothing is linked or switched on by it.</p>
        <ul className="divide-y divide-slate-100 text-sm" data-testid="croc-rollout">
          {data.rollout.map(r => (
            <li key={`${r.departmentId}-${r.division}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
              <span>{r.departmentName} · {divisionLabel(r.division)} {r.note ? <span className="text-xs text-slate-500">({r.note})</span> : null}</span>
              <span className="flex items-center gap-2">
                <Pill tone={r.allowed ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}>{r.allowed ? 'Allowed' : 'Paused'}</Pill>
                <button type="button" className={r.allowed ? btn.danger : btn.secondary} disabled={busy !== null}
                  onClick={async () => { if (!r.allowed || await confirmAction({ title: `Pause Crocodial for ${r.departmentName} ${divisionLabel(r.division)}?`, description: `Its ${divisionLabel(r.division)} link is switched off and nobody's Crocodial data is shown or synced for it. Other divisions and branches are not touched. Nothing is deleted; you can allow it again.`, confirmLabel: 'Pause Crocodial', cancelLabel: 'Keep running', variant: 'destructive' })) void run(`ro-${r.departmentId}-${r.division}`, () => crocodialApi.setRollout({ departmentId: r.departmentId, division: r.division, allowed: !r.allowed })); }}>
                  {r.allowed ? 'Pause' : 'Allow again'}
                </button>
              </span>
            </li>
          ))}
          {!data.rollout.length ? <li className="py-2 text-xs text-slate-500">Nothing is allowed yet.</li> : null}
        </ul>
        <div className="grid gap-2 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-end rounded-lg bg-slate-50 p-2" data-testid="croc-rollout-form">
          <Field label="CRM department" htmlFor="croc-ro-dept">
            <select id="croc-ro-dept" className={`${selectCls} w-full`} value={roDept} onChange={e => setRoDept(e.target.value)}>
              <option value="">Choose the department…</option>
              {(data.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Division" htmlFor="croc-ro-div">
            <select id="croc-ro-div" className={`${selectCls} w-full`} value={roDiv} onChange={e => setRoDiv(e.target.value as CrocodialDivision)}>
              {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </Field>
          {(() => {
            const row = data.rollout.find(r => r.departmentId === roDept && r.division === roDiv);
            return <button type="button" className={btn.primary} disabled={busy !== null || !roDept || !!row?.allowed}
              onClick={() => void run(`ro-add`, () => crocodialApi.setRollout({ departmentId: roDept, division: roDiv, allowed: true }), `${(data.departments ?? []).find(d => d.id === roDept)?.name ?? 'The department'} ${divisionLabel(roDiv)} is allowed. Link a branch to it below; nothing is switched on yet.`)}>
              {row?.allowed ? 'Already allowed' : row ? 'Allow again' : 'Allow Crocodial'}
            </button>;
          })()}
        </div>
      </Card> : null}

      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><PlugZap className="w-4 h-4" aria-hidden /> {isMd ? '2. Connections' : 'Connections'}</h2>
          {!adding ? <button type="button" className={btn.secondary} onClick={() => setAdding(true)}>{isMd ? 'Add connection' : 'Connect Crocodial'}</button> : null}
        </div>
        {adding ? <ConnectionForm isMd={isMd} departments={(data.departments ?? []).map(d => ({ id: d.id, name: d.name }))}
          onSaved={() => { setAdding(false); setFlash(isMd ? 'Connection added (switched off). Test it next.' : 'Connection added (switched off). Save its Crocodial key next.'); load(); }} onCancel={() => setAdding(false)} /> : null}
        {!data.connections.length && !adding ? <p className="text-xs text-slate-500">{isMd ? 'No connection yet.' : 'No connection yet. Use “Connect Crocodial” to connect a department you run.'}</p> : null}
        {data.connections.map(c => {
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
          // "Not tied to a branch" only while a link has no branch: once its branch is set, that choice is gone from the list, so the screen moves to the branch
          // (a kept choice made the list show the first branch while the page stayed on "not tied", and picking that branch then did nothing)
          const hasUnbranched = links.some(l => l.branchExternalId == null);
          const sel = !isMd ? '' : picked !== undefined && ((picked === NO_BRANCH && hasUnbranched) || branchOpts.some(b => String(b.externalId) === picked)) ? picked : defaultBranchKey(branchOpts, links);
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
          // a mapping made before links had branches has no branch of its own: it belongs to the branch its Crocodial user is in
          const userBranches = (m: CrocodialMapping) => data.externalEmployees.find(e => e.connectionId === c.id && e.externalId === m.externalEmployeeId)?.branchIds ?? [];
          const inBranch = (m: CrocodialMapping) => (sel === NO_BRANCH ? m.branchExternalId == null
            : m.branchExternalId === Number(sel) || (m.branchExternalId == null && !hasUnbranched && userBranches(m).includes(Number(sel))));
          const shownMappings = everyBranch ? connMappings : connMappings.filter(inBranch);
          const hiddenMappings = connMappings.length - connMappings.filter(inBranch).length;
          const branchUsers = sel && sel !== NO_BRANCH ? data.externalEmployees.filter(e => e.connectionId === c.id && !e.missingSince && e.branchIds.includes(Number(sel))) : [];
          const branchSync = connMappings.filter(m => m.status === 'APPROVED' && m.lastSyncAt && inBranch(m)).map(m => m.lastSyncAt as string).sort().pop() ?? null;
          return (
            <div key={c.id} className="rounded-xl border border-slate-200 p-3 space-y-3 min-w-0" data-testid="croc-connection">
              {editing === c.id ? <ConnectionForm initial={c} isMd={isMd} onSaved={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} /> : (
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="text-sm min-w-0 break-words">
                    <p className="font-semibold text-slate-900">{c.name} {c.externalAccountLabel ? <span className="text-slate-500 font-normal">· {c.externalAccountLabel}</span> : null}</p>
                    {isMd && c.credentialRef ? <p className="text-xs text-slate-500 font-mono break-all">{c.credentialRef} {c.credentialConfigured ? <span className="text-emerald-700">(set on this server)</span> : <span className="text-amber-700">(not set on this server: see Connection health)</span>}</p> : null}
                    {isMd ? (
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
                        <p data-testid="croc-managed-by">Managed by: {c.managedBy?.length ? c.managedBy.map(m => m.name).join(', ') : 'Managing Director only'}</p>
                        <p data-testid="croc-key-source">Key: {c.keySource === 'DATABASE' ? `Stored (•••• ${c.keyLast4 ?? '????'})` : (c.keySource === 'SERVER_SETTING' || (!c.keySource && c.credentialRef)) ? 'Server setting' : 'No key'}</p>
                      </div>
                    ) : null}
                    {mdOff && !isMd ? <p className="text-xs text-amber-800" role="status">{MD_OFF}</p> : null}
                    {mdOff && isMd && !c.enabled ? <p className="text-xs text-slate-500">Switched off by you. A CEO cannot switch it back on.</p> : null}
                    <p className="text-xs text-slate-500">Last test / sync: {when(c.lastAttemptAt)} · last success: {when(c.lastSuccessAt)}{c.timezone ? ` · ${c.timezone}` : ''}</p>
                    {c.lastError ? <p className="text-xs text-rose-700">{c.health === 'NO_CREDENTIAL' && c.credentialConfigured ? `Recorded ${when(c.lastAttemptAt)} (this server has the token now; Test connection clears it): ` : ''}{c.lastError}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={tone}>{hl}</Pill>
                    <Pill tone={c.enabled ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}>{c.enabled ? 'On' : 'Off'}</Pill>
                    <button type="button" className={btn.secondary} disabled={busy !== null} data-testid="croc-test"
                      onClick={() => void run(`t-${c.id}`, async () => { const r = await crocodialApi.testConnection(c.id); setTests(x => ({ ...x, [c.id]: r })); })}>
                      {busy === `t-${c.id}` ? 'Testing…' : 'Test connection'}
                    </button>
                    {isMd || c.enabled || !mdOff ? <button type="button" className={btn.secondary} disabled={busy !== null}
                      onClick={() => void run(`e-${c.id}`, () => crocodialApi.saveConnection(isMd
                        ? { id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, credentialRef: c.credentialRef ?? undefined, enabled: !c.enabled }
                        : { id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, enabled: !c.enabled }), undefined, c.id)}>
                      {c.enabled ? 'Switch off' : 'Switch on'}
                    </button> : null}
                    <button type="button" className={btn.secondary} onClick={() => setEditing(c.id)}>Edit</button>
                  </div>
                </div>
              )}
              {cardError?.id === c.id ? <p className="text-xs text-rose-700" role="alert">{cardError.text}</p> : null}
              <CrocodialKeyForm connectionId={c.id} keySource={c.keySource ?? (c.credentialRef ? 'SERVER_SETTING' : 'NONE')} keyLast4={c.keyLast4} health={c.health}
                onSaved={text => { if (text) setFlash(text); load(); }} />
              {isMd ? <CrocodialAccountOverview connectionId={c.id} /> : null}
              {isMd ? <BranchPicker connectionId={c.id} branches={branchOpts} links={links} value={sel}
                onChange={v => setBranchSel(x => ({ ...x, [c.id]: v }))} /> : null}
              {t ? <p className={`text-xs ${t.ok ? 'text-emerald-800' : 'text-rose-700'}`} role="status" data-testid="croc-test-result">{t.ok ? <CheckCircle2 className="inline w-3.5 h-3.5" aria-hidden /> : <XCircle className="inline w-3.5 h-3.5" aria-hidden />} {t.message}</p> : null}

              {isMd ? (<>
              <BranchLinks data={data} connection={c} sel={sel} busy={busy} mdOffText={MD_OFF} run={run} />

              <div className="space-y-2" data-testid="croc-people" data-branch={sel}>
                <p className="text-xs font-bold text-slate-700">4. People{branchLabel ? <span className="font-normal text-slate-500"> · branch {branchLabel}</span> : null}</p>
                {shownMappings.map(m => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm rounded-lg bg-slate-50 px-3 py-2" data-testid="croc-mapping">
                    <span>
                      <b>{m.profileName}</b> ↔ Crocodial “{m.externalName || '—'}” (id {m.externalEmployeeId}) · {m.departmentName} {divisionLabel(m.division)}
                      {m.roleSnapshot.salesSubRole ? ` · ${m.roleSnapshot.salesSubRole}` : ''}
                      {m.branchExternalId ? <span className="text-slate-500"> · branch {m.branchName ?? ''} (id {m.branchExternalId})</span> : null}
                      {m.status === 'APPROVED' ? <span className="block text-xs text-slate-500" data-testid="croc-mapping-sync">Last successful sync: {m.lastSyncAt ? when(m.lastSyncAt) : 'not yet'}</span> : null}
                      <span className="block text-xs text-slate-500">{m.status === 'APPROVED' ? `Approved by ${m.approvedByName ?? '—'} on ${when(m.approvedAt)} · ${m.live ? 'in effect' : 'not in effect (connection or department off)'}` : 'Waiting for approval'}</span>
                      {m.status === 'APPROVED' ? (
                        <CountFrom mapping={m} disabled={busy !== null}
                          onSet={from => void run(`f-${m.id}`, () => crocodialApi.countMappingFrom(m.id, from),
                            from ? `${m.profileName}'s activity now counts from ${from}.` : `${m.profileName}'s past activity now counts.`)} />
                      ) : null}
                    </span>
                    <span className="flex gap-2">
                      {m.status === 'PENDING' ? <button type="button" className={btn.green} disabled={busy !== null}
                        onClick={async () => { if (await confirmAction({ title: `Approve this Crocodial mapping?`, description: `${m.profileName}'s Crocodial activity will come from this Crocodial user. Confirm in Crocodial that it really is them.`, details: [`CRM employee: ${m.profileName}`, `Crocodial user: ${m.externalName} (id ${m.externalEmployeeId})`, `${m.departmentName} ${divisionLabel(m.division)}`], confirmLabel: 'Approve mapping' })) void run(`a-${m.id}`, () => crocodialApi.approveMapping(m.id), `${m.profileName} approved.`); }}>Approve</button> : null}
                      <button type="button" className={btn.danger} disabled={busy !== null}
                        onClick={async () => { const reason = await promptInput({ title: m.status === 'PENDING' ? `Withdraw ${m.profileName}'s proposed mapping?` : `End ${m.profileName}'s Crocodial mapping?`, description: 'Activity before now stays theirs. Nothing new is counted for them after this.', label: 'Reason', multiline: true, maxLength: 500, confirmLabel: m.status === 'PENDING' ? 'Withdraw mapping' : 'End mapping', cancelLabel: 'Keep mapping', variant: 'destructive' }); if (reason !== null) void run(`r-${m.id}`, () => crocodialApi.revokeMapping(m.id, reason), 'Mapping ended.'); }}>
                        {m.status === 'PENDING' ? 'Withdraw' : 'Revoke'}
                      </button>
                    </span>
                  </div>
                ))}
                {!shownMappings.length ? <p className="text-xs text-slate-500">No people are mapped {branchLabel && !everyBranch ? 'in this branch' : 'on this connection'} yet.</p> : null}
                {sel !== '' && hiddenMappings > 0 ? (
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input type="checkbox" className="accent-[#2F5BEA]" checked={everyBranch} onChange={e => setAllBranches(x => ({ ...x, [c.id]: e.target.checked }))} />
                    Show people of every branch ({hiddenMappings} in other branches are hidden)
                  </label>
                ) : null}
                {branchLinks.length ? (
                  <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-2">
                    {mapDepts.length > 1 ? (
                      <Field label="Map people of" htmlFor={`croc-map-dept-${c.id}`}>
                        <select id={`croc-map-dept-${c.id}`} className={`${selectCls} w-full`} value={mapDeptId} onChange={e => setMapSel(x => ({ ...x, [mapKey]: { dept: e.target.value } }))}>
                          {mapDepts.map(d => <option key={d.departmentId} value={d.departmentId}>{d.departmentName}</option>)}
                        </select>
                      </Field>
                    ) : null}
                    <Field label="Division" htmlFor={`croc-map-div-${c.id}`}>
                      <select id={`croc-map-div-${c.id}`} className={`${selectCls} w-full`} value={mapDivision} data-testid="croc-map-division"
                        onChange={e => setMapSel(x => ({ ...x, [mapKey]: { dept: mapDeptId, division: e.target.value as CrocodialDivision } }))}>
                        {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}{deptLinks.some(l => l.division === d.value) ? '' : ' (not linked to this branch)'}</option>)}
                      </select>
                    </Field>
                  </div>
                ) : null}
                {mapLinkMd ? <MappingForm key={`${c.id}|${sel}|${mapLinkMd.id}`} data={data} connectionId={c.id} departmentId={mapLinkMd.departmentId} departmentName={mapLinkMd.departmentName} division={mapLinkMd.division}
                    onSaved={text => { setFlash(text); load(); }} />
                  : <p className="text-xs text-slate-500" data-testid="croc-map-blocked">{branchLinks.length
                    ? `${divisionLabel(mapDivision)} is not linked to this branch for ${mapDepts.find(d => d.departmentId === mapDeptId)?.departmentName ?? 'this department'}. Link it in section 3 first.`
                    : 'No CRM department is mapped to this branch. Map the branch to a department and division in section 3 first; people are mapped within it.'}</p>}
              </div>

              </>) : (<>
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">{isMd ? '3. ' : ''}Departments this connection serves</p>
                {allowed.map(r => {
                  const l = links.find(x => x.departmentId === r.departmentId && x.division === 'SALES');
                  const linkMdOff = !!l?.mdDisabledAt;
                  return (
                    <div key={r.departmentId} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="croc-link">
                      <span className="min-w-0">{r.departmentName} · Sales {l ? <Pill tone={l.enabled ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}>{l.enabled ? `On · ${l.stage === 'PILOT' ? 'pilot' : 'production'}` : 'Linked, off'}</Pill> : <Pill tone="bg-slate-100 text-slate-700">Not linked</Pill>}
                        {linkMdOff && !l?.enabled && !isMd ? <span className="block text-xs text-amber-800">{MD_OFF}</span> : null}
                        {linkMdOff && !l?.enabled && isMd ? <span className="block text-xs text-slate-500">Switched off by you</span> : null}</span>
                      {l && branches.length > 0 ? (
                        <label className="text-xs text-slate-600 flex items-center gap-1.5">Crocodial branch
                          <select className={selectCls} aria-label={`Crocodial branch of ${r.departmentName} Sales`} value={l.branchExternalId ?? ''} disabled={busy !== null}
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
                      {isMd || !linkMdOff || l?.enabled ? <button type="button" className={btn.secondary} disabled={busy !== null}
                        onClick={() => void run(`l-${c.id}-${r.departmentId}`, () => crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: r.departmentId, division: 'SALES', enabled: l ? !l.enabled : false, stage: l?.stage ?? 'PILOT' }), undefined, c.id)}>
                        {!l ? 'Link (stays off)' : l.enabled ? 'Switch off' : 'Switch on'}
                      </button> : null}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">{isMd ? '4. ' : ''}People</p>
                {data.mappings.filter(m => m.connectionId === c.id && m.status !== 'REVOKED').map(m => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm rounded-lg bg-slate-50 px-3 py-2" data-testid="croc-mapping">
                    <span>
                      <b>{m.profileName}</b> ↔ Crocodial “{m.externalName || '—'}” (id {m.externalEmployeeId}) · {m.departmentName} {divisionLabel(m.division)}
                      {m.roleSnapshot.salesSubRole ? ` · ${m.roleSnapshot.salesSubRole}` : ''}
                      {m.branchExternalId ? <span className="text-slate-500"> · branch {m.branchName ?? ''} (id {m.branchExternalId})</span> : null}
                      {m.status === 'APPROVED' ? <span className="block text-xs text-slate-500" data-testid="croc-mapping-sync">Last successful sync: {m.lastSyncAt ? when(m.lastSyncAt) : 'not yet'}</span> : null}
                      <span className="block text-xs text-slate-500">{m.status === 'APPROVED' ? `Approved by ${m.approvedByName ?? '—'} on ${when(m.approvedAt)} · ${m.live ? 'in effect' : 'not in effect (connection or department off)'}` : 'Waiting for approval'}</span>
                      {m.status === 'APPROVED' ? (
                        <CountFrom mapping={m} disabled={busy !== null}
                          onSet={from => void run(`f-${m.id}`, () => crocodialApi.countMappingFrom(m.id, from),
                            from ? `${m.profileName}'s activity now counts from ${from}.` : `${m.profileName}'s past activity now counts.`)} />
                      ) : null}
                    </span>
                    <span className="flex gap-2">
                      {m.status === 'PENDING' ? <button type="button" className={btn.green} disabled={busy !== null}
                        onClick={async () => { if (await confirmAction({ title: `Approve this Crocodial mapping?`, description: `${m.profileName}'s Crocodial activity will come from this Crocodial user. Confirm in Crocodial that it really is them.`, details: [`CRM employee: ${m.profileName}`, `Crocodial user: ${m.externalName} (id ${m.externalEmployeeId})`], confirmLabel: 'Approve mapping' })) void run(`a-${m.id}`, () => crocodialApi.approveMapping(m.id), `${m.profileName} approved.`); }}>Approve</button> : null}
                      <button type="button" className={btn.danger} disabled={busy !== null}
                        onClick={async () => { const reason = await promptInput({ title: m.status === 'PENDING' ? `Withdraw ${m.profileName}'s proposed mapping?` : `End ${m.profileName}'s Crocodial mapping?`, description: 'Activity before now stays theirs. Nothing new is counted for them after this.', label: 'Reason', multiline: true, maxLength: 500, confirmLabel: m.status === 'PENDING' ? 'Withdraw mapping' : 'End mapping', cancelLabel: 'Keep mapping', variant: 'destructive' }); if (reason !== null) void run(`r-${m.id}`, () => crocodialApi.revokeMapping(m.id, reason), 'Mapping ended.'); }}>
                        {m.status === 'PENDING' ? 'Withdraw' : 'Revoke'}
                      </button>
                    </span>
                  </div>
                ))}
                {salesLinks.length > 1 ? (
                  <Field label="Map people of" htmlFor={`croc-map-dept-${c.id}`}>
                    <select id={`croc-map-dept-${c.id}`} className={`${selectCls} w-full`} value={mapLink.departmentId} onChange={e => setMapDept(x => ({ ...x, [c.id]: e.target.value }))}>
                      {salesLinks.map(l => <option key={l.departmentId} value={l.departmentId}>{l.departmentName} Sales</option>)}
                    </select>
                  </Field>
                ) : null}
                {mapLink ? <MappingForm key={mapLink.departmentId} data={data} connectionId={c.id} departmentId={mapLink.departmentId} departmentName={mapLink.departmentName} division="SALES" onSaved={text => { setFlash(text); load(); }} />
                  : <p className="text-xs text-slate-500">Link a department first; people are mapped within it.</p>}
              </div>

              </>)}

              {isMd && sel ? (
                <p className="text-xs text-slate-600 rounded-lg bg-slate-50 px-3 py-2" data-testid="croc-branch-sync">
                  {sel === NO_BRANCH ? 'Links not tied to a branch' : <>Branch <b>{branchLabel}</b>: {branchUsers.length} users · {branchUsers.filter(e => e.mappingStatus === 'APPROVED').length} mapped · {branchUsers.filter(e => e.mappingStatus === 'PENDING').length} waiting for approval</>}
                  {branchLinks.length ? ` · ${branchLinks.map(l => `${linkName(l)} ${l.enabled ? 'on' : 'off'}`).join(', ')}` : ' · no department mapped'}.
                  {' '}Last successful sync of its mapped people: {branchSync ? when(branchSync) : 'not yet'}.
                  {!c.enabled ? ' This connection is switched off: nothing is synced until you switch it on.' : ''}
                  {' '}Choosing a branch never starts a sync. Sync now reads the whole account (read-only) and counts only people with an approved mapping; everyone else stays unattributed.
                </p>
              ) : null}
              <SyncPanel status={sync.find(s => s.connectionId === c.id)} busy={busy === `s-${c.id}`}
                onSync={() => void run(`s-${c.id}`, async () => {
                  const r = await crocodialApi.syncNow(c.id);
                  const rs = r.connections[0]?.resources ?? [];
                  setFlash(rs.length ? `Sync: ${rs.map(x => `${RESOURCE_LABEL[x.resource]} ${x.outcome === 'DONE' ? `${x.rows} rows` : x.outcome === 'PARTIAL' ? 'continues on the next run' : x.outcome.toLowerCase()}`).join(' · ')}.` : (r.connections[0]?.error ?? r.note ?? 'Nothing to sync.'));
                })} />
              <CrocodialLeadPipeline connectionId={c.id} />
            </div>
          );
        })}
      </Card>

      <Card className="p-4 space-y-2">
        <h2 className="text-sm font-bold text-slate-900">History</h2>
        {!data.audit.length ? <p className="text-xs text-slate-500">No changes yet.</p> : (
          <Paged items={data.audit} noun="changes">{rows => (
          <ul className="text-xs divide-y divide-slate-100" data-testid="croc-audit">
            {rows.map((a, i) => <li key={i} className="py-1.5"><span className="text-slate-500">{when(a.at)}</span> · {a.action === 'CROCODIAL_MAPPING_COUNT_FROM_SET' ? 'activity start date changed' : a.action.replace(/^CROCODIAL_/, '').replace(/_/g, ' ').toLowerCase()} · {a.actorName ?? 'system'}</li>)}
          </ul>
          )}</Paged>
        )}
      </Card>
    </div>
  );
};

export default CrocodialAdminPage;
