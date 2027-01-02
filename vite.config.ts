import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function loadGitChangelogForBuild(): unknown[] {
  // Keep unit tests deterministic and verify the undefined-global fallback in Node/Vitest
  if (process.env.VITEST) return [];
  const changelogFile = process.env.GIT_CHANGELOG_FILE?.trim();
  const scriptPath = path.resolve(__dirname, './scripts/generate-changelog.mjs');
  // Docker builds pass GIT_CHANGELOG_FILE (pre-fetched via --fetch-github) and exclude .git.
  if (!fs.existsSync(scriptPath)) {
    if (!changelogFile || !fs.existsSync(changelogFile)) return [];
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(changelogFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  try {
    const raw = execFileSync(process.execPath, [scriptPath, '--json'], {
      cwd: __dirname,
      env: process.env,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default defineConfig(({ mode }) => ({
  base: '/',
  plugins: [react()],
  define: {
    __GIT_CHANGELOG_UPDATES__: JSON.stringify(loadGitChangelogForBuild()),
    __ENABLE_ANNOUNCEMENTS__: JSON.stringify(
      mode !== 'android' && process.env.VITE_EXCLUDE_ANNOUNCEMENTS !== 'true'
    ),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './shared'),
    },
  },
  optimizeDeps: {
    include: ['sql.js'],
    // Keep pdfjs-dist and tesseract.js lazy so workers/models aren't pulled into initial bundles
    exclude: ['pdfjs-dist', 'tesseract.js'],
  },
  worker: {
    format: 'es',
  },
  assetsInclude: ['**/*.wasm'],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const normalized = id.replace(/\\/g, '/');
          if (
            (normalized.includes('/node_modules/monaco-editor/') &&
              !normalized.includes('/basic-languages/') &&
              !normalized.includes('/esm/vs/language/')) ||
            normalized.includes('/node_modules/@monaco-editor/react/')
          ) {
            return 'monaco-core';
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (normalized.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          if (
            normalized.includes('/node_modules/firebase/') ||
            normalized.includes('/node_modules/@firebase/')
          ) {
            return 'vendor-firebase';
          }
          if (
            normalized.includes('/node_modules/jspdf/') ||
            normalized.includes('/node_modules/html2canvas/') ||
            normalized.includes('/node_modules/canvg/')
          ) {
            return 'export-pdf';
          }
          if (normalized.includes('/node_modules/docx/')) {
            return 'export-docx';
          }
          if (normalized.includes('/node_modules/jszip/')) {
            return 'export-zip';
          }
          if (normalized.includes('/node_modules/pdfjs-dist/')) {
            return 'pdf-reader';
          }
          return undefined;
        },
      },
    },
  },
}));
