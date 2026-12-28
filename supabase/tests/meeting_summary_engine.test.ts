/**
 * The native meeting summary engine (shared/meetingSummary; docs/MEETING_SUMMARY_ENGINE.md): five languages, original scripts and Roman, messy captions,
 * amounts, who said what, and above all what must NOT be written. All people and businesses are made up.
 */
import { ENGINE_VERSION, summariseMeeting, type SummaryInput } from '../../shared/meetingSummary/index.js';
import { entitiesIn } from '../../shared/meetingSummary/entities.js';
import { fold, romanise } from '../../shared/meetingSummary/script.js';
import { dropRepeats, joinCaptions, readTranscript } from '../../shared/meetingSummary/transcript.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : typeof extra === 'string' ? extra : JSON.stringify(extra, null, 1)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const all: { input: SummaryInput; summary: string }[] = [];
const run = (input: SummaryInput) => { const r = summariseMeeting(input); all.push({ input, summary: r.summary }); return r; };
const holds = (text: string, words: string[], label: string) => { for (const w of words) check(text.includes(w), `${label}: "${w}"`, text); };
const lacks = (text: string, words: string[], label: string) => { for (const w of words) check(!text.includes(w), `${label}: never "${w}"`, text); };
const flagged = (r: ReturnType<typeof run>, kind: string, part = '') => r.flags.some(f => f.kind === kind && (f.message + (f.quote ?? '')).includes(part));

// ---- one Roman form
check(romanise('करना चाहिए').trim() === 'karna chahie' && romanise('બજેટ ₹૨૫,૦૦૦') === 'budget ₹25,000' && romanise('पार्टनरशी') === 'partner shi', 'Devanagari and Gujarati are written by sound, English words come back, digits are ordinary');
check(fold('chaahiye') === fold('chahiye') && fold('nahin') === fold('nahi') && fold('15000') === ' 15000 ' && fold('3300') === ' 3300 ', 'spelling habits fold together; the digits of a number never do');

// ---- numbers
const money = (s: string) => entitiesIn(romanise(s)).filter(e => e.type === 'MONEY').map(e => e.text);
for (const [said, want] of [['Rs. 25,000', '₹25,000'], ['₹1,25,000', '₹1,25,000'], ['price is 25k', '₹25,000'], ['dedh lakh rupaye', '₹1,50,000'], ['dhai hazaar rupaye', '₹2,500'], ['saade teen lakh rupaye', '₹3,50,000'], ['paune do lakh rupaye', '₹1,75,000'], ['budget twenty five thousand', '₹25,000'],
  ['ek lakh bees hazaar rupaye', '₹1,20,000'], ['पच्चीस हज़ार रुपये', '₹25,000'], ['वीस हजार रुपये', '₹20,000'], ['પચાસ હજાર રૂપિયા', '₹50,000'], ['budget 20 to 25 thousand', '₹20,000 to ₹25,000'], ['15,000 rupees one time', '₹15,000 as a one-time charge'], ['2500 rupees mahine ka', '₹2,500 per month'], ['budget 25 hazaar tak', 'up to ₹25,000']] as const) check(money(said).join('|') === want, `"${said}" is ${want}`, entitiesIn(romanise(said)));
check(money('my number is 9876543210').length === 0 && money('we have 3000 customers').length === 0 && money('call me at 5 pm').length === 0, 'a phone number, a count and a time are no amounts');

// ---- captions
check(dropRepeats('we need we need a website a website') === 'we need a website' && dropRepeats('20 20 cards') === '20 20 cards', 'stammered words are said once; numbers are left alone');
check(joinCaptions('we run a shop in', 'we run a shop in Thane') === 'we run a shop in Thane' && joinCaptions('our staff cannot handle calls', 'cannot handle calls on Sunday') === 'our staff cannot handle calls on Sunday' && joinCaptions('yes', 'the price is high') === null, 'growing and overlapping captions are joined, new words are not');
const t1 = readTranscript({ transcript: 'Asha: Budget is fixed.\nBudget: 25,000\nAsha: Okay.\nRavi: Sure.\nRavi: Fine.' });
check(t1.speakers.join() === 'Asha,Ravi', '"Budget: 25,000" is no speaker', t1.speakers);

