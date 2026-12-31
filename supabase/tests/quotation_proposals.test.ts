/**
 * Web proposals and the quotation cart, the parts that run outside the database (docs/QUOTATION_CART_AND_PROPOSALS.md): industry theme presets
 * and the readability check on AI themes, the research insights drafted for the Business Associate (verified items only), the pricing
 * workbook reader, and the WhatsApp message (dry run by default, the link not a PDF, test recipients only). Nothing real is sent.
 */
import { isOwnBrand } from '../../shared/brands.js';
import { shownBrands } from '../../server/proposals/brands.js';
import { contrast, industryTheme, presetFor, PROPOSAL_PRESETS, validTheme } from '../../server/proposals/theme.js';
import { proposalWebhookPayload, proposalWhatsAppDelivery, proposalWhatsAppMode, ProposalWebhookSender, proposalWhatsAppSender, quotationParameters, type ProposalWhatsAppJob } from '../../server/proposals/whatsapp.js';
import { ProposalService } from '../../server/services/ProposalService.js';
import { draftInsights } from '../../src/lib/proposalInsights.js';
import { categoryOf, parseCatalogWorkbook, planOf } from '../../src/lib/catalogWorkbook.js';
import type { BaResearchReport } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

// ---------------------------------------------------------------- themes: two industries and the fallback
check(presetFor('Jewellery', 'Ruby Jewellers').preset === 'jewellery', 'a jeweller gets the champagne gold, ivory and black preset');
check(presetFor('Restaurant', 'Spice Route').preset === 'restaurant', 'a restaurant gets the warm preset');
check(presetFor(null, 'Glow Salon & Spa').preset === 'salon', 'the business name decides when the category is empty');
check(presetFor('Bakery', 'Sweet Crumbs').preset === 'bakery' && presetFor('Cake shop', null).preset === 'bakery' && presetFor('Cafe', null).preset === 'restaurant', 'a bakery gets its own pastel preset, a cafe stays a restaurant');
check(presetFor('IT services', null).preset === 'technology' && presetFor('Software company', null).preset === 'technology', 'a technology business gets the midnight and purple preset');
check(presetFor('Plastic manufacturer', null).preset === 'manufacturing' && presetFor('Engineering works', null).preset === 'manufacturing', 'a manufacturer gets the steel and navy preset');
check(presetFor('Something new', null).preset === 'general', 'an unknown industry falls back to the general preset');
check(presetFor('Fitness', 'Golden Gym').preset === 'fitness' && presetFor('Retail shop', 'Ruby Jewellers').preset === 'jewellery', 'the business category decides; a plain "shop" still looks at the name');
check(isOwnBrand('PNG Jewellers', 'PNG Jewellers, Kharghar') && isOwnBrand('Sai Ram Jewellers', 'Sairam Jewellers') && isOwnBrand('Lakmé Salon', 'Lakme Salon Vashi')
  && !isOwnBrand('PNG Jewellers', 'Ruby Jewellers') && !isOwnBrand('Urban Gym', 'Golden Gym') && !isOwnBrand('Raymond', null), "a client's own brand is recognised, and no other");
const fake = (code: string | null, data: unknown = null) => ({ rpc: async () => ({ data, error: code ? { code, message: 'x' } : null }) }) as unknown as Parameters<typeof shownBrands>[0];
check(await shownBrands(fake('PGRST202'), 'jewellery', 'A') === undefined && (await shownBrands(fake('57014'), 'jewellery', 'A'))?.length === 0
  && (await shownBrands(fake(null, [{ id: '1', name: 'Tanishq', logo: '/x.png' }]), 'jewellery', 'Tanishq Vashi'))?.length === 0, 'built-in logos only on a database without the list; a failed read shows none');
