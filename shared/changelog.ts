// =============================================================================
// Application Changelog & Show-Once Release Notice Registry
// =============================================================================

export type ChangelogItemKind = 'new' | 'improved' | 'fix' | 'security';

export interface ChangelogItem {
  kind: ChangelogItemKind;
  text: string;
  detail?: string;
}

export interface ChangelogEntry {
  id: string;
  version: string;
  date: string; // ISO YYYY-MM-DD
  title: string;
  summary: string;
  items: ChangelogItem[];
}

/**
 * Ordered strictly newest-first. Always keep `LATEST_UPDATE_ID` derived from
 * `APP_CHANGELOG[0].id` so the show-once update notice tracks the latest release.
 */
export const APP_CHANGELOG: ChangelogEntry[] = [
  {
    id: '2026-12-26-sync-security-release',
    version: '2.1.0',
    date: '2026-12-26',
    title: 'Cross-Device Sync, Key Security & Update Notice',
    summary:
      'Sync workspace files across signed-in devices with snapshot-backed merges, hardened API key handling, Gemini 4 model updates, and a show-once changelog notice.',
    items: [
      {
        kind: 'security',
        text: 'Rotating API key protection and zero-cloud-key sync',
        detail:
          'API keys remain strictly local or server-side and are never written to Firestore during cross-device sync.',
      },
      {
        kind: 'new',
        text: 'Cross-device Firestore sync with merge and unmerge snapshots',
        detail:
          'Sync files across devices with a one-time merge prompt, conflict-safe renaming, automatic pre-merge backup snapshots, and one-click rollback.',
      },
      {
        kind: 'new',
        text: 'Show-once What\'s New update notice',
        detail:
          'Highlights major releases once per device and links directly to the full changelog in Settings.',
      },
      {
        kind: 'new',
        text: 'Firebase Auth sign-in gate',
        detail:
          'Supports Email/Password, password reset, and Google sign-in on web with persistent local sessions.',
      },
      {
        kind: 'new',
        text: 'Zero-token File Upload Card and local OCR importer',
        detail:
          'Extracts code from PDFs, Word (.docx) documents, and images locally before attaching context to the AI assistant.',
      },
      {
        kind: 'improved',
        text: 'Fast Gemini 3.5 / 3.8 defaults, Gemini 4 lineup, and 30-second API key guide',
        detail:
          'Restores sub-second Gemini 3.5 Flash-Lite and 3.8 Flash alongside Gemini 4 (with Carbon/Neon pay-as-you-go notices, minimal thinking latency, and 5s failover), plus a step-by-step free Google AI Studio API key guide.',
      },
      {
        kind: 'improved',
        text: 'Android-only APK cleanup and hardened build workflow',
        detail:
          'Removes unused standalone iOS Capacitor wrapper files (iPhone/iPad uses the hosted Safari web app) and tightens Android APK CI builds.',
      },
      {
        kind: 'fix',
        text: 'GDB stopWaiter race condition resolved',
        detail:
          'Fixes debugger session teardown synchronization so stopping or restarting step debugging does not hang on stale waiters.',
      },
    ],
  },
  {
    id: '2026-12-20-workbench-hardening',
    version: '2.0.11',
    date: '2026-12-20',
    title: 'Mobile Stdin Ergonomics, Tab Scrolling & Runner Hardening',
    summary:
      'Refined touch ergonomics across phone and tablet viewports alongside compiler, sandbox, and editor usability fixes.',
    items: [
      {
        kind: 'improved',
        text: 'Touch-friendly interactive stdin on tablet and mobile viewports',
        detail:
          'Stacks the live stdin input full-width with 44px hit targets, 16px input text to avoid auto-zoom, and a quick batch stdin button.',
      },
      {
        kind: 'improved',
        text: 'Horizontal mouse-wheel scrolling and auto-reveal for tabs',
        detail:
          'Translates vertical wheel scroll across editor tabs and automatically keeps active editor and dock tabs visible.',
      },
      {
        kind: 'fix',
        text: 'Unclipped Monaco hovers, Alt+F8 peek, and stricter TypeScript checks',
        detail:
          'Enabled unused local/parameter checks, added Biome linting to CI, and stabilized workspace persistence hooks.',
      },
    ],
  },
];

export const LATEST_UPDATE_ID: string = APP_CHANGELOG[0].id;
