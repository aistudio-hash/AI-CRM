import type { CaptionRow } from '../../shared/meetAssistant/captions';
import type { CaptionLanguage } from '../../shared/meetAssistant/languages';

/**
 * Everything the extension knows about Google Meet's page, in one place: Google has no caption interface for extensions and changes its page without notice.
 * Roles, labels and the names of Google's icons come first (they stay for years, and icon names are the same in every language); class names are the last resort.
 */
const REGION = '[role="region"][aria-label="Captions" i], [role="region"][aria-label*="caption" i], [role="region"][aria-label*="उपशीर्षक"], [role="region"][aria-label*="कैप्शन"], [role="region"][aria-label*="मथळे"], [role="region"][aria-label*="કૅપ્શન"]';
const REGION_FALLBACK = '[jsname="dsyhDe"]';
const iconText = (el: Element) => [...el.querySelectorAll('i')].map(i => (i.textContent ?? '').trim());
const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
const buttonWith = (doc: Document, icons: string[], labels: RegExp): HTMLElement | null =>
  [...doc.querySelectorAll<HTMLElement>('button, [role="button"]')].find(b => iconText(b).some(t => icons.includes(t)) || labels.test(b.getAttribute('aria-label') ?? '')) ?? null;

export const meetCode = (path: string) => /^\/([a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4})(?:\/|$)/.exec(path)?.[1] ?? null;
export const leaveButton = (doc: Document) => buttonWith(doc, ['call_end'], /^(?:leave call|कॉल छोड़ें|कॉल सोडा|કૉલ છોડો)/i);
export const inCall = (doc: Document) => { const b = leaveButton(doc); return !!b && visible(b); };

export const captionRegion = (doc: Document): HTMLElement | null => doc.querySelector<HTMLElement>(REGION) ?? doc.querySelector<HTMLElement>(REGION_FALLBACK);
const captionButton = (doc: Document) => buttonWith(doc, ['closed_caption', 'closed_caption_off', 'closed_caption_disabled'], /^turn (?:on|off) captions/i);
export function captionsOn(doc: Document): boolean {
  const region = captionRegion(doc);
  if (region && visible(region)) return true;
  const b = captionButton(doc);
  return !!b && (/^turn off captions/i.test(b.getAttribute('aria-label') ?? '') || b.getAttribute('aria-pressed') === 'true');
}
export function turnCaptionsOn(doc: Document): boolean { const b = captionButton(doc); if (!b || captionsOn(doc)) return false; b.click(); return true; }

const SELF = /^(?:you|आप|तुम्ही|તમે)$/i;
/** One row for each speaker's turn in the caption area. */
export function captionRows(doc: Document): CaptionRow[] {
  const region = captionRegion(doc);
  if (!region) return [];
  // a turn begins with the speaker's picture: its row is the outermost element that holds that picture and no other
  const rows: HTMLElement[] = [];
  for (const img of region.querySelectorAll('img')) {
    let el: HTMLElement = img as unknown as HTMLElement;
    while (el.parentElement && el.parentElement !== region && el.parentElement.querySelectorAll('img').length === 1) el = el.parentElement;
    if (!rows.includes(el)) rows.push(el);
  }
  if (!rows.length) rows.push(...region.querySelectorAll<HTMLElement>('.nMcdL'));
  return rows.flatMap(row => {
    // the words of the row, leaf by leaf: the name comes first, what was said after it
    const parts: string[] = [];
    const walk = (n: Element) => {
      if (n.matches('img, button, [role="button"], i, svg, style, script')) return;
      const own = [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent ?? '').join('').trim();
      const inline = [...n.children].every(c => c.matches('span, b, em, strong, wbr, br') && !c.querySelector('div'));
      if (own || (inline && n.matches('div') && n.children.length > 0 && !n.querySelector('.NWpY1d, .notranslate'))) { const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim(); if (t) parts.push(t); return; }
      for (const c of n.children) walk(c);
    };
    walk(row);
    const named = row.querySelector('.NWpY1d')?.textContent?.trim();
    const name = named || (parts.length > 1 ? parts[0] : null), text = (name && parts[0] === name ? parts.slice(1) : parts).join(' ').trim();
    if (!text) return [];
    return [{ row, speaker: name?.slice(0, 160) ?? null, speakerId: row.getAttribute('data-participant-id'), self: !!name && SELF.test(name), text }];
  });
}

