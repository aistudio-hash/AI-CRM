import { DICTIONARY } from './languages/index.js';
import { type Heard, nearly } from './languages/words.js';

/**
 * One Roman form for every supported language. Hindi and Marathi (Devanagari) and Gujarati are written in Roman letters by sound, and spelling
 * habits are folded ("nahin" / "nahi", "chaahiye" / "chahiye", "w" / "v"), so that one word list serves the original scripts and Hinglish alike.
 */
const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'f', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h', ऱ: 'r'
};
const VOWELS: Record<string, string> = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e', ऎ: 'e', ऒ: 'o', ॲ: 'e' };
const SIGNS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e', 'ॆ': 'e', 'ॊ': 'o' };
const VIRAMA = '्', NUKTA = '़', ANUSVARA = 'ं', CANDRABINDU = 'ँ', VISARGA = 'ः';

/** Gujarati letters stand in the same order as Devanagari's, 0x180 further on. */
const toDevanagari = (s: string): string => s.replace(/[\u0A80-\u0AFF]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x180));

interface Syllable { cons: string; vowel: string | null; inherent: boolean; nasal: boolean }

function romanWord(word: string): string {
  const out: Syllable[] = [];
  const last = () => out[out.length - 1];
  for (const ch of word.normalize('NFD')) {
    if (CONSONANTS[ch]) out.push({ cons: CONSONANTS[ch], vowel: 'a', inherent: true, nasal: false });
    else if (VOWELS[ch]) out.push({ cons: '', vowel: VOWELS[ch], inherent: false, nasal: false });
    else if (SIGNS[ch] && last()) { last().vowel = SIGNS[ch]; last().inherent = false; }
    else if (ch === VIRAMA && last()) { last().vowel = null; last().inherent = false; }
    else if ((ch === ANUSVARA || ch === CANDRABINDU) && last()) last().nasal = true;
    else if (ch === NUKTA || ch === VISARGA) continue;
  }
  // the unwritten "a" is not spoken at the end of a word, nor between two spoken vowels: karana -> karna
  if (out.length > 1 && last().inherent && !last().nasal) last().vowel = null;
  for (let i = out.length - 2; i > 0; i--) if (out[i].inherent && !out[i].nasal && out[i - 1].vowel && out[i + 1].vowel && out[i + 1].cons) out[i].vowel = null;
  return out.map((s, i) => {
    const next = out[i + 1];
    return s.cons + (s.vowel ?? '') + (s.nasal && next ? (/^[pbm]/.test(next.cons) ? 'm' : 'n') : '');
  }).join('');
}

