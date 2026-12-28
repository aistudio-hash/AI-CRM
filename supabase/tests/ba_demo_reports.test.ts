/**
 * Business Associate demo reports (20270612000100, 20270613000100): only demos that took place, Gemini's notes as short points without inventing or losing a word (shared/demoNotesView.ts), the states and
 * totals the screens and PDFs share, the grouping by date and client, India time whatever the server's zone, and the five PDFs. No database, no network.
 */
import { inflateSync } from 'node:zlib';
import type { BaDemoAssociate, BaDemoReport, BaDemoReports, ReportDemo } from '../../shared/contracts.js';
import { conductedOnly, demoState, figuresOf, lengthText, minutesText, reportFigures } from '../../shared/baDemoReport.js';
import { allPoints, demosByDay, mainPoints, noteSections, sameWords, sentencesOf } from '../../shared/demoNotesView.js';
import { DEMO_REPORT_GROUPS, demoReportsPdfQuerySchema, demoReportsQuerySchema } from '../../shared/validation.js';
import { groupedReport, ownReport, renderDemoReportPdf } from '../../server/reports/demoReportPdf.js';
import { AppError } from '../../server/http/errors.js';
import type { DemoNotesRepository } from '../../server/repositories/DemoNotesRepository.js';
import { DemoNotesService } from '../../server/services/DemoNotesService.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra, null, 1)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const demo = (n: number, o: Partial<ReportDemo> = {}): ReportDemo => ({ demoId: `d${n}`, contactId: `c${n}`, leadId: `l${n}`, clientName: `Client ${n}`, businessName: `Business ${n}`, service: 'AI CRM',
  scheduledStart: '2026-12-23T12:00:00Z', scheduledEnd: '2026-12-23T12:30:00Z', mode: 'ONLINE', demoStatus: 'COMPLETED', actualStart: '2026-12-23T12:04:00Z', actualEnd: '2026-12-23T12:33:00Z', durationSeconds: 1740,
  businessAssociate: { id: 'b1', name: 'Bina Associate' }, summary: 'They want loyalty offers.', requirements: null, discussion: null, actionItems: null, followUp: null, nextFollowUp: null, quotation: null, source: 'GEMINI', edited: false,
  syncStatus: 'SYNCED', syncNote: null, lastSyncAt: null, nextCheckAt: null, autoNotes: 'ON', day: '2026-12-23', heldAt: '2026-12-23T12:04:00Z', conducted: true, ...o });
const NONE = { summary: null, requirements: null, discussion: null, actionItems: null, followUp: null, source: null };

