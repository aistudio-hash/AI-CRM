import { phrases, type Phrases } from './phrases.js';

/**
 * What the engine listens for, in English, Hindi, Hinglish, Marathi and Gujarati (all in one Roman spelling: script.ts), and the English it writes for
 * it. Every entry pairs a finished English wording with the words that prove it. To teach the engine something new, add a line here and a case to
 * supabase/tests/meeting_summary_engine.test.ts.
 */
const L = phrases;

export const NOT = L('not, no, dont, do not, never, cannot, cant, wont, didnt, doesnt, isnt, nahi, nai, nahin, nako, nakoy, nathi, naka, mat, nko, without');
export const QUESTION_START = /^ (?:how|what|when|where|which|who|why|can|could|will|would|is|are|does|do|shal|kia|kya|kitna|kitne|kitni|kaise|kab|kevha|kiti|kasa|kashi|kasi|kay|kai|kem|ketla|ketlu|ketlo|ketli|kevi|kiare|kyare|shu) /;
export const QUESTION = L('kya, kitna, kitne, kitni, kaise, kab, kevha, kiti, kasa, kashi, kay, kem, ketla, ketlu, ketlo, ketli, kevi rite, kyare, shu, how much, how many, how long, can you tell, can we, can it, can this, is it possible, is there, do you, does it, does this, will it, ho sakta|sakti hai kya, what is, what about, what are, i want to know, wanted to know, janna tha|hai|chahta');
export const WANT = L('need, needs, needed, want, wants, require*, looking for, interested, would like, id like, we should have, should be able, prefer, hoping, chahiye, chahte, chahta, chahti, pahije, pahijet, pahijey, hava ahe, havi ahe, have ahe, hav aahe, havay, joie, joiye, joiyeche, joiyechhe, joiti, joitu, karvana, karwana, karana hai, karaych*, karaycha, karaychi, karvu che, karvi che, karavvu, banvana, banwana, banavaych*, lagana hai, lena hai, lagtil, lagnar, levu|leva|levi che, interest hai, zarurat, zaroorat, jarurat, garaj, jarur che, requirement');
export const NOT_WANTED = L('dont need|want, do not need|want, dont|not|never think|feel|believe .. need|want|require*, no thanks, not need|want|require|required|needed, not interested in, no need, no requirement, nahi chahiye, chahiye nahi, nai chahiye, zarurat|zaroorat|jarurat nahi, nako, garaj nahi, nahi pahije, nathi joitu|joiti|joitu, jarur nathi, interest nahi, interest nathi');

export interface Wording { id: string; en: string; words: Phrases }
const w = (id: string, en: string, words: string): Wording => ({ id, en, words: L(words) });

