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
}

type Look = Pick<Dress, 'primary' | 'accent' | 'background' | 'surface' | 'text' | 'muted' | 'deep' | 'glow' | 'tints' | 'btn'>;
export const PALETTES: Record<string, Look> = {
  // champagne gold on ivory, black lacquer behind the light
  jewellery: { primary: '#211B12', accent: '#C6A15B', background: '#FBF9F2', surface: '#FFFEFA', text: '#1C1812', muted: '#5F574A', deep: ['#0A0806', '#33270F', '#CFA962'], glow: '#F8E8C4', tints: ['#F6EACB', '#FAF3E2', '#F1E6D6'], btn: ['#211B12', '#6B5224'] },
  // monochrome and beige, with a burgundy lining
  fashion: { primary: '#1C1919', accent: '#7E2438', background: '#F9F7F3', surface: '#FFFFFF', text: '#1A1717', muted: '#5C5552', deep: ['#0B0909', '#43141F', '#B9987F'], glow: '#F1E2D2', tints: ['#EFE6DA', '#F3E4E4', '#ECEAE6'], btn: ['#1C1919', '#6B1D2F'] },
  // espresso, terracotta and warm cream
  restaurant: { primary: '#4B2618', accent: '#C9683F', background: '#FCF7EE', surface: '#FFFDF9', text: '#2A170E', muted: '#66503F', deep: ['#150904', '#50281A', '#D57A4A'], glow: '#FFDDB0', tints: ['#F8E6CC', '#F7DFD0', '#F3EBD6'], btn: ['#4B2618', '#9E4526'] },
  // raspberry, peach icing and vanilla
  bakery: { primary: '#9A2C5B', accent: '#FF9E80', background: '#FFF6F3', surface: '#FFFFFF', text: '#3A1628', muted: '#725160', deep: ['#5E1438', '#B8446F', '#FFB59E'], glow: '#FFF0D6', tints: ['#FFD9E3', '#FFE6CF', '#E9E0FB'], btn: ['#9A2C5B', '#BF3A67'] },
  // soft rose, lavender and pearl
  salon: { primary: '#653A5C', accent: '#C78BAE', background: '#FCF9FB', surface: '#FFFFFF', text: '#2C1B2A', muted: '#66546A', deep: ['#22122A', '#6E4A7E', '#E3AFC8'], glow: '#FBEAF4', tints: ['#F7E1EA', '#EBE3F7', '#F6F0F4'], btn: ['#653A5C', '#8B5589'] },
  // midnight glass and champagne
  realestate: { primary: '#14233F', accent: '#C2A067', background: '#F8F7F2', surface: '#FFFEFB', text: '#131B2A', muted: '#525B69', deep: ['#050A14', '#1A3055', '#CDAE78'], glow: '#F9E8C6', tints: ['#EFE6D2', '#DEE6F1', '#F2EDE0'], btn: ['#14233F', '#33507F'] },
  // soft teal, white and sage
  healthcare: { primary: '#17545A', accent: '#6FA893', background: '#F6FBFA', surface: '#FFFFFF', text: '#12302F', muted: '#4A635F', deep: ['#08292E', '#26696D', '#9CCDB6'], glow: '#E9FBF1', tints: ['#DDF0EE', '#E4F1E4', '#E9F5F6'], btn: ['#17545A', '#2F7470'] },
  // navy, ivory and a quiet blue
  education: { primary: '#1B2C59', accent: '#6C8CC8', background: '#FBFAF4', surface: '#FFFFFF', text: '#151F3B', muted: '#505A74', deep: ['#091230', '#22397A', '#86A5E0'], glow: '#F7EFD9', tints: ['#E2EAF7', '#F5EFDC', '#E9EDF5'], btn: ['#1B2C59', '#3A5798'] },
  // charcoal, cream and muted orange
  retail: { primary: '#35302C', accent: '#D58A50', background: '#FCF8F0', surface: '#FFFFFF', text: '#26221F', muted: '#625850', deep: ['#171310', '#4D392B', '#E3A06A'], glow: '#FFE6C8', tints: ['#F9E7D2', '#F6EEDC', '#F1EAE3'], btn: ['#35302C', '#8E4F22'] },
  // deep indigo, silver and electric blue
  technology: { primary: '#1C2060', accent: '#2F7BFF', background: '#F6F8FC', surface: '#FFFFFF', text: '#10142F', muted: '#505872', deep: ['#05071C', '#20287F', '#3E82FF'], glow: '#DCE8FF', tints: ['#DDE7FB', '#E6EAF1', '#E2E1F8'], btn: ['#1C2060', '#2456C8'] },
  // brushed steel under a sodium lamp
  manufacturing: { primary: '#1F2D3B', accent: '#EE8A1D', background: '#F4F6F8', surface: '#FFFFFF', text: '#161E27', muted: '#4C5865', deep: ['#0A0F15', '#33475A', '#9FB2C4'], glow: '#FFC67A', tints: ['#DCE4EC', '#FBE5CB', '#E4E8EE'], btn: ['#1F2D3B', '#46607A'] },
  // charcoal and emerald
  fitness: { primary: '#1E2B27', accent: '#1BA574', background: '#F7FAF8', surface: '#FFFFFF', text: '#15201C', muted: '#4D5D57', deep: ['#080E0C', '#134436', '#34C791'], glow: '#D9FBEA', tints: ['#DAF1E6', '#EAF0ED', '#E2F3EC'], btn: ['#1E2B27', '#0F6B4C'] },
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
 * Two industries the server has no preset for (it sends a motor dealer the neutral look, a hotel the restaurant's, and
 * "Hospitality" the hospital's): the page recognises them
 * from the category and gives them their own dress. A category that names food keeps the restaurant look ("Hotel & Restaurant" is an eatery).
 */
const MOTOR = /\b(auto(mobiles?|motive|s)?|cars?|bikes?|motors?|motorcycles?|vehicles?|garage|tyres?|two.?wheelers?)\b/i;
const STAY = /\b(hotels?|resorts?|homestays?|lodges?|guest ?house|hospitality|villas?|banquets?)\b/i;
export function pageTheme(t: ProposalTheme, business: { category?: string | null; name?: string | null } | null | undefined): ProposalTheme {
  const category = business?.category?.trim() ?? '';
  if (t.preset === 'healthcare' && /hospitality/i.test(category) && !/hospital(?!ity)|clinic|health|medical/i.test(category)) return { ...t, preset: 'hospitality', font: 'serif' };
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
