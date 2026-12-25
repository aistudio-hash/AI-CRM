// The 11-stage Sales pipeline, shared rules (shared/leadStage.ts; docs/LEAD_SALES_STAGE.md). The database repeats them; this checks the shapes the API accepts.
import { SALES_STAGES, SALES_STAGES_SETTABLE, SALES_STAGE_LABELS, leadStageSetSchema } from '../../shared/leadStage';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
};

check(SALES_STAGES.length === 11, 'eleven stages');
check(SALES_STAGES.join(',') === 'NEW,ASSIGNED,CONTACTED,PITCH_IN_PROGRESS,INTERESTED,DEMO_SCHEDULED,DEMO_COMPLETED,QUOTATION_SENT,NEGOTIATION,WON,LOST', 'in the order of the pipeline');
check(SALES_STAGES.every(s => !!SALES_STAGE_LABELS[s]), 'every stage has a label');
check(SALES_STAGE_LABELS.PITCH_IN_PROGRESS === 'Pitch in progress' && SALES_STAGE_LABELS.QUOTATION_SENT === 'Quotation sent', 'labels read naturally');
check(!SALES_STAGES_SETTABLE.includes('WON' as never) && SALES_STAGES_SETTABLE.length === 10, 'WON is never settable by hand');

const ok = (v: unknown) => leadStageSetSchema.safeParse(v).success;
check(ok({ stage: 'CONTACTED' }), 'a stage alone is accepted');
check(ok({ stage: 'NEGOTIATION', reason: 'Asked for a discount' }), 'a note with a stage is accepted');
check(!ok({ stage: 'WON' }), 'WON is refused');
check(!ok({ stage: 'won' }), 'a stage in the wrong case is refused');
check(!ok({ stage: 'SOMETHING' }), 'an unknown stage is refused');
check(!ok({}), 'a stage is required');
check(!ok({ stage: 'LOST' }), 'LOST needs a reason');
check(!ok({ stage: 'LOST', reason: '  ab ' }), 'a two-character reason is not enough');
check(ok({ stage: 'LOST', reason: 'Chose a competitor' }), 'LOST with a reason is accepted');
check(!ok({ stage: 'LOST', reason: 'x'.repeat(501) }), 'a reason over 500 characters is refused');
check(!ok({ stage: 'CONTACTED', ownerId: '00000000-0000-4000-8000-000000000001' }), 'an unexpected field (an owner id) is refused');
check(!ok({ stage: 'CONTACTED', lifecycleStage: 'CUSTOMER' }), 'the lifecycle cannot be sent along');

console.log(`=== ${passed} LEAD STAGE CHECKS PASSED ===`);
