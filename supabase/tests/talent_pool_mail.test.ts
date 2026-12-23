/**
 * Talent pool e-mails (no database): what a new-role alert says, and that every other candidate message keeps its general wording.
 * The matching and the limits are tested in career_talent_pool_test.sql. Run: npm run test:unit
 */
import { partnerRequestMail } from '../../server/careers/partnerRequests.js';
import { careerMailContent, careerMailHeldBack, careersReplyTo, greeting, noReplyNote, runCareerMailDispatch } from '../../server/automations/careerDispatcher.js';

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
  CAREER_PLACEMENT_APPROVED: '/offers', CAREER_VOICE_TEST_REQUESTED: '/assessments', CAREER_VOICE_TEST_SUBMITTED: '/assessments',
  CAREER_CALL_SCHEDULED: '/applications', CAREER_WELCOME: '/jobs', CAREER_TEST_SUBMITTED: '/assessments', 'CAREER_STAGE_CHANGED:SCREENING': '/applications', 'CAREER_STAGE_CHANGED:INTERVIEW': '/applications', 'CAREER_STAGE_CHANGED:ON_HOLD': '/applications',
  'CAREER_INTERVIEW_UPDATED:PROPOSED': '/interviews', 'CAREER_INTERVIEW_UPDATED:SCHEDULED': '/interviews', 'CAREER_INTERVIEW_UPDATED:CANCELLED': '/interviews',
  'CAREER_INTERVIEW_UPDATED:COMPLETED': '/applications',
};
const seen = new Set<string>();
for (const [key, page] of Object.entries(PAGES)) {
  const [kind, step] = key.split(':');
  const c = careerMailContent({ id: 'k', recipient: 'a@b.co', kind, step }, 'https://careers-test.example.com/');
  check(c.subject !== 'An update to your Amuwa application' && c.subject.endsWith('– Amuwa Corporation') && c.template !== 'candidate-update', `${kind} has its own subject and template`, c.subject);
  check(c.text.includes(`https://careers-test.example.com${page}`) && c.html.includes(`href="https://careers-test.example.com${page}"`), `${kind} links to ${page} (no double slash)`, c.text);
  check(c.text.includes('HR Recruitment Team') && c.html.includes('sent automatically'), `${kind} is signed by the recruitment team and says it is automatic`);
  check(!/passed|failed|rejected|selected|score|reason/i.test(c.text), `${kind} carries no result, score or reason`, c.text);
  seen.add(c.subject + '|' + c.template);
  const plain = careerMailContent({ id: 'k', recipient: 'a@b.co', kind, step }, '');
  check(!plain.text.includes('http') && plain.text.includes('Sign in to the Amuwa candidate portal'), `${kind} asks to sign in when no site address is set`);
}
check(seen.size === Object.keys(PAGES).length, 'every event has a different subject or template');
// a step without words of its own, or an older database without the step, keeps the words of the event
for (const step of ['WITHDRAWN', 'DECLINED', 'SOMETHING_NEW', null, undefined])
  check(careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_INTERVIEW_UPDATED', step }, '').template === 'candidate-interview', `an interview update with step ${step} keeps the general interview words`);
const welcome = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_WELCOME' }, '');
check(welcome.text.includes('about your candidate account') && !welcome.text.includes('about your application'), 'the welcome e-mail does not claim there is an application', welcome.text);
const received = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_APPLICATION_SUBMITTED' }, 'https://careers.example.com');
check(received.subject === 'We have received your application – Amuwa Corporation' && received.text.startsWith('Dear candidate,\n\nThank you for applying to Amuwa Corporation. We have received your application.'), 'the application e-mail confirms it was received', received.text);

const call = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_CALL_SCHEDULED', at: '2026-12-24T05:30:00+00:00', role: 'Telecaller' }, '');
check(/on Thursday,? 24 December at 11:00\s?am \(India time\)/i.test(call.text), 'the call e-mail says the day and the time in India', call.text);
check(careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_CALL_SCHEDULED', at: 'x' }, '').text.includes('We will call you soon,'), 'a missing time is not shown as an error');

const slotA = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_INTERVIEW_UPDATED', step: 'SCHEDULED', at: '2026-12-24T11:00:00+00:00', role: 'Telecaller' }, '');
const slotB = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_INTERVIEW_UPDATED', step: 'SCHEDULED', at: '2026-12-26T05:30:00+00:00', role: 'Telecaller' }, '');
check(slotA.subject !== slotB.subject && /^Your interview is booked: Thu,? 24 Dec,? 4:30\s?pm – Amuwa Corporation$/i.test(slotA.subject), 'two bookings have two subjects, with the day and the time', slotA.subject);
check(/Telecaller is booked on Thursday,? 24 December at 4:30\s?pm \(India time\)\./i.test(slotA.text), 'and the text names the time in India', slotA.text);
check(careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_INTERVIEW_UPDATED', step: 'SCHEDULED' }, '').subject === 'Your interview is booked – Amuwa Corporation', 'an older database without the time keeps a clean subject');

// the first name and the role, when the database gives them (migration 20270606000200)
const named = careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_APPLICATION_SUBMITTED', name: ' Yash Khatra ', role: 'Sales & Support  Executive' }, 'https://careers.example.com');
check(named.text.startsWith('Dear Yash,\n\nThank you for applying to Amuwa Corporation. We have received your application for the role of Sales & Support Executive.'), 'the e-mail greets by first name and names the role', named.text);
check(named.html.includes('Sales &amp; Support Executive') && !named.html.includes('Sales & Support'), 'the role is escaped in the HTML');
check(careerMailContent({ id: 'k', recipient: 'a@b.co', kind: 'CAREER_APPLICATION_SUBMITTED', role: "Agent $& $1" }, '').text.includes('for the role of Agent $& $1.'), 'a role with $ signs is kept as it is');
for (const key of Object.keys(PAGES)) {
  const [kind, step] = key.split(':');
  const c = careerMailContent({ id: 'k', recipient: 'a@b.co', kind, step, name: 'Asha', role: 'Telecaller' }, '');
  check(c.text.startsWith('Dear Asha,') && !/[{}]|undefined|null/.test(c.text + c.html), `${key} is complete, with no gap left in it`, c.text);
}
// the name is typed by whoever signs up with an unverified address: nothing but a plain first name may reach the e-mail
for (const bad of ['', null, undefined, 'www.evil.com', 'http://evil.com win', '<b>x</b>', 'A', 'x'.repeat(40), 'Call9812345678', 'evil.com/a'])
  check(greeting(bad) === 'Dear candidate,', `a name like ${bad} is not used`, greeting(bad));
for (const [name, want] of [['Yash Khatra', 'Yash'], ["D'Souza Maria", "D'Souza"], ['प्रिया शर्मा', 'प्रिया'], ['Anne-Marie', 'Anne-Marie']])
  check(greeting(name) === `Dear ${want},`, `${name} is greeted as ${want}`, greeting(name));

// the confirmation of a business partner request: a call back, no promise of income, and nothing a stranger typed but a plain first name
const partner = partnerRequestMail('Asha Patil');
check(partner.subject === 'Thank you for your enquiry – Amuwa Corporation' && partner.text.startsWith('Dear Asha,') && /will call you/.test(partner.text), 'the partner confirmation greets and says a call follows', partner.text);
check(!/candidate|application|earn up to|guarantee|₹|\bRs\b/i.test(partner.text), 'it does not call them a candidate or promise money', partner.text);
for (const step of ['CALLED', 'AGREED', 'CLOSED'] as const) {
  const c = partnerRequestMail('Asha Patil', step);
  check(c.text.startsWith('Dear Asha,') && c.subject.endsWith('– Amuwa Corporation') && c.subject !== partner.subject && !/candidate|application|₹|commission|guarantee|undefined/i.test(c.text), `the partner's ${step} e-mail has its own words and promises no money`, c.text);
}
check(partnerRequestMail('<b>www.evil.com</b>').text.startsWith('Hello,') && !partnerRequestMail('<b>www.evil.com</b>').html.includes('evil'), 'an odd name never reaches the e-mail');

// no-reply (owner decision, 23 Dec 2026): every candidate and partner e-mail says not to reply and where to reach a person; a reply goes back
// to the sender, never to the general (client team) reply address
const note = noReplyNote('https://careers.example.com/');
check(note.text.endsWith('on our careers website: https://careers.example.com/company') && note.html.includes('href="https://careers.example.com/company"'), 'the no-reply note links to the contact details on the careers website (no double slash)', note.text);
check(!noReplyNote('').text.includes('http') && noReplyNote('').text.endsWith('on our careers website.'), 'without a site address the note has no link');
for (const job of [{ kind: 'CAREER_APPLICATION_SUBMITTED' }, { kind: 'CAREER_NEW_ROLE', title: 'Telecaller', postingId: POSTING }, { kind: 'CAREER_SOMETHING_NEW' }]) {
  const c = careerMailContent({ id: 'k', recipient: 'a@b.co', ...job }, 'https://careers.example.com');
  check(c.text.includes('Please do not reply to this e-mail') && c.text.includes('https://careers.example.com/company') && c.html.includes('href="https://careers.example.com/company"'), `${job.kind} says it is no-reply and where to contact us`, c.text);
}
check(partnerRequestMail('Asha Patil').text.includes('Please do not reply to this e-mail') && partnerRequestMail('Asha Patil', 'AGREED').html.includes('Please do not reply'), 'the partner e-mails say so too');
const sender = { email: { fromEmail: 'no-reply@example.com', replyTo: 'client-team@example.com' } } as Parameters<typeof careersReplyTo>[0];
delete process.env.EMAIL_REPLY_TO_CAREERS;
check(careersReplyTo(sender) === 'no-reply@example.com', 'a reply goes back to the no-reply sender, not to the general reply address');
process.env.EMAIL_REPLY_TO_CAREERS = 'hr@example.com';
check(careersReplyTo(sender) === 'hr@example.com', 'unless EMAIL_REPLY_TO_CAREERS names an inbox on purpose');
delete process.env.EMAIL_REPLY_TO_CAREERS;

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
