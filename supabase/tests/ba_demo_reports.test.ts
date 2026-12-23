/**
 * Business Associate demo reports (20270612000100): Gemini's notes as short points without inventing or losing a word (shared/demoNotesView.ts), the states and
 * figures the screens and PDFs share, the grouping by date and client, India time whatever the server's zone, and the five PDFs. No database, no network.
 */
import { inflateSync } from 'node:zlib';
import type { BaDemoAssociate, BaDemoReport, BaDemoReports, ReportDemo } from '../../shared/contracts.js';
import { demoState, lengthText, reportFigures } from '../../shared/baDemoReport.js';
import { demosByDay, hiddenIn, noteSections, sameWords, sentencesOf } from '../../shared/demoNotesView.js';
import { DEMO_REPORT_GROUPS, demoReportsPdfQuerySchema, demoReportsQuerySchema } from '../../shared/validation.js';
import { addFigures, groupedReport, ownReport, renderDemoReportPdf } from '../../server/reports/demoReportPdf.js';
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
  check(hiddenIn(s) && !hiddenIn(noteSections(demo(1))), '"Show all notes" only when something is not on screen');
  check(noteSections(demo(1, { summary: 'They need a website.', requirements: '• They need a website.' })).map(x => x.key).join() === 'summary,requirements', 'the summary is never empty only because its words stand further down');
  check(noteSections(demo(1, { summary: 'Meeting at 5:30 pm was moved' }))[0].points[0].topic === null, 'a time is not a topic');
  check(noteSections(demo(1, { ...NONE, summary: 'ग्राहक को वेबसाइट चाहिए' }))[0].points[0].text === 'ग्राहक को वेबसाइट चाहिए', 'other scripts are kept');
  check(sameWords('Send the final quotation to the client.', 'send the final quotation to the client') && !sameWords('Send the quotation', 'Send the invoice') && !sameWords('They will call.', 'They will call the bank tomorrow.'), 'what counts as said twice');
  check(noteSections(demo(1, NONE)).length === 0, 'no notes, no parts');
}

// ---- states and figures ------------------------------------------------------------------------------------------------------------------------------
{
  const st = (o: Partial<ReportDemo>, own = false) => demoState(demo(1, o), own, Date.parse('2026-12-23T14:00:00Z'));
  check(st({}).label === 'Completed' && st({}).message === null, 'with notes: Completed');
  check(st({ ...NONE, syncStatus: 'AWAITING_NOTES' }).label === 'Awaiting notes' && st({ ...NONE, syncStatus: 'AWAITING_NOTES' }).message === 'Meeting notes will appear automatically when available.', 'held, no notes yet: Awaiting notes');
  check(st({ ...NONE, demoStatus: 'SCHEDULED', noShow: 'BA', conducted: true, syncStatus: 'AWAITING_NOTES' }).label === 'Awaiting notes', 'a meeting Google saw is not "missed" because Start was never tapped');
  const none = { ...NONE, syncStatus: 'NOTES_UNAVAILABLE' as const, syncNote: 'In-person demo: Google Meet took no notes. Add them yourself.' };
  check(st(none).message === 'No meeting notes. In-person demo: Google Meet took no notes.' && st(none, true).message!.endsWith('Add them yourself.'), 'only the Business Associate is told to add notes', st(none));
  check(st({ ...NONE, conducted: false, demoStatus: 'CANCELLED', noShow: 'CLIENT' }).label === 'Client did not join' && st({ ...NONE, conducted: false, demoStatus: 'SCHEDULED', scheduledStart: '2026-12-24T05:00:00Z' }).label === 'Scheduled'
    && st({ ...NONE, conducted: false, demoStatus: 'SCHEDULED', syncStatus: 'NOTES_UNAVAILABLE' }).label === 'Not held', 'missed, coming and never held');
  check(st({ ...NONE, syncStatus: 'PERMISSION_REQUIRED', syncNote: 'Allow the CRM to read your notes.' }).message === 'Allow the CRM to read your notes.', 'a missing permission is said');
  const f = reportFigures({ demosScheduled: 4, demosConducted: 3, durationSeconds: 3240, demosMissed: 1, proposalsSent: 2, amountProposed: 450000, amountReceived: 0, followUps: 6, connectedCalls: null, leads: 9, callSeconds: null });
  check(f.length === 10 && f.map(x => x.value).join('|') === '3|54 min|2|4|N/A|9|N/A|6|Rs. 4,50,000|Rs. 0', 'the ten figures; one that could not be read is N/A, a real zero is 0', f);
  check(reportFigures({ demosScheduled: 1, demosConducted: 1, durationSeconds: 60, demosMissed: 0 }).length === 3 && lengthText(3900) === '1 h 5 min', 'with a client filter only the demo figures');
}

// ---- grouping ----------------------------------------------------------------------------------------------------------------------------------------
{
  const late = demo(5, { day: undefined, heldAt: undefined, scheduledStart: '2026-12-22T19:00:00Z', actualStart: null });
  const g = demosByDay([demo(2, { heldAt: '2026-12-23T13:00:00Z' }), demo(1), demo(1), demo(3, { leadId: 'l1', heldAt: '2026-12-23T14:00:00Z' }), demo(4, { day: '2026-12-22' })]);
  check(g.map(d => d.day).join() === '2026-12-23,2026-12-22' && g[0].clients.map(c => `${c.name}:${c.demos.length}`).join() === 'Business 1:2,Business 2:1', 'date by date, latest first; client by client in the order met; each demo once', g);
  check(demosByDay([late])[0].day === '2026-12-23', '00:30 in India belongs to the Indian day');
}