check(presetFor('Fashion Studio', null).preset === 'fashion' && presetFor('Boutique', null).preset === 'fashion', 'a fashion studio or boutique gets the fashion preset, not a shop');
check(presetFor('Interior designer', null).preset === 'realestate' && presetFor('Skin clinic', null).preset === 'healthcare', 'designers and clinics keep their earlier industries');
check(industryTheme(PROPOSAL_PRESETS.retail, { category: 'fashion studio', name: 'QT client' }).preset === 'fashion', 'a version published with the old shop preset shows the fashion theme (the category decides)');
check(industryTheme({ ...PROPOSAL_PRESETS.jewellery, primary: '#4A2C17' }, { category: null, name: 'Acme' }).primary === PROPOSAL_PRESETS.jewellery.primary, 'a stored industry preset is shown in today\'s tokens');
const ai = { ...PROPOSAL_PRESETS.general, preset: 'bespoke', primary: '#244C3A' };
check(industryTheme(ai, { category: 'Consulting', name: 'Acme' }).primary === '#244C3A', 'an AI theme stays when the category names no industry');
check(industryTheme(null, null).preset === 'general', 'no theme and no business: the neutral default');
for (const [k, t] of Object.entries(PROPOSAL_PRESETS)) {
  check(validTheme(t) !== null, `the ${k} preset passes its own readability check`);
}
check(contrast('#000000', '#ffffff') > 20 && contrast('#777777', '#888888') < 1.5, 'contrast follows WCAG');
check(validTheme({ ...PROPOSAL_PRESETS.restaurant, text: '#fefefe' }) === null, 'an AI theme with unreadable text is refused (the preset is used)');
check(validTheme({ ...PROPOSAL_PRESETS.restaurant, primary: 'red' }) === null, 'a colour that is not #rrggbb is refused');
check(validTheme({ ...PROPOSAL_PRESETS.restaurant, extra: 'x' }) === null, 'unknown keys are refused');

// ---------------------------------------------------------------- research insights: only what was verified
{
  const report = {
    summary: {
      headline: 'Ruby Jewellers is a family jeweller in Pune.',
      strengths: [{ title: 'Active Instagram', detail: '2,400 followers', sourceUrl: 'https://instagram.com/ruby' }, { title: 'Guessed strength', detail: '', sourceUrl: null }],
      opportunities: [{ title: 'No online booking', detail: '', sourceUrl: 'https://ruby.example' }]
    },
    reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: 4.6, count: 120 },
    findings: [{ key: 'whatsapp', state: 'NOT_DETECTED' }, { key: 'chatbot', state: 'UNABLE_TO_VERIFY' }],
    recommendations: [{ findingKey: 'whatsapp', problem: 'No WhatsApp button.', serviceName: 'WhatsApp API Panel', benefit: 'Customers can message in one tap.' }, { findingKey: 'chatbot', problem: 'No chatbot.', serviceName: 'Chatbot', benefit: 'x' }],
    competitors: { items: [{ name: 'Gold Palace', confidence: 'CONFIRMED', google: { rating: 4.2 } }, { name: 'Maybe Gems', confidence: 'UNVERIFIED' }], advantages: [] }
  } as unknown as BaResearchReport;
  const d = draftInsights(report, 'Table booking on WhatsApp\nGold rate updates');
  check(d.overview === 'Ruby Jewellers is a family jeweller in Pune.', 'the overview is the research headline');
  check(d.strengths?.length === 2 && d.strengths.some(s => s.includes('4.6')) && !d.strengths.some(s => s.includes('Guessed')), 'strengths: sourced ones and the Google rating, never an unsourced one', d.strengths);
  check(JSON.stringify(d.weaknesses) === JSON.stringify(['No WhatsApp button.']), 'a weakness only where the research checked and did not find it; "unable to verify" never becomes one', d.weaknesses);
  check(d.recommendations?.length === 1 && d.recommendations[0].startsWith('WhatsApp API Panel:'), 'recommended services follow the verified weaknesses', d.recommendations);
  check(d.opportunities?.length === 1 && d.opportunities[0] === 'No online booking', 'opportunities: sourced ones only', d.opportunities);
  check(JSON.stringify(d.requirements) === JSON.stringify(['Table booking on WhatsApp', 'Gold rate updates']), 'the client\'s requirements come from the contact, one per line', d.requirements);
  check(d.competitors?.length === 1 && d.competitors[0].startsWith('Gold Palace'), 'only confirmed competitors are named', d.competitors);
  const gap = draftInsights({ ...report, competitors: { items: [{ name: 'Gold Palace', confidence: 'CONFIRMED', google: { rating: 4.2, reviews: 90 } }], advantages: [{ kind: 'gap', label: 'Online booking', competitors: ['Gold Palace'], serviceName: 'Booking Panel' }, { kind: 'ask', label: 'A question', competitors: [], serviceName: null }] } } as unknown as BaResearchReport);
  check(gap.competitors?.[0] === 'Gold Palace: 4.2 on Google (90 reviews)' && gap.competitors.length === 2 && gap.competitors[1].includes('Gold Palace shows online booking') && gap.competitors[1].includes('Booking Panel'), 'competitors: verified presence, and a gap a confirmed competitor shows, never an open question', gap.competitors);
  const empty = draftInsights(null);
  check(!empty.overview && empty.strengths?.length === 0 && empty.weaknesses?.length === 0, 'no research: nothing is invented (no research is never a weakness)');
}

