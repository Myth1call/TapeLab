/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['IBM Plex Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        ink: {
          950: '#000000',
          900: '#0a0a0a',
          850: '#111111',
          800: '#1a1a1a',
          700: '#2b2b2b',
        },
        tape: '#ffffff',
        mist: '#8e8e93',
        buy: '#31bd65',
        sell: '#eb4b6d',
      },
      boxShadow: {
        panel: 'none',
      },
    },
  },
  plugins: [],
}
