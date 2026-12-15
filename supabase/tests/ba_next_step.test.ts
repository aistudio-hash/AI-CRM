// Unit test of the Next step on Sales pipeline › My clients (src/components/business-associate/nextStep.ts): one clear action per client.
import type { BaContactRow } from '../../shared/contracts';
import { nextStep } from '../../src/components/business-associate/nextStep';

let passed = 0;
const check = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++; console.log('ok -', name);
};
const now = new Date('2026-12-14T10:00:00+05:30');
const base: BaContactRow = {
  id: 'c', leadId: 'l', name: 'Ravi', company: 'Ravi Sweets', phone: null, email: null, leadSource: null, telecaller: null, telecallerId: null,
  assignedAt: '2026-12-10T10:00:00Z', businessAssociate: null, assignedTo: 'b', stage: 'NEW', stageChangedAt: '2026-12-10T10:00:00Z',
  nextFollowUp: null, quotation: null, nextDemo: null, scope: null
};
const row = (o: Partial<BaContactRow>) => ({ ...base, ...o });
const label = (o: Partial<BaContactRow>) => nextStep(row(o), now)?.label ?? null;
const demo = (startsAt: string) => ({ id: 'd', startsAt, status: 'SCHEDULED' as const });

check(label({}) === 'Call the client', 'a new client nobody has called: Call the client');
check(label({ lastContactedAt: '2026-12-11T10:00:00Z' }) === 'Do research', 'called but not researched: Do research');
check(label({ lastContactedAt: '2026-12-11T10:00:00Z', researchedAt: '2026-12-12T10:00:00Z' }) === 'Schedule demo', 'called and researched, no demo: Schedule demo');
check(label({ nextDemo: demo('2026-12-14T16:00:00+05:30') }) === 'Join demo today', 'a demo later today: Join demo today');
check(label({ nextDemo: demo('2026-12-14T09:45:00+05:30') }) === 'Join demo today', 'a demo going on now (started, not ended): Join demo today');
check(label({ lastDemo: demo('2026-12-12T15:00:00+05:30') }) === 'Mark demo done', 'a demo whose time has passed and is still Scheduled (the database sends it as lastDemo): Mark demo done');
check(label({ nextDemo: demo('2026-12-16T11:00:00+05:30') }) === 'Research before the demo', 'a demo on another day, no research: Research before the demo');
check(label({ nextDemo: demo('2026-12-16T11:00:00+05:30'), researchedAt: '2026-12-13T10:00:00Z' }) === 'Demo booked', 'a demo on another day, researched: Demo booked');
check(label({ lastDemo: { id: 'd', startsAt: '2026-12-12T10:00:00Z', status: 'COMPLETED' }, lastContactedAt: '2026-12-12T10:00:00Z' }) === 'Send quotation', 'demo done, no quotation: Send quotation');
check(label({ quotation: { id: 'q', status: 'SENT' } as unknown as BaContactRow['quotation'] }) === 'Follow up the quotation', 'a quotation exists: Follow up the quotation');
check(label({ nextFollowUp: '2026-12-11' }) === 'Follow up (due 11 Dec)', 'a follow-up date that has come: Follow up (due 11 Dec)');
check(label({ nextFollowUp: '2026-12-20' }) === 'Call the client', 'a follow-up still to come does not change the step');
check(label({ nextDemo: demo('2026-12-14T16:00:00+05:30'), nextFollowUp: '2026-12-11' }) === 'Join demo today', 'a demo today comes before a follow-up');
check(label({ converted: true }) === null && label({ stage: 'LOST' }) === null, 'a converted or lost client has no next step');
console.log(`=== ${passed} MY CLIENTS NEXT STEP CHECKS PASSED ===`);