// ---- the notes ---------------------------------------------------------------------------------------------------------------------------------------
{
  const d = demo(1, {
    summary: 'The team discussed WhatsApp automation and customer retention for the jewellery shop. The client needs a personalised proposal before Friday. Promotional campaigns and AI replies were reviewed.\nYou should review Gemini\'s notes to make sure they\'re accurate. Get tips and learn how Gemini takes notes',
    discussion: 'WhatsApp automation: Rahul showed the campaign builder (00:03:12). The owner sends about Rs. 5,000 of messages a month to 2.500 numbers. Mr. Shah asked how replies are answered at night.\nPricing\nThe yearly plan was compared with the monthly plan. A discount was not promised.\nPromotional campaigns and AI replies were reviewed.',
    requirements: '• The client needs a personalised proposal before Friday.\n• The client needs a personalised proposal before Friday.',
    actionItems: '• [Bina] Prepare proposal: Prepare a personalised business proposal.\n• Call the owner on Friday.\nPlease provide feedback about using Gemini to take notes in a short survey.', followUp: '• Call the owner on Friday.' });
  const s = noteSections(d), part = (k: string) => s.find(x => x.key === k)!.points;
  check(s.map(x => x.label).join() === 'Meeting summary,Discussion points,Client requirements,Action items', 'four separate parts, in one order', s);
  check(part('summary').map(p => p.text).join('|') === 'The team discussed WhatsApp automation and customer retention for the jewellery shop.|Promotional campaigns and AI replies were reviewed.', 'the summary is one point per sentence, without what stands under the requirements', part('summary'));
  check(part('requirements').length === 1 && part('actions').length === 2 && part('actions')[0].topic === '[Bina] Prepare proposal', 'a sentence said twice is shown once; the follow-up is not listed again', part('actions'));
  const disc = part('discussion');
  check(disc.length === 2 && disc[0].topic === 'WhatsApp automation' && disc[0].text === 'Rahul showed the campaign builder.' && disc[0].more === 'The owner sends about Rs. 5,000 of messages a month to 2.500 numbers. Mr. Shah asked how replies are answered at night.', 'a paragraph is one point with its topic; "Rs. 5,000" and "Mr. Shah" do not end a sentence; time stamps are left out', disc);
  check(disc[1].topic === 'Pricing' && disc[1].text === 'The yearly plan was compared with the monthly plan.', 'a heading line becomes the topic of its paragraph', disc[1]);
  const shown = JSON.stringify(s);
  check(!/gemini|survey|get tips/i.test(shown), 'Google\'s own footer is not shown');
  // nothing invented: every word shown is a word of the notes
  const source = [d.summary, d.discussion, d.requirements, d.actionItems].join(' ');
  check(s.flatMap(x => x.points).every(p => [p.topic, p.text, ...(p.more ? sentencesOf(p.more) : [])].filter(Boolean).every(t => source.replace(/\s*\(\d\d:\d\d:\d\d\)/g, '').includes(t!))), 'every point is word for word from the notes');
  const main = mainPoints(s);
  check(main.length === 5 && allPoints(s).length === 7 && main[0].text.startsWith('The team discussed') && main[3].text.startsWith('The client needs') && main[4].topic === '[Bina] Prepare proposal', 'the report opens with at most five points: what was discussed, a requirement, the next step', main);
  check(noteSections(demo(1, { summary: 'They need a website.', requirements: '• They need a website.' })).map(x => x.key).join() === 'summary,requirements', 'the summary is never empty only because its words stand further down');
  check(noteSections(demo(1, { summary: 'Meeting at 5:30 pm was moved' }))[0].points[0].topic === null, 'a time is not a topic');
  check(noteSections(demo(1, { ...NONE, summary: 'ग्राहक को वेबसाइट चाहिए' }))[0].points[0].text === 'ग्राहक को वेबसाइट चाहिए', 'other scripts are kept');
  check(sameWords('Send the final quotation to the client.', 'send the final quotation to the client') && !sameWords('Send the quotation', 'Send the invoice') && !sameWords('They will call.', 'They will call the bank tomorrow.'), 'what counts as said twice');
  check(noteSections(demo(1, NONE)).length === 0, 'no notes, no parts');
}

