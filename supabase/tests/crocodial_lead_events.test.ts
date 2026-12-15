/**
 * Crocodial "Lead edited" events (server/crocodial/webhook.ts, migration 20270427000200):
 *   - the key is 43 base64url characters, found in ?key=, "Authorization: Bearer" or X-Webhook-Secret; anything else is ignored;
 *   - the database gets the SHA-256 of the key, never the key; a new key is random every time;
 *   - only the event's name and Crocodial's lead id are taken from the event (the sample Crocodial shows on its Post Data page);
 *   - an event's read is the sync's read of the LEADS alone, without the user list, as a REFRESH (never a full re-read), and is repeated
 *     while events keep arriving during it (at most 3 times); the scheduled check reads every waiting account; nothing throws;
 *   - the sync's leads-only read requests nothing but the leads (and never the users, branches, calls, follow-ups or remarks).
 */
import { createHash } from 'node:crypto';
import { eventSummary, newWebhookKey, runLeadEventReads, webhookKeyFrom, webhookKeyHash } from '../../server/crocodial/webhook.js';
import { runCrocodialSync } from '../../server/crocodial/sync.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

// ---------------------------------------------------------------------------- the key
const k = newWebhookKey();
check(/^[A-Za-z0-9_-]{43}$/.test(k.key), 'a new key is 32 random bytes as 43 URL-safe characters');
check(k.hash === createHash('sha256').update(k.key).digest('hex') && k.hash === webhookKeyHash(k.key), 'the database gets its SHA-256');
check(k.last4 === k.key.slice(-4) && !k.hash.includes(k.key), 'and its last 4 characters, never the key');
check(newWebhookKey().key !== k.key, 'every new key is different');
check(webhookKeyFrom(k.key, null, null) === k.key, 'the key is read from ?key=');
check(webhookKeyFrom(undefined, `Bearer ${k.key}`, null) === k.key, 'or from Authorization: Bearer (Crocodial\'s optional sign-in)');
check(webhookKeyFrom(undefined, undefined, k.key) === k.key, 'or from X-Webhook-Secret');
check(webhookKeyFrom('short', 'Bearer x', 'y') === null && webhookKeyFrom(`${k.key}x`, null, null) === null && webhookKeyFrom(null, null, null) === null,
  'a value of another shape is no key (and costs no database call)');

// ---------------------------------------------------------------------------- the event (Crocodial's own sample)
const sample = {
  event: 'leads.update', event_name: 'Lead edited', sent_at: '2026-12-10T15:46:10+05:30', account_id: 359,
  user: { id: 359, name: 'sample user', mobile: '0000000000' }, params: { id: 1201 },
  request: { phone_number: '+910000000000', current_lead_status: 'Interested', deal_value: 25000 },
  response: { success: true, data: { id: 1201, phone_number: '+910000000000', current_lead_status: 'Interested', deal_value: 25000 } }
};
check(JSON.stringify(eventSummary(sample)) === JSON.stringify({ event: 'leads.update', lead: 1201 }), 'the event\'s name and the lead id are taken; nothing else');
check(JSON.stringify(eventSummary(null, { event: 'leads.update', 'params[id]': '1201' })) === JSON.stringify({ event: 'leads.update', lead: 1201 }),
  'a GET event\'s query parameters work the same');
check(JSON.stringify(eventSummary({ event: '<script>', params: { id: -4 } })) === JSON.stringify({ event: null, lead: null }), 'odd values are dropped');
check(JSON.stringify(eventSummary('not json')) === JSON.stringify({ event: null, lead: null }), 'a body that is not an object is an event without details');

