import { dayIn, entitiesIn, isBareAmount, partedNumber, speaksOfMoney, type Entity } from './entities.js';
import { DICTIONARY, dictionaryLanguage, OF_ASSAMESE } from './languages/index.js';
import * as X from './lexicon.js';
import { find, type Folded, folded, has, type Phrases } from './phrases.js';
import { DEVANAGARI, fold, foldWord, GUJARATI, romanise, spokenWords, UNSUPPORTED_SCRIPT } from './script.js';
import type { DetectedLanguage, SpeakerRole, SummaryCorrection, SummaryFlag, Utterance } from './types.js';
import { namesIn, type TermHit } from './vocabulary.js';

/** One statement of the meeting and the facts the rules find in it. A fact keeps the statement it came from: nothing is written without one. */
export interface Statement { text: string; roman: string; f: Folded; role: SpeakerRole; speaker: string | null; question: boolean; seq: number; /** the utterance it belongs to */ turn: number; /** words that were nearly a known name: as heard, as read */ near: [string, string][] }
export type FactKind =
  | 'SECTOR' | 'HAS' | 'HANDLES' | 'PROBLEM' | 'SPEND'
  | 'WANT' | 'WANT_COUNT' | 'NOT_WANTED' | 'ASK' | 'EXPLAIN' | 'EXPLAIN_PRODUCT' | 'NOT_OFFERED' | 'QUOTE'
  | 'ASK_PRICE' | 'ASK_TIME' | 'BUDGET' | 'OVER_BUDGET' | 'PRICE' | 'COUNTER' | 'DISCOUNT_ASKED' | 'DISCOUNT_OFFERED' | 'ADVANCE' | 'BALANCE' | 'INSTALMENT' | 'TAX' | 'AMOUNT' | 'TIMELINE'
  | 'DEADLINE' | 'OBJECTION' | 'CONSULT' | 'AGREE' | 'REQUEST' | 'PROMISE' | 'CLIENT_PROMISE';
export interface Fact { kind: FactKind; id: string; text: string; role: SpeakerRole; st: Statement; day?: string; product?: string; custom?: boolean }

const CONNECTIVE = /\s+(?=(?:but|and|so then|however|also|lekin|magar|parantu|aur|ani|aani|ane|लेकिन|मगर|और|आणि|पण|परंतु|અને|પણ|પરંતુ)\s)/i;
const PART = new RegExp(`(?<=[^\\d],)\\s+|(?<=\\d,)\\s+(?=\\D)|${CONNECTIVE.source}`, 'i');
const LONG = 16;
const BUT = /^(?:but|lekin|magar|parantu|लेकिन|मगर|पण|परंतु|પણ|પરંતુ)\s/i, FIGURE = /[\d०-९૦-૯]|\b(?:hazaa?r|thousand|lakhs?)\b|हज़?ार|लाख|હજાર|લાખ/i, PROMISED = /\b(?:i will|we will|i'll|we'll|\S+(?:unga|ungi|enge))\b/i;
const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** "Mujhe automation chahiye aur mere daily 200 enquiries aate hain": the wish is complete, and what follows is a figure of their own business, not part of the wish. */
const FIGURES_OF_OWN = /^ (?:and|aur|ani|ane) (?:our|my|we (?:have|get|receive)|i (?:have|get|receive)|mera|mere|meri|hamar[aei]|hamare|humar[aei]|amch\S+|maz\S+|amar[aeiou]\S*|mar[aeiou]) /;
function tells(before: string, after: string): boolean {
  if (count(before) < 3 || count(after) < 4 || !FIGURE.test(after)) return false;
  return FIGURES_OF_OWN.test(fold(romanise(after))) && has(folded(fold(romanise(before))), X.WANT);
}
/** Sentences; a long run without punctuation (captions have little) is parted at its connectives. */
export function statementsOf(u: Utterance, turn: number, seq: () => number): Statement[] {
  const sentences = u.text.split(/(?<=[?!।۔؟])\s*|(?<=[^\d\s.][.])\s+|(?<=\d\.)\s+(?=\p{Lu})|\n+/u).map(s => s.trim()).filter(Boolean)
    // "Rs. 25,000" and "Mr. Shah" are not two sentences
    .reduce<string[]>((all, s) => { const p = all[all.length - 1]; if (p && /(?:^|\s)(?:rs|mr|mrs|ms|dr|no|approx|रु)\.$/i.test(p)) all[all.length - 1] = `${p} ${s}`; else all.push(s); return all; }, []);
  return sentences.flatMap(s => {
    const parts: string[] = [], long = count(s) > LONG;
    for (const p of s.split(PART)) {
      const last = parts[parts.length - 1];
      // "the API is 15,000 and AI Calling 25,000", "I will send it tomorrow and I will call on Friday": each side has its own figure or day
      const own = last !== undefined && (BUT.test(p) ? count(p) >= 3 && count(last) >= 3 : (FIGURE.test(last) && FIGURE.test(p) && count(p) >= 3 && count(last) >= 3) || (PROMISED.test(last) && PROMISED.test(p)) || tells(last, p) || (long && count(last) >= 4 && count(p) >= 4));
      if (last === undefined || own) parts.push(p); else parts[parts.length - 1] = `${last} ${p}`;
    }
    return parts;
  }).map(text => statement(text, u, seq(), turn));
}
function statement(text: string, u: Pick<Statement, 'role' | 'speaker'>, seq: number, turn: number): Statement {
  const near: [string, string][] = [], roman = romanise(text, (from, to) => near.push([from, to])), f = folded(fold(roman));
  return { text, roman, f, role: u.role, speaker: u.speaker, question: /[?؟]\s*$/.test(text) || X.QUESTION_START.test(f.text) || has(f, X.QUESTION), seq, turn, near };
}
/**
 * "Hamaara budget hai" ... "20000": speech recognition closes a sentence at a pause. An amount alone goes with the sentence before it when the same person said
 * that sentence just before and it speaks of a budget or a price without an amount. `joined` are the ones put together: the reader is told.
 */
