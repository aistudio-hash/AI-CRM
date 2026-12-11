/**
 * The shared design language of every dashboard (the Department Head design handoff):
 *  - Light Mode: bright cream and white with soft orange accents (pale cream yellow page, white cards, a light cream sidebar,
 *    pumpkin primary buttons, light orange active navigation, fresh orange accent, pale peach secondary, light warm grey borders);
 *  - Dark Mode: a premium blue theme (deep navy page, dark navy sidebar, blue-grey cards, Royal Blue primary, soft blue highlights);
 *  - 14px cards / 10px controls, borders instead of heavy shadows, Manrope everywhere.
 * Dashboards use these tokens through the normal Tailwind classes (slate-*, blue-*, rounded-*, shadow-*),
 * so changing them here restyles all of them together without touching their content.
 * The client dashboard (.cd) has its own scoped stylesheet and is unaffected by the colour overrides.
 * Light Mode is the default; Dark Mode is html[data-theme="dark"] (src/lib/theme.ts), with the values below.
 *
 * @type {import('tailwindcss').Config}
 */
import defaultColors from 'tailwindcss/colors.js';
import plugin from 'tailwindcss/plugin.js';

/*
 * Colour themes (docs/MOBILE_UI_GUIDELINES.md, "Colour themes"). Every colour class (slate-*, blue-*, emerald-* ...) reads a CSS
 * variable, so one class shows the value of whichever theme is on html[data-theme]: pages need no per-theme classes. The class names
 * keep their meaning in every theme: slate-* are the neutrals, blue-* (and indigo-*) the brand colour, navy-* the navigation, cyan-* the
 * light accent. html.dark marks the dark themes and html.nav-light the light themes with a light sidebar (src/lib/theme.ts, which also
 * holds the names and swatches shown in the theme picker).
 */
