import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Briefcase, ChevronLeft, ChevronRight, GraduationCap, RefreshCw, UserX, Users } from 'lucide-react';
import { INTERNSHIP_STATUS_LABEL, type EmploymentType, type TeamMemberList, type TeamMemberRow } from '../../../../shared/internships';
import { internshipsApi, type TeamMemberFilter } from '../../../lib/api/internships';
import { confirmAction, toast } from '../../../lib/feedback/feedbackStore';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { HrPageHeader } from '../hrUi';
import { fmtDate, StatCard } from '../reviews/reviewUi';
import { openHrTab } from '../hrTabEvents';
import { useAuth } from '../../../context/AuthContext';
import { useInternManagerAccess } from '../../../lib/internManagerAccess';
import { INTERN_CHANGED_EVENT } from './InternManagement';
import { CRM_PROFILE_DELETED_EVENT, useCrmDeleteAccess } from '../../../lib/crmDeleteAccess';
import { DeleteCrmButton, DeleteCrmDialog } from '../crmProfiles/DeleteCrmDialog';
import { DeletedCrmProfiles } from '../crmProfiles/DeletedCrmProfiles';

const errText = (e: unknown, f: string) => (e instanceof Error && e.message ? e.message : f);
const PAGE_SIZE = 50;

/**
 * HR > Team Members (20270324000100): every active team member with their member type, and the Intern / Employee triggers. Intern sends the
 * member to Internship Reviews (the same internship record, 3 months from the joining date); Employee takes them out of internship tracking and
 * keeps any internship history. The database decides who may do this (the HR members named for intern management) and checks every change.
 * Delete CRM (20270418000100): the third trigger, beside Intern and Employee, and the Deleted CRM Profiles tab, for the people the database
 * allows to delete CRM profiles (crm_delete_access); nobody else sees either.
 */
export const TeamMembers: React.FC = () => {
  const { user } = useAuth();
  const allowed = useInternManagerAccess(user?.id, true);
  if (allowed === null) return <Spinner label="Loading…" />;
  if (!allowed) {
    return (
      <div className="space-y-4">
        <HrPageHeader icon={Users} title="Team Members" />
        <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500" role="status">
          Team Members (Intern / Employee) is available only to the HR members named for intern management. Ask the Super Admin for access.
        </p>
      </div>
    );
  }
  return <TeamMemberTabs />;
};

type TeamTab = 'active' | 'deleted';

const TeamMemberTabs: React.FC = () => {
  const { user } = useAuth();
  const crmAccess = useCrmDeleteAccess(user?.id);
  const canDelete = !!crmAccess?.allowed;
  const [tab, setTab] = useState<TeamTab>('active');
  if (!canDelete) return <TeamMemberTable canDelete={false} />;
  const tabs: [TeamTab, string, React.ElementType][] = [['active', 'Active Employees', Users], ['deleted', 'Deleted CRM Profiles', UserX]];
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Team Members" className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1" data-testid="tm-tabs">
        {tabs.map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-controls={`tm-panel-${id}`} id={`tm-tab-${id}`} onClick={() => setTab(id)}
            data-testid={`tm-tab-${id}`}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${tab === id ? (id === 'deleted' ? 'bg-rose-600 text-white' : 'bg-indigo-600 text-white') : 'text-slate-600 hover:bg-slate-100'}`}>
            <Icon size={13} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tm-panel-${tab}`} aria-labelledby={`tm-tab-${tab}`}>
        {tab === 'active' ? <TeamMemberTable canDelete /> : (
          <div className="space-y-4">
            <HrPageHeader icon={UserX} title="Deleted CRM Profiles" subtitle="CRM profiles deleted with Delete CRM: who deleted them, when and why. These people cannot sign in; their history is kept." />
            <DeletedCrmProfiles />
          </div>
        )}
      </div>
    </div>
  );
};