function joinAmounts(all: Statement[]): { statements: Statement[]; joined: Set<Statement> } {
  const statements: Statement[] = [], joined = new Set<Statement>();
  for (const st of all) {
    const last = statements[statements.length - 1];
    if (last && last.speaker !== null && last.speaker === st.speaker && st.turn - last.turn <= 1 && !last.question && count(last.text) <= 10 && (has(last.f, X.BUDGET) || has(last.f, X.PRICE_TALK)) && !has(last.f, X.NOT)
      && !entitiesIn(last.roman, true).length && isBareAmount(st.roman)) {
      const whole = statement(`${last.text.replace(/[\s.,।]+$/, '')} ${st.text}`, last, last.seq, st.turn);
      statements[statements.length - 1] = whole; joined.add(whole);
    } else statements.push(st);
  }
  return { statements, joined };
}

const p = (s: string): Phrases => s.split(',').flatMap(x => X.phrasesOf(x));
const OFFERS = p('we provide,we offer,our service*,our product*,our plan*,our package*,our team,our company,your budget,your business,your requirement*,aap ka|ki|ke,aapka,aapki,tumcha,tumchi,tamaro,tamari,hum provide,amhi deto,ame aapie');
const OWN = p('my,our,mera,meri,mere,hamara,hamari,hamare,humara,humari,mujhe,hame,hum,ham,majhe,maze,maje,hamein,humein,hume,amhala,aamhala,amche,amchya,aamche,mala,maza,majha,majhi,amcha,amchi,aamcha,mane,amne,amare,amaru,amari,maro,maru,mari,i have,we have,we need,i need,i want,we want');
const HAVE = p('we have,i have,we are having,hamare paas,hamare pass,humare paas,mere paas,mere pass,amchya kade,amchyakade,mazya kade,mazyakade,amari pase,mari pase');
const PREMISES = /^(?:shops?|branch(?:es)?|outlets?|clinics?|showrooms?|restaurants?|staff(?: members?)?|students?|members?)$/;
const UNAVAILABLE = p('not available|possible|supported|included|provide|offer|support,dont provide|offer|support|have,do not provide|offer|support,cannot provide|do|offer|support,nahi milega|milegi|hota|hoti|hoga|hogi|karte|dete|milta|milti,available nahi,possible nahi,shamil nahi,included nahi,milnar nahi,hot nahi,kart nahi,det nahi,nathi malse|malshe|karta|aapta|thatu,available nathi,possible nathi');
const SETUP_NAMED = p('setup,set up,implement*,install*,live,go live,activat*,onboard*');
const COUNTER = p('final,last,possible,de do|dijiye,kar do|dijiye|dya|do,karo,me|mein karo|kar|de|do|final,can you do|make,make it,manage,karun dya,madhe kara|karun|dya,ma kari|aapo|karo');
const MONEY_FACTS = new Set<FactKind>(['BUDGET', 'OVER_BUDGET', 'PRICE', 'COUNTER', 'AMOUNT', 'SPEND', 'ADVANCE', 'BALANCE', 'ASK_PRICE', 'DISCOUNT_ASKED', 'DISCOUNT_OFFERED']);
const foldedSet = (s: string) => new Set(s.split(' ').map(foldWord));
const DENIAL = foldedSet('not no nahi nahin nai nahiye nathi naka nako nahit nay');
const OF_BUSINESS = foldedSet('a an the in is into ka ki ke cha chi che chya ch no nu ni na business dhandha dhanda vyavsay vyapar shop dukan work kaam kam line sector field type'), CLOSING = foldedSet('hai he hain aahe ahe ahet aahet chhe che ye na re sir madam ji actually');
/**
 * "My hotel business, no" / "we are not a restaurant": the denial is about the business itself. Nothing but its small words may stand between the two, and nothing
 * may follow, so "my restaurant has no website" and "hotel nahi chalta" are not denials.
 */
