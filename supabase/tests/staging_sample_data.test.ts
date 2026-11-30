/**
 * The made-up data for the testing environment (scripts/staging/sample-data.mjs, docs/TESTING_ENVIRONMENT.md): 30 customers and 40 leads,
 * every one marked [SAMPLE], with example.com e-mails and mobile numbers the CRM accepts, the same on every run (so re-running adds nothing).
 */
// @ts-ignore - a plain .mjs script
import { sampleCustomers, sampleLeads } from '../../scripts/staging/sample-data.mjs';
import { cleanIndianMobile } from '../../shared/contactValidation.js';
import { customerCreateSchema, leadCreateSchema } from '../../shared/validation.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const c: any[] = sampleCustomers();
const l: any[] = sampleLeads(['WHATSAPP_API']);
check(c.length === 30 && l.length === 40, '30 customers and 40 leads', [c.length, l.length]);
const all = [...c, ...l];
check(all.every(x => x.name.startsWith('[SAMPLE] ')), 'every name starts with [SAMPLE]');
check(all.every(x => /^sample\.[a-z0-9.]+@example\.com$/.test(x.email)), 'every e-mail is @example.com (never a real mailbox)');
check(all.every(x => cleanIndianMobile(x.phone) !== ''), 'every phone is a mobile number the CRM accepts', all.find(x => !cleanIndianMobile(x.phone)));
check(new Set(all.map(x => x.email)).size === 70 && new Set(all.map(x => cleanIndianMobile(x.phone))).size === 70, 'no e-mail or number is used twice');
check(c.every(x => customerCreateSchema.safeParse(x).success), 'each customer passes the API\'s own check', c.map(x => customerCreateSchema.safeParse(x)).find(r => !r.success));
check(l.every(x => leadCreateSchema.safeParse(x).success), 'each lead passes the API\'s own check', l.map(x => leadCreateSchema.safeParse(x)).find(r => !r.success));
check(new Set(l.map(x => x.leadStatus)).size >= 3, 'leads are spread over several statuses');
check(JSON.stringify(sampleCustomers()) === JSON.stringify(c) && JSON.stringify(sampleLeads(['WHATSAPP_API'])) === JSON.stringify(l), 'the same data on every run');
console.log(`=== ${passed} STAGING SAMPLE DATA CHECKS PASSED ===`);