/** English words as they are written in the Indian scripts, by their sound. */
const LOAN: Record<string, string> = {};
const loan = (english: string, sounds: string) => { for (const s of sounds.split(' ')) LOAN[s] = english; };
loan('whatsapp', 'vhatsaep vhatsep vhatsap vhatsaip votsaep votsaip votsep votsap vatsap vatsep vhotsep vhotsaep vhotsap vatsaep vhatasep');
loan('quotation', 'koteshan kotation kvoteshan kotesan'); loan('budget', 'bajat bajet'); loan('website', 'vebsait vebasait vebsaitchi vebsaitni');
loan('service', 'sarvis sarvhis'); loan('services', 'sarvises sarvisej'); loan('discount', 'diskaunt diskaunta'); loan('payment', 'pement pemant peyment'); loan('customer', 'kastamar kastmar'); loan('customers', 'kastamars kastmars');
loan('business', 'bijnes bijanes bijhnes bijines'); loan('message', 'mesej maisej mesaj'); loan('messages', 'mesejes mesejej'); loan('system', 'sistam sistim'); loan('report', 'riport'); loan('reports', 'riports riportas');
loan('leads', 'lids lidas'); loan('lead', 'lid'); loan('follow', 'folo folou follo'); loan('followup', 'foloap foloup foloapa folo-ap'); loan('up', 'ap'); loan('automation', 'otomeshan otomaishan otameshan'); loan('automatic', 'otomaitik otometik otomatik'); loan('call', 'kol'); loan('calls', 'kols');
loan('calling', 'koling'); loan('api', 'epiaai epiai epiaya epiay'); loan('jewellery', 'jvelari jvelri jevelari jvaileri'); loan('saree', 'sadi sari sadichi sadini sadyanchi'); loan('restaurant', 'restorent restorant restrant'); loan('family', 'faimili femili'); loan('expensive', 'ekspensiv'); loan('possible', 'posibal'); loan('number', 'nambar'); loan('catalog', 'ketalog'); loan('manager', 'mainejar'); loan('technical', 'teknikal teknikl'); loan('tally', 'taili teli'); loan('clinic', 'klinik'); loan('process', 'proses'); loan('reminder', 'rimaindar rimaindara'); loan('phone', 'fon'); loan('medical', 'medikal'); loan('coaching', 'koching'); loan('classes', 'klases klas klasej'); loan('student', 'studant student'); loan('students', 'studants studens'); loan('member', 'membar'); loan('members', 'membars'); loan('trial', 'trayal traial'); loan('company', 'kampni kampani'); loan('result', 'rijalt rijlt rizalt'); loan('guarantee', 'garanti gairanti geranti'); loan('meta', 'meta meta'); loan('sales', 'sels'); loan('fees', 'fis'); loan('charge', 'charj'); loan('data', 'deta'); loan('software', 'softveyar sophtveyar softvear'); loan('manage', 'mainej'); loan('crm', 'siarem siaraem siaraema'); loan('qr', 'kyuar kyuara'); loan('ai', 'eai eaai'); loan('staff', 'staf'); loan('facebook', 'fesbuk'); loan('setup', 'setap'); loan('training', 'trening training'); loan('support', 'saport sapport saporta');
loan('online', 'onlain'); loan('order', 'ordar'); loan('orders', 'ordars'); loan('appointment', 'apointment apointament'); loan('rate', 'ret'); loan('price', 'prais'); loan('gst', 'jiesti jiesati'); loan('percent', 'parsent parsant'); loan('branch', 'branch brench'); loan('advance', 'edvans edvhans advans');
loan('partner', 'partnar partanar'); loan('manual', 'mainyual menyual menual'); loan('enquiry', 'inkvari inkavayri inakvari enkvari inakvayri inkvayri enkvayri inkvairi enkvairi inkvaairi inkvayari'); loan('enquiries', 'inkvayris enkvayrij inkvayrij'); loan('meeting', 'miting'); loan('social', 'soshal'); loan('media', 'midiya'); loan('digital', 'dijital'); loan('blue', 'blu'); loan('tick', 'tik');
loan('bulk', 'balk'); loan('reply', 'riplai riplay'); loan('details', 'ditels ditelsa ditels'); loan('app', 'aip'); loan('ads', 'eds aids edsa'); loan('feature', 'fichar'); loan('features', 'fichars'); loan('excel', 'eksel'); loan('client', 'klaint klayant'); loan('okay', 'oke okey'); loan('hello', 'helo halo'); loan('final', 'fainal'); loan('demo', 'demo'); loan('shop', 'shop');
loan('google', 'gugal gugl'); loan('verification', 'verifikeshan vherifikeshan'); loan('generation', 'janreshan jenreshan'); loan('generate', 'janret jenret'); loan('subscription', 'sabsakripshan sabaskripshan sabskripshan'); loan('invoice', 'invois'); loan('onboarding', 'onbording'); loan('implementation', 'implimenteshan implimentesan');
loan('profile', 'profail'); loan('gateway', 'getve getavhe'); loan('telecaller', 'telikolar telikaular'); loan('management', 'mainejment menejment'); loan('days', 'dej'); loan('aiqr', 'eaikyuar aikyuar'); loan('digitree', 'dijitri');
loan('chatbot', 'chaitbot chetbot'); loan('tomorrow', 'tumoro'); loan('monthly', 'manthli'); loan('development', 'devhlapment devlapment devalapment devalpment'); loan('late', 'let'); loan('problem', 'problem problam'); loan('confirm', 'kanfarm'); loan('start', 'start'); loan('catalogue', 'kaitlog ketlog');

