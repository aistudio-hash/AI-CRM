/**
 * The Crocodial sync worker (server/crocodial/sync.ts) with a fake fetch and a stub database: every page is stored as it arrives with
 * the page to resume from, a full pull sends no updated_since and an incremental one sends the checkpoint, a pull stops at the time budget
 * and resumes from its page, one failing resource does not stop the others, a refused token stops the connection, nothing is called
 * without a token, and only the needed fields are kept.
 */
import { personName, resumePage, runCrocodialSync, scheduledBookings, sinceParam, storeExtra, TO_STORE, TO_STORE_EXTRA } from '../../server/crocodial/sync.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const B = 'https://app.crocodial.app/api/datalake/outbound';
const TOKEN = 'test-token-not-real-5678';
const env = { CROCODIAL_TOKEN_MP: TOKEN } as any;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const page = (rows: unknown[], next: string | null) => json(200, { success: true, data: rows, meta: { page: 1, per_page: 500, total: rows.length, timezone: 'Asia/Kolkata', next_page_url: next } });
const sleep = async () => undefined;

/** A fake Crocodial: answers by resource and page; records every request. */
function crocodial(answers: Record<string, (u: URL) => Response>) {
  const urls: URL[] = [];
  const f = async (url: string) => {
    const u = new URL(url);
    urls.push(u);
    const res = u.pathname.split('/').pop()!;
    const a = answers[res];
    return a ? a(u) : page([], null);
  };
  return { f, urls };
}

/** A stub database: one connection due; begin answers from `begins`; records stores and finishes. */
function stubDb(begins: Record<string, any> = {}) {
  const stores: any[] = [];
  const finishes: any[] = [];
  const statuses: any[] = [];
  const db: any = {
    rpc: async (fn: string, a: any) => {
      if (fn === 'croc_sync_due') return { data: [{ id: 'c1', credentialRef: 'CROCODIAL_TOKEN_MP' }], error: null };
      if (fn === 'croc_store_directory') return { data: {}, error: null };
      if (fn === 'croc_connection_status') { statuses.push(a); return { data: null, error: null }; }
      if (fn === 'croc_sync_begin') return { data: begins[a.p_resource] ?? { ok: true, full: true, since: null, page: 1 }, error: null };
      if (fn === 'croc_sync_store') { stores.push(a); return { data: a.p_rows.length, error: null }; }
      if (fn === 'croc_sync_finish') { finishes.push(a); return { data: {}, error: null }; }
      return { data: null, error: { message: 'unexpected ' + fn } };
    }
  };
  return { db, stores, finishes, statuses };
}

// ---------------------------------------------------------------------------- a full pull over two pages
{
  const { f, urls } = crocodial({
    'call-logs': u => u.searchParams.get('page') === '1'
      ? page([{ id: 1, called_by: { id: 4138, name: 'sachin' }, lead: { id: 9 }, call_type: 'outgoing', call_at: '2026-11-18T10:00:00+05:30', duration_seconds: 60, connected: true,
                phone_number: '+919800000001', raw_number: '098000 00001', contact_name: 'Ravi', location: 'Gujarat', sim_slot: '0', spam: false }], `${B}/call-logs?per_page=500&page=2`)
      : page([{ id: 2, called_by: { id: 4138 }, lead: null, call_type: 'incoming', call_at: '2026-11-18T11:00:00+05:30', duration_seconds: 0, connected: false }], null)
  });
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env, fetch: f, sleep, minGapMs: 0 });
  const calls = s.stores.filter(x => x.p_resource === 'call-logs');
  check(calls.length === 2 && calls[0].p_next_page === 2 && calls[1].p_next_page === null, 'every page is stored as it arrives, with the page to resume from', calls.map(c => c.p_next_page));
  check(s.finishes.filter(x => x.p_outcome === 'DONE').length === 4 && r.connections[0].health === 'OK', 'all four resources are read to the end', s.finishes);
  check(urls.filter(u => u.pathname.endsWith('call-logs')).every(u => !u.searchParams.has('updated_since')), 'a full pull asks for everything (no updated_since)');
  check(['leads', 'call-logs', 'followups', 'remarks'].every(res => urls.some(u => u.pathname.endsWith(res))) && !urls.some(u => /recordings/.test(u.pathname)),
    'leads, call logs, follow-ups and remarks are read; recordings never');
  check(urls[0].pathname.endsWith('employees'), 'the account\'s users are refreshed first');
  const order = urls.map(u => u.pathname.split('/').pop()).filter(r => r !== 'employees' && r !== 'branches').filter((r, i, a) => a.indexOf(r) === i);
  check(JSON.stringify(order) === JSON.stringify(['leads', 'followups', 'remarks', 'call-logs']), 'the small lists are read first, the large call log last (a long first read never holds them back)', order);
  const stored = calls[0].p_rows[0];
  check(stored.calledBy === 4138 && stored.lead === 9 && stored.callType === 'outgoing' && stored.durationSeconds === 60 && stored.connected === true,
    'a call keeps who made it (the Crocodial user id), the lead, type, time, duration and whether it connected', stored);
  check(!('raw_number' in stored) && !('rawNumber' in stored) && !('location' in stored) && !('sim_slot' in stored) && !('spam' in stored), 'the raw number, location, SIM and spam flag are not kept');
  check(calls[1].p_rows[0].lead === null, 'a call without a lead stays without one (no guessing)');
}