function deniedBusiness(f: Folded, words: Phrases): boolean {
  const m = find(f, words);
  if (!m) return false;
  const after = f.text.slice(m.index + m[0].length).split(' ').filter(Boolean), before = f.text.slice(0, m.index).split(' ').filter(Boolean);
  // Gujarati "no" is "of": a denial only when nothing but closing words comes after it
  while (after.length && OF_BUSINESS.has(after[0]) && (!DENIAL.has(after[0]) || (after.length > 1 && !CLOSING.has(after[1])))) after.shift();
  if (after.length && DENIAL.has(after[0]) && after.slice(1).every(x => CLOSING.has(x))) return true;
  while (before.length && OF_BUSINESS.has(before[before.length - 1]) && !DENIAL.has(before[before.length - 1])) before.pop();
  return before.length > 0 && before[before.length - 1] === foldWord('not');
}
/** "... nahi hai | my budget is 25,000": speech without full stops runs two sentences together. The denial belongs to the first one; the budget was stated, not exceeded. */
const BUDGET_AFTER_DENIAL = / (?:not|no|nahi|nathi|nahit|nai)(?: (?:hai|ahe|aahe|che|na|sir|madam|ji))? (?:my|our|mera|mere|hamara|humara|maza|majha|majhe|amcha|amche|amaru|maru|maro)(?: (?:monthly|total|only))? budget (?!(?:\S+ ){0,8}?(?:not|no|nahi|nathi|nahit|nai) )/;
const actionOf = (st: Statement) => X.ACTIONS.filter(a => has(st.f, a.words));

export interface Found { statements: Statement[]; facts: Fact[]; flags: SummaryFlag[]; corrections: SummaryCorrection[] }

