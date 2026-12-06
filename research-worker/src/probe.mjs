// What a loaded page shows. Run on a page that has already loaded, so "NOT_DETECTED" means "not seen on this page", never "the business has none".
// Output items match server/ba/researchRecommend.ts ResearchFinding: { key, state, evidenceUrl, detail, checkedAt }.

const PHONE = { width: 390, height: 800 };

const SIGNALS = {
  whatsapp: { href: /wa\.me\/|api\.whatsapp\.com|web\.whatsapp\.com|whatsapp:\/\//i },
  booking: { href: /calendly\.com|appointo|setmore|acuityscheduling|simplybook|youcanbook|zocdoc/i, text: /\bbook(ing)?\b.{0,20}\b(appointment|visit|slot|now|a (call|demo|table))\b|\bschedule (a|an|your)\b|\bappointment\b/i },
  chat: { src: /tawk\.to|crisp\.chat|intercom|tidio|drift\.com|livechatinc|zopim|freshchat|wati\.io|gupshup|chatbot/i },
  ecommerce: { href: /\/cart\b|\/checkout\b/i, text: /\badd to (cart|bag)\b|\bbuy now\b|\bcheckout\b/i, src: /razorpay|checkout\.stripe|paytm|payu/i }
};

/** Collects the few things a page shows (inside the page; no data leaves the browser except these short lists). */
const collect = () => ({
  hrefs: [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href') || '').slice(0, 400),
  texts: [...document.querySelectorAll('a, button')].map(e => (e.textContent || '').trim().slice(0, 80)).filter(Boolean).slice(0, 400),
  srcs: [...document.querySelectorAll('script[src], iframe[src]')].map(e => e.getAttribute('src') || '').slice(0, 200),
  hasForm: [...document.querySelectorAll('form')].some(f => f.querySelector('input[type=email], input[type=tel], textarea')),
  scrollWidth: document.documentElement.scrollWidth
});

/** probePage(page, { url, now }): the findings for a page that has loaded. The browser window is restored after the phone-size measurement. */
export async function probePage(page, { url, now = () => new Date().toISOString() }) {
  const checkedAt = now();
  const mk = (key, state, detail) => ({ key, state, evidenceUrl: url, detail: detail ?? null, checkedAt });
  const desktop = await collect_(page);
  const seen = (rule, d) => (rule.href && d.hrefs.find(h => rule.href.test(h))) || (rule.text && d.texts.find(t => rule.text.test(t))) || (rule.src && d.srcs.find(s => rule.src.test(s))) || null;
  const out = [];
  for (const key of ['booking', 'whatsapp', 'chat', 'ecommerce']) {
    const hit = seen(SIGNALS[key], desktop);
    out.push(hit ? mk(key, 'VERIFIED_PRESENT', `Seen: ${String(hit).slice(0, 120)}`) : mk(key, 'NOT_DETECTED', 'Not seen on this page.'));
  }
  out.push(desktop.hasForm ? mk('contact_form', 'VERIFIED_PRESENT', 'A form with an e-mail, phone or message field.') : mk('contact_form', 'NOT_DETECTED', 'No such form on this page.'));

  // mobile fit: measured at a phone width, then the window goes back to what it was
  const before = page.viewportSize();
  await page.setViewportSize(PHONE);
  const phone = await collect_(page);
  if (before) await page.setViewportSize(before);
  out.push(phone.scrollWidth <= PHONE.width + 1
    ? mk('mobile', 'VERIFIED_PRESENT', `Fits a ${PHONE.width} px wide screen without sideways scrolling.`)
    : mk('mobile', 'NOT_DETECTED', `At ${PHONE.width} px wide the page is ${phone.scrollWidth} px wide (sideways scrolling).`));
  return out;
}

const collect_ = page => page.evaluate(collect);

import { ratingFromJsonLd } from './social.mjs';

/** pageFacts(page): the page's absolute links (up to 400) and its own words about itself (title, descriptions, main headings; up to 1500 characters) and a rating the page states about itself in its structured data. Read-only. */
export async function pageFacts(page) {
  const raw = await page.evaluate(() => ({
    links: [...document.querySelectorAll('a[href]')].map(a => a.href).filter(h => /^https?:/i.test(h)).slice(0, 400),
    about: [document.title, document.querySelector('meta[name="description"]')?.content, document.querySelector('meta[property="og:description"]')?.content, ...[...document.querySelectorAll('h1, h2')].slice(0, 8).map(h => h.textContent)].map(t => (t || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('. ').slice(0, 1500),
    jsonld: [...document.querySelectorAll('script[type="application/ld+json"]')].map(e => (e.textContent || '').slice(0, 20000)).slice(0, 10)
  }));
  return { links: raw.links, about: raw.about, rating: ratingFromJsonLd(raw.jsonld) };
}