// ---------------------------------------------------------------------------- incremental and resumed pulls
{
  const { f, urls } = crocodial({});
  const s = stubDb({
    leads: { ok: true, full: false, since: '2026-11-19T04:20:00.000Z', page: 1 },
    'call-logs': { ok: true, full: false, since: '2026-11-19T04:20:00.000Z', page: 3 },
    followups: { ok: false, reason: 'RUNNING' }
  });
  const r = await runCrocodialSync({ db: s.db, env, fetch: f, sleep, minGapMs: 0 });
  const leads = urls.find(u => u.pathname.endsWith('leads'))!;
  check(leads.searchParams.get('updated_since') === '2026-11-19T04:20:00+00:00' && sinceParam('2026-11-19T04:20:00.000Z') === '2026-11-19T04:20:00+00:00',
    'an incremental pull asks for rows updated since the checkpoint (date-time with an offset)');
  // (CROC-05) it re-reads the last page it stored too: rows that left Crocodial's list in between would otherwise slide past unread
  check(urls.find(u => u.pathname.endsWith('call-logs'))!.searchParams.get('page') === '2', 'a pull in progress resumes one page back (page 3 stopped: reads 2 again)');
  check(urls.find(u => u.pathname.endsWith('leads'))!.searchParams.get('page') === '1', 'a new pull starts on page 1');
  check(resumePage(null) === 1 && resumePage(undefined) === 1 && resumePage(1) === 1 && resumePage(2) === 1 && resumePage(10) === 9, 'resume page: never below 1');
  check(!urls.some(u => u.pathname.endsWith('followups')) && r.connections[0].resources.find(x => x.resource === 'followups')!.outcome === 'SKIPPED',
    'a resource another run holds is skipped, not fetched twice');
  check(urls.every(u => u.searchParams.get('per_page') === '500' || u.pathname.endsWith('employees') || u.pathname.endsWith('branches')), 'pages of 500 rows');
}

