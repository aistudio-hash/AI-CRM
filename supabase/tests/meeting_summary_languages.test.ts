/**
 * Summaries from the languages that are read through a dictionary (shared/meetingSummary/languages), and mixed with English. One made-up conversation in every language, as a recogniser would write it,
 * amounts in words, and above all: an amount that is not understood is never a wrong amount. Not checked by speakers of these languages yet.
 */
import { DICTIONARY, dictionaryLanguage } from '../../shared/meetingSummary/languages/index.js';
import { summariseMeeting } from '../../shared/meetingSummary/index.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra, null, 1)); process.exit(1); } passed++; console.log(`ok - ${label}`); }
const run = (client: string[], ba: string[] = []) => { const l: string[] = ['Bina: Hello.']; client.forEach((c, i) => { l.push(`Rahul: ${c}`); if (ba[i]) l.push(`Bina: ${ba[i]}`); }); return summariseMeeting({ transcript: l.join('\n'), clientName: 'Rahul', businessName: 'Galezo Dhaba', associateName: 'Bina' }); };
const holds = (t: string, words: string[], label: string) => { for (const w of words) check(t.includes(w), `${label}: "${w}"`, t); };
const show = process.env.SHOW === '1';

// ---- the examples of the brief of 27 December 2026
const hinglish = run(['Mujhe WhatsApp automation chahiye aur mere daily 200 enquiries aate hain. Mera monthly budget 25,000 rupees hai aur implementation next week tak complete hona chahiye.']);
holds(hinglish.summary, ['WhatsApp automation', '200 enquiries per day', 'budget of ₹25,000 per month', 'completed by the following week'], 'Hinglish example');
const marathi = run(['आमच्या business साठी WhatsApp automation पाहिजे. आमच्याकडे रोज 150 customer enquiries येतात आणि आमचं budget 20,000 रुपये आहे.']);
holds(marathi.summary, ['WhatsApp automation', '150', 'per day', 'budget of ₹20,000'], 'Marathi and English');
const gujarati = run(['અમારે અમારા business માટે WhatsApp automation જોઈએ છે. અમારું budget 25,000 રૂપિયા છે અને અમને quotation આવતીકાલે જોઈએ છે.']);
holds(gujarati.summary, ['WhatsApp automation', 'budget of ₹25,000', 'quotation the following day'], 'Gujarati and English');
const punjabi = run(['ਸਾਨੂੰ ਆਪਣੇ business ਲਈ WhatsApp automation ਚਾਹੀਦੀ ਹੈ। ਸਾਡਾ budget 25,000 ਰੁਪਏ ਹੈ।']);
holds(punjabi.summary, ['WhatsApp automation', 'budget of ₹25,000'], 'Punjabi and English');

