import { isUnknown } from './languages/words.js';
import { type Folded, find, folded, has, phrases } from './phrases.js';
import { fold, foldWord } from './script.js';

/** Amounts, percentages, durations, counts, times and days of one statement. A number is reported only as it was said: nothing is worked out. */
export type Entity =
  | { type: 'MONEY'; text: string; at: number }
  | { type: 'PERCENT'; text: string; at: number }
  | { type: 'DURATION'; text: string; at: number }
  | { type: 'COUNT'; text: string; noun: string; per: string | null; at: number }
  | { type: 'TIME'; text: string; at: number }
  | { type: 'UNCLEAR'; text: string; at: number };

const words = (list: string) => list.split(' ').map(foldWord);
const NUMBER_WORDS = new Map<string, number>();
const num = (n: number, list: string) => { for (const w of words(list)) NUMBER_WORDS.set(w, n); };
num(1, 'one ek'); num(2, 'two do don be'); num(3, 'three teen tin tran'); num(4, 'four char chaar'); num(5, 'five paanch panch pach'); num(6, 'six chhah cheh saha'); num(7, 'seven saat sat'); num(8, 'eight aath aat ath'); num(9, 'nine nau nav');
num(10, 'ten das daha dus'); num(11, 'eleven gyarah akra agiyar'); num(12, 'twelve barah bara baar'); num(13, 'thirteen terah'); num(14, 'fourteen chaudah'); num(15, 'fifteen pandrah pandhra pandar'); num(16, 'sixteen solah'); num(17, 'seventeen satrah'); num(18, 'eighteen atharah athra');
num(19, 'nineteen unnis'); num(20, 'twenty bees vis vees'); num(21, 'ikkis'); num(22, 'bais'); num(24, 'chaubis'); num(25, 'pachees pachis panchvis pachchees'); num(30, 'thirty tees tis tris trees'); num(35, 'paintis pastis'); num(40, 'forty chalis chalees'); num(45, 'paintalis');
num(50, 'fifty pachas pachaas pannas'); num(60, 'sixty saath sath saith'); num(70, 'seventy sattar'); num(75, 'pachattar pachhattar panchahattar'); num(80, 'eighty assi ainshi'); num(90, 'ninety nabbe navvad');
// the hundreds of Marathi and Gujarati are one word each
num(100, 'ekshe ekso'); num(150, 'deedshe didshe dodhso'); num(200, 'donshe baso basso'); num(250, 'adichshe adhiso'); num(300, 'teenshe tinshe transo'); num(400, 'charshe charso'); num(500, 'pachshe pachashe panchso paanchso'); num(600, 'sahashe chhaso'); num(700, 'saatshe satso'); num(800, 'aathshe athso'); num(900, 'naushe navso');
const TENS = new Set(words('twenty thirty forty fifty sixty seventy eighty ninety'));
const MULTIPLIERS = new Map<string, number>();
for (const [n, l] of [[100, 'hundred sau shambhar shambar'], [1e3, 'thousand thousands k hazaar hazar hajar hajaar hazaron'], [1e5, 'lakh lakhs lac lacs laakh'], [1e7, 'crore crores karod koti']] as const) for (const w of words(l)) MULTIPLIERS.set(w, n);
const HALVES = new Map<string, number>(); // "dedh lakh" = 1.5 lakh
for (const [n, l] of [[1.5, 'dedh deed dodh'], [2.5, 'dhai dhaai adhai adich adhi']] as const) for (const w of words(l)) HALVES.set(w, n);
const PLUS_HALF = new Set(words('saade sade sadhe saadhe')), MINUS_QUARTER = new Set(words('paune pavne')), PLUS_QUARTER = new Set(words('sava savva'));