// ---------------------------------------------------------------------------- how often, no automatic full re-read, at most 10 pages a run
{
  const { f } = crocodial({});
  const seen: { due: any[]; begin: any[] } = { due: [], begin: [] };
  const s = stubDb();
  const inner = s.db.rpc;
  s.db.rpc = async (fn: string, a: any) => { if (fn === 'croc_sync_due') seen.due.push(a); if (fn === 'croc_sync_begin') seen.begin.push(a); return inner(fn, a); };
  await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0 });
  // the hourly tick must find a connection that was stamped a few seconds AFTER the previous tick due again: the interval asked for is the
  // setting less half a 5-minute tick, never the whole hour (with the whole hour every second tick was skipped: a sync every two hours)
  check(seen.due[0]?.p_min_interval === '3450 seconds', 'a scheduled run asks for connections not synced in the last hour, less half a tick (the default)', seen.due[0]);
  check(seen.begin.length > 0 && seen.begin.every(b => 'p_full_every' in b && b.p_full_every === null), 'a scheduled run never asks for a full re-read on its own', seen.begin);
  seen.due.length = 0; seen.begin.length = 0;
  await runCrocodialSync({ db: s.db, env: { ...env, CROCODIAL_SYNC_EVERY_MINUTES: '30' }, fetch: f as any, sleep, minGapMs: 0 });
  check(seen.due[0]?.p_min_interval === '1650 seconds', 'the interval follows CROCODIAL_SYNC_EVERY_MINUTES', seen.due[0]);
  seen.due.length = 0; seen.begin.length = 0;
  await runCrocodialSync({ db: s.db, env: { ...env, CROCODIAL_SYNC_EVERY_MINUTES: '5' }, fetch: f as any, sleep, minGapMs: 0 });
  check(seen.due[0]?.p_min_interval === '150 seconds', 'the shortest setting (5 minutes) still leaves a positive interval', seen.due[0]);
  seen.due.length = 0; seen.begin.length = 0;
  await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0, connectionId: 'c1' });
  check(seen.begin.length > 0 && seen.begin.every(b => b.p_full_every === '7 days'), 'Sync now still does the weekly full re-read when it is due', seen.begin);
  // an employee's Refresh reads one connection as well, but never starts the full re-read (it rewrites every row of the account)
  seen.due.length = 0; seen.begin.length = 0;
  await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0, connectionId: 'c1', context: 'REFRESH' });
  check(seen.begin.length > 0 && seen.begin.every(b => b.p_full_every === null), 'a Refresh never asks for the full re-read', seen.begin);
}

// ---------------------------------------------------------------------------- several Admin accounts: side by side, two at a time, each on its own
{
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];
  let running = 0;
  let most = 0;
  const { f } = crocodial({});
  const slow = async (url: string) => { running++; most = Math.max(most, running); await new Promise(r => setTimeout(r, 5)); running--; return f(url); };
  const s = stubDb();
  const inner = s.db.rpc;
  s.db.rpc = async (fn: string, a: any) => {
    if (fn === 'croc_sync_due') return { data: ids.map(id => ({ id, credentialRef: 'CROCODIAL_TOKEN_MP' })), error: null };
    // the third account's directory cannot be stored: an unexpected failure of one account
    if (fn === 'croc_store_directory' && a.p_connection === 'c3') throw new Error('boom');
    return inner(fn, a);
  };
  const r = await runCrocodialSync({ db: s.db, env, fetch: slow as any, sleep, minGapMs: 0, budgetMs: 60_000 });
  check(r.connections.length === 5 && ids.every(id => r.connections.some(c => c.connectionId === id)), 'every due account is read in one run', r.connections.map(c => c.connectionId));
  check(most === 2, 'at most two accounts are read at the same time', most);
  check(r.connections.filter(c => c.health === 'OK').length === 4 && r.connections.find(c => c.connectionId === 'c3')!.health !== 'OK',
    'one account failing does not stop the others', r.connections.map(c => [c.connectionId, c.health]));
  check(ids.filter(id => id !== 'c3').every(id => s.finishes.filter(x => x.p_connection === id && x.p_outcome === 'DONE').length === 4), 'each of the other accounts read all four resources');
}
{
  let n = 0;
  const { f } = crocodial({ leads: u => page([{ id: ++n }], `${B}/leads?per_page=500&page=${Number(u.searchParams.get('page')) + 1}`) });
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0, budgetMs: 60_000 });
  const leads = r.connections[0].resources.find(x => x.resource === 'leads')!;
  check(leads.outcome === 'PARTIAL' && leads.pages === 10 && s.stores.filter(x => x.p_resource === 'leads').at(-1).p_next_page === 11,
    'one run reads at most 10 pages of a resource (5,000 rows); the rest continues next run', leads);
}
{
  // Sync now (the Super Admin, one connection) is not capped: a full read finishes in one press, within its time budget
  let n = 0;
  const { f } = crocodial({ leads: u => (Number(u.searchParams.get('page')) < 15 ? page([{ id: ++n }], `${B}/leads?per_page=500&page=${Number(u.searchParams.get('page')) + 1}`) : page([{ id: ++n }], null)) });
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0, budgetMs: 60_000, connectionId: 'c1' });
  const leads = r.connections[0].resources.find(x => x.resource === 'leads')!;
  check(leads.outcome === 'DONE' && leads.pages === 15, 'Sync now reads past 10 pages and finishes in one press', leads);
}

