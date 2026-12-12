import React, { useMemo, useState } from 'react';
import { Building2, Info, Link2, Search } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialConnection, CrocodialDivision } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { confirmAction } from '../feedback/AppFeedback';
import { Badge, FormField, Hint, Step, ui } from './ui';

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
    <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-end" data-testid="croc-branch-picker">
      <FormField label="Find a Crocodial branch" htmlFor={`croc-branch-q-${connectionId}`}>
        <span className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input id={`croc-branch-q-${connectionId}`} className={`${ui.input} pl-9`} value={q} onChange={e => setQ(e.target.value)} placeholder="Name or id" autoComplete="off" />
        </span>
      </FormField>
      <FormField label={`Crocodial branch (${branches.length} in this account)`} htmlFor={`croc-branch-${connectionId}`}>
        <select id={`croc-branch-${connectionId}`} className={ui.select} value={value} onChange={e => onChange(e.target.value)} data-testid="croc-branch-select">
          {!branches.length ? <option value="">No branches yet: Test the connection</option> : null}
          {hasUnbranched ? <option value={NO_BRANCH}>Not tied to a branch (serves every branch)</option> : null}
          {shown.map(b => <option key={b.externalId} value={String(b.externalId)}>{b.name || 'Branch'} (id {b.externalId}) · {mappedTo(b.externalId)}</option>)}
        </select>
      </FormField>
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
  const branchId = sel !== '' && sel !== NO_BRANCH ? Number(sel) : null;
  const branchLabel = (id: number | null) => (id == null ? 'not tied to a branch' : `${branches.find(b => b.externalId === id)?.name ?? 'Branch'} (id ${id})`);
  // A branch serves one department per division (the database refuses a second one): name the one it already serves instead of offering a link
  // that would fail half-way.
  const servedHere = branchId === null ? undefined : allLinks.find(l => l.branchExternalId === branchId && l.division === division);
  // Every department allowed for this division. One already linked on this connection keeps its one link: it is offered as a MOVE of that link
  // to this branch (its own row, its people and its switch are kept), never as a second link. Hiding it would lose a link left without a branch.
  const offered = data.rollout.filter(r => r.allowed && r.division === division)
    .map(r => ({ ...r, existing: allLinks.find(l => l.departmentId === r.departmentId && l.division === division) }))
    .filter(r => !(r.existing && branchId !== null && r.existing.branchExternalId === branchId));
  const choice = offered.find(r => r.departmentId === dept);
  const chosen = choice && !servedHere ? dept : '';
  const link = () => {
    if (!choice || servedHere || branchId === null) return;
    const name = `${choice.departmentName} ${divisionLabel(division)}`;
    if (choice.existing) {
      const ex = choice.existing;
      void run(`bl-${c.id}`, async () => { await crocodialApi.setDepartmentLinkBranch(ex.id, branchId); setDept(''); },
        `${name} now serves ${branchName ?? `branch ${branchId}`} (it was ${branchLabel(ex.branchExternalId ?? null)}). Its switch and people are unchanged.`, c.id);
      return;
    }
    void run(`bl-${c.id}`, async () => {
      // linking creates the link OFF; choosing its branch is the second step; switching on is always its own action
      const made = await crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: choice.departmentId, division, enabled: false, stage: 'PILOT' });
      await crocodialApi.setDepartmentLinkBranch(made.id, branchId);
      setDept('');
    }, `Linked to ${branchName ?? `branch ${branchId}`}. It is switched off: switch it on when its people are mapped.`, c.id);
  };
  // Unlinking deletes this one link only (20270501000400); the database refuses it while the link is on or while people wait / are approved on it.
  const peopleOn = (l: CrocodialLink) => data.mappings.filter(m => m.connectionId === c.id && m.departmentId === l.departmentId && m.division === l.division
    && (m.status === 'PENDING' || m.status === 'APPROVED')).length;
  const unlink = async (l: CrocodialLink) => {
    if (!(await confirmAction({
      title: `Unlink ${linkName(l)}?`,
      description: `${linkName(l)} stops using ${c.name}. Only this department mapping is removed: you can link it again, to the right branch, straight away.`,
      details: [
        `Removed: the link of ${linkName(l)} to ${branchLabel(l.branchExternalId ?? null)}`,
        'Kept: the CRM department, the Crocodial branch, the connection and its token',
        'Kept: people mappings and their history, calls, leads, and every other department link',
      ],
      confirmLabel: 'Unlink', cancelLabel: 'Keep it', variant: 'destructive',
    }))) return;
    void run(`u-${l.id}`, () => crocodialApi.removeDepartmentLink(l.id), `${linkName(l)} unlinked. It can be linked again from "Link a department to this branch".`, c.id);
  };
  return (
    <Step n={3} title="Department mapping" testId="croc-branch-links"
      hint={branchName ? <>CRM departments served by branch <span className="text-slate-700">{branchName} (id {sel})</span>. A link starts switched off.</> : 'The CRM departments this connection serves. A link starts switched off.'}>
      <div className="space-y-2">
        {links.length ? links.map(l => {
          const mdOff = !!l.mdDisabledAt;
          return (
            <div key={l.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 px-4 py-3 text-sm" data-testid="croc-link">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><Building2 className="h-4 w-4" aria-hidden /></span>
              <span className="min-w-0 flex-1 basis-48">
                <span className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-900">{linkName(l)}</span>
                  <Badge tone={l.enabled ? 'success' : 'neutral'}>{l.enabled ? `On · ${l.stage === 'PILOT' ? 'pilot' : 'production'}` : 'Linked, off'}</Badge></span>
                {mdOff && !l.enabled ? <span className="mt-0.5 block text-xs text-slate-500">Switched off by you</span> : null}
                <span className="mt-0.5 block text-xs text-slate-500">Updated {new Date(l.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </span>
              {sel === NO_BRANCH && branches.length > 0 ? (
                <label className="flex items-center gap-2 text-[13px] text-slate-600">Crocodial branch
                  <select className={`${ui.select} w-auto`} aria-label={`Crocodial branch of ${linkName(l)}`} value="" disabled={busy !== null}
                    onChange={e => { const v = Number(e.target.value); if (v) void run(`b-${l.id}`, () => crocodialApi.setDepartmentLinkBranch(l.id, v), `${linkName(l)} now serves the branch ${branches.find(b => b.externalId === v)?.name ?? v}.`, c.id); }}>
                    <option value="">Choose the branch it serves…</option>
                    {branches.map(b => <option key={b.externalId} value={b.externalId}>{b.name || 'Branch'} (id {b.externalId})</option>)}
                  </select>
                </label>
              ) : null}
              <button type="button" className={ui.btn.secondarySm} disabled={busy !== null} data-testid="croc-link-toggle"
                onClick={() => void run(`l-${l.id}`, () => crocodialApi.saveDepartmentLink({ connectionId: c.id, departmentId: l.departmentId, division: l.division, enabled: !l.enabled, stage: l.stage }), undefined, c.id)}>
                {l.enabled ? 'Switch off' : 'Switch on'}
              </button>
              <button type="button" className={ui.btn.dangerSm} disabled={busy !== null || l.enabled || peopleOn(l) > 0} data-testid="croc-link-remove"
                aria-label={`Unlink ${linkName(l)}`} title={l.enabled ? 'Switch it off to unlink it' : peopleOn(l) > 0 ? 'Reject or revoke its people first' : undefined}
                onClick={() => void unlink(l)}>
                Unlink
              </button>
              {l.enabled ? <span className="w-full text-xs text-slate-400" data-testid="croc-link-remove-hint">Switch it off to unlink it.</span>
                : peopleOn(l) > 0 ? <span className="w-full text-xs text-slate-400" data-testid="croc-link-remove-hint">{peopleOn(l)} {peopleOn(l) === 1 ? 'person is' : 'people are'} waiting or approved on this link: reject or revoke them in People mapping before unlinking.</span> : null}
              {mdOff && !l.enabled ? <span className="w-full text-xs text-slate-400">{mdOffText}</span> : null}
            </div>
          );
        }) : (
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-4 py-4 text-[13px] text-slate-500" data-testid="croc-branch-unmapped">
            <Building2 className="h-4 w-4 shrink-0" aria-hidden />
            {sel === NO_BRANCH ? 'Every link of this connection names a branch.' : branchId === null ? 'No branch yet: Test the connection to read the account’s branches.' : 'No CRM department is mapped to this branch yet. Linking one does not switch anything on.'}
          </div>
        )}
      </div>
      {branchId !== null ? (
        <div className={`${ui.panel} mt-5 space-y-3`} data-testid="croc-link-form">
          <p className="text-[13px] font-semibold text-slate-900">Link a department to this branch</p>
          <div className="grid gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end">
            <FormField label="Division" htmlFor={`croc-link-div-${c.id}`}>
              <select id={`croc-link-div-${c.id}`} className={ui.select} value={division} onChange={e => { setDivision(e.target.value as CrocodialDivision); setDept(''); }}>
                {DIVISION_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </FormField>
            <FormField label="CRM department" htmlFor={`croc-link-dept-${c.id}`}>
              <select id={`croc-link-dept-${c.id}`} className={ui.select} value={chosen} disabled={!!servedHere} onChange={e => setDept(e.target.value)}>
                <option value="">{servedHere ? `This branch already serves ${servedHere.departmentName}` : offered.length ? 'Choose the department…' : `No department allowed for ${divisionLabel(division)} in 1. Rollout`}</option>
                {offered.map(r => <option key={r.departmentId} value={r.departmentId}>{r.departmentName}{r.existing ? ` (linked: ${branchLabel(r.existing.branchExternalId ?? null)})` : ''}</option>)}
              </select>
            </FormField>
            <button type="button" className={ui.btn.primary} disabled={busy !== null || !chosen} onClick={link}><Link2 className="h-4 w-4" aria-hidden />{choice?.existing && !servedHere ? 'Move to this branch' : 'Link (stays off)'}</button>
          </div>
          {servedHere ? (
            <p className="text-[13px] text-amber-800" role="status" data-testid="croc-link-served">
              This branch already serves {linkName(servedHere)}. A branch serves one department per division: choose another branch, or move {servedHere.departmentName} first.
            </p>
          ) : null}
          <Hint icon={<Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />}>
            Departments allowed in 1. Rollout for {divisionLabel(division)} are listed. One already linked on this connection shows where it is linked; choosing it moves
            that link here (its switch and people are kept). A department is never chosen for you from a similar name.
          </Hint>
        </div>
      ) : null}
    </Step>
  );
};
