/**
 * The short words of the client's proposal. Nothing here is researched or stored: the saved research and the recommended services stay as they are,
 * and this file only decides how few words the page needs for them.
 *
 * hooksFor: the catchy line above a recommended service, by service and trade. A recommendation may come from the catalogue instead of a researched
 * problem, so a line only ever asks or states something generally true; it never says that this business does something badly.
 * brief: a research point in at most 12 words, its own.
 */
type Lines = { any: string; line: string } & Partial<Record<string, string>>;
/** The first match wins, so the narrower names come before the wider ones. */
const SERVICES: [RegExp, Lines][] = [
  [/template approval/i, { any: "Waiting for approval shouldn't feel like exam results!", line: 'Campaign templates approved, without the back-and-forth.' }],
  [/blue tick/i, { any: 'Even celebrities show ID. Does your brand?', line: 'A verified badge customers can trust.' }],
  [/api registration/i, { any: 'Even your WhatsApp deserves an official ID!', line: 'Your verified WhatsApp Business number, set up.' }],
  [/chat ?bot/i, { any: "Your business sleeps. Customer enquiries don't!", line: 'Instant replies. Day and night.',
    jewellery: 'Gold never sleeps. Should your customer replies?', restaurant: "Midnight cravings don't wait for morning replies!", bakery: "Cake cravings strike at midnight. Who's replying?",
    retail: 'Your shop is open. Is your WhatsApp asleep?', fitness: "Don't let customer enquiries skip leg day!", education: "Don't let student enquiries miss their admission!",
    healthcare: "Patient questions don't follow clinic hours!", salon: "Bad hair days don't wait for opening hours!", fashion: "Fashion emergencies don't wait for morning replies!",
    realestate: 'Dream homes get searched at midnight. Who answers?', hospitality: 'Guests never check the clock before asking!', automobile: "Test-drive dreams don't wait for showroom hours!" }],
  [/petpooja/i, { any: 'Orders flying in? Let the updates serve themselves!', line: 'Petpooja billing connected to automatic order updates.' }],
  [/shopify/i, { any: '"Where\'s my order?" Let Shopify answer that!', line: 'Order and delivery updates, sent automatically.' }],
  [/tally/i, { any: "Chasing invoices is nobody's favourite sport!", line: 'Invoices and payment reminders, straight from Tally.' }],
  [/gold rate/i, { any: "Is your phone the town's gold-rate helpline?", line: "Today's gold rate, sent automatically." }],
  [/bishi/i, { any: "Collecting bishi payments shouldn't be a daily workout!", line: 'Automatic reminders for your gold savings scheme.' }],
  [/instagram panel/i, { any: 'Instagram inbox, or a lost-and-found box?', line: 'Answer Instagram and WhatsApp from one panel.' }],
  [/\brcs\b/i, { any: 'Plain messages are so last season!', line: "Rich, branded messages in the phone's own app." }],
  [/\bsms\b|text message/i, { any: 'No internet? Your offer can still arrive!', line: 'Reach customers by SMS, even without WhatsApp.' }],
  [/calling|\bcalls?\b/i, { any: 'Too many calls, too few hands?', line: 'More conversations. Less manual work.',
    healthcare: 'Phone ringing, patient waiting. Need an extra hand?', restaurant: 'One hand on the tawa, one on the phone?', salon: 'Scissors in one hand, phone in the other?',
    realestate: 'Showing one flat while three buyers call?', education: 'Admission season, or phone-ringing season?' }],
  [/booking|appoint/i, { any: "Booking a slot shouldn't need ten messages!", line: 'Customers book easily. Reminders go automatically.',
    salon: "Good hair days shouldn't depend on missed calls!", healthcare: 'Your appointments need care too!', fitness: "Your trainers count reps. Who's counting bookings?" }],
  [/\bai ?qr\b|\bqr\b/i, { any: 'Your customers leave smiling. Do their reviews follow?', line: 'Scan to review, message and pay.',
    jewellery: 'Customers love the sparkle. Does Google know?', restaurant: 'Compliments reach the chef. Do they reach Google?', bakery: 'They loved the cake. Did Google hear?',
    salon: 'They love the new look. Does Google know?', retail: 'Happy shoppers walk out. Do their reviews stay?' }],
  [/sales automation|follow.?up/i, { any: '"I\'ll call back later." Famous last words?', line: 'Every enquiry followed up, automatically.',
    fashion: 'Your collection is trending. Are your sales?', retail: 'Window shoppers today. Forgotten by tomorrow?', salon: "Loved the haircut. When's the next one?" }],
  [/crm integration/i, { any: 'Your CRM and WhatsApp should really talk!', line: 'Your messages, connected to your own CRM.' }],
  [/\bcrm\b/i, { any: 'Is your customer list hiding in a notebook?', line: 'Every customer and follow-up in one place.' }],
  [/web ?site|landing page/i, { any: 'Customers are searching. Playing hide-and-seek?', line: 'Get discovered. Get more enquiries.',
    jewellery: 'Your jewellery sparkles. Does your online presence?', restaurant: 'Great food deserves more than an empty table!', bakery: 'Your cakes look delicious. Can Google smell them?',
    salon: 'Your styling turns heads. Does your online look?', healthcare: 'Patients google everything. Can they find you?', realestate: "Great properties shouldn't have invisible listings.",
    education: 'Top marks in class. What about Google search?', retail: 'Your shop window shines. Is your online one lit?', fitness: 'You build strong bodies. How strong is your online presence?',
    fashion: 'Your collection is runway-ready. Is your online look?', hospitality: 'Your guests deserve a five-star digital experience!', automobile: 'Your cars turn heads. Does your online presence?',
    technology: 'You build the future. Is your website there yet?', manufacturing: 'Your machines work hard. Does your online presence?' }],
  [/google|\bgbp\b|business profile|\bseo\b/i, { any: 'If Google Maps had favourites, would you be one?', line: 'An up-to-date listing, with reviews answered.' }],
  [/social media/i, { any: 'Is your Instagram posting, or just posing?', line: 'Regular posts and reels, planned for you.' }],
  [/\bads?\b|advert/i, { any: 'Word of mouth is great. Word of click?', line: 'Ads that open a WhatsApp chat with you.' }],
  [/whatsapp/i, { any: 'Customers live on WhatsApp. Does your business?', line: 'Chats, replies and reminders in one place.' }]
];

