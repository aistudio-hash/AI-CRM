// AI Studio Phase 6a, without a database: the words of the release records, what each reader is offered, the bodies sent, and the schemas
// of a release, a task of a release and an event (the database decides who may and checks everything again,
// supabase/tests/ai_studio_releases_test.sql).
import type { AiStudioProjectReleases, AiStudioRelease } from '../../shared/contracts.js';
import { aiStudioReleaseEventSchema, aiStudioReleaseItemSchema, aiStudioReleaseSchema } from '../../shared/validation.js';
import {
  addableTasks, eventBody, eventEffect, eventNeedsNote, historyLine, isReleases, itemsSummary, nextEvents, releaseBody, releaseDraft, releaseStatusText
} from '../../src/components/ai-studio/releaseText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const release = (over: Partial<AiStudioRelease> = {}): AiStudioRelease => ({
  id: '33333333-3333-4333-8333-333333333333', projectId: '44444444-4444-4444-8444-444444444444', version: '1.4.0', environment: 'PRODUCTION', status: 'PLANNED',
  notes: null, plannedDate: null, knownLimitations: null, rollbackReference: null, responsible: { id: 'r', name: 'Ravi' },
  approvedByName: null, approvedAt: null, deployedByName: null, deployedAt: null, verifiedByName: null, verifiedAt: null, createdByName: 'Lead', createdAt: '2026-12-06T10:00:00Z',
  rowVersion: 4, items: [{ taskId: T1, taskKey: 'CRM-0001', title: 'Sign in', devStage: 'READY_FOR_RELEASE', addedAt: '2026-12-06T10:00:00Z', addedByName: 'Lead' }],
  hiddenItems: 0, events: [], canEdit: false, canChangeItems: false, canApprove: false, canRecord: false, ...over
});

// ---- what each reader is offered
check(nextEvents(release({ canApprove: true })).join() === 'APPROVED', 'a planned release: the approver approves it');
check(nextEvents(release({ canRecord: true })).length === 0, 'the person responsible does not approve');
check(nextEvents(release({ status: 'APPROVED', canRecord: true })).join() === 'ATTEMPTED', 'approved: the deployment starts');
check(nextEvents(release({ status: 'DEPLOYING', canRecord: true })).join() === 'SUCCEEDED,FAILED,ROLLED_BACK', 'deploying: how it went');
check(nextEvents(release({ status: 'FAILED', canRecord: true })).join() === 'ATTEMPTED,ROLLED_BACK', 'failed: try again or roll back');
check(nextEvents(release({ status: 'DEPLOYED', canRecord: true })).join() === 'VERIFIED,VERIFICATION_PENDING,ROLLED_BACK', 'deployed: verify, wait, or roll back');
check(nextEvents(release({ status: 'VERIFIED', canRecord: true })).join() === 'ROLLED_BACK', 'verified: only a rollback');
check(nextEvents(release({ status: 'ROLLED_BACK', canRecord: true, canApprove: true })).length === 0, 'rolled back: finished');
check(nextEvents(release({ status: 'DEPLOYED' })).length === 0, 'a reader who may not record is offered nothing');
check(eventNeedsNote('FAILED') && eventNeedsNote('ROLLED_BACK') && !eventNeedsNote('VERIFIED'), 'a failure and a rollback say what happened');
// 20270415001800: what a Production release does to its tasks, said before the button is pressed
check(eventEffect(release(), 'SUCCEEDED')?.includes('marked Deployed') && eventEffect(release(), 'ROLLED_BACK')?.includes('back to Ready for release')
  && eventEffect(release(), 'VERIFIED')?.includes('definition of done'), 'a Production release says what it does to its tasks');
check(eventEffect(release(), 'ATTEMPTED') === null && eventEffect(release(), 'FAILED') === null && eventEffect(release(), 'APPROVED') === null,
  'an attempt, a failure, an approval do nothing to them');
check(eventEffect(release({ environment: 'STAGING' }), 'SUCCEEDED') === null && eventEffect(release({ environment: 'TESTING' }), 'ROLLED_BACK') === null,
  'another environment moves no task');

// ---- words
check(itemsSummary(release()) === '1 task' && itemsSummary(release({ hiddenItems: 2 })) === '3 tasks (2 you cannot open)'
  && itemsSummary(release({ items: [] })) === 'No task yet', 'how many tasks, the hidden ones counted');
check(releaseStatusText(release({ items: [] })) === 'Add the tasks it ships, then it is approved.', 'an empty release says to add tasks');
check(releaseStatusText(release({ canApprove: true })) === 'Waits for your approval.' && releaseStatusText(release()) === 'Waits for the project\'s lead to approve it.',
  'who it waits for');
