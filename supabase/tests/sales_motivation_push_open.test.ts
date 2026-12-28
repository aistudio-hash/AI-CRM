/**
 * A tapped Sales Motivation push opens the Notification Center (stage 6): public/sw.js gives every push whose tag is "sm-<event id>" the address
 * /?open=notifications and, when the CRM is open, posts "open-notification-center"; the app reads the address or the message
 * (src/components/notifications/notificationCenterEvents.ts). Run with the service worker in a sandbox and a stand-in for the browser window.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const fake = new EventTarget() as any;
fake.location = { search: '' };
(globalThis as any).window = fake;
const events = await import('../../src/components/notifications/notificationCenterEvents.js');
const opens: Event[] = [];
fake.addEventListener(events.OPEN_NOTIFICATION_CENTER_EVENT, (e: Event) => opens.push(e));

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

// ---- the address and the message
check(events.notificationCenterRequested('?open=notifications') === true, 'the CRM opened from the push (/?open=notifications) asks for the Notification Center');
check(events.notificationCenterRequested('') === false && events.notificationCenterRequested('?open=attendance') === false && events.notificationCenterRequested('?open=notice&id=x') === false,
  'no other address asks for it');
check(events.handleNotificationCenterWorkerMessage({ type: 'open-notification-center' }) === true && opens.length === 1, 'a tapped push while the CRM is open opens it', opens.length);
check(events.handleNotificationCenterWorkerMessage({ type: 'open-attendance' }) === false && events.handleNotificationCenterWorkerMessage(null) === false && opens.length === 1,
  'other messages are left to their own listeners');

// ---- public/sw.js in a sandbox
type Handler = (e: any) => void;
const handlers: Record<string, Handler> = {};
const posted: any[] = [];
const opened: string[] = [];
const shown: any[] = [];
let windows: any[] = [];
const self: any = {
  location: { origin: 'https://crm.example.com' },
  addEventListener: (type: string, fn: Handler) => { handlers[type] = fn; },
  skipWaiting: () => undefined,
  registration: { showNotification: async (title: string, opts: any) => { shown.push({ title, ...opts }); } },
  clients: { claim: async () => undefined, matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url); } }
};
vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, URL, fetch: async () => undefined, console });
const push = async (payload: Record<string, unknown>) => {
  let wait: Promise<unknown> = Promise.resolve();
  handlers.push({ data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
};
const tap = async (url: string) => {
  let wait: Promise<unknown> = Promise.resolve();
  handlers.notificationclick({ notification: { close: () => undefined, data: { url } }, waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
};

await push({ title: 'Your day so far', body: 'You are 6 calls away', tag: 'sm-1234', url: '/' });
check(shown.at(-1)?.data?.url === '/?open=notifications' && shown.at(-1)?.tag === 'sm-1234', 'a Sales Motivation push (tag sm-...) is shown with the Notification Center address, whatever address it carried', shown.at(-1));
await push({ title: 'Your day so far', body: 'x', tag: 'sm-1234' });
check(shown.at(-1)?.data?.url === '/?open=notifications', 'and with no address at all');
await push({ title: 'Attendance', body: 'x', tag: 'att-1', url: '/?open=attendance' });
check(shown.at(-1)?.data?.url === '/?open=attendance', 'an attendance push keeps its own address');
await push({ title: 'Meeting', body: 'x', tag: 'mtg-sm-1', url: '/?open=meeting&id=1' });
check(shown.at(-1)?.data?.url === '/?open=meeting&id=1', 'a tag that only contains "sm-" later on is not a motivation push');
await push({ title: 'Chat', body: 'x' });
check(shown.at(-1)?.data?.url === '/?open=attendance' && shown.at(-1)?.tag === 'amuwa-crm', 'a push with no tag and no address behaves as before');

windows = [{ url: 'https://crm.example.com/telecaller/dashboard/u1', focus: async () => undefined, postMessage: (m: unknown) => posted.push(m) }];
await tap(shown[0].data.url);
check(posted.length === 1 && posted[0].type === 'open-notification-center', 'tapped with the CRM open: the open window is told to show the Notification Center', posted);
windows = [];
await tap(shown[0].data.url);
check(opened.at(-1) === 'https://crm.example.com/?open=notifications', 'tapped with the CRM closed: it opens the CRM on that address', opened);
windows = [{ url: 'https://crm.example.com/', focus: async () => undefined, postMessage: (m: unknown) => posted.push(m) }];
await tap('/?open=attendance&view=today');
check(posted.at(-1)?.type === 'open-attendance' && posted.at(-1)?.view === 'today', 'other taps open as before (attendance)');
await tap('/?open=sales-report&kind=WEEK&from=2026-12-21');
check(posted.at(-1)?.type === 'open-sales-report' && posted.at(-1)?.kind === 'WEEK' && posted.at(-1)?.from === '2026-12-21', 'the Sales performance report for HR opens its week (20270702000100)', posted.at(-1));
console.log(`=== SALES MOTIVATION PUSH OPEN TESTS PASSED (${passed}) ===`);