// ---- English, with growing captions, a misheard product and a refusal
const en = run({ clientName: 'Rahul Shah', businessName: 'Shah Jewellers', associateName: 'Priya Nair', transcript: `Priya Nair
Good morning Rahul sir
Rahul Shah
We run a jewellery shop and we have 3 branches in Thane
We run a jewellery shop and we have 3 branches in Thane and around 12 staff.
Rahul Shah
We get about 80 enquiries every day on WhatsApp but we are missing many enquiries and follow ups are not done on time.
Priya Nair
We are from am you a company and we provide what's up api for business with bulk messaging and automatic replies.
Rahul Shah
We need automatic replies and bulk messages. We don't need a website.
Rahul Shah
Can it connect with Tally?
Priya Nair
Yes it can. The WhatsApp Business API is 15,000 rupees one time and AI Calling is 25k per month.
Rahul Shah
That is expensive. My budget is around 20 to 25 thousand.
Priya Nair
I can give 10% discount. You have to pay 50% advance.
Rahul Shah
How many days will the setup take?
Priya Nair
Setup will take 7 working days.
Rahul Shah
I will discuss with my partner. Please send me a customised quotation.
Priya Nair
Sure, I will share the quotation tomorrow and I will call you on Friday at 4 pm.` });
holds(en.summary, ['Rahul Shah of Shah Jewellers', '3 branches and 12 staff members', '80 enquiries per day', 'enquiries were being missed', 'integration with Tally', 'a website was not required', '₹15,000 as a one-time charge for WhatsApp Business API', '₹25,000 per month for AI Calling',
  '₹20,000 to ₹25,000', '10%', 'advance payment of 50%', '7 working days', 'the price was high', 'their partner', 'a customised quotation', 'sharing the quotation the following day', 'on Friday at 4 pm'], 'English');
lacks(en.summary, ['interest in a website', '₹1 ', '₹150', '- ', '•'], 'English');
check(en.summary.split('\n\n').length >= 3 && en.summary.split('\n\n').length <= 5 && en.language === 'ENGLISH', 'English: three to five paragraphs', en.summary);
check(en.corrections.some(c => c.to === 'Amuwa Corporation') && en.corrections.some(c => c.from === 'whats up api' && c.to === 'WhatsApp Business API'), 'the misheard names are reported', en.corrections);
check(en.stats.duplicatesRemoved > 0 && en.engineVersion === ENGINE_VERSION && en.evidence.every(e => e.quote && en.summary.includes(e.statement)), 'every sentence has its evidence');

// ---- Hinglish
const hg = run({ transcript: `BA: Namaste sir, main Amuwa se bol raha hoon. Aapka budget kitna hai?
Client: Hamara budget 25 hazaar tak hai.
Client: Hamari kapde ki dukaan hai, do dukaan hai aur roz 50 customer aate hain.
Client: Bahut saare message aate hain, reply karne mein der ho jati hai aur leads miss ho jate hain.
Client: Mujhe WhatsApp API aur blue tick chahiye. Website nahi chahiye.
BA: Sir hum WhatsApp Business API aur AI calling provide karte hain.
Client: Kitna charge lagega?
BA: Sir dedh lakh rupaye saal ka lagega, GST alag.
Client: Yeh toh bahut mehenga hai. Thoda kam karo.
BA: 1 lakh 20 hazaar mein kar dunga final.
Client: Setup mein kitne din lagenge?
BA: 10 din mein live ho jayega.
Client: Theek hai, quotation bhej dijiye. Main bhai se baat karke bataunga.
BA: Kal quotation bhej dunga.` });
holds(hg.summary, ['clothing sector and has 2 shops', 'up to ₹25,000', 'timely replies', 'blue tick', 'a website was not required', '₹1,50,000 plus GST per year and later ₹1,20,000', 'requested a discount', '10 days', 'their brother', 'requested a quotation', 'sharing the quotation the following day'], 'Hinglish');
check(hg.language === 'HINGLISH', 'Hinglish is recognised', hg.language);

