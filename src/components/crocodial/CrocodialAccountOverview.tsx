import React, { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, Building2, Users } from 'lucide-react';
import type { CrocodialAccount } from '../../../shared/contracts';
import { ApiError } from '../../lib/api/client';
import { crocodialApi } from '../../lib/api/endpoints';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { Paged } from '../common/Paged';

/**
 * Super Admin > Crocodial Integration > one connection: what the whole Crocodial account holds (branches, people, synced leads and calls)
 * and how much of it is mapped to a CRM department / person. Read-only: mapping is done in the sections above, by Crocodial id.
 * It is loaded on request (not with the page) because it reads every synced row of the account.
 * The Crocodial hierarchy shown here (branch, user) is information only and never grants anything in the CRM.
 */
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const Stat: React.FC<{ label: string; value: number; warn?: boolean }> = ({ label, value, warn }) => (
  <div className={`rounded-lg border px-3 py-2 ${warn && value > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
    <p className="text-[11px] text-slate-500">{label}</p>
    <p className="text-base font-bold text-slate-900">{value.toLocaleString('en-IN')}</p>
  </div>
);

export const CrocodialAccountOverview: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const [account, setAccount] = useState<CrocodialAccount | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [mapFilter, setMapFilter] = useState<'ALL' | 'MAPPED' | 'UNMAPPED'>('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setAccount(await crocodialApi.account(connectionId)); } catch (e) { setError(errText(e)); } finally { setLoading(false); }
  }, [connectionId]);

  const employees = useMemo(() => {
    if (!account) return [];
    const needle = q.trim().toLowerCase();
    return account.employees.filter(e => {
      if (branchFilter === 'NONE' ? e.branchIds.length > 0 : branchFilter !== 'ALL' && !e.branchIds.includes(Number(branchFilter))) return false;
      if (mapFilter === 'MAPPED' && e.mappingStatus !== 'APPROVED') return false;
      if (mapFilter === 'UNMAPPED' && e.mappingStatus === 'APPROVED') return false;
      return !needle || (e.name ?? '').toLowerCase().includes(needle) || String(e.id).includes(needle) || e.branchNames.some(b => b.toLowerCase().includes(needle));
    });
  }, [account, q, branchFilter, mapFilter]);

  if (!open) {
    return (
      <div>
        <button type="button" className={btn.secondary} data-testid="croc-account-open" onClick={() => { setOpen(true); void load(); }}>
          <Building2 className="inline w-3.5 h-3.5 mr-1" aria-hidden /> Account overview (branches and people)
        </button>
      </div>
    );
  }

  const c = account?.counts;
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3 min-w-0" data-testid="croc-account">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-700">Account overview</p>
        <div className="flex gap-2">
          <button type="button" className={btn.secondary} disabled={loading} onClick={() => void load()}>{loading ? 'Loading…' : 'Reload'}</button>
          <button type="button" className={btn.secondary} onClick={() => setOpen(false)}>Hide</button>
        </div>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {loading && !account ? <Spinner /> : null}
      {account && c ? (
        <>
          <p className="text-xs text-slate-500">
            {account.accountLabel ? `${account.accountLabel} · ` : ''}Last sync: {when(account.lastSyncAt)} · last success: {when(account.lastSuccessAt)}{account.timezone ? ` · ${account.timezone}` : ''}
          </p>
          {account.lastError ? <p className="text-xs text-rose-700" role="alert">{account.lastError}</p> : null}

          {account.overlaps.length ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" role="alert" data-testid="croc-overlaps">
              <p className="font-semibold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" aria-hidden /> Another connection reads the same Crocodial users or branches</p>
              <ul className="mt-1 list-disc pl-4">
                {account.overlaps.map(o => <li key={o.connectionId}>{o.name}: {o.sharedEmployees} shared users, {o.sharedBranches} shared branches. Nothing is merged; check that two tokens are not of one account.</li>)}
              </ul>
            </div>
          ) : null}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="croc-account-counts">
            <Stat label="Branches" value={c.branches} />
            <Stat label="Branches mapped to a department" value={c.mappedBranches} />
            <Stat label="Branches not mapped" value={c.unmappedBranches} warn />
            <Stat label="Users" value={c.employees} />
            <Stat label="Users mapped to a CRM person" value={c.mappedEmployees} />
            <Stat label="Users not mapped" value={c.unmappedEmployees} warn />
            <Stat label="Leads synced" value={c.leads} />
            <Stat label="Calls synced" value={c.calls} />
          </div>
          {c.unattributedLeads || c.unattributedCalls ? (
            <p className="text-xs text-slate-600">{c.unattributedLeads.toLocaleString('en-IN')} leads and {c.unattributedCalls.toLocaleString('en-IN')} calls belong to users who are not mapped; only integration admins can see them, never a department dashboard.</p>
          ) : null}
          {!account.managersAvailable ? <p className="text-xs text-slate-500" data-testid="croc-no-managers">Crocodial’s Outbound API does not return managers, branch heads or roles in the fields this integration reads, so none is shown or guessed.</p> : null}

          <div className="space-y-1">
            <p className="text-xs font-bold text-slate-700">Branches</p>
            {!account.branches.length ? <p className="text-xs text-slate-500">No branch has been read yet. Use “Test connection”.</p> : (
              <Paged items={account.branches} noun="branches">{rows => (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Id</th><th className="pr-2">Branch</th><th className="pr-2">Status</th><th className="pr-2">Users</th><th className="pr-2">Leads</th><th className="pr-2">Calls</th><th>CRM department</th></tr></thead>
                    <tbody>
                      {rows.map(b => (
                        <tr key={b.id} className="border-t border-slate-100" data-testid="croc-account-branch">
                          <td className="py-1 pr-2 font-mono">{b.id}</td>
                          <td className="pr-2">{b.name ?? '—'}{b.missing ? <span className="ml-1 text-amber-700">(no longer in Crocodial)</span> : null}</td>
                          <td className="pr-2">{b.status ?? '—'}</td>
                          <td className="pr-2">{b.employees}</td><td className="pr-2">{b.leads}</td><td className="pr-2">{b.calls}</td>
                          <td>{b.link
                            ? <>{b.link.departmentName} · Sales {b.link.enabled ? '' : '(off)'}{b.link.viaEveryBranch ? <span className="text-amber-700"> · no branch chosen</span> : null}</>
                            : <span className="text-amber-700">Not mapped</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}</Paged>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-700 flex items-center gap-1"><Users className="w-3.5 h-3.5" aria-hidden /> Users</p>
            <div className="flex flex-wrap gap-2">
              <input className={`${inputCls} max-w-xs`} aria-label="Search users" placeholder="Search by name, id or branch" value={q} onChange={e => setQ(e.target.value)} />
              <select className={`${selectCls} max-w-[12rem]`} aria-label="Filter by branch" value={branchFilter} onChange={e => setBranchFilter(e.target.value)}>
                <option value="ALL">All branches</option>
                <option value="NONE">No branch</option>
                {account.branches.map(b => <option key={b.id} value={String(b.id)}>{b.name ?? b.id}</option>)}
              </select>
              <select className={`${selectCls} max-w-[12rem]`} aria-label="Filter by mapping" value={mapFilter} onChange={e => setMapFilter(e.target.value as typeof mapFilter)}>
                <option value="ALL">Mapped and not mapped</option>
                <option value="MAPPED">Mapped</option>
                <option value="UNMAPPED">Not mapped</option>
              </select>
            </div>
            {!employees.length ? <p className="text-xs text-slate-500">{account.employees.length ? 'No user matches the filters.' : 'No user has been read yet.'}</p> : (
              <Paged items={employees} noun="users">{rows => (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Id</th><th className="pr-2">Name</th><th className="pr-2">Active</th><th className="pr-2">Branches</th><th className="pr-2">Leads</th><th className="pr-2">Calls</th><th>CRM person</th></tr></thead>
                    <tbody>
                      {rows.map(e => (
                        <tr key={e.id} className="border-t border-slate-100" data-testid="croc-account-employee">
                          <td className="py-1 pr-2 font-mono">{e.id}</td>
                          <td className="pr-2">{e.name ?? '—'}{e.missing ? <span className="ml-1 text-amber-700">(no longer in Crocodial)</span> : null}</td>
                          <td className="pr-2">{e.isActive === null ? '—' : e.isActive ? 'Yes' : 'No'}</td>
                          <td className="pr-2">{e.branchNames.length ? e.branchNames.join(', ') : '—'}</td>
                          <td className="pr-2">{e.leads}</td><td className="pr-2">{e.calls}</td>
                          <td>{e.mappingStatus === 'APPROVED' ? <>{e.mappedTo}{e.mappedDepartment ? ` · ${e.mappedDepartment}` : ''}</>
                            : e.mappingStatus === 'PENDING' ? <span className="text-amber-700">Waiting for approval</span> : <span className="text-slate-500">Not mapped</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}</Paged>
            )}
          </div>

          {account.syncErrors.length ? (
            <div className="space-y-1" data-testid="croc-account-errors">
              <p className="text-xs font-bold text-slate-700">Latest sync problems</p>
              <ul className="text-xs text-rose-700 list-disc pl-4">{account.syncErrors.map((s, i) => <li key={i}>{s.resource}: {s.error} <span className="text-slate-500">({when(s.at)})</span></li>)}</ul>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
};
