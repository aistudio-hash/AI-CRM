/**
 * The proposal's short words (src/components/quotations/proposalHooks.ts): every hookline is 5 to 12 words and used once per page, solution lines are
 * at most 10, research points keep their own words and meaning, and nothing a service has no line for is invented.
 */
import { ALL_HOOKS, brief, hooksFor, punch } from '../../src/components/quotations/proposalHooks.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const n = (x: string) => x.split(/\s+/).filter(Boolean).length;
const offer = (service: string, challenge = '', benefit: string | null = null, noProduct = false) => ({ service, challenge, benefit, noProduct });

const all = ALL_HOOKS.flatMap(({ line, ...hooks }) => Object.values(hooks) as string[]);
check(all.every(h => n(h) >= 5 && n(h) <= 12), 'every hookline has 5 to 12 words', all.filter(h => n(h) < 5 || n(h) > 12));
check(new Set(all).size === all.length, 'no hookline is written twice');
check(ALL_HOOKS.every(h => n(h.line) >= 5 && n(h.line) <= 10), 'every solution line has 5 to 10 words', ALL_HOOKS.filter(h => n(h.line) < 5 || n(h.line) > 10).map(h => h.line));

// every service the catalogue rules can recommend gets its own kind of line
const names = ['WhatsApp API Registration', 'Template Approval', 'Blue Tick', 'WhatsApp Chatbot', 'Gold Rate Automation', 'Bishi Automation', 'Petpooja Integration', 'Booking Automation', 'AIQR', 'Sales Automation',
  'Lead Calling Automation', 'Shopify Integration', 'Tally Integration', 'CRM Integration', 'Instagram Panel', 'Text Message (SMS)', 'RCS Messaging', 'AI Website', 'WhatsApp API Panel', 'Google Business Profile Management', 'Social Media Management', 'Meta Ads Management', 'Appointo', 'AI CRM'];
const lines = names.map(x => hooksFor([offer(x)], 'general')[0]);
check(lines.every((h, i) => h.line && h.hook !== names[i]), 'every catalogue service has a hookline and a solution', names.filter((x, i) => !lines[i].line || lines[i].hook === x));
check(hooksFor([offer('AI Website')], 'jewellery')[0].hook === 'Your jewellery sparkles. Does your online presence?' && hooksFor([offer('AI Website')], 'general')[0].hook === 'Customers are searching. Playing hide-and-seek?', 'the line follows the trade, with a general one for every other');
const two = hooksFor([offer('AI Calling Package'), offer('Lead Calling Automation', 'Calls go unanswered on weekends')], 'general').map(h => h.hook);
check(two[0] !== two[1] && two[1] === 'Calls go unanswered on weekends', 'two services of one kind never share a line: the second keeps the research\'s own words', two);
const unknown = hooksFor([offer('Drone Filming', 'No photos of the property from above', 'Shows the whole plot'), offer('Not sold by Amuwa', 'Parking is hard to find', null, true)], 'realestate');
check(unknown[0].hook === 'No photos of the property from above' && unknown[1].hook === 'Parking is hard to find' && unknown[1].line === '', 'an unknown service or a problem without a product keeps the research\'s words, nothing invented', unknown);

check(brief('Strong local reputation: The business has a 4.6 star rating on Google from 420 reviews') === 'Strong local reputation', 'a heading that says it all stands alone');
check(brief('Rated 4.6 on Google from 120 reviews') === 'Rated 4.6 on Google from 120 reviews', 'a short point is untouched');
check(brief('No WhatsApp contact option on the website, so visitors who want an answer have to call or leave') === 'No WhatsApp contact option on the website', 'a long sentence stops where it may stop');
const turn = brief('The business answers most messages on Instagram the same day, but nobody replies to the questions sent through its website form');
check(turn.endsWith('…'), 'a sentence is never cut to the opposite of what it says', turn);
check(brief('Although the business has a website, it does not open on phones and visitors leave before they see it').endsWith('…'), 'an opening clause is not taken for the finding');
check(brief('Gold Palace: 4.2 on Google (310 reviews)', true) === 'Gold Palace: 4.2 on Google (310 reviews)', 'a competitor keeps its name and its fact');
const long = 'word '.repeat(60).trim();
check(n(brief(long)) <= 12 && n(brief(`Online booking: ${long}`)) <= 13, 'no point is longer than about 12 words', [brief(long), brief(`Online booking: ${long}`)]);
check(JSON.stringify(punch('Your jewellery sparkles. Does your online presence?')) === '["Your jewellery sparkles.","Does your online presence?"]' && punch('Your appointments need care too!')[1] === '', 'a line splits into its set-up and its punchline');
console.log(`=== ALL PROPOSAL HOOKLINE TESTS PASSED (${passed}) ===`);