// ---- Hindi, Marathi and Gujarati in their own scripts
const hi = run({ clientName: 'राहुल', associateName: 'प्रिया', transcript: `प्रिया: नमस्ते सर, आपका बिज़नेस क्या है?
राहुल: हमारी ज्वेलरी की दुकान है और हमारे पास पाँच ब्रांच हैं।
राहुल: हमें व्हाट्सएप एपीआई और ऑटोमैटिक रिप्लाई चाहिए। ग्राहकों को रिप्लाई देर से मिलता है।
राहुल: हमारा बजट ₹२५,००० है। कितना खर्च आएगा?
प्रिया: सर, तीस हज़ार रुपये लगेगा।
राहुल: यह महंगा है, थोड़ा डिस्काउंट दीजिए।
प्रिया: मैं कल कोटेशन भेज दूंगी।` });
holds(hi.summary, ['jewellery sector and has 5 branches', 'WhatsApp Business API', 'timely replies', 'budget of ₹25,000', 'quoted ₹30,000', 'requested a discount', 'the price was high', 'sharing the quotation the following day'], 'Hindi');
check(hi.language === 'HINDI', 'Hindi is recognised');
const mr = run({ transcript: `BA: नमस्कार, तुमचा व्यवसाय काय आहे?
Client: आमची साडीची दुकान आहे. आम्हाला व्हॉट्सॲप एपीआय पाहिजे.
Client: आमच्या खूप लीड्स सुटतात आणि फॉलोअप होत नाही.
Client: किती खर्च येईल?
BA: वीस हजार रुपये लागतील.
Client: खूप महाग आहे. मी पार्टनरशी बोलून सांगतो.
Client: वेबसाइट नको.
BA: मी उद्या कोटेशन पाठवतो.` });
holds(mr.summary, ['clothing sector', 'WhatsApp Business API', 'enquiries were being missed', 'follow-ups', '₹20,000', 'the price was high', 'their partner', 'not required', 'sharing the quotation the following day'], 'Marathi');
check(mr.language === 'MARATHI', 'Marathi is told from Hindi', mr.language);
const gu = run({ transcript: `BA: નમસ્તે, તમારો બિઝનેસ શું છે?
Client: અમારી કાપડની દુકાન છે. અમારે વોટ્સએપ એપીઆઈ જોઈએ છે.
Client: કેટલો ખર્ચ થશે?
BA: પચીસ હજાર રૂપિયા થશે.
Client: બહુ મોંઘું છે. થોડું ઓછું કરો.
BA: હું કાલે કોટેશન મોકલી આપીશ.
Client: Amare website nathi joiti. Mane quotation moklo.` });
holds(gu.summary, ['clothing sector', 'WhatsApp Business API', '₹25,000', 'requested a discount', 'the price was high', 'a website was not required', 'requested a quotation', 'sharing the quotation the following day'], 'Gujarati');
lacks(gu.summary, ['₹6'], 'Gujarati "che" (is) is not six');
check(gu.language === 'GUJARATI', 'Gujarati is recognised');

// ---- conversations the word lists were not written for; each once held a wrong or missing statement
const gym = run({ clientName: 'Vikram', businessName: 'Iron Gym', transcript: `Vikram: Haan toh mera gym hai Vashi mein, 400 members hain, renewal ke time pe sabko call karna padta hai
Bina: Sir AI calling mein ek saath 500 calls ja sakti hain
Vikram: accha, aur iska kharcha?
Bina: 8 rupaye per minute lagta hai, aur 5000 ka recharge minimum
Vikram: theek hai trial karwa dijiye Monday se
Bina: Main Monday ko trial activate karwa dungi` });
holds(gym.summary, ['fitness sector and has 400 members', '₹8 per minute and ₹5,000', 'a demonstration on Monday'], 'gym');
lacks(gym.summary, ['another call'], '"I have to call everybody" asks for no call');
const cafe = run({ clientName: 'Anita', transcript: `Anita: we own a small cafe and right now customers call to order and half the time nobody picks up the phone.
Karan: With AIQR your customers scan a code on the table and order directly.
Anita: Would the menu be in Hindi as well?
Anita: We have 14 tables. How much for that?
Karan: Each standee is 450 rupees, and the software is 999 per month.
Karan: I'll email you the invoice this evening.` });
holds(cafe.summary, ['14 tables', 'left unanswered', '₹450 per standee and ₹999 per month', 'asked: "Would the menu be in Hindi as well?"', 'sharing the invoice the same day'], 'cafe');
lacks(cafe.summary, ['billing'], 'a promised invoice is no billing product');
const chemist = run({ clientName: 'सुनील', transcript: `सुनील: माझे मेडिकल दुकान आहे. औषधांच्या ऑर्डर व्हॉट्सॲपवर येतात पण खूप गोंधळ होतो.
बीना: साहेब, वाबास्टोअर मध्ये सगळ्या ऑर्डर एकाच ठिकाणी दिसतात.
सुनील: याची किंमत किती आहे?
बीना: महिन्याला दीड हजार रुपये.
सुनील: ठीक आहे, मी विचार करून सांगतो.
बीना: मी तुम्हाला सोमवारी फोन करते.` });
holds(chemist.summary, ['healthcare sector', 'confusion', 'Wabastore', '₹1,500 per month', 'asked for time', 'calling the client again on Monday'], 'chemist');