const CURRENCY = new Set(['₹', ...words('rs inr rupees rupee rupaye rupay rupaya rupayo rupiya rupiye rupyat rupayat rupya rupye rupiyo rupayan rupae rupai rupe rupaiya rupaiye rupyae')]);
const UNITS = new Map<string, string>();
for (const [u, l] of [['day', 'day days din dino dinon divas divasat divsat divsaat divasma divasmaan divaso'], ['week', 'week weeks hafte hafta hafton aathvada athvada athvade aathvade athavde athvadyat athvadiya athvadiyama athvadiyu'], ['month', 'month months mahine mahina mahino mahinon mahinyat mahinya mahinama mahinaa'],
  ['year', 'year years saal varsh varsha varshe varas'], ['hour', 'hour hours ghante ghanta taas kalak kalakma'], ['minute', 'minute minutes minat minit']] as const) for (const w of words(l)) UNITS.set(w, u);
const NOUNS = new Map<string, [string, string]>();
for (const [one, many, l] of [['shop', 'shops', 'shop shops store stores dukan dukaan dukane dukaanein dukano'], ['branch', 'branches', 'branch branches shakha shakhao shakhaein'], ['outlet', 'outlets', 'outlet outlets'], ['clinic', 'clinics', 'clinic clinics'], ['showroom', 'showrooms', 'showroom showrooms'], ['restaurant', 'restaurants', 'restaurant restaurants'], ['staff member', 'staff members', 'staff employee employees karmachari log lok loko manas manso'],
  ['customer', 'customers', 'customer customers client clients grahak grahako'], ['enquiry', 'enquiries', 'enquiry enquiries inquiry inquiries'], ['lead', 'leads', 'lead leads'], ['order', 'orders', 'order orders'], ['message', 'messages', 'message messages'], ['call', 'calls', 'call calls'],
  ['user', 'users', 'user users licence licences license licenses'], ['card', 'cards', 'card cards'], ['product', 'products', 'product products item items'], ['standee', 'standees', 'standee standees'], ['contact', 'contacts', 'contact contacts'], ['member', 'members', 'member members'], ['student', 'students', 'student students'], ['table', 'tables', 'table tables']] as const) for (const w of words(l)) NOUNS.set(w, [one, many]);

const AMBIGUOUS = new Set(words('do be sat')), ENGLISH_NOUN = /^(?:shop|store|branch|outlet|staf|employe|customer|client|enkuir|inkuir|lead|order|mesage|cal|user|licen|card|product|item|stande|contact)/;

const MONEY_TALK = phrases('budget, price*, pricing, cost*, charge*, rate, rates, kharch*, kharcha, paisa|paise|paiso, fees|fee, payment*, advance, amount, package*, plan, discount, spend*, spent, kimmat, kimat, daam, bhav, emi, installment*, instalment*, kist*, deposit, balance, gst, monthly, per month|year, quotation, afford*, invest*, deal, pay|paying|paid');
export const speaksOfMoney = (f: Folded) => has(f, MONEY_TALK);
const PER_MONTH = phrases('per month, monthly, a month, har mahine|mahina, mahine|mahina ka|ke|ki|me|mein|na|no|hai|che, ek mahina|mahine, mahinyala, dar mahin*, mahinana, every month, mahine'), PER_YEAR = phrases('per year, yearly, annual*, per annum, a year, saal ka|ke|ki, varshala, varshe, every year, har saal, salana, saalana, varshik');
const PER_DAY = phrases('per day, daily, a day, every day, roz, roj, rojche|rojcha|rojana, har din, divsala, dar roj, din me|mein, day');
const ONE_TIME = phrases('one time, onetime, ek baar, ekda, ek var'), PER_EACH = phrases('per|each user|message|card|call|lead|shop|branch|outlet|standee|member|student|table|minute');
const UP_TO = phrases('tak, upto, up to, maximum, max, paryant, sudhi, sudhini, not more than, se zyada|jyada nahi, peksha jast nahi, under, within, ke andar'), ABOUT = phrases('about, around, approx*, almost, nearly, lagbhag, karib, kareeb, takriban, jawalpas, sadharan, aasre'), AT_LEAST = phrases('at least, minimum, kam se kam, kamit kami, ochama ocha');
const NOT_MONEY = / (?:number|fone|code|pin|kode|otp|id|year|sal) (?:is |hai |che |ahe |\d)/;
const PLUS_GST = phrases('plus gst, gst extra|alag|vegla|separate|additional, gst .. extra|alag, excluding gst, without gst'), WITH_GST = phrases('including gst, gst included|include, gst ke saath|sath, gst sakat, inclusive .. gst');
const CLOCK = new Set(words('am pm baje vajta vajata vaje vage vagye oclock')), EVENING = phrases('shaam|sham, evening, sandhyakal*, saanje|sanje, afternoon, dopahar, dupari|dupar*, bapore, pm, night, raat*'), MORNING = phrases('subah, morning, sakal*, savare|savar*, am');
const PERCENT = new Set(['%', ...words('percent percentage taka takke pratishat pratishath')]);
const RANGE = new Set(words('to se te thi'));
const MONTHS = /^(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)$/;

