/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: 'var(--obsidian-950)',
          900: 'var(--obsidian-900)',
          850: 'var(--obsidian-850)',
          800: 'var(--obsidian-800)',
          750: 'var(--obsidian-750)',
          700: 'var(--obsidian-700)',
        },
        ide: {
          bg: 'var(--ide-bg)',
          surface: 'var(--ide-surface)',
          header: 'var(--ide-header)',
          border: 'var(--ide-border)',
          borderHover: 'var(--ide-border-hover)',
          accent: '#58a6ff',
          accentGlow: 'rgba(88, 166, 255, 0.25)',
          purple: '#a371f7',
          purpleGlow: 'rgba(163, 113, 247, 0.25)',
          hover: 'var(--ide-hover)',
          success: '#3fb950',
          warning: '#d29922',
          danger: '#f85149',
          text: 'var(--ide-text)',
          muted: 'var(--ide-muted)',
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
