/** The speech engine's rules without a model (docs/MEETING_SPEECH.md): cutting speech out of sound, what is believed, echoes, which engine a language and a computer get, the list of language packs, the letters of a language, the switch, missing periods. */
import { CATALOGUE, enginesFor, readCatalogue, runs, type Computer } from '../../shared/meetAssistant/packs.js';
import { languageLabel, MEETING_LANGUAGES, scriptOf } from '../../shared/meetAssistant/languages.js';
import { summarises } from '../../shared/meetingSummary/index.js';
import { decode, readTokens } from '../../chrome-extension/src/speech/ctc.js';
import { voiceNames } from '../../chrome-extension/src/meetDom.js';
import { FRAME, RATE, Segmenter, type Piece } from '../../chrome-extension/src/speech/segmenter.js';
import { believable, isEcho, withoutOverlap } from '../../chrome-extension/src/speech/text.js';
import { finishOf, speechEngineAllowed } from '../../server/services/MeetAssistantService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); }
const step = (FRAME / RATE) * 1000;
/** parts: [milliseconds, is it speech?] */
function cut(parts: [number, boolean][], flush = true): Piece[] {
  const s = new Segmenter(), out: Piece[] = []; let t = 1_000_000;
  for (const [ms, speech] of parts) for (let i = 0; i < ms / step; i++) { t += step; const p = s.push(new Float32Array(FRAME).fill(speech ? 0.5 : 0), speech ? 0.9 : 0.05, t); if (p) out.push(p); }
  const last = flush ? s.flush(t) : null; if (last) out.push(last);
  return out;
}
check(cut([[60_000, false]]).length === 0, 'silence gives nothing to the recogniser');
check(cut([[2000, false], [120, true], [3000, false]]).length === 0, 'a click or a cough does not either');
const two = cut([[1000, false], [2000, true], [1500, false], [3000, true], [2000, false]]);
check(two.length === 2 && Math.abs(two[0].speechMs - 2000) < 100 && two[0].startedAt < 1_001_000 && two[0].startedAt > 1_000_500 && !two[0].cut, 'two sentences are two pieces, each with a little before it', two.map(p => [p.startedAt, p.speechMs]));
check(cut([[2000, true], [400, false], [2000, true], [2000, false]]).length === 1, 'a short breath does not cut a sentence');
const long = cut([[40_000, true], [2000, false]]);
check(long.length === 3 && long[0].cut && long.every(p => p.audio.length / RATE <= 16.1) && long[1].startedAt < long[0].endedAt, 'a long speech is cut into pieces that overlap', long.map(p => p.audio.length / RATE));
check(cut([[3000, true]]).length === 1 && cut([[3000, true]], false).length === 0, 'the last words are not lost at the end');

check(believable('हमारा बजट 20,000 रुपए है।', 3000) === 'हमारा बजट 20,000 रुपए है।' && believable(' The price is 25,000 rupees. ', 2500) === 'The price is 25,000 rupees.', 'what was said stays exactly as it was heard');
check(!believable('Thank you for watching!', 1000) && !believable('सब्सक्राइब करें', 800) && !believable('[Music]', 800) && !believable('', 500), 'the last lines of subtitles are not believed');
check(believable('Thank you.', 700) === 'Thank you.' && believable('Yes yes yes', 900) === 'Yes yes yes', 'a real thank you is');
check(!believable('झाल, '.repeat(20), 9000) && !believable('one two three four five six seven eight nine ten eleven twelve', 700), 'neither a loop nor more words than can be spoken');
check(withoutOverlap('we need a website for our shop', 'for our shop and the budget is 20,000') === 'and the budget is 20,000' && withoutOverlap('our budget is twen', 'budget is twenty thousand') === 'twenty thousand' && withoutOverlap('Yes, please.', 'Send it tomorrow.') === 'Send it tomorrow.', 'the words of an overlap are written once');
const h = (text: string, a: number, b: number, self = true) => ({ self, text, startedAt: a, endedAt: b });
check(isEcho(h('our budget is 20,000 rupees', 1100, 3200), [h('Our budget is 20,000 rupees.', 1000, 3000, false)]), 'the client from the loudspeaker is not the Business Associate');
check(!isEcho(h('our budget is 20,000 rupees', 9000, 11_000), [h('Our budget is 20,000 rupees.', 1000, 3000, false)]) && !isEcho(h('okay I will send the quotation', 1500, 3200), [h('Our budget is 20,000 rupees.', 1000, 3000, false)]), 'repeating it later, or speaking at the same time, is');