export function findFacts(utterances: Utterance[]): Found {
  let n = 0;
  const { statements, joined } = joinAmounts(utterances.flatMap((u, i) => statementsOf(u, i, () => n++)));
  const facts: Fact[] = [], flags: SummaryFlag[] = [], corrections: SummaryCorrection[] = [];
  const correct = (c: SummaryCorrection) => { if (!corrections.some(x => x.from === c.from && x.to === c.to)) corrections.push(c); };
  const flag = (kind: SummaryFlag['kind'], message: string, quote?: string) => { if (!flags.some(x => x.message === message && x.quote === quote)) flags.push({ kind, message, quote }); };
  // the last question, for the bare answers ("What is your budget?" - "25,000")
  let asked: { money: boolean; budget: boolean; time: boolean; seq: number; role: SpeakerRole } | null = null;

  const assamese = statements.some(st => OF_ASSAMESE.test(st.text));
  let moneyAt = -99;
  let wished = -99;

  for (const st of statements) {
    if (UNSUPPORTED_SCRIPT.test(st.text)) { flag('LANGUAGE', 'This part is in a language the engine does not know. It is not in the summary.', st.text); continue; }
    if (DICTIONARY.has(st.text)) flag('LANGUAGE', `Part of this meeting was in ${dictionaryLanguage(st.text, assamese)}. The CRM's dictionary for it is new and has not been checked by a speaker yet: compare the summary with the transcript.`);
    if (has(st.f, X.TROUBLE)) flag('INCOMPLETE', 'The connection or the sound was poor here, so something may be missing.', st.text);
    if (joined.has(st)) flag('UNCLEAR', 'This was said in two parts and was put together. Please check the amount.', st.text);
    const parted = partedNumber(st.roman);
    if (parted) flag('UNCLEAR', `This was read as ${parted}. Please check the numbers, and what they stand for.`, st.text);
    const before = facts.length;
    for (const [from, to] of st.near) correct({ from, to: X.NAME_OF[to] ?? to });
    const names = namesIn(st.f, spokenWords(st.roman), correct);
    const role = st.role !== 'UNKNOWN' ? st.role : guess(st, names);
    const add = (kind: FactKind, id: string, text: string, more: Partial<Fact> = {}) => { facts.push({ kind, id, text, role, st, ...more }); };
    const answers = asked && st.seq - asked.seq <= 3 && (asked.role !== role || role === 'UNKNOWN') ? asked : null;
    const entities = entitiesIn(st.roman, !!answers?.money, st.seq - moneyAt <= 4);
    const products = names.filter(x => x.product).map(x => x.name);
    const not = has(st.f, X.NOT);
    const topics = topicsOf(st, products);
    const day = dayIn(st.f), time = entities.find(e => e.type === 'TIME');
    const when = [day?.text, time ? `at ${time.text}` : ''].filter(Boolean).join(' ') || undefined;
    const actions = actionOf(st).filter(a => !(a.id === 'details' && products.includes('Google Business Profile')));

    if (role === 'CLIENT') client(); else associate();
    amounts();
    const said = facts.slice(before);
    if (said.some(x => MONEY_FACTS.has(x.kind) && x.text.startsWith('₹') || /₹/.test(x.text))) { moneyAt = st.seq; if (asked?.money) asked = null; }
    if (said.some(x => x.kind === 'WANT')) wished = st.seq;
    if (st.question || (has(st.f, X.TELL) && (speaksOfMoney(st.f) || has(st.f, X.BUDGET) || has(st.f, X.TIME_ASK)))) asked = { money: speaksOfMoney(st.f) || has(st.f, X.PRICE_ASK), budget: has(st.f, X.BUDGET), time: has(st.f, X.TIME_ASK), seq: st.seq, role };
    if (facts.length === before && role === 'CLIENT' && !parted) leftOver();

    function client() {
      const problems = X.PROBLEMS.filter(x => has(st.f, x.words) && !(x.id === 'spreadsheet' && has(st.f, X.CONNECT)));
      if (!st.question) {
        for (const x of problems) add('PROBLEM', x.id, x.en);
        if (has(st.f, X.OWN_BUSINESS) || (has(st.f, OWN) && !has(st.f, X.WANT))) for (const x of X.SECTORS) if (has(st.f, x.words)) {
          // "my hotel business, no": never turned into "has a hotel business". The recogniser may also have heard "nahi" for "aahe", so a person decides
          if (deniedBusiness(st.f, x.words)) flag('UNCLEAR', `The transcript says that ${x.en} is not the client's business. One word may have been misheard: please check, and add the business if it matters.`, st.text);
          else add('SECTOR', x.id, x.en);
        }
      }
      for (const x of X.OBJECTIONS) if (has(st.f, x.words) && !(x.id === 'price' && has(st.f, X.PRICE_ASK) && !/ (?:mehenga|mahanga|expensive|costly) /.test(st.f.text)) && !(x.id === 'not-interested' && (products.length || topics.length))) add('OBJECTION', x.id, x.en);
      const consult = X.CONSULT.find(x => has(st.f, x.words));
      if (consult && !st.question) add('CONSULT', consult.id, consult.en);
      const agrees = !not && !st.question && has(st.f, X.AGREE) && !has(st.f, X.CONDITION) && !(entities.some(e => e.type === 'MONEY') && has(st.f, COUNTER));
      if (agrees) add('AGREE', 'agree', 'agreed to proceed');

      const wants = has(st.f, X.WANT), unwanted = has(st.f, X.NOT_WANTED) || (st.seq - wished === 1 && / (?:but|and|lekin|magar|par|pan) (?:not|no) /.test(st.f.text.slice(0, 14)));
      const requested = !not && !agrees && has(st.f, X.REQUEST) ? actions.filter(a => a.id !== 'advance' && a.id !== 'documents' && !(a.id === 'confirm') && !(a.id === 'call' && has(st.f, X.DUTY))) : [];
      const promised = !st.question && !not && (has(st.f, X.PROMISE) || X.PROMISE_WORD.test(st.f.text)) ? actions.filter(a => a.clientDoing) : [];
      if (promised.length) {
        const main = promised.find(a => a.id !== 'confirm') ?? promised[0];
        add('CLIENT_PROMISE', main.id, main.clientDoing!, { day: when }); vague();
      } else for (const a of requested.slice(0, 2)) { add('REQUEST', a.id, a.thing, { day: when, custom: a.id === 'quotation' && has(st.f, X.CUSTOM) }); vague(); }
      const linked = has(st.f, X.CONNECT) ? X.SOFTWARE.filter(x => has(st.f, x.words)) : [];
      const things = [...products.map(x => [x, x] as const), ...topics.map(t => [t.id, t.en] as const).filter(([id]) => !linked.some(l => l.id === 'website-link' && id === 'website')), ...linked.map(l => [`link-${l.id}`, `integration with ${l.en}`] as const)]
        // "follow-ups are a problem" is not a wish for follow-up management
        .filter(([id]) => !problems.some(x => x.id === id) || wants);
      // "kitne din lagenge": how long, not how much
      const priceAsked = has(st.f, X.PRICE_ASK) && !(has(st.f, X.TIME_ASK) && !speaksOfMoney(st.f)) && !entities.some(e => e.type === 'MONEY');
      if (priceAsked) add('ASK_PRICE', products[0] ?? 'price', products.length ? `the price of ${products.join(' and ')}` : 'the pricing');
      if (has(st.f, X.TIME_ASK) && (st.question || wants)) add('ASK_TIME', 'time', 'how long the implementation would take');
      // "next week tak complete hona chahiye", "we need it in seven working days": when they want it, which nobody has promised
      const within = entities.find(e => e.type === 'DURATION');
      if (wants && !not && !st.question && !requested.length && !promised.length && has(st.f, X.FINISH) && (within || (day && !day.unclear)))
        add('DEADLINE', 'deadline', within ? `within ${within.text}` : `${/^(?:by|on) /.test(day!.text) ? day!.text.replace(/^on /, 'by ') : `by ${day!.text}`}`);
      const kind: FactKind | null = unwanted ? 'NOT_WANTED' : wants ? 'WANT' : not ? null : st.question ? 'ASK' : null;
      if (kind && !(priceAsked && kind === 'ASK')) for (const [id, en] of things) add(kind, id, en);
      if (kind === 'WANT' || requested.length) for (const e of entities) if (e.type === 'COUNT' && !e.per && !/^(?:members?|students?|clinics?|showrooms?|restaurants?|shops?|branch(?:es)?|outlets?|staff members?|customers?|enquir(?:y|ies)|leads?)$/.test(e.noun)) add('WANT_COUNT', e.noun, `${e.text} ${e.noun}`);
      // "we have two shops and we need a CRM": what they have stands beside what they want
      if (!st.question && (kind !== 'WANT' || has(st.f, HAVE))) for (const e of entities) if (e.type === 'COUNT') {
        if (kind === 'WANT' && !PREMISES.test(e.noun)) continue;
        if (/^(?:standee|card|user)/.test(e.noun)) continue;
        const held = /^(?:shop|branch|outlet|staff|product|contact|clinic|showroom|restaurant|member|student|table)/.test(e.noun) || (/^customer/.test(e.noun) && !e.per);
        add(held ? 'HAS' : 'HANDLES', e.noun, `${e.text} ${e.noun}${e.per && !held ? ` ${e.per}` : ''}`);
      }
    }

    function associate() {
      const promised = !st.question && !not && (has(st.f, X.PROMISE) || X.PROMISE_WORD.test(st.f.text)) ? actions : [];
      if (promised.length) {
        // "I will share the quotation and the details": the first two; "will call" beside a quotation is how it is sent
        for (const a of promised.filter(x => x.id !== 'advance').slice(0, 2)) { add('PROMISE', a.id, a.doing, { day: when, custom: a.id === 'quotation' && has(st.f, X.CUSTOM) }); }
        vague();
      }
      if (st.question && role === 'ASSOCIATE') return;
      const things = [...products.map(x => ['EXPLAIN_PRODUCT', x, x] as const), ...topics.map(t => ['EXPLAIN', t.id, t.en] as const)];
      if (not) {
        if (has(st.f, X.GUARANTEE)) add('NOT_OFFERED', 'guarantee', 'a guarantee of results');
        if (has(st.f, UNAVAILABLE)) for (const [, id, en] of things) add('NOT_OFFERED', id, en);
        return;
      }
      if (!promised.length) for (const [kind, id, en] of things) add(kind, id, en);
      else for (const [kind, id, en] of things) if (kind === 'EXPLAIN_PRODUCT') add(kind, id, en);
      const durations = entities.filter((e): e is Extract<Entity, { type: 'DURATION' }> => e.type === 'DURATION');
      if (durations.length && !entities.some(e => e.type === 'MONEY') && (answers?.time || has(st.f, X.SETUP))) add('TIMELINE', 'timeline', `${durations[0].text}${has(st.f, X.DELIVERY) ? ' for delivery' : has(st.f, SETUP_NAMED) ? ' for the setup' : ''}`);
    }

    function amounts() {
      const product = products.length === 1 ? products[0] : undefined;
      let explained = false;
      // "par chij hajar rupaye": money was named, the figure was not understood. Never left out in silence
      if (!entities.some(e => e.type === 'MONEY' || e.type === 'UNCLEAR') && (/ (?:haza*r|hajar|lakh|thousand|rupees|rup(?:ae|ai|ay|aye|aya|iya|iye|ye|aiya|aiye)) /.test(st.f.text) || / x+[a-z]*a[a-z]* (?:hajar|lakh|kror|sau|rupis) /.test(st.f.text) || (DICTIONARY.has(st.text) && has(st.f, X.BUDGET) && / x+[a-z]*a[a-z]* /.test(st.f.text))) && !st.question) flag('UNCLEAR', 'An amount was said here, but it could not be read. Check it and add it yourself.', st.text);
      if (role !== 'CLIENT' && !st.question && !entities.some(e => e.type === 'DURATION') && / x+[a-z]*a[a-z]* (?:vorking )?(?:din|days?|divas) /.test(st.f.text) && has(st.f, X.SETUP)) flag('UNCLEAR', 'A number of days was said here, but it could not be read. Check it and add it yourself.', st.text);
      for (const e of entities) {
        if (e.type === 'UNCLEAR') { flag('UNCLEAR', `The number ${e.text} was said, but not what it stands for. It is not in the summary.`, st.text); continue; }
        if (e.type !== 'MONEY' && e.type !== 'PERCENT') continue;
        explained = true;
        const t = e.text;
        if (e.type === 'PERCENT' && / gst /.test(st.f.text)) { add('TAX', t, t); continue; }
        if (has(st.f, X.ADVANCE)) { add('ADVANCE', t, t); continue; }
        if (has(st.f, X.BALANCE)) { add('BALANCE', t, t); continue; }
        if (has(st.f, X.DISCOUNT) && (e.type === 'PERCENT' || !/ (?:best|last|final) price /.test(st.f.text))) { add(role === 'CLIENT' ? 'DISCOUNT_ASKED' : 'DISCOUNT_OFFERED', t, t); continue; }
        if (e.type === 'PERCENT') { flag('UNCLEAR', `${t} was said, but not of what. It is not in the summary.`, st.text); explained = false; continue; }
        if (has(st.f, X.INSTALMENT)) { add('INSTALMENT', t, t); continue; }
        if (role === 'UNKNOWN') { add(answers?.money || has(st.f, X.PRICE_TALK) ? 'PRICE' : 'AMOUNT', t, t, { product }); continue; }
        if (role === 'CLIENT') {
          const budget = has(st.f, X.BUDGET) || !!answers?.budget;
          if (budget && not && !BUDGET_AFTER_DENIAL.test(st.f.text) && !/^up to /.test(t)) { add('OVER_BUDGET', t, t); continue; }
          if (budget) add('BUDGET', t, t);
          else if (st.question) add('ASK_PRICE', t, `an amount of ${t}`);
          else if (has(st.f, X.PAST_SPEND)) add('SPEND', `past ${t}`, `${t} in the past`);
          else if (has(st.f, X.CURRENT_SPEND)) add('SPEND', t, t);
          else if (has(st.f, COUNTER)) add('COUNTER', t, t);
          else add('AMOUNT', t, t);
        } else if (st.question || (has(st.f, X.BUDGET) && !has(st.f, X.PRICE_TALK))) {
          // the Business Associate repeating or asking about an amount states no price
          if (has(st.f, X.PRICE_TALK) && !has(st.f, X.BUDGET)) add('PRICE', t, t, { product });
          else explained = false;
        } else add('PRICE', t, has(st.f, X.SETUP_FEE) ? `a setup fee of ${t}` : t, { product: has(st.f, X.SETUP_FEE) ? undefined : product });
      }
      if (!explained && !entities.some(e => e.type === 'MONEY')) {
        if (has(st.f, X.DISCOUNT) && !not) add(role === 'CLIENT' ? 'DISCOUNT_ASKED' : 'DISCOUNT_OFFERED', '', '');
        if (has(st.f, X.INSTALMENT) && role === 'CLIENT' && !not) add('INSTALMENT', '', '');
      }
    }

    function vague() {
      if (day?.unclear) flag('UNCLEAR', `"kal" or "parso" can mean a day before or after. It was read as ${day.text}.`, st.text);
    }

    /** Nothing was recognised in what the client said: quoted when it is plain English and says something, otherwise listed for the reader. */
    function leftOver() {
      const said = clean(st.text), words = count(said);
      const greeting = has(st.f, X.SMALL_TALK) && words <= 8;
      if (words < (DICTIONARY.has(st.text) || (has(st.f, X.WANT) && !isEnglish(st)) ? 3 : 5) || greeting || has(st.f, X.TROUBLE)) return;
      const telling = DICTIONARY.has(st.text) || has(st.f, X.WANT) || not || st.question || entities.length > 0 || / (?:problem|issue|important|must|only|because|requirement) /.test(st.f.text);
      if (!telling) return;
      if (isEnglish(st) && words <= 28 && st.role === 'CLIENT') add('QUOTE', said, said);
      else flag('NOT_SUMMARISED', 'This looked important, but the engine could not put it into English. Read it and add it if it matters.', st.text);
    }
  }
  return { statements, facts, flags, corrections };
}

