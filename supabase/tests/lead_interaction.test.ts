// Contact history of a lead, shared rules (shared/leadInteraction.ts; docs/LEAD_WORKSPACE.md). The database repeats them; this checks the shapes the API accepts.
import { INTERACTION_CHANNELS, INTERACTION_CHANNEL_LABELS, INTERACTION_OUTCOMES, INTERACTION_OUTCOME_LABELS, leadInteractionSchema } from '../../shared/leadInteraction';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
};
const ok = (v: unknown) => leadInteractionSchema.safeParse(v).success;
const base = { channel: 'CALL', outcome: 'CONNECTED', summary: 'Explained AI Calling' };

check(INTERACTION_CHANNELS.every(c => !!INTERACTION_CHANNEL_LABELS[c]) && INTERACTION_OUTCOMES.every(o => !!INTERACTION_OUTCOME_LABELS[o]), 'every channel and outcome has a label');
check(ok(base), 'the minimum (how, what happened, a note) is accepted');
check(ok({ ...base, requirements: 'Hindi', objections: 'Price', nextAction: 'Send the demo link', nextActionAt: '2026-12-30T10:00' }), 'every field is accepted');
check(ok({ ...base, requirements: '', objections: '', nextAction: '', nextActionAt: '' }), 'empty optional fields are accepted (and dropped)');
const parsed = leadInteractionSchema.parse({ ...base, requirements: '', nextActionAt: '' });
check(parsed.requirements === undefined && parsed.nextActionAt === undefined, 'empty optional fields become absent');
check(!ok({ ...base, channel: 'PIGEON' }), 'an unknown channel is refused');
check(!ok({ ...base, outcome: 'LOVELY' }), 'an unknown outcome is refused');
check(!ok({ ...base, summary: '  ' }), 'a blank note is refused');
check(!ok({ ...base, summary: 'ab' }), 'a two-character note is refused');
check(!ok({ ...base, summary: 'x'.repeat(2001) }), 'a note over 2000 characters is refused');
check(!ok({ ...base, nextAction: 'x'.repeat(501) }), 'a next action over 500 characters is refused');
check(!ok({ ...base, nextActionAt: 'tomorrow' }), 'a word instead of a date is refused');
check(!ok({ ...base, nextActionAt: '30/12/2026' }), 'a date in the wrong shape is refused');
check(!ok({ ...base, ownerId: '00000000-0000-4000-8000-000000000001' }), 'an unexpected field (an owner id) is refused');
check(!ok({ ...base, leadStatus: 'INTERESTED' }), 'the lead status cannot be sent along');
check(!ok({ outcome: 'CONNECTED', summary: 'x'.repeat(5) }), 'the channel is required');
console.log(`=== ${passed} LEAD INTERACTION CHECKS PASSED ===`);