const words = (x: string) => x.split(/\s+/).filter(Boolean);
/** The research's own fixed sentences (server/ba/researchRecommend.ts), said shorter with the same meaning and the same caution. */
const KNOWN: [RegExp, string][] = [
  [/^customers who search for the business may have no page/i, 'Searching customers may not find your own page'],
  [/^customers who prefer whatsapp may have no direct way/i, 'Your website may have no direct WhatsApp chat'],
  [/^questions outside working hours may wait/i, 'After-hours questions may wait for a reply'],
  [/^the business may be harder to find on maps/i, 'May be harder to find on Google Maps'],
  [/^a quiet profile gives visitors little reason/i, 'A livelier social profile would build more trust'],
  [/^visits from advertising cannot be measured/i, 'Website visits from ads cannot be measured yet'],
  [/^appointments may depend on phone calls/i, 'Appointments may depend on calls and messages']
];
/** Where a sentence may stop; what follows must not turn its meaning round ("..., but nobody answers"). */
const STOP = /[,;] |\. | [-–—] | \(| (?=(?:which|because|with|so) )/g;
const TURNS = /^(?:but|yet|though|although|however|except|unless|only|not|no|without|instead|if|when|while)\b/i;
const OPENS = /^(?:although|though|while|when|if|despite|as|since|because|unlike|in|for|with|without|not|unless)\b/i;
const tidy = (x: string) => x.trim().replace(/[\s.,;:]+$/, '');

function shorten(text: string, max: number): string {
  const x = tidy(text);
  if (words(x).length <= max) return x;
  let best = '';
  if (!OPENS.test(x)) for (const m of x.matchAll(STOP)) {
    const head = x.slice(0, m.index), n = words(head).length;
    if (n > max) break;
    if (n >= 3 && !TURNS.test(x.slice(m.index! + m[0].length))) best = head;
  }
  return best ? tidy(best) : `${tidy(words(x).slice(0, max - 1).join(' ').replace(/\s(?:and|or|the|a|an|of|to|in|on|for|with|is|are|from|by)$/i, ''))}…`;
}

/** A research point in at most 12 of its own words. `named`: what stands before the colon is a name (a competitor) and stays. */
export function brief(text: string, named = false): string {
  const x = text.trim();
  for (const [re, short] of KNOWN) if (re.test(x)) return short;
  const i = x.indexOf(': ');
  if (i <= 0 || i >= 80) return shorten(x, 12);
  const title = x.slice(0, i), detail = x.slice(i + 2), n = words(title).length;
  if (/^opportunity$/i.test(title)) return shorten(detail, 12);
  // a heading that says it all stands alone; one or two words ("Online booking") need what was found
  if (!named && n >= 3 && n <= 12) return title;
  return `${title}: ${shorten(detail, Math.max(5, 12 - n))}`;
}

/**
 * The hookline and the one-line solution of each recommended service, no line used twice. A service this file does not know, and a problem that has
 * no Amuwa product, keeps the research's own words.
 */
export function hooksFor(offers: { service: string; challenge: string; benefit: string | null; noProduct?: boolean }[], trade: string): { hook: string; line: string }[] {
  const used = new Set<string>();
  return offers.map(o => {
    const s = o.noProduct ? undefined : SERVICES.find(([re]) => re.test(o.service))?.[1];
    const own = brief(o.challenge || o.benefit || o.service);
    const hook = [s?.[trade], s?.any, own].find((h): h is string => !!h && !used.has(h)) ?? own;
    used.add(hook);
    return { hook, line: s?.line ?? (o.challenge && o.benefit ? shorten(o.benefit, 10) : '') };
  });
}

/** "Your jewellery sparkles. Does your online presence?" as its set-up and its punchline. */
export const punch = (hook: string): [string, string] => { const m = /^(.+?[.?!]"?) (.+)$/.exec(hook); return m ? [m[1], m[2]] : [hook, '']; };
export const ALL_HOOKS = SERVICES.map(([, l]) => l);