// ---------------------------------------------------------------- the pricing workbook
check(categoryOf('Recharges Plan') === 'RECHARGE' && categoryOf('Add-ons') === 'ADDON' && categoryOf('Channel') === 'CHANNEL' && categoryOf('Automation') === 'AUTOMATION', 'the four sheets map to the four categories');
check(planOf('Semi-Annual', 'AUTOMATION') === 'SEMI_ANNUAL' && planOf('Annual', 'AUTOMATION') === 'ANNUAL' && planOf('Monthly', 'CHANNEL') === 'MONTHLY'
  && planOf('One-time setup', 'ADDON') === 'ONE_TIME' && planOf('Per template', 'ADDON') === 'PER_TEMPLATE' && planOf('', 'RECHARGE') === 'RECHARGE' && planOf('', 'AUTOMATION') === null,
  'plans are read, never guessed');
{
  const wb = { sheets: [
    { name: 'Automation', rows: [['Amuwa pricing'], ['Package ID', 'Service', 'Plan', 'Price', 'GST %'], ['AUT-01', 'Chatbot', 'Monthly', '₹2,000', 18], ['AUT-02', 'Chatbot', 'Annual', '', null], ['AUT-03', 'Chatbot', 'Weekly', 100, 18], ['AUT-01', 'Dup', 'Monthly', 1, 18]] },
    { name: 'Recharges Plan', rows: [['Package ID', 'Service', 'Tier', 'Message type', 'Rate per message', 'Price', 'Notes'],
      ['RCH-01', 'Marketing recharge', 'Silver', 'Marketing', 0.25, 5000, null], ['RCH-F', 'Recharge floor', null, 'Any', 0.16, 99, 'Minimum rate, not purchasable'], ['RCH-L', 'Too cheap', null, null, 0.1, 10, null]] }
  ] };
  const r = parseCatalogWorkbook(wb);
  const ids = r.rows.map(x => x.packageId);
  check(JSON.stringify(ids) === JSON.stringify(['AUT-01', 'AUT-02', 'RCH-01', 'RCH-F']), 'valid rows are read, bad ones reported', { ids, problems: r.problems });
  check(r.rows[0].price === 2000 && r.rows[1].price === undefined, '"₹2,000" is 2000; an empty price stays pending');
  check(r.rows[3].purchasable === false && r.rows[3].price === undefined, 'the recharge floor is a policy row, never priced or sold');
  check(r.problems.length === 3 && r.problems.some(p => p.includes('twice')) && r.problems.some(p => p.includes('Weekly')) && r.problems.some(p => p.includes('0.16')), 'duplicates, unknown plans and rates below ₹0.16 are reported', r.problems);
  check(r.byCategory.AUTOMATION === 2 && r.byCategory.RECHARGE === 2, 'counts per category');
}

