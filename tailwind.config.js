/**
 * The shared design language of every dashboard (the Department Head design handoff):
 *  - cool slate neutrals, a deep navy navigation, an electric-blue primary with tinted active states and a subtle cyan accent,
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
        control: { light: '#F4F6FA', card: '#FFFFFF', cardHover: '#EDF0F5', border: '#E2E7EF' },
        // cool neutrals: page #F4F6FA, hairline borders #E2E7EF, muted text #637087, ink #111A2E (charcoal with a navy cast)
        slate: {
          50: '#F4F6FA',
          100: '#EDF0F5',
          200: '#E2E7EF',
          300: '#CCD4E0',
          400: '#94A0B5',
          500: '#637087',
          600: '#4A566C',
          700: '#343F53',
          800: '#1F293B',
          900: '#111A2E',
          950: '#0A1226'
        },
        // primary actions: electric blue #2556F0, tinted active #EEF3FF with #1B43C6 text, chart tint #BFD0FF
        blue: {
          50: '#EEF3FF',
          100: '#DDE7FF',
          200: '#BFD0FF',
          300: '#93AEFF',
          400: '#5F86FF',
          500: '#3D6BFF',
          600: '#2556F0',
          700: '#1B43C6',
          800: '#18379C',
          900: '#172F7A'
        },
        // indigo shares the primary scale so older screens that used it match the rest
        indigo: {
          50: '#EEF3FF',
          100: '#DDE7FF',
          200: '#BFD0FF',
          300: '#93AEFF',
          400: '#5F86FF',
          500: '#3D6BFF',
          600: '#2556F0',
          700: '#1B43C6',
          800: '#18379C',
          900: '#172F7A'
        },
        // the brand's deep navy: the navigation panel, the sign-in panel and the avatar
        navy: {
          50: '#EEF2F9',
          100: '#D9E1F0',
          200: '#B3C1DD',
          300: '#8A9BC2',
          400: '#6578A6',
          500: '#465A8A',
          600: '#2E4270',
          700: '#1A2D5A',
          800: '#102147',
          900: '#0B1836',
          950: '#071027'
        },
        // a subtle cyan accent (the active marker in the navigation, small highlights)
        cyan: {
          50: '#E7FAFD',
          100: '#C9F2FA',
          200: '#9AE6F4',
          300: '#5FD5EC',
          400: '#22C3E0',
          500: '#0AA9C9',
          600: '#0789A6',
          700: '#0A6E86',
          800: '#0E5A6D',
          900: '#104A5A'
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
        sm: '0 1px 2px rgba(15, 26, 51, 0.04)',
        DEFAULT: '0 1px 3px rgba(15, 26, 51, 0.06)',
        md: '0 4px 12px rgba(15, 26, 51, 0.06)',
        lg: '0 8px 24px rgba(15, 26, 51, 0.08)',
        xl: '0 12px 32px rgba(15, 26, 51, 0.10)',
        '2xl': '0 20px 48px rgba(15, 26, 51, 0.14)'
      }
    }
  }
};
