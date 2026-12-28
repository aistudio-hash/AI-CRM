import { type Fact, type FactKind, findFacts, type Found, languageOf, clean } from './facts.js';
import { OF_ASSAMESE } from './languages/index.js';
import { readTranscript } from './transcript.js';
import type { DetectedLanguage, MeetingSummaryResult, SummaryEvidence, SummaryFlag, SummaryInput, SummarySections } from './types.js';

/** Changes whenever the same transcript may give another summary; stored with every summary. */
export const ENGINE_VERSION = '1.5.0';

const list = (items: string[]): string => (items.length <= 1 ? items[0] ?? '' : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const unique = (facts: Fact[]): Fact[] => facts.filter((f, i) => facts.findIndex(x => x.id === f.id && x.text === f.text) === i);
const clientLabel = (i: SummaryInput) => { const c = i.clientName?.trim(), b = i.businessName?.trim(); return c && b && c.toLowerCase() !== b.toLowerCase() ? `${c} of ${b}` : c || b || ''; };

/** Topics that are services of their own, not features of a product. */
const SERVICES = new Set(['whatsapp-automation', 'qr-menu']);

interface Sentence { who: 'CLIENT' | 'ASSOCIATE' | null; says: string; from: Fact[] }

/** The paragraphs, from the facts alone. Every amount, day and name in them stands in a fact, and every fact in a statement of the meeting. */
class Report {
  readonly parts: Sentence[][] = [[], [], [], []];
  constructor(private readonly facts: Fact[]) {}
  of(...kinds: FactKind[]): Fact[] { return this.facts.filter(f => kinds.includes(f.kind)); }
  add(part: number, who: Sentence['who'], says: string, from: Fact[]) { if (from.length && says) this.parts[part].push({ who, says, from }); }
}

function build({ facts, flags }: Found, input: SummaryInput): Sentence[][] {
  const r = new Report(facts);
  const u = (...k: FactKind[]) => unique(r.of(...k));
  const texts = (f: Fact[]) => f.map(x => x.text);
  const wanted = u('WANT'), refused = u('NOT_WANTED');
  const products = [...new Set(r.of('EXPLAIN_PRODUCT', 'WANT', 'ASK').filter(f => f.id === f.text).map(f => f.text))];

  // ---- 1. what the meeting was about, the client's business and its problems
  const services = products.length ? texts(u('EXPLAIN', 'WANT', 'ASK').filter(f => SERVICES.has(f.id))).filter((t, i, a) => a.indexOf(t) === i) : [];
  const themes = [...products, ...services].slice(0, 5);
  if (!themes.length) themes.push(...texts(unique([...wanted, ...r.of('EXPLAIN', 'ASK')])).filter((t, i, a) => a.indexOf(t) === i).slice(0, 3));
  const money = u('PRICE', 'BUDGET', 'ASK_PRICE', 'COUNTER', 'DISCOUNT_ASKED', 'DISCOUNT_OFFERED', 'ADVANCE');
  if (money.length) themes.push(themes.length ? 'pricing' : 'the pricing');
  const who = clientLabel(input);
  const themeFacts = facts.filter(f => themes.includes(f.text)).concat(money.slice(0, 1));
  r.add(0, null, `The meeting${who ? ` with ${who}` : ''} covered ${list(themes)}.`, themeFacts.length ? [themeFacts[0]] : []);
  const sector = u('SECTOR').slice(0, 1), has = lastOf(u('HAS'));
  if (sector.length || has.length) r.add(0, 'CLIENT', sector.length ? `operates in the ${sector[0].text} sector${has.length ? ` and has ${list(texts(has))}` : ''}.` : `stated that the business has ${list(texts(has))}.`, [...sector, ...has]);
  const handles = lastOf(u('HANDLES'));
  r.add(0, 'CLIENT', `mentioned handling ${list(texts(handles))}.`, handles);
  const problems = u('PROBLEM');
  r.add(0, 'CLIENT', `reported that ${list(texts(problems))}.`, problems);
  const spend = u('SPEND');
  r.add(0, 'CLIENT', `mentioned an expense of ${list(texts(spend))}.`, spend);

  // ---- 2. what the client wants, and what was explained
  const counts = u('WANT_COUNT');
  r.add(1, 'CLIENT', `expressed interest in ${list(texts(wanted.slice(0, 8)))}.`, wanted.slice(0, 8));
  r.add(1, 'CLIENT', `mentioned a requirement of ${list(texts(counts))}.`, counts);
  const asks = u('ASK').filter(f => !wanted.some(x => x.id === f.id));
  r.add(1, 'CLIENT', `enquired about ${list(texts(asks))}.`, asks);
  // wanted first, refused later (or the other way round): both are said, and the reader is told
  for (const f of refused) if (wanted.some(x => x.id === f.id)) flag(flags, 'UNCLEAR', `The client both asked for and declined ${f.text}. Please check.`, f.st.text);
  r.add(1, 'CLIENT', `stated that ${list(texts(refused))} ${refused.length > 1 || /s$/.test(refused[0]?.text ?? '') && !/ads$/i.test(refused[0].text) && !/access/.test(refused[0].text) ? 'were' : 'was'} not required.`, refused);
  const shownProducts = u('EXPLAIN_PRODUCT').filter(f => f.role === 'ASSOCIATE'), explained = u('EXPLAIN').filter(f => f.role === 'ASSOCIATE' && !(shownProducts.length && wanted.some(x => x.id === f.id)));
  // WhatsApp automation is no part of AI Calling: a service of its own stands beside the product, not inside it
  const shown = shownProducts.length ? [...shownProducts, ...explained.filter(f => SERVICES.has(f.id))] : [], shownTopics = explained.filter(f => !shown.includes(f));
  if (shown.length) r.add(1, 'ASSOCIATE', `explained Amuwa Corporation's ${list(texts(shown))}${shownTopics.length ? `, including ${list(texts(shownTopics.slice(0, 6)))}` : ''}.`, [...shown, ...shownTopics.slice(0, 6)]);
  else r.add(1, 'ASSOCIATE', `explained ${list(texts(shownTopics.slice(0, 6)))}.`, shownTopics.slice(0, 6));
  const spoken = u('EXPLAIN_PRODUCT', 'EXPLAIN').filter(f => f.role === 'UNKNOWN' && !shown.some(x => x.id === f.id) && !wanted.some(x => x.id === f.id));
  r.add(1, null, `The discussion also touched on ${list(texts(spoken.slice(0, 5)))}.`, spoken.slice(0, 5));
  const missing = u('NOT_OFFERED');
  r.add(1, 'ASSOCIATE', `clarified that ${list(texts(missing))} could not be offered.`, missing);
  const quotes = u('QUOTE').slice(0, 2);
  for (const q of quotes) r.add(1, 'CLIENT', `${q.st.question ? 'asked' : 'said'}: "${q.text.replace(/["“”]/g, "'").replace(/([^.?!])$/, '$1.')}"`, [q]);
  for (const q of u('QUOTE').slice(2)) flag(flags, 'NOT_SUMMARISED', 'This looked important, but it matches no rule of the engine. Read it and add it if it matters.', q.st.text);

  // ---- 3. money and time
  const pricing = u('ASK_PRICE').filter((f, _, a) => f.id !== 'price' || a.length === 1), timing = u('ASK_TIME').slice(0, 1);
  r.add(2, 'CLIENT', `asked ${[pricing.length ? `about ${list(texts(pricing))}` : '', ...texts(timing)].filter(Boolean).join(' and ')}.`, [...pricing, ...timing]);
  const budgets = u('BUDGET').filter(f => f.role !== 'ASSOCIATE');
  if (budgets.length > 1) flag(flags, 'UNCLEAR', `More than one budget was mentioned: ${list(texts(budgets))}. Please check which one stands.`, budgets[budgets.length - 1].st.text);
  r.add(2, 'CLIENT', budgets.length > 1 ? `first mentioned a budget of ${budgets[0].text} and later ${list(texts(budgets.slice(1)))}.` : `indicated a budget of ${budgets[0]?.text}.`, budgets);
  const heard = u('PRICE').filter(f => f.role === 'UNKNOWN');
  r.add(2, null, `A price of ${list(texts(heard))} was mentioned.`, heard);
  const prices = u('PRICE').filter(f => f.role !== 'UNKNOWN'), byProduct = prices.filter(f => f.product), general = prices.filter(f => !f.product);
  const priced = [...new Set(byProduct.map(f => f.product!))].map(p => `${list(byProduct.filter(f => f.product === p).map(f => f.text))} for ${p}`);
  r.add(2, 'ASSOCIATE', `quoted ${list([...priced, ...(general.length ? [byProduct.length || general.some(f => f.text.startsWith('a setup')) || new Set(general.map(f => f.st.turn)).size === 1 ? list(texts(general)) : `${general[0].text}${general.length > 1 ? ` and later ${list(texts(general.slice(1)))}` : ''}`] : [])])}.`, prices);
  const tax = u('TAX');
  r.add(2, 'ASSOCIATE', `mentioned GST of ${list(texts(tax))}.`, tax.filter(f => f.role !== 'CLIENT'));
  const over = u('OVER_BUDGET'); r.add(2, 'CLIENT', `stated that ${list(texts(over))} was above their budget.`, over);
  const counter = u('COUNTER'); r.add(2, 'CLIENT', `proposed ${list(texts(counter))}.`, counter);
  const cut = (k: FactKind) => { const f = u(k), said = f.filter(x => x.text); return said.length ? said : f; };
  const less = cut('DISCOUNT_ASKED'); r.add(2, 'CLIENT', less[0]?.text ? `requested a discount, mentioning ${list(texts(less))}.` : 'requested a discount.', less);
  const off = cut('DISCOUNT_OFFERED'); r.add(2, 'ASSOCIATE', off[0]?.text ? `offered a discount, mentioning ${list(texts(off))}.` : 'discussed a possible discount.', off);
  const advance = u('ADVANCE'); r.add(2, null, `An advance payment of ${list(texts(advance))} was discussed.`, advance);
  const rest = u('BALANCE'); r.add(2, null, `A balance payment of ${list(texts(rest))} was discussed.`, rest);
  const parts = cut('INSTALMENT'); r.add(2, null, parts[0]?.text ? `Payment in instalments was discussed, with ${list(texts(parts))} mentioned.` : 'The option of paying in instalments was raised.', parts);
  const amounts = u('AMOUNT').filter(f => !facts.some(x => x.kind !== 'AMOUNT' && x.text === f.text));
  const theirs = amounts.filter(f => f.role === 'CLIENT'), others = amounts.filter(f => f.role !== 'CLIENT');
  r.add(2, 'CLIENT', `referred to an amount of ${list(texts(theirs))}.`, theirs);
  r.add(2, null, `An amount of ${list(texts(others))} was also mentioned.`, others);
  for (const f of amounts) flag(flags, 'UNCLEAR', `It is not clear what ${f.text} was for.`, f.st.text);
  const wishes = u('DEADLINE').slice(-1); r.add(2, 'CLIENT', `asked for the work to be completed ${list(texts(wishes))}.`, wishes);
  const times = u('TIMELINE'); r.add(2, 'ASSOCIATE', `indicated a timeline of ${list(texts(times))}.`, times);

  // ---- 4. doubts, decision and next steps
  const doubts = u('OBJECTION');
  r.add(3, 'CLIENT', `${list(texts(doubts))}.`, doubts);
  const consult = u('CONSULT'); r.add(3, 'CLIENT', `wished to discuss the matter with ${list(texts(consult))} before deciding.`, consult);
  const agree = u('AGREE').slice(-1); r.add(3, 'CLIENT', 'agreed to proceed.', agree);
  const step = (f: Fact, text: string) => `${text}${f.day ? ` ${f.day}` : ''}`;
  const lastWith = (k: FactKind) => { const f = r.of(k); return f.filter((x, i) => { const same = f.filter(y => y.id === x.id); return x === (same.find(y => y.day) ?? same[0]) && f.indexOf(x) === i; }); };
  const requests = lastWith('REQUEST');
  r.add(3, 'CLIENT', `requested ${list(requests.map(f => step(f, f.custom ? 'a customised quotation' : f.text)))}.`, requests);
  const mine = lastWith('CLIENT_PROMISE');
  r.add(3, 'CLIENT', `committed to ${list(mine.map(f => step(f, f.text)))}.`, mine);
  const promises = lastWith('PROMISE');
  r.add(3, 'ASSOCIATE', `committed to ${list(promises.map(f => step(f, f.custom ? 'sharing a customised quotation' : f.text)))}.`, promises);
  for (const f of promises) if (!f.day) flag(flags, 'UNCLEAR', `No day was given for ${f.text}.`, f.st.text);
  return r.parts;
}
/** One count per thing: the last one said. */
const lastOf = (f: Fact[]) => f.filter((x, i) => !f.slice(i + 1).some(y => y.id.replace(/(?:es|s)$/, '') === x.id.replace(/(?:es|s)$/, '')));
const flag = (flags: SummaryFlag[], kind: SummaryFlag['kind'], message: string, quote?: string) => { if (!flags.some(f => f.message === message)) flags.push({ kind, message, quote }); };

/** Three to five paragraphs when there is enough to say; a short meeting keeps one or two. */
function arrange(parts: Sentence[][]): Sentence[][] {
  const full = parts.filter(p => p.length);
  const total = full.reduce((n, p) => n + p.length, 0);
  if (total <= 3) return total ? [full.flat()] : [];
  if (total <= 5 && full.length > 2) { const half = full.slice(0, Math.ceil(full.length / 2)).flat(); return [half, full.slice(Math.ceil(full.length / 2)).flat()]; }
  // a paragraph of one sentence joins its neighbour as long as three remain
  const out = full.map(p => [...p]);
  for (let i = 0; i < out.length && out.length > 3;) { if (out[i].length === 1) { if (i > 0) out[i - 1].push(...out[i]); else out[1].unshift(...out[0]); out.splice(i, 1); } else i++; }
  return out;
}
/** "The client ... They also ... The client ...": the same opening never stands twice in a row. */
function write(p: Sentence[]): { text: string; statements: string[] } {
  let last: Sentence['who'] = null, run = 0;
  const statements = p.map(s => {
    if (s.who === null) { last = null; return s.says; }
    run = s.who === last ? run + 1 : 0;
    last = s.who;
    if (s.who === 'ASSOCIATE') return `The Business Associate${run ? (run % 2 ? ' also' : ' further') : ''} ${s.says}`;
    // a status ("operates", "has") does not go with "They also"
    return `${run % 2 && !/^operates/.test(s.says) ? 'They also' : 'The client'} ${s.says}`;
  });
  return { text: statements.join(' '), statements };
}

const NEXT_STEP: FactKind[] = ['REQUEST', 'CLIENT_PROMISE', 'PROMISE', 'AGREE'], REQUIREMENT: FactKind[] = ['WANT', 'WANT_COUNT', 'NOT_WANTED', 'BUDGET', 'DEADLINE'];
function sectionsOf(parts: Sentence[][]): SummarySections {
  const out: SummarySections = { summary: [], requirements: [], discussion: [], actionItems: [] };
  parts.forEach((p, i) => p.forEach(s => {
    const kinds = s.from.map(f => f.kind), all = (of: FactKind[]) => kinds.length > 0 && kinds.every(k => of.includes(k));
    const key = i === 0 ? 'summary' : all(NEXT_STEP) ? 'actionItems' : s.who === 'CLIENT' && all(REQUIREMENT) ? 'requirements' : 'discussion';
    out[key].push(s.who === null ? s.says : `The ${s.who === 'CLIENT' ? 'client' : 'Business Associate'} ${s.says}`);
  }));
  // a short meeting whose first words were already what was wanted still opens with something
  if (!out.summary.length) { const from = (['discussion', 'requirements', 'actionItems'] as const).find(k => out[k].length); if (from) out.summary.push(out[from].shift()!); }
  return out;
}

function detect(found: Found, input: SummaryInput): DetectedLanguage {
  const tally = new Map<Exclude<DetectedLanguage, 'MIXED' | 'UNKNOWN'>, number>();
  const assamese = found.statements.some(st => OF_ASSAMESE.test(st.text));
  let all = 0;
  for (const st of found.statements) { const l = languageOf(st, assamese); if (l) { const n = st.text.split(/\s+/).length; tally.set(l, (tally.get(l) ?? 0) + n); all += n; } }
  const ranked = [...tally].sort((x, y) => y[1] - x[1]);
  if (!ranked.length) return input.language && input.language !== 'AUTO' ? input.language : 'UNKNOWN';
  return ranked[0][1] / all >= 0.6 ? ranked[0][0] : 'MIXED';
}

/**
 * A meeting transcript to a summary in professional English. Deterministic: the same transcript, names and version always give the same text. What the
 * rules do not understand is left out and listed in `flags`; nothing is guessed.
 */
export function summariseMeeting(input: SummaryInput): MeetingSummaryResult {
  const read = readTranscript(input);
  const found = findFacts(read.utterances);
  const parts = build(found, input);
  const sections = sectionsOf(parts);
  const paragraphs = arrange(parts);
  const { flags } = found;
  const evidence: SummaryEvidence[] = [];
  const text = paragraphs.map(p => {
    const w = write(p);
    p.forEach((s, i) => { const seen = new Set<number>(); for (const f of s.from) { if (seen.has(f.st.seq) || seen.size >= 6) continue; seen.add(f.st.seq); evidence.push({ statement: w.statements[i], speaker: f.st.speaker, quote: clean(f.st.text) }); } });
    return w.text;
  }).join('\n\n');

  const roles = new Set(read.utterances.map(u => u.role));
  if (read.utterances.length && !read.speakers.length) flag(flags, 'SPEAKERS', 'The transcript names no speakers. Who said what was worked out from the words; please check it.');
  else if (roles.has('UNKNOWN')) flag(flags, 'SPEAKERS', `It is not certain who the client is among ${list(read.speakers)}. Enter the client's name as it stands in the transcript.`);
  const end = read.utterances[read.utterances.length - 1];
  if (end && /(?:[,\-–—]|\.\.\.|…|\b(?:and|but|so|because|the|to|aur|lekin|ani|ane|pan))\s*$/i.test(end.text)) flag(flags, 'INCOMPLETE', 'The transcript ends in the middle of a sentence. The end of the meeting may be missing.', end.text.slice(-160));
  if (text && !found.facts.some(f => ['PROMISE', 'CLIENT_PROMISE', 'REQUEST', 'AGREE'].includes(f.kind))) flag(flags, 'INCOMPLETE', 'No next step was found in the transcript.');
  if (!text) flag(flags, 'INCOMPLETE', 'There is not enough in this transcript to write a summary from.');
  const order: SummaryFlag['kind'][] = ['LANGUAGE', 'SPEAKERS', 'UNCLEAR', 'INCOMPLETE', 'NOT_SUMMARISED'];
  return {
    engineVersion: ENGINE_VERSION, summary: text, sections, language: detect(found, input), evidence, corrections: found.corrections,
    flags: flags.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind)).slice(0, 40),
    stats: { captions: read.captions, statements: found.statements.length, duplicatesRemoved: read.duplicates, speakers: read.speakers }
  };
}
