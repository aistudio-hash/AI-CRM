import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CrocodialAccountStatus } from './CrocodialAccountStatus';
import { CrocodialDepartmentView } from './CrocodialDepartmentView';
import { CrocodialLeadPipeline } from './CrocodialLeadPipeline';
import { CrocodialKeyForm } from './CrocodialKeyForm';
import { DIVISION_OPTIONS, divisionLabel } from './CrocodialBranchLinks';
import { AlertTriangle, Building2, CheckCircle2, History, Info, Pencil, PlugZap, Power, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialDivision, CrocodialMapping, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { confirmAction } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';
import { Badge, Disclosure, FormField, Hint, Step, ui } from './ui';

import { ConnectionForm, HEALTH, MD_OFF, MappingCard, MappingForm, errText, linkBadge, when } from './CrocodialAdminParts';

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

      {isMd ? (
        <section className="space-y-3" aria-label="Connection status">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold leading-6"><PlugZap className="h-[18px] w-[18px] text-[#64748B]" aria-hidden /> Connection status</h2>
            <p className="mt-0.5 text-[13px] text-[#64748B]">One line per Admin account. Open one for its summary; Technical details and Settings are inside it.</p>
          </div>
          <CrocodialAccountStatus data={data} sync={sync} busy={busy} run={run} reloadKey={reloads} cardError={cardError} onFlash={setFlash} reload={load} />
        </section>
      ) : null}

      {isMd ? (
        <section className="space-y-3" aria-label="Departments">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold leading-6"><Building2 className="h-[18px] w-[18px] text-[#64748B]" aria-hidden /> Departments</h2>
            <p className="mt-0.5 text-[13px] text-[#64748B]">Choose a department and division. Only its account, people, sync and leads are shown.</p>
          </div>
          <CrocodialDepartmentView data={data} sync={sync} busy={busy} run={run} cardError={cardError} onFlash={setFlash} reload={load} />
        </section>
      ) : null}


      {!isMd ? <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold leading-6"><PlugZap className="h-[18px] w-[18px] text-[#64748B]" aria-hidden /> Connections</h2>
            <p className="mt-0.5 text-[13px] text-[#64748B]">Your Crocodial accounts, the departments they serve and their people.</p>
          </div>
          {!adding ? <button type="button" className={ui.btn.secondary} onClick={() => setAdding(true)}>Connect Crocodial</button> : null}
        </div>
        {adding ? <div className={`${card} p-4 sm:p-6`}><ConnectionForm isMd={false} departments={(data.departments ?? []).map(d => ({ id: d.id, name: d.name }))}
          onSaved={() => { setAdding(false); setFlash('Connection added (switched off). Save its Crocodial key next.'); load(); }} onCancel={() => setAdding(false)} /></div> : null}
        {!data.connections.length && !adding ? (
          <div className={`${card} flex flex-col items-center gap-2 px-6 py-10 text-center`}>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-[#315BEF]"><PlugZap className="h-5 w-5" aria-hidden /></span>
            <p className="text-[13px] text-[#64748B]">No connection yet. Use “Connect Crocodial” to connect a department you run.</p>
          </div>
        ) : null}
        {!isMd && data.connections.map(c => {
          const [hl, tone] = HEALTH[c.health] ?? HEALTH.ERROR;
          const t = tests[c.id];
          const links = data.departmentLinks.filter(l => l.connectionId === c.id);
          const branches = data.externalBranches.filter(b => b.connectionId === c.id && !b.missingSince);
          // only the MD switches on what the MD switched off
          const mdOff = !!c.mdDisabledAt;
          // the CEO's page: its per-department Sales list (the Super Admin's page uses Connection status and Departments above)
          const salesLinks = links.filter(l => l.division === 'SALES');
          const mapLink = salesLinks.find(l => l.departmentId === mapDept[c.id]) ?? salesLinks[0];
          const connMappings = data.mappings.filter(m => m.connectionId === c.id && m.status !== 'REVOKED');
          const notLive = connMappings.some(m => m.status === 'APPROVED' && !m.live);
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
              {editing === c.id ? <div className="p-4 sm:p-6"><ConnectionForm initial={c} isMd={false} onSaved={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} /></div> : (
                <div className="flex flex-wrap items-start gap-4 px-4 py-5 sm:px-6">
                  <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#315BEF] sm:grid"><PlugZap className="h-5 w-5" aria-hidden /></span>
                  <div className="min-w-0 flex-1 basis-64 break-words">
                    <h3 className="text-base font-semibold leading-6 text-[#172033]">{c.name} {c.externalAccountLabel ? <span className="font-normal text-[#64748B]">· {c.externalAccountLabel}</span> : null}</h3>
                    {mdOff ? <p className="mt-1 text-[13px] text-amber-800" role="status">{MD_OFF}</p> : null}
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
                    {c.enabled || !mdOff ? <button type="button" className={ui.btn.secondarySm} disabled={busy !== null}
                      onClick={() => void run(`e-${c.id}`, () => crocodialApi.saveConnection({ id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, enabled: !c.enabled }), undefined, c.id)}>
                      <Power className="h-3.5 w-3.5" aria-hidden />{c.enabled ? 'Switch off' : 'Switch on'}
                    </button> : null}
                    <button type="button" className={ui.btn.ghostSm} onClick={() => setEditing(c.id)}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</button>
                  </div>
                </div>
              )}
              {cardError?.id === c.id || t ? (
                <div className="space-y-2 px-4 pb-4 sm:px-6">
                  {cardError?.id === c.id ? <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700" role="alert"><XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{cardError.text}</p> : null}
                  {t ? <p className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-[13px] ${t.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`} role="status" data-testid="croc-test-result">{t.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />} {t.message}</p> : null}
                </div>
              ) : null}
              <div className="space-y-5 border-t border-[#E5EAF1] px-4 py-5 sm:px-6">
                <CrocodialKeyForm connectionId={c.id} keySource={c.keySource ?? (c.credentialRef ? 'SERVER_SETTING' : 'NONE')} keyLast4={c.keyLast4} health={c.health}
                  onSaved={text => { if (text) setFlash(text); load(); }} />
              </div>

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
                        {linkMdOff && !l?.enabled ? <span className="mt-0.5 block text-[13px] text-amber-800">{MD_OFF}</span> : null}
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
                      {!linkMdOff || l?.enabled ? <button type="button" className={l ? ui.btn.secondarySm : ui.btn.primary.replace('h-9 px-3.5 text-[13px]', 'h-8 px-3 text-xs')} disabled={busy !== null}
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

              <div className="border-t border-[#E5EAF1] px-4 py-5 sm:px-6 empty:hidden"><CrocodialLeadPipeline connectionId={c.id} /></div>
            </article>
          );
        })}
      </div> : null}

      {isMd ? (
        <div className="space-y-3">
          <Disclosure testId="croc-rollout-section" title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#64748B]" aria-hidden />Rollout</span>}
            summary={`${data.rollout.filter(r => r.allowed).length} department · division allowed`}>
            <div className="space-y-4">
              <p className="text-[13px] text-[#64748B]">Only these departments and divisions may use Crocodial. Every other one is <b className="font-medium text-slate-700">not configured</b> and is never contacted. Allowing one only gives permission: nothing is linked or switched on by it.</p>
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
          </Disclosure>
          <Disclosure testId="croc-add-account" title={<span className="flex items-center gap-2"><PlugZap className="h-4 w-4 text-[#64748B]" aria-hidden />Add an Admin account</span>}
            summary="A Crocodial account and the server setting that holds its token" open={adding} onToggle={setAdding}>
            <ConnectionForm isMd departments={(data.departments ?? []).map(d => ({ id: d.id, name: d.name }))}
              onSaved={() => { setAdding(false); setFlash('Connection added (switched off). Open it under Connection status and test it.'); load(); }} onCancel={() => setAdding(false)} />
          </Disclosure>
          <Disclosure testId="croc-history" title={<span className="flex items-center gap-2"><History className="h-4 w-4 text-[#64748B]" aria-hidden />History</span>} summary={`${data.audit.length} changes`}>
          {!data.audit.length ? <p className="text-[13px] text-[#64748B]">No changes yet.</p> : (
            <Paged items={data.audit} noun="changes">{rows => (
            <ul className="divide-y divide-[#E5EAF1] text-[13px]" data-testid="croc-audit">
              {rows.map((a, i) => <li key={i} className="flex flex-wrap gap-x-2 py-2.5"><span className="w-40 shrink-0 tabular-nums text-[#64748B]">{when(a.at)}</span><span className="min-w-0">{a.action === 'CROCODIAL_MAPPING_COUNT_FROM_SET' ? 'activity start date changed' : a.action.replace(/^CROCODIAL_/, '').replace(/_/g, ' ').toLowerCase()} · {a.actorName ?? 'system'}</span></li>)}
            </ul>
            )}</Paged>
          )}
          </Disclosure>
        </div>
      ) : (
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
      )}
    </div>
  );
};

export default CrocodialAdminPage;