/** Things a client may want, ask about or be shown. */
export const TOPICS: Wording[] = [
  w('bulk', 'bulk messaging', 'bulk message*|messaging|sms|whatsapp, bulk .. message*|messaging, broadcast*, ek saath .. message*, ekdam .. message*, message .. sabko|sagalyanna|badhane'),
  w('auto-reply', 'automatic replies to customer messages', 'auto reply|replies|response*, automatic reply|replies|response*|message*|answer*, automatic .. reply|jawab|javab|uttar, automated reply|replies|response*|message*, chatbot*, chat bot*, apne aap .. reply|jawab|message*, reply .. automatic*, reply automat*, aapoaap .. reply|uttar|jawab|message*, instant reply|replies'),
  w('blue-tick', 'WhatsApp blue tick verification', 'blue tick, bluetick, green tick, verified account|badge|number, blue mark'),
  w('follow-up', 'follow-up management', 'follow up*, followup*, followups'),
  w('lead-management', 'the management of leads and enquiries', 'lead* manage*|track*, manage .. lead*|enquir*|inquir*, track .. lead*|enquir*|inquir*, enquir*|inquir* manage*|track*, all .. leads|enquiries in one place, sab leads|enquiries ek jagah, lead* .. ek jagah'),
  w('reminders', 'automatic reminders', 'reminder*'),
  w('reports', 'reports', 'report, reports, reporting, dashboard*'),
  w('catalogue', 'an online product catalogue', 'catalogue*, catalog*, product list online'),
  w('online-orders', 'online ordering', 'online order*, order* online, whatsapp par|var|pe|on|through|se order*, orders|order .. whatsapp par|var|pe, digital menu, online menu'),
  w('online-payment', 'online payment collection', 'payment collect*|link*|gateway, online payment*, collect payment*, upi'),
  w('booking', 'appointment booking', 'appointment* book*|booking|system|schedul*, book* appointment*, booking system, online booking, appointments'),
  w('website', 'a website', 'website*, web site'),
  w('advertising', 'online advertising', 'facebook ad*, google ad*, instagram ad*, online ad*, run ads, ads run, ads chala*, vigyapan, jahirat*, jaherat*, advertis*'),
  w('more-leads', 'generating more leads and customers', 'more leads|customers|enquiries|sales, zyada|jyada leads|customer*|grahak|enquir*, jast leads|customer*|grahak|enquir*, vadhare|vadhu leads|customer*|grahak|enquir*, lead generation, generate leads, naye|navin|nava customer*|grahak|leads, increase .. sales|leads|customers, sales badha*|vadhav*|vadhar*'),
  w('social-media', 'social media management', 'social media, instagram page|handle, insta page'),
  w('multi-user', 'access for several team members', 'multiple user*|staff|people|person*|agent*|device*, multi user, several user*, sab staff .. use|access, separate login*, alag login*'),
  w('training', 'training for the team', 'training, train .. staff|team, staff .. train, sikhayenge, sikha doge|denge, shikvnar, shikvun, shikhvadsho, shikhvadi'),
  w('support', 'technical support', 'technical support|help, customer support, support team|milega|milel|malse|malshe|kasa|kaise|kevi, after sales, after sale, support .. available|provide*, support'),
  w('security', 'data security', 'data secur*|safe*|privacy|leak*, secur* .. data, data .. safe|secure|surakshit'),
  w('same-number', 'keeping the existing WhatsApp number', 'same number, existing number, wahi number, current number, number change, number badal*, toch number, ej number'),
  w('mobile-app', 'a mobile application', 'mobile app*, android app*, phone app*'),
  w('qr-menu', 'a digital QR menu', 'qr menu*|menyu, digital menu*|menyu, menu*|menyu .. qr, kyu ar menu*|menyu, qr code menu*'),
  w('whatsapp-automation', 'WhatsApp automation', 'whatsapp automat*, whats app automat*, automat* whatsapp'),
  w('qr', 'QR codes', 'qr code*, qr, scan code'),
  w('billing', 'billing and invoicing', 'invoice*, billing, bill bana*, bill banav*'),
  w('stock', 'stock management', 'stock manage*, stock maintain*, stock track*, inventory'),
  w('regional-language', 'messages in regional languages', 'regional language*, local language*, hindi|marathi|gujarati message*|reply|support|language, hindi me|mein message*|reply, marathit .. message*|reply, gujarati ma .. message*|reply')
];
/** Software named beside a wish to connect it. */
export const SOFTWARE: Wording[] = [w('tally', 'Tally', 'tally, teli'), w('excel', 'Excel', 'excel'), w('sheets', 'Google Sheets', 'google sheet*'), w('shopify', 'Shopify', 'shopify'), w('zoho', 'Zoho', 'zoho'), w('busy', 'Busy', 'busy software'), w('razorpay', 'Razorpay', 'razorpay, razor pay'),
  w('indiamart', 'IndiaMART', 'indiamart, india mart'), w('justdial', 'Justdial', 'justdial, just dial'), w('website-link', 'their website', 'website'), w('crm-link', 'their CRM', 'crm')];
export const CONNECT = L('integrat*, connect, connects, connected, connecting, sync*, link with|to, jod sakte|na|do|kar, jodna, jodta|jodaycha|jodayche, jodi shakay, jodvu, jodavu, attach');

