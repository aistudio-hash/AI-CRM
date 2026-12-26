/** Amuwa Meeting Assistant (docs/MEETING_ASSISTANT.md): captions that grow, shrink and come back, the real times of a meeting, languages. Made-up people. */
import { CaptionTracker, cleanTranscript, mergeCaption, transcriptText, type CaptionLine, type StoredCaption } from '../../shared/meetAssistant/captions.js';
import { captionLanguage } from '../../shared/meetAssistant/languages.js';
import { timeline, type MeetEvent } from '../../shared/meetAssistant/timeline.js';
import { summariseMeeting } from '../../shared/meetingSummary/index.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra, null, 1)); process.exit(1); } passed++; console.log(`ok - ${label}`); }

// ---- one caption
check(mergeCaption('We provide', 'We provide WhatsApp automation for businesses.') === 'We provide WhatsApp automation for businesses.', 'a caption that grew is one text');
check(mergeCaption('we need a wet site', 'We need a website for our shop') === 'We need a website for our shop', 'a word that Meet corrected is corrected');
check(mergeCaption('one two three four five six seven', 'five six seven eight nine') === 'one two three four five six seven eight nine', 'the beginning Meet took away is kept');
check(mergeCaption('one two three four five six sevn', 'four five six seven eight') === 'one two three four five six seven eight', 'also when the end was corrected at the same time');
check(mergeCaption('Our budget is 25', 'Our budget is 25,000 rupees') === 'Our budget is 25,000 rupees' && mergeCaption('price 15,000', 'price 50,000') === 'price 50,000', 'amounts are the ones Meet showed last');
check(mergeCaption('We have three branches in Pune today', 'Please send me the quotation') === null, 'something else is no continuation');
check(mergeCaption('हमें वेबसाइट', 'हमें वेबसाइट चाहिए और बजट') === 'हमें वेबसाइट चाहिए और बजट', 'Devanagari');

// ---- the caption area
const all = new Map<string, CaptionLine>(); let n = 0;
const T = (s: number) => new Date(Date.UTC(2026, 11, 26, 5, 30, s));
const tracker = new CaptionTracker(0, 'hi', () => `id${n++}`);
const see = (s: number, ...rows: [object, string | null, string][]) => { for (const l of tracker.take(rows.map(([row, speaker, text]) => ({ row, speaker, text })), T(s))) all.set(l.id, l); };
const texts = () => [...all.values()].map(l => `${l.speaker}: ${l.text}`);
const a = {}, b = {}, c = {}, d = {}, e = {};
tracker.baseline([{ row: a, speaker: 'You', text: 'Before anyone agreed to it' }]);
see(1, [a, 'You', 'Before anyone agreed to it']);
check(all.size === 0, 'what was said before the permission is not collected');
see(2, [a, 'You', 'Before anyone agreed to it. Now we start']); check(texts().join() === 'You: Now we start', 'only what follows it is', texts());
for (const [i, t] of ['We provide', 'We provide WhatsApp', 'We provide WhatsApp automation', 'We provide WhatsApp automation for businesses.'].entries()) see(3 + i, [b, 'You', t]);
check(texts()[1] === 'You: We provide WhatsApp automation for businesses.' && all.size === 2, 'the brief\'s example: one sentence', texts());
see(8, [b, 'You', 'We provide WhatsApp automation for businesses.'], [c, 'Rahul', 'Yes.']);
see(9, [c, 'Rahul', 'Yes.'], [d, 'You', 'Good.']); see(10, [d, 'You', 'Good.'], [e, 'Rahul', 'Yes.']);
check(texts().filter(x => x === 'Rahul: Yes.').length === 2, 'the same answer given twice stays twice');
const f = {}, g = {};
see(11, [f, 'Rahul', 'We have three branches in']); see(12, [g, 'Rahul', 'We have three branches in Pune']);
check(texts().filter(x => x.includes('branches')).join() === 'Rahul: We have three branches in Pune', 'Meet drew the area again: still one line', texts());
tracker.setLanguage('en', [{ row: g, speaker: 'Rahul', text: 'We have three branches in Pune' }]);
see(13, [g, 'Rahul', 'We have three branches in Pune and we need CRM']);
check(texts().at(-1) === 'Rahul: and we need CRM' && [...all.values()].at(-1)!.language === 'en' && all.size === 7, 'after a change of language the earlier lines stay and new ones carry the new language', texts());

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

// ---- languages
for (const [code, option] of [['hi', 'Hindi'], ['en', 'English (India) (beta)'], ['hinglish', 'English (India)'], ['mr', 'Marathi (India) (beta)'], ['gu', 'Gujarati (India) (beta)'], ['ta', 'Tamil (India)'], ['te', 'Telugu (India)'], ['kn', 'Kannada (India)'], ['bn', 'Bengali (Bangladesh)'], ['ml', 'Malayalam (India)']] as const) check(captionLanguage(code)!.option.test(option), `${code} is captioned in ${option}`);
check(!captionLanguage('en')!.option.test('English (UK)') && captionLanguage('pa')!.listed === false && captionLanguage('fr') === null, 'English (UK) is not English (India); Punjabi is not in Google\'s list; an unknown language is not guessed');
console.log(`=== MEETING ASSISTANT TESTS PASSED (${passed}) ===`);
