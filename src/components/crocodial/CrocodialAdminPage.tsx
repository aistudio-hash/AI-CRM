import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CrocodialConnectionHealth } from './CrocodialConnectionHealth';
import { CrocodialLeadPipeline } from './CrocodialLeadPipeline';
import { CrocodialKeyForm } from './CrocodialKeyForm';
import { CrocodialAccountOverview } from './CrocodialAccountOverview';
import { BranchLinks, BranchPicker, DIVISION_OPTIONS, NO_BRANCH, defaultBranchKey, divisionLabel, linkName, linksOfBranch } from './CrocodialBranchLinks';
import { AlertTriangle, Building2, CheckCircle2, Database, GitBranch, History, Info, Link2, Pencil, PlugZap, Power, RefreshCw, ShieldCheck, UserCheck, Users, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision, CrocodialMapping, CrocodialMappingCandidate, CrocodialMappingCheck, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, Card, ErrorBanner, Field, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { confirmAction, promptInput } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';
import { Badge, FormField, Hint, Step, Stat, initials, ui, type Tone } from './ui';

import { ConnectionForm, HEALTH, MD_OFF, MappingCard, MappingForm, RESOURCE_LABEL, SyncPanel, errText, linkBadge, when } from './CrocodialAdminParts';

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
  const card = 'rounded-xl border border-[#E5EAF1] bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)] min-w-0';
  const mappingProps = { busy, run };
  return (
    <div className="space-y-6 text-[#172033]" data-testid="crocodial-admin">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-7 tracking-tight text-[#172033]">Crocodial Integration</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#64748B]">{isMd ? 'Read-only calling activity from Crocodial. Only the departments you allow, and only the employees you approve here, are used.'
            : 'Read-only calling activity from Crocodial for the Sales departments you run. Only the employees you approve here are counted.'}</p>
        </div>
        <button type="button" className={ui.btn.secondary} onClick={load}><RefreshCw className="w-4 h-4" aria-hidden /> Refresh</button>
      </div>
      {flash ? <p className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800" role="status"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0">{flash}</span></p> : null}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {isMd ? <CrocodialConnectionHealth reloadKey={reloads} /> : null}

      {isMd ? (
        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-5 pb-4 sm:px-6">
            <div className="flex min-w-0 gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><ShieldCheck className="h-[18px] w-[18px]" aria-hidden /></span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-6">1. Rollout</h2>
                <p className="mt-0.5 text-[13px] text-[#64748B]">Only these departments and divisions may use Crocodial. Every other one is <b className="font-medium text-slate-700">not configured</b> and is never contacted. Allowing one only gives permission: nothing is linked or switched on by it.</p>
              </div>
            </div>
          </div>
          <div className="space-y-4 px-4 pb-6 sm:px-6">
            <ul className="divide-y divide-[#E5EAF1] rounded-lg border border-[#E5EAF1] text-sm" data-testid="croc-rollout">
              {data.rollout.map(r => (
                <li key={`${r.departmentId}-${r.division}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0 font-medium">{r.departmentName} · {divisionLabel(r.division)} {r.note ? <span className="text-[13px] font-normal text-[#64748B]">({r.note})</span> : null}</span>
                  <span className="flex items-center gap-3">
                    <Badge tone={r.allowed ? 'success' : 'neutral'}>{r.allowed ? 'Allowed' : 'Paused'}</Badge>
                    <button type="button" className={r.allowed ? ui.btn.dangerSm : ui.btn.secondarySm} disabled={busy !== null}
                      onClick={async () => { if (!r.allowed || await confirmAction({ title: `Pause Crocodial for ${r.departmentName} ${divisionLabel(r.division)}?`, description: `Its ${divisionLabel(r.division)} link is switched off and nobody's Crocodial data is shown or synced for it. Other divisions and branches are not touched. Nothing is deleted; you can allow it again.`, confirmLabel: 'Pause Crocodial', cancelLabel: 'Keep running', variant: 'destructive' })) void run(`ro-${r.departmentId}-${r.division}`, () => crocodialApi.setRollout({ departmentId: r.departmentId, division: r.division, allowed: !r.allowed })); }}>
                      {r.allowed ? 'Pause' : 'Allow again'}
                    </button>
                  </span>
                </li>
              ))}
              {!data.rollout.length ? <li className="px-4 py-3 text-[13px] text-[#64748B]">Nothing is allowed yet.</li> : null}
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
            <h2 className="flex items-center gap-2 text-base font-semibold leading-6"><PlugZap className="h-[18px] w-[18px] text-[#64748B]" aria-hidden /> {isMd ? '2. Connections' : 'Connections'}</h2>
            <p className="mt-0.5 text-[13px] text-[#64748B]">{isMd ? 'Each Crocodial account, the departments it serves, its people and its sync.' : 'Your Crocodial accounts, the departments they serve and their people.'}</p>
          </div>
          {!adding ? <button type="button" className={ui.btn.secondary} onClick={() => setAdding(true)}>{isMd ? 'Add connection' : 'Connect Crocodial'}</button> : null}
        </div>
        {adding ? <div className={`${card} p-4 sm:p-6`}><ConnectionForm isMd={isMd} departments={(data.departments ?? []).map(d => ({ id: d.id, name: d.name }))}
          onSaved={() => { setAdding(false); setFlash(isMd ? 'Connection added (switched off). Test it next.' : 'Connection added (switched off). Save its Crocodial key next.'); load(); }} onCancel={() => setAdding(false)} /></div> : null}
        {!data.connections.length && !adding ? (
          <div className={`${card} flex flex-col items-center gap-2 px-6 py-10 text-center`}>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-[#315BEF]"><PlugZap className="h-5 w-5" aria-hidden /></span>
            <p className="text-[13px] text-[#64748B]">{isMd ? 'No connection yet.' : 'No connection yet. Use “Connect Crocodial” to connect a department you run.'}</p>
          </div>
        ) : null}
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
                  <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#315BEF] sm:grid"><PlugZap className="h-5 w-5" aria-hidden /></span>
                  <div className="min-w-0 flex-1 basis-64 break-words">
                    <h3 className="text-base font-semibold leading-6 text-[#172033]">{c.name} {c.externalAccountLabel ? <span className="font-normal text-[#64748B]">· {c.externalAccountLabel}</span> : null}</h3>
                    {isMd && c.credentialRef ? <p className="mt-1 text-xs text-[#64748B]"><span className="font-mono break-all">{c.credentialRef}</span> {c.credentialConfigured ? <span className="text-emerald-700">(set on this server)</span> : <span className="text-amber-700">(not set on this server: see Connection health)</span>}</p> : null}
                    {isMd ? (
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] text-[#64748B]">
                        <p data-testid="croc-managed-by">Managed by: {c.managedBy?.length ? c.managedBy.map(m => m.name).join(', ') : 'Managing Director only'}</p>
                        <p data-testid="croc-key-source">Key: {c.keySource === 'DATABASE' ? `Stored (•••• ${c.keyLast4 ?? '????'})` : (c.keySource === 'SERVER_SETTING' || (!c.keySource && c.credentialRef)) ? 'Server setting' : 'No key'}</p>
                      </div>
                    ) : null}
                    {mdOff && !isMd ? <p className="mt-1 text-[13px] text-amber-800" role="status">{MD_OFF}</p> : null}
                    {mdOff && isMd && !c.enabled ? <p className="mt-1 text-[13px] text-[#64748B]">Switched off by you. A CEO cannot switch it back on.</p> : null}
                    <p className="mt-1 text-xs text-[#64748B]">Last test / sync: {when(c.lastAttemptAt)} · last success: {when(c.lastSuccessAt)}{c.timezone ? ` · ${c.timezone}` : ''}</p>
                    {c.lastError ? <p className="mt-1 text-[13px] text-rose-700">{c.health === 'NO_CREDENTIAL' && c.credentialConfigured ? `Recorded ${when(c.lastAttemptAt)} (this server has the token now; Test connection clears it): ` : ''}{c.lastError}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={tone}>{hl}</Badge>
                    <Badge tone={c.enabled ? 'success' : 'neutral'}>{c.enabled ? 'On' : 'Off'}</Badge>
                    <span className="mx-1 hidden h-5 w-px bg-[#E5EAF1] sm:block" aria-hidden />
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
                  </div>
                </div>
              )}
              {isMd ? (
                <div className="grid grid-cols-2 gap-px border-t border-[#E5EAF1] bg-[#E5EAF1] lg:grid-cols-4 [&>*]:bg-white">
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
              <div className="space-y-5 border-t border-[#E5EAF1] px-4 py-5 sm:px-6">
                <CrocodialKeyForm connectionId={c.id} keySource={c.keySource ?? (c.credentialRef ? 'SERVER_SETTING' : 'NONE')} keyLast4={c.keyLast4} health={c.health}
                  onSaved={text => { if (text) setFlash(text); load(); }} />
                {isMd ? <CrocodialAccountOverview connectionId={c.id} /> : null}
              </div>

              {isMd ? (<>
              <div className="space-y-3 border-t border-[#E5EAF1] bg-slate-50/70 px-4 py-5 sm:px-6">
                <p className="flex items-center gap-2 text-[13px] font-medium text-slate-700"><GitBranch className="h-4 w-4 text-[#64748B]" aria-hidden /> Working on a Crocodial branch</p>
                <BranchPicker connectionId={c.id} branches={branchOpts} links={links} value={sel}
                  onChange={v => setBranchSel(x => ({ ...x, [c.id]: v }))} />
                {sel ? (
                  <p className="text-[13px] text-slate-600" data-testid="croc-branch-sync">
                    {sel === NO_BRANCH ? 'Links not tied to a branch' : <>Branch <b className="font-semibold text-[#172033]">{branchLabel}</b>: {branchUsers.length} users · {branchUsers.filter(e => e.mappingStatus === 'APPROVED').length} mapped · {branchUsers.filter(e => e.mappingStatus === 'PENDING').length} waiting for approval</>}
                    {branchLinks.length ? ` · ${branchLinks.map(l => `${linkName(l)} ${l.enabled ? 'on' : 'off'}`).join(', ')}` : ' · no department mapped'}.
                    {' '}Last successful sync of its mapped people: {branchSync ? when(branchSync) : 'not yet'}.
                    {!c.enabled ? ' This connection is switched off: nothing is synced until you switch it on.' : ''}
                    <span className="mt-1 block text-xs text-[#64748B]">Choosing a branch never starts a sync and changes nothing; it only selects what steps 3 to 5 show.</span>
                  </p>
                ) : null}
              </div>

              <BranchLinks data={data} connection={c} sel={sel} busy={busy} mdOffText={MD_OFF} run={run} />

              <Step n={4} title="Employee mapping" testId="croc-people" branch={sel}
                hint={<>Each Crocodial user is mapped to one CRM employee and approved here.{branchLabel ? <> Branch {branchLabel}.</> : null}</>}
                action={sel !== '' && hiddenMappings > 0 ? (
                  <label className="flex items-center gap-2 text-[13px] text-slate-600">
                    <input type="checkbox" className="h-4 w-4 rounded accent-[#315BEF]" checked={everyBranch} onChange={e => setAllBranches(x => ({ ...x, [c.id]: e.target.checked }))} />
                    Show people of every branch ({hiddenMappings} in other branches are hidden)
                  </label>
                ) : null}>
                {notLiveCallout}
                <div className="space-y-3">
                  {shownMappings.map(m => <MappingCard key={m.id} m={m} {...mappingProps} withDivision onCountFrom={setFrom(m)} />)}
                  {!shownMappings.length ? (
                    <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-4 py-4 text-[13px] text-[#64748B]">
                      <Users className="h-4 w-4 shrink-0" aria-hidden />No people are mapped {branchLabel && !everyBranch ? 'in this branch' : 'on this connection'} yet.
                    </div>
                  ) : null}
                </div>
                <div className={`${ui.panel} mt-5 space-y-3`}>
                  <p className="text-[13px] font-semibold text-[#172033]">Propose a new mapping</p>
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
                    <div key={r.departmentId} className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E5EAF1] px-4 py-3 text-sm" data-testid="croc-link">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><Building2 className="h-4 w-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1 basis-48">
                        <span className="flex flex-wrap items-center gap-2 font-medium">{r.departmentName} · Sales {l ? linkBadge(l) : <Badge tone="neutral">Not linked</Badge>}</span>
                        {linkMdOff && !l?.enabled && !isMd ? <span className="mt-0.5 block text-[13px] text-amber-800">{MD_OFF}</span> : null}
                        {linkMdOff && !l?.enabled && isMd ? <span className="mt-0.5 block text-[13px] text-[#64748B]">Switched off by you</span> : null}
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
                  <p className="text-[13px] font-semibold text-[#172033]">Propose a new mapping</p>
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
              <div className="border-t border-[#E5EAF1] px-4 py-5 sm:px-6 empty:hidden"><CrocodialLeadPipeline connectionId={c.id} /></div>
            </article>
          );
        })}
      </div>

      <section className={card}>
        <div className="flex items-center gap-2 px-4 pt-5 pb-3 sm:px-6">
          <History className="h-[18px] w-[18px] text-[#64748B]" aria-hidden />
          <h2 className="text-base font-semibold leading-6">History</h2>
        </div>
        <div className="px-4 pb-5 sm:px-6">
          {!data.audit.length ? <p className="text-[13px] text-[#64748B]">No changes yet.</p> : (
            <Paged items={data.audit} noun="changes">{rows => (
            <ul className="divide-y divide-[#E5EAF1] text-[13px]" data-testid="croc-audit">
              {rows.map((a, i) => <li key={i} className="flex flex-wrap gap-x-2 py-2.5"><span className="w-40 shrink-0 tabular-nums text-[#64748B]">{when(a.at)}</span><span className="min-w-0">{a.action === 'CROCODIAL_MAPPING_COUNT_FROM_SET' ? 'activity start date changed' : a.action.replace(/^CROCODIAL_/, '').replace(/_/g, ' ').toLowerCase()} · {a.actorName ?? 'system'}</span></li>)}
            </ul>
            )}</Paged>
          )}
        </div>
      </section>
    </div>
  );
};

export default CrocodialAdminPage;