const hex = h => h.replace('#', '').match(/../g).map(x => parseInt(x, 16));
const rgb = h => hex(h).join(' ');
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v * t + hex(b)[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
// a dark theme's tints: dark washes of the colour, its light shades as inks, the solid colours unchanged
const washes = (c, page) => ({
  50: mix(c[500], page, 0.14), 100: mix(c[500], page, 0.22), 200: mix(c[500], page, 0.34), 300: mix(c[400], page, 0.6),
  400: c[400], 500: c[500], 600: c[600], 700: c[300], 800: c[200], 900: c[100], 950: c[50]
});

// status colours (green, amber, red ...) and the rest keep Tailwind's own scales in every theme
const STATUS = Object.fromEntries(['teal', 'emerald', 'green', 'amber', 'orange', 'rose', 'red', 'yellow', 'lime', 'sky', 'violet', 'purple', 'fuchsia', 'pink', 'gray'].map(f => [f, defaultColors[f]]));
// a brighter amber ink for Mediocre and pending figures (Tailwind's amber-700 reads brown on a cream page)
const LIGHT_STATUS = { ...STATUS, amber: { ...defaultColors.amber, 700: '#C56400', 800: '#B45309' } };

const ORANGE = { 50: '#FFF7EF', 100: '#FFE2CC', 200: '#FFD3A5', 300: '#FFBE89', 400: '#FFAA6E', 500: '#FF9550', 600: '#FF8237', 700: '#FF5900', 800: '#D44D00', 900: '#A83D00', 950: '#7A2C00' };
const ORANGE_ACCENT = { 50: '#FFF8EE', 100: '#FFEEDA', 200: '#FFD3A5', 300: '#FFBE89', 400: '#FFAA6E', 500: '#FF8237', 600: '#FF5900', 700: '#D44D00', 800: '#A83D00', 900: '#7A2C00', 950: '#4F1C00' };
const FOREST = { 50: '#EEF6EE', 100: '#DFF0E2', 200: '#C6DFC9', 300: '#A3C9A9', 400: '#74A982', 500: '#4E8A5E', 600: '#3C7A4E', 700: '#2F633A', 800: '#2A4B30', 900: '#213B27', 950: '#162A1B' };
const FOREST_SLATE = { 50: '#F5F7F3', 100: '#EDF1EB', 200: '#DFE6DC', 300: '#C5D3BC', 400: '#8F9E8D', 500: '#5F6E5E', 600: '#4A5849', 700: '#364236', 800: '#222C22', 900: '#151F17', 950: '#0D140E' };
const PISTACHIO = { 50: '#F3F8EA', 100: '#E5F0D3', 200: '#D7E0B2', 300: '#C3DDA2', 400: '#A8C882', 500: '#7EA05A', 600: '#5E8549', 700: '#4A6B3A', 800: '#3B5530', 900: '#2E4226', 950: '#1F2D1A' };

/*
 * The themes. Light themes: slate-50 is the page, white the cards. Dark themes: page and card colours, and `solid`, the scales a solid
 * fill (a primary button, a dark tooltip, a coloured banner) keeps for itself and the light text inside it. `ink` is the colour of
 * brand-coloured text (text-blue-500/600/700) when the fill colour would be too light to read on white. `nav` is the light sidebar of
 * the themes that have one. `accent` marks the active navigation entry.
 */
const THEMES = {
  // Cream & Orange (also the colours of :root, used by pages outside the theme switch): pale cream yellow page, light cream sidebar, pumpkin buttons, light orange active entry
  light: {
    slate: { 50: '#FFFBDC', 100: '#FAF7F0', 200: '#F0E9DF', 300: '#E3DCD1', 400: '#A3A3A3', 500: '#777777', 600: '#5E5E5E', 700: '#474747', 800: '#333333', 900: '#242424', 950: '#171717' },
    blue: ORANGE,
    navy: { 50: '#FFFFFF', 100: '#242424', 200: '#555555', 300: '#777777', 400: '#9A9A9A', 500: '#B5B5B5', 600: '#D9D3CA', 700: '#F0E9DF', 800: '#333333', 900: '#FFF9E8', 950: '#242424' },
    cyan: ORANGE_ACCENT,
    accent: '#FF5900',
    ink: { 500: '#E85500', 600: '#D94E00', 700: '#C24600' },
    accentInk: { 500: '#E85500', 600: '#D94E00', 700: '#C24600' },
    nav: { active: '#FFE2CC', hover: '#FFF0E0', count: '#FFD3A5', line: '#F0E9DF', text: '#242424', brand: '#E85500' }
  },
  // Classic Navy: cool grey page, deep navy sidebar, electric blue buttons, cyan marker
  classic: {
    slate: { 50: '#F4F6FA', 100: '#EDF0F5', 200: '#E2E7EF', 300: '#CCD4E0', 400: '#94A0B5', 500: '#637087', 600: '#4A566C', 700: '#343F53', 800: '#1F293B', 900: '#111A2E', 950: '#0A1226' },
    blue: { 50: '#EEF3FF', 100: '#DDE7FF', 200: '#BFD0FF', 300: '#93AEFF', 400: '#5F86FF', 500: '#3D6BFF', 600: '#2556F0', 700: '#1B43C6', 800: '#18379C', 900: '#172F7A', 950: '#0F1F5C' },
    navy: { 50: '#EEF2F9', 100: '#D9E1F0', 200: '#B3C1DD', 300: '#8A9BC2', 400: '#6578A6', 500: '#465A8A', 600: '#2E4270', 700: '#1A2D5A', 800: '#102147', 900: '#0B1836', 950: '#071027' },
    cyan: { 50: '#E7FAFD', 100: '#C9F2FA', 200: '#9AE6F4', 300: '#5FD5EC', 400: '#22C3E0', 500: '#0AA9C9', 600: '#0789A6', 700: '#0A6E86', 800: '#0E5A6D', 900: '#104A5A', 950: '#0B3542' },
    accent: '#22C3E0'
  },
  // Forest Green: sage page, bottle green sidebar, emerald buttons, pistachio marker
  forest: {
    slate: FOREST_SLATE,
    blue: FOREST,
    navy: { 50: '#EEF3EE', 100: '#D9E4DA', 200: '#B5C7B7', 300: '#8FA691', 400: '#6F8771', 500: '#4F6852', 600: '#344B38', 700: '#22392A', 800: '#1B3024', 900: '#15291F', 950: '#0F1A12' },
    cyan: PISTACHIO,
    accent: '#A8C882'
  },
  // Royal Purple (the default light theme): lavender page, light lilac sidebar, violet buttons, light violet active entry
  royal: {
    slate: { 50: '#F7F5FC', 100: '#F1EEF8', 200: '#E6E1F2', 300: '#D3CBE6', 400: '#9C94B3', 500: '#6B6480', 600: '#544E66', 700: '#3E394D', 800: '#2A2636', 900: '#1C1926', 950: '#110F18' },
    blue: defaultColors.violet,
    navy: { 50: '#FFFFFF', 100: '#1C1926', 200: '#4A4458', 300: '#6B6480', 400: '#958EA8', 500: '#B6B0C6', 600: '#D8D3E4', 700: '#E6E1F2', 800: '#2A2636', 900: '#FBFAFF', 950: '#1C1926' },
    cyan: defaultColors.purple,
    accent: '#7C3AED',
    ink: { 500: '#7C3AED', 600: '#6D28D9', 700: '#5B21B6' },
    nav: { active: '#EDE9FE', hover: '#F5F3FF', count: '#DDD6FE', line: '#E6E1F2', text: '#1C1926', brand: '#7C3AED' }
  },
  // Blush Pink: a light baby pink page, a near-white blush sidebar, baby pink active entry, light pink buttons. Light pink is too light
  // for white text, so its solid fills (buttons, selected chips, banners) use dark rose text (`onFill`, the rules below); links and
  // coloured text use a readable rose (`ink`).
  blush: {
    slate: { 50: '#FFF1F5', 100: '#FFF6F9', 200: '#F9E1E9', 300: '#F0CDD9', 400: '#A8939B', 500: '#7A6570', 600: '#5F4E56', 700: '#47393F', 800: '#33282D', 900: '#24191E', 950: '#170F13' },
    blue: { 50: '#FFF7FA', 100: '#FEEDF3', 200: '#FDE0E9', 300: '#FCD1DE', 400: '#FCC8D9', 500: '#FCC1D5', 600: '#FCC1D5', 700: '#F9B0C8', 800: '#8E3757', 900: '#6A2C44', 950: '#41172A' },
    navy: { 50: '#FFFFFF', 100: '#24191E', 200: '#5A4750', 300: '#7A6570', 400: '#A08A93', 500: '#C2ADB5', 600: '#EDD3DC', 700: '#F9E1E9', 800: '#33282D', 900: '#FFF9FB', 950: '#24191E' },
    cyan: { 50: '#FFF7FA', 100: '#FEEDF3', 200: '#FDE0E9', 300: '#FCD1DE', 400: '#FCC1D5', 500: '#FBB3CB', 600: '#FBB3CB', 700: '#F8A2BF', 800: '#951F52', 900: '#6E1A3E', 950: '#4F0F2A' },
    accent: '#F49AB8',
    ink: { 500: '#B84A70', 600: '#A84366', 700: '#8E3757' },
    accentInk: { 500: '#B84A70', 600: '#A84366', 700: '#8E3757' },
    nav: { active: '#FCD1DE', hover: '#FFEEF3', count: '#FCC1D5', line: '#F9E1E9', text: '#24191E', brand: '#B84A70' },
    onFill: '#4A1830'
  },
  // Premium Blue: deep navy page, dark navy sidebar, blue-grey cards, royal blue buttons, soft blue highlights
  dark: {
    dark: true,
    page: '#0B1220',
    card: '#16243A',
    slate: { 50: '#0B1220', 100: '#1A2A44', 200: '#243652', 300: '#30466A', 400: '#6B7FA0', 500: '#94A3BD', 600: '#AFBCD1', 700: '#C8D2E2', 800: '#DCE3EE', 900: '#EDF2F9', 950: '#F7F9FC' },
    blue: { 50: '#172A4A', 100: '#1E3A5F', 200: '#24487A', 300: '#2F5C9C', 400: '#60A5FA', 500: '#3B82F6', 600: '#2563EB', 700: '#93C5FD', 800: '#BFDBFE', 900: '#DBEAFE', 950: '#EFF6FF' },
    navy: { 50: '#EEF2F8', 100: '#D6DEEB', 200: '#B3C0D6', 300: '#8395B3', 400: '#64779A', 500: '#4A5C7E', 600: '#34456A', 700: '#24345A', 800: '#16243A', 900: '#101B30', 950: '#0B1220' },
    cyan: defaultColors.sky,
    accent: '#60A5FA',
    solid: { slate: defaultColors.slate, blue: defaultColors.blue, cyan: defaultColors.sky }
  },
  // Midnight Green (the default dark theme): very dark green page, deep jungle sidebar, forest cards, emerald buttons, mint highlights
  midnight: {
    dark: true,
    page: '#0B120E',
    card: '#131D17',
    slate: { 50: '#0B120E', 100: '#18231C', 200: '#26352C', 300: '#34463A', 400: '#6C7F71', 500: '#9AAB9E', 600: '#B3C1B6', 700: '#C9D4CB', 800: '#DDE5DE', 900: '#EEF3EE', 950: '#F7FAF6' },
    blue: { 50: '#132A1C', 100: '#183424', 200: '#21452F', 300: '#336648', 400: '#7CC892', 500: '#4CAF6E', 600: '#2F8F55', 700: '#A9DDB6', 800: '#C9EBD1', 900: '#E2F4E6', 950: '#F1FAF2' },
    navy: { 50: '#EEF3EE', 100: '#D9E4DA', 200: '#B5C7B7', 300: '#8FA691', 400: '#6F8771', 500: '#4F6852', 600: '#344B38', 700: '#22392A', 800: '#131D17', 900: '#0E1A12', 950: '#08110B' },
    cyan: PISTACHIO,
    accent: '#7CC892',
    solid: { slate: FOREST_SLATE, blue: { ...FOREST, 500: '#4CAF6E', 600: '#2F8F55', 700: '#26754A' }, cyan: PISTACHIO }
  },
  // Charcoal Orange: neutral charcoal page and sidebar, graphite cards, pumpkin buttons, soft orange highlights
  charcoal: {
    dark: true,
    page: '#111111',
    card: '#1C1C1C',
    slate: { 50: '#111111', 100: '#252525', 200: '#2F2F2F', 300: '#3D3D3D', 400: '#7A7A7A', 500: '#A3A3A3', 600: '#BDBDBD', 700: '#D4D4D4', 800: '#E5E5E5', 900: '#F2F2F2', 950: '#FAFAFA' },
    blue: { 50: '#2A1D14', 100: '#3A2618', 200: '#4F311B', 300: '#7A4722', 400: '#FFAA6E', 500: '#FF9550', 600: '#FF8237', 700: '#FFBE89', 800: '#FFD3A5', 900: '#FFE2CC', 950: '#FFF7EF' },
    navy: { 50: '#F2F2F2', 100: '#E0E0E0', 200: '#BDBDBD', 300: '#8A8A8A', 400: '#6B6B6B', 500: '#525252', 600: '#3D3D3D', 700: '#2E2E2E', 800: '#1C1C1C', 900: '#161616', 950: '#0D0D0D' },
    cyan: ORANGE_ACCENT,
    accent: '#FF8237',
    solid: { slate: defaultColors.neutral, blue: ORANGE, cyan: ORANGE_ACCENT }
  },
  // Deep Plum: dark plum page and sidebar, aubergine cards, violet buttons, lilac highlights
  plum: {
    dark: true,
    page: '#120E1A',
    card: '#1C1628',
    slate: { 50: '#120E1A', 100: '#241D33', 200: '#2F2640', 300: '#3E3354', 400: '#7D7296', 500: '#A79DBD', 600: '#BEB6D0', 700: '#D3CDE1', 800: '#E4E0EE', 900: '#F1EEF7', 950: '#F9F7FC' },
    blue: { 50: '#22173A', 100: '#2D1D4D', 200: '#3B2566', 300: '#53348F', 400: '#A78BFA', 500: '#8B5CF6', 600: '#7C3AED', 700: '#C4B5FD', 800: '#DDD6FE', 900: '#EDE9FE', 950: '#F5F3FF' },
    navy: { 50: '#F3F0FA', 100: '#DDD6EC', 200: '#BDB2D6', 300: '#9387B0', 400: '#73688F', 500: '#574D72', 600: '#3E3557', 700: '#2C2440', 800: '#1C1628', 900: '#171122', 950: '#0E0A15' },
    cyan: defaultColors.purple,
    accent: '#A78BFA',
    solid: { slate: defaultColors.slate, blue: defaultColors.violet, cyan: defaultColors.purple }
  }
};

// every colour scale of a theme
const palette = t => {
  const own = { slate: t.slate, blue: t.blue, indigo: t.blue, navy: t.navy };
  if (!t.dark) return { ...LIGHT_STATUS, ...own, cyan: t.cyan };
  const tints = Object.fromEntries(Object.entries(LIGHT_STATUS).map(([f, c]) => [f, washes(c, t.page)]));
  return { ...tints, ...own, cyan: washes(t.cyan, t.page) };
};
// the scales a dark theme's solid fills keep (status colours: Tailwind's own)
const solidPalette = t => ({ ...STATUS, slate: t.solid.slate, blue: t.solid.blue, indigo: t.solid.blue, cyan: t.solid.cyan });
const FAMILIES = Object.keys(palette(THEMES.light));
const SOLID_FAMILIES = FAMILIES.filter(f => f !== 'navy');
const INKED = FAMILIES.filter(f => f !== 'slate' && f !== 'navy');
const INK_SHADES = ['500', '600', '700'];
// coloured text (text-*-500/600/700: a link, an icon, a figure): a deeper shade where the fill colour is too light to read on white,
// and in dark themes a light shade so it reads on the dark cards
const inkOf = (t, f) => {
  const p = palette(t);
  if (t.dark) return { 500: p[f][400], 600: p[f][400], 700: p[f][700] };
  if ((f === 'blue' || f === 'indigo') && t.ink) return t.ink;
  if (f === 'cyan' && t.accentInk) return t.accentInk;
  return p[f];
};

const vars = p => Object.fromEntries(Object.entries(p).flatMap(([f, sc]) => SHADES.map(s => [`--c-${f}-${s}`, rgb(sc[s])])));
const themeVars = t => ({
  ...vars(palette(t)),
  ...Object.fromEntries(INKED.flatMap(f => INK_SHADES.map(s => [`--c-${f}-ink${s}`, rgb(inkOf(t, f)[s])]))),
  '--c-card': rgb(t.dark ? t.card : '#FFFFFF'),
  '--c-nav-accent': rgb(t.accent),
  ...(t.nav ? { '--nav-active': rgb(t.nav.active), '--nav-hover': rgb(t.nav.hover), '--nav-count': rgb(t.nav.count), '--nav-line': rgb(t.nav.line), '--nav-text': rgb(t.nav.text), '--nav-brand': rgb(t.nav.brand) } : {}),
  ...(t.dark ? Object.fromEntries(Object.entries(solidPalette(t)).flatMap(([f, sc]) => SHADES.map(s => [`--s-${f}-${s}`, rgb(sc[s])]))) : {}),
  'color-scheme': t.dark ? 'dark' : 'light'
});

const D = 'html.dark';
const esc = c => c.replace(/:/g, '\\:').replace(/\//g, '\\/');
const rules = {};
for (const f of INKED) for (const s of INK_SHADES) rules[`html .text-${f}-${s}`] = { color: `rgb(var(--c-${f}-ink${s}) / var(--tw-text-opacity, 1))` };
// inside a solid fill of a dark theme: the theme's solid scales (variables --s-*, set per theme)
const fromSolid = fs => ({
  ...Object.fromEntries(fs.flatMap(f => SHADES.map(s => [`--c-${f}-${s}`, `var(--s-${f}-${s})`]))),
  ...Object.fromEntries(INKED.flatMap(f => INK_SHADES.map(s => [`--c-${f}-ink${s}`, `var(--s-${f}-${s})`]))),
  '--c-card': rgb('#FFFFFF')
});
// A solid fill keeps its colour (and slate) for itself and everything inside it: a primary button stays the brand colour and its light
// text (text-blue-100 on bg-blue-600, text-slate-100 on bg-slate-900) stays light instead of turning into the dark tint.
for (const f of SOLID_FAMILIES) {
  const solid = f === 'slate' ? ['700', '800', '900', '950'] : ['500', '600', '700', '800', '900', '950'];
  const sel = solid.flatMap(s => [`${D} .bg-${f}-${s}`, `${D} .${esc('hover:bg-' + f + '-' + s)}:hover`]);
  rules[sel.join(', ')] = fromSolid(f === 'slate' ? ['slate'] : [f, 'slate']);
}
// The navigation and the sign-in panel (bg-navy-*) of a dark theme: their content is made for a dark background, so inside them the
// other colours use the solid scales; only the navy itself takes the theme's sidebar colour.
rules[['700', '800', '900', '950'].flatMap(s => [`${D} .bg-navy-${s}`, `${D} .${esc('hover:bg-navy-' + s)}:hover`]).join(', ')] = fromSolid(SOLID_FAMILIES);
// white surfaces become the dark card (the --c-card variable); white text stays white
const card = a => (a ? `rgb(var(--c-card) / ${a})` : 'rgb(var(--c-card))');
rules[[`${D} .bg-white`, `${D} .${esc('hover:bg-white')}:hover`, `${D} .${esc('focus:bg-white')}:focus`, `${D} .${esc('focus-within:bg-white')}:focus-within`].join(', ')] = { 'background-color': card() };
for (const a of ['50', '60', '70', '80', '90', '95']) rules[`${D} .${esc('bg-white/' + a)}`] = { 'background-color': card(`0.${a.replace(/0$/, '')}`) };
rules[[`${D} .border-white`, `${D} .divide-white > * + *`].join(', ')] = { 'border-color': card() };
rules[`${D} .ring-white`] = { '--tw-ring-color': card() };
rules[`${D} .ring-offset-white`] = { '--tw-ring-offset-color': card() };
// Light themes whose brand colour is too light for white text (`onFill`): inside their brand fills (a primary button, a selected chip,
// a gradient banner) light text becomes the theme's dark text, so it stays readable.
for (const [id, t] of Object.entries(THEMES).filter(([, t]) => t.onFill)) {
  const P = `html[data-theme="${id}"]`;
  const fills = ['blue', 'indigo', 'cyan'].flatMap(f => ['500', '600', '700'].flatMap(s => [`.bg-${f}-${s}`, `.${esc('hover:bg-' + f + '-' + s)}:hover`, `.from-${f}-${s}`]));
  const light = ['text-white', 'text-blue-50', 'text-blue-1', 'text-blue-2', 'text-indigo-50', 'text-indigo-1', 'text-indigo-2', 'text-cyan-50', 'text-cyan-1', 'text-cyan-2', 'text-slate-1', 'text-slate-2', 'text-slate-3'];
  rules[fills.map(f => `${P} ${f}`).join(', ')] = { color: `rgb(${rgb(t.onFill)})` };
  rules[fills.flatMap(f => light.map(c => `${P} ${f} [class*="${c}"]`)).join(', ')] = { color: `rgb(${rgb(t.onFill)})` };
}
// `theme-light`: a block that always shows the default light theme (Royal Purple), such as the paper preview of an invoice or a quotation
rules[`${D} .theme-light`] = themeVars(THEMES.royal);

const themePlugin = plugin(({ addBase }) => {
  addBase({
    ':root': themeVars(THEMES.light),
    ...Object.fromEntries(Object.entries(THEMES).filter(([id]) => id !== 'light').map(([id, t]) => [`html[data-theme="${id}"]`, themeVars(t)])),
    ...rules
  });
});

const themeColors = { control: { light: 'rgb(var(--c-slate-50) / <alpha-value>)', card: 'rgb(var(--c-card) / <alpha-value>)', cardHover: 'rgb(var(--c-slate-100) / <alpha-value>)', border: 'rgb(var(--c-slate-200) / <alpha-value>)' } };
for (const f of FAMILIES) themeColors[f] = Object.fromEntries(SHADES.map(s => [s, `rgb(var(--c-${f}-${s}) / <alpha-value>)`]));

const sans = ['Manrope', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'];

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // MetricCard builds `bg-<color>-50` from a prop at runtime.
  safelist: [{ pattern: /^bg-(slate|gray|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)-50$/ }],
  // the existing dark: classes (a few panels) follow the dark themes of the CRM's own picker, not the computer's setting
  darkMode: ['selector', 'html.dark'],
  theme: {
    extend: {
      fontFamily: {
        sans,
        heading: sans,
        serif: sans,
        mono: ['JetBrains Mono', 'monospace']
      },
      colors: themeColors,
      borderRadius: {
        lg: '8px',
        xl: '10px',
        '2xl': '14px',
        '3xl': '18px'
      },
      boxShadow: {
        sm: '0 1px 2px rgba(36, 36, 36, 0.04)',
        DEFAULT: '0 1px 3px rgba(36, 36, 36, 0.06)',
        md: '0 4px 12px rgba(36, 36, 36, 0.06)',
        lg: '0 8px 24px rgba(36, 36, 36, 0.08)',
        xl: '0 12px 32px rgba(36, 36, 36, 0.10)',
        '2xl': '0 20px 48px rgba(36, 36, 36, 0.14)'
      }
    }
  },
  plugins: [themePlugin]
};
