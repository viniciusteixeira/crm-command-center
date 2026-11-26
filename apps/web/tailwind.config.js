/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0b0e11',
        panel: '#14181d',
        'panel-2': '#1a1f26',
        border: '#232a33',
        muted: '#8b95a3',
        soft: '#cdd5df',
        ink: '#e6eaf0',
        brand: { DEFAULT: '#16a34a', 600: '#15803d' },
        good: '#22c55e',
        bad: '#ef4444',
        warn: '#f59e0b',
        info: '#3b82f6',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(255,255,255,0.02), 0 2px 12px rgba(0,0,0,0.3)',
      },
    },
  },
  plugins: [],
};
