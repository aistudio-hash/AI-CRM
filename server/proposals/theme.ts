import type { ProposalTheme } from '../../shared/contracts.js';
import { proposalThemeSchema } from '../../shared/validation.js';

/**
 * The client proposal's look: one reusable page, coloured per industry. A predefined theme always exists (the fallback); the AI may suggest
 * tokens, which are used only when they pass the schema and the contrast checks below. Nothing else about the page changes per client.
 */
export const PROPOSAL_PRESETS: Record<string, ProposalTheme> = {
  jewellery: { preset: 'jewellery', primary: '#2B2622', accent: '#B8892B', background: '#FBF7EE', surface: '#FFFDF8', text: '#221C17', muted: '#5F554B', font: 'serif', mood: 'Gold, ivory and deep charcoal' },
  fashion: { preset: 'fashion', primary: '#161214', accent: '#C9A27E', background: '#FBF4F1', surface: '#FFFFFF', text: '#1A1416', muted: '#64575B', font: 'serif', mood: 'Blush, champagne and black' },
  restaurant: { preset: 'restaurant', primary: '#9A3F22', accent: '#6B7A3A', background: '#FBF5EB', surface: '#FFFCF6', text: '#2B1A10', muted: '#665446', font: 'sans', mood: 'Warm terracotta, cream and olive' },
  healthcare: { preset: 'healthcare', primary: '#0B5CAD', accent: '#0E9F9A', background: '#F4FAFB', surface: '#FFFFFF', text: '#0F2236', muted: '#52657A', font: 'sans', mood: 'Clean white, teal and blue' },
  salon: { preset: 'salon', primary: '#5E2B4A', accent: '#D59AA6', background: '#FBF3F0', surface: '#FFFCFB', text: '#2E1D26', muted: '#6B5A62', font: 'serif', mood: 'Soft rose, nude and plum' },
  retail: { preset: 'retail', primary: '#C2410C', accent: '#2563EB', background: '#F8F8F6', surface: '#FFFFFF', text: '#18181B', muted: '#5B5B66', font: 'sans', mood: 'Vibrant orange with neutrals' },
  education: { preset: 'education', primary: '#1D4E89', accent: '#D99A00', background: '#F6F5F1', surface: '#FFFFFF', text: '#14213D', muted: '#56627A', font: 'sans', mood: 'Professional blue and soft neutrals' },
  realestate: { preset: 'realestate', primary: '#1B2A4A', accent: '#A8834F', background: '#F4F5F7', surface: '#FFFFFF', text: '#1F2328', muted: '#535B68', font: 'sans', mood: 'Premium navy, slate and brass' },
  fitness: { preset: 'fitness', primary: '#B91C1C', accent: '#111827', background: '#FAFAFA', surface: '#FFFFFF', text: '#111827', muted: '#555B66', font: 'sans', mood: 'Energetic and bold' },
  general: { preset: 'general', primary: '#1F2A44', accent: '#B08D57', background: '#F7F6F3', surface: '#FFFFFF', text: '#1A1D24', muted: '#575E6B', font: 'sans', mood: 'Neutral premium: ink, stone and brass' }
};

// order matters: fashion before retail ("fashion studio" is fashion, not a shop), then the rest as before
const RULES: [RegExp, string][] = [
  [/jewel|gold|diamond|ornament|silver/i, 'jewellery'],
  [/fashion|boutique|couture|apparel|garment|cloth|saree|lehenga|ethnic wear|bridal wear|tailor|textile/i, 'fashion'],
  [/restaurant|caf[eé]|food|bakery|sweet|hotel|dhaba|cater|kitchen|bar\b/i, 'restaurant'],
  [/clinic|hospital|dental|dentist|doctor|health|pharma|diagnos|physio|medical|ayur/i, 'healthcare'],
  [/salon|spa\b|beauty|parlou?r|makeup|grooming|nail|skin|cosmet|aesthetic/i, 'salon'],
  [/school|coaching|academy|tuition|education|institute|college|training/i, 'education'],
  [/real ?estate|property|builder|construction|interior|architect/i, 'realestate'],
  [/gym|fitness|yoga|sport/i, 'fitness'],
  [/shop|store|retail|electronic|mart|footwear|supermarket|showroom/i, 'retail']
];

/** The predefined theme for a business category (the fallback, and the start when there is no AI). */
export function presetFor(category: string | null | undefined, name?: string | null): ProposalTheme {
  const text = `${category ?? ''} ${name ?? ''}`;
  for (const [re, key] of RULES) if (re.test(text)) return { ...PROPOSAL_PRESETS[key] };
  return { ...PROPOSAL_PRESETS.general };
}

const lum = (hex: string) => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** A theme is usable when its shape is right and its text is readable: body text 4.5:1 on the page and the cards, white on the primary 4.5:1, muted 3:1. */
export function validTheme(raw: unknown): ProposalTheme | null {
  const r = proposalThemeSchema.safeParse(raw);
  if (!r.success) return null;
  const t = r.data as ProposalTheme;
  const ok = contrast(t.text, t.background) >= 4.5 && contrast(t.text, t.surface) >= 4.5 && contrast('#FFFFFF', t.primary) >= 4.5 && contrast(t.muted, t.surface) >= 3;
  return ok ? t : null;
}

/**
 * The theme the client's page shows. The business category decides when it names an industry (so a "fashion studio" stored with an older
 * preset, or with the plain default, still gets the fashion look, in today's tokens); a stored industry preset is refreshed to today's
 * tokens; an AI theme stays only when the category names no industry; otherwise the neutral default.
 */
export function industryTheme(stored: ProposalTheme | null | undefined, business: { category?: string | null; name?: string | null } | null | undefined): ProposalTheme {
  const derived = presetFor(business?.category, business?.name);
  if (derived.preset !== 'general') return derived;
  if (stored && PROPOSAL_PRESETS[stored.preset]) return { ...PROPOSAL_PRESETS[stored.preset] };
  return (stored && validTheme(stored)) || derived;
}

export const THEME_SYSTEM = `You choose the colour tokens of a one-page business proposal for an Indian small business. Use only the business name and category given.
Answer with ONE JSON object and nothing else, with exactly these keys: preset (one word describing the industry), primary, accent, background, surface, text, muted (each a #rrggbb colour), font ("sans" or "serif"), mood (a few words).
Rules: background and surface are light; text is dark and readable on both; white text must be readable on primary; accent complements primary; no neon colours. Do not copy any brand's trademark colours.`;