// ---- which engine a language gets on a computer
const c: Computer = { webgpu: true, f16: true, adapter: null, memory: 8, cores: 8, chrome: true }, P = CATALOGUE.packs;
const best = (l: string | null, x: Partial<Computer> = {}, more: { slow?: string[]; choice?: Record<string, string> } = {}) => enginesFor(l, P, { computer: { ...c, ...x }, ...more })[0]?.id;
check(best('hinglish') === 'turbo-f16' && best('hi', { f16: false }) === 'turbo' && best('hinglish', { webgpu: false }) === 'swift' && best(null, { memory: 4 }) === 'swift' && best('en', { webgpu: false, cores: 1 }) === undefined, 'Hindi, Hinglish and English: the engine of version 1.1.1 for this computer, a weak one none');
// 27 Dec 2026, a real laptop: 23.1 seconds for the test sentence with the large engine on "intel gen-9", 4.6 with the small one
check(best('hinglish', { adapter: 'intel gen-9' }) === 'swift' && best('hi', { adapter: 'intel gen-11' }) === 'swift' && best('hi', { adapter: 'intel gen-12lp' }) === 'turbo-f16' && best('hi', { adapter: 'nvidia lovelace' }) === 'turbo-f16', 'old built-in graphics get the small engine');
check(best('hi', {}, { slow: ['turbo-f16'] }) === 'swift' && best('hi', {}, { slow: ['swift'] }) === 'turbo-f16', 'an engine that was too slow in its own test is not recommended again');
check(['mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'bn', 'ur', 'or', 'as'].every(l => best(l) === `shruti-${l}`), 'every other language gets the engine made for it');
check(enginesFor('gu', P, { computer: { ...c, adapter: 'intel gen-9' } }).map(p => p.id).join() === 'shruti-gu,omni,turbo-f16', 'and behind it the one for all languages, the large one last on weak graphics', enginesFor('gu', P, { computer: c }).map(p => p.id));
check(best('gu', {}, { choice: { gu: 'omni' } }) === 'omni' && best('mr', {}, { choice: { gu: 'omni' } }) === 'shruti-mr', 'what the person chose for a language comes first, for that language only');
check(!runs(P.find(p => p.id === 'omni')!, { ...c, memory: 4 }) && runs(P.find(p => p.id === 'shruti-ta')!, { ...c, memory: 4, cores: 2 }) && !runs(P.find(p => p.id === 'swift')!, { ...c, chrome: false }), 'a large engine needs 8 GB, a small one 4');

// ---- the list of language packs
const codes = new Set(MEETING_LANGUAGES.map(l => l.code)), main = MEETING_LANGUAGES.filter(l => l.main);
check(new Set(P.map(p => p.id)).size === P.length && P.every(p => p.languages.every(l => codes.has(l))) && main.every(l => P.some(p => p.languages.includes(l.code))), 'every language on the short list has an engine, no engine names an unknown language');
check(P.every(p => p.licence && p.author && p.megabytes > 0 && (p.kind === 'whisper' || p.files.every(f => /^[0-9a-f]{64}$/.test(f.sha256)))) && P.filter(p => p.evidence === 'REAL_CALL').map(p => p.id).join() === 'swift', 'licence, author and size are there; only what was used in a real call says so');
check(main.every(l => summarises(l.code)) && !summarises('sat') && !summarises('fr'), 'the CRM summarises every language of the short list');
const added = { ...P.find(p => p.id === 'shruti-ta')!, id: 'shruti-ta-2', label: 'Shruti Tamil 2' }, list = (packs: unknown[], version = CATALOGUE.version + 1) => readCatalogue(JSON.parse(JSON.stringify({ version, packs })));
check(readCatalogue(JSON.parse(JSON.stringify(CATALOGUE))) === CATALOGUE && readCatalogue(undefined) === CATALOGUE && readCatalogue({ version: 9 }) === CATALOGUE && list([added], 0) === CATALOGUE && list([]) === CATALOGUE, 'an older, equal, empty or broken list of the CRM changes nothing');
check(list([...P, added]).packs.length === P.length + 1 && list([...P, added]).packs.at(-1)!.label === 'Shruti Tamil 2', 'a new language pack comes with the CRM\'s newer list, without a new extension');
const bad = (x: object) => list([P[0], { ...added, ...x }]).packs.length === 1;
check(bad({ repo: 'https://evil.example/x' }) && bad({ repo: '../x/y' }) && bad({ repo: 'a/..' }) && bad({ files: [] }) && bad({ files: [{ name: '../../a.js', sha256: 'a'.repeat(64) }] }) && bad({ files: [{ name: 'a.cact', sha256: 'x' }] }) && bad({ kind: 'script' }) && bad({ id: 'A b' }) && bad({ megabytes: 99_999 }), 'but never another host, another path, a file without a checksum or another kind of engine');

// ---- the engine for all languages: from letters to a text
const T = readTokens(['<s> 0', '<pad> 1', '</s> 2', '<unk> 3', '| 4', 'न 5', 'म 6', 'ن 7', 'a 8', '2 9', 'த 10'].join('\n'));
const frames = (f: number[][]) => decode(Float32Array.from(f.flat()), f.length, 11, T, 'hi'), on = (i: number, second?: number) => Array.from({ length: 11 }, (_, k) => (k === i ? 0 : k === second ? -0.2 : -9));
check(frames([on(5), on(5), on(0), on(5), on(6), on(4), on(5)]).text === 'ननम न', 'a letter held is one letter, after a pause it is two; words are parted');
check(frames([on(9, 5), on(8, 6), on(10, 5)]).text === 'नमन' && decode(Float32Array.from(on(8)), 1, 11, T, 'en').text === 'a', 'no digit, no English and no Tamil letter in a Hindi sentence; English in its own letters');
const drift = frames([on(7, 5), on(7, 6), on(7, 5), on(7, 6), on(7, 5), on(7, 6), on(7, 5), on(7, 6), on(7, 5), on(7, 6), on(7, 5), on(7, 6)].flatMap(x => [x, on(0)]));
check(/^[नम]+$/.test(drift.text) && drift.heardScript === 'ARABIC' && drift.confidence! < 0.6 && frames([on(5)]).confidence! > 0.95, 'Hindi stays in Hindi letters; which letters it would have written, and how sure it was, is known', drift);
check(frames([on(0), on(0)]).text === '' && frames([on(0)]).confidence === null, 'silence is no text');
check(scriptOf('अभी हमको बताइए') === 'DEVANAGARI' && scriptOf('ஆம்') === null && scriptOf('எங்களுக்கு website') === 'TAMIL' && languageLabel('or') === 'Odia' && languageLabel(null) === 'Not set', 'the letters of a text are recognised, when there are enough of them');
// the same call: "shreya" in Google Meet is "QA Business Associate" in the CRM, and was taken for a second client
const me = 'QA Business Associate';
check(voiceNames(['shreya', 'Ashok'], [me, 'shreya'], 1).join() === 'Ashok', 'one\'s own Meet name is not a client');
check(voiceNames(['shreya', 'Ashok'], [me, null], 1).length === 0, 'when it is not known who is who, one other person is "Client"');
check(voiceNames(['Ashok'], [me], 1).join() === 'Ashok' && voiceNames(['shreya', 'Ashok', 'Priya'], [me, 'shreya'], 2).join() === 'Ashok,Priya' && voiceNames([], [me], null).length === 0, 'one client by name, several stay several');
check(speechEngineAllowed({ CRM_ENVIRONMENT: 'staging' }) && !speechEngineAllowed({ CRM_ENVIRONMENT: 'production' }) && !speechEngineAllowed({}) && !speechEngineAllowed({ CRM_ENVIRONMENT: 'staging', MEET_SPEECH_ENGINE: 'off' }), 'only the testing environment has it, and it can be switched off there');

const at = (s: number) => new Date(Date.UTC(2026, 11, 26, 5, 30, s)).toISOString();
const m = { sessionId: 's', clientName: 'Rahul', businessName: 'Galezo Dhaba', associateName: 'Bina', language: 'hi', preferredLanguage: 'hi', joinedAt: at(0), lastSeenAt: at(300), consentAt: at(1), summaryId: null, finalised: false,
  events: (['JOINED', 'PEER_JOINED', 'CONSENT', 'CAPTURE_ON'] as const).map((kind, i) => ({ kind, at: at(i) })).concat([{ kind: 'LEFT' as never, at: at(300) }]), captions: [{ id: '1', seq: 0, speaker: 'Client', self: false, text: 'हमारा बजट 20,000 रुपए है', language: 'hi', startedAt: at(5), endedAt: at(8) }] };
const engine = { method: 'SPEECH' as const, model: 'turbo', state: 'DONE' as const, mic: 'ON' as const, tab: 'ON' as const, micSpeechMs: 0, tabSpeechMs: 3000, audioMs: 3000, processedMs: 900, unclear: 0, echoes: 0, gaps: [{ from: at(100), to: at(160), reason: 'TOO_SLOW' as const }] };
const f = finishOf(m, { final: true, reason: 'LEFT_CALL', engine });
check(f.incomplete.length === 1 && f.incomplete[0].reason === 'TOO_SLOW' && JSON.stringify(f.generated).includes('audio processing was too far behind') && f.generated!.summary.includes('₹20,000'), 'a period the computer could not keep up with makes the transcript partial, and is said', f.incomplete);
check(finishOf(m, { final: true, reason: 'LEFT_CALL' }).incomplete.length === 0, 'without that it is as before');
console.log(`=== MEETING SPEECH RULES PASSED (${passed}) ===`);
