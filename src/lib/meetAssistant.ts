import { useEffect, useState } from 'react';
import { errorMessage } from './api/client';
import { meetAssistantApi } from './api/meetAssistant';

/**
 * The CRM page's side of the Chrome extension "Amuwa Meeting Assistant" (docs/MEETING_ASSISTANT.md). The extension says hello in this window; when it is not connected
 * as the signed-in Business Associate, the page asks the CRM for a key and hands it over, so nobody signs in twice. The key reaches the person's own demos only.
 */
export interface AssistantState { installed: boolean; connected: boolean; version: string | null; error: string | null }
const RENEW_DAYS = 14;
let state: AssistantState = { installed: false, connected: false, version: null, error: null };
const listeners = new Set<(s: AssistantState) => void>();
const set = (p: Partial<AssistantState>) => { state = { ...state, ...p }; listeners.forEach(f => f(state)); };
const say = (type: string, more: object = {}) => window.postMessage({ source: 'amuwa-crm', type, ...more }, window.location.origin);
/** Pressed "Disconnect" in this tab: not connected again behind the person's back. */
let pausedFor: string | null = null;

/** Once, in the Business Associate's dashboard. */
export function useMeetAssistantConnection(profileId: string | null): void {
  useEffect(() => {
    if (!profileId) return;
    let connecting = false, live = true;
    const connect = async () => {
      if (connecting || pausedFor === profileId) return;
      connecting = true;
      try { const auth = await meetAssistantApi.connect(); if (live) { set({ error: null }); say('KEY', { auth }); } } catch (e) { if (live) set({ connected: false, error: errorMessage(e) }); } finally { connecting = false; }
    };
    const heard = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.source !== 'amuwa-meeting-assistant' || e.data.type !== 'HELLO') return;
      const mine = e.data.profileId === profileId, soon = !e.data.expiresAt || Date.parse(e.data.expiresAt) < Date.now() + RENEW_DAYS * 86_400_000;
      set({ installed: true, connected: mine, version: String(e.data.version ?? '') || null });
      if (!mine || soon) void connect();
    };
    window.addEventListener('message', heard);
    say('WHO');
    return () => { live = false; window.removeEventListener('message', heard); };
  }, [profileId]);
}
export function useMeetAssistant(): AssistantState {
  const [s, setS] = useState(state);
  useEffect(() => { listeners.add(setS); setS(state); return () => { listeners.delete(setS); }; }, []);
  return s;
}
export async function disconnectMeetAssistant(profileId: string): Promise<void> { await meetAssistantApi.disconnect(); pausedFor = profileId; say('DISCONNECTED'); set({ connected: false }); }
export function reconnectMeetAssistant(): void { pausedFor = null; say('WHO'); }

/** "Join Google Meet" was pressed: the CRM notes which demo is meant, and the extension reads its list again. Never in the way of the link. */
export function meetJoinPressed(demoId: string | null | undefined): void {
  if (!demoId || !state.installed) return;
  meetAssistantApi.join(demoId).then(() => say('JOIN'), () => say('JOIN'));
}
