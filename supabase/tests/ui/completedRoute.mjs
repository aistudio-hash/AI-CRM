// The Completed section's API (GET /work-tasks/completed) for the Team Tasks browser tests that use team_tasks_harness: it answers from the in-page
// state (window.__state.tasks), the completed ones only, as the database does.
export async function routeCompleted(page) {
  await page.route('**/api/v1/work-tasks/completed**', async route => {
    const rows = await page.evaluate(() => window.__state.tasks.filter(t => t.status === 'COMPLETED').map(t => ({
      id: t.id, parentId: t.parentId ?? null, title: t.title, priority: t.priority, status: 'COMPLETED', progress: t.progress, assigneeId: t.assignee.id, assigneeName: t.assignee.name,
      assignedById: t.assignedBy.id, assignedByName: t.assignedBy.name, departmentId: 'd', department: t.department, team: t.team, dueDate: t.dueDate, completedAt: t.completedAt,
      completedLate: !!t.dueDate && t.completedAt.slice(0, 10) > t.dueDate, latestRemark: t.latestUpdate?.note ?? null, reopenCount: 0 })));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { total: rows.length, page: 1, pageSize: 10, rows, departments: [] } }) });
  });
}
