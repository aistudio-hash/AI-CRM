// Pitch records and price versions of a lead, shared rules (shared/leadPricing.ts; docs/LEAD_PITCH_PRICING.md). The database repeats them and works out every number.
import { leadPitchSchema, leadPriceSchema, PITCH_STAGE_LABELS, PITCH_STAGES_ENTERABLE } from '../../shared/leadPricing';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
};
const pitch = (v: unknown) => leadPitchSchema.safeParse(v).success;
const price = (v: unknown) => leadPriceSchema.safeParse(v).success;
const line = { packageId: 'P1', quantity: 2 };

check(PITCH_STAGES_ENTERABLE.join() === 'PITCHED,DECLINED' && Object.keys(PITCH_STAGE_LABELS).length === 5, 'a person can enter pitched or declined; five stages have labels');
check(pitch({ serviceCode: 'AI_CALLING' }) && leadPitchSchema.parse({ serviceCode: 'AI_CALLING' }).stage === 'PITCHED', 'a pitch needs only the product (stage defaults to pitched)');
check(pitch({ serviceCode: 'AI_CALLING', packageId: 'P1', stage: 'DECLINED', notes: 'Too dear' }), 'every field is accepted');
check(leadPitchSchema.parse({ serviceCode: 'AI_CALLING', packageId: '', notes: '' }).packageId === undefined, 'empty optional boxes become absent');
for (const stage of ['QUOTED', 'PURCHASED', 'ACTIVATED']) check(!pitch({ serviceCode: 'AI_CALLING', stage }), `${stage} cannot be sent by hand`);
check(!pitch({}) && !pitch({ serviceCode: '' }), 'the product is required');
check(!pitch({ serviceCode: 'AI_CALLING', notes: 'x'.repeat(2001) }), 'notes over 2000 characters are refused');
check(!pitch({ serviceCode: 'AI_CALLING', ownerId: '00000000-0000-4000-8000-000000000001' }), 'an unexpected field (an owner id) is refused');

check(price({ items: [line] }) && leadPriceSchema.parse({ items: [line] }).gstApplicable === false, 'a price needs a package and a quantity (GST defaults to no)');
check(price({ gstApplicable: true, reason: 'Asked for a discount', items: [{ ...line, discountPct: 10, description: 'Annual' }] }), 'every field is accepted');
check(leadPriceSchema.parse({ items: [{ ...line, discountPct: 10 }], reason: '' }).reason === undefined, 'an empty reason becomes absent');
check(!price({ items: [] }), 'at least one package is needed');
check(!price({ items: Array.from({ length: 31 }, () => line) }), 'more than 30 packages are refused');
check(!price({ items: [{ packageId: '', quantity: 1 }] }), 'a line needs a package');
check(!price({ items: [{ packageId: 'P1', quantity: 0 }] }) && !price({ items: [{ packageId: 'P1', quantity: -1 }] }), 'the quantity must be above 0');
check(!price({ items: [{ ...line, discountPct: 101 }] }) && !price({ items: [{ ...line, discountPct: -1 }] }), 'the discount must be 0 to 100');
check(!price({ items: [{ ...line, unitPrice: 1 }] }), 'a price sent by the browser is refused');
check(!price({ items: [{ ...line, gstRate: 0 }] }), 'a GST rate sent by the browser is refused');
check(!price({ items: [line], total: 1 }) && !price({ items: [line], needsApproval: false }), 'a total or an approval flag sent by the browser is refused');
check(!price({ items: [line], reason: 'x'.repeat(501) }), 'a reason over 500 characters is refused');
console.log(`=== ${passed} LEAD PRICING CHECKS PASSED ===`);