/** Problems of the client's business, each a finished clause in the past tense. */
export const PROBLEMS: Wording[] = [
  w('missed', 'customer enquiries were being missed', 'miss* .. enquir*|inquir*|lead*|call*|message*|customer*, enquir*|inquir*|lead*|calls|messages|leads .. miss*|chhut*|chut*|sut*|lost|lose|losing, enquir*|inquir*|leads|messages|calls .. rah|reh|nikal jata|jati|jate|jaate|jaati, los* .. enquir*|inquir*|lead*|customer*, enquir*|leads|calls|messages .. rahi jay|jaay, enquir*|leads|calls|messages .. rahun jat*'),
  w('follow-up', 'follow-ups were difficult to manage', 'follow up* .. not|nahi|nai|nathi|difficult|mushkil|problem|forget|bhool*|miss*|late|kathin|avghad, forget|bhool* .. follow up*, difficult|unable|problem|mushkil .. follow up*, followup* .. not|nahi|nai|nathi|difficult|mushkil|problem|miss*|late|kathin|avghad, followups .. nahi|not|nathi'),
  w('slow-reply', 'customers were not receiving timely replies', 'reply|response|answer .. late|delay*|der|slow|time_nahi|time_lag*|ushira|modu|modo|vaar, late reply|replies|response, slow reply|replies|response, der se reply|jawab, ushira reply|uttar, not able to reply, reply|jawab|javab|uttar nahi kar|de|dete|ho|mil*, reply .. nathi, unable to reply|respond'),
  w('unanswered', 'phone calls were often left unanswered', 'nobody|no_one|noone picks|pick|answer*|attend*|receive* .. phone|call*, phone|call|calls .. nahi utha*|uthta|uthate, calls|call|phone .. unanswered|unattended, phone koi nahi utha*'),
  w('time', 'the current process was taking a lot of time', 'time jata|jaata|lagta|lag_jata|waste, takes|taking|consum* .. time, time consum*, khup vel jato|lagto, bahu samay|time jay|lage'),
  w('confusion', 'the current process was causing confusion', 'gondhal*, confusion, confusing, gadbad*, mess, messy, mix up'),
  w('manual', 'much of the work was being done manually', 'manual, manually, manual work, by hand, haath se, hatane, hathi kaam, everything on paper'),
  w('register', 'records were being kept in registers or notebooks', 'register me|mein|par|pe|madhe|ma, in .. register|notebook|diary, notebook, diary, vahi madhe|ma, copy me|mein likh*'),
  w('spreadsheet', 'records were being kept in Excel', 'excel sheet*, in excel, on excel, excel me|mein|madhe|ma|par|pe'),
  w('low-sales', 'sales or customer numbers were low', 'sales|sale|business .. low|down|less|slow|kam|kami|ochhu|ochha|ghat*, customer*|grahak .. nahi_aa*|kam|yet_nahi|yet_nahit|aavta_nathi|avta_nathi|ochha|kami_ho*, less|fewer|not enough customer*|sales|enquir*, not getting .. customer*|leads|enquir*'),
  w('staff-short', 'there was a shortage of staff', 'staff .. kam|less|short*|nahi|nathi|kami|ochho|limited|not_enough, short* .. staff, less staff, no staff, only one person'),
  w('volume', 'the volume of messages or calls was difficult to handle', 'too many .. message*|call*|enquir*, handle|sambhal*|manage .. nahi|difficult|mushkil|problem|nathi|cannot|hot, difficult to handle|manage, cant|cannot handle|manage, sambhalna mushkil, bahut|bahot|khup|ghana|bahu .. message*|call*|enquir* .. handle|manage|sambhal*'),
  w('ads-fail', 'their current advertising was not giving results', 'ads|ad|marketing|advertis* .. no|not|nahi|nathi|nahit .. result*, result* .. nahi|not|nathi .. ads|marketing, result nahi mil*, ads .. paisa|money waste*'),
  w('provider', 'they were already working with another provider or system', 'already using, already have .. software|system|vendor|agency|provider, already working with, current vendor|provider|agency|software, pehle se .. use|software|vendor|agency, aadhi pasun .. vapar*, pehlethi .. vapar*|use, already .. use kar*'),
  w('bad-experience', 'they had a poor experience with a previous provider', 'previous|last|earlier|old vendor|agency|company|provider|software|system .. bad|cheat*|not|poor|fraud|problem|waste*, pehle|pichl* .. agency|company|vendor .. dhoka|kharab|nahi|problem|fraud|waste, company|agency|vendor .. paise|paisa|money .. kaam|kam|work|result nahi, took .. money .. not|no|never, bad experience, kharab experience, aadhi .. agency|company|vendor .. vait|nahi|problem|fasav*, agau .. agency|company|vendor .. kharab|problem')
];