{
  // the layout of "Pricing Plan Amuwa.xlsx": a title row per service (reference price / per-message rate), then one row per package
  const head = ['Category', 'Services', 'Duration', 'Package ID', 'Per Paise Cost', 'Pricing (₹)', 'MRP (₹)', 'Associate Price (₹)', 'Note '];
  const wb = { sheets: [
    { name: 'Automation', rows: [['PRICING PLAN AMUWA · AUTOMATION'], ['Each service has a title row'], head, ['WHATSAPP CHATBOT', null, null, null, null, '₹5,000 – ₹25,000'],
      ['Automation', 'WhatsApp Chatbot', 'Monthly', 'WP-CB-A01'], ['Automation', 'WhatsApp Chatbot', 'Annual (Yearly)', 'WP-CB-A03']] },
    { name: 'Channel', rows: [head, ['WHATSAPP API PANEL'], ['Channel', 'WhatsApp API Panel', 'Monthly', 'WP-API-A01', null, 2000],
      ['WHATSAPP API REGISTRATION (ONE-TIME)', null, null, null, null, 3000], ['Channel', 'WhatsApp API Registration (one-time)', '-', 'WP-REG-E01']] },
    { name: 'Recharges Plan', rows: [['Category', 'Services', 'Message Type', 'Package ID', 'Per Paise Cost', 'Pricing (₹)'], ['RECHARGE ₹10K – ₹25K  (RP-01)', null, null, null, 0.36],
      ['Recharges', 'Recharge ₹10K – ₹25K', 'Marketing', 'RP-01-A02'], ['RECHARGE ₹1 LAKH – ₹2 LAKH  (RP-03)'], ['Recharges', 'Recharge ₹1 Lakh – ₹2 Lakh', 'Utility', 'RP-03-C01'],
      ['FINAL LOWEST PRICE (FLOOR)  (RP-14)', null, null, null, 0.16], ['Recharges', 'Final lowest price (floor)', 'Utility', 'RP-14-N01']] }
  ] };
  const r = parseCatalogWorkbook(wb);
  const by = Object.fromEntries(r.rows.map(x => [x.packageId, x]));
  check(r.problems.length === 0 && r.rows.length === 7, 'the price sheet layout is read without problems', r.problems);
  check(by['WP-CB-A01'].price === undefined && by['WP-CB-A01'].plan === 'MONTHLY' && by['WP-CB-A03'].plan === 'ANNUAL' && /₹5,000 – ₹25,000/.test(by['WP-CB-A01'].description ?? ''),
    'a title row\'s range is a reference in the description, never a package price', by['WP-CB-A01']);
  check(by['WP-API-A01'].price === 2000 && by['WP-API-A01'].serviceName === 'WhatsApp API Panel', 'a filled "Pricing (₹)" cell is the package price');
  check(by['WP-REG-E01'].plan === 'ONE_TIME' && by['WP-REG-E01'].price === undefined, 'a "-" duration under a one-time title is one-time, still unpriced');
  check(by['RP-01-A02'].ratePerMessage === 0.36 && by['RP-01-A02'].messageType === 'Marketing' && by['RP-01-A02'].rechargeTier?.startsWith('RP-01'), 'a recharge row takes its tier\'s rate and code');
  check(by['RP-03-C01'].ratePerMessage === undefined, 'a tier with no rate on the sheet gets none (never bridged from a neighbour)');
  check(by['RP-14-N01'].purchasable === false && by['RP-14-N01'].ratePerMessage === 0.16, 'the floor is a policy row at ₹0.16');
}

