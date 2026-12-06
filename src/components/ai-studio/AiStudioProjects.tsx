import React, { useMemo, useState } from 'react';
import { FolderKanban, Pencil, Plus, UserMinus, UserPlus } from 'lucide-react';
import { AI_STUDIO_PRIORITIES, AI_STUDIO_PROJECT_STATUSES, type AiStudioPerson, type AiStudioProject, type AiStudioRole } from '../../../shared/contracts';
import { aiStudioProjectDetailsSchema, aiStudioProjectSchema, type AiStudioProjectDetailsInput } from '../../../shared/validation';
import { isoToIstInput, istInputToIso } from '../../lib/aiStudioDeadline';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { PageTitle } from '../layout/shell';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, Tabs, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { AssignTaskButton, AssignTaskDialog, TaskList } from './AiStudioTasks';
import { DeadlineChip } from './DeadlineClock';
import { repositoryLinksOf } from './taskFieldsDraft';
import { TypeRulesCard } from './TaskStages';
import { TestTemplatesCard } from './TestTemplates';
import { TicketSlaCard } from './TicketSlaCard';
import { WorkloadCard } from './WorkloadCard';
import { ProjectPlan } from './ProjectPlan';
import { ProjectBoard } from './ProjectBoard';
import { ProjectReleases } from './ProjectReleases';
import { notifyAiStudioChanged, useAiStudioChanged, usePendingAiStudio } from './aiStudioEvents';
import { PRIORITY_LABELS, PROJECT_STATUS_LABELS, ProgressBar, ProjectStatusBadge, useLoad } from './ui';

/** The projects the person works on, as cards: the people on each and how many tasks are done. */
export const ProjectCards: React.FC<{
  projects: AiStudioProject[]; onPlan?: (projectId: string) => void; planFor?: string; onBoard?: (projectId: string) => void; boardFor?: string;
  onReleases?: (projectId: string) => void; releasesFor?: string;
}> = ({ projects, onPlan, planFor, onBoard, boardFor, onReleases, releasesFor }) => (
  <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
    {projects.map(p => (
      <Card key={p.id} className="p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0"><FolderKanban className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" /><h3 className="font-extrabold text-slate-900 truncate">{p.code ? <span className="mr-1.5 font-mono text-xs font-semibold text-slate-500">{p.code}</span> : null}{p.name}</h3></div>
          <ProjectStatusBadge status={p.status} />
        </div>
        {p.viaTask ? <p className="mt-2 text-xs text-slate-500"><span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 mr-1">Cross-team</span>You have a task here; you are not on this project.</p> : null}
        {p.description && <p className="mt-2 text-sm text-slate-600 line-clamp-2">{p.description}</p>}
        {p.deadlineAt && <div className="mt-3"><DeadlineChip deadlineAt={p.deadlineAt} status={p.status} /></div>}
        <div className="mt-3"><ProgressBar value={p.tasks.progress} label={`${p.name}: ${p.tasks.progress}% complete`} /></div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
          <span>{p.tasks.total} tasks</span><span>{p.tasks.ongoing} in progress</span><span>{p.tasks.completed} completed</span>
          {p.leads.length > 0 && <span>Lead: {p.leads.map(l => l.name).join(', ')}</span>}
        </div>
        {/* 20270414000900: the project's milestones and sprints */}
        {(onPlan || onBoard || onReleases) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {/* 20270414001000: the project's board */}
            {onBoard && <button type="button" className={ghostBtn} aria-expanded={boardFor === p.id} onClick={() => onBoard(p.id)}>{boardFor === p.id ? 'Hide the board' : 'Board'}</button>}
            {onPlan && <button type="button" className={ghostBtn} aria-expanded={planFor === p.id} onClick={() => onPlan(p.id)}>{planFor === p.id ? 'Hide the plan' : 'Milestones and sprints'}</button>}
            {/* 20270414001700: the project's releases */}
            {onReleases && <button type="button" className={ghostBtn} aria-expanded={releasesFor === p.id} onClick={() => onReleases(p.id)}>{releasesFor === p.id ? 'Hide the releases' : 'Releases'}</button>}
          </div>
        )}
      </Card>
    ))}
  </div>
);

/**
 * Team Member / Team Lead "Projects": the projects they were given, as cards. Their tasks are on My Tasks (Phase 1b: the Assigned / Ongoing / Team
 * Tasks views moved there). A Team Lead still gives a task from here; it then shows in My Tasks > Team Tasks.
 */
