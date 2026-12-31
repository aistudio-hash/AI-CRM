import type { ProposalTheme } from '../../../shared/contracts';

/**
 * The colours the client's proposal is dressed in, per industry. The server still decides WHICH industry a business belongs to and sends plain
 * tokens (server/proposals/theme.ts); this turns that preset into a full palette: the deep gradient behind the light text, the light it
 * catches, the tints that move behind the page, and the button's own gradient. A preset not listed here (an AI theme) is derived from its tokens.
 * Readability is a rule, not a hope: supabase/tests/proposal_palette.test.ts checks every text colour on every surface it can land on.
 */
export interface Dress extends ProposalTheme {
  /** darkest, middle and brightest of the scene behind white text (the brightest is only ever lit, never flat behind text) */
  deep: [string, string, string];
  /** the light itself: highlights, sparkles, glows on dark */
  glow: string;
  /** washes that drift behind the page; dark text sits on them */
  tints: [string, string, string];
  /** the two ends of a filled button; white text sits on both */
  btn: [string, string];
  /** light problem cards with dark words, instead of deep ones */
  ivory?: boolean;
}

type Look = Pick<Dress, 'primary' | 'accent' | 'background' | 'surface' | 'text' | 'muted' | 'deep' | 'glow' | 'tints' | 'btn' | 'ivory'>;
export const PALETTES: Record<string, Look> = {
  // pearl, blush, champagne gold and a deep rose-wine, after the jewellery banner
  jewellery: { primary: '#6E1F3A', accent: '#C9A45C', background: '#FCF8F5', surface: '#FFFDFB', text: '#35121F', muted: '#6F565E', deep: ['#2A0B16', '#5C1A31', '#A34E6A'], glow: '#FBE9C4', tints: ['#F8E6E6', '#F7EEDC', '#FAF0EE'], btn: ['#5C1A31', '#8E2F4E'], ivory: true },
  // monochrome and beige, with a burgundy lining
  fashion: { primary: '#1C1919', accent: '#7E2438', background: '#F9F7F3', surface: '#FFFFFF', text: '#1A1717', muted: '#5C5552', deep: ['#0B0909', '#43141F', '#B9987F'], glow: '#F1E2D2', tints: ['#EFE6DA', '#F3E4E4', '#ECEAE6'], btn: ['#1C1919', '#6B1D2F'] },
  // charcoal, olive green and terracotta
  restaurant: { primary: '#33371F', accent: '#C2603A', background: '#FBF8F1', surface: '#FFFEFA', text: '#22231A', muted: '#5C5B4B', deep: ['#141311', '#3B4022', '#B9683F'], glow: '#FFE1BE', tints: ['#EEF0DC', '#F8E6D8', '#F3EEDF'], btn: ['#2E2C27', '#5A6330'] },
  // deep teal, brass and cream
  cafe: { primary: '#123C3A', accent: '#C3A05B', background: '#FAF8F2', surface: '#FFFEFA', text: '#13231F', muted: '#4F605B', deep: ['#051312', '#14453F', '#5FA69A'], glow: '#F9EBC9', tints: ['#E2EFEB', '#F4ECD9', '#EAF2EF'], btn: ['#123C3A', '#246660'] },
  // raspberry, peach icing and vanilla
  bakery: { primary: '#9A2C5B', accent: '#FF9E80', background: '#FFF6F3', surface: '#FFFFFF', text: '#3A1628', muted: '#725160', deep: ['#5E1438', '#B8446F', '#FFB59E'], glow: '#FFF0D6', tints: ['#FFD9E3', '#FFE6CF', '#E9E0FB'], btn: ['#9A2C5B', '#BF3A67'] },
  // deep plum, rose and pearl
  salon: { primary: '#3D1F42', accent: '#C9889F', background: '#FCF8FA', surface: '#FFFDFE', text: '#27182B', muted: '#66556A', deep: ['#150A19', '#46244F', '#B77FAE'], glow: '#FFE4F1', tints: ['#F6E6EF', '#EFE8F4', '#FAEDF1'], btn: ['#3D1F42', '#7A3F70'] },
  // midnight glass and champagne
  realestate: { primary: '#14233F', accent: '#C2A067', background: '#F8F7F2', surface: '#FFFEFB', text: '#131B2A', muted: '#525B69', deep: ['#050A14', '#1A3055', '#CDAE78'], glow: '#F9E8C6', tints: ['#EFE6D2', '#DEE6F1', '#F2EDE0'], btn: ['#14233F', '#33507F'] },
  // soft teal, white and sage
  healthcare: { primary: '#17545A', accent: '#6FA893', background: '#F6FBFA', surface: '#FFFFFF', text: '#12302F', muted: '#4A635F', deep: ['#08292E', '#26696D', '#9CCDB6'], glow: '#E9FBF1', tints: ['#DDF0EE', '#E4F1E4', '#E9F5F6'], btn: ['#17545A', '#2F7470'] },
  // chalkboard green, white and muted gold
  education: { primary: '#16493B', accent: '#C6A250', background: '#F9FAF5', surface: '#FFFFFF', text: '#14302A', muted: '#4D6059', deep: ['#0A2E26', '#155141', '#7DB79F'], glow: '#F7EBC6', tints: ['#E0EFE7', '#F6EFD9', '#EAF2EC'], btn: ['#16493B', '#2B7159'] },
  // pastel blue, ivory and a muted yellow
  retail: { primary: '#23455F', accent: '#E0B24A', background: '#FBFAF4', surface: '#FFFFFF', text: '#1B2F3E', muted: '#50636F', deep: ['#173247', '#3B6E92', '#A8CEE5'], glow: '#FFEFC0', tints: ['#DEECF5', '#FAF1D8', '#EDF3F6'], btn: ['#23455F', '#3C6F93'] },
  // deep indigo, silver and electric blue
  technology: { primary: '#1C2060', accent: '#2F7BFF', background: '#F6F8FC', surface: '#FFFFFF', text: '#10142F', muted: '#505872', deep: ['#05071C', '#20287F', '#3E82FF'], glow: '#DCE8FF', tints: ['#DDE7FB', '#E6EAF1', '#E2E1F8'], btn: ['#1C2060', '#2456C8'] },
  // brushed steel under a sodium lamp
  manufacturing: { primary: '#1F2D3B', accent: '#EE8A1D', background: '#F4F6F8', surface: '#FFFFFF', text: '#161E27', muted: '#4C5865', deep: ['#0A0F15', '#33475A', '#9FB2C4'], glow: '#FFC67A', tints: ['#DCE4EC', '#FBE5CB', '#E4E8EE'], btn: ['#1F2D3B', '#46607A'] },
  // graphite, black and electric cyan
  fitness: { primary: '#15191C', accent: '#10B4D4', background: '#F6F8F9', surface: '#FFFFFF', text: '#14191C', muted: '#4D585E', deep: ['#08090A', '#1C2C33', '#22C3E4'], glow: '#CDF5FF', tints: ['#DBF1F6', '#E9EDEF', '#E2F0F4'], btn: ['#15191C', '#0B6A80'] },
  // graphite bodywork, silver light and a dark blue
  automobile: { primary: '#1B2838', accent: '#7D92AD', background: '#F6F7F9', surface: '#FFFFFF', text: '#151B23', muted: '#4F5966', deep: ['#08090C', '#27323F', '#A8B8CA'], glow: '#EEF4FB', tints: ['#E1E7EE', '#E9EBEE', '#DDE5F1'], btn: ['#1B2430', '#2C4D80'] },
  // forest green, champagne and ivory
  hospitality: { primary: '#1D3B2E', accent: '#BE9F63', background: '#FAF9F1', surface: '#FFFFFB', text: '#17261E', muted: '#51604F', deep: ['#06130C', '#1D4632', '#CBAE72'], glow: '#F8EBCB', tints: ['#E4EDDF', '#F3EAD2', '#EAF0E6'], btn: ['#1D3B2E', '#3C6A4E'] },
  // night blue and bronze light
  general: { primary: '#1E2A55', accent: '#C6994F', background: '#F8F7F3', surface: '#FFFFFF', text: '#171B28', muted: '#525A6A', deep: ['#080D20', '#2A3D80', '#C99A55'], glow: '#FFE4B5', tints: ['#E3E6F6', '#F3E6CD', '#E6EDF2'], btn: ['#1E2A55', '#3D559F'] }
};