// ---- what must not be written
const no = run({ transcript: `Associate: Would you be interested in AI Calling or digital marketing?
Customer: Not really. We already have an agency for marketing.
Customer: I don't think we need AI calling at this stage.
Associate: Okay. Do you have a budget of 50,000 for this year?
Customer: No, nothing like that.` });
lacks(no.summary, ['expressed interest', '50,000', 'agreed'], 'the Business Associate\'s questions are not the client\'s wishes');
holds(no.summary, ['AI Calling was not required', 'another provider'], 'a refusal');
check(flagged(no, 'INCOMPLETE', 'No next step'), 'no next step is said');
const cond = run({ transcript: 'BA: The yearly plan is 25000 rupees.\nClient: If you make it 22000 I will finalise now.\nBA: I will ask my manager.' });
lacks(cond.summary, ['agreed to proceed'], 'a condition is no agreement');
holds(cond.summary, ['₹22,000'], 'the client\'s offer');
const not = run({ transcript: 'Client: Do you make a mobile app also?\nBA: We do not provide a mobile app.\nClient: Can you guarantee leads?\nBA: No, we cannot guarantee anything.' });
holds(not.summary, ['a mobile application', 'could not be offered'], 'what is not offered');
lacks(not.summary, ['explained a mobile'], 'what is not offered');

// ---- unclear and incomplete
const cut = run({ transcript: `WEBVTT

00:00:01.000 --> 00:00:04.000
Meera: we have two clinics and our receptionist cannot handle so many calls

00:00:05.000 --> 00:00:08.000
Karan: Appointment oh lets patients book a slot online and it is 7,500 per month plus GST

00:00:09.000 --> 00:00:10.000
Meera: Please send me the brochure on WhatsApp.

00:00:11.000 --> 00:00:12.000
Karan: Sure, I will send the brochure today and`, clientName: 'Meera' });
holds(cut.summary, ['2 clinics', 'Appointo', '₹7,500 plus GST per month', 'sharing further details the same day'], 'WebVTT');
check(flagged(cut, 'INCOMPLETE', 'middle of a sentence'), 'a transcript that breaks off is flagged');
const bare = run({ transcript: 'we need AI calling for our clinic but not the website\nwhat is the price\nit is 18000 per month plus GST\nthe number is 45000 I think\nเราต้องการ' });
holds(bare.summary, ['AI Calling', 'A price of ₹18,000 plus GST per month was mentioned'], 'no speaker names');
lacks(bare.summary, ['Business Associate quoted', '45,000', 'interest in AI Calling and a website'], 'no speaker names');
check(flagged(bare, 'SPEAKERS') && flagged(bare, 'UNCLEAR', '45,000') && flagged(bare, 'LANGUAGE'), 'unnamed speakers, a number without a meaning and another language are flagged', bare.flags);
const two = run({ transcript: 'Client: Our budget is 20000.\nBA: Okay.\nClient: Actually our budget can go up to 30000.' });
check(flagged(two, 'UNCLEAR', 'More than one budget') && two.summary.includes('₹20,000 and later up to ₹30,000'), 'two budgets: both, in their order, and flagged', two.summary);
const kal = run({ transcript: 'Client: Quotation bhejo.\nBA: Ji, quotation kal.' });
check(!kal.summary.includes('yesterday'), '"kal" alone is never made up');
const short = run({ transcript: 'Client: hello\nBA: hello sir\nClient: call me tomorrow at 5 pm\nBA: ok I will call you tomorrow at 5 pm' });
check(short.summary && !short.summary.includes('\n\n'), 'a short meeting stays one paragraph', short.summary);
for (const junk of ['hello hello\nyes yes\nok bye', '...', 'Client: haan\nBA: ji']) { const r = run({ transcript: junk }); check(r.summary === '' && flagged(r, 'INCOMPLETE', 'not enough'), 'nothing said: no summary is made up', r.summary); }