// ---------------------------------------------------------------------------- the time budget
{
  let n = 0;
  const { f } = crocodial({ leads: u => page([{ id: ++n }], `${B}/leads?per_page=500&page=${Number(u.searchParams.get('page')) + 1}`) });
  const s = stubDb();
  const slow = async (url: string, init: RequestInit) => { await new Promise(r => setTimeout(r, 30)); return f(url); };
  const r = await runCrocodialSync({ db: s.db, env, fetch: slow as any, sleep, minGapMs: 0, budgetMs: 200 });
  const leads = r.connections[0].resources.find(x => x.resource === 'leads')!;
  check(leads.outcome === 'PARTIAL' && s.finishes.some(x => x.p_resource === 'leads' && x.p_outcome === 'PARTIAL'), 'a pull that runs out of time stops and is recorded as partial (it resumes next run)', leads);
  check(s.stores.at(-1).p_next_page === leads.pages + 1, 'the page to resume from is the next one');
}

// ---------------------------------------------------------------------------- failures
{
  const { f } = crocodial({ 'call-logs': () => json(500, {}) });
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env, fetch: f, sleep, minGapMs: 0 });
  const res = Object.fromEntries(r.connections[0].resources.map(x => [x.resource, x.outcome]));
  check(res['call-logs'] === 'FAILED' && res.leads === 'DONE' && res.followups === 'DONE' && res.remarks === 'DONE', 'a failing resource does not stop the others', res);
  check(s.finishes.find(x => x.p_resource === 'call-logs').p_outcome === 'FAILED' && s.statuses.at(-1).p_health === 'ERROR', 'it is recorded, and the connection shows the error');
}
{
  const { f, urls } = crocodial({ leads: () => json(401, { success: false, message: 'Unauthenticated' }) });
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env, fetch: f, sleep, minGapMs: 0 });
  check(r.connections[0].health === 'AUTH_FAILED' && !urls.some(u => u.pathname.endsWith('call-logs')), 'a refused token stops the connection (nothing more is called)');
}
{
  const { f, urls } = crocodial({});
  const s = stubDb();
  const r = await runCrocodialSync({ db: s.db, env: {} as any, fetch: f, sleep, minGapMs: 0 });
  check(r.connections[0].health === 'NO_CREDENTIAL' && urls.length === 0 && s.statuses[0].p_health === 'NO_CREDENTIAL', 'without the token setting nothing is called');
}
{
  const db: any = { rpc: async (fn: string) => (fn === 'croc_sync_due' ? { data: [], error: null } : { data: null, error: { message: 'unexpected' } }) };
  const { f, urls } = crocodial({});
  const r = await runCrocodialSync({ db, env, fetch: f, sleep, minGapMs: 0 });
  check(r.connections.length === 0 && urls.length === 0, 'nothing due (switched off, or synced recently): Crocodial is not called');
}