// ---- a denied business is never written as their business (the first Marathi call with real people, 27 December 2026)
for (const said of ['माझा hotel चा business नाही', 'mera hotel ka business nahi hai', 'મારો hotel નો business નથી', 'My business is not a restaurant']) {
  const r = run([said, 'My budget is 25,000 rupees.'], ['Ok sir.']);
  check(!/sector/.test(r.summary) && r.flags.some(f => /is not the client's business/.test(f.message) && f.quote === said) && /₹25,000/.test(r.summary), `denied: ${said}`, { s: r.summary, f: r.flags });
}
for (const [said, over] of [['mera hotel ka business nahi hai mera budget 25,000 rupees hai', false], ['nahi majha budget 25,000 rupees aahe', false], ['25,000 rupees is not in my budget', true], ['mera budget 25,000 rupees nahi hai', true]] as [string, boolean][]) {
  const r = run([said]);
  check(/above their budget/.test(r.summary) === over && /₹25,000/.test(r.summary), `${over ? 'over budget' : 'a stated budget'}: ${said}`, r.summary);
}
for (const said of ['माझा hotel चा business आहे', 'mera hotel ka business hai', 'We have a restaurant business.', 'My restaurant business has no website.', 'mera hotel business hai lekin website nahi hai']) {
  const r = run([said]);
  check(/restaurant/.test(r.summary) && !r.flags.some(f => /is not the client's business/.test(f.message)), `not denied: ${said}`, { s: r.summary, f: r.flags });
}

// ---- the same conversation in every language: wish, enquiries, budget in words, how long, price, days, quotation tomorrow, call on Monday
const TALK: Record<string, [string[], string[]]> = {
  Punjabi: [['ਸਾਨੂੰ whatsapp automation ਚਾਹੀਦੀ ਹੈ। ਰੋਜ਼ ਦੋ ਸੌ enquiries ਆਉਂਦੀਆਂ ਹਨ।', 'ਸਾਡਾ budget ਵੀਹ ਹਜ਼ਾਰ ਰੁਪਏ ਹੈ।', 'ਕਿੰਨੇ ਦਿਨ ਲੱਗਣਗੇ?', 'ਸੋਮਵਾਰ ਤਿੰਨ ਵਜੇ call ਕਰੋ।'], ['', 'ਇਸ ਦੀ ਕੀਮਤ ਪੱਚੀ ਹਜ਼ਾਰ ਰੁਪਏ ਹੈ।', 'ਸੱਤ working days ਲੱਗਣਗੇ। ਮੈਂ ਕੱਲ੍ਹ quotation ਭੇਜ ਦਿਆਂਗੀ।']],
  Bengali: [['আমাদের whatsapp automation চাই। রোজ দুশো enquiries আসে।', 'আমাদের budget কুড়ি হাজার টাকা।', 'কত দিন লাগবে?', 'সোমবার তিনটের সময় ফোন করুন।'], ['', 'এর দাম পঁচিশ হাজার টাকা।', 'সাত working days লাগবে। আমি আগামীকাল quotation পাঠিয়ে দেব।']],
  Assamese: [['আমাক whatsapp automation লাগে। প্ৰতিদিনে ২০০ enquiries আহে।', 'আমাৰ budget বিছ হাজাৰ টকা।', 'কিমান দিন লাগিব?', 'সোমবাৰে ফোন কৰক।'], ['', 'ইয়াৰ price পঁচিছ হাজাৰ টকা।', 'সাত working days লাগিব। মই কাইলৈ quotation পঠিয়াম।']],
  Odia: [['ଆମକୁ whatsapp automation ଦରକାର। ପ୍ରତିଦିନ ଦୁଇଶହ enquiries ଆସେ।', 'ଆମର budget କୋଡ଼ିଏ ହଜାର ଟଙ୍କା।', 'କେତେ ଦିନ ଲାଗିବ?', 'ସୋମବାର ଫୋନ କରନ୍ତୁ।'], ['', 'ଏହାର ଦାମ ପଚିଶ ହଜାର ଟଙ୍କା।', 'ସାତ working days ଲାଗିବ। ମୁଁ କାଲି quotation ପଠାଇବି।']],
  Tamil: [['எங்களுக்கு whatsapp automation வேண்டும். தினமும் இருநூறு enquiries வருகின்றன.', 'எங்கள் budget இருபதாயிரம் ரூபாய்.', 'எத்தனை நாள் ஆகும்?', 'திங்கட்கிழமை மூன்று மணிக்கு கால் பண்ணுங்க.'], ['', 'இதன் விலை இருபத்தைந்தாயிரம் ரூபாய்.', 'ஏழு working days ஆகும். நான் நாளை quotation அனுப்புகிறேன்.']],
  Telugu: [['మాకు whatsapp automation కావాలి. రోజూ రెండు వందల enquiries వస్తాయి.', 'మా budget ఇరవై వేలు రూపాయలు.', 'ఎన్ని రోజులు పడుతుంది?', 'సోమవారం మూడు గంటలకు కాల్ చేయండి.'], ['', 'దీని ధర ఇరవై ఐదు వేల రూపాయలు.', 'ఏడు working days పడుతుంది. నేను రేపు quotation పంపిస్తాను.']],
  Kannada: [['ನಮಗೆ whatsapp automation ಬೇಕು. ಪ್ರತಿದಿನ ಇನ್ನೂರು enquiries ಬರುತ್ತವೆ.', 'ನಮ್ಮ budget ಇಪ್ಪತ್ತು ಸಾವಿರ ರೂಪಾಯಿ.', 'ಎಷ್ಟು ದಿನ ಆಗುತ್ತೆ?', 'ಸೋಮವಾರ ಮೂರು ಗಂಟೆಗೆ ಕಾಲ್ ಮಾಡಿ.'], ['', 'ಇದರ ಬೆಲೆ ಇಪ್ಪತ್ತೈದು ಸಾವಿರ ರೂಪಾಯಿ.', 'ಏಳು working days ಆಗುತ್ತೆ. ನಾನು ನಾಳೆ quotation ಕಳುಹಿಸುತ್ತೇನೆ.']],
  Malayalam: [['ഞങ്ങൾക്ക് whatsapp automation വേണം. ദിവസവും ഇരുന്നൂറ് enquiries വരുന്നു.', 'ഞങ്ങളുടെ budget ഇരുപതിനായിരം രൂപ.', 'എത്ര ദിവസം എടുക്കും?', 'തിങ്കളാഴ്ച മൂന്ന് മണിക്ക് വിളിക്കൂ.'], ['', 'ഇതിന്റെ വില ഇരുപത്തയ്യായിരം രൂപയാണ്.', 'ഏഴ് working days എടുക്കും. ഞാൻ നാളെ quotation അയക്കാം.']],
  Urdu: [['ہمیں whatsapp automation چاہیے۔ روز دو سو enquiries آتی ہیں۔', 'ہمارا budget بیس ہزار روپے ہے۔', 'کتنے دن لگیں گے؟', 'پیر کو تین بجے کال کریں۔'], ['', 'اس کی قیمت پچیس ہزار روپے ہے۔', 'سات working days لگیں گے۔ میں کل quotation بھیج دوں گی۔']]
};
for (const [name, [client, ba]] of Object.entries(TALK)) {
  const r = run(client, ba);
  if (show) console.log(`\n--- ${name} (${r.language})\n${r.summary}\n${r.flags.map(f => `  [${f.kind}] ${f.message} | ${f.quote ?? ''}`).join('\n')}`);
  holds(r.summary, ['WhatsApp automation', '200 enquiries per day', 'budget of ₹20,000', 'quoted ₹25,000', 'how long', '7 working days', 'quotation the following day', 'on Monday'], name);
  check(r.language === name.toUpperCase(), `${name}: the language is named`, r.language);
  check(r.flags.some(f => f.kind === 'LANGUAGE' && f.message.includes(name)), `${name}: the reader is told that this dictionary is new`, r.flags);
  // professional English only
  check(/^[\x20-\x7e₹\n]+$/.test(r.summary), `${name}: the summary is English`, r.summary);
}
// ---- words the engine writes in the letters of the language (the engine for all languages does)
holds(run(['ഞങ്ങളുടെ ബിസിന്സിന് വാട്സാപ്പ് ഓട്ടോമേഷൻ വേണം.', 'ഞങ്ങളുടെ ബജറ്റ് ഇരുപത്തയ്യായിരം രൂപയാണ്.', 'നാളെ ക്വട്ടേശൻ അയക്കൂ.']).summary, ['WhatsApp automation', 'budget of ₹25,000', 'quotation the following day'], 'Malayalam as it was recognised, English words in Malayalam letters');
holds(run(['ہمیں واٹس ایپ آٹومیشن چاہیے۔', 'ہمارا بجٹ پچیس ہزار روپے ہے۔', 'کل کوٹیشن بھیج دیجیے۔']).summary, ['WhatsApp automation', 'budget of ₹25,000', 'quotation'], 'Urdu, English words in Urdu letters');
holds(run(['আমাদের ব্যবসার জন্য হোয়াটসঅ্যাপ অটোমেশন চাই।', 'আমাদের বাজেট পঁচিশ হাজার টাকা।', 'দাম বেশি, একটু কমান।']).summary, ['WhatsApp automation', 'budget of ₹25,000', 'price was high'], 'Bengali, English words in Bengali letters');

// ---- several languages in one meeting
const three = run(['Mujhe WhatsApp automation chahiye.', 'आमचं budget 20,000 रुपये आहे.', 'અમને quotation આવતીકાલે જોઈએ છે.', 'ਸੋਮਵਾਰ call ਕਰੋ।']);
holds(three.summary, ['WhatsApp automation', '₹20,000', 'quotation the following day', 'on Monday'], 'Hindi, Marathi, Gujarati and Punjabi in one meeting'); check(three.language === 'MIXED', 'and it says so', three.language);

// ---- numbers: one number as one, never two as one, and nothing half understood
const n = (s: string) => DICTIONARY.read(s);
for (const [said, want] of [['ਇੱਕ ਲੱਖ ਪੰਜਾਹ ਹਜ਼ਾਰ', '150000'], ['ਡੇਢ ਲੱਖ', '150000'], ['ਢਾਈ ਹਜ਼ਾਰ', '2500'], ['দেড় লাখ', '150000'], ['পাঁচ হাজার পাঁচশো', '5500'], ['ఇరవై ఐదు వేల ఐదు వందలు', '25500'], ['ఒక లక్ష ఇరవై వేలు', '120000'], ['ಇಪ್ಪತ್ತೈದು ಸಾವಿರದ ಐನೂರು', '25500'],
  ['இரண்டு லட்சம்', '200000'], ['ரெண்டு', 'two'], ['ایک لاکھ بیس ہزار', '120000'], ['سات', 'saat'], ['ਦੋ ਤਿੰਨ', 'two teen'], ['இருபத்திமூன்றாயிரத்து ஐநூறு', '23500'], ['முப்பத்தி இரண்டாயிரம்', '32000'], ['நாற்பத்தெட்டு', '48'], ['ഇരുപത്തിയാറായിരം', '26000'], ['മുപ്പത്തഞ്ച്', '35'], ['ಮೂವತ್ತೆರಡು ಸಾವಿರ', '32000'], ['ਤੇਤੀ ਹਜ਼ਾਰ', '33000'], ['تینتیس ہزار', '33000'], ['আটচল্লিশ হাজার', '48000'], ['ముప్పై రెండు వేలు', '32000'], ['২৫০০০', '25000'], ['૨૫', '૨૫']] as const) check(n(said) === want, `${said} is ${want}`, n(said));
for (const [said, not] of [['எங்கள் budget பத்தொன்பதினாயிரம் ரூபாய்', '₹'], ['ਸਾਡਾ budget ਇੱਕ ਲੱਖ ਕਖਗ ਹਜ਼ਾਰ ਰੁਪਏ ਹੈ', '₹'], ['ہمارا budget قخغ ہزار روپے ہے', '₹']] as const) {
  const r = run([said]); check(!r.summary.includes(not), `an amount that is not understood is left out: ${said}`, r.summary); check(r.flags.some(f => /could not be read/.test(f.message)), 'and pointed out', r.flags);
}
check(n('তিনি আসবেন').startsWith('x') && n('তিনিটা ৰেষ্টুৰেণ্ট').startsWith('teen'), 'a word that is three in Assamese is no number in Bengali', n('তিনি আসবেন'));
check(dictionaryLanguage('আমাৰ') === 'Assamese' && dictionaryLanguage('আমার') === 'Bengali' && dictionaryLanguage('hello') === null, 'Assamese and Bengali are told apart');
// ---- what a speech engine really wrote on 27 December 2026 (computer voices): a letter wrong here and there. Names are still known and reported as read; numbers are not guessed
const heard = run(['ദിവസവും ഇരുന്നൂറ് അന്വേഷണങകൾ വരുന്നു', 'നങങ്ളക്ക് വാട്സാക്പ് ഓട്ടോമേഷൻ വേണം', 'ഞങ്ങളുടെ ബജറ്റ് ഇരുപത്തയയായിരം രുപയാണ്'], ['ഞാൻ നാളെ കട്ടേഷൻ അയക്കാം']);
holds(heard.summary, ['200 enquiries per day', 'WhatsApp automation', 'quotation the following day'], 'Malayalam as recognised'); check(!heard.summary.includes('₹') && heard.flags.some(f => f.quote?.includes('ഇരുപത്തയയായിരം')) && heard.corrections.some(c => c.to === 'WhatsApp'), 'its budget with a wrong letter is no amount but a question to the reader; the names are reported', [heard.flags, heard.corrections]);
const seven = run(['कितने दिन लगेंगे?'], ['साथ दिन लगेंगे।']); check(!/\d+ days/.test(seven.summary) && seven.flags.some(f => /number of days/.test(f.message)), '"सात दिन" heard as "साथ दिन" is not sixty days', [seven.summary, seven.flags]);
check(run(['How much is it?'], ['the prices tirty thousand rupies']).flags.some(f => /could not be read/.test(f.message)), 'an English amount with a letter wrong is pointed out too');
check(run(['किती दिवस लागतील?'], ['साठ दिवस लागतील.']).summary.includes('60 days'), 'but "साठ" is');
holds(run(['रोज दोनशे एन्क्वायरी येतात.']).summary, ['200 enquiries per day'], 'Marathi: दोनशे'); holds(run(['રોજ બસો ઇન્કવાયરી આવે છે.']).summary, ['200 enquiries per day'], 'Gujarati: બસો'); check(!run(['રોજ બસો ઇન્કવાયરી આવે છે.']).corrections.length && run(['અમને પોટોમેશન જોઈએ છે.']).corrections[0]?.from === 'પોટોમેશન', 'a right word is no correction, and a corrected one is shown in its own letters'); holds(run(['रोज दो सौ इंक्वायरी आती हैं।']).summary, ['200 enquiries per day'], 'Hindi: दो सौ');
check(run(['आम्हाला वहातसेफ पाहिजे']).flags.some(f => f.kind === 'NOT_SUMMARISED'), 'a wish that is not understood is never left out in silence');
// ---- refusals and what is unknown
const no = run(['எங்களுக்கு website வேண்டாம்.']); check(no.summary.includes('not required') && !no.summary.includes('interest in a website'), 'Tamil: not wanted is not wanted', no.summary);
const unknown = run(['நேற்று மழை பெய்தது மிகவும் நன்றாக இருந்தது.']); check(!unknown.summary && unknown.flags.some(f => f.kind === 'NOT_SUMMARISED'), 'what no rule understands is shown, not guessed', [unknown.summary, unknown.flags]);
check(run(['ಸರಿ', 'ಧನ್ಯವಾದಗಳು']).summary === '', 'polite words make no summary');
// ---- numbers as they are spoken in the older languages, and what they stand for
for (const [said, want] of [['Our budget is twenty-five thousand rupees.', 'budget of ₹25,000'], ['Mera budget pachis hazaar hai.', 'budget of ₹25,000'], ['मेरा बजट पच्चीस हजार है।', 'budget of ₹25,000'], ['आमचं बजेट पंचवीस हजार आहे.', 'budget of ₹25,000'], ['અમારું બજેટ પચ્ચીસ હજાર છે.', 'budget of ₹25,000'],
  ['Our budget is one lakh fifty thousand.', 'budget of ₹1,50,000'], ['हमारा बजट डेढ़ लाख रुपये है।', 'budget of ₹1,50,000'], ['We have two hundred customers.', '200 customers'], ['We need it in seven working days.', 'completed within 7 working days'], ['Please call me on Monday at three PM.', 'on Monday at 3 pm'],
  ['આવતા સોમવારે ત્રણ વાગ્યે કોલ કરો.', "on Monday at 3 o'clock"], ['Can you give a 10% discount?', 'requested a discount, mentioning 10%'], ['Hum advance paanch hazaar denge.', 'advance payment of ₹5,000'], ['Baaki payment 15000 baad mein denge.', 'balance payment of ₹15,000']] as const) check(run([said]).summary.includes(want), `"${said}" is ${want}`, run([said]).summary);
check(!/₹/.test(run(['We have two hundred customers.']).summary), 'customers are no money');
// a wish for a discount is never an approved one, and a wished date is never a promised one
const wish = run(['Can you give 10% discount?', 'We need it in seven working days.'], ['I will check with my manager.']); check(!/offered|agreed|approved|indicated a timeline/.test(wish.summary), 'asked for is not granted', wish.summary);
// ---- Amuwa's names, also where they are written in another way
for (const [said, want] of [['We need Crocodial for our business.', 'Crocodial'], ['Hume crocodile calling system chahiye.', 'Crocodial'], ['We need Digitree for our shop.', 'Digitree'], ['We need Google Ads for our business.', 'Google Ads'], ['We need a Google Business Profile.', 'Google Business Profile'], ['Hume AI Automation chahiye.', 'AI Automation'], ['We need Meta Verification.', 'Meta Verification'],
  ['हमें गूगल ऐड्स चाहिए।', 'Google Ads'], ['எங்களுக்கு ஏஐ காலிங் வேண்டும்.', 'AI Calling'], ['మాకు డిజిటల్ మార్కెటింగ్ కావాలి.', 'Digital Marketing'], ['ہمیں اے آئی کالنگ چاہیے۔', 'AI Calling']] as const) check(run([said]).summary.includes(`interest in ${want}`), `"${said}" names ${want}`, run([said]).summary);
check(!run(['We saw a crocodile at the zoo with family yesterday.']).summary.includes('Crocodial'), 'a crocodile alone is not Crocodial');
console.log(`\n=== MEETING SUMMARY LANGUAGES PASSED (${passed}) ===`);