// ---- for every transcript above
for (const { input, summary } of all) {
  const again = summariseMeeting(input).summary;
  if (again !== summary) check(false, 'the same transcript always gives the same text', again);
  const sentences = summary.split(/(?<=\.)\s+/);
  if (new Set(sentences).size !== sentences.length) check(false, 'no sentence stands twice', summary);
  // every figure of the summary was said, as digits or in words
  const said = new Set(entitiesIn(romanise(input.transcript.replace(/\n/g, ' . ')), true).flatMap(e => e.text.match(/\d[\d,.:]*\d|\d/g) ?? []));
  for (const line of input.transcript.split('\n')) for (const e of entitiesIn(romanise(line), true, true)) for (const n of e.text.match(/\d[\d,.:]*\d|\d/g) ?? []) said.add(n);
  for (const n of summary.replace(/"[^"]*"/g, '').match(/\d[\d,.:]*\d|\d/g) ?? []) if (!said.has(n)) check(false, `the figure ${n} was said`, summary);
}
check(true, `${all.length} transcripts: the same text every time, no sentence twice, no figure that was not said`);
const long = Array.from({ length: 2500 }, (_, i) => `Client: We need automatic replies for enquiry number ${i} because leads are missed.\nBA: The plan is ${1000 + i} rupees per month.`).join('\n').slice(0, 200_000);
const started = Date.now(); const big = summariseMeeting({ transcript: long });
check(big.summary && Date.now() - started < 5000, `a transcript of 2,00,000 characters takes ${Date.now() - started} ms`);
// ---- the two mistakes found while testing phase 1 (26 Dec 2026)
const days = run({ transcript: 'Client: Setup mein kitne din lagenge?\nBA: Setup mein 10 din lagenge.' }).summary;
holds(days, ['how long', '10 days'], 'days asked'); lacks(days, ['pricing', 'price'], 'days asked');
holds(run({ transcript: 'Client: Setup ka kitna charge lagega aur kitne din lagenge?\nBA: Setup 5,000 rupees.' }).summary, ['pricing', 'how long'], 'both asked');
for (const [said, want] of [['we have two shops in Thane and we need a CRM', '2 shops'], ['Hamare paas teen branches hain aur hume WhatsApp API chahiye', '3 branches']] as const) holds(run({ transcript: `BA: Hello.\nClient: ${said}.` }).summary, [want], said);
lacks(run({ transcript: 'BA: Hello.\nClient: We need a CRM for five users.' }).summary, ['has 5'], 'what is wanted is not what they have');
// ---- speech recognition: what Whisper large-v3-turbo really wrote for a made-up conversation (docs/MEETING_SPEECH.md), mistakes included
const en1 = run({ clientName: 'Rahul', businessName: 'Galezo Dhaba', associateName: 'Bina', transcript: 'Bina: Hello sir, I am calling from amywa corporation.\nRahul: Hello, my business is Khaleezo Daba.\nRahul: We receive 150 to 200 inquiries every day.\nRahul: We need WhatsApp automation, AI calling, and a digital QR menu.\nBina: The price is 25,000 rupees.\nRahul: My budget is 20,000 rupees.\nRahul: How long will the implementation take?\nBina: It will take seven working days.\nBina: I will send the quotation tomorrow.\nRahul: Okay, please follow up on Monday at 3pm.' });
holds(en1.summary, ['Galezo Dhaba', '150 to 200 enquiries per day', 'AI Calling', 'WhatsApp automation', 'digital QR menu', 'budget of ₹20,000', 'quoted ₹25,000', '7 working days', 'quotation', 'Monday at 3 pm'], 'benchmark, English');
const hi1 = run({ clientName: 'Rahul', businessName: 'Galezo Dhaba', associateName: 'Bina', transcript: 'Rahul: मुझे WhatsApp, Automation, AI Calling और Digital QR मेन्यू चाहिए.\nBina: इसका प्राइस पर चीज हजार रुपै है\nRahul: मेरा बजग 20,000 रुपए है.\nRahul: implementation में कितना time लगेगा.\nBina: मैं कल कोटेशन भेज दूगी\nRahul: ठीक है, सुम वार को तीन बजे फॉलू अप कॉल कीजिए।' });
holds(hi1.summary, ['WhatsApp automation', 'digital QR menu', 'budget of ₹20,000', 'quotation', "3 o'clock"], 'benchmark, Hindi');
lacks(hi1.summary, ['25,000', '1,000', 'Monday'], 'benchmark, Hindi: what was misheard');
check(flagged(hi1, 'UNCLEAR', 'पर चीज हजार'), 'an amount that was said and not understood is pointed out', hi1.flags);
// ---- the first real call with the extension's own speech recognition (27 Dec 2026): the transcript as it was written, mistakes included
const names = { clientName: 'Riddhi', associateName: 'QA Business Associate' };
const real = run({ ...names, transcript: 'Participants: Tata CLiQ ki.\nParticipants: Thik hai.\nQA Business Associate: Namaste sir, main amvaas se bol rahi hoon.\nQA Business Associate: Aapke business ke requirement bataie.\nParticipants: Hamaara requirement 01 50 to 200 aur ka hai.\nQA Business Associate: Main aapko WhatsApp automation aur AI calling aapke business ke according de sakti hoon aapka budget bataie.\nParticipants: Hamaara budget hai.\nParticipants: 20000?\nQA Business Associate: Thik hai sir main aapko quotation bhejti hoon.' });
holds(real.summary, ['budget of ₹20,000', 'AI Calling and WhatsApp automation', 'quotation'], 'real call');
lacks(real.summary, ['150', 'including WhatsApp automation'], 'real call: nobody can tell what the 150 to 200 are');
check(flagged(real, 'UNCLEAR', '150 to 200') && !flagged(real, 'UNCLEAR', '20,000 was said, but not what'), 'real call: the broken number is pointed out, the budget is understood', real.flags);
check(real.corrections.some(c => c.from === 'amvaas' && c.to === 'Amuwa Corporation'), 'real call: "amvaas" is Amuwa', real.corrections);
// a pause in the middle of a sentence, with nobody asking before it
const parted = run({ ...names, transcript: 'QA Business Associate: Ji sir.\nRiddhi: Hamaara budget hai.\nRiddhi: 20000?' });
holds(parted.summary, ['budget of ₹20,000'], 'a sentence parted by a pause');
check(flagged(parted, 'UNCLEAR', 'two parts'), 'and the reader is told that it was put together', parted.flags);
holds(run({ ...names, transcript: 'Riddhi: Hello.\nQA Business Associate: Iska price hai.\nQA Business Associate: 25000 rupees.' }).summary, ['quoted ₹25,000'], 'a price parted by a pause');
for (const [t, what] of [['Riddhi: Hamaara budget hai.\nQA Business Associate: 20000?', 'said by the other person'], ['Riddhi: Hamaara budget 30000 hai.\nRiddhi: 20000?', 'after a budget that has its amount'], ['Riddhi: Hamaara budget hai.\nRiddhi: 20000 log aate hain.', 'a number that stands for something else']] as const)
  lacks(run({ ...names, transcript: `QA Business Associate: Hello.\n${t}` }).summary, ['budget of ₹20,000'], `not joined: ${what}`);
const daily = run({ ...names, transcript: 'QA Business Associate: Hello.\nRiddhi: Roz 01 50 to 200 enquiries aati hain.' });
holds(daily.summary, ['150 to 200 enquiries per day'], 'a broken 150 with its noun'); check(flagged(daily, 'UNCLEAR', '150 to 200'), 'is to be checked', daily.flags);
lacks(run({ ...names, transcript: 'QA Business Associate: Hello.\nRiddhi: Amvaas ko dukaan band rehti hai.' }).corrections.map(c => c.to).join(), ['Amuwa'], '"amvaas" elsewhere');
// ---- the parts the demo reports show (1.5.0)
const parts = run({ ...names, transcript: 'QA Business Associate: Today I will explain our AI Calling Agent.\nRiddhi: We miss many calls in the evening.\nRiddhi: I need appointment booking. My budget is 25,000.\nQA Business Associate: The price is 30,000 rupees.\nRiddhi: Please send me the quotation.\nQA Business Associate: I will send the quotation tomorrow.' });
holds(parts.sections.requirements.join(' '), ['appointment booking', '₹25,000'], 'what the client wants is a requirement'); holds(parts.sections.discussion.join(' '), ['₹30,000'], 'the price is a point of discussion');
holds(parts.sections.actionItems.join(' '), ['The client requested a quotation', 'The Business Associate committed to sharing the quotation'], 'the next steps are action items, each saying who');
const plainly = (t: string) => t.replace(/\b(?:They|The client|The Business Associate)(?: also| further)? /g, '');
const told = Object.values(parts.sections).flat();
check(told.every(x => plainly(parts.summary).includes(plainly(x))) && plainly(parts.summary).replace(/\s+/g, '').length === told.map(plainly).join('').replace(/\s+/g, '').length, 'every sentence of the summary is in exactly one part, and nothing else is', { parts: parts.sections, summary: parts.summary });
check(Object.values(run({ ...names, transcript: 'QA Business Associate: Hello.' }).sections).every(x => !x.length), 'nothing to say, no parts');
console.log(`\n=== ALL MEETING SUMMARY ENGINE TESTS PASSED (${passed}) ===`);
