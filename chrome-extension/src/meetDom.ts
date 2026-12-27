/**
 * Everything the extension knows about Google Meet's page, in one place: Google changes its page without notice. Captions are not read: the extension hears for itself.
 * Roles, labels and the names of Google's icons come first (they stay for years, and icon names are the same in every language); class names are the last resort.
 */
const iconText = (el: Element) => [...el.querySelectorAll('i')].map(i => (i.textContent ?? '').trim());
const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
const buttonWith = (doc: Document, icons: string[], labels: RegExp): HTMLElement | null =>
  [...doc.querySelectorAll<HTMLElement>('button, [role="button"]')].find(b => iconText(b).some(t => icons.includes(t)) || labels.test(b.getAttribute('aria-label') ?? '')) ?? null;

export const meetCode = (path: string) => /^\/([a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4})(?:\/|$)/.exec(path)?.[1] ?? null;
export const leaveButton = (doc: Document) => buttonWith(doc, ['call_end'], /^(?:leave call|कॉल छोड़ें|कॉल सोडा|કૉલ છોડો)/i);
export const inCall = (doc: Document) => { const b = leaveButton(doc); return !!b && visible(b); };

const SELF = /^(?:you|आप|तुम्ही|તમે)$/i;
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
