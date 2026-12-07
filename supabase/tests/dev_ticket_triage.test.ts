// Developer tickets, Phase 3a, without a database: the shared schemas (the server's and the form's) for the ticket details, the lead's triage
// and "duplicate of", and what the form fills in from the browser. The database checks every value again and decides who may triage
// (supabase/tests/dev_ticket_triage_test.sql).
import {
  bugDuplicateSchema, bugListQuerySchema, bugMyListQuerySchema, bugSubmitSchema, bugTriageSchema, DEV_BUG_BUSINESS_IMPACT_LABELS, DEV_BUG_BUSINESS_IMPACTS,
  DEV_BUG_ENVIRONMENT_LABELS, DEV_BUG_ENVIRONMENTS, DEV_ISSUE_CATEGORIES, DEV_TICKET_CATEGORIES, DEV_TICKET_CATEGORY_LABELS, issueEscalateSchema
} from '../../shared/validation.js';
import { guessTicketSystem } from '../../src/components/issues/ticketSystem.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = { title: 'Export is empty', description: 'The Excel export has headers only.', clientRequestId: 'tt-unit-0001' };

// ---- categories and labels
check(DEV_TICKET_CATEGORIES.length === DEV_ISSUE_CATEGORIES.length + 5 && DEV_ISSUE_CATEGORIES.every(c => (DEV_TICKET_CATEGORIES as readonly string[]).includes(c)),
  'the ticket categories are the old six plus five (none removed)');
check(['SECURITY', 'INFRASTRUCTURE', 'UI_UX', 'TECH_ASSISTANCE', 'INTEGRATION'].every(c => (DEV_TICKET_CATEGORIES as readonly string[]).includes(c)), 'the five new ones');
check(DEV_TICKET_CATEGORIES.every(c => DEV_TICKET_CATEGORY_LABELS[c]?.length > 0), 'every category has a label');
check(DEV_BUG_BUSINESS_IMPACTS.every(i => DEV_BUG_BUSINESS_IMPACT_LABELS[i]?.length > 0) && DEV_BUG_ENVIRONMENTS.every(e => DEV_BUG_ENVIRONMENT_LABELS[e]?.length > 0),
  'every effect on work and every place has a label');

// ---- the form
const old = bugSubmitSchema.safeParse(base);
check(old.success && old.data.category === 'BUG' && old.data.priority === 'MEDIUM' && old.data.projectId === undefined, 'the old form (no details) is still valid', old);
const full = bugSubmitSchema.safeParse({ ...base, category: 'SECURITY', projectId: uuid(3), module: ' Login ', affectedUrl: 'https://test.example.com/x',
  expectedBehaviour: 'Mine only', actualBehaviour: 'Someone else\'s', businessImpact: 'BLOCKS_WORK', device: 'Phone', browser: 'Chrome 131', os: 'Android 15',
  environment: 'TESTING', extraNotes: 'Every time' });
check(full.success && full.data.module === 'Login' && full.data.category === 'SECURITY' && full.data.environment === 'TESTING', 'every detail, trimmed', full);
const blanks = bugSubmitSchema.safeParse({ ...base, projectId: '', businessImpact: '', environment: '', module: '  ' });
check(blanks.success && blanks.data.projectId === null && blanks.data.businessImpact === null && blanks.data.environment === null && !blanks.data.module,
  'an empty choice is "not given"', blanks);
check(!bugSubmitSchema.safeParse({ ...base, category: 'HACKING' }).success, 'an unknown category is refused');
check(!bugSubmitSchema.safeParse({ ...base, businessImpact: 'TOTAL' }).success, 'an unknown effect on work is refused');
check(!bugSubmitSchema.safeParse({ ...base, environment: 'MARS' }).success, 'an unknown place is refused');
check(!bugSubmitSchema.safeParse({ ...base, projectId: 'the CRM' }).success, 'the application is chosen from the list (an id)');
check(!bugSubmitSchema.safeParse({ ...base, module: 'm'.repeat(121) }).success, 'a module of 121 characters is refused');
check(!bugSubmitSchema.safeParse({ ...base, expectedBehaviour: 'x'.repeat(3001) }).success, 'what was expected: at most 3000 characters');
check(!bugSubmitSchema.safeParse({ ...base, triagedBy: uuid(1) }).success, 'who triaged it is not the reporter\'s to send');
check(!bugSubmitSchema.safeParse({ ...base, reopenCount: 0 }).success, 'nor how often it was reopened');
// HR escalating an employee's issue keeps its own six categories (issue_hr_escalate is unchanged)
check(!issueEscalateSchema.safeParse({ category: 'SECURITY', priority: 'HIGH' }).success && issueEscalateSchema.safeParse({ category: 'BUG', priority: 'HIGH' }).success,
  'the HR escalation keeps its own six categories');