/** Doubts of the client, each what they were concerned about or said. */
export const OBJECTIONS: Wording[] = [
  w('price', 'raised a concern that the price was high', 'expensive, costly, too much .. price|cost|money|paisa, high price|cost|rate, price|cost|rate|charges|amount|budget|kharch|kharcha|fees .. high|zyada|jyada|jast|vadhare|vadhu|bahut, zyada|jyada|jast|vadhare price|cost|rate|charges|paise, zyada|jyada lag raha|rahi, mehenga, mahanga, mehnga, menga, mahag, mahaag, monghu, mongha, moghu, over budget, out of .. budget, budget .. bahar|out|beyond|nahi_hai|baher'),
  w('trust', 'wanted assurance that the service would work for their business', 'guarantee*, gurantee, garanti, how do i|we know|trust, bharosa, vishwas, vishvas, kaam karega kya|ya_nahi, will .. really work, will it work, kaam karel ka, result milega kya|ya_nahi, kaam karshe'),
  w('complex', 'was concerned that the system might be difficult for the team to use', 'difficult|complicated|complex|tough|mushkil|kathin|avghad|aghru .. use|staff|team|chalana|vapar*|samajh*|operate, staff|team|log|loko .. difficult|mushkil|kathin|avghad|aghru|samajh_nahi|not_technical|technical_nahi, technical nahi, not .. technical, not tech savvy'),
  w('blocking', 'was concerned that the WhatsApp number could be blocked', 'number .. block*|ban|banned|band_ho*, whatsapp .. block*|ban|banned'),
  w('later', 'preferred to decide at a later time', 'decide later, think later, later on, not right now, not now, maybe after|later|next, abhi nahi, baad me|mein dekh*|bata*|sochte, nantar bagh*|sangt*|bolu, pachhi joiye|jaishu|kahish|vat, atta nahi, hamna nahi'),
  w('think', 'asked for time to consider the proposal', 'think about it|this, need|want .. think, think over, sochna|sochne|soch*, vichar kar*|karun, vichari ne|le*, need some time, give me|us .. time, thoda time, thoda samay, thoda vel, thodo samay'),
  w('not-interested', 'said that they were not interested', 'not interested, interest nahi, interest nathi, rehne do, rahne do, nako aahe, rahu de')
];
/** With whom the client must speak first. */
const TALK = 'se|sobat|barobar|sathe|shi baat|bat|bol*|vat|charcha|discuss|puch*|vichar*|pooch*';
export const CONSULT: Wording[] = [
  w('partner', 'their partner', `partner ${TALK}, discuss|talk|ask|check|speak|consult .. partner*`), w('family', 'their family', `family|ghar ${TALK}, ghar pe|me|var|ma baat|bat|bol*|vat|puch*|discuss, discuss|talk|ask|check|speak|consult .. family|wife|husband`),
  w('father', 'their father', `papa|father|pitaji|baba|pappa ${TALK}, discuss|talk|ask|check|speak|consult .. father|papa|dad`), w('brother', 'their brother', `bhai|brother|bhau ${TALK}, discuss|talk|ask|check|speak|consult .. brother|bhai`),
  w('owner', 'the business owner', `owner|boss|malik|sheth|seth|malak ${TALK}, discuss|talk|ask|check|speak|consult .. owner|boss|sir|director`), w('team', 'their team', `team|management|staff ${TALK}, discuss|talk|ask|check|speak|consult .. team|management|staff|colleague*`)
];