// ---- the PDFs ----------------------------------------------------------------------------------------------------------------------------------------
const textOf = async (b: Uint8Array) => {
  const s = Buffer.from(b).toString('latin1'); let out = '';
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) { try { out += inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* an image */ } }
  return [...out.matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
};
const figures = { demosScheduled: 2, demosConducted: 2, durationSeconds: 1740, demosMissed: 0, proposalsSent: 1, amountProposed: 25000, amountReceived: 5000, followUps: 2, connectedCalls: 12, leads: 3, callSeconds: 600 };
const who = (id: string, name: string, team: string, dept: string, o = {}): BaDemoAssociate => ({ id, name, departmentId: dept, departmentName: dept, teamId: team, teamName: team, summary: { ...figures, ...o } });
const reports = (o: Partial<BaDemoReports> = {}): BaDemoReports => ({ from: '2026-12-22', to: '2026-12-23', generatedAt: '2026-12-23T14:30:00Z', caller: 'Hema HR', clientOnly: false, total: 4, offset: 0, limit: 300, totals: figures, withoutCalls: 1,
  associates: [who('b1', 'Bina Associate', 'Team One', 'Wabastore'), who('b2', 'Karan Associate', 'Team Two', 'M Pillar', { connectedCalls: null })],
  items: [demo(1), demo(2, { ...NONE, syncStatus: 'AWAITING_NOTES' }), demo(3, { businessAssociate: { id: 'b2', name: 'Karan Associate' }, summary: 'Karan spoke about QR menus.', day: '2026-12-22', heldAt: '2026-12-22T06:30:00Z' }), demo(4, { leadId: 'l1', businessName: 'Business 1', clientName: 'Client 1', summary: 'A second visit to Business 1.', day: '2026-12-22' })], ...o });
{
  const heads: Record<string, string[]> = { ASSOCIATE: ['Bina Associate (Team One, Wabastore)', 'Karan Associate (Team Two, M Pillar)'], DATE: ['23 Dec 2026', '22 Dec 2026'], CLIENT: ['Business 1 (Client 1)', 'Business 2 (Client 2)', 'Business 3 (Client 3)'], TEAM: ['Team One (Wabastore)', 'Team Two (M Pillar)'], DEPARTMENT: ['M Pillar', 'Wabastore'] };
  for (const g of DEMO_REPORT_GROUPS) {
    const doc = groupedReport(reports(), g);
    check(doc.sections.map(s => s.heading).join('|') === heads[g].join('|') && doc.sections.flatMap(s => s.demos).length === 4, `${g}: its sections, every demo once`, doc.sections.map(s => s.heading));
    const bytes = await renderDemoReportPdf(doc), t = await textOf(bytes);
    if (process.env.SHOT_DIR) (await import('node:fs')).writeFileSync(`${process.env.SHOT_DIR}/${g}.pdf`, bytes);
    check(['They want loyalty offers.', 'Karan spoke about QR menus.', 'A second visit to Business 1.', 'Meeting notes will appear', '5:34 PM', '29 min', 'CONNECTED CALLS', 'Rs. 25,000', 'Hema HR', 'Page 1 of'].every(w => t.includes(w)), `${g}: the notes stand beside each client's demo, in India time`, t.slice(0, 1500));
  }
  check(addFigures(reports().associates).connectedCalls === 12 && addFigures([reports().associates[1]]).connectedCalls === null && addFigures(reports().associates).leads === 6, 'people added up; what nobody has stays not available');
  const one = groupedReport(reports({ associates: [reports().associates[0]] }), 'ASSOCIATE');
  check(one.fileName === 'Demo-Report-Bina-Associate-2026-12-22-to-2026-12-23.pdf' && one.sections[0].heading === '23 Dec 2026' && one.facts[0][1] === 'Bina Associate', 'one Business Associate: their individual report, date by date', one.fileName);
  check(groupedReport(reports({ total: 900 }), 'DATE').note!.startsWith('Only the latest 4 of 900'), 'a PDF that leaves demos out says so');
  const long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ');
  const own: BaDemoReport = { reportId: null, from: '2026-12-23', to: '2026-12-23', status: null, submittedAt: null, reviewComment: null, associate: { id: 'b1', name: 'QA Business Associate' }, asSent: false, summary: figures, demos: [demo(1, { discussion: long }), demo(2, { ...NONE, summary: 'ग्राहक' })] };
  const t = await textOf(await renderDemoReportPdf(ownReport(own)));
  check(['QA Business Associate', 'word0 ', 'word1499', 'a script this PDF cannot print'].every(w => t.includes(w)) && !t.includes('Submitted'), 'the Business Associate\'s own PDF: nothing cut, and nothing about submitting');
}

// ---- the service -------------------------------------------------------------------------------------------------------------------------------------
{
  const asked: any[] = [];
  const svc = new DemoNotesService({ reports: async (q: any) => { asked.push(q); return reports(q.client === 'nobody' ? { total: 0, items: [] } : {}); } } as unknown as DemoNotesRepository);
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
