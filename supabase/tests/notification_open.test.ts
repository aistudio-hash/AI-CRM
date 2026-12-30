/**
 * A notification opens the screen it is about (src/components/notifications/openNotification.ts, used by the bell and the Notification Center):
 * a client chat, an @mention, a meeting, a task. Run with a stand-in for the browser window that records which screen was asked for.
 */
const events: { type: string; detail: any }[] = [];
const fake = new EventTarget();
const realAdd = fake.addEventListener.bind(fake);
(globalThis as any).window = fake;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => undefined };
const record = (name: string) => realAdd(name, e => events.push({ type: name, detail: (e as CustomEvent).detail }));

const { openNotificationTarget } = await import('../../src/components/notifications/openNotification.js');
const { OPEN_CHAT_EVENT } = await import('../../src/components/chat/chatEvents.js');
const meetingEvents = await import('../../src/components/meetings/meetingEvents.js');
const taskEvents = await import('../../src/components/tasks/workUpdateEvents.js');
record(OPEN_CHAT_EVENT);
for (const k of Object.keys(meetingEvents)) if (/EVENT$/.test(k) && typeof (meetingEvents as any)[k] === 'string') record((meetingEvents as any)[k]);
for (const k of Object.keys(taskEvents)) if (/EVENT$/.test(k) && typeof (taskEvents as any)[k] === 'string') record((taskEvents as any)[k]);

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const id = '00000000-0000-4000-8000-000000000042';
const open = (n: { type: string; entityType: string | null; entityId: string | null; messageId?: string | null }) => { events.length = 0; return openNotificationTarget(n); };

check(open({ type: 'CHAT_UNANSWERED', entityType: 'chat', entityId: id }) && events.length === 1 && events[0].type === OPEN_CHAT_EVENT && events[0].detail?.clientConversationId === id,
  'a client chat notification (new conversation, assigned, waiting) opens that client conversation', events);
check(open({ type: 'CHAT_MENTION', entityType: 'chat_mention', entityId: id, messageId: 'm1' }) && events[0]?.detail?.conversationId === id && events[0]?.detail?.messageId === 'm1',
  'a mention opens the group on the message', events);
check(open({ type: 'MEETING_APPROVED', entityType: 'meeting', entityId: id }) && events.length >= 1, 'a meeting notification opens Meetings', events);
check(open({ type: 'TASK_PRIORITY_CHANGED', entityType: 'work_task', entityId: id }) && events.length >= 1, 'a task notification opens the task', events);
// the Sales performance report sent to HR (20270704000100): HR's page, on that week or month; without a usable period the page opens as usual
const sales = await import('../../src/components/sales-performance/salesReportEvents.js');
const { OPEN_HR_TAB_EVENT } = await import('../../src/components/hr/hrTabEvents.js');
record(OPEN_HR_TAB_EVENT); record(sales.OPEN_SALES_REPORT_EVENT);
events.length = 0;
check(openNotificationTarget({ type: 'SALES_PERFORMANCE_REPORT', entityType: 'sales_performance_report', entityId: null, salesReport: { kind: 'WEEK', from: '2026-12-21' } })
  && events[0]?.type === OPEN_HR_TAB_EVENT && events[0].detail === 'hr_sales_performance' && events[1]?.type === sales.OPEN_SALES_REPORT_EVENT && sales.pendingSalesReport()?.from === '2026-12-21', 'the Sales performance report opens HR\'s Sales performance page on that week', events);
sales.clearPendingSalesReport();
check(open({ type: 'SALES_PERFORMANCE_REPORT', entityType: 'sales_performance_report', entityId: null }) && sales.pendingSalesReport() === null, 'without a period it opens the page as usual', events);
check(JSON.stringify(sales.salesReportPeriod('MONTH', '2026-12-01')) === '{"kind":"MONTH","from":"2026-12-01"}' && [['DAY', '2026-12-01'], ['WEEK', '2026-13-45'], ['WEEK', '1 Dec'], [null, null], ['WEEK', 5]].every(([k, f]) => sales.salesReportPeriod(k, f) === null),
  'only a week or month with a real first day is taken over');
check(sales.salesReportFromAddress('?open=sales-report&kind=WEEK&from=2026-12-21')?.period?.kind === 'WEEK' && sales.salesReportFromAddress('?open=sales-report&kind=x')?.period === null && sales.salesReportFromAddress('?open=meeting&id=1') === null,
  'the address of a tapped push');
check(sales.handleSalesReportWorkerMessage({ type: 'open-sales-report', kind: 'MONTH', from: '2026-11-01' }) && sales.pendingSalesReport()?.kind === 'MONTH' && !sales.handleSalesReportWorkerMessage({ type: 'open-chat' }) && !sales.handleSalesReportWorkerMessage(null),
  'a push tapped while the CRM is open');
sales.clearPendingSalesReport();
// a follow-up of a lead that is due (20270713000100): the lead; the notices about several of them name the page and open nothing
const { OPEN_LEAD_EVENT } = await import('../../src/components/leads/openLeadEvents.js');
record(OPEN_LEAD_EVENT);
check(open({ type: 'LEAD_FOLLOW_UP_DUE', entityType: 'customer', entityId: id }) && events.length === 1 && events[0].type === OPEN_LEAD_EVENT && events[0].detail === id, 'a follow-up that is due opens its lead', events);
check(!open({ type: 'LEAD_FOLLOW_UP_DUE', entityType: null, entityId: null }) && !open({ type: 'LEAD_FOLLOW_UPS_OVERDUE', entityType: null, entityId: null }) && events.length === 0, 'several follow-ups open no single lead');
check(open({ type: 'SOMETHING', entityType: null, entityId: null }) === false && events.length === 0, 'a notification about nothing in particular opens nothing (and says so)');
console.log(`=== NOTIFICATION OPEN TESTS PASSED (${passed}) ===`);
