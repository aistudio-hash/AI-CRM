/**
 * The client proposal's palettes (src/components/quotations/proposalPalette.ts): every industry the server can choose has one, no two look the
 * same, and every text colour is readable (WCAG AA) on every surface it lands on, including both ends of a button's gradient.
 */
import { contrast, presetFor, PROPOSAL_PRESETS } from '../../server/proposals/theme.js';
import { dress, mix, pageTheme, PALETTES } from '../../src/components/quotations/proposalPalette.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

// the server's industries, and the three only the page knows (pageTheme)
const presets = [...Object.keys(PROPOSAL_PRESETS), 'automobile', 'hospitality', 'cafe'];
const themeOf = (p: string) => PROPOSAL_PRESETS[p] ?? { ...PROPOSAL_PRESETS.general, preset: p };
check(presets.every(p => PALETTES[p]) && Object.keys(PALETTES).every(p => presets.includes(p)), 'every industry preset has its own palette and none is left over', { presets, palettes: Object.keys(PALETTES) });
check(new Set(Object.values(PALETTES).map(p => p.primary)).size === presets.length && new Set(Object.values(PALETTES).map(p => p.deep.join())).size === presets.length, 'no two industries share their colours');

const readable = (d: ReturnType<typeof dress>) => {
  const light = [d.background, d.surface, ...d.tints];
  const poor: [string, number][] = [];
  const need = (what: string, a: string, b: string) => { const c = contrast(a, b); if (c < 4.5) poor.push([what, Math.round(c * 100) / 100]); };
  for (const on of light) { need(`text on ${on}`, d.text, on); need(`muted on ${on}`, d.muted, on); need(`primary on ${on}`, d.primary, on); }
  for (const on of [d.primary, ...d.btn, mix(d.btn[0], d.btn[1], 0.5), d.deep[0]]) need(`white on ${on}`, '#FFFFFF', on);
  return poor;
};
for (const p of presets) { const poor = readable(dress(themeOf(p))); check(poor.length === 0, `${p}: every text is readable on every surface, tint and button`, poor); }

const ai = { ...PROPOSAL_PRESETS.general, preset: 'ai', primary: '#0B5A3C', accent: '#D98A1F' };
const own = dress(ai);
check(own.primary === ai.primary && own.accent === ai.accent && own.background === ai.background && readable(own).length === 0, 'a theme outside the list keeps its own colours and gets a readable palette derived from them', readable(own));
check(dress(PROPOSAL_PRESETS.jewellery).fontHeading === PROPOSAL_PRESETS.jewellery.fontHeading, 'the palette changes colours only: the fonts are the theme\'s');
const seen = (category: string | null, name: string) => pageTheme(presetFor(category, name), { category, name }).preset;
check(seen('Automobile', 'Velocity Motors') === 'automobile' && seen(null, 'Sai Car Care') === 'automobile' && seen('Hotel', 'The Banyan') === 'hospitality' && seen('Hospitality', 'Banyan Homestay') === 'hospitality', 'a motor business and a hotel get their own look');
check(seen('Hotel & Restaurant', 'Sagar') === 'restaurant' && seen('Restaurant', 'Villa Grande') === 'restaurant' && seen('Jewellery', 'Motor Lane Jewels') === 'jewellery' && seen('Automation services', 'Kavya') === 'general' && seen('Hospital', 'City Care') === 'healthcare', 'an eatery, a jeweller, an automation firm and a hospital keep theirs');
check(seen('Cafe', 'Villa Coffee') === 'cafe' && seen('Café', 'Sagar') === 'cafe' && seen('Coffee shop', 'Blue Door') === 'cafe' && seen('Restaurant', 'Brew Coffee House') === 'cafe' && seen('Cafe & Restaurant', 'Third Wave Coffee') === 'cafe', 'a cafe gets its own look, by its category or, in a shared one, by its name');
check(seen('Cafe & Restaurant', 'Sagar') === 'restaurant' && seen('Restaurant', 'Coffee Kitchen Restaurant') === 'restaurant' && seen('Cyber cafe', 'Net Point') !== 'cafe' && seen('Bakery & Cafe', 'Oven') === 'bakery' && seen('Jewellery', 'Chai Jewels') === 'jewellery', 'a restaurant, a cyber cafe, a bakery and a jeweller are not taken for one');
console.log(`\n${passed} PROPOSAL PALETTE CHECKS PASSED`);