export const MemberProjects: React.FC<{ role: 'LEAD' | 'MEMBER'; onOpenTasks?: () => void }> = ({ role, onOpenTasks }) => {
  const [assigning, setAssigning] = useState(false);
  const [assigned, setAssigned] = useState(false);
  const [version, setVersion] = useState(0);
  const [planFor, setPlanFor] = useState('');
  const [boardFor, setBoardFor] = useState('');
  const [releasesFor, setReleasesFor] = useState('');
  const projects = useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), [version]);
  const people = useLoad<AiStudioPerson[]>(() => (role === 'LEAD' ? aiStudioApi.people() : Promise.resolve([])), [role, version]);
  useAiStudioChanged(projects.reload);
  const list = projects.data ?? [];
  return (
    <div className="space-y-6">
      <PageTitle
        title="Projects"
        subtitle={role === 'LEAD' ? 'Your projects. Your own tasks and your team\'s are in My Tasks.' : 'The projects you work on. Your tasks are in My Tasks.'}
        actions={role === 'LEAD' ? <AssignTaskButton onClick={() => setAssigning(true)} /> : undefined}
      />
      {projects.error && <ErrorBanner message={projects.error} onRetry={projects.reload} />}
      {projects.loading && !projects.data && <Spinner label="Loading your projects…" />}
      {assigned && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex flex-wrap items-center gap-3">
          The task was assigned. It is in My Tasks, Team Tasks.
          {onOpenTasks && <button type="button" className={ghostBtn} onClick={onOpenTasks}>Open My Tasks</button>}
        </div>
      )}
      {projects.data && (list.length === 0
        ? <Card className="p-8 text-center text-sm text-slate-500">You are not on a project yet. Your {role === 'LEAD' ? 'Department Head' : 'Team Lead'} adds you to one.</Card>
        : <ProjectCards projects={list} planFor={planFor} onPlan={id => setPlanFor(planFor === id ? '' : id)}
            boardFor={boardFor} onBoard={id => setBoardFor(boardFor === id ? '' : id)}
            releasesFor={releasesFor} onReleases={id => setReleasesFor(releasesFor === id ? '' : id)} />)}
      {boardFor && list.some(p => p.id === boardFor) && <ProjectBoard key={boardFor} projectId={boardFor} onClose={() => setBoardFor('')} />}
      {planFor && list.some(p => p.id === planFor) && <ProjectPlan key={planFor} projectId={planFor} onClose={() => setPlanFor('')} />}
      {releasesFor && list.some(p => p.id === releasesFor) && <ProjectReleases key={releasesFor} projectId={releasesFor} onClose={() => setReleasesFor('')} />}
      <WorkloadCard />
      {onOpenTasks && list.length > 0 && <button type="button" className={primaryBtn} onClick={onOpenTasks}>Open My Tasks</button>}
      {assigning && <AssignTaskDialog role="LEAD" projects={list} people={people.data ?? []} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); setAssigned(true); setVersion(v => v + 1); }} />}
    </div>
  );
};

/** Add or edit a project (Department Head / Super Admin). */
type DetailsDraft = { code: string; businessObjective: string; ownerId: string; leadId: string; startDate: string; priority: string; links: string };
const detailsDraftOf = (p?: AiStudioProject): DetailsDraft => ({
  code: p?.code ?? '', businessObjective: p?.businessObjective ?? '', ownerId: p?.owner?.id ?? '', leadId: p?.lead?.id ?? '', startDate: p?.startDate ?? '',
  priority: p?.priority ?? '', links: (p?.repositoryLinks ?? []).map(l => (l.label && l.label !== 'Repository' ? `${l.label} ${l.url}` : l.url)).join('\n')
});
/**
 * Add or change a project. Phase 2a (20270414000200): the code (CRM: its tasks get IDs CRM-0001...; it can no longer change once they have),
 * the objective, owner, lead, start date, priority and repository links, shown when the database has them (detailsSupported).
 */
