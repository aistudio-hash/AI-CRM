/**
 * The shared design language of every dashboard (the Department Head design handoff):
 *  - sage neutrals, a deep bottle-green navigation, an emerald primary with mint active states and a pistachio accent (Shades of Green),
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
 * classes. LIGHT is the green palette exactly as before; DARK is written out for the brand scales and worked out for the others.
 */
const LIGHT = {
  // sage and eucalyptus neutrals: page #F5F7F3, hairline borders #DFE6DC, muted text #5F6E5E (fern), ink #151F17 (jungle)
  slate: { 50: '#F5F7F3', 100: '#EDF1EB', 200: '#DFE6DC', 300: '#C5D3BC', 400: '#8F9E8D', 500: '#5F6E5E', 600: '#4A5849', 700: '#364236', 800: '#222C22', 900: '#151F17', 950: '#0D140E' },
  // primary actions: emerald #3C7A4E (deepened from #4E8A5E so white text stays readable), Kelly #2F633A for hover / text on tints,
  // mint #DFF0E2 and #EEF6EE for selected states and tints (blue and indigo share it)
  blue: { 50: '#EEF6EE', 100: '#DFF0E2', 200: '#C6DFC9', 300: '#A3C9A9', 400: '#74A982', 500: '#4E8A5E', 600: '#3C7A4E', 700: '#2F633A', 800: '#2A4B30', 900: '#213B27', 950: '#162A1B' },
  // the deep greens of the navigation (the class name stays "navy"): bottle #15291F panel, hunter #344B38, pine and jungle
  navy: { 50: '#EEF3EE', 100: '#D9E4DA', 200: '#B5C7B7', 300: '#8FA691', 400: '#6F8771', 500: '#4F6852', 600: '#344B38', 700: '#22392A', 800: '#1B3024', 900: '#15291F', 950: '#0F1A12' },
  // the light accent (the "cyan" classes): pistachio #C3DDA2 and apple #A8C882 for the active marker and highlights, grass and meadow below
  cyan: { 50: '#F3F8EA', 100: '#E5F0D3', 200: '#D7E0B2', 300: '#C3DDA2', 400: '#A8C882', 500: '#7EA05A', 600: '#5E8549', 700: '#4A6B3A', 800: '#3B5530', 900: '#2E4226', 950: '#1F2D1A' },
  // olive #5D6B36 and moss #4F5D30 for supporting accents (the "teal" classes)
  teal: { 50: '#F2F4E8', 100: '#E3E8CC', 200: '#C9D2A1', 300: '#A8B577', 400: '#879753', 500: '#6E7D40', 600: '#5D6B36', 700: '#4F5D30', 800: '#404B28', 900: '#333C21', 950: '#232A16' },
  // semantic status colours (tint + ink): a professional green, a soft amber and a muted red; the other shades are Tailwind's
  emerald: { ...defaultColors.emerald, 50: '#E9F7F0', 100: '#D2EFE0', 700: '#15683F', 800: '#105131' },
  green: { ...defaultColors.green, 50: '#E9F7F0', 100: '#D2EFE0', 700: '#15683F', 800: '#105131' },
  amber: { ...defaultColors.amber, 50: '#FFF5E6', 100: '#FDE7C4', 700: '#93500A', 800: '#733E07' },
  orange: { ...defaultColors.orange, 50: '#FFF5E6', 100: '#FDE7C4', 700: '#93500A', 800: '#733E07' },
  rose: { ...defaultColors.rose, 50: '#FDEEEE', 100: '#F9DADA', 500: '#DC4A50', 600: '#C23B41', 700: '#A02A2F', 800: '#7F2025' },
  red: { ...defaultColors.red, 50: '#FDEEEE', 100: '#F9DADA', 500: '#DC4A50', 600: '#C23B41', 700: '#A02A2F', 800: '#7F2025' }
};
LIGHT.indigo = LIGHT.blue;
for (const f of ['yellow', 'lime', 'sky', 'violet', 'purple', 'fuchsia', 'pink', 'gray']) LIGHT[f] = defaultColors[f];

const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
// Dark Mode surfaces: the page (very dark green / charcoal) and the cards and panels (dark forest green)
const DARK_PAGE = '#0B120E';
const DARK_CARD = '#131D17';
const hex = h => h.replace('#', '').match(/../g).map(x => parseInt(x, 16));
const rgb = h => hex(h).join(' ');
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v * t + hex(b)[i] * (1 - t)).toString(16).padStart(2, '0')).join('');

const DARK = {
  // inverted sage neutrals: slate-50 is the page, slate-200 the subtle borders, slate-500 the grey-green secondary text, slate-900 off-white text
  slate: { 50: DARK_PAGE, 100: '#18231C', 200: '#26352C', 300: '#34463A', 400: '#6C7F71', 500: '#9AAB9E', 600: '#B3C1B6', 700: '#C9D4CB', 800: '#DDE5DE', 900: '#EEF3EE', 950: '#F7FAF6' },
  // emerald buttons keep their colour; tints become dark green and the ink on them soft mint
  blue: { 50: '#132A1C', 100: '#183424', 200: '#21452F', 300: '#336648', 400: '#7CC892', 500: '#5FB07A', 600: '#3C7A4E', 700: '#A9DDB6', 800: '#C9EBD1', 900: '#E2F4E6', 950: '#F1FAF2' },
  // the navigation is deep jungle green in Dark Mode
  navy: { ...LIGHT.navy, 900: '#0E1A12', 950: '#08110B' }
};
DARK.indigo = DARK.blue;
// every other scale: tints become dark washes of the colour, inks become its light shades, solid colours stay
for (const f of Object.keys(LIGHT)) {
  if (DARK[f]) continue;
  const c = LIGHT[f];
  DARK[f] = {
    50: mix(c[500], DARK_PAGE, 0.14), 100: mix(c[500], DARK_PAGE, 0.22), 200: mix(c[500], DARK_PAGE, 0.34), 300: mix(c[400], DARK_PAGE, 0.6),
    400: c[400], 500: c[500], 600: c[600], 700: c[300], 800: c[200], 900: c[100], 950: c[50]
  };
}

