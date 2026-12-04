import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Info, Link2, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialDivision, CrocodialMapping, CrocodialSyncStatus } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { useSessionState } from '../leadTags/TagFilters';
import { CrocodialLeadPipeline } from './CrocodialLeadPipeline';
import { MappingCard, MappingForm, SyncPanel, linkBadge, syncRunText, when, type Run } from './CrocodialAdminParts';
import { DIVISION_OPTIONS, divisionLabel, linkName, type CrocodialLink } from './CrocodialBranchLinks';
import { Disclosure, FormField, Hint, ui } from './ui';

type Props = {
  data: CrocodialAdminOverview; sync: CrocodialSyncStatus[]; busy: string | null; run: Run;
  cardError?: { id: string; text: string } | null; onFlash: (t: string) => void; reload: () => void;
};
type DeptPick = { dept: string; division: CrocodialDivision; conn?: string };
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
/** Refusals of actions in this view are shown here (the page's `run` keys them by this id). */
const AT = 'croc-departments';

/**
 * Super Admin > Crocodial Integration > Departments: one department + division at a time. Shows which Admin account (and Crocodial branch) serves
 * it, then its People, Sync, Leads and link Settings, each folded. Choosing a department, division or account only changes what is shown; it never
 * writes. A department served by two accounts gets an account picker; nothing of the other account is shown.
 */
