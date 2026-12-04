import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, Field, inputCls, selectCls } from '../team-member/pipeline/shared';

/**
 * Super Admin > Crocodial Integration > one connection (an Admin account): the Crocodial BRANCH is the context of sections 3 to 5.
 * Choosing a branch only changes what is shown: it never writes anything, never links a department and never switches anything on.
 * Linking a branch to a department + division and switching that link on are separate actions, each audited by the database.
 * Branch names and ids come from the account itself (the last Test connection); departments from the rollout the Super Admin allowed.
 */
export type CrocodialLink = CrocodialAdminOverview['departmentLinks'][number];
export const DIVISION_OPTIONS: { value: CrocodialDivision; label: string }[] = [{ value: 'SALES', label: 'Sales' }, { value: 'SUPPORT', label: 'Support' }];
export const divisionLabel = (d: CrocodialDivision | string) => (d === 'SUPPORT' ? 'Support' : 'Sales');
/** "NONE": the links that serve every branch (made before a branch was chosen); otherwise a Crocodial branch id as text. */
export const NO_BRANCH = 'NONE';
export const linkName = (l: Pick<CrocodialLink, 'departmentName' | 'division'>) => `${l.departmentName} · ${divisionLabel(l.division)}`;

type Branch = { externalId: number; name: string | null };
/** The links the selected branch context shows. */
export const linksOfBranch = (links: CrocodialLink[], sel: string) =>
  links.filter(l => (sel === NO_BRANCH ? l.branchExternalId == null : sel !== '' && l.branchExternalId === Number(sel)));
/** The branch shown first: one that already has a department, else the links with no branch, else the first branch. Never a guess about names. */
export const defaultBranchKey = (branches: Branch[], links: CrocodialLink[]): string => {
  const mapped = branches.find(b => links.some(l => l.branchExternalId === b.externalId));
  if (mapped) return String(mapped.externalId);
  if (links.some(l => l.branchExternalId == null)) return NO_BRANCH;
  return branches[0] ? String(branches[0].externalId) : '';
};

/** A searchable branch list: type to narrow it by name or id; the chosen branch always stays in the list. */
export const BranchPicker: React.FC<{ connectionId: string; branches: Branch[]; links: CrocodialLink[]; value: string; onChange: (v: string) => void }> = ({ connectionId, branches, links, value, onChange }) => {
  const [q, setQ] = useState('');
  const hasUnbranched = links.some(l => l.branchExternalId == null);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return branches.filter(b => !needle || (b.name ?? '').toLowerCase().includes(needle) || String(b.externalId).includes(needle) || String(b.externalId) === value);
  }, [branches, q, value]);
  const mappedTo = (id: number) => {
    const ls = links.filter(l => l.branchExternalId === id);
    return ls.length ? ls.map(linkName).join(', ') : 'not mapped';
  };
  return (
    <div className="grid gap-2 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-end" data-testid="croc-branch-picker">
      <Field label="Find a Crocodial branch" htmlFor={`croc-branch-q-${connectionId}`}>
        <span className="relative block">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input id={`croc-branch-q-${connectionId}`} className={`${inputCls} pl-8`} value={q} onChange={e => setQ(e.target.value)} placeholder="Name or id" autoComplete="off" />
        </span>
      </Field>
      <Field label={`Crocodial branch (${branches.length} in this account)`} htmlFor={`croc-branch-${connectionId}`}>
        <select id={`croc-branch-${connectionId}`} className={`${selectCls} w-full`} value={value} onChange={e => onChange(e.target.value)} data-testid="croc-branch-select">
          {!branches.length ? <option value="">No branches yet: Test the connection</option> : null}
          {hasUnbranched ? <option value={NO_BRANCH}>Not tied to a branch (serves every branch)</option> : null}
          {shown.map(b => <option key={b.externalId} value={String(b.externalId)}>{b.name || 'Branch'} (id {b.externalId}) · {mappedTo(b.externalId)}</option>)}
        </select>
      </Field>
    </div>
  );
};