/** How many other people are in the meeting; null when the page does not show it. A shared screen is no person. */
export function others(doc: Document): number | null {
  const people = new Set<string>();
  for (const t of doc.querySelectorAll('[data-participant-id]')) {
    const name = t.querySelector('.notranslate')?.textContent?.trim();
    if (/presentation|प्रस्तुति/i.test(t.getAttribute('aria-label') ?? '') || /\((?:presentation|presenting)\)|'s presentation$/i.test(name ?? '')) continue;
    people.add(t.getAttribute('data-participant-id')!);
  }
  return people.size ? people.size - 1 : null;
}

/** Is the person's own microphone off in Meet? null when the page does not show it. */
export function micMuted(doc: Document): boolean | null {
  const b = [...doc.querySelectorAll<HTMLElement>('button, [role="button"]')].find(x => (x.hasAttribute('data-is-muted') && /mic|माइक|मायक|માઇક/i.test(x.getAttribute('aria-label') ?? '')) || iconText(x).some(t => /^mic(?:_off)?$/.test(t)) && !x.closest('[data-participant-id]'));
  if (!b) return null;
  const said = b.getAttribute('data-is-muted');
  if (said === 'true' || said === 'false') return said === 'true';
  return iconText(b).includes('mic_off') || /^turn on microphone/i.test(b.getAttribute('aria-label') ?? '');
}
/** The other people's names, as Meet shows them. */
export function otherNames(doc: Document): string[] {
  const n = [...doc.querySelectorAll('[data-participant-id] .notranslate')].map(e => e.textContent?.trim() ?? '').filter(t => t && !SELF.test(t) && !/\((?:you|presentation)\)/i.test(t));
  // the People list marks one's own name with "(You)": the same name on the tile is the same person
  const mine = new Set([...doc.querySelectorAll('[data-participant-id]')].map(e => /^(.+?)\s*\((?:you|आप|तुम्ही|તમે)\)/i.exec((e.getAttribute('aria-label') || e.querySelector('.notranslate')?.parentElement?.textContent || '').trim())?.[1]?.trim()).filter(Boolean));
  return [...new Set(n)].filter(t => !mine.has(t));
}
/** Whom the voice from the meeting belongs to. One's name in Google Meet is often another than in the CRM; when it is not certain who is who, one other person is the client. */
export function voiceNames(names: string[], own: (string | null | undefined)[], count: number | null): string[] {
  const mine = own.map(o => o?.trim().toLowerCase()).filter(Boolean), rest = names.filter(n => !mine.includes(n.toLowerCase()));
  return count === 1 && rest.length > 1 ? [] : rest;
}

/** Meet's own drop-down for the language, beside the captions. */
function languageControl(doc: Document): HTMLElement | null {
  const area = captionRegion(doc)?.parentElement?.parentElement ?? doc.body;
  const find = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[role="combobox"], button[aria-haspopup="listbox"], button[aria-haspopup="menu"], select')].find(c => /language|भाषा|ભાષા/i.test(`${c.getAttribute('aria-label') ?? ''} ${c.closest('[aria-label]')?.getAttribute('aria-label') ?? ''}`) || iconText(c).includes('language'));
  return find(area) ?? find(doc) ?? null;
}
const clean = (s: string | null | undefined) => (s ?? '').replace(/\(?beta\)?/i, '').replace(/\s+/g, ' ').trim();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Chooses the language in Meet's list. False when that could not be seen to work: the person is then asked to choose it. */
export async function chooseLanguage(doc: Document, l: CaptionLanguage): Promise<boolean> {
  if (l.listed === false) return false;
  const control = languageControl(doc);
  if (!control) return false;
  const now = () => { const t = control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent : [...control.querySelectorAll('span, div')].map(e => e.textContent).concat(control.textContent); return (Array.isArray(t) ? t : [t]).some(x => l.option.test(clean(x))); };
  if (now()) return true;
  if (control instanceof HTMLSelectElement) {
    const o = [...control.options].find(x => l.option.test(clean(x.textContent)));
    if (!o) return false;
    control.value = o.value; control.dispatchEvent(new Event('change', { bubbles: true }));
    return now();
  }
  control.click();
  for (let i = 0; i < 15; i++) {
    await wait(100);
    const o = [...doc.querySelectorAll<HTMLElement>('[role="option"], [role="menuitemradio"], [role="menuitem"]')].filter(visible).find(x => l.option.test(clean(x.getAttribute('aria-label') || x.textContent)));
    if (o) { o.click(); await wait(400); return now() || o.getAttribute('aria-selected') === 'true' || o.getAttribute('aria-checked') === 'true'; }
  }
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return false;
}