// ---------------------------------------------------------------------------- what is kept of each resource
{
  const lead = TO_STORE.leads.map(TO_STORE.leads.schema.parse({ id: 1, name: 'Ravi', phone_number: '+91', email: 'r@x.com', budget: '25000', deal_value: 25000,
    custom_fields: { a: 1 }, assigned_to: { id: 4138, name: 'sachin' }, created_by: { id: 340 } }));
  // (20270304000100) the CRM lead pipeline needs the e-mail (matching), budget and deal value; custom fields are kept only for the keys the
  // Super Admin allows per connection (filtered by croc_sync_store); nothing else of the lead is added
  check(lead.assignedTo === 4138 && lead.email === 'r@x.com' && lead.budget === '25000' && lead.dealValue === '25000' && JSON.stringify(lead.customFields) === '{"a":"1"}'
    && !('phoneNumbers' in lead) && !('recording' in lead), 'a lead keeps its assignee and, for the CRM pipeline, e-mail, budget, value and custom fields (allowed keys only, in the database)', lead);
  const fu = TO_STORE.followups.map(TO_STORE.followups.schema.parse({ id: 5, created_by: { id: 4138 }, lead: { id: 9, name: 'Ravi' }, done: false, scheduled_at: '2026-11-20T10:00:00+05:30' }));
  check(fu.createdBy === 4138 && fu.lead === 9 && fu.done === false, 'a follow-up keeps who created it and its lead');
  const rm = TO_STORE.remarks.map(TO_STORE.remarks.schema.parse({ id: 7, written_by: { id: 371 }, remark: 'Interested' }));
  check(rm.writtenBy === 371, 'a remark keeps who wrote it');
  check(!TO_STORE['call-logs'].schema.safeParse({ id: 'x' }).success, 'a row without a valid id is refused');
  // (20270417000100) the latest remark and the names Crocodial gives the people on a record (for users missing from the employee list)
  const owner = TO_STORE_EXTRA.leads(TO_STORE.leads.schema.parse({ id: 2, assigned_to: { id: 340, name: 'Owner' }, created_by: { id: 340, name: 'Owner' }, latest_remark: 'Demo on Friday' }));
  check(owner.latestRemark === 'Demo on Friday' && owner.assignedToName === 'Owner' && owner.createdByName === 'Owner', 'a lead keeps its latest remark and the people\'s names', owner);
  const call = TO_STORE_EXTRA['call-logs'](TO_STORE['call-logs'].schema.parse({ id: 3, called_by: { id: 340, name: 'Owner' } }));
  check(call.calledByName === 'Owner' && call.calledBy === 340 && TO_STORE_EXTRA.remarks(TO_STORE.remarks.schema.parse({ id: 8, written_by: { id: 340 } })).writtenByName === null,
    'a call keeps its caller\'s name; a missing name stays empty');
  check(personName({ id: 1, name: { x: 1 } }) === null && personName('Owner') === null, 'a name of another shape is dropped');
}
{
  // the extra store never stops a sync (a database without the migration, or an error)
  const missing: any = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) };
  check(await storeExtra(missing, 'c', 'leads', [{ id: 1 }]) === null, 'no croc_sync_store_extra yet: ignored');
  const broken: any = { rpc: async () => { throw new Error('network'); } };
  check(await storeExtra(broken, 'c', 'leads', [{ id: 1 }]) === 'network', 'an error is returned, not thrown');
}

// ---------------------------------------------------------------------------- Demo Ready hand-overs after the reconciliation (20270413000100)
{
  const { f } = crocodial({});
  const s = stubDb();
  const order: string[] = [];
  const asked: any[] = [];
  const inner = s.db.rpc;
  s.db.rpc = async (fn: string, a: any) => {
    if (fn === 'croc_reconcile') { order.push(fn); return { data: { processed: 0, enabled: true }, error: null }; }
    if (fn === 'croc_demo_ready_process') { order.push(fn); asked.push(a); return { data: { processed: 3, handedOver: 1, ownLead: 1, preview: 0, waiting: 1, failed: 0, mode: 'ON' }, error: null }; }
    return inner(fn, a);
  };
  const r = await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0 });
  check(JSON.stringify(order) === JSON.stringify(['croc_reconcile', 'croc_demo_ready_process']), 'Demo Ready changes are acted on after the reconciliation (the CRM links exist by then)', order);
  check(asked[0]?.p_connection === 'c1' && asked[0]?.p_limit > 0, 'for the account just read', asked[0]);
  check(r.connections[0].demoReady?.handedOver === 1 && r.connections[0].demoReady?.waiting === 1, 'the run summary says what was handed over', r.connections[0].demoReady);
  check(r.connections[0].demoReady?.ownLead === 1, 'and how many Business Associates\' own leads were put on their Demos board (20270422000100)', r.connections[0].demoReady);
  // before the migration is run the function does not exist: the sync is not affected
  s.db.rpc = async (fn: string, a: any) => (fn === 'croc_demo_ready_process' ? { data: null, error: { message: 'Could not find the function public.croc_demo_ready_process', code: 'PGRST202' } } : inner(fn, a));
  const r2 = await runCrocodialSync({ db: s.db, env, fetch: f as any, sleep, minGapMs: 0 });
  check(r2.connections[0].health === 'OK' && typeof r2.connections[0].demoReady?.error === 'string', 'a missing Demo Ready function never fails the sync', r2.connections[0]);
}

