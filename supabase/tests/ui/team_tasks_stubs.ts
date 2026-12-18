// A stand-in Supabase client for the Team Tasks browser test (CEO's task list and the task details): rpc() answers from a small in-page state, records what
// was sent, and a "realtime" change can be pushed with window.__emitChange().
const calls: { fn: string; args: any }[] = [];
const w = window as any;
w.__calls = calls;
const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const iso = (offsetMin: number) => new Date(Date.now() + offsetMin * 60_000).toISOString();

const node = (id: string, assignee: [string, string, string], o: any = {}) => ({
  id, parentId: null, title: 'daily report', description: null, assignmentNote: null, priority: 'MEDIUM', status: 'IN_PROGRESS', progress: 40, function: 'SUPPORT', handling: null,
  assignee: { id: assignee[0], name: assignee[1], role: assignee[2] }, assignedBy: { id: 'ceo', name: 'Ashwini rajput' }, department: 'Wabastore', team: null,
  assignedAt: iso(-60 * 24 * 3), dueDate: day(5), completedAt: null, latestUpdate: null, children: [], ...o
});
const mia = node('t-mia', ['mia', 'Mia Member', 'TEAM_MEMBER'], { parentId: 't-aak', title: 'daily report', progress: 30, status: 'IN_PROGRESS', department: 'Digitree Infotech', team: 'Digitree Support',
  assignedBy: { id: 'aak', name: 'Aakanksha Bhavsar' }, latestUpdate: { note: 'Called ten customers', at: iso(-30) } });
const state: any = {
  // the list the CEO sees (operations_tasks)
  tasks: [
    node('t-janvi', ['janvi', 'Janvi Wari', 'TEAM_HEAD'], { title: 'share new customer list', priority: 'HIGH', status: 'ASSIGNED', progress: 0, team: 'Support', dueDate: day(0), assignedAt: iso(-60 * 24) }),
    node('t-rutuja', ['rut', 'Rutuja Turkewadkar', 'DEPARTMENT_HEAD'], { department: 'D Talk Corporation', status: 'COMPLETED', progress: 100, dueDate: day(-4), completedAt: iso(-60 * 24 * 2),
      assignedAt: iso(-60 * 24 * 5), latestUpdate: { note: 'ias academy share AI QR details https://example.com/qr-sheet.', at: iso(-60 * 24 * 2) } }),
    node('t-aak', ['aak', 'Aakanksha Bhavsar', 'DEPARTMENT_HEAD'], { department: 'Digitree Infotech', status: 'IN_PROGRESS', progress: 60, dueDate: day(-3), assignedAt: iso(-60 * 24 * 4),
      latestUpdate: { note: 'Reviewing the reports', at: iso(-60 * 5) }, children: [mia] })
  ],
  // what GET /work-tasks/:id/management returns (set by the test): null = the server cannot say (before the migration)
  management: {} as Record<string, any>,
  // updates the employee sent after the page opened (newest first)
  more: {} as Record<string, any[]>
};
w.__state = state;

const history = (id: string, who: [string, string]) => ({
  rut: [
    { id: 'u4', at: iso(-60 * 24 * 2), authorId: who[0], authorName: who[1], status: 'COMPLETED', progress: 100, workCompleted: 'Sent the final report. Deliverable: https://example.com/final-report.pdf.', remainingWork: null, blockers: null, nextSteps: 'Nothing left to do', expectedCompletion: null, note: null, requestId: null },
    { id: 'u3', at: iso(-60 * 24 * 3), authorId: who[0], authorName: who[1], status: 'IN_PROGRESS', progress: 75, workCompleted: 'Frontend integration completed', remainingWork: 'Final testing', blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null },
    { id: 'u2', at: iso(-60 * 24 * 4 + 150), authorId: who[0], authorName: who[1], status: 'IN_PROGRESS', progress: 50, workCompleted: 'Backend implementation completed', remainingWork: 'Frontend and testing', blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null },
    { id: 'u1', at: iso(-60 * 24 * 4), authorId: who[0], authorName: who[1], status: 'IN_PROGRESS', progress: 25, workCompleted: 'Started working', remainingWork: null, blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null }
  ],
  aak: [
    { id: 'a1', at: iso(-60 * 5), authorId: who[0], authorName: who[1], status: 'IN_PROGRESS', progress: 60, workCompleted: 'Reviewing the reports', remainingWork: 'Two reports left', blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null }
  ],
  mia: [
    { id: 'm1', at: iso(-30), authorId: who[0], authorName: who[1], status: 'IN_PROGRESS', progress: 30, workCompleted: 'Called ten customers', remainingWork: 'Twenty more calls', blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null }
  ],
  janvi: []
} as Record<string, any[]>)[id] ?? [];