const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
/** Two #rrggbb colours mixed (k = 0 gives the first). */
export const mix = (a: string, b: string, k: number) => { const [x, y] = [rgb(a), rgb(b)]; return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`; };

/**
 * Three industries the server has no preset for (it sends a motor dealer the neutral look, a hotel and a cafe the restaurant's, a "coffee shop"
 * the shop's, and "Hospitality" the hospital's): the page recognises them from the category and gives them their own dress. A category that
 * names food keeps the restaurant look ("Hotel & Restaurant" is an eatery). A cafe is one by its category; when that names both, or only an
 * eatery, by its name; otherwise it stays a restaurant.
 */
const MOTOR = /\b(auto(mobiles?|motive|s)?|cars?|bikes?|motors?|motorcycles?|vehicles?|garage|tyres?|two.?wheelers?)\b/i;
const STAY = /\b(hotels?|resorts?|homestays?|lodges?|guest ?house|hospitality|villas?|banquets?)\b/i;
const CAFE = /\b(caf[eé]s?|coffee|espresso|chai|tea ?(house|room|shop|stall|bar)s?)(?![a-z])/i;
const CYBER = /\b(cyber|internet|net) ?caf/i;
const EATERY = /restaurant|dhaba|cater|kitchen|dining|diner|hotel/i;
export function pageTheme(t: ProposalTheme, business: { category?: string | null; name?: string | null } | null | undefined): ProposalTheme {
  const category = business?.category?.trim() ?? '';
  if (t.preset === 'healthcare' && /hospitality/i.test(category) && !/hospital(?!ity)|clinic|health|medical/i.test(category)) return { ...t, preset: 'hospitality', font: 'serif' };
  const name = business?.name ?? '';
  const cafe = CYBER.test(`${category} ${name}`) ? false : CAFE.test(category) ? !EATERY.test(category) || (CAFE.test(name) && !EATERY.test(name)) : t.preset === 'restaurant' && CAFE.test(name) && !EATERY.test(name);
  if (cafe && ['restaurant', 'retail', 'general'].includes(t.preset)) return { ...t, preset: 'cafe', font: 'serif' };
  if (t.preset !== 'general' && t.preset !== 'restaurant') return t;
  const text = category && t.preset === 'restaurant' ? category : `${category} ${business?.name ?? ''}`;
  if (t.preset === 'general' && MOTOR.test(text)) return { ...t, preset: 'automobile', font: 'sans' };
  if (STAY.test(text) && !/restaurant|caf[eé]|food|sweet|dhaba|cater|kitchen/i.test(text)) return { ...t, preset: 'hospitality', font: 'serif' };
  return t;
}

/** The full palette of a theme: the industry's own, or one derived from the tokens it came with. */
export function dress(t: ProposalTheme): Dress {
  const p = PALETTES[t.preset];
  if (p) return { ...t, ...p };
  return { ...t, deep: [mix(t.primary, '#000000', 0.62), t.primary, mix(t.primary, t.accent, 0.6)], glow: mix(t.accent, '#FFFFFF', 0.6),
    tints: [mix(t.background, t.accent, 0.12), mix(t.background, t.primary, 0.05), mix(t.background, t.accent, 0.06)], btn: [t.primary, mix(t.primary, '#000000', 0.25)] };
}
