import type { ProposalTheme } from '../../shared/contracts.js';
import { proposalThemeSchema } from '../../shared/validation.js';

/**
 * The client proposal's look: one reusable page, coloured per industry. A predefined theme always exists (the fallback); the AI may suggest
 * tokens, which are used only when they pass the schema and the contrast checks below. Nothing else about the page changes per client.
 */
export const PROPOSAL_PRESETS: Record<string, ProposalTheme> = {
  jewellery: { preset: 'jewellery', primary: '#4A2C17', accent: '#B8892B', background: '#FBF6EC', surface: '#FFFDF8', text: '#2B1B10', muted: '#6B5544', font: 'serif', mood: 'Elegant ivory, gold and dark brown' },
  restaurant: { preset: 'restaurant', primary: '#7A3E1D', accent: '#C2772E', background: '#FBF4E8', surface: '#FFFCF6', text: '#2B1A10', muted: '#6A5545', font: 'sans', mood: 'Warm cream and earthy' },
  healthcare: { preset: 'healthcare', primary: '#0B5CAD', accent: '#0E9F9A', background: '#F4FAFB', surface: '#FFFFFF', text: '#0F2236', muted: '#52657A', font: 'sans', mood: 'Clean white, teal and blue' },
  salon: { preset: 'salon', primary: '#7D4A5E', accent: '#C9A0B4', background: '#F8F1EA', surface: '#FFFCFA', text: '#2E1D26', muted: '#6B5A62', font: 'serif', mood: 'Soft beige and pastel' },
  retail: { preset: 'retail', primary: '#4338CA', accent: '#DB2777', background: '#F8F8FC', surface: '#FFFFFF', text: '#17162B', muted: '#5B5A73', font: 'sans', mood: 'Modern and vibrant' },
  education: { preset: 'education', primary: '#1D4E89', accent: '#D99A00', background: '#F6F5F1', surface: '#FFFFFF', text: '#14213D', muted: '#56627A', font: 'sans', mood: 'Professional blue and soft neutrals' },
  realestate: { preset: 'realestate', primary: '#1B2A4A', accent: '#B08D57', background: '#F5F5F3', surface: '#FFFFFF', text: '#1F2328', muted: '#565C66', font: 'serif', mood: 'Premium navy, charcoal and gold' },
  fitness: { preset: 'fitness', primary: '#B91C1C', accent: '#111827', background: '#FAFAFA', surface: '#FFFFFF', text: '#111827', muted: '#555B66', font: 'sans', mood: 'Energetic and bold' },
  general: { preset: 'general', primary: '#1E3A8A', accent: '#0EA5E9', background: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A', muted: '#526077', font: 'sans', mood: 'Clean and professional' }
};

const RULES: [RegExp, string][] = [
  [/jewel|gold|diamond|ornament|silver/i, 'jewellery'],
  [/restaurant|caf[eé]|food|bakery|sweet|hotel|dhaba|cater|kitchen|bar\b/i, 'restaurant'],
  [/clinic|hospital|dental|dentist|doctor|health|pharma|diagnos|physio|medical|ayur/i, 'healthcare'],
  [/salon|spa|beauty|parlou?r|makeup|grooming|nail|skin/i, 'salon'],
  [/school|coaching|academy|tuition|education|institute|college|training/i, 'education'],
  [/real ?estate|property|builder|construction|interior|architect/i, 'realestate'],
  [/gym|fitness|yoga|sport/i, 'fitness'],
  [/shop|store|retail|boutique|garment|cloth|fashion|electronic|mart|footwear|saree|textile/i, 'retail']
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

export const THEME_SYSTEM = `You choose the colour tokens of a one-page business proposal for an Indian small business. Use only the business name and category given.
Answer with ONE JSON object and nothing else, with exactly these keys: preset (one word describing the industry), primary, accent, background, surface, text, muted (each a #rrggbb colour), font ("sans" or "serif"), mood (a few words).
Rules: background and surface are light; text is dark and readable on both; white text must be readable on primary; accent complements primary; no neon colours. Do not copy any brand's trademark colours.`;
