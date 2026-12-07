import React, { useEffect, useMemo, useState } from 'react';
import { SALES_EXECUTIVE_LABEL, SALES_SUB_ROLES, SALES_SUB_ROLE_LABELS, type Profile, type SalesSubRole, type Team } from '../../../shared/contracts';
import { staffPlacementSchema } from '../../../shared/validation';
import { usersApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { ROLE_LABELS } from '../../lib/auth/roleMapping';
import { Dialog } from '../team-member/pipeline/shared';

type PlacementRole = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
const ROLES: PlacementRole[] = ['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD'];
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
 * report to and their Sales role, in one step. A Team Lead who leaves their team hands their Team Members to another Team Lead of it.
 * The database (staff_change_placement) decides who may and where; the person's open dashboard switches when they are told.
 */
export const ChangePlacementDialog: React.FC<{
  member: Profile;
  /** The teams of the department being managed. */
  teams: Team[];
  /** The department a new Department Head is placed in. */
  departmentId: string | undefined;
  onClose: () => void;
  onChanged: () => void;
}> = ({ member, teams, departmentId, onClose, onChanged }) => {
  const startRole: PlacementRole = member.role === 'DEPARTMENT_HEAD' || member.role === 'TEAM_HEAD' ? member.role : 'TEAM_MEMBER';
  const [role, setRole] = useState<PlacementRole>(startRole);
  const [teamId, setTeamId] = useState(member.teamId ?? '');
  const [leadId, setLeadId] = useState(member.managerId ?? '');
  const [successorId, setSuccessorId] = useState('');
  const [salesRole, setSalesRole] = useState<SalesSubRole | ''>(member.salesSubRole ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const team = teams.find(t => t.id === teamId);
  const isMember = role === 'TEAM_MEMBER';
  const isHead = role === 'DEPARTMENT_HEAD';
  const { leads, loading: leadsLoading, error: leadsError } = useTeamLeads(isMember ? teamId : null);
  const choosableLeads = leads.filter(l => l.id !== member.id);
  // a Team Lead who stops leading their team: who their Team Members report to now
  const leavesTeam = member.role === 'TEAM_HEAD' && (role !== 'TEAM_HEAD' || teamId !== member.teamId);
  const { leads: oldTeamLeads } = useTeamLeads(leavesTeam ? member.teamId : null);
  const successors = oldTeamLeads.filter(l => l.id !== member.id);
  const showSales = isMember && team?.division === 'SALES';

  // the chosen Team Lead must lead the chosen team; a team with one Team Lead gets them by default
  useEffect(() => {
    if (!isMember || leadsLoading) return;
    if (leadId && !choosableLeads.some(l => l.id === leadId)) setLeadId('');
    else if (!leadId && choosableLeads.length === 1) setLeadId(choosableLeads[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMember, leadsLoading, leads]);
  useEffect(() => { if (!showSales) setSalesRole(''); }, [showSales]);

  const unchanged = useMemo(() => role === member.role && (isHead || teamId === (member.teamId ?? ''))
    && (!isMember || leadId === (member.managerId ?? '')) && (!showSales || salesRole === (member.salesSubRole ?? '')), [role, member, isHead, isMember, teamId, leadId, showSales, salesRole]);

  const save = async () => {
    setError(null);
    const parsed = staffPlacementSchema.safeParse({
      role,
      departmentId: isHead ? departmentId ?? member.departmentId ?? null : null,
      teamId: isHead ? null : teamId || null,
      teamLeadId: isMember && leadId ? leadId : null,
      successorLeadId: leavesTeam && successorId ? successorId : null,
      salesSubRole: showSales && salesRole ? salesRole : null,
      note: note.trim() || undefined
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message || 'Please check the form.'); return; }
    if (leavesTeam && successors.length > 0 && !successorId) { setError('Choose the Team Lead their Team Members report to now.'); return; }
    setBusy(true);
    try {
      await usersApi.changePlacement(member.id, parsed.data);
      toast.success(`${member.fullName} is now ${ROLE_LABELS[role]}${!isHead && team ? ` in ${team.name}` : ''}. Their dashboard switches when they are next on the CRM.`);
      onChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Change role / team · ${member.fullName}`} description="Choose the new role, team and Team Lead. The change is saved in the team history and the audit log, and the person is told." onClose={onClose}>
      <div className="space-y-3" data-testid="change-placement-dialog">
        <p className="text-xs text-slate-600">
          Now: <b>{ROLE_LABELS[member.role]}</b>{member.team ? ` · ${member.team.name}` : ''}{member.department ? ` · ${member.department.name}` : ''}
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

        {showSales && (
          <label className="block text-xs font-semibold text-slate-700">
            Sales role
            <select className={field} value={salesRole} onChange={e => setSalesRole(e.target.value as SalesSubRole | '')} data-testid="placement-sales-role">
              <option value="">{SALES_EXECUTIVE_LABEL}</option>
              {SALES_SUB_ROLES.map(r => <option key={r} value={r}>{SALES_SUB_ROLE_LABELS[r]}</option>)}
            </select>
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
