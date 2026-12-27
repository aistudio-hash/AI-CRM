import type { CaptionLine } from '../../shared/meetAssistant/captions';
import type { MeetEventKind } from '../../shared/meetAssistant/timeline';
import type { MeetAppointment } from '../../shared/contracts';
import type { SpeechPack } from '../../shared/meetAssistant/packs';

declare const __CRM_URL__: string;
declare const __ENVIRONMENT__: string;
export const CRM_URL = __CRM_URL__;
export const ENVIRONMENT = __ENVIRONMENT__;

/**
 * What is kept in chrome.storage.local. The Meet page writes what it saw, the background sends it and deletes it once the CRM has confirmed it. Every caption and
 * event has a key of its own, so the two never overwrite each other's work, and nothing is lost when Chrome puts the background to sleep:
 *   auth                 the CRM key of this browser          appointments   the person's demos and their Meet codes, and the CRM's list of language packs
 *   run|<demo>           the meeting as the Meet page sees it (written by the page)      sent|<demo>   how far it reached the CRM (written by the background)
 *   ev|<demo>|<id>  cap|<demo>|<id>   waiting to be sent                                 end|<demo>    the meeting is over       cmd    a button of the popup
 *   engine               the microphone, this computer, what was chosen                  packs         the state of each language pack (written by the background)
 */
export type Capture = 'NOT_STARTED' | 'CAPTURING' | 'PAUSED' | 'STOPPED';
export interface Auth { key: string; profileId: string; name: string; expiresAt: string }
export interface Appointments { at: number; reconnectMinutes: number; /** the CRM allows the speech engine (a switch of the testing environment) */ speech?: boolean; /** the CRM's list of language packs, read with readCatalogue */ packs?: unknown; demos: MeetAppointment[] }
export interface Run {
  demoId: string; code: string; clientName: string | null; businessName: string | null; startsAt: string; inCall: boolean; joinedAt: string | null; /** seconds in the meeting before the present stay */ before: number; aliveAt: number;
  capture: Capture; consentAt: string | null; language: string | null; /** a second language of this meeting */ also?: string | null; /** seconds transcribed before the present stretch, and when that began */ heard: number; heardSince: string | null; note: string | null; clientHere: boolean; seq: number; captions: number;
  tabId: number | null;
  /** the person's own name in Google Meet, seen while nobody else was there */ ownName?: string | null;
}
export interface Sent { sessionId: string | null; state: 'SAVED' | 'WAITING' | 'FAILED'; error: string | null; done: boolean; summaryStatus: string | null; at: number; awayAt: number | null; engineAt?: number }
export interface StoredEvent { id: string; kind: MeetEventKind; at: string; data?: Record<string, string | number | boolean | null> }
export type StoredCaption = CaptionLine;
export interface End { final: boolean; reason: 'LEFT_CALL' | 'MEETING_ENDED' | 'TAB_CLOSED' | 'STOPPED'; at: number }
export interface Command { demoId: string; action: 'START' | 'PAUSE' | 'RESUME' | 'STOP' | 'WITHDRAW' | 'LANGUAGE'; language?: string; also?: string | null; at: number }
export type Message = { type: 'REFRESH' | 'HELLO' | 'POKE' | 'RETRY' | 'PAIRED' | 'OWNER' | 'RETRY_SPEECH' | 'PACK_GET' | 'PACK_REMOVE' | 'PACK_CHECK'; demoId?: string; id?: string };

// ---- the speech engine (docs/MEETING_SPEECH.md)
/** The language's packs that are on this computer, best first: what the engine page works with. */
export type Routes = Record<string, SpeechPack[]>;
export interface PackState { status: 'NONE' | 'DOWNLOADING' | 'PREPARING' | 'READY' | 'FAILED'; percent: number; error: string | null; /** the engine's own test on this computer */ testMs: number | null; at: number }
export type Packs = Record<string, PackState>;
/** Of this computer. `status` and `model` were the only engine before 1.2.0 and are read once, for the update. */
export interface EngineSetup { mic: boolean; computer?: import('../../shared/meetAssistant/packs').Computer | null; /** engines that were too slow here */ slow?: string[]; /** the engine chosen for a language */ choice?: Record<string, string>; /** prepare the languages of coming demos (default: yes) */ auto?: boolean; status?: string; model?: string | null; testMs?: number | null; at: number }
export interface EngineGap { from: string; to: string; reason: 'TOO_SLOW' | 'ENGINE_FAILED' | 'AUDIO_LOST' }
export type DiagnosticCode = 'MIC_UNAVAILABLE' | 'CLIENT_UNAVAILABLE' | 'NO_SPEECH' | 'DELAYED' | 'INTERRUPTED' | 'RECOVERED' | 'LANGUAGE_MISSING' | 'OTHER_LANGUAGE';
export interface Diagnostic { at: string; code: DiagnosticCode; detail?: string }
/** What is known of the transcription itself: kept as eng|<demo> and sent to the CRM. Never a word of what was said. */
export interface EngineState {
  method: 'SPEECH'; /** the pack used last */ model: string; packs: string[]; state: 'LOADING' | 'LISTENING' | 'BEHIND' | 'FINISHING' | 'DONE'; mic: 'ON' | 'NOT_ALLOWED' | 'UNAVAILABLE'; tab: 'ON' | 'LOST'; warning: string | null; waitingSeconds: number; captured: number;
  micSpeechMs: number; tabSpeechMs: number; processedMs: number; audioMs: number; unclear: number; /** sentences the engine was not sure of */ unsure: number; echoes: number; /** parts waiting for "Retry recognition" */ failed: number;
  /** another language that was heard three times in a row: only a question to the person */ maybe: string | null; diagnostics: Diagnostic[]; gaps: EngineGap[]; at: number;
}
export interface SpeechControl { capture: Capture; /** null: Google Meet does not show whether the microphone is muted, and it is then not listened to */ muted: boolean | null; language: string | null; also: string | null; others: string[] }
export interface SpeechStart { to: 'offscreen'; type: 'START'; demoId: string; streamId: string; routes: Routes; language: string | null; also: string | null; seq: number; captured: number; engine: EngineState | null }
export interface LiveView { attached: boolean; engine: EngineState | null; mic: number; tab: number; micSpeech: boolean; tabSpeech: boolean; muted: boolean | null; preview: { self: boolean; text: string }[]; count: number }

export const get = async <T>(key: string): Promise<T | undefined> => (await chrome.storage.local.get(key))[key] as T | undefined;
export const put = (key: string, value: unknown) => chrome.storage.local.set({ [key]: value });
export const duration = (seconds: number) => { const s = Math.max(0, Math.round(seconds)), p = (n: number) => String(n).padStart(2, '0'); return `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
export const elapsed = (r: Run, now = Date.now()) => r.before + (r.inCall && r.joinedAt ? (now - Date.parse(r.joinedAt)) / 1000 : 0);
export const transcribed = (r: Run, now = Date.now()) => r.heard + (r.heardSince ? (now - Date.parse(r.heardSince)) / 1000 : 0);
export const CAPTURE_TEXT: Record<Capture, string> = { NOT_STARTED: 'Not started', CAPTURING: 'Transcribing', PAUSED: 'Paused', STOPPED: 'Stopped' };
