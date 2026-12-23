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
  // molten gold on black lacquer
  jewellery: { primary: '#2A1C0B', accent: '#D2A03A', background: '#FCF8EE', surface: '#FFFDF7', text: '#1F160B', muted: '#5E5140', deep: ['#080502', '#3A2208', '#D9A441'], glow: '#FFE9AE', tints: ['#FFEBB8', '#FFF1D2', '#FBE3CB'], btn: ['#2A1C0B', '#7A5310'] },
  // ink, violet silk and a white spotlight
  fashion: { primary: '#1D1428', accent: '#A583E0', background: '#F9F7FC', surface: '#FFFFFF', text: '#17111F', muted: '#595264', deep: ['#07050B', '#2C1D45', '#A98BE6'], glow: '#F1E6FF', tints: ['#E6DAFA', '#F6E3F0', '#E3E4F8'], btn: ['#1D1428', '#5B3A9A'] },
  // embers, saffron and candlelight
  restaurant: { primary: '#7C2710', accent: '#EE8C2B', background: '#FEF7EC', surface: '#FFFDF8', text: '#2B140A', muted: '#694E3F', deep: ['#1D0803', '#7A2410', '#F0862A'], glow: '#FFD591', tints: ['#FFE0B0', '#FBD9C4', '#F6EAC2'], btn: ['#7C2710', '#B5410F'] },
  // raspberry, peach icing and vanilla
  bakery: { primary: '#9A2C5B', accent: '#FF9E80', background: '#FFF6F3', surface: '#FFFFFF', text: '#3A1628', muted: '#725160', deep: ['#5E1438', '#B8446F', '#FFB59E'], glow: '#FFF0D6', tints: ['#FFD9E3', '#FFE6CF', '#E9E0FB'], btn: ['#9A2C5B', '#BF3A67'] },
  // rose-gold silk
  salon: { primary: '#74304A', accent: '#E3A08D', background: '#FDF5F1', surface: '#FFFDFB', text: '#2E1420', muted: '#6B505A', deep: ['#2B0C1A', '#8A3F58', '#F0B5A0'], glow: '#FFE3D3', tints: ['#FADBD6', '#FBE7D8', '#F1DCE8'], btn: ['#74304A', '#A5495F'] },
  // dusk glass and brass
  realestate: { primary: '#16263A', accent: '#C9974A', background: '#F8F6F0', surface: '#FFFEFB', text: '#141C26', muted: '#525A64', deep: ['#060C14', '#1C3350', '#D7A65A'], glow: '#FFE2AE', tints: ['#EFE1C4', '#DCE6F1', '#F3EADA'], btn: ['#16263A', '#2F5379'] },
  // deep sea to clear water
  healthcare: { primary: '#04586A', accent: '#35BFC0', background: '#F3FBFC', surface: '#FFFFFF', text: '#0A2A35', muted: '#476470', deep: ['#02303D', '#07748A', '#5FE0D2'], glow: '#D9FFF6', tints: ['#CDF1F0', '#D6E9FB', '#DDF6E8'], btn: ['#04586A', '#08727C'] },
  // indigo night, violet and sunrise amber
  education: { primary: '#232A86', accent: '#F5A524', background: '#F6F7FF', surface: '#FFFFFF', text: '#131A45', muted: '#4F5880', deep: ['#0B0E3C', '#3240C4', '#9A6BFF'], glow: '#FFD98A', tints: ['#DCE1FF', '#EADFFF', '#FFEFCB'], btn: ['#232A86', '#5B3FD0'] },
  // plum, magenta and coral
  retail: { primary: '#6A1550', accent: '#FF6B6B', background: '#FFF7F7', surface: '#FFFFFF', text: '#2B0C22', muted: '#6B4C60', deep: ['#22061D', '#8C1B62', '#FF7A5C'], glow: '#FFD9A8', tints: ['#FFDCE0', '#FFE8CC', '#F3DCF7'], btn: ['#6A1550', '#C02A5E'] },
  // midnight, ultraviolet and cyan film
  technology: { primary: '#171A5E', accent: '#7A5CFF', background: '#F5F6FF', surface: '#FFFFFF', text: '#0E1238', muted: '#50567A', deep: ['#04051A', '#1D1F7A', '#7A3BFF'], glow: '#5CEBFF', tints: ['#DFDBFF', '#D2F2FF', '#F3DDFF'], btn: ['#171A5E', '#5B34D6'] },
  // brushed steel under a sodium lamp
  manufacturing: { primary: '#1F2D3B', accent: '#EE8A1D', background: '#F4F6F8', surface: '#FFFFFF', text: '#161E27', muted: '#4C5865', deep: ['#0A0F15', '#33475A', '#9FB2C4'], glow: '#FFC67A', tints: ['#DCE4EC', '#FBE5CB', '#E4E8EE'], btn: ['#1F2D3B', '#46607A'] },
  // heat
  fitness: { primary: '#9B1016', accent: '#FF7A1A', background: '#FDF8F6', surface: '#FFFFFF', text: '#1F0D0D', muted: '#634C4A', deep: ['#170304', '#97101A', '#FF6A1E'], glow: '#FFD08A', tints: ['#FFDDD2', '#FFE9C9', '#F6DCDC'], btn: ['#9B1016', '#C9300F'] },
  // night blue and bronze light
  general: { primary: '#1E2A55', accent: '#C6994F', background: '#F8F7F3', surface: '#FFFFFF', text: '#171B28', muted: '#525A6A', deep: ['#080D20', '#2A3D80', '#C99A55'], glow: '#FFE4B5', tints: ['#E3E6F6', '#F3E6CD', '#E6EDF2'], btn: ['#1E2A55', '#3D559F'] }
};

const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
/** Two #rrggbb colours mixed (k = 0 gives the first). */
export const mix = (a: string, b: string, k: number) => { const [x, y] = [rgb(a), rgb(b)]; return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`; };

/** The full palette of a theme: the industry's own, or one derived from the tokens it came with. */
export function dress(t: ProposalTheme): Dress {
  const p = PALETTES[t.preset];
  if (p) return { ...t, ...p };
  return { ...t, deep: [mix(t.primary, '#000000', 0.62), t.primary, mix(t.primary, t.accent, 0.6)], glow: mix(t.accent, '#FFFFFF', 0.6),
    tints: [mix(t.background, t.accent, 0.12), mix(t.background, t.primary, 0.05), mix(t.background, t.accent, 0.06)], btn: [t.primary, mix(t.primary, '#000000', 0.25)] };
}