export const AGREE = L('lets proceed|start|do it|go ahead|finalise|finalize|confirm, go ahead, we can proceed|start, we will proceed|go ahead, i am ready|ready to, ready to proceed|start, please proceed, proceed kar*|karte|karu, final kar*|karte|karu|karun, finalise|finalize kar*, chalu kar do|dya|do|karu|karo, shuru kar do|dijiye|dete|karo|karte, start kar do|dijiye|dya|dijie|do|karo|karte|karu, confirm kar*|hai|che|aahe, deal done, done deal, book kar do|dijiye, karun taka|taku, suru|chalu|start|final karuya|karuyat|karie|kariye, kari do|daiye|aapo');
export const PRICE_ASK = L('how much, price|charge|charges|cost|rate|fees|kharcha|kharch kya|kitna|kitni|kay|kiti|shu|ketli, what .. price|cost|charges|charge|rate, kitna|kitne|kitni .. charge*|cost|price|paisa|paise|rate|kharch*|lagega|lagenge|lagta|ka|ki|padega|hoga, kitna lagega, kitne ka, kimat kya|kitni, kharcha kitna, price .. kitn*|kiti|ketl*, cost .. kitn*|kiti|ketl*, charges .. kitn*|kiti|ketl*|kya|kay|shu, kiti .. paise|charge*|kharch|price|yeil|yeel|lagtil|lagel, ketla|ketlo|ketlu .. paisa|rupiya|kharch|price|charge*|thase|thashe, kimat .. kay|kiti|shu|ketli, pricing, price details, tell me .. price|cost|charges, batao|bataiye .. price|cost|charges|rate, rate kya|kay|shu, kimat|kinmat|kimmat|price|rate|charge|charges .. sanga|batao|bataiye|batado|kaho|janavo');
export const TIME_ASK = L('how long, how many days|weeks, how much time, kitne din, kitna time|samay, kiti divas|divsat|vel|diwas, ketla divas|samay|time, kab tak, kab se, kevha paryant|suru|hoil, kyare thase|sudhi|thashe|chalu, when .. start|live|ready|complete*, what .. timeline, timeline kya|kay|shu');
/** What a client says of a wish with a date to it. */
export const FINISH = L('complete*, finish*, ready, live, start*, implement*, install*, setup, set up, deliver*, need|want it in|within|by|before, urgent*, chalu, shuru, suru, purn, pura, poora, puru, taiyar, tayar, tayyar, ho jana, hona, hoil, zala|jhala pahije, vhayla, thavu, thai javu');
export const SETUP = L('setup, set up, implement*, install*, live, go live, ready, delivery, deliver*, complete*, activat*, start, chalu, shuru, suru, taiyar, tayar, tayyar, timeline, process, lagega|lagenge|lagte|lagtil|lagtat|lagel, ho jayega|jaega, hoil, houn jail|jaeel, thai jase|jashe|jay, thase, thashe, launch*, onboard*');