const TeamMemberTable: React.FC<{ canDelete: boolean }> = ({ canDelete }) => {
  const [filters, setFilters] = useState<TeamMemberFilter>({ page: 1, pageSize: PAGE_SIZE });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<TeamMemberList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await internshipsApi.teamMembers(filters);
      if (mine === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(errText(e, 'The team members could not be loaded.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(INTERN_CHANGED_EVENT, on);
    window.addEventListener(CRM_PROFILE_DELETED_EVENT, on);
    return () => { window.removeEventListener(INTERN_CHANGED_EVENT, on); window.removeEventListener(CRM_PROFILE_DELETED_EVENT, on); };
  }, [load]);
  // the name search waits until typing pauses, so each key press is not a request
  useEffect(() => {
    const t = window.setTimeout(() => setFilters(f => (f.q ?? '') === search.trim() ? f : { ...f, q: search.trim() || undefined, page: 1 }), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const set = (patch: Partial<TeamMemberFilter>) => setFilters(f => ({ ...f, ...patch, page: patch.page ?? 1 }));

  const setType = async (r: TeamMemberRow, type: EmploymentType) => {
    if (busy || r.memberType === type) return;
    const ok = await confirmAction(type === 'INTERN'
      ? {
          title: `Mark ${r.name} as an Intern?`,
          description: `${r.name} moves to Internship Reviews. The internship runs three calendar months from the joining date${r.joiningDate ? ` (${fmtDate(r.joiningDate)})` : ''}; HR confirms or changes the dates there, and overdue tracking and the completion e-mails start. Their account, login and department are not changed.`,
          confirmLabel: 'Mark as Intern', cancelLabel: 'Cancel'
        }
      : {
          title: `Mark ${r.name} as an Employee?`,
          description: 'They leave internship tracking: no completion date, overdue status or internship e-mails. Any internship record and its history are kept.',
          confirmLabel: 'Mark as Employee', cancelLabel: 'Cancel'
        });
    if (!ok) return;
    setBusy(r.employeeKey);
    try {
      const res = await internshipsApi.setType(r.employeeKey, type);
      window.dispatchEvent(new Event(INTERN_CHANGED_EVENT));
      if (type === 'INTERN') {
        const status = res.internship?.internshipStatus;
        toast.success(status === 'NOT_SET' || !res.internship?.dueDate
          ? `${r.name} is now an Intern and is in Internship Reviews. Set the joining date there.`
          : `${r.name} is now an Intern and is in Internship Reviews (completion date ${fmtDate(res.internship.dueDate)}). Confirm the dates there.`);
      } else {
        toast.success(`${r.name} is now an Employee. Internship tracking is off; the history is kept.`);
      }
      await load();
    } catch (e) {
      toast.error(errText(e, 'The member type could not be changed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const rows = data?.rows ?? [];
  const page = data?.page ?? 1;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4" data-testid="team-members">
      <HrPageHeader icon={Users} title="Team Members"
        subtitle={`Choose Intern or Employee for each team member${canDelete ? ', or Delete CRM to close a profile' : ''}. Interns are tracked in Internship Reviews (three months, overdue, e-mails and Confirm).`}
        actions={<button type="button" className={btn.secondary} onClick={() => openHrTab('hr_internships')}><GraduationCap size={14} aria-hidden="true" /> Internship Reviews</button>} />

      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <StatCard label="Interns" value={data?.counts.INTERN ?? 0} active={filters.memberType === 'INTERN'} testId="tm-card-INTERN"
          onClick={() => set({ memberType: filters.memberType === 'INTERN' ? undefined : 'INTERN' })} />
        <StatCard label="Employees" value={data?.counts.EMPLOYEE ?? 0} active={filters.memberType === 'EMPLOYEE'} testId="tm-card-EMPLOYEE"
          onClick={() => set({ memberType: filters.memberType === 'EMPLOYEE' ? undefined : 'EMPLOYEE' })} />
      </div>

      <fieldset className="grid gap-2 sm:grid-cols-3 rounded-2xl border border-slate-200 bg-white p-3">
        <legend className="sr-only">Filters</legend>
        <label className="text-xs font-semibold text-slate-600">Search
          <input className={`${inputCls} mt-1`} value={search} placeholder="Name or e-mail" maxLength={80} onChange={e => setSearch(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Department
          <select className={`${selectCls} mt-1 w-full`} value={filters.departmentId ?? ''} onChange={e => set({ departmentId: e.target.value || undefined })}>
            <option value="">All Departments</option>
            {(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Member type
          <select className={`${selectCls} mt-1 w-full`} value={filters.memberType ?? ''} onChange={e => set({ memberType: (e.target.value || undefined) as EmploymentType | undefined })}>
            <option value="">All</option><option value="INTERN">Intern</option><option value="EMPLOYEE">Employee</option>
          </select>
        </label>
      </fieldset>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!data && loading ? <Spinner label="Loading team members…" /> : null}
      {data && rows.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {filters.q || filters.departmentId || filters.memberType ? 'No team member matches these filters.' : 'No active team members yet.'}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm" data-testid="team-member-table">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Employee / Intern Name</th><th className="px-3 py-2">Department</th><th className="px-3 py-2">Designation</th>
                <th className="px-3 py-2">Joining Date</th><th className="px-3 py-2">Email Address</th><th className="px-3 py-2">Member Type</th>
                <th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => (
                <tr key={r.employeeKey} data-testid={`tm-row-${r.employeeKey}`}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{r.name}</td>
                  <td className="px-3 py-2">{r.department ?? '–'}</td>
                  <td className="px-3 py-2">{r.designation ?? '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.joiningDate)}</td>
                  <td className="px-3 py-2 break-all">{r.email ?? '–'}</td>
                  <td className="px-3 py-2" data-testid="tm-type">
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${r.memberType === 'INTERN' ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-slate-100 text-slate-700 ring-slate-200'}`}>
                      {r.memberType === 'INTERN' ? 'Intern' : 'Employee'}
                    </span>
                    {r.memberType === 'INTERN' && r.internshipStatus ? (
                      <span className={`block text-[11px] ${r.internshipStatus === 'OVERDUE' ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>
                        {INTERNSHIP_STATUS_LABEL[r.internshipStatus]}{r.completionDate ? ` · completes ${fmtDate(r.completionDate)}` : ''}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {r.isSelf ? <span className="text-[11px] text-slate-400">Your own record</span> : (
                      <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label={`Member type of ${r.name}`}>
                        {(['INTERN', 'EMPLOYEE'] as const).map(t => (
                          <button key={t} type="button" aria-pressed={r.memberType === t} disabled={!!busy || r.memberType === t}
                            onClick={() => void setType(r, t)} data-testid={`tm-set-${t}`}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-default ${
                              r.memberType === t ? (t === 'INTERN' ? 'bg-indigo-600 text-white' : 'bg-slate-700 text-white') : 'text-slate-600 hover:bg-slate-100 disabled:opacity-50'}`}>
                            {t === 'INTERN' ? <GraduationCap size={12} aria-hidden="true" /> : <Briefcase size={12} aria-hidden="true" />}
                            {busy === r.employeeKey && r.memberType !== t ? 'Saving…' : t === 'INTERN' ? 'Intern' : 'Employee'}
                          </button>
                        ))}
                      </div>
                      {/* Delete CRM: only for a person with a CRM account, and only for those the database allows to delete */}
                      {canDelete && r.profileId ? (
                        <DeleteCrmButton name={r.name} disabled={!!busy} testId={`tm-delete-crm`} onClick={() => setDeleting({ id: r.profileId as string, name: r.name })} />
                      ) : null}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {deleting ? <DeleteCrmDialog person={deleting} onClose={() => setDeleting(null)} /> : null}

      {data && data.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>{data.total} team member{data.total === 1 ? '' : 's'} · page {page} of {pages}</span>
          <div className="flex gap-2">
            <button type="button" className={btn.secondary} onClick={() => void load()} disabled={loading}><RefreshCw size={13} aria-hidden="true" /> Refresh</button>
            <button type="button" className={btn.secondary} disabled={page <= 1 || loading} onClick={() => set({ page: page - 1 })} aria-label="Previous page"><ChevronLeft size={13} aria-hidden="true" /></button>
            <button type="button" className={btn.secondary} disabled={page >= pages || loading} onClick={() => set({ page: page + 1 })} aria-label="Next page"><ChevronRight size={13} aria-hidden="true" /></button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