/** "partnarshi" is "partner" with the Marathi ending "shi" (with): the English word, then the ending. */
const ENDINGS = ['madhye', 'madhe', 'sathi', 'mate', 'chya', 'var', 'shi', 'thi', 'chi', 'cha', 'che', 'na', 'ni', 'nu', 'no', 'ne', 'la', 'ma', 'o', 'e'];
function withEnding(r: string): string {
  for (const e of ENDINGS) { const w = r.endsWith(e) ? LOAN[r.slice(0, -e.length)] : undefined; if (w) return `${w} ${e}`; }
  return r;
}

/** Long names that a speech engine writes with a letter wrong: see languages/words.ts. */
const LONG = Object.entries(LOAN).filter(([k, w]) => k.length >= 7 && /^(?:whatsapp|automation|quotation|enquir\w+|website)$/.test(w));
const almost = (word: string, r: string, heard?: Heard): string | null => { const n = nearly(r, LONG); if (n) heard?.(word, n); return n; };
/** Back to the letters it was said in, for the reader. */
const toGujarati = (s: string): string => s.replace(/[\u0900-\u097F]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x180));

const NATIVE = /[\u0900-\u097F\u0A80-\u0AFF]+/g;
const DIGITS = /[०-९૦-૯]/g;
const NOT_A_NUMBER = 'xxsaatha';
/** Lower case, Roman letters, ordinary digits; punctuation kept. */
export function romanise(text: string, heard?: Heard): string {
  // the languages without rules of their own come as words the rules know (languages/)
  const known = DICTIONARY.has(text) ? DICTIONARY.read(text, heard) : text, gujarati = GUJARATI.test(known) && !DEVANAGARI.test(known);
  // "साथ" (with) and "साठ" (sixty) are one word in Roman letters: before a day or an amount it is neither, but a "सात" (seven) misheard, and no number may come of a guess
  return toDevanagari(known.replace(/(^|\s)(?:साथ|સાથ)(?=\s+(?:दिन|दिवस|हज|लाख|रुप|દિવસ|હજ|લાખ|રૂપ))/g, `$1${NOT_A_NUMBER}`).replace(DIGITS, d => String((d.charCodeAt(0) - (d < '૦' ? 0x0966 : 0x0AE6)))))
    .replace(/[\u0964\u0965]/g, '.')
    .replace(NATIVE, w => { const r = romanWord(w); if (LOAN[r]) return LOAN[r]; const e = withEnding(r); return e !== r ? e : almost(gujarati ? toGujarati(w) : w, r, heard) ?? r; })
    .toLowerCase().replace(/[’‘`]/g, "'");
}

/** The spelling habits folded away; for comparing only, never shown. */
export function foldWord(w: string): string {
  return w.replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/chh/g, 'ch').replace(/a+/g, 'a').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
    .replace(/([a-z])\1+/g, '$1').replace(/iye$/, 'ie').replace(/iy([aeo])/g, 'i$1').replace(/([aeiou])hin$/, '$1hi');
}
/** The words as they were said, one for each word of fold(). */
export const spokenWords = (romanised: string): string[] => romanised.replace(/'/g, '').replace(/[^a-z0-9%₹.]+/g, ' ').replace(/\.(?!\d)|(?<!\d)\./g, ' ').split(' ').filter(Boolean);
/** Words parted by one space, one space at either end; "don't" is "dont". */
export function fold(romanised: string): string {
  return ` ${spokenWords(romanised).map(foldWord).join(' ')} `;
}

/** Letters of a script the engine has no words for (Sinhala, Thai, Ol Chiki, Meetei, Chinese, ...). */
export const UNSUPPORTED_SCRIPT = /[\u0D80-\u0DFF\u0E00-\u0E7F\u1C50-\u1C7F\uAAE0-\uAAFF\uABC0-\uABFF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;
export const DEVANAGARI = /[\u0900-\u097F]/;
export const GUJARATI = /[\u0A80-\u0AFF]/;
