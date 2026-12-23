/**
 * The staging guard (docs/TESTING_ENVIRONMENT.md): on the test environment, e-mails reach only the testers on AUTOMATION_TEST_RECIPIENTS
 * (everyone else's go to the shared test inbox), WhatsApp messages and calls reach only listed numbers, and staging refuses to run against
 * the production database. Outside staging nothing changes.
 */
import { isStaging, guardEmail, guardPhone, guardPhones, guardWhatsAppPhones, whatsappOpen, skipNonTesterPhone, productionDatabaseRefusal, STAGING_NOT_RECIPIENT } from '../../server/security/stagingGuard.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const prod = { CRM_ENVIRONMENT: 'production' };
check(isStaging({}) === false, 'no environment set: not staging');
check(isStaging(prod) === false, 'production: not staging');
check(isStaging({ CRM_ENVIRONMENT: ' Staging ' }) === true, 'spaces or capitals still mean staging (never fail open)');
check(eq(guardEmail('a@b.com', 'Hi', null, prod), { action: 'SEND' }), 'production: every e-mail is sent as it is');
check(guardPhone('9876543210', null, prod).allowed === true, 'production: every number is allowed');

const env = { CRM_ENVIRONMENT: 'staging', STAGING_CATCH_ALL_EMAIL: 'qa@amuwa.test' };
const list = { emails: new Set(['tester@mail.com']), phones: new Set(['9876543210']) };
check(eq(guardEmail('Tester@Mail.com ', 'Hi', list, env), { action: 'SEND' }), 'staging: a tester (any case, spaces) gets the real e-mail');
const r = guardEmail('real@cust.com', 'Invoice 12', list, env);
check(eq(r, { action: 'REDIRECT', to: 'qa@amuwa.test', subject: '[TEST → real@cust.com] Invoice 12' }), 'staging: anyone else is redirected to the test inbox, recipient in the subject', r);
check(eq(guardEmail('real@cust.com', 'Hi', list, { CRM_ENVIRONMENT: 'staging' }), { action: 'BLOCK', detail: STAGING_NOT_RECIPIENT }), 'staging without a test inbox: not sent');
check(STAGING_NOT_RECIPIENT === 'Staging: not a test recipient', 'the not-sent text');
check(guardEmail('tester@mail.com', 'Hi', null, env).action === 'REDIRECT', 'staging with no approved list: everything goes to the test inbox');
check(guardEmail('tester@mail.com', 'Hi', null, { CRM_ENVIRONMENT: 'staging' }).action === 'BLOCK', 'and with no test inbox either: nothing is sent');

check(guardPhone('+91 98765-43210', list, env).allowed === true, 'staging: a listed number in another format is allowed');
check(eq(guardPhone('9000000001', list, env), { allowed: false, detail: STAGING_NOT_RECIPIENT }), 'staging: any other number is not');
check(guardPhone(null, list, env).allowed === false, 'staging: no number, nothing sent');
check(guardPhone('9876543210', null, env).allowed === false, 'staging with no approved list: no number at all');

check(guardPhones(['9876543210', '9000000001'], list, env).allowed === false, 'staging: two numbers, one unlisted: not sent');
check(guardPhones(['9876543210', ''], list, env).allowed === true, 'staging: an empty second number is ignored');
check(guardPhones(['', null], list, env).allowed === false, 'staging: no number at all: not sent');
check(guardPhones(['9000000001'], null, prod).allowed === true, 'production: any numbers');

const db = { CRM_ENVIRONMENT: 'staging', SUPABASE_URL: 'https://ABC.supabase.co/', PRODUCTION_SUPABASE_HOST: 'abc.supabase.co' };
check(productionDatabaseRefusal(db) === 'Staging is pointed at the production database', 'staging on the production database is refused (case, trailing slash)');
check(productionDatabaseRefusal({ ...db, SUPABASE_URL: 'https://staging1.supabase.co' }) === null, 'staging on its own database runs');
check(productionDatabaseRefusal({ ...db, CRM_ENVIRONMENT: 'production' }) === null, 'production is never refused');
check(productionDatabaseRefusal({ ...db, SUPABASE_URL: '', VITE_SUPABASE_URL: 'https://abc.supabase.co' }) !== null, 'the browser-side URL fallback is checked too');


// ---- STAGING_WHATSAPP_OPEN: the owner's opt-in to send WhatsApp to any number on the test site (off by default; WhatsApp only)
{
  const st = { CRM_ENVIRONMENT: 'staging' };
  const open = { ...st, STAGING_WHATSAPP_OPEN: 'true' };
  const testers = { phones: new Set(['9876543210']) };
  check(whatsappOpen(st) === false && whatsappOpen({ ...st, STAGING_WHATSAPP_OPEN: 'yes' }) === false && whatsappOpen({ ...st, STAGING_WHATSAPP_OPEN: '' }) === false, 'WhatsApp is closed unless the switch is exactly "true" (a typo never opens it)');
  check(whatsappOpen({ CRM_ENVIRONMENT: 'production', STAGING_WHATSAPP_OPEN: 'true' }) === false, 'the switch means nothing outside staging');
  check(whatsappOpen({ ...open, STAGING_WHATSAPP_OPEN: ' TRUE ' }) === true, 'spaces and capitals still open it when the owner meant "true"');
  check(guardPhone('9123456789', testers, st).allowed === false, 'closed: a number that is not a tester is refused');
  check(guardPhone('+91 91234 56789', testers, open).allowed === true, 'open: any valid mobile number is allowed (country code and spaces ignored)');
  check(guardPhone('12345', testers, open).allowed === false && guardPhone('', null, open).allowed === false, 'open: a number that is not 10 digits is still refused');
  check(guardPhone('9123456789', null, open).allowed === true, 'open: even with no tester list');
  check(guardWhatsAppPhones(['9123456789', '9988776655'], null, open).allowed === true && guardWhatsAppPhones(['9123456789'], null, st).allowed === false, 'the onboarding WhatsApp follows the switch');
  check(guardPhones(['9123456789'], testers, open).allowed === false, 'AI calls and sheets are NOT opened by it (guardPhones stays testers-only)');
  check(guardPhones(['9876543210'], testers, open).allowed === true, '... testers are still allowed there');
  check(skipNonTesterPhone(testers, '9123456789', st) === false && skipNonTesterPhone(testers, '9123456789', open) === false, 'on staging the old per-feature check never skips (guardPhone decides)');
  check(skipNonTesterPhone(testers, '9123456789', prod) === true && skipNonTesterPhone(testers, '9876543210', prod) === false && skipNonTesterPhone(null, '9123456789', prod) === false,
    'outside staging the old test mode is unchanged: only the listed numbers when a list is set');
}

console.log(`=== ${passed} STAGING GUARD CHECKS PASSED ===`);
