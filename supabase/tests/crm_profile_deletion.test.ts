// Delete CRM Profile (migration 20270418000100): the shared validation (the same schema in the popup and the server) and the service order:
// the database decides and deletes first; only then is the sign-in banned. A refusal from the database bans nobody. The database tests prove who may.
import { crmProfileDeleteSchema, deletedCrmProfilesQuerySchema } from '../../shared/crmProfileDeletion';
import { UserService } from '../../server/services/UserService';
import { AppError } from '../../server/http/errors';

let passed = 0;
function check(ok: unknown, label: string) {
  if (!ok) { console.error(`not ok - ${label}`); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const ID = '11111111-1111-4111-8111-111111111111';

// --- the reason
check(crmProfileDeleteSchema.safeParse({ reason: 'Resigned from work' }).success, 'a reason is accepted');
check(crmProfileDeleteSchema.parse({ reason: '   Resigned from work  ' }).reason === 'Resigned from work', 'the reason is trimmed');
check(!crmProfileDeleteSchema.safeParse({}).success, 'the reason is mandatory');
check(!crmProfileDeleteSchema.safeParse({ reason: '    ' }).success, 'a blank reason is refused');
check(!crmProfileDeleteSchema.safeParse({ reason: 'abc' }).success, 'a reason under 5 characters is refused');
check(!crmProfileDeleteSchema.safeParse({ reason: 'x'.repeat(501) }).success, 'a reason over 500 characters is refused');
check(!crmProfileDeleteSchema.safeParse({ reason: 'Resigned from work', status: 'ACTIVE' }).success, 'unknown fields are refused (no status, role or id from the browser)');
// --- the list filters
check(deletedCrmProfilesQuerySchema.safeParse({ q: 'riya', page: '2', pageSize: '50' }).success, 'list filters from the query string');
check(!deletedCrmProfilesQuerySchema.safeParse({ pageSize: '500' }).success, 'the page size is limited');
check(!deletedCrmProfilesQuerySchema.safeParse({ departmentId: 'hr' }).success, 'the department is an id');

// --- the service: database first, then the ban
type Call = string;
function makeService(refuse: boolean) {
  const calls: Call[] = [];
  const profiles = {
    crmDelete: async (id: string, reason: string) => {
      calls.push(`db:${id}:${reason}`);
      if (refuse) throw new AppError('FORBIDDEN', 'Only HR and the Managing Director can delete CRM profiles.');
      return { id, status: 'REVOKED', queued: 0 };
    }
  };
  const authAdmin = { setSignInBlocked: async (id: string, blocked: boolean) => { calls.push(`ban:${id}:${blocked}`); } };
  return { calls, svc: new UserService(profiles as never, authAdmin as never) };
}
{
  const { calls, svc } = makeService(false);
  const res = await svc.crmDelete(ID, { reason: '  Resigned from work ' });
  check(res.status === 'REVOKED', 'the deletion returns the revoked profile');
  check(calls.join('|') === `db:${ID}:Resigned from work|ban:${ID}:true`, 'the database deletes first, then the sign-in is banned');
}
{
  const { calls, svc } = makeService(true);
  let err: unknown;
  try { await svc.crmDelete(ID, { reason: 'Resigned from work' }); } catch (e) { err = e; }
  check(err instanceof AppError && err.code === 'FORBIDDEN', 'a refusal from the database reaches the caller as FORBIDDEN');
  check(!calls.some(c => c.startsWith('ban:')), 'a refused deletion bans nobody');
}
{
  const { calls, svc } = makeService(false);
  let err: unknown;
  try { await svc.crmDelete('not-a-uuid', { reason: 'Resigned from work' }); } catch (e) { err = e; }
  check(err instanceof AppError && calls.length === 0, 'a malformed id never reaches the database');
  try { await svc.crmDelete(ID, {}); } catch (e) { err = e; }
  check(err instanceof AppError && calls.length === 0, 'a missing reason never reaches the database');
}
console.log(`=== ${passed} CRM PROFILE DELETION CHECKS PASSED ===`);