function topicsOf(st: Statement, products: string[]) {
  const covered = (id: string) => (id === 'website' && products.includes('Website Development')) || (id === 'advertising' && (products.includes('Meta Ads') || products.includes('Google Ads'))) || (id === 'booking' && products.includes('Appointo')) || (id === 'qr' && products.includes('AIQR')) || (id === 'blue-tick' && products.includes('Meta Verification')) || (id === 'whatsapp-automation' && products.includes('WhatsApp Business API'));
  const found = X.TOPICS.filter(t => !covered(t.id) && has(st.f, t.words));
  // a QR menu is not also "QR codes" and "online ordering"
  return found.some(t => t.id === 'qr-menu') ? found.filter(t => t.id !== 'qr' && t.id !== 'online-orders') : found;
}
/** For a transcript without names: whose words these must be, or UNKNOWN. */
function guess(st: Statement, names: TermHit[]): SpeakerRole {
  if (has(st.f, OFFERS)) return 'ASSOCIATE';
  if (has(st.f, OWN) || X.PROBLEMS.some(x => has(st.f, x.words)) || has(st.f, X.WANT)) return 'CLIENT';
  if (has(st.f, X.PROMISE) || X.PROMISE_WORD.test(st.f.text) || (names.some(n => n.product) && !st.question)) return 'ASSOCIATE';
  if (X.OBJECTIONS.some(x => has(st.f, x.words)) || has(st.f, X.PRICE_ASK) || has(st.f, X.TIME_ASK) || has(st.f, X.BUDGET)) return 'CLIENT';
  return 'UNKNOWN';
}
export function clean(text: string): string {
  const s = text.replace(X.FILLER, ' ').replace(/\s+([,.?!])/g, '$1').replace(/^[\s,.]+/, '').replace(/\s{2,}/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const ENGLISH = new Set('the a an is are was were be to of and in for we you i it this that have has had do does not on with our your my will would can could should if but so or as at from they there what how when which who all any some more very just about one get want need like also then than because only been being them their us me'.split(' '));
const ROMAN_INDIC = /^(?:hai|hain|ka|ki|ke|ko|nahi|nahin|mein|kya|aur|toh|bhi|hum|aap|se|par|kar|raha|rahe|rahi|chahiye|tha|thi|hoga|wala|yeh|woh|kaise|kitna|lekin|abhi|aahe|ahe|pahije|ani|mala|amhala|tumhi|nahit|chhe|che|joie|ane|mane|amne|tame|nathi|shu)$/;
const MARATHI = /^(?:aahe|ahe|aahet|ahet|majhe|maze|majhi|yet[ao]t|pahije|pahijet|ani|aani|mala|amhala|aamhala|tumhi|nahit|mhan\S*|kiti|kay|amcha|amchi|amche|tumcha|tumchi|pathv\S*|pathav\S*|sangt\S*|karto|karte|udya|madhe|sathi|zala|jhala|asel|asto|nako|kasa|kashi)$/;
const GUJARATI_ROMAN = /^(?:chhe|che|chu|chie|chhie|joie|joiye|ane|mane|amne|amare|amaru|amari|tame|tamne|tamaro|tamaru|nathi|shu|ketla|ketlu|kem|mokl\S*|aapo|aapis|aapish|karish|daish|thase|thashe|maro|maru|mate|hovu|badhu)$/;
const latinWords = (st: Statement) => (st.text.toLowerCase().match(/[a-z']+/g) ?? []);
export function isEnglish(st: Statement): boolean {
  if (DEVANAGARI.test(st.text) || GUJARATI.test(st.text) || DICTIONARY.has(st.text)) return false;
  const w = latinWords(st);
  return w.length > 0 && w.filter(x => ENGLISH.has(x)).length >= Math.max(2, w.length * 0.25) && !w.some(x => ROMAN_INDIC.test(x) && !ENGLISH.has(x) && !/^(?:se|par|che|kar)$/.test(x));
}
export type StatementLanguage = Exclude<DetectedLanguage, 'MIXED' | 'UNKNOWN'> | null;
export function languageOf(st: Statement, assamese = false): StatementLanguage {
  if (GUJARATI.test(st.text)) return 'GUJARATI';
  if (DICTIONARY.has(st.text)) return dictionaryLanguage(st.text, assamese)!.toUpperCase() as StatementLanguage;
  const w = st.roman.match(/[a-z]+/g) ?? [];
  const mr = w.filter(x => MARATHI.test(x)).length, gu = w.filter(x => GUJARATI_ROMAN.test(x)).length, hi = w.filter(x => ROMAN_INDIC.test(x) && !MARATHI.test(x) && !GUJARATI_ROMAN.test(x)).length;
  if (DEVANAGARI.test(st.text)) return mr > hi / 2 && mr > 0 ? 'MARATHI' : 'HINDI';
  if (mr > 0 && mr >= hi && mr >= gu) return 'MARATHI';
  if (gu > 0 && gu >= hi) return 'GUJARATI';
  if (hi > 0 && !isEnglish(st)) return 'HINGLISH';
  return isEnglish(st) ? 'ENGLISH' : null;
}
