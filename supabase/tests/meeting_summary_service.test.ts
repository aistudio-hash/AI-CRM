/** AI Meeting Summary, the service: the stored generated text is made on the server from the transcript, never taken from the browser; the input is checked. */
import { MeetingSummaryService } from '../../server/services/MeetingSummaryService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); }
const refused = async (fn: () => unknown, part: string, label: string) => { try { await fn(); } catch (e) { check((e as Error).message.includes(part) || JSON.stringify(e).includes(part), label, (e as Error).message); return; } check(false, label, 'not refused'); };
const ID = '11111111-1111-4111-8111-111111111111', transcript = 'Client: Our budget is 25,000 rupees.\nBA: I will send the quotation tomorrow.';
const calls: [string, ...unknown[]][] = [];
const repo = {
  create: async (p: unknown, g: unknown) => { calls.push(['create', p, g]); return {}; }, get: async (id: string) => ({ id, transcript, clientName: null, businessName: null, associateName: 'Bina', language: 'AUTO' }),
  regenerate: async (id: string, l: string, g: unknown) => { calls.push(['regenerate', id, l, g]); return {}; }, update: async (id: string, p: unknown) => { calls.push(['update', id, p]); return {}; }, list: async (q: unknown) => { calls.push(['list', q]); return {}; }
};
const s = new MeetingSummaryService(repo as never);
const r = s.generate({ transcript });
check(r.summary.includes('₹25,000') && calls.length === 0, 'Generate answers and stores nothing');
await refused(() => s.generate({ transcript: '   ' }), 'Paste the meeting transcript', 'an empty transcript is refused');
await refused(() => s.generate({ transcript: 'x'.repeat(200_001) }), '2,00,000', 'a transcript that is too long is refused');
await refused(() => s.generate({ transcript, language: 'FRENCH' }), 'language', 'an unknown language is refused');
const body = { requestId: ID, meetingAt: '2026-12-26T10:00:00.000Z', transcript, associateName: 'Bina', editedSummary: 'Mine' };
await s.create(body);
const [, p, g] = calls[0] as [string, Record<string, unknown>, { summary: string; engineVersion: string; details: { flags: unknown[] } }];
check(g.summary === r.summary && g.engineVersion === r.engineVersion && Array.isArray(g.details.flags) && p.editedSummary === 'Mine' && !('associateName' in p), 'Save generates again on the server; the edited text goes beside it');
await refused(() => s.create({ ...body, generatedSummary: 'Forged' }), 'generatedSummary', 'a generated text sent by the browser is refused');
await refused(() => s.create({ ...body, durationMinutes: 0 }), 'minute', 'a duration of 0 is refused');
await s.regenerate(ID, { language: 'ENGLISH' });
check(calls[1][0] === 'regenerate' && calls[1][2] === 'ENGLISH' && (calls[1][3] as { summary: string }).summary.includes('₹25,000'), 'Regenerate reads the stored transcript');
await refused(() => s.update(ID, {}), 'Nothing to change', 'an empty change is refused');
await s.update(ID, { editedSummary: null });
check(JSON.stringify(calls[2]) === JSON.stringify(['update', ID, { editedSummary: null }]), 'null goes back to the generated text');
console.log(`\n=== ALL MEETING SUMMARY SERVICE TESTS PASSED (${passed}) ===`);