const mkDetails = (taskId: string) => {
  const n = [...state.tasks, mia].find(x => x.id === taskId)!;
  const ups = [...(state.more[taskId] ?? []), ...history(n.assignee.id, [n.assignee.id, n.assignee.name])];
  const done = n.status === 'COMPLETED';
  return {
    task: {
      id: n.id, parentId: n.parentId, title: n.title, description: `Details of ${n.title}`, priority: n.priority, status: n.status, progress: n.progress, dueDate: n.dueDate,
      createdAt: n.assignedAt, completedAt: n.completedAt, lastUpdateAt: ups[0]?.at ?? null, lastUpdateNote: ups[0]?.workCompleted ?? null, assignmentNote: n.assignmentNote, handling: null,
      overdue: !done && !!n.dueDate && n.dueDate < day(0), blocked: n.status === 'BLOCKED',
      assignee: { id: n.assignee.id, name: n.assignee.name, role: n.assignee.role, designation: n.assignee.role === 'TEAM_HEAD' ? 'Team Lead' : n.assignee.role === 'TEAM_MEMBER' ? 'Support Executive' : 'Department Head', team: n.team, department: n.department },
      assignedBy: { id: n.assignedBy.id, name: n.assignedBy.name, designation: 'CEO' }, customer: null
    },
    updates: ups, requests: [], canUpdate: false, canRequest: false, canManage: true,
    timeline: [
      { kind: 'TASK_CREATED', at: n.assignedAt, actorName: n.assignedBy.name, note: null, data: {} },
      { kind: 'TASK_ASSIGNED', at: n.assignedAt, actorName: n.assignedBy.name, note: null, data: { assignee: n.assignee.name } },
      ...[...ups].reverse().map((u: any, i: number, all: any[]) => ({ kind: 'PROGRESS_UPDATE', at: u.at, actorName: u.authorName, note: u.workCompleted, data: { status: u.status, progress: u.progress, statusChangedFrom: i === 0 ? null : all[i - 1].status } }))
    ]
  };
};
const answers: Record<string, (a: any) => any> = {
  operations_task_assignees: () => [],
  task_direct_assignees: () => [],
  operations_tasks: () => state.tasks,
  // the Active list: the database leaves the completed tasks out (the Completed section lists those, a page at a time)
  operations_tasks_active: () => state.tasks.filter((t: any) => t.status !== 'COMPLETED'),
  work_task_details: a => mkDetails(a.p_task),
  task_hierarchy: a => { const n = [...state.tasks].find(x => x.id === a.p_task); if (n) return n; if (a.p_task === 't-mia') return mia; throw new Error('Task not found.'); },
  work_task_delete_preview: () => ({ canDelete: false })
};
const handlers: (() => void)[] = [];
w.__emitChange = () => handlers.forEach(h => h());
const chain: any = { on: (_type: string, _filter: any, cb: () => void) => { handlers.push(cb); return chain; }, subscribe: () => chain };
const fake = {
  rpc: async (fn: string, args: any) => {
    calls.push({ fn, args });
    if (!(fn in answers)) return { data: null, error: { message: `unexpected ${fn}` } };
    try { return { data: JSON.parse(JSON.stringify(answers[fn](args))), error: null }; } catch (e) { return { data: null, error: { message: `NOT_FOUND: ${(e as Error).message}` } }; }
  },
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  channel: () => chain, removeChannel: async () => undefined
};
export const getSupabase = () => fake;
export const getSupabaseConfig = () => ({ url: 'http://test', isConfigured: true });
export const requireSupabase = () => fake;
