import { type Folded, has, phrases, type Phrases } from './phrases.js';
import type { SummaryCorrection } from './types.js';

/**
 * Amuwa's own names, and how Google Meet mishears them. `sure` is taken as the name wherever it stands; `maybe` only when the same statement also
 * speaks of something in `context` ("what's up" is WhatsApp beside "message" or "number", not in a greeting). Add a product or a mishearing here.
 */
export interface VocabularyTerm { name: string; sure: Phrases; maybe?: Phrases; context?: Phrases; product: boolean }
const term = (name: string, product: boolean, sure: string, maybe?: string, context?: string): VocabularyTerm =>
  ({ name, product, sure: phrases(sure), maybe: maybe ? phrases(maybe) : undefined, context: context ? phrases(context) : undefined });

const BUSINESS_TALK = 'message*, number, api, business, bulk, reply, customer*, grahak*, automat*, verif*, blue tick, chat*, bhej*, pathav*, mokl*';
export const VOCABULARY: VocabularyTerm[] = [
  term('Amuwa Corporation', false, 'amuwa corporation, amuwa, amua, amuva, amuwah, a muwa', 'amoha|amova|amuha|amvaas|amvas|amva|amywa|amiwa, am you a|wa', 'company, corporation, service*, product*, we, from, team, se bol*, se baat|bat, tarfe|taraf'),
  term('AIQR', true, 'aiqr, ai qr, a iqr, a i q r, ai q r, aikyuar', 'i qr|kyuar, eye qr, ai cure, aqr', 'code, scan*, standee*, counter, payment*, menu, table, review*'),
  term('AI CRM', true, 'ai crm, a i c r m, aicrm, ai c r m', 'i crm, ai see arm, eye crm, ai serum', 'lead*, follow, customer*, system, software, dashboard, manage*'),
  term('WhatsApp Business API', true, 'whatsapp business api, whatsapp api, whats app api, whats app business api, whatsapp a p i, whatsapp business, whats app business, whatsapp cha api, whatsapp ka api, whatsapp ni api, whatsapp nu api, whatsapp chi api, whatsapp ki api',
    'whats up api|business, watts app api, what sap api, whatsapp appi|epi|happy', BUSINESS_TALK),
  term('AI Calling', true, 'ai calling, ai call*, a i call*, ai voice call*, ai agent call*', 'i calling, eye calling, ai coding|calming', 'call*, customer*, voice, automat*, lead*, phone'),
  term('Appointo', true, 'appointo, apointo, a pointo, appoint o, appointoo', 'appointment o|oh, a point o|two', 'book*, appointment*, schedul*, slot*, calendar'),
  term('Wabastore', true, 'wabastore, waba store, vaba store, wabba store, wabastor, vabastoar', 'wah baba store, baba store, web a store, wobba store', 'whatsapp, catalogue, catalog, order*, product*, online, shop'),
  term('AI Automation', true, 'ai automation, ai automate*', 'i automation, eye automation', 'whatsapp, business, call*, customer*, need, chahiye, pahije, process*'),
  term('Google Business Profile', true, 'google business profile|page|account|listing, google my business, gmb', 'google profile|listing', 'business, shop, review*, map*, dukan, search'),
  term('Google Ads', true, 'google ads, google ad, google advert*, google campaign*, google adwords'),
  term('Meta Verification', true, 'meta verif*, meta business verif*, facebook business verif*, business manager verif*', 'meter verif*, metal verif*', 'whatsapp, facebook, business, account, blue tick, document*'),
  term('Crocodial', true, 'crocodial, croco dial, krokodial, crocodialer, croco dialer', 'crocodile, crocodil, crocodail, krokodayal, krokodayl', 'call*, dial*, number, lead*, telecaller*, software, system'),
  term('Digitree', true, 'digitree, digi tree, dijitri, digitri', 'digital tree, digit tree, d g tree', 'link*, profile, card*, website, page, product*, amuwa'),
  term('Business Automation', true, 'business automation, automate .. business, business .. automate'),
  term('Digital Marketing', true, 'digital marketing', 'digital market|marking', 'ads, social, campaign*, lead*, google, facebook, instagram'),
  term('Website Development', true, 'website development, website develop*, website design*, website banana|banani|banwana|banvani|banavaych*|banavay*|banavavi|banavani|banvani, web development'),
  term('Meta Ads', true, 'meta ads, meta ad, meta advert*, meta campaign*', 'metal ads, mera ads, meter ads, met ads', 'facebook, instagram, campaign*, lead*, budget, run*, marketing, chala*')
];

export interface TermHit { name: string; product: boolean }
/** The names a statement holds; a misheard one is reported, so that the reader sees what was read as what. */
export function namesIn(f: Folded, spoken: string[], onCorrection: (c: SummaryCorrection) => void): TermHit[] {
  const out: TermHit[] = [];
  for (const t of VOCABULARY) {
    if (has(f, t.sure)) { out.push(t); continue; }
    if (!t.maybe || !t.context) continue;
    for (const p of t.maybe) {
      const m = p.re.exec(f.text);
      if (!m) continue;
      // the context must stand beside the words, not inside them
      const rest = f.text.replace(m[0], ' ');
      if (has({ text: rest, words: new Set(rest.trim().split(' ')) }, t.context)) { out.push(t); const at = f.text.slice(0, m.index).split(' ').filter(Boolean).length; onCorrection({ from: spoken.slice(at, at + m[0].trim().split(' ').length).join(' '), to: t.name }); break; }
    }
  }
  return out.map(({ name, product }) => ({ name, product }));
}