check(releaseStatusText(release({ status: 'ROLLED_BACK' })).includes('new release'), 'a rolled back release says its tasks can go in a new one');
check(historyLine({ kind: 'ITEM_ADDED', taskKey: 'CRM-0001', actorName: 'Ravi' }) === 'Task added CRM-0001 · Ravi'
  && historyLine({ kind: 'ITEM_ADDED', taskKey: null, actorName: null }) === 'Task added', 'a history line, a hidden task not named');
const data: AiStudioProjectReleases = { projectId: 'p', projectName: 'CRM', canCreate: true, releases: [], people: [],
  candidates: [{ taskId: T1, taskKey: 'CRM-0001', title: 'Sign in', devStage: 'READY_FOR_RELEASE' }, { taskId: T2, taskKey: 'CRM-0002', title: 'Search', devStage: 'DEPLOYED' }] };
check(addableTasks(data, release()).map(c => c.taskId).join() === T2, 'a task already in the release is not offered again');
check(isReleases(data) && !isReleases(null) && !isReleases({ releases: [] }), 'an answer is drawn only when it has releases and candidates');

// ---- bodies and schemas
const draft = { ...releaseDraft(), version: ' 1.5.0 ', environment: 'STAGING' as const, notes: ' Search ', plannedDate: '2026-12-20' };
const created = releaseBody(draft, { projectId: '44444444-4444-4444-8444-444444444444', clientRequestId: 'abcdefgh-1234' });
check(created.version === '1.5.0' && created.notes === 'Search' && created.projectId && !('expectedVersion' in created), 'a new release sends its project and request key');
check(aiStudioReleaseSchema.safeParse(created).success, 'and passes the schema');
const changed = releaseBody(releaseDraft(release()), { expectedVersion: 4 });
check(changed.expectedVersion === 4 && !('projectId' in changed) && changed.version === '1.4.0' && changed.responsibleId === 'r', 'a change sends the version loaded');
check(!aiStudioReleaseSchema.safeParse({ ...created, environment: '' }).success, 'the environment is required');
check(!aiStudioReleaseSchema.safeParse({ ...created, version: '' }).success && !aiStudioReleaseSchema.safeParse({ ...created, version: 'x'.repeat(61) }).success,
  'the version is 1 to 60 characters');
check(!aiStudioReleaseSchema.safeParse({ ...created, plannedDate: '20/12/2026' }).success, 'the planned date is a date');
check(!aiStudioReleaseSchema.safeParse({ ...created, status: 'VERIFIED' }).success, 'a status is never sent with a release');
check(!aiStudioReleaseSchema.safeParse({ ...created, approvedBy: T1 }).success, 'nor who approved it');
check(aiStudioReleaseItemSchema.safeParse({ taskId: T1, expectedVersion: 4 }).success && !aiStudioReleaseItemSchema.safeParse({ taskId: 'x' }).success,
  'a task of a release is an id');
const failed = eventBody('FAILED', { note: ' The build broke ', deployedAt: '2026-12-06T10:30', rollbackReference: 'x' }, 4, 'abcdefgh-5678');
check(failed.note === 'The build broke' && !('deployedAt' in failed) && !('rollbackReference' in failed) && failed.expectedVersion === 4,
  'a failure sends its note only');
check(aiStudioReleaseEventSchema.safeParse(failed).success, 'and passes the schema');
check(!aiStudioReleaseEventSchema.safeParse(eventBody('FAILED', { note: '', deployedAt: '', rollbackReference: '' }, 4, 'abcdefgh-5678')).success,
  'a failure without a note is refused');
const deployed = eventBody('SUCCEEDED', { note: '', deployedAt: '2026-12-06T10:30', rollbackReference: '' }, 4, 'abcdefgh-5678');
check(deployed.deployedAt === '2026-12-06T10:30:00+05:30' && aiStudioReleaseEventSchema.safeParse(deployed).success, 'the deployment time is typed in India time');
check(!('deployedAt' in eventBody('SUCCEEDED', { note: '', deployedAt: '', rollbackReference: '' }, 4, 'abcdefgh-5678')), 'blank: the server takes now');
const back = eventBody('ROLLED_BACK', { note: 'Logins failed', deployedAt: '', rollbackReference: ' deploy 41 ' }, 4, 'abcdefgh-5678');
check(back.rollbackReference === 'deploy 41' && aiStudioReleaseEventSchema.safeParse(back).success, 'a rollback sends where it went back to');
check(!aiStudioReleaseEventSchema.safeParse({ event: 'LAUNCHED' }).success, 'an unknown event is refused');

console.log(`=== AI STUDIO RELEASE TESTS PASSED (${passed}) ===`);
