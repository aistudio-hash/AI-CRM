// Price versions of a lead, shared rules (shared/leadPricing.ts; docs/LEAD_PRICE_VERSIONS.md). The database repeats them and works out every number.
import { leadPriceSchema } from '../../shared/leadPricing';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
};
const price = (v: unknown) => leadPriceSchema.safeParse(v).success;
const line = { packageId: 'P1', quantity: 2 };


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
console.log(`=== ${passed} LEAD PRICE VERSION CHECKS PASSED ===`);
