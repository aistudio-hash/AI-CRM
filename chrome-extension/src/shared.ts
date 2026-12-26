import type { CaptionLine } from '../../shared/meetAssistant/captions';
import type { MeetEventKind } from '../../shared/meetAssistant/timeline';
import type { MeetAppointment } from '../../shared/contracts';

declare const __CRM_URL__: string;
declare const __ENVIRONMENT__: string;
export const CRM_URL = __CRM_URL__;
export const ENVIRONMENT = __ENVIRONMENT__;

/**
 * What is kept in chrome.storage.local. The Meet page writes what it saw, the background sends it and deletes it once the CRM has confirmed it. Every caption and
 * event has a key of its own, so the two never overwrite each other's work, and nothing is lost when Chrome puts the background to sleep:
 *   auth                 the CRM key of this browser          appointments   the person's demos and their Meet codes
 *   run|<demo>           the meeting as the Meet page sees it (written by the page)      sent|<demo>   how far it reached the CRM (written by the background)
 *   ev|<demo>|<id>  cap|<demo>|<id>   waiting to be sent                                 end|<demo>    the meeting is over       cmd    a button of the popup
 */
export type Capture = 'NOT_STARTED' | 'CAPTURING' | 'PAUSED' | 'STOPPED';
export interface Auth { key: string; profileId: string; name: string; expiresAt: string }
export interface Appointments { at: number; reconnectMinutes: number; demos: MeetAppointment[] }
export interface Run {
  demoId: string; code: string; clientName: string | null; businessName: string | null; startsAt: string; inCall: boolean; joinedAt: string | null; /** seconds in the meeting before the present stay */ before: number; aliveAt: number;
  capture: Capture; captionsOn: boolean; consentAt: string | null; language: string | null; note: string | null; clientHere: boolean; seq: number; captions: number;
}
export interface Sent { sessionId: string | null; state: 'SAVED' | 'WAITING' | 'FAILED'; error: string | null; done: boolean; summaryStatus: string | null; at: number; awayAt: number | null }
export interface StoredEvent { id: string; kind: MeetEventKind; at: string; data?: Record<string, string | number | boolean | null> }
export type StoredCaption = CaptionLine;
export interface End { final: boolean; reason: 'LEFT_CALL' | 'MEETING_ENDED' | 'TAB_CLOSED' | 'STOPPED'; at: number }
export interface Command { demoId: string; action: 'START' | 'PAUSE' | 'RESUME' | 'STOP' | 'WITHDRAW' | 'LANGUAGE'; language?: string; at: number }
export type Message = { type: 'REFRESH' | 'HELLO' | 'POKE' | 'RETRY' | 'PAIRED' | 'OWNER'; demoId?: string };

export const get = async <T>(key: string): Promise<T | undefined> => (await chrome.storage.local.get(key))[key] as T | undefined;
export const put = (key: string, value: unknown) => chrome.storage.local.set({ [key]: value });
export const duration = (seconds: number) => { const s = Math.max(0, Math.round(seconds)), p = (n: number) => String(n).padStart(2, '0'); return `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
export const elapsed = (r: Run, now = Date.now()) => r.before + (r.inCall && r.joinedAt ? (now - Date.parse(r.joinedAt)) / 1000 : 0);
export const CAPTURE_TEXT: Record<Capture, string> = { NOT_STARTED: 'Not started', CAPTURING: 'Transcribing', PAUSED: 'Paused', STOPPED: 'Stopped' };
