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
          subtle: 'var(--accent-subtle)',
        },
        status: {
          success: 'var(--status-success)',
          warning: 'var(--status-warning)',
          error: 'var(--status-error)',
          info: 'var(--status-info)',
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
        sans: ['Geist', 'Geist Sans', 'Inter', 'Noto Sans Khmer', 'system-ui', 'sans-serif'],
        serif: ['Newsreader', 'Noto Serif Khmer', 'Georgia', 'serif'],
        mono: ['Geist Mono', 'IBM Plex Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        micro: ['0.75rem', { lineHeight: '1.35' }],
        xs: ['0.75rem', { lineHeight: '1.35' }],
        sm: ['0.8125rem', { lineHeight: '1.45' }],
        'prose-ai': ['0.84375rem', { lineHeight: '1.58' }],
        base: ['0.875rem', { lineHeight: '1.5' }],
        title: ['1.125rem', { lineHeight: '1.3', letterSpacing: '-0.02em' }],
      },
      borderRadius: {
        'ds-xs': 'var(--radius-xs)',
        'ds-sm': 'var(--radius-sm)',
        'ds-md': 'var(--radius-md)',
        'ds-lg': 'var(--radius-lg)',
      },
      boxShadow: {
        inset: 'var(--inset-highlight)',
        overlay: 'var(--shadow-overlay)',
        'ds-sm': 'var(--shadow-sm)',
        'ds-lg': 'var(--shadow-lg)',
      },
      transitionTimingFunction: {
        instrument: 'var(--ease-standard)',
      },
      transitionDuration: {
        fast: 'var(--motion-fast)',
        base: 'var(--motion-base)',
      },
    },
  },
  plugins: [],
};
