import { CRM_URL, get, put, type Auth, type Message } from './shared';

/** In the CRM's own pages: the signed-in Business Associate's page gives this browser its key, once. Nothing of the page is read. */
declare const __VERSION__: string;
if (location.origin === CRM_URL && window.top === window) {
  const say = async () => { const a = await get<Auth>('auth'); window.postMessage({ source: 'amuwa-meeting-assistant', type: 'HELLO', version: __VERSION__, profileId: a?.profileId ?? null, expiresAt: a?.expiresAt ?? null }, CRM_URL); };
  const tell = (m: Message) => void chrome.runtime.sendMessage(m).catch(() => undefined);
  window.addEventListener('message', e => {
    if (e.source !== window || e.origin !== CRM_URL || e.data?.source !== 'amuwa-crm') return;
    const d = e.data as { type: string; auth?: Auth };
    if (d.type === 'WHO') void say();
    if (d.type === 'JOIN') tell({ type: 'HELLO' });
    if (d.type === 'KEY' && /^crmma_[A-Za-z0-9_-]{43}$/.test(d.auth?.key ?? '')) void put('auth', { key: d.auth!.key, profileId: String(d.auth!.profileId), name: String(d.auth!.name), expiresAt: String(d.auth!.expiresAt) } satisfies Auth).then(() => { tell({ type: 'PAIRED' }); return say(); });
    if (d.type === 'DISCONNECTED') void chrome.storage.local.remove(['auth', 'appointments']).then(say);
  });
  void say();
}
