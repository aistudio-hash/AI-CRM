/** The shared Realtime channel: one channel per set of tables per tab, every listener still called, kept 30 seconds after the last listener leaves. */
import { REALTIME_KEEP_ALIVE_MS, listenToTables, setRealtimePacingForTests } from '../../src/lib/realtimeShared.js';

// controllable timers and tab visibility (the app uses setTimeout, a random 0.4-2 s delay and document.visibilityState)
let timers: (() => void)[] = [];
let hidden = false;
const visibleListeners = new Set<() => void>();
// the keep-alive timers (the app uses setTimeout); runGrace() plays "the keep-alive ran out"
let graceTimers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
setRealtimePacingForTests({
  later: (fn: () => void, ms: number) => { const t = { fn, ms, cancelled: false }; graceTimers.push(t); return () => { t.cancelled = true; }; },
  delay: () => 1000,
  setTimer: (fn: () => void) => { timers.push(fn); },
  isHidden: () => hidden,
  onVisible: (fn: () => void) => { visibleListeners.add(fn); return () => { visibleListeners.delete(fn); }; }
});
const flush = () => { const t = timers; timers = []; t.forEach(f => f()); };
const runGrace = () => { const g = graceTimers; graceTimers = []; g.forEach(t => { if (!t.cancelled) t.fn(); }); };

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const opened: { name: string; tables: string[]; handlers: (() => void)[]; subscribed: boolean }[] = [];
const removed: string[] = [];
const fake: any = {
  channel(name: string) {
    const ch = { name, tables: [] as string[], handlers: [] as (() => void)[], subscribed: false };
    opened.push(ch);
    const api: any = {
      on(_e: string, f: { table: string }, h: () => void) { ch.tables.push(f.table); ch.handlers.push(h); return api; },
      subscribe() { ch.subscribed = true; return api; },
      _ch: ch
    };
    return api;
  },
  async removeChannel(api: any) { removed.push(api._ch.name); }
};
const change = (i: number) => opened[i].handlers[0]();

let a = 0, b = 0, c = 0;
const stopA = listenToTables(['customers', 'member_invoices'], () => a++, fake);
const stopB = listenToTables(['member_invoices', 'customers'], () => b++, fake);
check(opened.length === 1 && opened[0].subscribed && opened[0].tables.join(',') === 'customers,member_invoices', 'two listeners of the same tables share one channel', opened);
const stopC = listenToTables(['work_tasks'], () => c++, fake);
check(opened.length === 2, 'other tables get their own channel');
change(0);
check(a === 0 && b === 0, 'a change is not passed on at once (tabs do not all reload at the same instant)');
flush();
check(a === 1 && b === 1 && c === 0, 'a change reaches every listener of those tables, and only them', { a, b, c });
stopA();
check(removed.length === 0, 'the channel stays open while someone still listens');
change(0); flush();
check(a === 1 && b === 2, 'a listener that left is no longer called');
stopB();
check(removed.length === 0 && graceTimers.length === 1 && graceTimers[0].ms === REALTIME_KEEP_ALIVE_MS && REALTIME_KEEP_ALIVE_MS === 30_000,
  'the last listener leaving does not close the channel at once: it is kept for 30 seconds', { removed, graceTimers: graceTimers.length });
stopB();
check(graceTimers.length === 1, 'stopping twice does nothing more');
runGrace();
check(removed.length === 1 && removed[0] === opened[0].name, 'the channel closes when nobody came back within the keep-alive');
// a burst of changes (e.g. the backlog after a database stall) makes one reload per listener, not one per change
let d = 0;
const stopD = listenToTables(['customers', 'member_invoices'], () => d++, fake);
for (let i = 0; i < 25; i++) change(2);
check(timers.length === 1, 'a burst of changes waits on one timer', timers.length);
flush();
check(d === 1, 'a burst of 25 changes reloads once', d);
// a hidden tab does not reload; it reloads once when shown again
hidden = true;
for (let i = 0; i < 5; i++) change(2);
check(timers.length === 0 && d === 1, 'a hidden tab does not reload on changes');
hidden = false;
visibleListeners.forEach(f => f());
check(timers.length === 1, 'shown again, it reloads (after the short random delay)');
flush();
check(d === 2, 'once', d);
visibleListeners.forEach(f => f()); flush();
check(d === 2, 'shown again with nothing missed: no reload');
check(opened.length === 3, 'listening again opens a fresh channel');
stopD(); stopC();
check(removed.length === 1, 'the channels of the last listeners are still open (kept for the next screen)', removed);
runGrace();
check(removed.length === 3, 'every channel is closed once the keep-alive ran out');
check(visibleListeners.size === 0, 'a closed channel stops waiting for the tab to be shown (nothing piles up as screens open and close)', visibleListeners.size);
const noop = listenToTables(['customers'], () => a++, null);
noop();
check(opened.length === 3, 'without a Supabase client nothing is opened (as before)');

// moving between screens: the next screen takes over the open channel instead of opening a new one
let e = 0;
const stopE1 = listenToTables(['field_visits'], () => e++, fake);
const opened0 = opened.length, removed0 = removed.length;
stopE1();
check(graceTimers.length === 1 && removed.length === removed0, 'a screen is left: its channel waits for the next one');
const stopE2 = listenToTables(['field_visits'], () => e++, fake);
check(opened.length === opened0 && graceTimers[0].cancelled, 'the next screen that listens to the same tables reuses the open channel (no new subscription) and cancels the countdown', { opened: opened.length, opened0 });
runGrace();
check(removed.length === removed0, 'the cancelled countdown closes nothing');
opened[opened0 - 1].handlers[0](); flush();
check(e === 1, 'and the reused channel still delivers changes to the new listener', e);
stopE2();
// two quick moves in a row start only one countdown
const stopE3 = listenToTables(['field_visits'], () => e++, fake);
stopE3();
const stopE4 = listenToTables(['field_visits'], () => e++, fake);
stopE4();
check(graceTimers.filter(t => !t.cancelled).length === 1, 'quick moves never leave more than one countdown running', graceTimers);
runGrace();
check(removed.length === removed0 + 1 && opened.length === opened0, 'when nobody comes back, it closes once');
const stopE5 = listenToTables(['field_visits'], () => e++, fake);
check(opened.length === opened0 + 1, 'and listening after that opens a fresh channel');
stopE5(); runGrace();
check(removed.length === removed0 + 2, 'which is closed in turn');
console.log(`=== ${passed} SHARED REALTIME CHECKS PASSED ===`);