/** What a promise or a request is about: [promise, "sharing the quotation"], [request, "a quotation"]. */
export interface ActionWording { id: string; doing: string; thing: string; words: Phrases; clientDoing?: string }
const a = (id: string, doing: string, thing: string, words: string, clientDoing?: string): ActionWording => ({ id, doing, thing, words: L(words), clientDoing });
export const ACTIONS: ActionWording[] = [
  a('quotation', 'sharing the quotation', 'a quotation', 'quotation*, quote, estimate, proposal, kotation'),
  a('demo', 'arranging a demonstration', 'a demonstration', 'demo, demos, demonstration, trial'),
  a('payment-link', 'sharing the payment link', 'the payment link', 'payment link'),
  a('invoice', 'sharing the invoice', 'the invoice', 'invoice, proforma'),
  a('agreement', 'sharing the agreement', 'the agreement', 'agreement, contract'),
  a('documents', 'explaining the required documents', 'the list of required documents', 'documents, document, kagaz*, kagad*, gst certificate, logo', 'sharing the required documents'),
  a('advance', 'confirming the advance payment', 'the payment details', 'advance pay*|bhej*|transfer|de|deta|deto, pay .. advance, payment kar dunga|dungi|denge|deta|deto|dein, i will pay, paise bhej*, payment kari daish|desu', 'making the advance payment'),
  a('details', 'sharing further details', 'further details', 'details, detail, brochure, information, jankari, mahiti, pdf, presentation, profile, sample*, features list', 'sharing further details'),
  a('call', 'calling the client again', 'another call', 'call me, follow up on|at|by|call|karna|karo|kariye|kijiye|again|tomorrow|next|kal, folow up on|at|call|kariye|kijiye, folu up call|kijiye, call you|back|karunga|karungi|karta|karti|karto|karte|karenge|karish|karu|karo|kariye|kijiye|again, call|phone karna|kara|karjo, phone karunga|karungi|karta|karto|karte|karenge|karish|karo|kariye|kara, give .. call, phone kar*', 'calling back'),
  a('meeting', 'arranging a further meeting', 'a further meeting', 'visit*, meet you|again|tomorrow|on|at, next meeting, another meeting, meeting rakh*|theva|schedule|fix|arrange|kar*, milte hain|hai, milenge, bhetu|bhetuya|bhet*, malishu|malie|maliye, office aa*|ye*|aav*', 'meeting again'),
  a('confirm', 'confirming the details', 'a confirmation', 'confirm*, let you know, bata dunga|dungi|denge|deta|deti, bataunga, bataungi, batata|batati|batate hu|hoon|hain, sangto, sangte, sangen, kalvto, kalvte, kalavto, kalavte, janavish, janavu, kahish, jaan karis, update you, get back', 'confirming their decision')
];
export const PROMISE = L('will, dugi, duga, dungi, dege, karugi, karuga, shall, ill, email|mail|send you, well send|share|call|arrange|do, let me send|share|arrange|check, going to, bhejta|bhejti|bhejte hu|hoon|hun|hain|hai, bhej deta|deti|dete|dunga|dungi|denge, kar deta|deti|dete|dunga|dungi|denge, karta|karti|karte hu|hoon|hun|hain, deta|deti|dete hu|hoon|hun|hain, dunga, dungi, denge, bata deta|deti|dete, batata|batati|batate hu|hoon|hain, pathavto, pathavte, pathvto, pathvte, pathavun deto|dete|dein, pathvun deto|dete|dein, karto, karte, karun deto|dete|dein, deto, dete, dein, deu, moklu chu, mokli aapis|apish|aapish|daish|dais, moklish, moklavish, moklavi daish, karish, aapish, apish, aapisu, kari aapish|apish|daish, sangto, sangte, sangen, kalvto, kalvte, kalavto, kalavte, janavish, kahish, milte hain|hai, bhetu');
export const PROMISE_WORD = / \S+(?:unga|ungi|enge|enga|egi) /;
export const REQUEST = L('call me, call|phone karna|kariye|karo, send me|us|it|the|a, please, kindly, can you, could you, share .. with me|us, give me|us, bhej do|dijiye|dena|dijie|dijiyega, bhejo, bhejiye, bhejna, de do|dijiye|dijie|dena, dijiye, kara, karjo, dikhao, dikhaiye, dikha do|dijiye, bataiye, batao, bata do|dijiye, pathva, pathava, pathav, pathavun|pathvun dya|de, dya, dakhva, dakhava, sanga, moklo, moklavo, mokli do|aapo|aapjo|dejo, moklavjo, mokaljo, aapo, aapjo, batavo, batavjo, kar do|dijiye, karo, kariye, kijiye, need, want, would like, chahiye, pahije, hava ahe, havi ahe, joie, joiye');
export const CUSTOM = L('custom*, customis*, customiz*, as per .. requirement*, according to .. requirement*, hisaab se, hisab se, pramane, apne requirement');