export const rupees = (n: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`;
const plain = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);

interface Num { value: number; scaled: boolean; words: boolean; next: number }
function readOne(t: string[], i: number): Num | null {
  const w = t[i];
  if (w === undefined) return null;
  let value: number | null = null, next = i + 1, spelled = false;
  const add = PLUS_HALF.has(w) ? 0.5 : MINUS_QUARTER.has(w) ? -0.25 : PLUS_QUARTER.has(w) ? 0.25 : 0;
  if (add) {
    const inner = t[i + 1] === undefined ? null : /^\d+$/.test(t[i + 1]) ? Number(t[i + 1]) : NUMBER_WORDS.get(t[i + 1]) ?? null;
    if (inner === null || !MULTIPLIERS.has(t[i + 2] ?? '')) return PLUS_QUARTER.has(w) && MULTIPLIERS.has(t[i + 1] ?? '') ? { value: 1.25 * MULTIPLIERS.get(t[i + 1])!, scaled: true, words: true, next: i + 2 } : null;
    value = inner + add; next = i + 2; spelled = true;
  } else if (/^\d+(?:\.\d+)?$/.test(w)) value = Number(w);
  else if (/^\d+(?:\.\d+)?k$/.test(w)) return { value: Number(w.slice(0, -1)) * 1000, scaled: true, words: false, next };
  else if (HALVES.has(w)) { value = HALVES.get(w)!; spelled = true; if (!MULTIPLIERS.has(t[next] ?? '')) return null; }
  else if (NUMBER_WORDS.has(w)) {
    value = NUMBER_WORDS.get(w)!; spelled = true;
    const unit = NUMBER_WORDS.get(t[next] ?? '');
    if (TENS.has(w) && unit !== undefined && unit < 10) { value += unit; next++; }
  }
  if (value === null) return null;
  let scaled = false;
  while (MULTIPLIERS.has(t[next] ?? '')) { value *= MULTIPLIERS.get(t[next])!; next++; scaled = true; }
  return { value: Math.round(value * 100) / 100, scaled, words: spelled, next };
}
/** "one lakh twenty thousand" is one amount */
function readNumber(t: string[], i: number): Num | null {
  const a = readOne(t, i);
  if (!a?.scaled) return a;
  const b = readOne(t, a.next);
  return b?.scaled && b.value < a.value && b.value > 0 && a.value % 1e5 === 0 && b.value < 1e5 ? { ...a, value: a.value + b.value, next: b.next } : a;
}

/** Speech recognition writes "dedh sau se do sau" as "01 50 to 200": the hundred and the fifty of one number, parted. Only where the number after it shows that they belong together. */
const PARTED = /(?<![\d.,])0?1 (\d0) (to|se|te|thi) (\d{3})(?![\d.,]*\d)/g;
const together = (s: string) => s.replace(PARTED, (m, half: string, to: string, end: string) => (100 + Number(half) < Number(end) ? `1${half} ${to} ${end}` : m));
/** "150 to 200" when the statement holds such a number: read so, and always shown to the reader. */
export function partedNumber(romanised: string): string | null {
  const t = together(romanised);
  return t === romanised ? null : /1\d0 (?:to|se|te|thi) \d{3}/.exec(t)![0].replace(/ \w+ /, ' to ');
}
const BESIDE_FIGURE = new Set(words('hai he ahe aahe che chhe sir madam ji only bas sirf tak about around lagbhag karib approx is to ka ke ki'));
/** Nothing but an amount: "20000?", "pachees hazaar rupees". */
export function isBareAmount(romanised: string): boolean {
  const t = fold(romanised.replace(/(\d),(?=\d)/g, '$1').replace(/₹/g, ' ₹ ')).trim().split(' ').filter(Boolean);
  const figure = (w: string) => /^\d+(?:\.\d+)?k?$/.test(w) || NUMBER_WORDS.has(w) || MULTIPLIERS.has(w) || HALVES.has(w) || PLUS_HALF.has(w) || MINUS_QUARTER.has(w) || PLUS_QUARTER.has(w);
  return t.length > 0 && t.length <= 8 && t.every(w => figure(w) || CURRENCY.has(w) || BESIDE_FIGURE.has(w)) && entitiesIn(romanised, true).filter(e => e.type === 'MONEY').length === 1;
}

const near = (t: string[], from: number, to: number) => folded(` ${t.slice(Math.max(0, from), to).join(' ')} `);

/** `moneyAsked`: the statement answers a question about money, so a bare amount in it is one. `moneyBefore`: money was just spoken of, so "20 hazaar" is one. */
export function entitiesIn(romanised: string, moneyAsked = false, moneyBefore = false): Entity[] {
  const text = fold(together(romanised).replace(/(\d),(?=\d)/g, '$1').replace(/₹/g, ' ₹ ').replace(/\/-/g, ' rs ').replace(/%/g, ' % ').replace(/(\d)\s*-\s*(?=\d)/g, '$1 to ').replace(/(\d)([a-z]+)/g, (m, d: string, u: string) => (u === 'k' ? m : /^(?:st|nd|rd|th)$/.test(u) ? `${d} ${u}` : `${d} ${u}`)));
  const t = text.trim().split(' ').filter(Boolean);
  const f = folded(text);
  const money = moneyAsked || speaksOfMoney(f);
  const out: Entity[] = [];
  const gst = has(f, PLUS_GST) ? ' plus GST' : has(f, WITH_GST) ? ' including GST' : '';
  let used = 0; // "15,000 rupees one time": the rupees belong to the 15,000, not to the one
  for (let i = 0; i < t.length;) {
    let first = readNumber(t, i);
    if (!first) { i++; continue; }
    let end = first.next, second: Num | null = null;
    if (RANGE.has(t[end] ?? '')) {
      second = readNumber(t, end + 1);
      if (second && (second.value > first.value || (second.scaled && !first.scaled))) end = second.next; else second = null;
    }
    // "20 to 25 thousand": the first number has the second's thousands
    if (second?.scaled && !first.scaled) { const m = second.value >= 1e7 ? 1e7 : second.value >= 1e5 ? 1e5 : second.value >= 1e3 ? 1e3 : 100; if (first.value * m < second.value) first = { ...first, value: first.value * m, scaled: true }; }
    // "1 lakh <not understood> thousand": half an amount would be a wrong amount
    if (isUnknown(t[end]) && MULTIPLIERS.has(t[end + 1] ?? '') && (first.scaled || first.value >= 1000)) { i = end + 2; used = i; continue; }
    const before = i > used ? t[i - 1] ?? '' : '', after = t[end] ?? '';
    const say = (fmt: (n: number) => string, join = ' to ') => (second ? `${fmt(first!.value)}${join}${fmt(second.value)}` : fmt(first!.value));
    const at = i;
    const digits = !first.words;
    const step = () => { i = Math.max(end, at + 1); used = i; };
    if (PERCENT.has(after)) { out.push({ type: 'PERCENT', text: `${say(plain)}%`, at }); end++; step(); continue; }
    if (CURRENCY.has(before) || CURRENCY.has(after)) { out.push(amount(at, end + (CURRENCY.has(after) ? 1 : 0), say(rupees))); if (CURRENCY.has(after)) end++; step(); continue; }
    const working = /^(?:vorking|busines)$/.test(after) && t[end + 1] !== undefined && UNITS.get(t[end + 1]) === 'day';
    if (working && !first.scaled) { out.push({ type: 'DURATION', text: `${say(plain)} working day${(second?.value ?? first.value) === 1 ? '' : 's'}`, at }); end += 2; step(); continue; }
    // "2500 mahine ka" is 2,500 a month
    if (UNITS.has(after) && !first.scaled && first.value <= (UNITS.get(after) === 'minute' ? 600 : 365)) {
      const u = UNITS.get(after)!; const n = second?.value ?? first.value;
      out.push({ type: 'DURATION', text: `${say(plain)} ${u}${n === 1 ? '' : 's'}`, at }); end++; step(); continue;
    }
    if (CLOCK.has(after) && first.value <= 12.59) {
      const about = near(t, at - 3, end + 1);
      const half = has(about, EVENING) ? ' pm' : has(about, MORNING) ? ' am' : " o'clock";
      out.push({ type: 'TIME', text: `${plain(first.value).replace('.', ':')}${half}`, at }); end++; step(); continue;
    }
    // a counted thing, with at most one word between: "50 new enquiries"
    const nounAt = NOUNS.has(after) ? end : NOUNS.has(t[end + 1] ?? '') && !MULTIPLIERS.has(after) ? end + 1 : -1;
    // "do" and "be" are two in Hindi and Gujarati and everyday words in English; "one more customer" counts nothing
    const nounFits = nounAt >= 0 && (digits || (first.value !== 1 && nounAt === end && !(AMBIGUOUS.has(t[at]) && !first.scaled && ENGLISH_NOUN.test(t[nounAt]))));
    if (nounFits && !(first.scaled && money && nounAt > end)) {
      const [one, many] = NOUNS.get(t[nounAt])!;
      const about = near(t, at - 3, nounAt + 4);
      out.push({ type: 'COUNT', text: say(plain), noun: (second?.value ?? first.value) === 1 ? one : many, per: has(about, PER_DAY) ? 'per day' : has(about, PER_MONTH) ? 'per month' : null, at });
      end = nounAt + 1; step(); continue;
    }
    if (first.scaled && first.value >= 1000 && (money || moneyBefore)) { out.push(amount(at, end, say(rupees))); step(); continue; }
    if (digits && (money || (moneyBefore && first.value >= 500 && !NOT_MONEY.test(f.text))) && first.value >= 100 && first.value < 1e8 && !MONTHS.test(before) && !MONTHS.test(after)) { out.push(amount(at, end, say(rupees))); step(); continue; }
    if ((first.scaled && first.value >= 100) || (digits && first.value >= 1000 && first.value < 1e8 && !(first.value >= 1990 && first.value <= 2100))) out.push({ type: 'UNCLEAR', text: say(plain), at });
    step();
  }
  return out;

  function amount(at: number, end: number, said: string): Entity {
    const beside = near(t, at - 3, at), behind = near(t, end, end + 4), both = near(t, at - 3, end + 4);
    const each = find(both, PER_EACH);
    const per = each ? each[0].replace(/^ \S+/, ' per').replace(/\S+ $/, w => NOUNS.get(w.trim())?.[0] ?? w.trim()) : has(both, PER_MONTH) ? ' per month' : has(both, PER_YEAR) ? ' per year' : has(both, ONE_TIME) ? ' as a one-time charge' : '';
    const how = has(beside, AT_LEAST) ? 'at least ' : has(beside, ABOUT) ? 'about ' : has(near(t, at - 2, at), UP_TO) || has(near(t, end, end + 2), UP_TO) || has(behind, phrases('se zyada|jyada nahi, peksha jast nahi')) ? 'up to ' : '';
    return { type: 'MONEY', text: `${how}${said}${gst}${per}`, at };
  }
}

// ---- days
const PAST = phrases('tha, thi, yesterday, hota, hoti, kale kelel*, hatu, karyu hatu, gaya');
const DAYS: [string, string][] = [['Monday', 'monday somvar somwar somvari somvare somware'], ['Tuesday', 'tuesday mangalvar mangalwar mangalvare mangalvari'], ['Wednesday', 'wednesday budhvar budhwar budhvare budhvari'], ['Thursday', 'thursday guruvar guruwar guruvare guruvari brihaspativar'], ['Friday', 'friday shukravar shukrawar shukravare shukrvar shukravari'], ['Saturday', 'saturday shanivar shaniwar shanivare shanivari'], ['Sunday', 'sunday ravivar raviwar ravivare itvar itwar ravivari']];
const DAY_OF = new Map(DAYS.flatMap(([d, l]) => words(l).map(w => [w, d] as const)));
const BY = phrases('by, tak, paryant, sudhi, before, se pehle');
const MONTH_NAMES: Record<string, string> = { jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June', jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December' };
const NEXT_DAY = phrases('tomorrow, udya, udyaa, aavti kaale, avti kale, kaale, aavtikaale'), KAL = phrases('kal'), AFTER_NEXT = phrases('day after tomorrow, parva, param divse, paramdivse'), PARSO = phrases('parso, parson');
const FUTURE = phrases('will, shall, deta|deti|dete hu|hoon, bhejta|bhejti hu|hoon, karta|karti|karte hu|hoon|hain|hai, dijiye, do, kar do, bhej do, bhejo, karo, karna, milte, baat karte');
const futureWord = / \S+(?:unga|ungi|enge|ega|egi) /;
const WEEK = phrases('next week, agle hafte, agle week, pudhchya aathvad*|athvad*|week, aavta athvadiy*, avta athvadiy*, aavta week, coming week'), MONTH = phrases('next month, agle mahine, agle month, pudhchya mahin*, aavta mahin*, avta mahin*'), TODAY = phrases('today, this evening|afternoon, aaj, aaje, aajach, tonight'), EVENING_BY = phrases('by evening, shaam tak, sham tak, sandhyakali paryant, saanj sudhi, evening tak');

/** The day a statement names, said as in a report. `unclear`: "kal" with nothing that tells tomorrow from yesterday. */
export function dayIn(f: Folded): { text: string; unclear: boolean } | null {
  const by = has(f, BY);
  if (has(f, AFTER_NEXT)) return { text: 'two days later', unclear: false };
  if (has(f, NEXT_DAY)) return { text: 'the following day', unclear: false };
  if (has(f, KAL) || has(f, PARSO)) {
    if (has(f, PAST)) return null;
    const ahead = has(f, FUTURE) || futureWord.test(f.text);
    return { text: has(f, KAL) ? 'the following day' : 'two days later', unclear: !ahead };
  }
  const t = f.text.trim().split(' ');
  for (let i = 0; i < t.length; i++) {
    const day = DAY_OF.get(t[i]);
    if (day) return { text: `${by ? 'by' : 'on'} ${day}`, unclear: false };
    const month = MONTHS.test(t[i]) ? MONTH_NAMES[t[i].slice(0, 3)] : undefined;
    const d = [t[i - 1], t[i - 2], t[i + 1]].find(x => /^\d{1,2}$/.test(x ?? '') && Number(x) >= 1 && Number(x) <= 31);
    if (month && d && (t[i] !== 'may' || t[i - 1] === d)) return { text: `${by ? 'by' : 'on'} ${Number(d)} ${month}`, unclear: false };
    if (/^\d{1,2}$/.test(t[i]) && /^tari(?:kh|k)/.test(t[i + 1] ?? '')) return { text: `${by ? 'by' : 'on'} the ${ordinal(Number(t[i]))}`, unclear: false };
  }
  if (has(f, WEEK)) return { text: 'the following week', unclear: false };
  if (has(f, MONTH)) return { text: 'the following month', unclear: false };
  if (has(f, EVENING_BY)) return { text: 'by the evening', unclear: false };
  if (has(f, TODAY)) return { text: 'the same day', unclear: false };
  return null;
}
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
