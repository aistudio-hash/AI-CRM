/**
 * Talent pool e-mails (no database): what a new-role alert says, and that every other candidate message keeps its general wording.
 * The matching and the limits are tested in career_talent_pool_test.sql. Run: npm run test:unit
 */
import { careerMailContent, careerMailHeldBack, runCareerMailDispatch } from '../../server/automations/careerDispatcher.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
}
const POSTING = '11111111-2222-4333-8444-555555555555';

const alert = careerMailContent({ id: 'm1', recipient: 'a@b.co', kind: 'CAREER_NEW_ROLE', title: 'Graphic & Video Designer', postingId: POSTING }, 'https://careers-test.example.com/');
check(alert.subject === 'A new role at Amuwa may suit you: Graphic & Video Designer', 'the subject names the role', alert.subject);
check(alert.text.includes(`https://careers-test.example.com/jobs/${POSTING}`), 'the text links to the role (no double slash)', alert.text);
check(alert.html.includes('Graphic &amp; Video Designer') && !alert.html.includes('Graphic & Video'), 'the role title is escaped in the HTML');
check(/turn off/i.test(alert.text) && /talent pool/i.test(alert.html), 'it says why it was sent and how to stop it');
check(alert.template === 'candidate-new-role', 'it has its own template name');

const noUrl = careerMailContent({ id: 'm2', recipient: 'a@b.co', kind: 'CAREER_NEW_ROLE', title: 'Accounts Executive', postingId: POSTING }, '');
check(!noUrl.text.includes('http') && noUrl.text.includes('Sign in to the Amuwa candidate portal'), 'without CAREERS_SITE_URL it asks to sign in instead of linking');

const odd = careerMailContent({ id: 'm3', recipient: 'a@b.co', kind: 'CAREER_NEW_ROLE', title: 'X', postingId: '../../evil' }, 'https://careers.example.com');
check(!odd.text.includes('evil'), 'a posting id that is not an id is never put in a link');

for (const job of [{ id: 'm4', recipient: 'a@b.co' }, { id: 'm5', recipient: 'a@b.co', kind: 'CAREER_SOMETHING_NEW', title: null, postingId: null }, { id: 'm6', recipient: 'a@b.co', kind: 'CAREER_NEW_ROLE', title: null }]) {
  const c = careerMailContent(job, 'https://careers.example.com');
  check(c.subject === 'An update to your Amuwa application' && c.template === 'candidate-update', `other messages keep the general wording (${job.id})`);
}
// Each career event has its own words: what happened, what to do, and a link to the right page of the careers website
const PAGES: Record<string, string> = {
  CAREER_APPLICATION_SUBMITTED: '/applications', CAREER_TEST_INVITED: '/assessments', CAREER_STAGE_CHANGED: '/applications', CAREER_INTERVIEW_UPDATED: '/interviews',
  CAREER_DOCUMENT_UPDATED: '/documents', CAREER_OFFER_UPDATED: '/offers', CAREER_TRAINING_ENROLLED: '/training', CAREER_TRAINING_TEST_INVITED: '/assessments',
  CAREER_PLACEMENT_APPROVED: '/offers',
};
const seen = new Set<string>();
for (const [kind, page] of Object.entries(PAGES)) {
  const c = careerMailContent({ id: 'k', recipient: 'a@b.co', kind }, 'https://careers-test.example.com/');
  check(c.subject !== 'An update to your Amuwa application' && c.subject.endsWith('– Amuwa Corporation') && c.template !== 'candidate-update', `${kind} has its own subject and template`, c.subject);
  check(c.text.includes(`https://careers-test.example.com${page}`) && c.html.includes(`href="https://careers-test.example.com${page}"`), `${kind} links to ${page} (no double slash)`, c.text);
  check(c.text.includes('HR Recruitment Team') && c.html.includes('sent automatically'), `${kind} is signed by the recruitment team and says it is automatic`);
  check(!/passed|failed|rejected|selected|score|reason/i.test(c.text), `${kind} carries no result, score or reason`, c.text);
  seen.add(c.subject + '|' + c.template);
  const plain = careerMailContent({ id: 'k', recipient: 'a@b.co', kind }, '');
  check(!plain.text.includes('http') && plain.text.includes('Sign in to the Amuwa candidate portal'), `${kind} asks to sign in when no site address is set`);
}
check(seen.size === Object.keys(PAGES).length, 'every event has a different subject or template');
const received = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_APPLICATION_SUBMITTED' }, 'https://careers.example.com');
check(received.subject === 'We have received your application – Amuwa Corporation' && received.text.startsWith('Thank you for applying to Amuwa Corporation. We have received your application.'), 'the application e-mail confirms it was received', received.text);

// A testers' list holds the candidate e-mails back on the live CRM (not launched yet), never on the test site (the staging guard handles each e-mail there)
check(careerMailHeldBack(true, false) === true, 'live CRM with a testers list: candidate e-mails are held back');
check(careerMailHeldBack(true, true) === false, 'test site with a testers list: candidate e-mails can be tested');
check(careerMailHeldBack(false, false) === false && careerMailHeldBack(false, true) === false, 'no testers list: nothing is held back');
// The 5-minute run calls the e-mail step: while candidate e-mails are off it does nothing at all (no database is even configured here)
delete process.env.CAREER_EMAIL_MODE;
check(JSON.stringify(await runCareerMailDispatch()) === JSON.stringify({ mode: 'off' }), 'with CAREER_EMAIL_MODE unset the e-mail step does nothing');
process.env.CAREER_EMAIL_MODE = 'off';
check(JSON.stringify(await runCareerMailDispatch()) === JSON.stringify({ mode: 'off' }), 'and the same when it is set to off');
delete process.env.CAREER_EMAIL_MODE;
console.log(`=== ${passed} checks passed ===\n=== TALENT POOL MAIL TESTS PASSED ===`);
