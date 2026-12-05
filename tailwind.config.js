/**
 * The shared design language of every dashboard (the Department Head design handoff):
 *  - sage neutrals, a deep bottle-green navigation, an emerald primary with mint active states and a pistachio accent (Shades of Green),
 *  - 14px cards / 10px controls, borders instead of heavy shadows, Manrope everywhere.
 * Dashboards use these tokens through the normal Tailwind classes (slate-*, blue-*, rounded-*, shadow-*),
 * so changing them here restyles all of them together without touching their content.
 * The client dashboard (.cd) has its own scoped stylesheet and is unaffected by the colour overrides.
 *
 * @type {import('tailwindcss').Config}
 */
const sans = ['Manrope', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'];

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // MetricCard builds `bg-<color>-50` from a prop at runtime.
  safelist: [{ pattern: /^bg-(slate|gray|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)-50$/ }],
  theme: {
    extend: {
      fontFamily: {
        sans,
        heading: sans,
        serif: sans,
        mono: ['JetBrains Mono', 'monospace']
      },
      colors: {
        control: { light: '#F5F7F3', card: '#FFFFFF', cardHover: '#EDF1EB', border: '#DFE6DC' },
        // sage and eucalyptus neutrals: page #F5F7F3, hairline borders #DFE6DC, muted text #5F6E5E (fern), ink #151F17 (jungle)
        slate: {
          50: '#F5F7F3',
          100: '#EDF1EB',
          200: '#DFE6DC',
          300: '#C5D3BC',
          400: '#8F9E8D',
          500: '#5F6E5E',
          600: '#4A5849',
          700: '#364236',
          800: '#222C22',
          900: '#151F17',
          950: '#0D140E'
        },
        // primary actions: emerald #3C7A4E (deepened from #4E8A5E so white text stays readable), Kelly #2F633A for hover / text on tints,
        // mint #DFF0E2 and #EEF6EE for selected states and tints
        blue: {
          50: '#EEF6EE',
          100: '#DFF0E2',
          200: '#C6DFC9',
          300: '#A3C9A9',
          400: '#74A982',
          500: '#4E8A5E',
          600: '#3C7A4E',
          700: '#2F633A',
          800: '#2A4B30',
          900: '#213B27'
        },
        // indigo shares the primary scale so older screens that used it match the rest
        indigo: {
          50: '#EEF6EE',
          100: '#DFF0E2',
          200: '#C6DFC9',
          300: '#A3C9A9',
          400: '#74A982',
          500: '#4E8A5E',
          600: '#3C7A4E',
          700: '#2F633A',
          800: '#2A4B30',
          900: '#213B27'
        },
        // the deep greens of the navigation (the class name stays "navy"): bottle #15291F panel, hunter #344B38, pine and jungle
        navy: {
          50: '#EEF3EE',
          100: '#D9E4DA',
          200: '#B5C7B7',
          300: '#8FA691',
          400: '#6F8771',
          500: '#4F6852',
          600: '#344B38',
          700: '#22392A',
          800: '#1B3024',
          900: '#15291F',
          950: '#0F1A12'
        },
        // the light accent (the "cyan" classes): pistachio #C3DDA2 and apple #A8C882 for the active marker and highlights, grass and meadow below
        cyan: {
          50: '#F3F8EA',
          100: '#E5F0D3',
          200: '#D7E0B2',
          300: '#C3DDA2',
          400: '#A8C882',
          500: '#7EA05A',
          600: '#5E8549',
          700: '#4A6B3A',
          800: '#3B5530',
          900: '#2E4226'
        },
        // olive #5D6B36 and moss #4F5D30 for supporting accents (the "teal" classes)
        teal: {
          50: '#F2F4E8',
          100: '#E3E8CC',
          200: '#C9D2A1',
          300: '#A8B577',
          400: '#879753',
          500: '#6E7D40',
          600: '#5D6B36',
          700: '#4F5D30',
          800: '#404B28',
          900: '#333C21'
        },
        // semantic status colours (tint + ink), shared by every badge, banner and metric:
        // a professional green, a soft amber and a muted red
        emerald: { 50: '#E9F7F0', 100: '#D2EFE0', 700: '#15683F', 800: '#105131' },
        green: { 50: '#E9F7F0', 100: '#D2EFE0', 700: '#15683F', 800: '#105131' },
        amber: { 50: '#FFF5E6', 100: '#FDE7C4', 700: '#93500A', 800: '#733E07' },
        orange: { 50: '#FFF5E6', 100: '#FDE7C4', 700: '#93500A', 800: '#733E07' },
        rose: { 50: '#FDEEEE', 100: '#F9DADA', 500: '#DC4A50', 600: '#C23B41', 700: '#A02A2F', 800: '#7F2025' },
        red: { 50: '#FDEEEE', 100: '#F9DADA', 500: '#DC4A50', 600: '#C23B41', 700: '#A02A2F', 800: '#7F2025' }
      },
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
  }
};