// ---- what is listed, its state and the totals ------------------------------------------------------------------------------------------------------------
{
  const late = { ...NONE, syncStatus: 'AWAITING_NOTES' as const };
  const list = [demo(1), demo(2, late), demo(3, { ...NONE, conducted: false, demoStatus: 'CANCELLED', noShow: 'CLIENT' }), demo(4, { ...NONE, conducted: false, demoStatus: 'CANCELLED' }), demo(5, { ...NONE, conducted: false, demoStatus: 'SCHEDULED' }), demo(6, { ...NONE, conducted: false, demoStatus: 'RESCHEDULED' }), demo(7, { ...NONE, conducted: false, noShow: 'BA', demoStatus: 'SCHEDULED' })];
  check(conductedOnly(list).map(d => d.demoId).join() === 'd1,d2', 'missed, cancelled, coming and rescheduled demos are not listed');
  // stored with an older daily report, before the database said whether a demo took place
  const old = (o: Partial<ReportDemo>) => conductedOnly([demo(1, { conducted: undefined, ...o })]).length;
  check(old({}) === 1 && old({ demoStatus: 'SCHEDULED', noShow: 'BA' }) === 1 && old({ demoStatus: 'SCHEDULED', actualEnd: null }) === 0 && old({ demoStatus: 'CANCELLED' }) === 0 && old({ demoStatus: 'SCHEDULED', noShow: 'CLIENT' }) === 0, 'the same rule for the demos of an older report');
  check(reportFigures(figuresOf(list)).map(f => `${f.label}: ${f.value}`).join('|') === 'Total demos conducted: 2|Total meeting duration: 58 min', 'two totals, of the conducted demos only', figuresOf(list));
  const st = (o: Partial<ReportDemo>, own = false) => demoState(demo(1, o), own);
  check(st({}).label === 'Completed' && st({}).message === null && st(late).label === 'Summary processing' && st(late).message === 'The meeting summary is being prepared. It appears here by itself.', 'Completed, or Summary processing until it is written');
  const none = { ...NONE, syncStatus: 'NOTES_UNAVAILABLE' as const, syncNote: 'In-person demo: Google Meet took no notes. Add them yourself.' };
  check(st(none).label === 'Completed' && st(none).message === 'No meeting notes. In-person demo: Google Meet took no notes.' && st(none, true).message!.endsWith('Add them yourself.'), 'only the Business Associate is told to add notes', st(none));
  check(['PERMISSION_REQUIRED', 'SYNC_FAILED', 'SCHEDULED'].every(x => st({ ...NONE, syncStatus: x as any, syncNote: 'Allow the CRM to read your Google Meet notes.' }, true).message === 'No meeting notes. The meeting was not transcribed.'), 'an older database\'s Google permission warning is never shown');
  check(minutesText(1740) === '29 minutes' && minutesText(60) === '1 minute' && minutesText(20) === 'Under 1 minute' && minutesText(3900) === '1 h 5 min' && minutesText(null) === 'Duration not recorded' && lengthText(3240) === '54 min', 'lengths');
}

// ---- grouping ----------------------------------------------------------------------------------------------------------------------------------------
{
  const late = demo(5, { day: undefined, heldAt: undefined, scheduledStart: '2026-12-22T19:00:00Z', actualStart: null });
  const g = demosByDay([demo(2, { heldAt: '2026-12-23T13:00:00Z' }), demo(1), demo(1), demo(3, { leadId: 'l1', heldAt: '2026-12-23T14:00:00Z' }), demo(4, { day: '2026-12-22' })]);
  check(g.map(d => d.day).join() === '2026-12-23,2026-12-22' && g[0].clients.map(c => `${c.name}:${c.demos.length}`).join() === 'Business 1:2,Business 2:1', 'date by date, latest first; client by client in the order met; each demo once', g);
  check(demosByDay([late])[0].day === '2026-12-23', '00:30 in India belongs to the Indian day');
  // HR: within a day the longest meeting first (29, 5, 2 minutes), one with no recorded length last; the days stay latest first
  const len = demosByDay([demo(11, { businessName: 'The Courtyard Cafe', durationSeconds: 120, heldAt: '2026-12-23T09:00:00Z' }), demo(12, { businessName: 'Unknown Length', durationSeconds: null, heldAt: '2026-12-23T08:00:00Z' }),
    demo(13, { businessName: 'Mayuri Jewellers', durationSeconds: 1740, heldAt: '2026-12-23T13:00:00Z' }), demo(14, { businessName: 'Bella Crosta Cafe', durationSeconds: 300, heldAt: '2026-12-23T10:00:00Z' }),
    demo(15, { businessName: 'Old Day', durationSeconds: 9000, day: '2026-12-22' })], { order: 'duration' });
  check(len.map(d => d.day).join() === '2026-12-23,2026-12-22' && len[0].clients.map(c => c.name).join() === 'Mayuri Jewellers,Bella Crosta Cafe,The Courtyard Cafe,Unknown Length', 'HR: longest meeting first within each day, dates kept', len[0].clients.map(c => c.name));
  const two = demosByDay([demo(16, { leadId: 'same', durationSeconds: 60, heldAt: '2026-12-23T08:00:00Z' }), demo(17, { leadId: 'same', durationSeconds: 900, heldAt: '2026-12-23T09:00:00Z' })], { order: 'duration' });
  check(two[0].clients[0].demos.map(d => d.demoId).join() === 'd17,d16', 'HR: a client\'s two demos, the longer first');
}

