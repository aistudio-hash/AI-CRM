/**
 * The shared design language of every dashboard (the Department Head design handoff):
 *  - Light Mode: a warm yellow and orange theme (Light Yellow page, white cards, Pumpkin primary, Deep Orange active navigation,
 *    Sandy Brown secondary accents, Light Orange highlights, warm beige borders, charcoal text);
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
 * Light and Dark Mode (docs/MOBILE_UI_GUIDELINES.md, "Light and Dark Mode"). Every colour class (slate-*, blue-*, emerald-* ...) reads a
 * CSS variable, so one class shows the light value by default and the dark value under html[data-theme="dark"]: pages need no dark:
 * classes. The class names stay as they are: slate-* are the neutrals, blue-* (and indigo-*) the brand colour, navy-* the navigation,
 * cyan-* the light accent.
 */
const LIGHT = {
  // warm neutrals: page Light Yellow #FFFBDC, warm beige borders #F0E3C8, muted text #6F6252, charcoal text #1C1712
  slate: { 50: '#FFFBDC', 100: '#FBF3DF', 200: '#F0E3C8', 300: '#E0CDA9', 400: '#A6957C', 500: '#6F6252', 600: '#56493C', 700: '#3F352B', 800: '#2B241D', 900: '#1C1712', 950: '#110D0A' },
  // the brand colour: Pumpkin #FF8237 primary buttons, Deep Orange #FF5900 on hover, Sandy Brown #FFAA6E secondary,
  // Light Orange #FFD3A5 highlights and selected states, cream tints (blue and indigo share it)
  blue: { 50: '#FFF6EA', 100: '#FFEBD3', 200: '#FFD3A5', 300: '#FFBE89', 400: '#FFAA6E', 500: '#FF9550', 600: '#FF8237', 700: '#FF5900', 800: '#A63A00', 900: '#7A2B00', 950: '#4F1C00' },
  // the navigation (the class name stays "navy"): a warm charcoal panel #231C17 with cream text, so the orange stays an accent
  navy: { 50: '#F6F1EA', 100: '#EDE4D8', 200: '#D3C6B4', 300: '#A99A8A', 400: '#857768', 500: '#62574B', 600: '#4A4037', 700: '#372F28', 800: '#2B241F', 900: '#231C17', 950: '#1A1511' },
  // the light accent (the "cyan" classes): Light Orange and Sandy Brown
  cyan: { 50: '#FFF8EE', 100: '#FFEEDA', 200: '#FFD3A5', 300: '#FFBE89', 400: '#FFAA6E', 500: '#F28C45', 600: '#D96F28', 700: '#B0561A', 800: '#874214', 900: '#64310F', 950: '#3F1F09' }
};
LIGHT.indigo = LIGHT.blue;
// status colours (green, amber, red ...) and the rest keep Tailwind's own scales
for (const f of ['teal', 'emerald', 'green', 'amber', 'orange', 'rose', 'red', 'yellow', 'lime', 'sky', 'violet', 'purple', 'fuchsia', 'pink', 'gray']) LIGHT[f] = defaultColors[f];

