/** Amuwa Meeting Assistant (docs/MEETING_ASSISTANT.md): the readable transcript, the real times of a meeting. Made-up people. */
import { cleanTranscript, transcriptText, type StoredCaption } from '../../shared/meetAssistant/captions.js';
import { timeline, type MeetEvent } from '../../shared/meetAssistant/timeline.js';
import { summariseMeeting } from '../../shared/meetingSummary/index.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra, null, 1)); process.exit(1); } passed++; console.log(`ok - ${label}`); }

const T = (s: number) => new Date(Date.UTC(2026, 11, 26, 5, 30, s));
// ---- the cleaned transcript
const cap = (id: string, s: number, e2: number, speaker: string | null, text: string, self = false): StoredCaption => ({ id, seq: s, speaker, self, text, language: 'en', startedAt: T(s).toISOString(), endedAt: T(e2).toISOString() });
const raw = [cap('2', 5, 9, 'Rahul 2', 'We need a CRM.'), cap('1', 1, 4, 'You', 'What do you need today?'), cap('3', 6, 9, 'Rahul 2', 'We need a CRM.'), cap('4', 20, 21, 'Rahul 2', 'We need a CRM.'), cap('5', 22, 23, null, 'Hello there everyone.')];
const cleaned = cleanTranscript(raw, 'Bina Associate');
check(transcriptText(cleaned) === 'Bina Associate: What do you need today?\nRahul: We need a CRM.\nRahul: We need a CRM.\nUnknown speaker: Hello there everyone.', 'in order, "You" by name, the copy of a second tab once, the sentence really said again twice', transcriptText(cleaned));
check(cleanTranscript([{ ...cap('b', 2, 9, 'Rahul', 'Second.'), startedAt: '2026-12-26T11:00:07.978+05:30' }, { ...cap('a', 1, 9, 'Rahul', 'First.'), startedAt: '2026-12-26T05:30:07.5Z' }], null)[0].text === 'First.', 'times written in two ways are compared as times');
check(raw[0].speaker === 'Rahul 2', 'the captured captions are not changed');
const two = cleanTranscript([cap('1', 1, 2, 'Amit (Shop)', 'Hello.'), cap('2', 3, 4, 'Amit 2', 'Hi.')], null);
check(two[0].speaker !== two[1].speaker, 'two people never share a name', two);
const s = summariseMeeting({ transcript: transcriptText(cleanTranscript([cap('1', 1, 3, 'You', 'We provide AI CRM. The price is 40,000 rupees per year.'), cap('2', 4, 6, 'R. Traders', 'We need AI CRM for our team. Our budget is 35,000 rupees.')], 'Bina Associate')), clientName: 'Rahul', associateName: 'Bina Associate' });
check(s.summary.includes('₹40,000 per year') && s.summary.includes('₹35,000') && /budget/.test(s.summary), 'the phase 1 engine knows who is who although the client joined under another name', s.summary);

const run = cleanTranscript([cap('1', 1, 2, 'Rahul', 'आम्हाला किंमत सांगा'), cap('2', 9, 10, 'Rahul', 'After the reload'), cap('3', 15, 16, 'Rahul', 'Please send the quotation tomorrow'), cap('4', 20, 21, 'You', 'Thank you, I will send it.')], 'Bina Associate');
const spoken = summariseMeeting({ transcript: transcriptText(run), clientName: 'Rahul', associateName: 'Bina Associate' }).summary;
check(/quotation/.test(spoken) && /pric/.test(spoken), 'one person speaking on without full stops: each statement is read', spoken);
check(run[1].text === 'After the reload', 'the lines shown are the captured words');

// ---- the times
const at = (h: number, m: number, sec = 0) => new Date(Date.UTC(2026, 11, 26, h, m, sec)).toISOString();
const E = (kind: MeetEvent['kind'], h: number, m: number, sec = 0): MeetEvent => ({ kind, at: at(h, m, sec) });
const brief = timeline([E('JOINED', 11, 2), E('PEER_JOINED', 11, 5), E('CONSENT', 11, 5), E('CAPTURE_ON', 11, 5), E('LEFT', 11, 35)], at(11, 35));
check(brief.connectedSeconds === 33 * 60 && brief.waitingSeconds === 180 && brief.interactionSeconds === 30 * 60 && brief.captureSeconds === 30 * 60 && !brief.incomplete.length && brief.rejoins === 0, 'the brief\'s example: 33 minutes connected, 3 waiting, 30 with the client', brief);
const again = timeline([E('JOINED', 11, 0), E('PEER_JOINED', 11, 1), E('CONSENT', 11, 1), E('CAPTURE_ON', 11, 1), E('LEFT', 11, 10), E('LEFT', 11, 10, 5), E('JOINED', 11, 13), E('PEER_JOINED', 11, 13), E('CAPTURE_ON', 11, 13)], at(11, 20));
check(again.rejoins === 1 && again.disconnectedSeconds === 180 && again.connectedSeconds === 17 * 60 && again.endedAt === at(11, 20) && again.incomplete.map(x => x.reason).join() === 'DISCONNECTED', 'a reconnection: one meeting, its gap named; the end is when it was last seen', again);
const alone = timeline([E('JOINED', 11, 0), E('PRESENCE_KNOWN', 11, 0), E('LEFT', 11, 12)], null);
check(alone.waitingSeconds === 720 && alone.interactionSeconds === 0 && alone.clientJoinedAt === null, 'nobody came, and that could be seen');
const blind = timeline([E('JOINED', 11, 0), E('LEFT', 11, 12)], null);
check(blind.waitingSeconds === null && blind.interactionSeconds === null && blind.connectedSeconds === 720, 'who was there could not be seen: unavailable, not zero');
const holes = timeline([E('JOINED', 11, 0), E('PEER_JOINED', 11, 0), E('CONSENT', 11, 4), E('CAPTURE_ON', 11, 4), E('CAPTIONS_LOST', 11, 6), E('CAPTIONS_BACK', 11, 8), E('CAPTURE_OFF', 11, 10), E('CAPTURE_ON', 11, 12), E('CAPTURE_OFF', 11, 15), E('LEFT', 11, 20)], null);
check(holes.incomplete.map(x => x.reason).join() === 'STARTED_LATE,CAPTIONS_OFF,PAUSED,STOPPED_EARLY', 'every hole of the transcript is named', holes.incomplete);
check(!timeline([], null).joinedAt && timeline([], null).connectedSeconds === 0, 'nothing seen');

console.log(`=== MEETING ASSISTANT TESTS PASSED (${passed}) ===`);
