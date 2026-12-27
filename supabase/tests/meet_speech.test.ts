/** The speech engine's rules without a model (docs/MEETING_SPEECH.md): cutting speech out of sound, what is believed, echoes, which engine a computer gets, the switch, missing periods. */
import { recommend, whisperLanguage } from '../../chrome-extension/src/speech/models.js';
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

const c = { webgpu: true, f16: true, adapter: null, memory: 8, cores: 8, chrome: true };
check(recommend(c)!.id === 'turbo-f16' && recommend({ ...c, f16: false })!.id === 'turbo' && recommend({ ...c, webgpu: false })!.id === 'swift' && recommend({ ...c, memory: 4 })!.id === 'swift' && recommend({ ...c, webgpu: false, cores: 2 }) === null, 'each computer gets the engine it can run, a weak one none');
// 27 Dec 2026, a real laptop: 23.1 seconds for the test sentence with the large engine on "intel gen-9", 4.6 with the small one
check(recommend({ ...c, adapter: 'intel gen-9' })!.id === 'swift' && recommend({ ...c, adapter: 'intel gen-11' })!.id === 'swift' && recommend({ ...c, adapter: 'intel gen-12lp' })!.id === 'turbo-f16' && recommend({ ...c, adapter: 'nvidia lovelace' })!.id === 'turbo-f16', 'old built-in graphics get the small engine');
check(recommend(c, ['turbo-f16'])!.id === 'swift' && recommend({ ...c, cores: 2 }, ['turbo-f16']) === null && recommend(c, ['swift'])!.id === 'turbo-f16', 'an engine that was too slow in its own test is not recommended again');
// the same call: "shreya" in Google Meet is "QA Business Associate" in the CRM, and was taken for a second client
const me = 'QA Business Associate';
check(voiceNames(['shreya', 'Ashok'], [me, 'shreya'], 1).join() === 'Ashok', 'one\'s own Meet name is not a client');
check(voiceNames(['shreya', 'Ashok'], [me, null], 1).length === 0, 'when it is not known who is who, one other person is "Client"');
check(voiceNames(['Ashok'], [me], 1).join() === 'Ashok' && voiceNames(['shreya', 'Ashok', 'Priya'], [me, 'shreya'], 2).join() === 'Ashok,Priya' && voiceNames([], [me], null).length === 0, 'one client by name, several stay several');
check(whisperLanguage('hinglish') === 'hi' && whisperLanguage('en') === 'en' && whisperLanguage(null) === 'hi' && whisperLanguage('en', { only: ['hi'] } as never) === 'hi', 'the language is told, never guessed');
check(speechEngineAllowed({ CRM_ENVIRONMENT: 'staging' }) && !speechEngineAllowed({ CRM_ENVIRONMENT: 'production' }) && !speechEngineAllowed({}) && !speechEngineAllowed({ CRM_ENVIRONMENT: 'staging', MEET_SPEECH_ENGINE: 'off' }), 'only the testing environment has it, and it can be switched off there');

const at = (s: number) => new Date(Date.UTC(2026, 11, 26, 5, 30, s)).toISOString();
const m = { sessionId: 's', clientName: 'Rahul', businessName: 'Galezo Dhaba', associateName: 'Bina', language: 'hi', preferredLanguage: 'hi', joinedAt: at(0), lastSeenAt: at(300), consentAt: at(1), summaryId: null, finalised: false,
  events: (['JOINED', 'PEER_JOINED', 'CONSENT', 'CAPTURE_ON'] as const).map((kind, i) => ({ kind, at: at(i) })).concat([{ kind: 'LEFT' as never, at: at(300) }]), captions: [{ id: '1', seq: 0, speaker: 'Client', self: false, text: 'हमारा बजट 20,000 रुपए है', language: 'hi', startedAt: at(5), endedAt: at(8) }] };
const engine = { method: 'SPEECH' as const, model: 'turbo', state: 'DONE' as const, mic: 'ON' as const, tab: 'ON' as const, micSpeechMs: 0, tabSpeechMs: 3000, audioMs: 3000, processedMs: 900, unclear: 0, echoes: 0, gaps: [{ from: at(100), to: at(160), reason: 'TOO_SLOW' as const }] };
const f = finishOf(m, { final: true, reason: 'LEFT_CALL', engine });
check(f.incomplete.length === 1 && f.incomplete[0].reason === 'TOO_SLOW' && JSON.stringify(f.generated).includes('could not keep up') && f.generated!.summary.includes('₹20,000'), 'a period the computer could not keep up with makes the transcript partial, and is said', f.incomplete);
check(finishOf(m, { final: true, reason: 'LEFT_CALL' }).incomplete.length === 0, 'without that it is as before');
console.log(`=== MEETING SPEECH RULES PASSED (${passed}) ===`);
