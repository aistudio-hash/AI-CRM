// Guard: a screen that only needs "reload when this table changes" must use listenToTables (src/lib/realtimeShared.ts): one shared channel per tab,
// kept 30 seconds when the user moves between screens. A channel of its own costs the database a subscription of its own (and, left to the screen, a new
// one on every visit). Only the places below keep a channel of their own, each for a reason a shared "any change" listener cannot give.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

let passed = 0;
const check = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
  console.log('ok -', name);
};
const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});
const ALLOWED: Record<string, string> = {
  'src/lib/realtimeShared.ts': 'the shared channel itself',
  'src/lib/chat/useChatThread.ts': 'one open conversation: row filters on conversation_id and per-event payloads',
  'src/lib/chat/useChatLive.ts': 'the chat list: a filter on the signed-in member',
  'src/services/teamMemberStore.ts': 'the member workspace: row filters per member',
  'src/context/LeadStoreContext.tsx': 'the lead store: row filters per owner and payload handling',
  'src/context/NotificationContext.tsx': 'the notification bell: a filter on the recipient and payloads',
  'src/client/hooks.ts': 'the client dashboard: its own client notifications feed'
};
const users = walk('src').filter(f => readFileSync(f, 'utf8').includes('postgres_changes')).map(f => f.split(path.sep).join('/'));
const stray = users.filter(f => !(f in ALLOWED));
check(stray.length === 0, 'no screen opens a Realtime channel of its own for a plain table (use listenToTables)', stray);
check(Object.keys(ALLOWED).every(f => users.includes(f)), 'every allowed exception still needs its own channel (remove it from the list when it moves to listenToTables)', Object.keys(ALLOWED).filter(f => !users.includes(f)));
for (const f of ['src/hooks/usePendingApprovalsCount.ts', 'src/components/employees/EmployeeRequestsPanel.tsx', 'src/components/departments/hr/HRDepartmentPanel.tsx', 'src/services/fieldVisitStore.ts']) {
  check(readFileSync(f, 'utf8').includes('listenToTables('), `${path.basename(f)} listens through the shared channel`);
}
// the two approvals listeners share one channel (same table set)
const sets = ['src/hooks/usePendingApprovalsCount.ts', 'src/components/employees/EmployeeRequestsPanel.tsx'].map(f => /listenToTables\((\[[^\]]*\])/.exec(readFileSync(f, 'utf8'))?.[1]);
check(sets[0] === sets[1] && sets[0] === "['approval_requests']", 'the approvals badge and the requests screen listen to the same table set, so they share one subscription', sets);
console.log(`=== ${passed} REALTIME CHANNEL GUARD CHECKS PASSED ===`);
