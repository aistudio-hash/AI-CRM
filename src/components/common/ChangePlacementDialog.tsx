import React, { useEffect, useMemo, useState } from 'react';
import { SALES_EXECUTIVE_LABEL, SALES_SUB_ROLES, SALES_SUB_ROLE_LABELS, type Profile, type SalesSubRole, type Team } from '../../../shared/contracts';
import { staffPlacementSchema } from '../../../shared/validation';
import { usersApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { META_VERIFIER_LABEL, ROLE_LABELS, TECHNICAL_CONSULTANT_LABEL, defaultDashboardLabel, isMetaVerifier, isTechnicalConsultant } from '../../lib/auth/roleMapping';
import { Dialog } from '../team-member/pipeline/shared';

type PlacementRole = 'DEPARTMENT_HEAD' | 'TEAM_HEAD' | 'TEAM_MEMBER';
/** What the dialog offers. A Meta Verifier and a Technical Consultant are not stored roles: each is a Team Member of a Support team with a flag
 *  (profiles.is_meta_verifier / is_technical_consultant), set through its own checked function after the placement. */
type PlacementChoice = PlacementRole | 'META_VERIFIER' | 'TECHNICAL_CONSULTANT';
const CHOICES: PlacementChoice[] = ['TEAM_MEMBER', 'META_VERIFIER', 'TECHNICAL_CONSULTANT', 'TEAM_HEAD', 'DEPARTMENT_HEAD'];
const SUPPORT_POSITIONS: ReadonlySet<PlacementChoice> = new Set(['META_VERIFIER', 'TECHNICAL_CONSULTANT']);
const CHOICE_LABELS: Record<PlacementChoice, string> = {
  ...ROLE_LABELS, META_VERIFIER: META_VERIFIER_LABEL, TECHNICAL_CONSULTANT: TECHNICAL_CONSULTANT_LABEL
} as Record<PlacementChoice, string>;
const supportPosition = (p: Profile): PlacementChoice | null =>
  isMetaVerifier(p) ? 'META_VERIFIER' : isTechnicalConsultant(p) ? 'TECHNICAL_CONSULTANT' : null;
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
  const startPosition = supportPosition(member);
  const startChoice: PlacementChoice = member.role === 'DEPARTMENT_HEAD' || member.role === 'TEAM_HEAD' ? member.role : startPosition ?? 'TEAM_MEMBER';
  const [choice, setChoice] = useState<PlacementChoice>(startChoice);
  // the stored role: a Meta Verifier and a Technical Consultant are Team Members
  const role: PlacementRole = SUPPORT_POSITIONS.has(choice) ? 'TEAM_MEMBER' : (choice as PlacementRole);
  const wantsPosition = SUPPORT_POSITIONS.has(choice) ? choice : null;
  const [teamId, setTeamId] = useState(member.teamId ?? '');
  const [leadId, setLeadId] = useState(member.managerId ?? '');
  const [successorId, setSuccessorId] = useState('');
  const [salesRole, setSalesRole] = useState<SalesSubRole | ''>(member.salesSubRole ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // a Meta Verifier / Technical Consultant works in a Support team: only those are offered
  const teamChoices = wantsPosition ? teams.filter(t => t.division === 'SUPPORT') : teams;
  const team = teamChoices.find(t => t.id === teamId);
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
  // switching to Meta Verifier / Technical Consultant: a team outside Support is no longer a choice
  useEffect(() => { if (teamId && !teamChoices.some(t => t.id === teamId)) setTeamId(teamChoices.length === 1 ? teamChoices[0].id : ''); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wantsPosition]);

  // the placement itself (role, team, Team Lead, Sales role) and the Support position are saved separately
  const placementUnchanged = useMemo(() => role === member.role && (isHead || teamId === (member.teamId ?? ''))
    && (!isMember || leadId === (member.managerId ?? '')) && (!showSales || salesRole === (member.salesSubRole ?? '')), [role, member, isHead, isMember, teamId, leadId, showSales, salesRole]);
  const positionUnchanged = !isMember || wantsPosition === startPosition;
  const unchanged = placementUnchanged && positionUnchanged;
  // what the person opens after the change (the database decides it the same way: private.tg_profiles_default_dashboard)
  const newDashboard = defaultDashboardLabel(role, isHead ? null : team?.division, member.department?.name, wantsPosition === 'TECHNICAL_CONSULTANT',
    member.department?.slug, showSales && salesRole ? salesRole : null, isHead ? member.headDivision : null, wantsPosition === 'META_VERIFIER', false, member.hrSubRole);
  // a Meta Verifier / Technical Consultant who becomes a Team Lead or Department Head stops being one (only a Team Member can be)
  const losesPosition = startPosition && !isMember ? startPosition : null;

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
    if (wantsPosition && team?.division !== 'SUPPORT') { setError(`A ${CHOICE_LABELS[wantsPosition]} works in a Support team: choose one.`); return; }
    setBusy(true);
    let placed = false;
    try {
      if (!placementUnchanged) { await usersApi.changePlacement(member.id, parsed.data); placed = true; }
      if (isMember && !positionUnchanged) {
        // one Support position at a time: the old one is removed first (the database refuses both together)
        if (startPosition === 'META_VERIFIER') await usersApi.setMetaVerifier(member.id, false);
        if (startPosition === 'TECHNICAL_CONSULTANT') await usersApi.setTechnicalConsultant(member.id, false);
        if (wantsPosition === 'META_VERIFIER') await usersApi.setMetaVerifier(member.id, true);
        if (wantsPosition === 'TECHNICAL_CONSULTANT') await usersApi.setTechnicalConsultant(member.id, true);
      }
      toast.success(`${member.fullName} is now ${CHOICE_LABELS[choice]}${!isHead && team ? ` in ${team.name}` : ''}. They open the ${newDashboard}; their dashboard switches by itself, and their customers and history stay with them.`);
      onChanged();
      onClose();
    } catch (e) {
      // the placement may already be saved when the Support position is refused: say so, and refresh the list
      setError(placed ? `The role and team were saved, but: ${errorMessage(e)}` : errorMessage(e));
      if (placed) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Change role / team · ${member.fullName}`} description="Choose the new role, team and Team Lead. The change is saved in the team history and the audit log, and the person is told." onClose={onClose}>
      <div className="space-y-3" data-testid="change-placement-dialog">
        <p className="text-xs text-slate-600">
          Now: <b>{startPosition ? CHOICE_LABELS[startPosition] : ROLE_LABELS[member.role]}</b>{member.team ? ` · ${member.team.name}` : ''}{member.department ? ` · ${member.department.name}` : ''}
        </p>

        <label className="block text-xs font-semibold text-slate-700">
          New role *
          <select className={field} value={choice} onChange={e => setChoice(e.target.value as PlacementChoice)} data-testid="placement-role">
            {CHOICES.map(r => <option key={r} value={r}>{CHOICE_LABELS[r]}{SUPPORT_POSITIONS.has(r) ? ' (Support team)' : ''}</option>)}
          </select>
        </label>

        {!isHead && (
          <label className="block text-xs font-semibold text-slate-700">
            Team *
            <select className={field} value={teamId} onChange={e => setTeamId(e.target.value)} data-testid="placement-team">
              <option value="">Select team…</option>
              {teamChoices.map(t => <option key={t.id} value={t.id}>{t.name} ({t.division.toLowerCase()})</option>)}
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

        {wantsPosition && !teamChoices.length && (
          <p role="alert" className="text-xs font-semibold text-rose-600">This department has no Support team: a {CHOICE_LABELS[wantsPosition]} cannot be placed here.</p>
        )}
        {losesPosition && (
          <p className="text-xs rounded-xl bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2" data-testid="placement-loses-position">
            {member.fullName} stops being a {CHOICE_LABELS[losesPosition]}: only a Team Member can be one. To keep them a {CHOICE_LABELS[losesPosition]},
            choose {CHOICE_LABELS[losesPosition]} above.
          </p>
        )}
        {!unchanged && (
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
