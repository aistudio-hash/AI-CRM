/**
 * Telecaller <-> Business Associate synchronisation, the parts that need no database (migration 20270327000100; docs/TELECALLER_BA_SYNC.md):
 * the words both dashboards use, what a notification opens, and what the API accepts. The database rules are in telecaller_ba_sync_test.sql.
 */
const events: { type: string; detail: any }[] = [];
const fake = new EventTarget();
const realAdd = fake.addEventListener.bind(fake);
(globalThis as any).window = fake;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => undefined };

const { openNotificationTarget } = await import('../../src/components/notifications/openNotification.js');
const { OPEN_SYNC_EVENT, syncTargetOf } = await import('../../src/components/business-associate/syncEvents.js');
const c = await import('../../shared/contracts.js');
const v = await import('../../shared/validation.js');
const { categoryOf } = await import('../../src/lib/notifications/notificationCategory.js');
realAdd(OPEN_SYNC_EVENT, e => events.push({ type: OPEN_SYNC_EVENT, detail: (e as CustomEvent).detail }));

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const id = '00000000-0000-4000-8000-000000000042';

// ---- the words
check(c.DEMO_WORKFLOW_STATUSES.length === 10 && c.DEMO_WORKFLOW_STATUSES.every(s => typeof c.DEMO_WORKFLOW_LABEL[s] === 'string' && c.DEMO_WORKFLOW_LABEL[s].length > 3), 'every one of the ten demo statuses has a label');
check(['Demo Required', 'Demo Pending', 'Demo Proposed', 'Demo Scheduled', 'Demo Confirmed', 'Demo Rescheduled', 'Demo Completed', 'Demo Cancelled', 'Client No-show', 'Follow-up Required']
  .every(l => Object.values(c.DEMO_WORKFLOW_LABEL).includes(l)), 'the labels are the ten of the request');
check(c.QUALIFICATION_LABEL.HOT === 'Hot' && c.QUALIFICATION_LABEL.WARM === 'Mediocre' && c.QUALIFICATION_LABEL.COLD === 'Cold', 'the stored Warm is shown as Mediocre');
check(c.BA_SETTABLE_DEMO_STATUSES.every(s => (c.DEMO_WORKFLOW_STATUSES as readonly string[]).includes(s)) && !(c.BA_SETTABLE_DEMO_STATUSES as readonly string[]).includes('DEMO_COMPLETED')
  && !(c.BA_SETTABLE_DEMO_STATUSES as readonly string[]).includes('DEMO_REQUIRED'), 'the Business Associate cannot set the statuses only the Telecaller or the real demo sets');

// ---- what a notification opens
const open = (n: { type: string; entityType: string | null; entityId: string | null }) => { events.length = 0; return openNotificationTarget(n); };
check(open({ type: 'TC_DEMO_SCHEDULED', entityType: 'tc_lead', entityId: id }) && events.length === 1 && events[0].detail.audience === 'telecaller' && events[0].detail.page === 'demos' && events[0].detail.leadId === id,
  'a demo notification for the Telecaller opens My Demos on that lead', events);
check(open({ type: 'BA_NEW_LEAD', entityType: 'ba_contact', entityId: id }) && events[0].detail.audience === 'ba' && events[0].detail.page === 'assigned-leads' && events[0].detail.contactId === id,
  'a new-lead notification opens the Business Associate\'s Assigned Leads on that lead', events);
check(open({ type: 'BA_DEMO_REQUIRED', entityType: 'ba_contact', entityId: id }) && events[0].detail.page === 'demo-management' && events[0].detail.contactId === id, 'a demo-required notification opens Demo Management on that lead', events);
check(open({ type: 'BA_DEMO_BOOKED', entityType: 'ba_demo', entityId: id }) && events[0].detail.audience === 'any' && events[0].detail.page === 'demo-management',
  'a demo notification is for whoever received it (the Business Associate or the Telecaller who booked): each dashboard opens its own page', events);
check(syncTargetOf({ type: 'X', entityType: 'meeting', entityId: id }) === null, 'other notifications are not claimed by the synchronisation routing');
check(open({ type: 'X', entityType: 'tc_lead', entityId: null }) && events[0].detail.leadId === undefined, 'a notification without a lead id still opens the page');

// ---- the category shown on each notification the synchronisation writes
check(['BA_NEW_LEAD', 'BA_DEMO_REQUIRED', 'BA_LEAD_QUALIFICATION', 'TC_DEMO_SCHEDULED', 'TC_DEMO_RESCHEDULED', 'TC_DEMO_COMPLETED', 'TC_DEMO_CANCELLED', 'TC_DEMO_NO_SHOW', 'TC_DEMO_STATUS'].every(t => categoryOf(t, null) === 'Sales'),
  'every notification the synchronisation writes is a Sales notification (not "Other")');

// ---- what the API accepts
const q = v.baAssignedLeadsQuerySchema;
check(q.safeParse({ demoOnly: 'true', temperature: 'WARM', demoStatus: 'DEMO_REQUIRED', page: '2' }).success && (q.parse({ demoOnly: 'true' }) as any).demoOnly === true && (q.parse({ demoOnly: '0' }) as any).demoOnly === false, 'the assigned-leads query takes demoOnly as true / false / 1 / 0');
check(!q.safeParse({ page: '100001' }).success && q.safeParse({ page: '100000' }).success, 'a page number is capped so the offset cannot overflow');
check(!q.safeParse({ temperature: 'LUKEWARM' }).success && !q.safeParse({ demoStatus: 'SOON' }).success && !q.safeParse({ unknown: 1 }).success, 'it refuses an unknown qualification, status or parameter');
check(v.baDemoWorkflowStatusSchema.safeParse({ status: 'DEMO_CONFIRMED', note: 'ok' }).success && !v.baDemoWorkflowStatusSchema.safeParse({ status: 'DEMO_COMPLETED' }).success && !v.baDemoWorkflowStatusSchema.safeParse({ status: 'DEMO_REQUIRED' }).success,
  'a Business Associate can set Pending / Proposed / Confirmed / Follow-up Required only');
check(v.baDemoSummarySchema.safeParse({ summary: ' Liked it ' }).success && !v.baDemoSummarySchema.safeParse({ summary: '   ' }).success && !v.baDemoSummarySchema.safeParse({ summary: 'x'.repeat(2001) }).success, 'a demo summary is 1 to 2,000 characters');
check(v.baContactTouchSchema.safeParse({ channel: 'CALL' }).success && !v.baContactTouchSchema.safeParse({ channel: 'FAX' }).success, 'contacting the client is a call, e-mail or WhatsApp');
check(v.telecallerDemoRequiredSchema.parse({}).required === true && v.telecallerDemoRequiredSchema.safeParse({ required: false }).success && !v.telecallerDemoRequiredSchema.safeParse({ required: 'yes' }).success, 'a demo request defaults to "required"');
check(v.telecallerBaLinkSchema.safeParse({ baId: id }).success && v.telecallerBaLinkSchema.safeParse({ baId: null }).success && !v.telecallerBaLinkSchema.safeParse({ baId: 'x' }).success && !v.telecallerBaLinkSchema.safeParse({}).success, 'a link takes a Business Associate id, or null to remove it');
check(v.telecallerDemosQuerySchema.safeParse({ status: 'CLIENT_NO_SHOW', search: 'abc' }).success && !v.telecallerDemosQuerySchema.safeParse({ status: 'NO_SHOW' }).success, 'the Telecaller\'s My Demos filter takes the ten statuses');
console.log(`=== TELECALLER / BUSINESS ASSOCIATE SYNC UNIT TESTS PASSED (${passed}) ===`);
