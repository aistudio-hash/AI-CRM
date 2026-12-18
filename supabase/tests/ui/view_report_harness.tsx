import React from 'react';
import { createRoot } from 'react-dom/client';
import { HeadReports } from '../../../src/components/tasks/head/HeadReports';
import { officeToday } from '../../../src/lib/officeTime';
import './withAppFeedback';

/**
 * The real Task Reports > Reports page of the Department Head (HeadReports) with its View Report window. The task data is a fixed fake; the CRM API is a small fake
 * in the page that answers GET /work-reports/employee/:id/daily-reports the way employee_daily_reports does (date range, newest first, paging, a refusal for a
 * person outside the caller's line) and records every request in window.__calls.
 */
const w = window as any;
w.__calls = [];
const TODAY = officeToday();
const day = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const at = (n: number, hh: string) => `${day(n)}T${hh}:00.000Z`;

const people = [
  { id: 'head', fullName: 'Mansi Head', role: 'DEPARTMENT_HEAD', teamId: null, departmentId: 'd1', status: 'ACTIVE', position: 'Department Head' },
  { id: 'lead1', fullName: 'Leena Lead', role: 'TEAM_HEAD', teamId: 't1', departmentId: 'd1', status: 'ACTIVE', position: 'Team Lead' },
  { id: 'mia', fullName: 'Mia Member', role: 'TEAM_MEMBER', teamId: 't1', departmentId: 'd1', status: 'ACTIVE', position: 'Graphic Designer' },
  { id: 'many', fullName: 'Manny Many', role: 'TEAM_MEMBER', teamId: 't1', departmentId: 'd1', status: 'ACTIVE', position: 'Video Editor' },
  { id: 'none', fullName: 'Nora Nothing', role: 'TEAM_MEMBER', teamId: 't1', departmentId: 'd1', status: 'ACTIVE', position: null },
  { id: 'outside', fullName: 'Otto Outside', role: 'TEAM_MEMBER', teamId: 't9', departmentId: 'd9', status: 'ACTIVE', position: null }
];
let n = 0;
const task = (assigneeId: string, assignedBy: string, parentId: string | null, status: string) => ({
  id: `task${++n}`, departmentId: 'd1', teamId: 't1', parentId, customerId: null, title: `Task ${n}`, description: null, priority: 'MEDIUM', dueDate: '2099-01-01', assignedBy, assigneeId, status,
  progress: status === 'COMPLETED' ? 100 : 20, lastUpdateNote: null, lastUpdateAt: null, completedAt: null, createdAt: new Date().toISOString(), assignmentNote: null, division: null, handling: null
});
const tasks = [task('lead1', 'head', null, 'COMPLETED'), task('lead1', 'head', null, 'IN_PROGRESS'),
  task('mia', 'lead1', 'task1', 'COMPLETED'), task('mia', 'lead1', 'task1', 'IN_PROGRESS'), task('many', 'lead1', 'task1', 'IN_PROGRESS'), task('none', 'lead1', 'task1', 'ASSIGNED'), task('outside', 'lead1', 'task1', 'ASSIGNED')];
const data = { tasks, updates: [], people, directory: people, teams: [], loading: false, error: null, reload: async () => undefined, deletable: new Set<string>() } as any;

const rep = (id: string, date: string, completed: string | null, pending: string | null, note: string | null, extra: any = {}) => ({
  id, reportDate: date, title: 'Daily report', status: 'APPROVED', revision: 1, workCompleted: completed, workPending: pending, additionalNote: note,
  submittedAt: `${date}T12:30:00.000Z`, lastEditedAt: null, editCount: 0, assignedTaskCount: 1, ...extra });
const store: Record<string, any[]> = {
  mia: [
    rep('mia0', day(0), 'Designed the Diwali banner for the festival campaign', 'Waiting for the client logo', 'Client call at 4 pm', { assignedTaskCount: 0 }),
    rep('mia1', day(-3), 'Finished the brochure layout', null, null, { lastEditedAt: at(-3, '15:00'), editCount: 1, status: 'SUBMITTED' }),
    rep('mia2', day(-20), 'Started the banner design', 'Colours', 'Note from last month', { status: 'REVISION_REQUIRED' })
  ],
  many: Array.from({ length: 25 }, (_, i) => rep(`many${i}`, day(-i), `Work number ${i}`, null, null)),
  none: []
};
const EMP: Record<string, any> = { mia: ['Mia Member', 'Graphic Designer'], many: ['Manny Many', 'Video Editor'], none: ['Nora Nothing', null] };

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  const q = Object.fromEntries(url.searchParams);
  w.__calls.push({ method: (init?.method || 'GET').toUpperCase(), path: p, query: q });
  const ok = (d: unknown) => new Response(JSON.stringify({ success: true, data: d }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fail = (status: number, code: string, message: string) => new Response(JSON.stringify({ success: false, error: { code, message } }), { status, headers: { 'Content-Type': 'application/json' } });
  const m = /^\/work-reports\/employee\/([^/]+)\/daily-reports$/.exec(p);
  if (m) {
    const id = m[1];
    if (!EMP[id]) return fail(403, 'FORBIDDEN', 'You can open daily reports only for the people who report to you.');
    // a slow answer for "all time" so a quick switch to another period can be tried against it
    if (!q.from && !q.to) await new Promise(r => setTimeout(r, 350));
    const limit = Number(q.limit ?? 30), offset = Number(q.offset ?? 0);
    const rows = store[id].filter(r => (!q.from || r.reportDate >= q.from) && (!q.to || r.reportDate <= q.to)).sort((a, b) => (a.reportDate < b.reportDate ? 1 : -1));
    return ok({ employee: { id, name: EMP[id][0], designation: EMP[id][1], department: 'Design Studio', team: 'Creative', level: 'MEMBER' },
      from: q.from ?? null, to: q.to ?? null, offset, limit, hasMore: rows.length > offset + limit, reports: rows.slice(offset, offset + limit) });
  }
  return ok(null);
};

let root: ReturnType<typeof createRoot> | null = null;
w.mount = () => {
  root?.unmount();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  root.render(<HeadReports data={data} />);
};
w.day = day;