const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
// Dark Mode surfaces: the page (deep navy) and the cards and panels
const DARK_PAGE = '#0B1220';
const DARK_CARD = '#16243A';
const hex = h => h.replace('#', '').match(/../g).map(x => parseInt(x, 16));
const rgb = h => hex(h).join(' ');
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v * t + hex(b)[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
const washes = (c, page) => ({
  50: mix(c[500], page, 0.14), 100: mix(c[500], page, 0.22), 200: mix(c[500], page, 0.34), 300: mix(c[400], page, 0.6),
  400: c[400], 500: c[500], 600: c[600], 700: c[300], 800: c[200], 900: c[100], 950: c[50]
});

const DARK = {
  // cool blue-grey neutrals: slate-50 is the page, slate-200 the borders, slate-500 the secondary text, slate-900 the off-white text
  slate: { 50: DARK_PAGE, 100: '#1A2A44', 200: '#243652', 300: '#30466A', 400: '#6B7FA0', 500: '#94A3BD', 600: '#AFBCD1', 700: '#C8D2E2', 800: '#DCE3EE', 900: '#EDF2F9', 950: '#F7F9FC' },
  // Royal Blue #2563EB primary, #3B82F6 secondary, soft blue #60A5FA highlights, #1E3A5F selected backgrounds, light blue ink on tints
  blue: { 50: '#172A4A', 100: '#1E3A5F', 200: '#24487A', 300: '#2F5C9C', 400: '#60A5FA', 500: '#3B82F6', 600: '#2563EB', 700: '#93C5FD', 800: '#BFDBFE', 900: '#DBEAFE', 950: '#EFF6FF' },
  // the sidebar is dark navy blue #101B30
  navy: { 50: '#EEF2F8', 100: '#D6DEEB', 200: '#B3C0D6', 300: '#8395B3', 400: '#64779A', 500: '#4A5C7E', 600: '#34456A', 700: '#24345A', 800: '#16243A', 900: '#101B30', 950: '#0B1220' },
  // the light accent is soft blue in Dark Mode
  cyan: washes(defaultColors.sky, DARK_PAGE)
};
DARK.indigo = DARK.blue;
// every other scale: tints become dark washes of the colour, inks become its light shades, solid colours stay
for (const f of Object.keys(LIGHT)) if (!DARK[f]) DARK[f] = washes(LIGHT[f], DARK_PAGE);

// Dark Mode solid fills (a primary button, a dark tooltip, a coloured banner) and everything inside them use these scales: the blue
// brand colour for blue-*, Tailwind's slate for dark slate fills, and the light scales of the status colours.
const SOLID = { ...LIGHT, slate: defaultColors.slate, blue: defaultColors.blue, indigo: defaultColors.blue, cyan: defaultColors.sky };
delete SOLID.navy;

// The colour of coloured text (text-*-500/600/700, a link, an icon, a figure). Orange text needs to be deeper than an orange fill to
// be readable on white, and in Dark Mode coloured text is lifted to a light shade so it reads on the dark cards.
const INKED = Object.keys(LIGHT).filter(f => f !== 'slate' && f !== 'navy');
const INK_SHADES = ['500', '600', '700'];
const orangeInk = { 500: '#D9560A', 600: '#C74A00', 700: '#B33F00' };
const ink = {
  light: f => (f === 'blue' || f === 'indigo' ? orangeInk : f === 'cyan' ? { 500: '#C2621F', 600: '#A9521A', 700: LIGHT.cyan[700] } : LIGHT[f]),
  dark: f => ({ 500: DARK[f][400], 600: DARK[f][400], 700: DARK[f][700] }),
  solid: f => SOLID[f]
};
const inks = mode => Object.fromEntries(INKED.flatMap(f => INK_SHADES.map(s => [`--c-${f}-ink${s}`, rgb(ink[mode](f)[s])])));
// the accent of the active navigation entry: Deep Orange, soft blue in Dark Mode
const NAV_ACCENT = { light: '#FF5900', dark: '#60A5FA' };

const themeColors = { control: { light: 'rgb(var(--c-slate-50) / <alpha-value>)', card: 'rgb(var(--c-card) / <alpha-value>)', cardHover: 'rgb(var(--c-slate-100) / <alpha-value>)', border: 'rgb(var(--c-slate-200) / <alpha-value>)' } };
for (const f of Object.keys(LIGHT)) themeColors[f] = Object.fromEntries(SHADES.map(s => [s, `rgb(var(--c-${f}-${s}) / <alpha-value>)`]));

const vars = palette => Object.fromEntries(Object.entries(palette).flatMap(([f, scale]) => SHADES.map(s => [`--c-${f}-${s}`, rgb(scale[s])])));
const D = 'html[data-theme="dark"]';
const esc = c => c.replace(/:/g, '\\:').replace(/\//g, '\\/');
const darkRules = {};
for (const f of INKED) for (const s of INK_SHADES) darkRules[`html .text-${f}-${s}`] = { color: `rgb(var(--c-${f}-ink${s}) / var(--tw-text-opacity, 1))` };
const scale = (palette, f) => Object.fromEntries(SHADES.map(s => [`--c-${f}-${s}`, rgb(palette[f][s])]));
// A solid fill keeps the SOLID scale of its colour (and slate) for itself and everything inside it: a blue button stays Royal Blue and
// its light text (text-blue-100 on bg-blue-600, text-slate-100 on bg-slate-900) stays light instead of turning into the dark tint.
for (const f of Object.keys(SOLID)) {
  const solid = f === 'slate' ? ['700', '800', '900', '950'] : ['500', '600', '700', '800', '900', '950'];
  const sel = solid.flatMap(s => [`${D} .bg-${f}-${s}`, `${D} .${esc('hover:bg-' + f + '-' + s)}:hover`]);
  darkRules[sel.join(', ')] = { ...scale(SOLID, f), ...(f === 'slate' ? {} : scale(SOLID, 'slate')), ...inks('solid'), '--c-card': rgb('#FFFFFF') };
}
// The navigation and the sign-in panel (bg-navy-*) are dark in both modes and their content is made for a dark background: inside them
// the other colours use the SOLID scales, only the navy itself turns dark navy blue.
darkRules[['700', '800', '900', '950'].flatMap(s => [`${D} .bg-navy-${s}`, `${D} .${esc('hover:bg-navy-' + s)}:hover`]).join(', ')] = {
  ...Object.assign({}, ...Object.keys(SOLID).map(f => scale(SOLID, f))), ...inks('solid'), '--c-card': rgb('#FFFFFF')
};
// white surfaces become the dark card (the --c-card variable); white text stays white
const card = a => (a ? `rgb(var(--c-card) / ${a})` : 'rgb(var(--c-card))');
darkRules[[`${D} .bg-white`, `${D} .${esc('hover:bg-white')}:hover`, `${D} .${esc('focus:bg-white')}:focus`, `${D} .${esc('focus-within:bg-white')}:focus-within`].join(', ')] = { 'background-color': card() };
for (const a of ['50', '60', '70', '80', '90', '95']) darkRules[`${D} .${esc('bg-white/' + a)}`] = { 'background-color': card(`0.${a.replace(/0$/, '')}`) };
darkRules[[`${D} .border-white`, `${D} .divide-white > * + *`].join(', ')] = { 'border-color': card() };
darkRules[`${D} .ring-white`] = { '--tw-ring-color': card() };
darkRules[`${D} .ring-offset-white`] = { '--tw-ring-offset-color': card() };
// `theme-light`: a block that always shows Light Mode, such as the paper preview of an invoice or a quotation
darkRules[`${D} .theme-light`] = { ...vars(LIGHT), ...inks('light'), '--c-card': rgb('#FFFFFF'), '--c-nav-accent': rgb(NAV_ACCENT.light), 'color-scheme': 'light' };

const themePlugin = plugin(({ addBase }) => {
  addBase({
    ':root': { ...vars(LIGHT), ...inks('light'), '--c-card': rgb('#FFFFFF'), '--c-nav-accent': rgb(NAV_ACCENT.light), 'color-scheme': 'light' },
    [D]: { ...vars(DARK), ...inks('dark'), '--c-card': rgb(DARK_CARD), '--c-nav-accent': rgb(NAV_ACCENT.dark), 'color-scheme': 'dark' },
    ...darkRules
  });
});

const sans = ['Manrope', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'];

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // MetricCard builds `bg-<color>-50` from a prop at runtime.
  safelist: [{ pattern: /^bg-(slate|gray|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)-50$/ }],
  // the existing dark: classes (a few panels) follow the CRM's own switch, not the computer's setting
  darkMode: ['selector', 'html[data-theme="dark"]'],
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
        sm: '0 1px 2px rgba(28, 23, 18, 0.04)',
        DEFAULT: '0 1px 3px rgba(28, 23, 18, 0.06)',
        md: '0 4px 12px rgba(28, 23, 18, 0.06)',
        lg: '0 8px 24px rgba(28, 23, 18, 0.08)',
        xl: '0 12px 32px rgba(28, 23, 18, 0.10)',
        '2xl': '0 20px 48px rgba(28, 23, 18, 0.14)'
      }
    }
  },
  plugins: [themePlugin]
};
