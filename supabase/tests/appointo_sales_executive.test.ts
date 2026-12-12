/**
 * Appointo for a Sales Executive (migration 20270502000200), the parts that need no database: what the API accepts, the words, which leads
 * show "View in Appointo", and what a Sales Executive's demo notification opens. The database rules are in appointo_sales_executive_test.sql.
 */
const fake = new EventTarget();
(globalThis as any).window = fake;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => undefined };

const { syncTargetOf } = await import('../../src/components/business-associate/syncEvents.js');
const { inAppointo } = await import('../../src/components/demo-pipeline/SendToAppointo.js');
const c = await import('../../shared/contracts.js');
const v = await import('../../shared/validation.js');

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const id = '00000000-0000-4000-8000-000000000042';
const id2 = '00000000-0000-4000-8000-000000000043';

// ---- the words
check(c.APPOINTO_STATUSES.join() === 'DEMO_READY,DEMO_SCHEDULED,DEMO_DONE', 'Appointo has exactly three statuses');
check(c.APPOINTO_STATUS_LABEL.DEMO_READY === 'Demo Ready' && c.APPOINTO_STATUS_LABEL.DEMO_SCHEDULED === 'Demo Scheduled' && c.APPOINTO_STATUS_LABEL.DEMO_DONE === 'Demo Done', 'they read Demo Ready, Demo Scheduled, Demo Done');
check(c.DEMO_REQUEST_SOURCE_LABEL.TELECALLER === 'Telecaller' && c.DEMO_REQUEST_SOURCE_LABEL.SALES_EXECUTIVE === 'Sales Executive', 'the two request sources have their names');

// ---- what the API accepts
check(v.seSendToAppointoSchema.safeParse({}).success && v.seSendToAppointoSchema.safeParse({ note: 'Wants online booking' }).success, 'send takes an optional note');
check(!v.seSendToAppointoSchema.safeParse({ note: 'x'.repeat(2001) }).success, 'a very long note is refused');
check(!v.seSendToAppointoSchema.safeParse({ ownerId: id }).success, 'no owner, department or Business Associate can be sent from the browser');
const st = v.seAppointoStatusQuerySchema.safeParse({ ids: `${id},${id2}` });
check(st.success && st.data.ids.length === 2, 'the status takes comma-separated lead ids', st);
check(!v.seAppointoStatusQuerySchema.safeParse({ ids: 'not-a-uuid' }).success, 'a malformed id is refused');
check(v.seAppointoStatusQuerySchema.safeParse({ ids: `${id},${id}` }).data?.ids.length === 1, 'a repeated id is asked once');
check(!v.seAppointoStatusQuerySchema.safeParse({ ids: Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',') }).success, 'at most 100 leads at once');
check(v.seAppointoListQuerySchema.safeParse({ status: 'DEMO_READY', page: '2' }).success && !v.seAppointoListQuerySchema.safeParse({ status: 'DEMO_CANCELLED' }).success,
  'the Sales Executive\'s list filters only by the three statuses');
check(v.baAssignedLeadsQuerySchema.safeParse({ source: 'SALES_EXECUTIVE', appointo: 'DEMO_SCHEDULED' }).success, 'the Business Associate\'s leads filter by request source and Appointo status');
check(!v.baAssignedLeadsQuerySchema.safeParse({ source: 'CUSTOMER' }).success && !v.baAssignedLeadsQuerySchema.safeParse({ appointo: 'DEMO_CANCELLED' }).success, 'other sources and statuses are refused');
check(v.baDemoBoardQuerySchema.safeParse({ source: 'TELECALLER' }).success && v.baDemoBoardQuerySchema.safeParse({ source: 'ALL' }).success
  && !v.baDemoBoardQuerySchema.safeParse({ source: 'X' }).success, 'the demo board filters by request source');
check(v.baAssignedLeadsQuerySchema.safeParse({}).success && v.baDemoBoardQuerySchema.safeParse({}).success, 'both stay valid without the new filters');

// ---- the button
const lead = (o: Partial<import('../../shared/contracts.js').SeAppointoLead>) => ({ leadId: id, contactId: null, demoStatus: null, appointoStatus: null, canSend: true,
  businessAssociate: null, requestedAt: null, demo: null, ...o });
check(!inAppointo(undefined) && !inAppointo(lead({})), 'a lead not yet sent shows Send to Appointo');
check(inAppointo(lead({ canSend: false, appointoStatus: 'DEMO_READY', demoStatus: 'DEMO_REQUIRED' })), 'a sent lead shows View in Appointo');
check(inAppointo(lead({ canSend: false, appointoStatus: 'DEMO_SCHEDULED' })) && inAppointo(lead({ canSend: false, appointoStatus: 'DEMO_DONE' })), 'so does a scheduled or a done demo');
check(!inAppointo(lead({ canSend: true, appointoStatus: 'OTHER', demoStatus: 'DEMO_CANCELLED' })), 'a cancelled demo can be sent again');

// ---- what a notification opens
const t = syncTargetOf({ type: 'DEMO_SCHEDULED', entityType: 'se_lead', entityId: id });
check(t && t.audience === 'ba' && t.page === 'appointments' && t.leadId === id, 'a Sales Executive\'s demo notification opens their Appointo on that lead', t);
check(syncTargetOf({ type: 'BA_DEMO_REQUIRED', entityType: 'ba_contact', entityId: id })?.page === 'demo-management', 'the Business Associate\'s notice still opens Demo Management');

console.log(`APPOINTO SALES EXECUTIVE UNIT CHECKS PASSED (${passed})`);
