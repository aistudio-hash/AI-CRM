import React, { useEffect, useMemo, useState } from 'react';
import type { CrocReportJobRole, Profile, SalesSubRole, Team } from '../../../shared/contracts';
import { staffPlacementSchema } from '../../../shared/validation';
import { usersApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { JOB_ROLE_LABELS, currentJobRole, headSide, jobRoleFor, offeredJobRoles, type JobRole } from '../../lib/auth/jobRoles';
import { ROLE_LABELS, defaultDashboardLabel } from '../../lib/auth/roleMapping';
import { Dialog } from '../team-member/pipeline/shared';

type PlacementRole = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
const ROLES: PlacementRole[] = ['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD'];
/** The Support positions: a flag on a Team Member of a Support team, set through its own checked function after the placement. */
const supportPosition = (j: JobRole | null) => (j === 'META_VERIFIER' || j === 'TECHNICAL_CONSULTANT' ? j : null);
/** What profiles.job_role holds for a Sales Team Lead or Department Head (none: Not assigned). */
const storedJobRole = (j: JobRole | null): CrocReportJobRole | null => (j === 'BUSINESS_ASSOCIATE' || j === 'TELECALLER' || j === 'SALES_EXECUTIVE' ? j : null);
const field = 'mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500';

/** The active Team Leads of a team (for "Reports to" and the successor of a Team Lead who leaves). */
export function useTeamLeads(teamId: string | null | undefined): { leads: Profile[]; loading: boolean; error: string | null } {
  const [state, setState] = useState<{ leads: Profile[]; loading: boolean; error: string | null }>({ leads: [], loading: false, error: null });
  useEffect(() => {
    if (!teamId) { setState({ leads: [], loading: false, error: null }); return; }
    let alive = true;
    setState(s => ({ ...s, loading: true, error: null }));
    usersApi.list({ teamId, role: 'TEAM_HEAD', status: 'ACTIVE', pageSize: 100 })
      .then(r => { if (alive) setState({ leads: r.items, loading: false, error: null }); },
            e => { if (alive) setState({ leads: [], loading: false, error: errorMessage(e) }); });
    return () => { alive = false; };
  }, [teamId]);
  return state;
}

/**
 * Managing Director / CEO: change a person's role (Department Head, Team Lead, Team Member, demotion included), team, the Team Lead they
 * report to and their job role, in one step. A Team Lead who leaves their team hands their Team Members to another Team Lead of it.
 * The database (staff_change_placement, staff_set_job_role) decides who may and where; the person's open dashboard switches when they are told.
 */
export const ChangePlacementDialog: React.FC<{
  member: Profile;
  /** The department being managed: its teams and slug decide which job roles there are, its id is where a new Department Head is placed. */
  teams: Team[];
  departmentSlug: string;
  departmentId: string | undefined;
  onClose: () => void;
  onChanged: () => void;
}> = ({ member, teams, departmentSlug, departmentId, onClose, onChanged }) => {
  const [role, setRole] = useState<PlacementRole>(member.role === 'SUPER_ADMIN' ? 'TEAM_MEMBER' : member.role);
  const [teamId, setTeamId] = useState(member.teamId ?? '');
  const [leadId, setLeadId] = useState(member.managerId ?? '');
  const [successorId, setSuccessorId] = useState('');
  const [pickedJobRole, setPickedJobRole] = useState<JobRole | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isMember = role === 'TEAM_MEMBER';
  const isHead = role === 'DEPARTMENT_HEAD';
  const team = isHead ? undefined : teams.find(t => t.id === teamId);
  const shown = { slug: departmentSlug, teams };
  const side = isHead ? headSide(member, shown) : team?.division;
  // the job roles follow the chosen role and team; what is shown is worked out from them (never reset), so switching back brings the first choice back
  const jobRoles = offeredJobRoles(member, role, side);
  const currentRole = currentJobRole(member, shown);
  const jobRole = jobRoleFor(jobRoles, pickedJobRole, currentRole);
  const salesSubRole = isMember && side === 'SALES' && jobRole !== 'SALES_EXECUTIVE' ? (jobRole as SalesSubRole) : null;
  const position = isMember ? supportPosition(jobRole) : null;
  const startPosition = supportPosition(currentRole);
  const { leads, loading: leadsLoading, error: leadsError } = useTeamLeads(isMember ? teamId : null);
  const choosableLeads = leads.filter(l => l.id !== member.id);
  // a Team Lead who stops leading their team: who their Team Members report to now
  const leavesTeam = member.role === 'TEAM_HEAD' && (role !== 'TEAM_HEAD' || teamId !== member.teamId);
  const { leads: oldTeamLeads } = useTeamLeads(leavesTeam ? member.teamId : null);
  const successors = oldTeamLeads.filter(l => l.id !== member.id);

  // the chosen Team Lead must lead the chosen team; a team with one Team Lead gets them by default
  useEffect(() => {
    if (!isMember || leadsLoading) return;
    if (leadId && !choosableLeads.some(l => l.id === leadId)) setLeadId('');
    else if (!leadId && choosableLeads.length === 1) setLeadId(choosableLeads[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMember, leadsLoading, leads]);

  // the placement itself (role, team, Team Lead, Sales role) is saved first; a Support position, or a Team Lead's / Department Head's job role, after it
  const placementUnchanged = useMemo(() => role === member.role && (isHead || teamId === (member.teamId ?? ''))
    && (!isMember || (leadId === (member.managerId ?? '') && salesSubRole === (member.salesSubRole ?? null))), [role, member, isHead, isMember, teamId, leadId, salesSubRole]);
  const positionUnchanged = !isMember || position === startPosition;
  // the box opens on what the database keeps by itself (private.tg_profiles_job_role), so only another choice is sent: a plain promotion is one request
  const jobRoleUnchanged = isMember || jobRole === jobRoleFor(jobRoles, null, currentRole);
  const unchanged = placementUnchanged && positionUnchanged && jobRoleUnchanged;
  // what the person opens after the change (the database decides it the same way: private.tg_profiles_default_dashboard)
  const newDashboard = defaultDashboardLabel(role, team?.division, member.department?.name, position === 'TECHNICAL_CONSULTANT',
    member.department?.slug, salesSubRole, isHead ? member.headDivision : null, position === 'META_VERIFIER', false, member.hrSubRole);
  // the job role of a Team Lead or Department Head alone changes only what HR's reports say (and whether a Team Lead has a Sales performance score, 20270706000100)
  const dashboardMayChange = !placementUnchanged || !positionUnchanged;
  // a Meta Verifier / Technical Consultant who is moved to where nobody can be one (a Team Lead, a Department Head, another team) stops being one
  const losesPosition = startPosition && !jobRoles.includes(startPosition) ? startPosition : null;

  const save = async () => {
    setError(null);
    const parsed = staffPlacementSchema.safeParse({
      role,
      departmentId: isHead ? departmentId ?? member.departmentId ?? null : null,
      teamId: isHead ? null : teamId || null,
      teamLeadId: isMember && leadId ? leadId : null,
      successorLeadId: leavesTeam && successorId ? successorId : null,
      salesSubRole,
      note: note.trim() || undefined
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message || 'Please check the form.'); return; }
    if (leavesTeam && successors.length > 0 && !successorId) { setError('Choose the Team Lead their Team Members report to now.'); return; }
    setBusy(true);
    setPickedJobRole(jobRole);   // what is being saved stays chosen, also when only the placement is saved and the person is loaded again
    let placed = false;
    try {
      if (!placementUnchanged) { await usersApi.changePlacement(member.id, parsed.data); placed = true; }
      if (!positionUnchanged) {
        // one Support position at a time: the old one is removed first (the database refuses both together)
        if (startPosition === 'META_VERIFIER') await usersApi.setMetaVerifier(member.id, false);
        if (startPosition === 'TECHNICAL_CONSULTANT') await usersApi.setTechnicalConsultant(member.id, false);
        if (position === 'META_VERIFIER') await usersApi.setMetaVerifier(member.id, true);
        if (position === 'TECHNICAL_CONSULTANT') await usersApi.setTechnicalConsultant(member.id, true);
      }
      if (!jobRoleUnchanged) await usersApi.setJobRole(member.id, storedJobRole(jobRole), parsed.data.note);
      const as = jobRole && (isMember || !jobRoleUnchanged) ? JOB_ROLE_LABELS[jobRole] : null;
      toast.success(dashboardMayChange
        ? `${member.fullName} is now ${ROLE_LABELS[role]}${team ? ` in ${team.name}` : ''}${as ? ` (job role: ${as})` : ''}. They open the ${newDashboard}; their dashboard switches by itself, and their customers and history stay with them.`
        : `${member.fullName}'s job role is now ${as}. Their role, team and dashboard stay the same.`);
      onChanged();
      onClose();
    } catch (e) {
      // the placement may already be saved when the Support position or the job role is refused: say so, and refresh the list
      setError(placed ? `The role and team were saved, but: ${errorMessage(e)}` : errorMessage(e));
      if (placed) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Change role / team · ${member.fullName}`} description="Choose the new role, team, Team Lead and job role. The change is saved in the team history and the audit log, and the person is told." onClose={onClose}>
      <div className="space-y-3" data-testid="change-placement-dialog">
        <p className="text-xs text-slate-600">
          Now: <b>{ROLE_LABELS[member.role]}{currentRole && currentRole !== 'SUPPORT_MEMBER' ? ` · ${JOB_ROLE_LABELS[currentRole]}` : ''}</b>{member.team ? ` · ${member.team.name}` : ''}{member.department ? ` · ${member.department.name}` : ''}
        </p>

        <label className="block text-xs font-semibold text-slate-700">
          New role *
          <select className={field} value={role} onChange={e => setRole(e.target.value as PlacementRole)} data-testid="placement-role">
            {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </label>

        {!isHead && (
          <label className="block text-xs font-semibold text-slate-700">
            Team *
            <select className={field} value={teamId} onChange={e => setTeamId(e.target.value)} data-testid="placement-team">
              <option value="">Select team…</option>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name} ({t.division.toLowerCase()})</option>)}
            </select>
          </label>
        )}

        {isMember && teamId && (
          <label className="block text-xs font-semibold text-slate-700">
            Reports to (Team Lead)
            <select className={field} value={leadId} onChange={e => setLeadId(e.target.value)} disabled={leadsLoading} data-testid="placement-lead">
              <option value="">{leadsLoading ? 'Loading Team Leads…' : choosableLeads.length ? 'No Team Lead yet' : 'This team has no Team Lead yet'}</option>
              {choosableLeads.map(l => <option key={l.id} value={l.id}>{l.fullName}</option>)}
            </select>
            {leadsError && <span role="alert" className="block mt-1 font-normal text-rose-600">{leadsError}</span>}
          </label>
        )}

        {jobRole && (
          <label className="block text-xs font-semibold text-slate-700">
            Job role
            <select className={field} value={jobRole} onChange={e => setPickedJobRole(e.target.value as JobRole)} data-testid="placement-job-role">
              {jobRoles.map(j => <option key={j} value={j}>{JOB_ROLE_LABELS[j]}</option>)}
            </select>
            {!isMember && <span className="block mt-1 font-normal text-slate-500">What they are listed as in HR's reports{isHead ? '' : ' and scored as in Sales performance'}. It does not change their access or dashboard.</span>}
          </label>
        )}

        {leavesTeam && (
          <label className="block text-xs font-semibold text-slate-700">
            Their Team Members now report to {successors.length ? '*' : ''}
            <select className={field} value={successorId} onChange={e => setSuccessorId(e.target.value)} disabled={!successors.length} data-testid="placement-successor">
              <option value="">{successors.length ? 'Choose a Team Lead…' : 'No other Team Lead: they wait for one'}</option>
              {successors.map(l => <option key={l.id} value={l.id}>{l.fullName}</option>)}
            </select>
            <span className="block mt-1 font-normal text-slate-500">
              {member.fullName} no longer leads {member.team?.name ?? 'their team'}. Their pending daily reports move with their Team Members.
            </span>
          </label>
        )}

        {isHead && (
          <p className="text-xs text-slate-500">A Department Head belongs to no team. Set their Sales or Support side afterwards from the list.</p>
        )}

        {losesPosition && (
          <p className="text-xs rounded-xl bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2" data-testid="placement-loses-position">
            {member.fullName} stops being a {JOB_ROLE_LABELS[losesPosition]}: only a Team Member of a Support team can be one. To keep them a {JOB_ROLE_LABELS[losesPosition]},
            choose Team Member and a Support team above.
          </p>
        )}
        {dashboardMayChange && (
          <p className="text-xs text-slate-600" data-testid="placement-dashboard">
            Their dashboard after the change: <b>{newDashboard}</b>. Their customers, reports and history stay with them.
          </p>
        )}

        <label className="block text-xs font-semibold text-slate-700">
          Note (optional)
          <input className={field} value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder="e.g. Promoted after the quarterly review" />
        </label>

        {error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-60" onClick={save} disabled={busy || unchanged} data-testid="placement-save">
            {busy ? 'Saving…' : 'Save change'}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