const themeColors = { control: { light: 'rgb(var(--c-slate-50) / <alpha-value>)', card: 'rgb(var(--c-card) / <alpha-value>)', cardHover: 'rgb(var(--c-slate-100) / <alpha-value>)', border: 'rgb(var(--c-slate-200) / <alpha-value>)' } };
for (const f of Object.keys(LIGHT)) themeColors[f] = Object.fromEntries(SHADES.map(s => [s, `rgb(var(--c-${f}-${s}) / <alpha-value>)`]));

const vars = palette => Object.fromEntries(Object.entries(palette).flatMap(([f, scale]) => SHADES.map(s => [`--c-${f}-${s}`, rgb(scale[s])])));
const D = 'html[data-theme="dark"]';
const esc = c => c.replace(/:/g, '\\:').replace(/\//g, '\\/');
const darkRules = {};
const INKED = Object.keys(LIGHT).filter(f => f !== 'slate' && f !== 'navy');
// coloured text (a link, an icon, a figure) reads "ink" variables: in Dark Mode text-*-500/600 are lifted to the 400 shade so they read on
// the dark cards, while bg-*-500/600 keep their colour
const inks = mode => Object.fromEntries(INKED.flatMap(f => ['500', '600'].map(s => [`--c-${f}-ink${s}`, rgb(mode === 'dark' ? DARK[f][400] : LIGHT[f][s])])));
for (const f of INKED) for (const s of ['500', '600']) darkRules[`${D} .text-${f}-${s}`] = { color: `rgb(var(--c-${f}-ink${s}))` };
// A solid fill (a primary button, a dark tooltip or header, a coloured banner) keeps the light-mode scale of its colour for itself and
// everything inside it: it looks as it does in Light Mode, and its light text (text-slate-100 on bg-slate-900, text-blue-100 on
// bg-blue-600) stays light instead of turning into the dark tint.
const lightScale = f => Object.fromEntries(SHADES.map(s => [`--c-${f}-${s}`, rgb(LIGHT[f][s])]));
for (const f of Object.keys(LIGHT)) {
  if (f === 'navy') continue;
  const solid = f === 'slate' ? ['700', '800', '900', '950'] : ['500', '600', '700', '800', '900', '950'];
  const sel = solid.flatMap(s => [`${D} .bg-${f}-${s}`, `${D} .${esc('hover:bg-' + f + '-' + s)}:hover`]);
  darkRules[sel.join(', ')] = { ...lightScale(f), ...(f === 'slate' ? {} : lightScale('slate')), ...inks('light'), '--c-card': rgb('#FFFFFF') };
}
// The navigation and the sign-in panel (bg-navy-*) are dark in both modes and their content is already made for a dark background:
// inside them every other colour keeps its Light Mode value, only the navy itself turns deep jungle green.
const { navy: _navy, ...notNavy } = LIGHT;
darkRules[['700', '800', '900', '950'].flatMap(s => [`${D} .bg-navy-${s}`, `${D} .${esc('hover:bg-navy-' + s)}:hover`]).join(', ')] = {
  ...vars(notNavy), ...inks('light'), '--c-card': rgb('#FFFFFF')
};
// white surfaces become the dark forest-green card (the --c-card variable); white text stays white
const card = a => (a ? `rgb(var(--c-card) / ${a})` : 'rgb(var(--c-card))');
darkRules[[`${D} .bg-white`, `${D} .${esc('hover:bg-white')}:hover`, `${D} .${esc('focus:bg-white')}:focus`, `${D} .${esc('focus-within:bg-white')}:focus-within`].join(', ')] = { 'background-color': card() };
for (const a of ['50', '60', '70', '80', '90', '95']) darkRules[`${D} .${esc('bg-white/' + a)}`] = { 'background-color': card(`0.${a.replace(/0$/, '')}`) };
darkRules[[`${D} .border-white`, `${D} .divide-white > * + *`].join(', ')] = { 'border-color': card() };
darkRules[`${D} .ring-white`] = { '--tw-ring-color': card() };
darkRules[`${D} .ring-offset-white`] = { '--tw-ring-offset-color': card() };
// `theme-light`: a block that always shows Light Mode, such as the paper preview of an invoice or a quotation
darkRules[`${D} .theme-light`] = { ...vars(LIGHT), ...inks('light'), '--c-card': rgb('#FFFFFF'), 'color-scheme': 'light' };

const themePlugin = plugin(({ addBase }) => {
  addBase({
    ':root': { ...vars(LIGHT), ...inks('light'), '--c-card': rgb('#FFFFFF'), 'color-scheme': 'light' },
    [D]: { ...vars(DARK), ...inks('dark'), '--c-card': rgb(DARK_CARD), 'color-scheme': 'dark' },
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
        sm: '0 1px 2px rgba(21, 41, 31, 0.04)',
        DEFAULT: '0 1px 3px rgba(21, 41, 31, 0.06)',
        md: '0 4px 12px rgba(21, 41, 31, 0.06)',
        lg: '0 8px 24px rgba(21, 41, 31, 0.08)',
        xl: '0 12px 32px rgba(21, 41, 31, 0.10)',
        '2xl': '0 20px 48px rgba(21, 41, 31, 0.14)'
      }
    }
  },
  plugins: [themePlugin]
};