export const DISCOUNT = L('discount*, less kar*, kam kar*|karo|karke, kami kar*|kara, ochhu kar*, ochha kar*, chhoot, chhut do|dijiye|milegi, savlat, soot, offer, concession, reduce, best price, last price, final price kya|kitna, %|percent off');
export const ADVANCE = L('advance, token, upfront, up front, booking amount, aagau, deposit, first payment, pehle payment'), BALANCE = L('balance, remaining, baki, baaki, rest .. payment|amount, bacha hua, urlel*, urel*'), INSTALMENT = L('emi, installment*, instalment*, kist, kisht, kishton, hapta, hapte, hafto me payment, two|three|2|3 parts, monthly payment, part payment');
/** "aapka budget bataiye" asks as much as "what is your budget?" */
export const TELL = L('bataie, batao, batana, bata do|dijie|dena|de, sanga, sangu, sang, kaho, kahejo, janavo, janavjo, tell me|us, let me|us know');
export const BUDGET = L('budget*, bajat, bajag, bajet, can spend, can invest, spend kar*, kharch kar sakt*, kharch karu|karun, afford, invest kar*, paryant karu|jau, itna de sakt*, de sakte hain, sudhi kharch');
export const CURRENT_SPEND = L('kharch|spend karte|karta|kar_rahe, karto kharch, currently, already pay*|spend*, abhi .. de|kharch*|pay|spend|lagta|jata, sadhya, atyare, hal ma, we pay, we are paying|spending, right now .. pay*|spend*');
export const PAST_SPEND = L('were|was paying|spending, used to pay|spend, paid .. previous|earlier|last, pehle .. dete|kharch, pehle .. dete the');
/** "if you make it 22,000 I will finalise" agrees to nothing yet. */
export const CONDITION = L('if, agar, provided, toh main|hum|mai|final|pakka, tar mi|amhi, jo tame');
export const GUARANTEE = L('guarantee*, gurantee, garanti');
export const SETUP_FEE = L('setup|set_up|installation|activation|onboarding|registration fee|fees|charge|charges|cost');
export const DELIVERY = L('deliver*');
export const PRICE_TALK = L('price*, cost*, charge*, rate, rates, package*, plan, plans, fee|fees, kimat, kimmat, bhav, subscription, padega, padegi, lagega, lagenge, lagte|lagtil|lagel, padel, thase, thashe, hoga, monthly, yearly, one time, starting, starts|start from|at|hota');
export const SECTORS: Wording[] = [w('jewellery', 'jewellery', 'jewel*, sona, gold shop, sonar'), w('restaurant', 'restaurant', 'restaurant*, hotel, cafe, dhaba, food business'), w('clothing', 'clothing', 'saree, kapad, kapda, garment*, clothing, cloth, kapde, kapda, kapad*, saree*, sari, boutique, textile*, fashion'), w('medical', 'healthcare', 'clinic*, hospital*, doctor, medical, dental, dawakhana, davakhana, pharmacy'),
  w('property', 'real estate', 'real estate, property, builder*, flats'), w('education', 'education', 'coaching, classes, school, institute, tuition*, academy, students, student'), w('salon', 'salon and beauty', 'salon*, parlour, parlor, spa, beauty'), w('travel', 'travel', 'travel*, tour*, tourism'), w('gym', 'fitness', 'gym, fitness, yoga'),
  w('grocery', 'grocery', 'grocery, kirana, supermarket'), w('manufacturing', 'manufacturing', 'manufactur*, factory, karkhana'), w('furniture', 'furniture', 'furniture, interior*'), w('automobile', 'automobile', 'car showroom, automobile*, bike showroom, garage'), w('bakery', 'sweets and bakery', 'bakery, cake*, sweets, mithai'), w('electronics', 'electronics', 'electronics, mobile shop, electrical*')];
export const OWN_BUSINESS = L('my|our|hamara|hamari|humara|humari|mera|meri|amcha|amchi|aamcha|aamchi|maza|mazi|majha|majhi|amari|amaru|maru|mari|amaro|maro .. business|shop|store|dukan|clinic|company|work|kaam|dhandha|dhanda|vyavsay|vyapar, we are in|into, we run|have|own|sell|do, i run|have|own|sell, business hai|aahe|ahe|che, dukan hai|aahe|ahe|che, dukaan hai|aahe|ahe|che');

/** "we have to call everybody" asks nobody to call. */
export const DUTY = L('karna|karni|karne padta|padti|padte|hota|hoti, have|has to call, had to call, karava lage');
export const TROUBLE = L('cant hear, cannot hear, not audible, voice .. break*|breaking|cut*|kat, awaaz|awaj|avaj .. nahi|nathi|break|kat*, network issue|problem|nahi, internet .. slow|issue|problem|gone, connection .. lost|issue|problem, call .. drop*|cut*|disconnect*, inaudible, crosstalk');
export const SMALL_TALK = L('good morning|afternoon|evening, hello, hi, hey, namaste, namaskar, namaskaar, kem cho, kaise hain|hai aap|ap, aap kaise, how are you, kase ahat|aahat, thank you, thanks, dhanyavad, dhanyawad, aabhar, shukriya, bye, nice to meet, have a nice|good, welcome, okay, ok, sure, right, haan, ha ji, hanji, ji haan, thik hai, theek hai, accha, acha, barobar, chalo, great, perfect, very good, bahut accha');
/** Words that add nothing to a statement when it is quoted. */
export const FILLER = /(?:^|\s)(?:u+m+|u+h+|e+r+m*|a+h+|hmm+|you know|i mean|basically|actually|like,|so,|well,|okay so|ok so|matlab|toh|arre|are bhai|na\?)(?=[\s,.?!]|$),?/gi;

/** How a name that was read from nearly the same letters is shown to the reader. */
export const NAME_OF: Record<string, string> = { whatsapp: 'WhatsApp', grahak: 'customers', monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday', 'digital marketing': 'Digital Marketing' };
/** One phrase as a list, for the short lists of the rules. */
export const phrasesOf = (s: string): Phrases => phrases(s);
