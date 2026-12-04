import React, { useEffect, useMemo, useState } from 'react';
import {
  SALES_DESIGNATIONS,
  SALES_DESIGNATION_LABELS,
  SALES_MANAGEMENT_LEVEL_LABELS,
  salesDesignationTitle,
  salesLevelsForDesignation,
  type Profile,
  type ReportingLine,
  type SalesDesignation,
  type SalesManagementLevel,
  type Team
} from '../../../shared/contracts';
import { organizationApi, usersApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { Dialog } from '../team-member/pipeline/shared';

/** The dashboard each management level opens (the level decides it, never the designation). */
const LEVEL_DASHBOARD: Record<SalesManagementLevel, string> = {
  TEAM_MEMBER: 'the Sales Team Member dashboard',
  TEAM_HEAD: 'the Sales Team Lead dashboard',
  DEPARTMENT_HEAD: 'the Sales Department Head dashboard'
};
const REPORTS_TO: Record<SalesManagementLevel, string> = {
  TEAM_MEMBER: 'their Team Lead',
  TEAM_HEAD: 'the Department Head',
  DEPARTMENT_HEAD: 'the CEO (the Managing Director when no CEO owns the department)'
};

function reportingText(line: ReportingLine | null): string {
  if (!line || !line.kind) return 'not applicable';
  const who = line.manager?.name;
  const kind = line.kind === 'TEAM_LEAD' ? 'Team Lead' : line.kind === 'DEPARTMENT_HEAD' ? 'Department Head' : line.kind === 'CEO' ? 'CEO' : 'Managing Director';
  return who ? `${who} (${kind})` : `no ${kind} assigned yet`;
}

/**
 * Change a Sales employee's designation and management level (Team Member, Team Lead, Department Head). The two are chosen separately; the level
 * decides the dashboard and the permissions. The options follow the rule: a Telecaller is a Team Member only. The server and the database check every
 * combination again, who may change it, and that a Team Lead with Team Members is never left without their line.
 */
export const SalesProfileDialog: React.FC<{ member: Profile; actor: Profile; onClose: () => void; onSaved?: (profile: Profile) => void }> = ({ member, actor, onClose, onSaved }) => {
  const isSuper = actor.role === 'SUPER_ADMIN';
  // who may move people between levels: the Super Admin (any level), a Department Head (Team Lead / Team Member of their department); a Team Lead only changes a designation
  const levelsActorMayPlace: readonly SalesManagementLevel[] = isSuper ? ['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD'] : actor.role === 'DEPARTMENT_HEAD' ? ['TEAM_MEMBER', 'TEAM_HEAD'] : [];
  const currentLevel = member.role as SalesManagementLevel;
  const [designation, setDesignation] = useState<SalesDesignation | ''>(member.salesDesignation ?? '');
  const [level, setLevel] = useState<SalesManagementLevel>(currentLevel);
  const [teamId, setTeamId] = useState<string>(member.teamId ?? '');
  const [teams, setTeams] = useState<Team[]>([]);
  const [line, setLine] = useState<ReportingLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    usersApi.reportingLine(member.id).then(l => { if (live) setLine(l); }, () => undefined);
    if (member.departmentId) organizationApi.teams(member.departmentId).then(ts => { if (live) setTeams(ts.filter(t => t.division === 'SALES')); }, () => undefined);
    return () => { live = false; };
  }, [member.id, member.departmentId]);

  // the management levels offered for the chosen designation: never one it may not have, and only the ones the person changing may place
  const levelOptions = useMemo(
    () => salesLevelsForDesignation(designation || null).filter(l => l === currentLevel || levelsActorMayPlace.includes(l)),
    [designation, currentLevel, levelsActorMayPlace]
  );
  useEffect(() => {
    if (designation && !levelOptions.includes(level)) setLevel(levelOptions[0] ?? currentLevel);
  }, [designation, levelOptions, level, currentLevel]);

  const levelChanged = level !== currentLevel || (level !== 'DEPARTMENT_HEAD' && teamId !== (member.teamId ?? ''));
  const designationChanged = designation !== (member.salesDesignation ?? '');

  const save = async () => {
    if (!designation) { setError('Choose a designation.'); return; }
    if (level !== 'DEPARTMENT_HEAD' && !teamId) { setError('Choose the Sales team.'); return; }
    setBusy(true);
    setError(null);
    try {
      const saved = await usersApi.setSalesProfile(member.id, {
        designation,
        role: levelChanged ? level : undefined,
        teamId: levelChanged && level !== 'DEPARTMENT_HEAD' ? teamId : undefined,
        headDivision: levelChanged && level === 'DEPARTMENT_HEAD' ? 'SALES' : undefined
      });
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const selectClass = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm cursor-pointer';
  return (
    <Dialog title={`Designation and level · ${member.fullName}`} description="The designation is what the person does. The management level decides the dashboard and the permissions." onClose={onClose}>
      <div className="space-y-3" data-testid="sales-profile-dialog">
        {error && <p role="alert" className="text-xs font-semibold text-rose-600" data-testid="sales-profile-error">{error}</p>}
        <p className="text-xs text-slate-600">
          Now: <strong>{salesDesignationTitle(member.salesDesignation ?? null, member.role) || member.role}</strong>. Reports to: <strong>{reportingText(line)}</strong>.
        </p>
        <label className="block text-xs font-semibold text-slate-700">
          Sales designation *
          <select className={selectClass} value={designation} onChange={e => setDesignation(e.target.value as SalesDesignation | '')} data-testid="sales-designation-select">
            {!designation && <option value="">Choose a designation…</option>}
            {SALES_DESIGNATIONS.map(d => (
              // a designation the person may not hold at their current level is not offered when only the designation can change
              (levelsActorMayPlace.length || salesLevelsForDesignation(d).includes(currentLevel)) && <option key={d} value={d}>{SALES_DESIGNATION_LABELS[d]}</option>
            ))}
          </select>
        </label>
        {levelsActorMayPlace.length > 0 && (
          <label className="block text-xs font-semibold text-slate-700">
            Management level *
            <select className={selectClass} value={level} onChange={e => setLevel(e.target.value as SalesManagementLevel)} disabled={!designation} data-testid="sales-level-select">
              {levelOptions.map(l => <option key={l} value={l}>{SALES_MANAGEMENT_LEVEL_LABELS[l]}</option>)}
            </select>
            {designation === 'TELECALLER' && <span className="block mt-1 font-normal text-slate-500">A Telecaller can only be a Team Member.</span>}
          </label>
        )}
        {levelsActorMayPlace.length > 0 && level !== 'DEPARTMENT_HEAD' && teams.length > 0 && (
          <label className="block text-xs font-semibold text-slate-700">
            Sales team *
            <select className={selectClass} value={teamId} onChange={e => setTeamId(e.target.value)} data-testid="sales-team-select">
              {!teamId && <option value="">Select team…</option>}
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {designation && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="sales-profile-preview">
            {salesDesignationTitle(designation, level)} opens {LEVEL_DASHBOARD[level]} and reports to {REPORTS_TO[level]}.
            {level !== currentLevel && ' Their open work, history and reports stay with them. A Team Lead who still has Team Members cannot be moved until the members have another Team Lead.'}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700" onClick={onClose}>Cancel</button>
          <button type="button" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-60" disabled={busy || !designation || (!levelChanged && !designationChanged)} onClick={() => void save()} data-testid="sales-profile-save">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
