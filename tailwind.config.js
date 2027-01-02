/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        shell: 'var(--bg-shell)',
        editor: 'var(--bg-editor)',
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        hover: 'var(--bg-hover)',
        'active-row': 'var(--bg-active-row)',
        subtle: 'var(--border-subtle)',
        strong: 'var(--border-strong)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-muted)',
        accent: {
          DEFAULT: 'var(--accent)',
          fg: 'var(--accent-fg)',
        },
        status: {
          success: 'var(--status-success)',
          warning: 'var(--status-warning)',
          error: 'var(--status-error)',
        },
        diag: {
          foreign: 'var(--diag-foreign)',
          'foreign-bg': 'var(--diag-foreign-bg)',
        },
        diff: {
          add: 'var(--diff-add-bg)',
          del: 'var(--diff-del-bg)',
        },
      },
      fontFamily: {
        sans: ['Geist Sans', 'Noto Sans Khmer', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        serif: ['Newsreader', 'Noto Serif Khmer', 'Georgia', 'serif'],
        mono: ['Geist Mono', 'Noto Sans Khmer', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.45' }],
        sm: ['0.90625rem', { lineHeight: '1.5' }],
        base: ['1rem', { lineHeight: '1.55' }],
      },
      boxShadow: {
        overlay: 'var(--shadow-overlay)',
        'ds-sm': 'var(--shadow-sm)',
        'ds-lg': 'var(--shadow-lg)',
      },
    },
  },
  plugins: [],
};
