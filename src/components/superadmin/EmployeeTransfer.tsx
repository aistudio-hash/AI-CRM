import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Inbox, RefreshCw, Search, UserCog } from 'lucide-react';
import {
  SALES_SUB_ROLES, SALES_SUB_ROLE_LABELS,
  type EmployeeTransferDestinations, type EmployeeTransferHistoryItem, type EmployeeTransferHistoryList, type EmployeeTransferImpact, type EmployeeTransferList,
  type EmployeeTransferPerson, type EmployeeTransferPlan, type EmployeeTransferRow, type EmployeeTransferSide, type Role
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { employeeTransferApi, type EmployeeTransferPlacement } from '../../lib/api/endpoints';
import { ROLE_LABELS } from '../../lib/auth/roleMapping';
import { PageTitle } from '../layout/shell';
import { ReassignWorkDialog } from './EmployeeReassignWork';
import { btn, Dialog, ErrorBanner, Field, inputCls, Pill, selectCls, Spinner, type Tone } from '../team-member/pipeline/shared';

type Placeable = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
const PLACEABLE: Placeable[] = ['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD'];
const PAGE_SIZE = 20;
const roleLabel = (r: string | null | undefined) => (r ? (ROLE_LABELS as Record<string, string>)[r] ?? r : '');
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '';
const day = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
/** today's date in India, as the database counts it */
const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const name = (p: EmployeeTransferPerson | null | undefined) => p?.name ?? '';
const STATUS_TONE: Record<string, Tone> = { PENDING: 'orange', COMPLETED: 'green', CANCELLED: 'slate', REJECTED: 'red' };
const STATUS_LABEL: Record<string, string> = { PENDING: 'Pending', COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Rejected' };
const SIDE_LABEL: Record<string, string> = { SALES: 'Sales', SUPPORT: 'Support' };

/** every CEO that looks after any department, once (the CEO filter and the first step of the transfer form) */
function ceosOf(dest: EmployeeTransferDestinations | null): EmployeeTransferPerson[] {
  const seen = new Map<string, EmployeeTransferPerson>();
  for (const d of dest?.departments ?? []) for (const c of [d.ceo, d.ceoSales, d.ceoSupport]) if (c) seen.set(c.id, c);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const Pager: React.FC<{ page: number; pageSize: number; total: number; onPage: (p: number) => void; what: string }> = ({ page, pageSize, total, onPage, what }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600" aria-label={`${what} pages`}>
      <span data-testid="et-count">{total} {what} · page {Math.min(page, pages)} of {pages}</span>
      <span className="flex gap-2">
        <button type="button" className={btn.secondary} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button type="button" className={btn.secondary} disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </span>
    </nav>
  );
};

/**
 * Super Admin > Company > Employee transfer (migration 20270503000200; docs/EMPLOYEE_TRANSFER.md): move an employee to another department with the
 * same account and history. The database checks the role and every rule and refuses what is not allowed; this screen shows the summary the
 * Super Admin confirms. Customers, tickets, Relationship Manager assignments, onboarding and revenue attribution never move with the person.
 */
export const EmployeeTransfer: React.FC = () => {
  const [view, setView] = useState<'employees' | 'history'>('employees');
  const [dest, setDest] = useState<EmployeeTransferDestinations | null>(null);
  const [destError, setDestError] = useState('');
  const [notice, setNotice] = useState('');
  const [stamp, setStamp] = useState(0);
  const [transferring, setTransferring] = useState<EmployeeTransferRow | null>(null);
  const [reassigning, setReassigning] = useState<{ id: string; name: string } | null>(null);

  const loadDest = useCallback(async () => {
    setDestError('');
    try { setDest(await employeeTransferApi.destinations()); } catch (e) { setDest(null); setDestError(errorMessage(e)); }
  }, []);
  useEffect(() => { void loadDest(); }, [loadDest]);
  const ceos = useMemo(() => ceosOf(dest), [dest]);

  return (
    <div className="space-y-5" data-testid="employee-transfer">
      <PageTitle
        title="Employee transfer"
        subtitle="Move an employee to another department. The account, sign-in and history stay. Customers, tickets, Relationship Manager assignments, onboarding and revenue attribution do not move with the person."
        actions={<button type="button" className={btn.secondary} onClick={() => { void loadDest(); setStamp(s => s + 1); }}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Reload</button>}
      />
      {notice && <p role="status" data-testid="et-notice" className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
      {destError && (
        <div className="space-y-1">
          <ErrorBanner message={destError} onRetry={() => void loadDest()} />
          <p className="text-[11px] text-slate-500">If this keeps failing, the database migration 20270503000200_employee_transfer.sql may not have been run yet.</p>
        </div>
      )}
      <div role="tablist" aria-label="Employee transfer" className="flex gap-2">
        {([['employees', 'Employees'], ['history', 'Transfer history']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} data-testid={`et-tab-${id}`}
            className={view === id ? btn.primary : btn.secondary} onClick={() => setView(id)}>{label}</button>
        ))}
      </div>
      {dest && view === 'employees' && <EmployeeList key={stamp} dest={dest} ceos={ceos} onTransfer={e => { setNotice(''); setTransferring(e); }} onReassign={e => { setNotice(''); setReassigning({ id: e.id, name: e.name }); }} />}
      {dest && view === 'history' && <HistoryView key={stamp} dest={dest} ceos={ceos} onChanged={text => setNotice(text)} />}
      {!dest && !destError && <Spinner />}
      {dest && transferring && (
        <TransferDialog
          employee={transferring}
          dest={dest}
          ceos={ceos}
          onClose={() => setTransferring(null)}
          onDone={text => { setTransferring(null); setNotice(text); setStamp(s => s + 1); void loadDest(); }}
          onReassign={() => { setReassigning({ id: transferring.id, name: transferring.name }); setTransferring(null); }}
        />
      )}
      {reassigning && <ReassignWorkDialog employee={reassigning} onClose={() => setReassigning(null)} onDone={text => { setNotice(text); setStamp(s => s + 1); }} />}
    </div>
  );
};

// ---- the employees --------------------------------------------------------------------------------------------------------------------

const EmployeeList: React.FC<{ dest: EmployeeTransferDestinations; ceos: EmployeeTransferPerson[]; onTransfer: (e: EmployeeTransferRow) => void; onReassign: (e: EmployeeTransferRow) => void }> = ({ dest, ceos, onTransfer, onReassign }) => {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [ceoId, setCeoId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [role, setRole] = useState('');
  const [teamId, setTeamId] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<EmployeeTransferList | null>(null);
  const [error, setError] = useState('');
  const teams = useMemo(() => dest.departments.find(d => d.id === departmentId)?.teams ?? dest.departments.flatMap(d => d.teams.map(t => ({ ...t, name: `${d.name} · ${t.name}` }))), [dest, departmentId]);

  // typing waits a moment so every key is not a request
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    setError('');
    try {
      setData(await employeeTransferApi.employees({
        search: q || undefined, ceoId: ceoId || undefined, departmentId: departmentId || undefined, role: role || undefined, teamId: teamId || undefined, status: status || undefined, page, pageSize: PAGE_SIZE
      }));
    } catch (e) { setData(null); setError(errorMessage(e)); }
  }, [q, ceoId, departmentId, role, teamId, status, page]);
  useEffect(() => { void load(); }, [load]);
  const filter = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => { set(e.target.value); setPage(1); };

  return (
    <section aria-label="Employees" className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" aria-hidden="true" />
          <input type="search" aria-label="Search employees" placeholder="Search name, e-mail or ID" className={`${inputCls} !pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select aria-label="Filter by CEO" className={selectCls} value={ceoId} onChange={filter(setCeoId)}>
          <option value="">All CEOs</option>{ceos.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Filter by department" className={selectCls} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setTeamId(''); setPage(1); }}>
          <option value="">All departments</option>{dest.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="Filter by role" className={selectCls} value={role} onChange={filter(setRole)}>
          <option value="">All roles</option>{PLACEABLE.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
        <select aria-label="Filter by team" className={selectCls} value={teamId} onChange={filter(setTeamId)}>
          <option value="">All teams</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select aria-label="Filter by status" className={selectCls} value={status} onChange={filter(setStatus)}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option>
        </select>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <div className="relative overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-xs" data-testid="et-employees">
              <thead className="text-left text-slate-500"><tr>
                {['Employee', 'ID', 'CEO', 'Department', 'Role', 'Department Head', 'Team Lead', 'Team', 'Status', ''].map(h => <th key={h || 'action'} className="px-3 py-2 font-semibold whitespace-nowrap">{h || <span className="sr-only">Action</span>}</th>)}
              </tr></thead>
              <tbody>
                {data.items.length === 0 && <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-500">No employee matches.</td></tr>}
                {data.items.map(e => (
                  <tr key={e.id} className="border-t border-slate-100" data-testid={`et-row-${e.email}`}>
                    <td className="px-3 py-2"><div className="font-semibold text-slate-800">{e.name}</div><div className="text-[11px] text-slate-500">{e.email}</div></td>
                    <td className="px-3 py-2 font-mono text-[11px]">{e.employeeId}</td>
                    <td className="px-3 py-2">{name(e.ceo) || <span className="text-slate-400">None</span>}</td>
                    <td className="px-3 py-2">{e.department}</td>
                    <td className="px-3 py-2">{e.isCeo ? 'CEO' : roleLabel(e.role)}</td>
                    <td className="px-3 py-2">{name(e.departmentHead) || <span className="text-slate-400">None</span>}</td>
                    <td className="px-3 py-2">{name(e.teamLead) || <span className="text-slate-400">None</span>}</td>
                    <td className="px-3 py-2">{e.team ?? <span className="text-slate-400">None</span>}{e.division ? <span className="text-slate-400"> · {SIDE_LABEL[e.division]}</span> : null}</td>
                    <td className="px-3 py-2">{e.pendingTransfer ? <Pill tone="orange">Transfer pending</Pill> : <Pill tone={e.status === 'ACTIVE' ? 'green' : 'slate'}>{e.status === 'ACTIVE' ? 'Active' : e.status.charAt(0) + e.status.slice(1).toLowerCase()}</Pill>}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button type="button" className={`${btn.secondary} mr-2`} disabled={e.status !== 'ACTIVE' || e.isCeo} onClick={() => onReassign(e)}
                        title={e.isCeo ? 'A CEO is not transferred here' : e.status !== 'ACTIVE' ? 'Only an active employee\'s work is reassigned' : 'Give this person\'s customers and open tickets to colleagues'}
                        aria-label={`Reassign work of ${e.name}`}>
                        <Inbox className="w-4 h-4" aria-hidden="true" /> Reassign work
                      </button>
                      <button type="button" className={btn.primary} disabled={!e.canTransfer || e.pendingTransfer} onClick={() => onTransfer(e)}
                        title={e.isCeo ? 'A CEO is not transferred here' : e.pendingTransfer ? 'A transfer is already pending: cancel it in the history first' : !e.canTransfer ? 'Only an active employee can be transferred' : undefined}
                        aria-label={`Transfer ${e.name}`}>
                        <UserCog className="w-4 h-4" aria-hidden="true" /> Transfer
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} what="employees" />
        </>
      )}
    </section>
  );
};

// ---- the history ----------------------------------------------------------------------------------------------------------------------

const place = (ceo: EmployeeTransferPerson | null, dept: string | null, role: string | null, team: string | null, lead: EmployeeTransferPerson | null) =>
  [dept, roleLabel(role), team, lead ? `Team Lead ${lead.name}` : null, ceo ? `CEO ${ceo.name}` : null].filter(Boolean).join(' · ');

const HistoryView: React.FC<{ dest: EmployeeTransferDestinations; ceos: EmployeeTransferPerson[]; onChanged: (text: string) => void }> = ({ dest, ceos, onChanged }) => {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [ceoId, setCeoId] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<EmployeeTransferHistoryList | null>(null);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    setError('');
    try { setData(await employeeTransferApi.history({ search: q || undefined, status: status || undefined, departmentId: departmentId || undefined, ceoId: ceoId || undefined, page, pageSize: PAGE_SIZE })); }
    catch (e) { setData(null); setError(errorMessage(e)); }
  }, [q, status, departmentId, ceoId, page]);
  useEffect(() => { void load(); }, [load]);

  const cancel = async (h: EmployeeTransferHistoryItem) => {
    setBusy(true); setCancelError('');
    try {
      await employeeTransferApi.cancel(h.id, note.trim() || null);
      setCancelling(null); setNote('');
      onChanged(`The transfer of ${h.employeeName} was cancelled.`);
      await load();
    } catch (e) { setCancelError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <section aria-label="Transfer history" className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" aria-hidden="true" />
          <input type="search" aria-label="Search the history" placeholder="Search name, e-mail or reason" className={`${inputCls} !pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select aria-label="History status" className={selectCls} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select aria-label="History department" className={selectCls} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setPage(1); }}>
          <option value="">All departments</option>{dest.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="History CEO" className={selectCls} value={ceoId} onChange={e => { setCeoId(e.target.value); setPage(1); }}>
          <option value="">All CEOs</option>{ceos.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <div className="relative overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-xs" data-testid="et-history">
              <thead className="text-left text-slate-500"><tr>
                {['Employee', 'Status', 'From', 'To', 'Effective', 'Reason', 'Started by', 'Completed by', ''].map(h => <th key={h || 'action'} className="px-3 py-2 font-semibold whitespace-nowrap">{h || <span className="sr-only">Action</span>}</th>)}
              </tr></thead>
              <tbody>
                {data.items.length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">No transfer has been recorded yet.</td></tr>}
                {data.items.map(h => (
                  <React.Fragment key={h.id}>
                    <tr className="border-t border-slate-100 align-top" data-testid={`et-hist-${h.id}`}>
                      <td className="px-3 py-2"><div className="font-semibold text-slate-800">{h.employeeName}</div><div className="text-[11px] text-slate-500">{h.employeeEmail}</div></td>
                      <td className="px-3 py-2"><Pill tone={STATUS_TONE[h.status] ?? 'slate'}>{STATUS_LABEL[h.status] ?? h.status}</Pill></td>
                      <td className="px-3 py-2 min-w-[11rem]">{place(h.fromCeo, h.fromDepartment, h.fromRole, h.fromTeam, h.fromTeamLead)}</td>
                      <td className="px-3 py-2 min-w-[11rem]">{place(h.toCeo, h.toDepartment, h.toRole, h.toTeam, h.toTeamLead)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{day(h.effectiveDate)}</td>
                      <td className="px-3 py-2 min-w-[10rem]">{h.reason}{h.remarks && <div className="text-[11px] text-slate-500">{h.remarks}</div>}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{name(h.initiatedBy) || 'Unknown'}<div className="text-[11px] text-slate-500">{when(h.initiatedAt)}</div></td>
                      <td className="px-3 py-2 min-w-[9rem]">
                        {h.decidedAt ? <>{name(h.decidedBy) || 'The daily job'}<div className="text-[11px] text-slate-500">{when(h.decidedAt)}</div></> : <span className="text-slate-400">Waiting for {day(h.effectiveDate)}</span>}
                        {h.statusReason && <div className="text-[11px] text-slate-600" data-testid="et-status-reason">{h.statusReason}</div>}
                        {h.accessRevoked && h.accessRevoked.length > 0 && <div className="text-[11px] text-slate-500">{h.accessRevoked.length} old access grant(s) revoked</div>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {h.status === 'PENDING' && <button type="button" className={btn.danger} aria-label={`Cancel the transfer of ${h.employeeName}`} onClick={() => { setCancelling(cancelling === h.id ? null : h.id); setNote(''); setCancelError(''); }}>Cancel transfer</button>}
                      </td>
                    </tr>
                    {cancelling === h.id && (
                      <tr className="bg-slate-50"><td colSpan={9} className="px-3 py-3">
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="grow max-w-md"><Field label="Note (optional, kept in the history)" htmlFor={`et-cancel-${h.id}`}>
                            <input id={`et-cancel-${h.id}`} className={inputCls} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
                          </Field></div>
                          <button type="button" className={btn.danger} disabled={busy} onClick={() => void cancel(h)}>{busy ? 'Cancelling…' : 'Cancel this transfer'}</button>
                          <button type="button" className={btn.secondary} onClick={() => setCancelling(null)}>Keep it</button>
                        </div>
                        {cancelError && <div className="mt-2"><ErrorBanner message={cancelError} /></div>}
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} what="transfers" />
        </>
      )}
    </section>
  );
};

// ---- the transfer ---------------------------------------------------------------------------------------------------------------------

const SideBox: React.FC<{ title: string; s: EmployeeTransferSide; testId: string }> = ({ title, s, testId }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1" data-testid={testId}>
    <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</h4>
    <dl className="grid grid-cols-[7.5rem_1fr] gap-x-2 gap-y-0.5 text-xs">
      <dt className="text-slate-500">CEO</dt><dd>{name(s.ceo) || 'None'}</dd>
      <dt className="text-slate-500">Department</dt><dd>{s.department ?? ''}</dd>
      <dt className="text-slate-500">Role</dt><dd>{roleLabel(s.role)}{s.division ? ` (${SIDE_LABEL[s.division]})` : ''}</dd>
      <dt className="text-slate-500">Team</dt><dd>{s.team ?? 'None'}</dd>
      <dt className="text-slate-500">Department Head</dt><dd>{name(s.departmentHead) || 'None'}</dd>
      <dt className="text-slate-500">Team Lead</dt><dd>{name(s.teamLead) || 'None'}</dd>
    </dl>
  </div>
);

const WORK: [keyof EmployeeTransferImpact, string][] = [
  ['customersOwned', 'customers owned'], ['customersAsMember', 'customers as Support Team Member'], ['customersAsLead', 'customers as Support Team Lead'],
  ['customersAsVerifier', 'unfinished Meta verifications'], ['openTickets', 'open tickets assigned'], ['openTasks', 'open tasks'],
  ['directReports', 'Team Members reporting to them'], ['reportsToReview', 'reports waiting for their review'], ['conversations', 'chat conversations']
];

const TransferDialog: React.FC<{
  employee: EmployeeTransferRow; dest: EmployeeTransferDestinations; ceos: EmployeeTransferPerson[]; onClose: () => void; onDone: (text: string) => void; onReassign: () => void;
}> = ({ employee, dest, ceos, onClose, onDone, onReassign }) => {
  const [ceoFilter, setCeoFilter] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [role, setRole] = useState<Placeable>((PLACEABLE as string[]).includes(employee.role) ? (employee.role as Placeable) : 'TEAM_MEMBER');
  const [teamId, setTeamId] = useState('');
  const [leadId, setLeadId] = useState('');
  const [successorId, setSuccessorId] = useState('');
  const [salesRole, setSalesRole] = useState('');
  const [side, setSide] = useState<'' | 'SALES' | 'SUPPORT'>('');
  const [date, setDate] = useState(todayIst());
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [plan, setPlan] = useState<EmployeeTransferPlan | null>(null);
  const [impact, setImpact] = useState<EmployeeTransferImpact | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<'check' | 'save' | null>(null);
  const [error, setError] = useState('');
  // any change to the form makes an earlier summary stale: it must be looked at again
  const touch = () => { setPlan(null); setConfirmed(false); setError(''); };

  const departments = useMemo(() => dest.departments.filter(d => d.id !== employee.departmentId && (
    ceoFilter === '' ? true : ceoFilter === 'none' ? !d.ceo && !d.ceoSales && !d.ceoSupport : [d.ceo, d.ceoSales, d.ceoSupport].some(c => c?.id === ceoFilter))), [dest, ceoFilter, employee.departmentId]);
  const department = dest.departments.find(d => d.id === departmentId) ?? null;
  const team = department?.teams.find(t => t.id === teamId) ?? null;
  const ownTeam = dest.departments.find(d => d.id === employee.departmentId)?.teams.find(t => t.id === employee.teamId) ?? null;
  const successors = (ownTeam?.leads ?? []).filter(l => l.id !== employee.id);
  const autoLead = role === 'TEAM_MEMBER' && team && team.leads.length === 1 ? team.leads[0].id : '';
  // the CEO is the department's own for that function: the form shows it, the database checks it
  const ceoFor: EmployeeTransferPerson | null = !department ? null
    : role === 'DEPARTMENT_HEAD' ? (side === 'SALES' ? department.ceoSales : side === 'SUPPORT' ? department.ceoSupport : department.ceo)
    : team ? team.ceo : null;
  const isSales = role === 'TEAM_MEMBER' && team?.division === 'SALES';

  useEffect(() => { let alive = true; employeeTransferApi.impact(employee.id).then(i => { if (alive) setImpact(i); }, () => undefined); return () => { alive = false; }; }, [employee.id]);

  const placement = (): EmployeeTransferPlacement => ({
    profileId: employee.id,
    role,
    ceoId: ceoFor?.id ?? null,
    departmentId: departmentId || null,
    teamId: role === 'DEPARTMENT_HEAD' ? null : teamId || null,
    teamLeadId: role === 'TEAM_MEMBER' ? (leadId || autoLead || null) : null,
    successorLeadId: employee.role === 'TEAM_HEAD' ? successorId || null : null,
    salesSubRole: isSales ? salesRole || null : null,
    headDivision: role === 'DEPARTMENT_HEAD' ? side || null : null,
    effectiveDate: date || null
  });
  const complete = !!departmentId && (role === 'DEPARTMENT_HEAD' || !!teamId) && !!date;
  const reasonOk = reason.trim().length >= 3;
  const later = date > todayIst();

  const check = async () => {
    setBusy('check'); setError(''); setConfirmed(false);
    try { setPlan(await employeeTransferApi.preview(placement())); setImpact(await employeeTransferApi.impact(employee.id)); } catch (e) { setPlan(null); setError(errorMessage(e)); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!plan?.ok || !confirmed || !reasonOk) return;
    setBusy('save'); setError('');
    try {
      const r = await employeeTransferApi.create({ ...placement(), reason: reason.trim(), remarks: remarks.trim() || null, confirm: true });
      onDone(r.status === 'PENDING'
        ? `The transfer of ${employee.name} to ${plan.to.department} is scheduled for ${day(plan.effectiveDate)}. It is Pending until then and can be cancelled in the history.`
        : `${employee.name} was transferred to ${plan.to.department}.`);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };

  return (
    <Dialog title={`Transfer ${employee.name}`} description={`${roleLabel(employee.role)} · ${employee.department}${employee.team ? ` · ${employee.team}` : ''}`} onClose={onClose} size="xl">
      <form className="space-y-4" data-testid="et-form" onSubmit={e => { e.preventDefault(); void check(); }}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Destination CEO" htmlFor="et-ceo">
            <select id="et-ceo" className={`${selectCls} w-full`} value={ceoFilter} onChange={e => { setCeoFilter(e.target.value); setDepartmentId(''); setTeamId(''); setLeadId(''); touch(); }}>
              <option value="">Any CEO</option>
              {ceos.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="none">No CEO (departments without one)</option>
            </select>
          </Field>
          <Field label="Destination department" htmlFor="et-dept" required>
            <select id="et-dept" className={`${selectCls} w-full`} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setTeamId(''); setLeadId(''); touch(); }}>
              <option value="">Choose a department</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Destination role" htmlFor="et-role" required>
            <select id="et-role" className={`${selectCls} w-full`} value={role} onChange={e => { setRole(e.target.value as Placeable); setTeamId(''); setLeadId(''); setSuccessorId(''); touch(); }}>
              {PLACEABLE.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
          </Field>
          {role !== 'DEPARTMENT_HEAD' ? (
            <Field label="Destination team" htmlFor="et-team" required>
              <select id="et-team" className={`${selectCls} w-full`} value={teamId} disabled={!department} onChange={e => { setTeamId(e.target.value); setLeadId(''); touch(); }}>
                <option value="">{department ? 'Choose a team' : 'Choose the department first'}</option>
                {(department?.teams ?? []).map(t => <option key={t.id} value={t.id}>{t.name} ({t.division === 'GENERAL' ? 'General' : SIDE_LABEL[t.division]})</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Side of the Department Head" htmlFor="et-side">
              <select id="et-side" className={`${selectCls} w-full`} value={side} onChange={e => { setSide(e.target.value as '' | 'SALES' | 'SUPPORT'); touch(); }}>
                <option value="">Both Sales and Support</option><option value="SALES">Sales</option><option value="SUPPORT">Support</option>
              </select>
            </Field>
          )}
          {role === 'TEAM_MEMBER' && (
            <Field label="Destination Team Lead" htmlFor="et-lead">
              <select id="et-lead" className={`${selectCls} w-full`} value={leadId || autoLead} disabled={!team} onChange={e => { setLeadId(e.target.value); touch(); }}>
                <option value="">{!team ? 'Choose the team first' : team.leads.length === 0 ? 'This team has no Team Lead yet' : 'Choose the Team Lead'}</option>
                {(team?.leads ?? []).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          {isSales && (
            <Field label="Sales role" htmlFor="et-sales">
              <select id="et-sales" className={`${selectCls} w-full`} value={salesRole} onChange={e => { setSalesRole(e.target.value); touch(); }}>
                <option value="">Keep the current one</option>
                {SALES_SUB_ROLES.map(r => <option key={r} value={r}>{SALES_SUB_ROLE_LABELS[r]}</option>)}
              </select>
            </Field>
          )}
          {employee.role === 'TEAM_HEAD' && (
            <Field label={`Team Lead who takes over their Team Members${impact && impact.directReports > 0 ? ' (needed: ' + impact.directReports + ' report to them)' : ''}`} htmlFor="et-succ">
              <select id="et-succ" className={`${selectCls} w-full`} value={successorId} onChange={e => { setSuccessorId(e.target.value); touch(); }}>
                <option value="">{successors.length === 0 ? 'No other Team Lead in their team' : 'Choose a Team Lead'}</option>
                {successors.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Effective date" htmlFor="et-date" required>
            <input id="et-date" type="date" className={inputCls} min={todayIst()} value={date} onChange={e => { setDate(e.target.value); touch(); }} />
          </Field>
        </div>
        {department && (
          <p className="text-[11px] text-slate-600" data-testid="et-derived-ceo">
            CEO of {department.name} for this role: <strong>{ceoFor ? ceoFor.name : 'none'}</strong>.
          </p>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Reason (mandatory, kept in the history and the audit log)" htmlFor="et-reason" required>
            <textarea id="et-reason" className={inputCls} rows={2} maxLength={500} value={reason} onChange={e => { setReason(e.target.value); setError(''); }} />
          </Field>
          <Field label="Remarks (optional)" htmlFor="et-remarks">
            <textarea id="et-remarks" className={inputCls} rows={2} maxLength={1000} value={remarks} onChange={e => setRemarks(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={btn.secondary} disabled={busy !== null || !complete}>{busy === 'check' ? 'Checking…' : 'Show summary'}</button>
          <button type="button" className={btn.secondary} onClick={onClose}>Close</button>
        </div>
        {!plan && <p className="text-[11px] text-slate-500">Show the summary first: the transfer can be confirmed once it shows nothing that blocks it and a reason is written.</p>}
        {error && <ErrorBanner message={error} />}
        {plan && (
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3" aria-label="Transfer summary" data-testid="et-summary">
            <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
              <SideBox title="Now" s={plan.from} testId="et-from" />
              <ArrowRight className="hidden md:block w-5 h-5 text-slate-400 justify-self-center" aria-hidden="true" />
              <SideBox title="After the transfer" s={plan.to} testId="et-to" />
            </div>
            <p className="text-xs text-slate-700" data-testid="et-when">
              Effective <strong>{day(plan.effectiveDate)}</strong>.{' '}
              {plan.applyNow ? 'It is applied at once and recorded as Completed.' : 'It is saved as Pending and applied by the daily job on that date. You can cancel it until then.'}
              {' '}The account, sign-in and history stay; access to the old department is revoked and the new department's access follows the new placement.
            </p>
            {plan.errors.length > 0 && <ul className="list-disc pl-5 text-xs text-rose-700" data-testid="et-errors">{plan.errors.map(t => <li key={t}>{t}</li>)}</ul>}
            {plan.blockers.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1" data-testid="et-blockers">
                <p className="font-semibold">This employee cannot be transferred yet. Reassign this work first (it never moves with the person):</p>
                <ul className="list-disc pl-5">{plan.blockers.map(b => <li key={b.kind}><strong>{b.count}</strong> — {b.message}</li>)}</ul>
                <button type="button" className={btn.secondary} data-testid="et-reassign" onClick={onReassign}><Inbox className="w-4 h-4" aria-hidden="true" /> Reassign work</button>
              </div>
            )}
            {plan.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-orange-700" data-testid="et-warnings">{plan.warnings.map(t => <li key={t}>{t}</li>)}</ul>}
            <div className="text-xs text-slate-700 space-y-1" data-testid="et-impact">
              <p className="font-semibold">Impact on their work</p>
              <ul className="grid gap-x-4 sm:grid-cols-2">
                {WORK.map(([k, label]) => <li key={k}>{Number(plan.impact[k as keyof typeof plan.impact] ?? 0)} {label}</li>)}
              </ul>
              <p className="text-slate-600">This transfer does not change customer ownership, Sales department attribution, revenue attribution, Support customers, Relationship Manager assignments, tickets, onboarding ownership, or sales, payment and invoice records.</p>
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-800">
              <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={!plan.ok} onChange={e => setConfirmed(e.target.checked)} />
              <span>I have checked this summary and confirm the transfer of <strong>{employee.name}</strong> from <strong>{plan.from.department}</strong> to <strong>{plan.to.department}</strong>.</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn.primary} disabled={busy !== null || !plan.ok || !confirmed || !reasonOk} onClick={() => void save()}>
                {busy === 'save' ? 'Saving…' : later ? 'Schedule transfer' : 'Transfer employee'}
              </button>
              {!reasonOk && <span className="self-center text-[11px] text-slate-500">Write the reason to continue.</span>}
            </div>
          </section>
        )}
      </form>
    </Dialog>
  );
};

export type { Role };