// ---------------------------------------------------------------------------- the reads
function stub(takes: string[][]) {
  const calls: any[] = [];
  const db: any = {
    rpc: async (fn: string, a: any) => {
      calls.push({ fn, a });
      if (fn === 'croc_webhook_take') return { data: takes.shift() ?? [], error: null };
      return { data: null, error: { message: 'unexpected ' + fn } };
    }
  };
  const syncs: any[] = [];
  const sync: any = async (o: any) => { syncs.push(o); return { connections: [], requests: 0 }; };
  return { db, calls, syncs, sync };
}
{
  const s = stub([[]]);
  const r = await runLeadEventReads({ connectionId: 'c1', db: s.db, sync: s.sync, budgetMs: 30_000 });
  check(r.reads === 1 && s.syncs.length === 1, 'an event reads its account once', r);
  const o = s.syncs[0];
  check(o.connectionId === 'c1' && o.context === 'REFRESH' && JSON.stringify(o.resources) === '["leads"]' && o.directory === false,
    'the leads alone, without the user list, as a refresh (never a full re-read)', o);
  check(s.calls.length === 1 && s.calls[0].fn === 'croc_webhook_take' && s.calls[0].a.p_connection === 'c1', 'then it asks whether another event came during the read');
}
{
  const s = stub([['c1'], ['c1'], ['c1'], ['c1']]);
  const r = await runLeadEventReads({ connectionId: 'c1', db: s.db, sync: s.sync, budgetMs: 30_000 });
  check(r.reads === 3, 'events that keep arriving during the reads: read again, at most 3 times in one go (the scheduled check does the rest)', r);
}
{
  const s = stub([['c1', 'c2']]);
  const r = await runLeadEventReads({ db: s.db, sync: s.sync, budgetMs: 30_000 });
  check(r.reads === 2 && JSON.stringify(s.syncs.map(x => x.connectionId)) === '["c1","c2"]' && s.calls[0].a.p_connection === null,
    'the scheduled check reads every waiting account', r);
}
{
  const s = stub([['c1']]);
  const r = await runLeadEventReads({ db: s.db, sync: s.sync, budgetMs: 1_000 });
  check(r.reads === 0, 'with no time left nothing starts (the account stays waiting for the next check)', r);
}
{
  const db: any = { rpc: async () => ({ data: null, error: { message: 'function public.croc_webhook_take(p_connection => uuid) does not exist' } }) };
  const r = await runLeadEventReads({ db, sync: (async () => ({})) as any, budgetMs: 30_000 });
  check(r.reads === 0 && /croc_webhook_take/.test(r.error ?? ''), 'before the migration is run: an error in the answer, never a throw', r);
}

// ---------------------------------------------------------------------------- the sync's leads-only read
{
  const urls: URL[] = [];
  const fetch: any = async (url: string) => {
    urls.push(new URL(url));
    return new Response(JSON.stringify({ success: true, data: [], meta: { page: 1, per_page: 500, total: 0, timezone: 'Asia/Kolkata', next_page_url: null } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const begins: any[] = [];
  const db: any = {
    rpc: async (fn: string, a: any) => {
      if (fn === 'croc_sync_due') return { data: [{ id: 'c1', credentialRef: 'CROCODIAL_TOKEN_MP' }], error: null };
      if (fn === 'croc_sync_begin') { begins.push(a); return { data: { ok: true, full: false, since: '2026-12-10T10:00:00Z', page: 1 }, error: null }; }
      if (fn === 'croc_sync_store') return { data: 0, error: null };
      if (fn === 'croc_reconcile') return { data: { processed: 0, enabled: false }, error: null };
      return { data: null, error: null };
    }
  };
  const r = await runCrocodialSync({ db, connectionId: 'c1', env: { CROCODIAL_TOKEN_MP: 'test-token-not-real-5678' } as any, context: 'REFRESH',
    resources: ['leads'], directory: false, fetch, sleep: async () => undefined, minGapMs: 0, budgetMs: 10_000 });
  check(urls.length === 1 && urls[0].pathname.endsWith('/leads') && urls[0].searchParams.get('updated_since'), 'a leads-only read asks Crocodial for the changed leads and nothing else',
    urls.map(u => u.pathname));
  check(begins.length === 1 && begins[0].p_resource === 'leads' && begins[0].p_full_every === null, 'one lead read, never a full re-read', begins);
  check(r.connections[0]?.resources.length === 1 && r.connections[0].health === 'OK', 'and the account\'s health comes from that read', r.connections[0]);
}

console.log(`=== CROCODIAL LEAD EVENTS UNIT TESTS PASSED (${passed}) ===`);