// ---- lists
check(bugListQuerySchema.safeParse({ status: 'UNTRIAGED' }).success && bugListQuerySchema.safeParse({ status: 'DUPLICATE' }).success, 'the team filters To triage and Duplicates');
check(bugMyListQuerySchema.safeParse({ status: 'DUPLICATE' }).success && !bugMyListQuerySchema.safeParse({ status: 'UNTRIAGED' }).success,
  'the reporter filters Duplicates, but the triage is internal');

// ---- triage
const t = bugTriageSchema.safeParse({ category: 'UI_UX', priority: 'URGENT', projectId: '', module: ' Leads ', businessImpact: '', note: '', expectedVersion: '3' });
check(t.success && t.data.projectId === null && t.data.module === 'Leads' && t.data.businessImpact === null && t.data.expectedVersion === 3, 'a triage, as the panel sends it', t);
check(!bugTriageSchema.safeParse({ priority: 'HIGH' }).success, 'the triage needs a category');
check(!bugTriageSchema.safeParse({ category: 'BUG' }).success, 'and a priority');
check(!bugTriageSchema.safeParse({ category: 'BUG', priority: 'HIGH', triagedBy: uuid(1) }).success, 'who triages is the signed-in lead, never sent');
check(!bugTriageSchema.safeParse({ category: 'BUG', priority: 'HIGH', note: 'n'.repeat(1001) }).success, 'a note of at most 1000 characters');

// ---- duplicate of
const d = bugDuplicateSchema.safeParse({ original: ' bug-2026-00031 ', note: '', expectedVersion: 2 });
check(d.success && d.data.original === 'bug-2026-00031' && !d.data.note, 'the original by its reference (any letter case, trimmed)', d);
check(bugDuplicateSchema.safeParse({ original: uuid(9) }).success, 'or by its id');
check(!bugDuplicateSchema.safeParse({ original: 'the export bug' }).success, 'a title is not a reference');
check(!bugDuplicateSchema.safeParse({ original: 'BUG-2026-00031; drop table' }).success, 'nothing after the reference');
check(!bugDuplicateSchema.safeParse({}).success, 'the original is required');

// ---- what the form fills in from the browser
const win = guessTicketSystem('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'test.amuwacorporation.com');
check(win.device === 'Computer' && win.browser === 'Chrome 131' && win.os === 'Windows' && win.environment === 'TESTING', 'Chrome on Windows, on the testing site', win);
const edge = guessTicketSystem('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70', 'crm.example.com');
check(edge.browser === 'Edge 131' && edge.environment === 'PRODUCTION', 'Edge is not taken for Chrome; any other address is the live CRM', edge);
const iphone = guessTicketSystem('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'crm.example.com');
check(iphone.device === 'Phone' && iphone.browser === 'Safari 18' && iphone.os === 'iOS 18', 'Safari on an iPhone (not macOS)', iphone);
const android = guessTicketSystem('Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'localhost');
check(android.device === 'Phone' && android.os === 'Android 15' && android.environment === 'OTHER', 'Chrome on an Android phone (not Linux); a local copy is "somewhere else"', android);
const tab = guessTicketSystem('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 'crm.example.com');
check(tab.device === 'Tablet', 'an Android tablet', tab);
const ff = guessTicketSystem('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0', 'crm.example.com');
check(ff.browser === 'Firefox 133' && ff.os === 'macOS' && ff.device === 'Computer', 'Firefox on a Mac', ff);
const none = guessTicketSystem('', 'crm.example.com');
check(none.device === '' && none.browser === '' && none.os === '', 'nothing known: nothing guessed');
check(!JSON.stringify(win).includes('Mozilla'), 'never the whole browser string');

console.log(`=== ${passed} DEV TICKET TRIAGE CHECKS PASSED ===`);