export const ProjectDialog: React.FC<{ project?: AiStudioProject; people?: AiStudioPerson[]; detailsSupported?: boolean; onClose: () => void; onSaved: (p: { id: string; name: string }) => void }> = ({ project, people = [], detailsSupported = false, onClose, onSaved }) => {
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [status, setStatus] = useState<string>(project?.status ?? 'ACTIVE');
  // a date and time in Indian time (the deadline of the project); empty = no deadline
  const initialDeadline = isoToIstInput(project?.deadlineAt);
  const [deadline, setDeadline] = useState(initialDeadline);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const initialDetails = useMemo(() => detailsDraftOf(project), [project]);
  const [details, setDetails] = useState<DetailsDraft>(initialDetails);
  const setD = (k: keyof DetailsDraft, v: string) => setDetails(d => ({ ...d, [k]: v }));
  // a new project that was saved but whose details then failed: the retry changes that project instead of adding a second one
  const [savedId, setSavedId] = useState<string | null>(project?.id ?? null);
  const leads = people.filter(p => p.role === 'TEAM_HEAD' && p.status === 'ACTIVE');
  const owners = people.filter(p => p.status === 'ACTIVE');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // only what changed is sent (an absent key stays as it is in the database)
    let detailsBody: AiStudioProjectDetailsInput | null = null;
    if (detailsSupported) {
      const changed: Record<string, unknown> = {};
      if (details.code.trim().toUpperCase() !== initialDetails.code) changed.code = details.code;
      if (details.businessObjective !== initialDetails.businessObjective) changed.businessObjective = details.businessObjective;
      if (details.ownerId !== initialDetails.ownerId) changed.ownerId = details.ownerId;
      if (details.leadId !== initialDetails.leadId) changed.leadId = details.leadId;
      if (details.startDate !== initialDetails.startDate) changed.startDate = details.startDate;
      if (details.priority !== initialDetails.priority) changed.priority = details.priority;
      if (details.links.trim() !== initialDetails.links.trim()) changed.repositoryLinks = repositoryLinksOf(details.links);
      if (Object.keys(changed).length) {
        const parsedDetails = aiStudioProjectDetailsSchema.safeParse(changed);
        if (!parsedDetails.success) { setError(parsedDetails.error.issues[0]?.message ?? 'Please check the form.'); return; }
        detailsBody = parsedDetails.data;
      }
    }
    // left alone when it was not touched (the project can still be renamed after its deadline has passed); cleared when emptied
    const deadlineAt = deadline === initialDeadline ? undefined : deadline ? istInputToIso(deadline) : null;
    if (deadline && deadlineAt === null) { setError('Enter the deadline as a date and time.'); return; }
    const parsed = aiStudioProjectSchema.safeParse({ name, description, status: project ? status : undefined, deadlineAt });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { name: parsed.data.name, description: parsed.data.description ?? undefined, status: parsed.data.status, deadlineAt: parsed.data.deadlineAt };
      const saved = savedId ? await aiStudioApi.updateProject(savedId, body) : await aiStudioApi.createProject(body);
      setSavedId(saved.id);
      if (detailsBody) await aiStudioApi.saveProjectDetails(saved.id, detailsBody);
      notifyAiStudioChanged();
      onSaved(saved);
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <Dialog title={project ? 'Edit project' : 'Add project'} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Project name" htmlFor="ai-pr-name" required><input id="ai-pr-name" className={fieldCls} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="off" /></Field>
        <Field label="Description (optional)" htmlFor="ai-pr-desc"><textarea id="ai-pr-desc" className={textareaCls} rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></Field>
        <Field label="Deadline (optional, Indian time)" htmlFor="ai-pr-deadline">
          <div className="flex gap-2">
            <input id="ai-pr-deadline" type="datetime-local" className={fieldCls} value={deadline} onChange={e => setDeadline(e.target.value)} />
            {deadline && <button type="button" className={ghostBtn} onClick={() => setDeadline('')} aria-label="Remove the deadline">Clear</button>}
          </div>
          <p className="mt-1 text-xs text-slate-500">The Team Leads and Team Members on the project see a clock counting down to this time, and are told when it is set or changed.</p>
        </Field>
        {detailsSupported && (
          <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="project-details">
            <legend className="px-1 text-xs font-semibold text-slate-600">Project details</legend>
            <Field label="Project code (2 to 10 capitals or digits)" htmlFor="ai-pr-code">
              <input id="ai-pr-code" className={`${fieldCls} uppercase`} value={details.code} maxLength={10} disabled={!!project?.codeLocked} placeholder="CRM"
                onChange={e => setD('code', e.target.value.toUpperCase())} autoComplete="off" />
              <p className="mt-1 text-xs text-slate-500">
                {project?.codeLocked ? 'The code cannot change: this project\'s tasks already have IDs.' : 'Its tasks get IDs from it (CRM-0001, CRM-0002…). Once they have, the code cannot change.'}
              </p>
            </Field>
            <Field label="Business objective (optional)" htmlFor="ai-pr-objective"><textarea id="ai-pr-objective" className={textareaCls} rows={2} maxLength={2000} value={details.businessObjective} onChange={e => setD('businessObjective', e.target.value)} /></Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Owner (optional)" htmlFor="ai-pr-owner">
                <select id="ai-pr-owner" className={fieldCls} value={details.ownerId} onChange={e => setD('ownerId', e.target.value)}>
                  <option value="">Not set</option>
                  {project?.owner && !owners.some(o => o.id === project.owner?.id) && <option value={project.owner.id}>{project.owner.name}</option>}
                  {owners.map(o => <option key={o.id} value={o.id}>{o.fullName}</option>)}
                </select>
              </Field>
              <Field label="Project lead (optional)" htmlFor="ai-pr-lead">
                <select id="ai-pr-lead" className={fieldCls} value={details.leadId} onChange={e => setD('leadId', e.target.value)}>
                  <option value="">Not set</option>
                  {project?.lead && !leads.some(o => o.id === project.lead?.id) && <option value={project.lead.id}>{project.lead.name}</option>}
                  {leads.map(o => <option key={o.id} value={o.id}>{o.fullName}</option>)}
                </select>
              </Field>
              <Field label="Start date (optional)" htmlFor="ai-pr-start"><input id="ai-pr-start" type="date" className={fieldCls} value={details.startDate} onChange={e => setD('startDate', e.target.value)} /></Field>
              <Field label="Priority (optional)" htmlFor="ai-pr-priority">
                <select id="ai-pr-priority" className={fieldCls} value={details.priority} onChange={e => setD('priority', e.target.value)}>
                  <option value="">Not set</option>
                  {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Repository links (one per line, up to 5; a label before the link is optional)" htmlFor="ai-pr-links">
              <textarea id="ai-pr-links" className={textareaCls} rows={2} value={details.links} placeholder={'Frontend https://...\nhttps://...'} onChange={e => setD('links', e.target.value)} />
            </Field>
          </fieldset>
        )}
        {project && (
          <Field label="Status" htmlFor="ai-pr-status">
            <select id="ai-pr-status" className={fieldCls} value={status} onChange={e => setStatus(e.target.value)}>
              {AI_STUDIO_PROJECT_STATUSES.map(s => <option key={s} value={s}>{PROJECT_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
        )}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save project'}</button>
        </div>
      </form>
    </Dialog>
  );
};

/** Who is on a project: add or remove Team Leads and Team Members (the database keeps the order: a Team Member only joins a project their Team Lead is on). */
const PeopleDialog: React.FC<{ project: AiStudioProject; people: AiStudioPerson[]; onClose: () => void; onChanged: () => void }> = ({ project, people, onClose, onChanged }) => {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const active = people.filter(p => p.status === 'ACTIVE' && p.role !== 'DEPARTMENT_HEAD');
  const act = async (p: AiStudioPerson, assign: boolean) => {
    setBusy(p.id);
    setError('');
    try { await aiStudioApi.assignProject(project.id, p.id, assign); notifyAiStudioChanged(); onChanged(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(''); }
  };
  const on = (p: AiStudioPerson) => p.projects.some(x => x.id === project.id);
  const section = (title: string, role: AiStudioPerson['role']) => (
    <div>
      <h3 className="text-sm font-extrabold text-slate-900 mb-2">{title}</h3>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {active.filter(p => p.role === role).map(p => (
          <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0"><div className="text-sm font-semibold text-slate-900 truncate">{p.fullName}</div>{p.leadName && <div className="text-xs text-slate-500">Team Lead: {p.leadName}</div>}</div>
            {on(p)
              ? <button type="button" className={ghostBtn} disabled={busy === p.id} onClick={() => act(p, false)}><UserMinus className="w-4 h-4" aria-hidden="true" /> Remove</button>
              : <button type="button" className={primaryBtn} disabled={busy === p.id} onClick={() => act(p, true)}><UserPlus className="w-4 h-4" aria-hidden="true" /> Add</button>}
          </li>
        ))}
        {active.filter(p => p.role === role).length === 0 && <li className="px-3 py-4 text-sm text-slate-500">Nobody yet.</li>}
      </ul>
    </div>
  );
  return (
    <Dialog title={`People on ${project.name}`} description="A Team Member can join a project only after their Team Lead is on it." onClose={onClose} wide>
      <div className="space-y-4">
        {error && <ErrorBanner message={error} />}
        {section('Team Leads', 'TEAM_HEAD')}
        {section('Team Members', 'TEAM_MEMBER')}
        <div className="flex justify-end"><button type="button" className={ghostBtn} onClick={onClose}>Done</button></div>
      </div>
    </Dialog>
  );
};

/** Department Head / Super Admin: every project with its progress and people; add, edit, assign Team Leads and Team Members, assign a task. */
export const ProjectManagement: React.FC<{ role: AiStudioRole }> = ({ role }) => {
  const [version, setVersion] = useState(0);
  const projects = useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), [version]);
  const people = useLoad<AiStudioPerson[]>(() => aiStudioApi.people(), [version]);
  const [editing, setEditing] = useState<AiStudioProject | 'new' | null>(null);
  const [peopleFor, setPeopleFor] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [openProject, setOpenProject] = useState('');
  const [planFor, setPlanFor] = useState('');
  const [boardFor, setBoardFor] = useState('');
  // 20270414002600: a Production release in the command centre opens its project's releases
  const pendingReleases = usePendingAiStudio('releases');
  const [releasesFor, setReleasesFor] = useState(pendingReleases ?? '');
  const refresh = () => setVersion(v => v + 1);
  useAiStudioChanged(() => { projects.reload(); people.reload(); });
  const list = projects.data ?? [];
  const peopleProject = useMemo(() => list.find(p => p.id === peopleFor) ?? null, [list, peopleFor]);
  return (
    <div className="space-y-6">
      <PageTitle
        title="Project Management"
        subtitle="Every AI Studio project: add projects, change their details, put Team Leads and Team Members on them and follow their progress."
        actions={
          <>
            <button type="button" className={ghostBtn} onClick={() => setAssigning(true)}>Assign task</button>
            <button type="button" className={primaryBtn} onClick={() => setEditing('new')}><Plus className="w-4 h-4" aria-hidden="true" /> Add project</button>
          </>
        }
      />
      {projects.error && <ErrorBanner message={projects.error} onRetry={projects.reload} />}
      {projects.loading && !projects.data && <Spinner label="Loading projects…" />}
      {projects.data && list.length === 0 && <Card className="p-8 text-center text-sm text-slate-500">No project yet. Add the first one.</Card>}
      <div className="grid lg:grid-cols-2 gap-4">
        {list.map(p => (
          <Card key={p.id} className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-extrabold text-slate-900 truncate">{p.code ? <span className="mr-1.5 font-mono text-xs font-semibold text-slate-500" data-testid="project-code">{p.code}</span> : null}{p.name}</h3>
                {p.description && <p className="text-sm text-slate-600 mt-1 line-clamp-2">{p.description}</p>}
                {p.lead || p.owner ? <p className="text-xs text-slate-500 mt-1">{p.owner ? `Owner: ${p.owner.name}` : ''}{p.owner && p.lead ? ' · ' : ''}{p.lead ? `Lead: ${p.lead.name}` : ''}</p> : null}
              </div>
              <ProjectStatusBadge status={p.status} />
            </div>
            <div className="mt-3">{p.deadlineAt ? <DeadlineChip deadlineAt={p.deadlineAt} status={p.status} /> : <span className="text-xs text-slate-500">No deadline set</span>}</div>
            <div className="mt-3"><ProgressBar value={p.tasks.progress} label={`${p.name}: ${p.tasks.progress}% complete`} /></div>
            <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div><dt className="text-slate-500">Tasks</dt><dd className="font-bold text-slate-900">{p.tasks.total}</dd></div>
              <div><dt className="text-slate-500">In progress</dt><dd className="font-bold text-slate-900">{p.tasks.ongoing}</dd></div>
              <div><dt className="text-slate-500">Completed</dt><dd className="font-bold text-slate-900">{p.tasks.completed}</dd></div>
              <div><dt className="text-slate-500">Team Members</dt><dd className="font-bold text-slate-900">{p.memberCount}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-slate-600">Team Leads: {p.leads.length ? p.leads.map(l => l.name).join(', ') : 'none yet'}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={ghostBtn} onClick={() => setPeopleFor(p.id)}><UserPlus className="w-4 h-4" aria-hidden="true" /> People</button>
              <button type="button" className={ghostBtn} onClick={() => setEditing(p)}><Pencil className="w-4 h-4" aria-hidden="true" /> Edit</button>
              <button type="button" className={ghostBtn} onClick={() => setOpenProject(openProject === p.id ? '' : p.id)}>{openProject === p.id ? 'Hide tasks' : 'View tasks'}</button>
              {/* 20270414001000: the project's board */}
              <button type="button" className={ghostBtn} aria-expanded={boardFor === p.id} onClick={() => setBoardFor(boardFor === p.id ? '' : p.id)}>{boardFor === p.id ? 'Hide the board' : 'Board'}</button>
              {/* 20270414000900: the project's milestones and sprints */}
              <button type="button" className={ghostBtn} aria-expanded={planFor === p.id} onClick={() => setPlanFor(planFor === p.id ? '' : p.id)}>{planFor === p.id ? 'Hide the plan' : 'Milestones and sprints'}</button>
              {/* 20270414001700: the project's releases */}
              <button type="button" className={ghostBtn} aria-expanded={releasesFor === p.id} onClick={() => setReleasesFor(releasesFor === p.id ? '' : p.id)}>{releasesFor === p.id ? 'Hide the releases' : 'Releases'}</button>
            </div>
          </Card>
        ))}
      </div>
      {openProject && (
        <div className="space-y-2">
          <CardHead title={`Tasks · ${list.find(p => p.id === openProject)?.name ?? ''}`} />
          <TaskList key={openProject} scope="team" projects={list.filter(p => p.id === openProject)} emptyText="No task in this project yet." />
        </div>
      )}
      {boardFor && list.some(p => p.id === boardFor) && <ProjectBoard key={boardFor} projectId={boardFor} onClose={() => setBoardFor('')} />}
      {planFor && list.some(p => p.id === planFor) && <ProjectPlan key={planFor} projectId={planFor} onClose={() => setPlanFor('')} />}
      {releasesFor && list.some(p => p.id === releasesFor) && <ProjectReleases key={releasesFor} projectId={releasesFor} onClose={() => setReleasesFor('')} />}
      {/* 20270414000300: the stages each task type goes through (the Managing Director changes them) */}
      <TypeRulesCard canEdit={role === 'ADMIN'} />
      {/* 20270414001400: the test templates a test plan is filled from (the Managing Director keeps them) */}
      <TestTemplatesCard />
      {/* 20270414001100: workload and capacity of the people the reader may see (the Managing Director sets the hours of a day) */}
      <WorkloadCard />
      {/* 20270414000800: the developer tickets' reply targets (the Managing Director changes them; developers read them; nobody else sees the card) */}
      <TicketSlaCard />
      {editing && <ProjectDialog project={editing === 'new' ? undefined : editing} people={people.data ?? []} detailsSupported={list.some(p => p.code !== undefined)}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {peopleProject && <PeopleDialog project={peopleProject} people={people.data ?? []} onClose={() => setPeopleFor(null)} onChanged={refresh} />}
      {assigning && <AssignTaskDialog role={role === 'LEAD' ? 'LEAD' : 'HEAD'} projects={list} people={people.data ?? []} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); refresh(); }} />}
    </div>
  );
};

/** Department Head / Super Admin: every task of the department (filter by project and status) and a way to assign a new one. */
export const DepartmentTasks: React.FC<{ role: AiStudioRole }> = ({ role }) => {
  const [version, setVersion] = useState(0);
  const projects = useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), [version]);
  const people = useLoad<AiStudioPerson[]>(() => aiStudioApi.people(), [version]);
  const [assigning, setAssigning] = useState(false);
  return (
    <div className="space-y-6">
      <PageTitle title="Tasks" subtitle="Every task of AI Studio: who has it, its deadline and how far it is." actions={<AssignTaskButton onClick={() => setAssigning(true)} />} />
      {projects.error && <ErrorBanner message={projects.error} onRetry={projects.reload} />}
      <TaskList key={version} scope="team" projects={projects.data ?? []} emptyText="No task has been assigned yet." />
      {assigning && <AssignTaskDialog role={role === 'LEAD' ? 'LEAD' : 'HEAD'} projects={projects.data ?? []} people={people.data ?? []} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); setVersion(v => v + 1); }} />}
    </div>
  );
};