{
  // Scheduled -> Appointo (20270423000200): prepare, the candidates' busy times, then one booking call per request; never throws
  const calls: { fn: string; a: any }[] = [];
  const ready = [{ id: 11, startsAt: '2027-01-05T05:30:00.000Z', candidates: ['ba-1', 'ba-2'] }, { id: 12, startsAt: '2027-01-06T06:30:00.000Z', candidates: ['ba-1'] }];
  const db: any = {
    rpc: async (fn: string, a: any) => {
      calls.push({ fn, a });
      if (fn === 'croc_schedule_prepare') return { data: { ready, waiting: 1, pendingDetails: 2, preview: 0, failed: 0, mode: 'ON' }, error: null };
      if (fn === 'croc_schedule_book') return { data: a.p_id === 11 ? { id: 11, outcome: 'BOOKED' } : { id: 12, outcome: 'SLOT_UNAVAILABLE', alternatives: [] }, error: null };
      return { data: null, error: { message: 'unexpected' } };
    }
  };
  const windows: { ids: string[]; from: Date; to: Date }[] = [];
  const busy = async (ids: string[], from: Date, to: Date) => { windows.push({ ids, from, to }); return { 'ba-1': [{ start: from.toISOString(), end: to.toISOString() }] }; };
  const r = await scheduledBookings(db, 'conn-1', Date.now() + 10_000, 50, busy);
  check(r.booked === 1 && r.slotUnavailable === 1 && r.pendingDetails === 2 && r.waiting === 1 && r.mode === 'ON' && !r.error, 'scheduled: the outcomes are counted', r);
  check(calls[0].fn === 'croc_schedule_prepare' && calls[0].a.p_connection === 'conn-1', 'scheduled: the database prepares first, for this connection', calls[0]);
  const books = calls.filter(c => c.fn === 'croc_schedule_book');
  check(books.length === 2 && books[0].a.p_id === 11 && books[1].a.p_id === 12, 'scheduled: each ready request is booked once', books);
  check(books[0].a.p_busy['ba-1']?.length === 1, 'scheduled: the candidates\' Google busy times go to the booking', books[0].a);
  check(windows[0].ids.join() === 'ba-1,ba-2' && windows[0].from.getTime() <= Date.parse(ready[0].startsAt) && windows[0].to.getTime() >= Date.parse(ready[0].startsAt) + 3 * 86_400_000,
    'scheduled: busy is read for the candidates over the requested day and the days the alternatives come from', windows[0]);

  // out of time: nothing is booked and nothing is lost (the requests stay waiting for the next run)
  calls.length = 0;
  const late = await scheduledBookings(db, 'conn-1', Date.now() - 1, 50, busy);
  check(calls.length === 0 && typeof late.error === 'string', 'scheduled: no time left, nothing is called', late);

  // before the migration (or any database error): an error in the summary, never an exception
  const missing: any = { rpc: async () => ({ data: null, error: { message: 'Could not find the function public.croc_schedule_prepare' } }) };
  const m = await scheduledBookings(missing, 'conn-1', Date.now() + 10_000, 50, busy);
  check(m.booked === 0 && typeof m.error === 'string', 'scheduled: a missing function never fails the sync', m);

  // a calendar read that throws still books (the database applies the CRM rules) and a failing booking call is counted, not thrown
  const flaky: any = { rpc: async (fn: string) => fn === 'croc_schedule_prepare' ? { data: { ready: [ready[0]], mode: 'ON' }, error: null } : { data: null, error: { message: 'boom' } } };
  const f = await scheduledBookings(flaky, 'conn-1', Date.now() + 10_000, 50, async () => { throw new Error('google down'); });
  check(f.failed === 1 && f.booked === 0 && !f.error, 'scheduled: one failing booking is counted and the run goes on', f);
}

console.log(`=== ${passed} CROCODIAL SYNC CHECKS PASSED ===`);