// ---- the PDFs ----------------------------------------------------------------------------------------------------------------------------------------
const textOf = async (b: Uint8Array) => {
  const s = Buffer.from(b).toString('latin1'); let out = '';
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) { try { out += inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* an image */ } }
  return [...out.matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
};
const figures = { demosScheduled: 2, demosConducted: 4, durationSeconds: 1740, demosMissed: 0, proposalsSent: 1, amountProposed: 25000, amountReceived: 5000, followUps: 2, connectedCalls: 12, leads: 3, callSeconds: 600 };
const MISSED = demo(9, { ...NONE, leadId: 'l9', businessName: 'Never Came', conducted: false, demoStatus: 'CANCELLED', noShow: 'CLIENT', syncStatus: 'NOTES_UNAVAILABLE' });
const who = (id: string, name: string, team: string, dept: string, o = {}): BaDemoAssociate => ({ id, name, departmentId: dept, departmentName: dept, teamId: team, teamName: team, summary: { ...figures, ...o } });
const reports = (o: Partial<BaDemoReports> = {}): BaDemoReports => ({ from: '2026-12-22', to: '2026-12-23', generatedAt: '2026-12-23T14:30:00Z', caller: 'Hema HR', clientOnly: false, total: 5, offset: 0, limit: 300, totals: figures, withoutCalls: 1,
  associates: [who('b1', 'Bina Associate', 'Team One', 'Wabastore'), who('b2', 'Karan Associate', 'Team Two', 'M Pillar', { connectedCalls: null })],
  items: [demo(1), demo(2, { ...NONE, syncStatus: 'AWAITING_NOTES' }), demo(3, { businessAssociate: { id: 'b2', name: 'Karan Associate' }, summary: 'Karan spoke about QR menus.', day: '2026-12-22', heldAt: '2026-12-22T06:30:00Z' }), demo(4, { leadId: 'l1', businessName: 'Business 1', clientName: 'Client 1', summary: 'A second visit to Business 1.', day: '2026-12-22' }), MISSED], ...o });
{
  const heads: Record<string, string[]> = { ASSOCIATE: ['Bina Associate (Team One, Wabastore)', 'Karan Associate (Team Two, M Pillar)'], DATE: ['23 Dec 2026', '22 Dec 2026'], CLIENT: ['Business 1 (Client 1)', 'Business 2 (Client 2)', 'Business 3 (Client 3)'], TEAM: ['Team One (Wabastore)', 'Team Two (M Pillar)'], DEPARTMENT: ['M Pillar', 'Wabastore'] };
  for (const g of DEMO_REPORT_GROUPS) {
    const doc = groupedReport(reports(), g);
    check(doc.sections.map(s => s.heading).join('|') === heads[g].join('|') && doc.sections.flatMap(s => s.demos).length === 4, `${g}: its sections, every demo once`, doc.sections.map(s => s.heading));
    const bytes = await renderDemoReportPdf(doc), t = await textOf(bytes);
    if (process.env.SHOT_DIR) (await import('node:fs')).writeFileSync(`${process.env.SHOT_DIR}/${g}.pdf`, bytes);
    check(['They want loyalty offers.', 'Karan spoke about QR menus.', 'A second visit to Business 1.', 'The meeting summary is being prepared', '29 minutes', 'TOTAL DEMOS CONDUCTED', 'TOTAL MEETING DURATION', 'Hema HR', 'Page 1 of'].every(w => t.includes(w)) && !/Never Came|No meeting took place|CONNECTED CALLS|Rs\. /.test(t), `${g}: the conducted demos with their notes, and nothing of the missed one`, t.slice(0, 1500));
  }
  check(groupedReport(reports(), 'TEAM').sections[0].figures?.demosConducted === 4 && groupedReport(reports(), 'DATE').sections[0].figures?.durationSeconds === 3480, 'each part has its own two totals');
  const one = groupedReport(reports({ associates: [reports().associates[0]] }), 'ASSOCIATE');
  check(one.fileName === 'Demo-Report-Bina-Associate-2026-12-22-to-2026-12-23.pdf' && one.sections[0].heading === '23 Dec 2026' && one.facts[0][1] === 'Bina Associate', 'one Business Associate: their individual report, date by date', one.fileName);
  {
    const r = reports({ items: [demo(21, { durationSeconds: 120 }), demo(22, { durationSeconds: 1740 }), demo(23, { durationSeconds: 300 }), demo(24, { durationSeconds: 9000, day: '2026-12-22' })] });
    for (const g of DEMO_REPORT_GROUPS) {
      const order = groupedReport(r, g).sections.flatMap(s => s.demos).filter(d => d.businessAssociate?.id === 'b1').map(d => d.demoId).join();
      check(g === 'CLIENT' || order === 'd22,d23,d21,d24', `${g} PDF: the latest day first, the longest meeting first within it`, order);
    }
    check(groupedReport(r, 'DATE').sections[0].demos.map(d => d.durationSeconds).join() === '1740,300,120', 'the Date PDF lists 29, 5 and 2 minutes in that order');
  }
  check(groupedReport(reports({ total: 900 }), 'DATE').note!.startsWith('Only the latest 5 of 900'), 'a PDF that leaves demos out says so');
  const long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ');
  const own: BaDemoReport = { reportId: null, from: '2026-12-23', to: '2026-12-23', status: null, submittedAt: null, reviewComment: null, associate: { id: 'b1', name: 'QA Business Associate' }, asSent: false, summary: figures, demos: [demo(1, { discussion: long }), demo(2, { ...NONE, summary: 'ग्राहक' }), MISSED] };
  const t = await textOf(await renderDemoReportPdf(ownReport(own)));
  check(['QA Business Associate', 'word0 ', 'word1499', 'a script this PDF cannot print'].every(w => t.includes(w)) && !t.includes('Submitted') && !t.includes('Never Came'), 'the Business Associate\'s own PDF: nothing cut, and nothing about submitting');
}

