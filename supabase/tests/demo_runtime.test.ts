/**
 * Demo pipeline, during the demo (20270317000100): the client's e-mails when another Business Associate takes the demo and when it starts
 * late, and the service sending the meeting e-mails at once after a hand-back or a hand-over (and not after "I'll make it"). Run: npm run test:unit
 */
import { renderMeetingEmail, ICS_KINDS, GOOGLE_SENDS, type MailMeeting } from '../../server/meetings/mail.js';
import { DemoPipelineService } from '../../server/services/DemoPipelineService.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const m: MailMeeting = {
  id: 'm1', reference: 'MTG-1', title: 'Demo: WhatsApp API for Gupta Sweets', description: null, hostName: 'Bina <BA>', hostEmail: 'bina@amuwa.com',
  startsAt: '2026-12-02T06:00:00Z', endsAt: '2026-12-02T06:45:00Z', timezone: 'Asia/Dubai', mode: 'GOOGLE_MEET', location: null, meetLink: 'https://meet.google.com/abc-defg-hij',
  status: 'SCHEDULED', decisionNote: 'about 20 minutes', cancelReason: null, proposedStartsAt: null, proposedEndsAt: null, bookedVia: 'SYSTEM', version: 2
};

console.log('--- the client\'s e-mails');
{
  const h = renderMeetingEmail('HOST_CHANGED', m, 'Mr Gupta', 'https://crm.example/m/x');
  // the new BA's own calendar gives the demo a new Meet link (20270430000100): the e-mail no longer promises the same link
  check(/Your demo is now with Bina/.test(h.subject) && h.html.includes('stays at the same time') && h.html.includes('with the meeting link below')
      && !h.html.includes('same link') && h.html.includes('meet.google.com/abc-defg-hij'),
    'another BA: the new name, the same time, and the meeting link (now the new BA\'s)', h.subject);
  check(!h.html.includes('<BA>') && h.html.includes('&lt;BA&gt;'), 'the name is escaped');
  check(h.html.includes('10:00'), 'the time is in the client\'s time zone (Dubai)', h.html.match(/\d\d:\d\d/g));
  const l = renderMeetingEmail('RUNNING_LATE', m, 'Mr Gupta', 'https://crm.example/m/x');
  check(/Starting a little late/.test(l.subject) && l.html.includes('about 20 minutes late') && l.html.includes('https://crm.example/m/x'), 'late: how late, with the private link to choose another time', l.html.slice(0, 300));
  check(!ICS_KINDS.includes('RUNNING_LATE') && !GOOGLE_SENDS.includes('HOST_CHANGED') && !GOOGLE_SENDS.includes('RUNNING_LATE'), 'the CRM sends both (Google does not)');
}

console.log('--- the meeting e-mails go out at once');
{
  let delivered = 0;
  const repo = {
    handBack: async () => ({ id: 'd1', businessAssociate: { id: 'b2', name: 'Asha' } }),
    overrun: async (_id: string, answer: string) => ({ id: 'd0', nextHandedTo: answer === 'HAND_OVER' ? 'Asha' : null, lateNotice: false })
  };
  const svc = new DemoPipelineService(repo as never, async () => ({}), async () => { delivered++; });
  const ID = '11111111-1111-4111-8111-111111111111';
  await svc.handBack(ID, { reason: 'Doctor' });
  check(delivered === 1, 'after a hand-back');
  await svc.overrun(ID, { answer: 'HAND_OVER' });
  check(delivered === 2, 'after handing over the next demo');
  await svc.overrun(ID, { answer: 'WILL_MAKE_IT' });
  check(delivered === 2, 'not after "I\'ll make it"');
  // Start (20270622000100): the notes are switched on after the start and before the answer; a failure or a slow Google never holds it back
  const order: string[] = [];
  const startRepo = (mode: string) => ({ start: async (id: string) => { order.push('start'); return { id, mode }; } });
  const starting = (mode: string, notes: () => Promise<unknown>) => new DemoPipelineService(startRepo(mode) as never, async () => ({}), async () => undefined, notes);
  const online = await starting('ONLINE', async () => { order.push('notes'); }).start(ID);
  check(online.id === ID && order.join() === 'start,notes', 'Start: the demo is started, then its notes are switched on', order);
  check((await starting('ONLINE', async () => { throw new Error('Google is down'); }).start(ID)).id === ID, 'Google refusing the notes does not stop the start');
  const before = Date.now();
  check((await starting('ONLINE', () => new Promise(() => undefined)).start(ID)).id === ID && Date.now() - before < 6_000, 'nor does a Google that never answers');
  order.length = 0;
  await starting('IN_PERSON', async () => { order.push('notes'); }).start(ID);
  check(order.join() === 'start', 'an in-person demo asks Google for nothing');
  const failing = new DemoPipelineService(repo as never, async () => ({}), async () => { throw new Error('mail down'); });
  check((await failing.handBack(ID, {})).id === 'd1', 'a mail failure never fails the hand-back');
  let err: unknown = null;
  try { await svc.overrun(ID, { answer: 'LATER' }); } catch (e) { err = e; }
  check(err !== null, 'an unknown answer is refused');
}
console.log(`=== ALL DEMO RUNTIME UNIT TESTS PASSED (${passed}) ===`);
