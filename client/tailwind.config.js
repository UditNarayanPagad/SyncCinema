/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}', '../shared/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cinema: {
          bg: '#09090B',
          surface: '#111114',
          card: '#18181B',
          elevated: '#222227',
          border: 'rgba(255, 255, 255, 0.08)',
          accent: '#8B5CF6',
          'accent-hover': '#7C3AED',
          pink: '#EC4899',
          'pink-hover': '#DB2777',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        cinema: '0 24px 64px -16px rgba(0, 0, 0, 0.75)',
        glass: '0 8px 32px rgba(0, 0, 0, 0.45)',
      },
    },
  },
  plugins: [],
};