// ---------------------------------------------------------------- WhatsApp: the link, dry run by default, test recipients only
check(proposalWhatsAppMode({} as NodeJS.ProcessEnv) === 'dry_run' && proposalWhatsAppMode({ AUTOMATION_MODE_PROPOSAL_WHATSAPP: 'yes' } as unknown as NodeJS.ProcessEnv) === 'dry_run', 'dry run unless set to live');
check(!proposalWhatsAppDelivery({} as NodeJS.ProcessEnv).ready, 'dry run is never "ready to send"');
const job = (over: Partial<ProposalWhatsAppJob> = {}): ProposalWhatsAppJob => ({
  id: 'pw-1', attempts: 1, proposalId: 'p-1', version: 2, token: 'A'.repeat(32), customerName: 'Ravi Kumar', businessName: 'Ruby Jewellers', to: '+919820000123',
  total: 23600, quotationNo: 'QT-1', revision: 2, expiresAt: '2027-01-10T18:30:00Z', associateName: 'Priya', associatePhone: '9810000000', ...over
});
{
  const p = proposalWebhookPayload(job());
  check(String(p.proposal_url).endsWith(`/proposal/${'A'.repeat(32)}`) && String(p.message).includes(String(p.proposal_url)), 'the message carries the proposal link, not a PDF');
  check(p.customer_name === 'Ravi Kumar' && p.business_name === 'Ruby Jewellers' && p.associate_name === 'Priya' && p.stage_code === 'QUOTATION_PROPOSAL', 'customer, business and Business Associate are in the message');
  check(String(p.message).startsWith('Hello Ravi,'), 'the client is greeted by first name');
  // the answers to a negotiation (20270607000200): same event and link, their own words and amount
  const answer = (event: 'ACCEPT' | 'COUNTER' | 'DECLINE') => proposalWebhookPayload(job({ event, amount: event === 'DECLINE' ? null : 2124 }));
  check(/revised offer of Rs\.2,124\.00/.test(String(answer('COUNTER').message)) && /requested price of Rs\.2,124\.00/.test(String(answer('ACCEPT').message)) && /replied to your request/.test(String(answer('DECLINE').message))
    && (['ACCEPT', 'COUNTER', 'DECLINE'] as const).every(e => String(answer(e).message).includes(String(p.proposal_url)) && answer(e).stage_code === 'QUOTATION_PROPOSAL') && p.negotiation_event === '', 'a negotiation answer tells the client the amount and the same link');
}
await (async () => {
  const prev = process.env.AUTOMATION_TEST_RECIPIENTS;
  process.env.AUTOMATION_TEST_RECIPIENTS = '9820000123';
  const calls: string[] = [];
  const sender = new ProposalWebhookSender('https://hooks.example/wa', async (u, i) => { calls.push(String(i.body)); return new Response('{}', { status: 200 }); });
  check((await sender.send(job())).outcome === 'ACCEPTED' && calls.length === 1, 'a test recipient is posted');
  check((await sender.send(job({ to: '+919999999999' }))).outcome === 'SKIPPED' && calls.length === 1, 'any other number is never posted');
  check((await sender.send(job({ to: '12345' }))).outcome === 'FAILED', 'an invalid number fails without posting');
  const busy = new ProposalWebhookSender('https://hooks.example/wa', async () => new Response('', { status: 503 }));
  check((await busy.send(job())).outcome === 'RETRY', 'a busy service is retried');

  // the approved Utility template through the WhatsApp API (31 Dec 2026)
  const params = quotationParameters(job());
  check(params.length === 5 && params[0] === 'Ravi Kumar' && params[1].endsWith(`/proposal/${'A'.repeat(32)}`) && params[4] === 'Priya', 'the template gets the client, the link and the Business Associate', params);
  check(params[2] === '10 Jan 2027' && params[3] === '11:59 PM IST', 'a link that stops at midnight is valid until 11:59 PM of the last valid day', params);
  const env = { QUOTATION_WHATSAPP_TEMPLATE: 'quotation_generated', QUOTATION_WHATSAPP_LANGUAGE: 'en', QUOTATION_WHATSAPP_WEBHOOK_URL: 'https://hooks.example/wa',
    WHATSAPP_API_URL: 'https://api.example/v19.0', WHATSAPP_PHONE_NUMBER_ID: '123', WhatsApp_Access_Token: 'test-token' } as unknown as NodeJS.ProcessEnv;
  const posts: { url: string; body: any }[] = [];
  let refuse = false;
  const doFetch = async (url: string, i: RequestInit) => {
    posts.push({ url, body: JSON.parse(String(i.body)) });
    return refuse ? new Response('{"error":{"code":132001,"message":"Template name does not exist"}}', { status: 400 }) : new Response('{"messages":[{"id":"wamid.1"}]}', { status: 200 });
  };
  const routed = proposalWhatsAppSender(env, doFetch)!;
  const sent = await routed.send(job());
  check(sent.outcome === 'ACCEPTED' && sent.ref === 'wamid.1' && posts.length === 1 && posts[0].url === 'https://api.example/v19.0/123/messages' && posts[0].body.template.name === 'quotation_generated'
    && posts[0].body.template.language.code === 'en' && posts[0].body.template.components[0].parameters.length === 5, 'the link goes through the API with the template');
  check((await routed.send(job({ to: '+919999999999' }))).outcome === 'SKIPPED' && posts.length === 1, 'the template too only reaches test recipients');
  await routed.send(job({ event: 'COUNTER', amount: 2124 }));
  check(posts.length === 2 && posts[1].url === 'https://hooks.example/wa', 'an answer to a negotiation keeps the webhook');
  refuse = true;
  check((await routed.send(job())).outcome === 'FAILED' && posts.length === 3, 'a refused template is a failure: nothing else is tried');
  const alone = proposalWhatsAppSender({ QUOTATION_WHATSAPP_TEMPLATE: 'quotation_generated', QUOTATION_WHATSAPP_WEBHOOK_URL: 'https://hooks.example/wa' } as unknown as NodeJS.ProcessEnv, doFetch)!;
  check((await alone.send(job())).outcome === 'FAILED' && posts.length === 3, 'without the API the link never goes to the webhook');
  check(proposalWhatsAppSender({ QUOTATION_WHATSAPP_WEBHOOK_URL: 'https://hooks.example/wa' } as unknown as NodeJS.ProcessEnv) instanceof ProposalWebhookSender, proposalWhatsAppSender, quotationParameters, 'without the template setting the webhook sends as before');

  // the click: this message's own status, and an honest answer when it was not sent again
  const id = '00000000-0000-4000-8000-000000000001';
  const row = (status: string) => ({ id: 'w', status, detail: null, recipient: '98XXXXXX23', version: 1, attempts: 0 });
  const click = async (answers: string[], resend: boolean) => {
    let runs = 0; const asked: boolean[] = [];
    const repo = { requestWhatsApp: async (_: string, r: boolean) => { asked.push(r); return row(answers[asked.length - 1]); } };
    const r = await new ProposalService(repo as never, {} as never, async () => { runs += 1; }).whatsapp(id, { resend });
    return { r, runs, asked };
  };
  const first = await click(['PENDING', 'ACCEPTED'], false);
  check(first.runs === 1 && first.r.status === 'ACCEPTED' && first.asked[1] === false, 'a click sends once and reads its own status back');
  const soon = await click(['ACCEPTED'], true);
  check(soon.runs === 0 && /not sent again/.test(soon.r.detail ?? ''), 'a resend the database refused is said so');
  if (prev === undefined) delete process.env.AUTOMATION_TEST_RECIPIENTS; else process.env.AUTOMATION_TEST_RECIPIENTS = prev;
})();

console.log(`\n=== QUOTATION PROPOSAL UNIT CHECKS PASSED (${passed}) ===`);