/** 3. Departments this connection serves: the links of the selected branch, and linking one more (off). */
export const BranchLinks: React.FC<{
  data: CrocodialAdminOverview; connection: CrocodialConnection; sel: string; busy: string | null; mdOffText: string;
  run: (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => Promise<void>;
}> = ({ data, connection: c, sel, busy, mdOffText, run }) => {
  const allLinks = data.departmentLinks.filter(l => l.connectionId === c.id);
  const branches = data.externalBranches.filter(b => b.connectionId === c.id && !b.missingSince).map(b => ({ externalId: b.externalId, name: b.name }));
  const links = linksOfBranch(allLinks, sel);
  const branchName = branches.find(b => String(b.externalId) === sel)?.name ?? null;
  const [division, setDivision] = useState<CrocodialDivision>('SALES');
  const [dept, setDept] = useState('');
  // a department + division already linked on this connection (to any branch) is not offered again: linking it again would move that branch's link
  const offered = data.rollout.filter(r => r.allowed && r.division === division && !allLinks.some(l => l.departmentId === r.departmentId && l.division === division));
  const chosen = offered.some(r => r.departmentId === dept) ? dept : '';
  const branchId = sel !== '' && sel !== NO_BRANCH ? Number(sel) : null;
  const link = () => {
    if (!chosen || branchId === null) return;
    void run(`bl-${c.id}`, async () => {
      // linking creates the link OFF; choosing its branch is the second step; switching on is always its own action
      const made = await crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: chosen, division, enabled: false, stage: 'PILOT' });
      await crocodialApi.setDepartmentLinkBranch(made.id, branchId);
      setDept('');
    }, `Linked to ${branchName ?? `branch ${branchId}`}. It is switched off: switch it on when its people are mapped.`, c.id);
  };
  return (
    <div className="space-y-2" data-testid="croc-branch-links">
      <p className="text-xs font-bold text-slate-700">3. Departments this connection serves{branchName ? <span className="font-normal text-slate-500"> · branch {branchName} (id {sel})</span> : null}</p>
      {links.length ? links.map(l => {
        const mdOff = !!l.mdDisabledAt;
        return (
          <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="croc-link">
            <span className="min-w-0">{linkName(l)} <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${l.enabled ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{l.enabled ? `On · ${l.stage === 'PILOT' ? 'pilot' : 'production'}` : 'Linked, off'}</span>
              {mdOff && !l.enabled ? <span className="block text-xs text-slate-500">Switched off by you</span> : null}
              <span className="block text-xs text-slate-500">Updated {new Date(l.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
            {sel === NO_BRANCH && branches.length > 0 ? (
              <label className="text-xs text-slate-600 flex items-center gap-1.5">Crocodial branch
                <select className={selectCls} aria-label={`Crocodial branch of ${linkName(l)}`} value="" disabled={busy !== null}
                  onChange={e => { const v = Number(e.target.value); if (v) void run(`b-${l.id}`, () => crocodialApi.setDepartmentLinkBranch(l.id, v), `${linkName(l)} now serves the branch ${branches.find(b => b.externalId === v)?.name ?? v}.`, c.id); }}>
                  <option value="">Choose the branch it serves…</option>
                  {branches.map(b => <option key={b.externalId} value={b.externalId}>{b.name || 'Branch'} (id {b.externalId})</option>)}
                </select>
              </label>
            ) : null}
            <button type="button" className={btn.secondary} disabled={busy !== null} data-testid="croc-link-toggle"
              onClick={() => void run(`l-${l.id}`, () => crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: l.departmentId, division: l.division, enabled: !l.enabled, stage: l.stage }), undefined, c.id)}>
              {l.enabled ? 'Switch off' : 'Switch on'}
            </button>
            {mdOff && !l.enabled ? <span className="w-full text-[11px] text-slate-400">{mdOffText}</span> : null}
          </div>
        );
      }) : <p className="text-xs text-slate-500" data-testid="croc-branch-unmapped">{sel === NO_BRANCH ? 'Every link of this connection names a branch.' : branchId === null ? 'No branch yet: Test the connection to read the account’s branches.' : 'No CRM department is mapped to this branch yet. Linking one does not switch anything on.'}</p>}
      {branchId !== null ? (
        <div className="grid gap-2 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end rounded-lg bg-slate-50 p-2" data-testid="croc-link-form">
          <Field label="Division" htmlFor={`croc-link-div-${c.id}`}>
            <select id={`croc-link-div-${c.id}`} className={`${selectCls} w-full`} value={division} onChange={e => { setDivision(e.target.value as CrocodialDivision); setDept(''); }}>
              {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </Field>
          <Field label="CRM department" htmlFor={`croc-link-dept-${c.id}`}>
            <select id={`croc-link-dept-${c.id}`} className={`${selectCls} w-full`} value={chosen} onChange={e => setDept(e.target.value)}>
              <option value="">{offered.length ? 'Choose the department…' : `No department left to link for ${divisionLabel(division)}`}</option>
              {offered.map(r => <option key={r.departmentId} value={r.departmentId}>{r.departmentName}</option>)}
            </select>
          </Field>
          <button type="button" className={btn.primary} disabled={busy !== null || !chosen} onClick={link}>Link (stays off)</button>
          <p className="md:col-span-3 text-[11px] text-slate-500">
            Only departments allowed in 1. Rollout for {divisionLabel(division)} are listed, and one already linked on this connection is not offered again (its branch is changed in its own row).
            A department is never chosen for you from a similar name.
          </p>
        </div>
      ) : null}
    </div>
  );
};