// ---- the service -------------------------------------------------------------------------------------------------------------------------------------
{
  const asked: any[] = [];
  const svc = new DemoNotesService({ reports: async (q: any) => { asked.push(q); return reports(q.client === 'nobody' ? { total: 1, items: [MISSED] } : {}); } } as unknown as DemoNotesRepository);
  const fails = async (p: Promise<unknown>, code: string) => { try { await p; return false; } catch (e) { return e instanceof AppError && e.code === code; } };
  const base = { from: '2026-12-01', to: '2026-12-23' };
  await svc.reports({ ...base, client: ' Mayuri ' });
  check(asked[0].client === 'Mayuri' && asked[0].limit === 50 && asked[0].offset === 0, 'the filters are validated', asked[0]);
  const f = await svc.reportsPdf({ ...base, group: 'TEAM' });
  check(f.fileName === 'Demo-Report-Team-wise-2026-12-22-to-2026-12-23.pdf' && Buffer.from(f.contentBase64, 'base64').subarray(0, 4).toString() === '%PDF' && asked[1].limit === 300 && !('group' in asked[1]), 'the PDF asks for the same people and period', f.fileName);
  check(await fails(svc.reportsPdf({ ...base, group: 'TEAM', client: 'nobody' }), 'NOT_FOUND') && await fails(svc.reportsPdf({ ...base }), 'VALIDATION_ERROR') && await fails(svc.reports({ from: '2026-01-01', to: '2026-12-23' }), 'VALIDATION_ERROR') && await fails(svc.reports({ ...base, role: 'HR' }), 'VALIDATION_ERROR'), 'nothing to download, no arrangement, a year and an unknown field are refused');
  check(demoReportsQuerySchema.safeParse({ from: '2026-10-01', to: '2027-01-01' }).success && !demoReportsQuerySchema.safeParse({ from: '2026-10-01', to: '2027-01-02' }).success && !demoReportsPdfQuerySchema.safeParse({ ...base, group: 'ALL' }).success, 'at most 93 days');
}
console.log(`=== BUSINESS ASSOCIATE DEMO REPORTS TESTS PASSED (${passed}) ===`);
