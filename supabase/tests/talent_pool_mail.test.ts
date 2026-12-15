/**
 * Talent pool e-mails (no database): what a new-role alert says, and that every other candidate message keeps its general wording.
 * The matching and the limits are tested in career_talent_pool_test.sql. Run: npm run test:unit
 */
import { careerMailContent } from '../../server/automations/careerDispatcher.js';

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

for (const job of [{ id: 'm4', recipient: 'a@b.co' }, { id: 'm5', recipient: 'a@b.co', kind: 'CAREER_STAGE_CHANGED', title: null, postingId: null }, { id: 'm6', recipient: 'a@b.co', kind: 'CAREER_NEW_ROLE', title: null }]) {
  const c = careerMailContent(job, 'https://careers.example.com');
  check(c.subject === 'An update to your Amuwa application' && c.template === 'candidate-update', `other messages keep the general wording (${job.id})`);
}
console.log(`=== ${passed} checks passed ===\n=== TALENT POOL MAIL TESTS PASSED ===`);