export const CrocodialDepartmentView: React.FC<Props> = props => {
  const { data, busy, run, cardError } = props;
  const [pick, setPick] = useSessionState<DeptPick>('crm:croc-admin:dept', { dept: '', division: 'SALES' });
  // departments allowed in the rollout (either division) or already linked, by name
  const departments = useMemo(() => {
    const m = new Map<string, string>();
    data.rollout.filter(r => r.allowed).forEach(r => m.set(r.departmentId, r.departmentName));
    data.departmentLinks.forEach(l => m.set(l.departmentId, l.departmentName));
    return [...m].map(([id, name]) => ({ id, name })).sort(byName);
  }, [data]);
  const linkedFirst = departments.find(d => data.departmentLinks.some(l => l.departmentId === d.id));
  const dept = departments.some(d => d.id === pick.dept) ? pick.dept : (linkedFirst ?? departments[0])?.id ?? '';
  const deptName = departments.find(d => d.id === dept)?.name ?? '';
  const division = pick.division === 'SUPPORT' ? 'SUPPORT' : 'SALES';
  const connName = (id: string) => data.connections.find(c => c.id === id)?.name ?? 'Admin account';
  const links = data.departmentLinks.filter(l => l.departmentId === dept && l.division === division)
    .sort((a, b) => connName(a.connectionId).localeCompare(connName(b.connectionId)));
  const link = links.find(l => l.connectionId === pick.conn) ?? links[0];
  const allowed = data.rollout.some(r => r.departmentId === dept && r.division === division && r.allowed);

  if (!departments.length) return <p className="text-[13px] text-[#64748B]">No department is allowed in Rollout yet. Allow one in Rollout below.</p>;
  return (
    <div className="space-y-3" data-testid="croc-departments">
      <div className="grid gap-3 grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)] items-end">
        <FormField label="Department" htmlFor="croc-dv-dept">
          <select id="croc-dv-dept" className={ui.select} value={dept} onChange={e => setPick({ dept: e.target.value, division })}>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </FormField>
        <FormField label="Division" htmlFor="croc-dv-div">
          <select id="croc-dv-div" className={ui.select} value={division} onChange={e => setPick({ dept, division: e.target.value as CrocodialDivision })}>
            {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        </FormField>
        {links.length > 1 ? (
          <FormField label="Admin account" htmlFor="croc-dv-acct">
            <select id="croc-dv-acct" className={ui.select} value={link?.connectionId ?? ''} onChange={e => setPick({ dept, division, conn: e.target.value })}>
              {links.map(l => <option key={l.connectionId} value={l.connectionId}>{connName(l.connectionId)}</option>)}
            </select>
          </FormField>
        ) : null}
      </div>
      {cardError?.id === AT ? <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700" role="alert"><XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{cardError.text}</p> : null}
      {link ? <LinkView key={link.id} {...props} link={link} />
        : !allowed ? (
          <p className="rounded-lg border border-dashed border-slate-300 px-4 py-3 text-[13px] text-[#64748B]" data-testid="croc-dept-not-allowed">
            Not allowed in Rollout. Allow {deptName} · {divisionLabel(division)} in Rollout first; then link it to an Admin account here.
          </p>
        ) : <LinkForm key={`${dept}|${division}`} data={data} busy={busy} run={run} departmentId={dept} departmentName={deptName} division={division} />}
    </div>
  );
};

/** An allowed department + division with no link yet: link it to an Admin account's branch. It stays off (the same two calls as before). */
const LinkForm: React.FC<{ data: CrocodialAdminOverview; busy: string | null; run: Run; departmentId: string; departmentName: string; division: CrocodialDivision }> = ({ data, busy, run, departmentId, departmentName, division }) => {
  const conns = [...data.connections].sort(byName);
  const [chosen, setConn] = useState('');
  // one account: it is the only choice (it may be added after this form first showed)
  const conn = chosen || (conns.length === 1 ? conns[0].id : '');
  const [branch, setBranch] = useState('');
  const branches = data.externalBranches.filter(b => b.connectionId === conn && !b.missingSince);
  const ok = !!conn && branches.some(b => String(b.externalId) === branch);
  const link = () => {
    if (!ok) return;
    const name = branches.find(b => String(b.externalId) === branch)?.name ?? `branch ${branch}`;
    void run(`dl-${departmentId}-${division}`, async () => {
      const made = await crocodialApi.saveDepartmentLink({ connectionId: conn, departmentId, division, enabled: false, stage: 'PILOT' });
      await crocodialApi.setDepartmentLinkBranch(made.id, Number(branch));
    }, `${departmentName} · ${divisionLabel(division)} is linked to ${name}. It is switched off: switch it on in Settings when its people are mapped.`, AT);
  };
  if (!conns.length) return <p className="text-[13px] text-[#64748B]">Not linked yet. Add an Admin account first.</p>;
  return (
    <div className={`${ui.panel} space-y-3`} data-testid="croc-dept-link-form">
      <p className="text-[13px] font-semibold text-[#172033]">{departmentName} · {divisionLabel(division)} is not linked yet</p>
      <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end">
        <FormField label="Admin account" htmlFor="croc-dl-conn">
          <select id="croc-dl-conn" className={ui.select} value={conn} onChange={e => { setConn(e.target.value); setBranch(''); }}>
            <option value="">Choose the account…</option>
            {conns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </FormField>
        <FormField label="Crocodial branch" htmlFor="croc-dl-branch">
          <select id="croc-dl-branch" className={ui.select} value={branch} onChange={e => setBranch(e.target.value)} disabled={!conn}>
            <option value="">{!conn ? 'Choose the account first' : branches.length ? 'Choose the branch…' : 'No branches yet: Test the connection'}</option>
            {branches.map(b => <option key={b.externalId} value={b.externalId}>{b.name || 'Branch'} (id {b.externalId})</option>)}
          </select>
        </FormField>
        <button type="button" className={ui.btn.primary} disabled={busy !== null || !ok} onClick={link}><Link2 className="h-4 w-4" aria-hidden />Link (stays off)</button>
      </div>
      <Hint icon={<Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />}>Linking switches nothing on. A branch is never chosen for you from a similar name.</Hint>
    </div>
  );
};

/** The sections of one link (remounted when the department, division or account changes, so no Map / Manage choice is carried over). */
const LinkView: React.FC<Props & { link: CrocodialLink }> = ({ data, sync, busy, run, onFlash, reload, link: l }) => {
  const c = data.connections.find(x => x.id === l.connectionId);
  const branches = data.externalBranches.filter(b => b.connectionId === l.connectionId && !b.missingSince);
  const branchName = l.branchExternalId == null ? null : branches.find(b => b.externalId === l.branchExternalId)?.name ?? l.branchName ?? 'Branch';
  const [mapExt, setMapExt] = useState<number | undefined>(undefined);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const formRef = useRef<HTMLDivElement>(null);
  const live = data.mappings.filter(m => m.connectionId === l.connectionId && m.status !== 'REVOKED');
  const mine = (m: CrocodialMapping) => m.departmentId === l.departmentId && m.division === l.division;
  // a pending mapping opens in its row (and stays open once approved, so its next step is in view)
  const pendingIds = live.filter(m => mine(m) && m.status === 'PENDING').map(m => m.id).join(',');
  useEffect(() => {
    if (pendingIds) setOpen(o => ({ ...Object.fromEntries(pendingIds.split(',').map(id => [id, true])), ...o }));
  }, [pendingIds]);

  // the link's branch users (every user of the account while the link names no branch), then this department's mappings whose user is not among them
  const users = data.externalEmployees.filter(e => e.connectionId === l.connectionId && !e.missingSince && (l.branchExternalId == null || e.branchIds.includes(l.branchExternalId)))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  const rows: { id: number; name: string | null; m?: CrocodialMapping }[] = users.map(u => ({ id: u.externalId, name: u.name, m: live.find(m => m.externalEmployeeId === u.externalId) }));
  live.filter(m => mine(m) && !rows.some(r => r.id === m.externalEmployeeId)).forEach(m => rows.push({ id: m.externalEmployeeId, name: m.externalName, m }));
  const statusOf = (m?: CrocodialMapping): [string, string] => !m ? ['Not mapped', 'text-[#64748B]']
    : !mine(m) ? [`Mapped to ${m.departmentName} ${divisionLabel(m.division)}`, 'text-[#64748B]']
    : m.status === 'PENDING' ? ['Pending', 'text-amber-700']
    : m.live ? ['Approved · In effect', 'text-emerald-700'] : ['Approved · Not in effect', 'text-amber-700'];
  const mapped = rows.filter(r => r.m && mine(r.m)).length;
  const notLive = live.some(m => mine(m) && m.status === 'APPROVED' && !m.live);
  const status = sync.find(s => s.connectionId === l.connectionId);
  const lastOk = status?.resources.map(r => r.lastOkAt).filter(Boolean).sort().pop() ?? null;
  const setFrom = (m: CrocodialMapping) => (from: string | null) => void run(`f-${m.id}`, () => crocodialApi.countMappingFrom(m.id, from),
    from ? `${m.profileName}'s activity now counts from ${from}.` : `${m.profileName}'s past activity now counts.`);
  const name = linkName(l);
  const th = 'px-3 py-2 text-left text-xs font-medium text-[#64748B] whitespace-nowrap';

  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 px-4 py-2.5 text-[13px] text-[#1E3A8A]" data-testid="croc-served-by">
        <span>{name} is served by <b className="font-semibold">{c?.name ?? 'an Admin account'}</b> · {branchName ? `branch ${branchName} (id ${l.branchExternalId})` : 'every branch (no branch chosen yet)'}</span>
        {linkBadge(l)}
        {c && !c.enabled ? <span className="text-xs text-amber-800">The account is switched off.</span> : null}
      </p>

      <Disclosure testId="croc-people" defaultOpen title="People" summary={`${mapped} mapped here · ${rows.filter(r => !r.m).length} not mapped`}>
        {notLive ? (
          <div className="mb-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span><b className="font-semibold">Approved mappings are not in effect yet.</b> The account or this department's link is switched off, so nothing is counted for them until both are on.</span>
          </div>
        ) : null}
        {!rows.length ? <p className="text-[13px] text-[#64748B]">No Crocodial users in {branchName ? 'this branch' : 'this account'} yet. Test the connection to read them.</p> : (
          <div className="relative overflow-x-auto rounded-lg border border-[#E5EAF1]">
            <table className="w-full min-w-[34rem] text-[13px]" data-testid="croc-people-table">
              <thead className="bg-slate-50"><tr><th className={th}>Crocodial user</th><th className={th}>CRM employee</th><th className={th}>Status</th><th className={th}><span className="sr-only">Action</span></th></tr></thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {rows.map(r => {
                  const [st, tone] = statusOf(r.m);
                  const manage = r.m && mine(r.m);
                  const isOpen = !!(r.m && open[r.m.id]);
                  return (
                    <React.Fragment key={r.id}>
                      <tr data-testid="croc-person">
                        <td className="px-3 py-2.5"><span className="font-medium text-[#172033]">{r.name || 'Crocodial user'}</span> <span className="text-xs text-[#64748B]">id {r.id}</span></td>
                        <td className="px-3 py-2.5">{r.m ? r.m.profileName : <span className="text-[#94A3B8]">—</span>}</td>
                        <td className={`px-3 py-2.5 ${tone}`}>{st}</td>
                        <td className="px-3 py-2.5 text-right">
                          {!r.m ? <button type="button" className={ui.btn.secondarySm} onClick={() => { setMapExt(r.id); requestAnimationFrame(() => formRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }}>Map</button>
                            : manage ? <button type="button" className={ui.btn.ghostSm} aria-expanded={isOpen} onClick={() => setOpen(o => ({ ...o, [r.m!.id]: !isOpen }))}>Manage</button> : null}
                        </td>
                      </tr>
                      {isOpen && r.m ? <tr><td colSpan={4} className="bg-slate-50/60 px-3 py-3"><MappingCard m={r.m} busy={busy} run={run} withDivision onCountFrom={setFrom(r.m)} /></td></tr> : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div ref={formRef} className={`${ui.panel} mt-4 space-y-3`}>
          <p className="text-[13px] font-semibold text-[#172033]">Propose a new mapping</p>
          <MappingForm key={`${l.id}|${mapExt ?? ''}`} data={data} connectionId={l.connectionId} departmentId={l.departmentId} departmentName={l.departmentName} division={l.division}
            initialExternalId={mapExt} onSaved={text => { setMapExt(undefined); onFlash(text); reload(); }} />
          <Hint icon={<Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />}>Not in the list? Add them as a team member of {l.departmentName} {divisionLabel(l.division)} first.</Hint>
        </div>
      </Disclosure>

      <Disclosure testId="croc-dept-sync" title="Sync" summary={status ? `Last complete read ${lastOk ? when(lastOk) : 'not yet'}` : 'No sync status yet'}>
        {status ? <SyncPanel status={status} busy={busy === `s-${l.connectionId}`}
          onSync={() => void run(`s-${l.connectionId}`, async () => onFlash(syncRunText(await crocodialApi.syncNow(l.connectionId))), undefined, AT)} />
          : <p className="text-[13px] text-[#64748B]">No sync status for this account yet.</p>}
      </Disclosure>

      <Disclosure testId="croc-dept-leads" title="Leads in the CRM pipeline" summary={`Leads read from ${c?.name ?? 'the account'}`}>
        <CrocodialLeadPipeline connectionId={l.connectionId} />
      </Disclosure>

      <Disclosure testId="croc-dept-settings" title="Settings" summary="Branch, stage, switch this department on or off">
        <div className="space-y-3 text-[13px]">
          <label className="flex flex-wrap items-center gap-2 text-slate-600">Crocodial branch
            <select className={`${ui.select} w-auto max-w-full`} aria-label={`Crocodial branch of ${name}`} value={l.branchExternalId ?? ''} disabled={busy !== null || !branches.length}
              onChange={e => { const v = Number(e.target.value); if (v) void run(`b-${l.id}`, async () => {
                const res = await crocodialApi.setDepartmentLinkBranch(l.id, v);
                const outside = res.mappedOutsideBranch.length ? ` Check ${res.mappedOutsideBranch.map(x => x.externalName ?? 'a mapping').join(', ')}: mapped from another branch.` : '';
                onFlash(`${name} now serves the branch ${branches.find(b => b.externalId === v)?.name ?? v}.${outside}`);
              }, undefined, AT); }}>
              {l.branchExternalId == null ? <option value="">Every branch (choose the one it serves…)</option> : null}
              {branches.map(b => <option key={b.externalId} value={b.externalId}>{b.name || 'Branch'} (id {b.externalId})</option>)}
            </select>
          </label>
          <p className="flex flex-wrap items-center gap-2 text-slate-600">Stage {linkBadge(l)} <span className="text-xs text-[#64748B]">Updated {when(l.updatedAt)}</span></p>
          {l.mdDisabledAt && !l.enabled ? <p className="text-xs text-[#64748B]">Switched off by you. A CEO cannot switch it back on.</p> : null}
          <button type="button" className={ui.btn.secondarySm} disabled={busy !== null} data-testid="croc-link-toggle"
            onClick={() => void run(`l-${l.id}`, () => crocodialApi.saveDepartmentLink({ connectionId: l.connectionId, departmentId: l.departmentId, division: l.division, enabled: !l.enabled, stage: l.stage }), undefined, AT)}>
            {l.enabled ? 'Switch off for this department' : 'Switch on for this department'}
          </button>
        </div>
      </Disclosure>
    </div>
  );
};

export default CrocodialDepartmentView;
