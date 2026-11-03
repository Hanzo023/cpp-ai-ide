/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#060910',
          900: '#090d16',
          850: '#0d131f',
          800: '#111726',
          750: '#161e31',
          700: '#1e293b',
        },
        ide: {
          bg: '#090d16',
          surface: '#111726',
          header: '#0d131f',
          border: 'rgba(255, 255, 255, 0.07)',
          borderHover: 'rgba(255, 255, 255, 0.15)',
          accent: '#58a6ff',
          accentGlow: 'rgba(88, 166, 255, 0.25)',
          purple: '#a371f7',
          purpleGlow: 'rgba(163, 113, 247, 0.25)',
          hover: '#161e31',
          success: '#3fb950',
          warning: '#d29922',
          danger: '#f85149',
          text: '#c9d1d9',
          muted: '#8b949e',
        },
      },
      fontFamily: {
        mono: ['Fira Code', 'JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace'],
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 20px -3px rgba(88, 166, 255, 0.15)',
        glowPurple: '0 0 20px -3px rgba(163, 113, 247, 0.2)',
        glass: '0 8px 32px 0 rgba(0, 0, 0, 0.37)',
      },
    },
  },
  plugins: [],
};
