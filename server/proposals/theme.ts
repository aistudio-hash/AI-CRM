import type { ProposalTheme } from '../../shared/contracts.js';
import { proposalThemeSchema } from '../../shared/validation.js';

/**
 * The client proposal's look: one reusable page, coloured per industry. A predefined theme always exists (the fallback); the AI may suggest
 * tokens, which are used only when they pass the schema and the contrast checks below. Nothing else about the page changes per client.
 */
export const PROPOSAL_PRESETS: Record<string, ProposalTheme> = {
  jewellery: { preset: 'jewellery', primary: '#1C1A17', accent: '#C9A54C', background: '#FBF8F1', surface: '#FFFDF8', text: '#1C1A17', muted: '#5F564A', font: 'serif', mood: 'Champagne gold, ivory and black' },
  fashion: { preset: 'fashion', primary: '#141216', accent: '#A99BC9', background: '#F7F6FA', surface: '#FFFFFF', text: '#141216', muted: '#5E5A66', font: 'serif', mood: 'Black, white and muted lavender' },
  restaurant: { preset: 'restaurant', primary: '#9A3F22', accent: '#6B7A3A', background: '#FBF5EB', surface: '#FFFCF6', text: '#2B1A10', muted: '#665446', font: 'sans', mood: 'Warm cream, terracotta and olive' },
  bakery: { preset: 'bakery', primary: '#9E3A5B', accent: '#F2B08A', background: '#FFF6F2', surface: '#FFFFFF', text: '#3A1F28', muted: '#76585F', font: 'serif', mood: 'Pastel pink, peach and cream' },
  healthcare: { preset: 'healthcare', primary: '#0B6E78', accent: '#6CA8E0', background: '#F5FAFC', surface: '#FFFFFF', text: '#0F2433', muted: '#52667A', font: 'sans', mood: 'Clean white, teal and soft blue' },
  salon: { preset: 'salon', primary: '#84495A', accent: '#D9A38F', background: '#FBF4EF', surface: '#FFFCFA', text: '#2E1D22', muted: '#6E5A5E', font: 'serif', mood: 'Rose gold, blush and beige' },
  retail: { preset: 'retail', primary: '#141216', accent: '#A99BC9', background: '#F7F6FA', surface: '#FFFFFF', text: '#141216', muted: '#5E5A66', font: 'sans', mood: 'Black, white and muted lavender' },
  education: { preset: 'education', primary: '#14275C', accent: '#2F5BEA', background: '#F5F7FC', surface: '#FFFFFF', text: '#111C36', muted: '#55607A', font: 'sans', mood: 'Navy, royal blue and white' },
  realestate: { preset: 'realestate', primary: '#2A2B2E', accent: '#B8924A', background: '#F8F5EE', surface: '#FFFDF9', text: '#1F2023', muted: '#5B5A57', font: 'serif', mood: 'Charcoal, gold and ivory' },
  technology: { preset: 'technology', primary: '#121A3A', accent: '#7C4DFF', background: '#F5F5FB', surface: '#FFFFFF', text: '#10142B', muted: '#565B78', font: 'sans', mood: 'Midnight blue and electric purple' },
  manufacturing: { preset: 'manufacturing', primary: '#1E2F4D', accent: '#7A8796', background: '#F4F5F7', surface: '#FFFFFF', text: '#1A1F27', muted: '#555D69', font: 'sans', mood: 'Steel grey, navy and white' },
  fitness: { preset: 'fitness', primary: '#B91C1C', accent: '#111827', background: '#FAFAFA', surface: '#FFFFFF', text: '#111827', muted: '#555B66', font: 'sans', mood: 'Energetic and bold' },
  general: { preset: 'general', primary: '#1F2A44', accent: '#B08D57', background: '#F7F6F3', surface: '#FFFFFF', text: '#1A1D24', muted: '#575E6B', font: 'sans', mood: 'Neutral premium: ink, stone and brass' }
};

// order matters: fashion before retail ("fashion studio" is fashion, not a shop), then the rest as before
const RULES: [RegExp, string][] = [
  [/jewel|gold|diamond|ornament|silver/i, 'jewellery'],
  [/fashion|boutique|couture|apparel|garment|cloth|saree|lehenga|ethnic wear|bridal wear|tailor|textile/i, 'fashion'],
  [/baker|cake|patisser|confection|dessert|cupcake|cookie/i, 'bakery'],
  [/restaurant|caf[eé]|food|sweet|hotel|dhaba|cater|kitchen|bar\b/i, 'restaurant'],
  [/clinic|hospital|dental|dentist|doctor|health|pharma|diagnos|physio|medical|ayur/i, 'healthcare'],
  [/salon|spa\b|beauty|parlou?r|makeup|grooming|nail|skin|cosmet|aesthetic/i, 'salon'],
  [/school|coaching|academy|tuition|education|institute|college|training/i, 'education'],
  [/real ?estate|property|builder|construction|interior|architect/i, 'realestate'],
  [/gym|fitness|yoga|sport/i, 'fitness'],
  [/software|saas|\bit\b|i\.t\.|technolog|\btech\b|app develop|web develop|computer|startup|digital agency/i, 'technology'],
  [/manufactur|factory|industr|engineering|fabricat|machin|plastic|steel|packaging|chemical|foundry/i, 'manufacturing'],
  [/shop|store|retail|electronic|mart|footwear|supermarket|showroom/i, 'retail']
];

/** The predefined theme for a business category (the fallback, and the start when there is no AI). */
export function presetFor(category: string | null | undefined, name?: string | null): ProposalTheme {
  const match = (text: string) => RULES.find(([re]) => re.test(text))?.[1];
  // the business category decides; the name only helps when the category is empty, unknown or just "shop" ("Golden Gym" with Fitness stays a gym)
  const own = match(category ?? '');
  const key = own && own !== 'retail' ? own : match(`${category ?? ''} ${name ?? ''}`) ?? 'general';
  return { ...PROPOSAL_PRESETS[key] };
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
