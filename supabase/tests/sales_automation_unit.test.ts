// Sales Automation API (docs/SALES_AUTOMATION_API.md): the key's shape and hash, the sync cursor, and the query-string schemas.
import { createHash } from 'node:crypto';
import { decodeCursor, encodeCursor } from '../../server/salesAutomation/cursor';
import { newSalesAutomationKey, salesAutomationKeyFrom, salesAutomationKeyHash } from '../../server/salesAutomation/key';
import {
  salesAutomationActivitiesQuerySchema, salesAutomationEmployeesQuerySchema, salesAutomationLeadsQuerySchema, salesAutomationSyncQuerySchema
} from '../../shared/validation';

let passed = 0;
const check = (cond: unknown, msg: string, detail?: unknown) => {
  if (!cond) {
    console.error('FAILED:', msg, detail === undefined ? '' : JSON.stringify(detail).slice(0, 800));
    process.exit(1);
  }
  passed++;
  console.log('ok -', msg);
};
const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

// ---- the key
const k = newSalesAutomationKey();
check(/^sak_[A-Za-z0-9_-]{43}$/.test(k.key) && k.hint === k.key.slice(-4), 'a key is sak_ plus 256 random bits; the hint is its last four characters');
check(k.hash === createHash('sha256').update(k.key).digest('hex') && k.hash === salesAutomationKeyHash(k.key) && /^[0-9a-f]{64}$/.test(k.hash), 'its hash is the SHA-256 hex the database stores');
check(newSalesAutomationKey().key !== k.key, 'every key is different');
check(salesAutomationKeyFrom(`Bearer ${k.key}`) === k.key && salesAutomationKeyFrom(`bearer   ${k.key} `) === k.key, 'the key is read from the Authorization header');
for (const bad of [undefined, '', 'Bearer', k.key, `Basic ${k.key}`, 'Bearer sak_short', `Bearer ${k.key}x`, `Bearer ${k.key} extra`, `Bearer ${k.key.replace('sak_', 'crmss_')}`, 'Bearer sak_' + '!'.repeat(43)]) {
  check(throws(() => salesAutomationKeyFrom(bad)), `refused: ${String(bad).slice(0, 30)}`);
}

// ---- the cursor
const cur = { u: '2026-05-01T10:00:00.123456+00:00', i: '3f2b8a52-1111-4222-8333-444455556666', du: '2026-05-01T10:00:00+00:00', di: 42 };
const enc = encodeCursor(cur);
check(/^[A-Za-z0-9_-]+$/.test(enc) && JSON.stringify(decodeCursor(enc)) === JSON.stringify({ ...cur, di: '42' }), 'a cursor round-trips (URL-safe)');
check(decodeCursor(encodeCursor({ ...cur, di: '9223372036854775807' })).di === '9223372036854775807', 'the largest bigint is accepted');
const b64 = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
for (const [name, v] of [['not base64 json', '%%%'], ['not json', b64('hello')], ['an array', b64([1])], ['no fields', b64({})], ['a bad date', b64({ ...cur, u: 'x' })], ['a bad id', b64({ ...cur, i: 'nope' })],
  ['a bad deletion position', b64({ ...cur, di: '-1' })], ['too large a position', b64({ ...cur, di: '9223372036854775808' })], ['a sql fragment', b64({ ...cur, i: "x'; drop table customers;--" })]] as const) {
  check(throws(() => decodeCursor(v)), `a damaged cursor is refused: ${name}`);
}

// ---- the query strings
const id = '3f2b8a52-1111-4222-8333-444455556666';
const ok = (s: { safeParse: (v: unknown) => { success: boolean; data?: any } }, v: unknown) => s.safeParse(v);
let p = ok(salesAutomationLeadsQuerySchema, {});
check(p.success && p.data.page === 1 && p.data.limit === 50, 'leads: page 1 and 50 per page by default');
p = ok(salesAutomationLeadsQuerySchema, { limit: '100', page: '3', department_id: id, lead_status: 'NEW', created_from: '2026-01-01', created_to: '2026-01-31', updated_since: '2026-01-01T00:00:00Z' });
check(p.success && p.data.limit === 100 && p.data.page === 3, 'leads: strings from the address become numbers');
check(p.data.created_from === '2026-01-01T00:00:00Z' && p.data.created_to === '2026-01-31T23:59:59.999999Z', 'a date alone: the start of the day, and the END of the day for "to"');
for (const [name, v] of [['limit 101', { limit: '101' }], ['limit 0', { limit: '0' }], ['limit 1.5', { limit: '1.5' }], ['page 0', { page: '0' }], ['unknown status', { lead_status: 'HOT' }], ['unknown stage', { lifecycle_stage: 'x' }], ['bad uuid', { employee_id: '1' }],
  ['unknown parameter', { foo: 'bar' }], ['bad date', { created_from: '31/01/2026' }], ['date without a zone', { updated_since: '2026-01-01T10:00:00' }], ['impossible date', { created_from: '2026-13-45' }],
  ['reversed range', { created_from: '2026-02-01', created_to: '2026-01-01' }], ['reversed follow-up range', { follow_up_from: '2026-02-01', follow_up_to: '2026-01-01' }], ['empty search', { search: '' }], ['long search', { search: 'x'.repeat(101) }]] as const) {
  check(!ok(salesAutomationLeadsQuerySchema, v).success, `leads: refused: ${name}`);
}
p = ok(salesAutomationSyncQuerySchema, {});
check(p.success && p.data.limit === 100 && !ok(salesAutomationSyncQuerySchema, { limit: '501' }).success && ok(salesAutomationSyncQuerySchema, { limit: '500' }).success, 'sync: 100 by default, 500 at most');
check(!ok(salesAutomationSyncQuerySchema, { page: '2' }).success, 'sync has a cursor, not a page number');
check(!ok(salesAutomationActivitiesQuerySchema, { type: 'SMOKE' }).success && ok(salesAutomationActivitiesQuerySchema, { type: 'CALL', limit: '5' }).success, 'activities: the type must be one of the known kinds');
p = ok(salesAutomationEmployeesQuerySchema, { include_inactive: 'true' });
check(p.success && p.data.include_inactive === true && !ok(salesAutomationEmployeesQuerySchema, { include_inactive: 'yes' }).success, 'employees: include_inactive is true or false');
console.log(`=== ${passed} SALES AUTOMATION UNIT CHECKS PASSED ===`);
