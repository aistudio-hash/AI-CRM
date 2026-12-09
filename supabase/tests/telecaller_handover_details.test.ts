/**
 * Telecaller hand-over details (migration 20270425000100; docs/BA_TELECALLER_INTEGRATION.md Part 2): what the API accepts for the lead's city and
 * type of business and for the website, Instagram link and requirements sent to the Business Associate. The database rules are in
 * telecaller_handover_details_test.sql.
 */
const v = await import('../../shared/validation.js');

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

// ---- the lead: city and type of business
const lead = { name: 'Asha', company: 'Asha Sweets', phone: '9811000001', leadSource: 'Cold call', services: ['AI_QR'], leadTemperature: 'HOT', callStatus: 'INTERESTED' };
const withBoth = v.telecallerLeadSchema.safeParse({ ...lead, city: ' Pune ', businessCategory: 'Restaurant / Food' });
check(withBoth.success && withBoth.data.city === 'Pune' && withBoth.data.businessCategory === 'Restaurant / Food', 'a lead takes its city and type of business', withBoth);
check(v.telecallerLeadSchema.safeParse(lead).success, 'both stay optional');
const blank = v.telecallerLeadSchema.safeParse({ ...lead, city: '', businessCategory: '' });
check(blank.success && blank.data.city === null && blank.data.businessCategory === null, 'empty fields are "not given"', blank);
check(!v.telecallerLeadSchema.safeParse({ ...lead, businessCategory: 'Sweets' }).success, 'a type of business outside the CRM list is refused');
const edit = v.telecallerLeadUpdateSchema.safeParse({ leadTemperature: 'WARM', callStatus: 'CONTACTED', city: 'Mumbai' });
check(edit.success && !('businessCategory' in edit.data), 'an edit may send the city alone (the type of business is left as it is)', edit);

// ---- hand-over details
const d = (b: unknown) => v.telecallerHandoverDetailsSchema.safeParse(b);
const full = d({ website: 'ashasweets.in', instagram: '@asha.sweets', requirements: ' Online orders ' });
check(full.success && full.data.website === 'https://ashasweets.in' && full.data.instagram === 'https://instagram.com/asha.sweets' && full.data.requirements === 'Online orders',
  'a website without https:// and an @name become full links', full);
const link = d({ instagram: 'www.instagram.com/asha_sweets/' });
check(link.success && link.data.instagram === 'https://www.instagram.com/asha_sweets/', 'instagram.com/… is accepted', link);
check(d({ website: 'http://asha.example/menu' }).success, 'an http address is kept as it is');
check(!d({}).success && !d({ website: '', instagram: '', requirements: ' ' }).success, 'sending nothing is refused');
check(!d({ website: 'not a website' }).success, 'a website that is not an address is refused');
check(!d({ instagram: 'https://facebook.com/asha' }).success, 'a link that is not Instagram is refused');
check(!d({ requirements: 'x'.repeat(5001) }).success, 'requirements over 5,000 characters are refused');
check(!d({ website: 'https://a.example', contactId: '00000000-0000-4000-8000-000000000042' }).success, 'no other field (such as a contact id) is accepted');

console.log(`=== TELECALLER HAND-OVER DETAILS UNIT CHECKS PASSED (${passed}) ===`);
