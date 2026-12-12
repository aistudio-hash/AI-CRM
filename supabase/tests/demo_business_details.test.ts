/**
 * Appointo booking form business details (migration 20270502000200): the request the form sends is checked and tidied the way the hand-over
 * details are (the same website and Instagram rules), an empty field is "not given", and nothing else can be smuggled in.
 */
import { demoBusinessDetailsSchema } from '../../shared/validation.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const good = demoBusinessDetailsSchema.safeParse({ company: ' Patil Traders ', category: 'Food & Beverage', city: 'Pune', address: 'Koregaon Park', website: 'patil.example.com', instagram: '@patiltraders', requirements: 'WhatsApp API' });
check(good.success && good.data.website === 'https://patil.example.com' && good.data.instagram === 'https://instagram.com/patiltraders', 'a website without https and an @handle become full addresses', good.success ? good.data : good.error.issues);
check(good.success && good.data.company === 'Patil Traders', 'text is trimmed');
const empty = demoBusinessDetailsSchema.safeParse({ category: 'Food & Beverage', city: 'Pune', website: '', instagram: '   ', requirements: '' });
check(empty.success && (empty.data.website ?? null) === null && (empty.data.instagram ?? null) === null && (empty.data.requirements ?? null) === null, 'empty optional fields mean "not given"', empty.success ? empty.data : empty.error.issues);
check(!demoBusinessDetailsSchema.safeParse({ website: 'not a site' }).success, 'a website that is not an address is refused');
check(!demoBusinessDetailsSchema.safeParse({ instagram: 'hello there' }).success, 'an Instagram value that is not a handle or link is refused');
check(!demoBusinessDetailsSchema.safeParse({ instagram: 'https://example.com/x' }).success, 'a link that is not Instagram is refused');
check(!demoBusinessDetailsSchema.safeParse({ city: 'Pune', ownerId: 'x' }).success, 'a key the form does not send is refused (no role, id or owner from the browser)');
check(!demoBusinessDetailsSchema.safeParse({ requirements: 'x'.repeat(5001) }).success, 'requirements are limited to 5,000 characters');
console.log(`demo business details: ${passed} passed`);
