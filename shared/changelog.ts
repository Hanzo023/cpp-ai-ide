// =============================================================================
// Application Changelog & Show-Once Release Notice Registry
// =============================================================================

export type ChangelogItemKind = 'new' | 'improved' | 'fix' | 'security';

export interface ChangelogItem {
  kind: ChangelogItemKind;
  text: string;
  detail?: string;
  /** Promote this item into the visual Spotlight Highlights grid. */
  highlight?: boolean;
  /** Group this item into the collapsible "Under the hood & security" drawer. */
  technical?: boolean;
}

export interface ChangelogEntry {
  id: string;
  version: string;
  date: string; // ISO YYYY-MM-DD
  title: string;
  summary: string;
  items: ChangelogItem[];
}

export const CHANGELOG_KIND_LABELS: Record<ChangelogItemKind, string> = {
  new: 'Big Update',
  improved: 'Improvement',
  fix: 'Bug Fix',
  security: 'Security',
};

declare const __GIT_CHANGELOG_UPDATES__: ChangelogEntry[] | undefined;

/**
 * Hand-curated milestone releases, ordered strictly newest-first.
 */
export const CURATED_CHANGELOG: ChangelogEntry[] = [
  {
    id: '2027-01-02-v3-4-5-research-lab-free-gemini-storage',
    version: '3.4.5',
    date: '2027-01-02',
    title: 'Research Lab, Free Gemini 3.5–4 Models & Storage Dashboard',
    summary:
      'Introduced the new Research Lab with PDF/image pan & zoom reader, simplified AI to free Gemini models with adaptive thinking, added full session restore, an Auto-Sync toggle, and a Settings → Storage dashboard.',
    items: [
      {
        kind: 'new',
        highlight: true,
        text: 'Research Lab & PDF/Image Pan & Zoom Reader',
        detail:
          'Organize PDFs, slides, notes, and images into folders, inspect pages with smooth pan & zoom tools, and ask Gemini grounded questions directly against your documents.',
      },
      {
        kind: 'new',
        highlight: true,
        text: 'Free Gemini 3.5, 3.8 & Gemini 4 (Helium & Hydrogen) with Auto Thinking',
        detail:
          'Removed bring-your-own-key setup and admin locks so everyone can use Gemini immediately with thinking depth that adapts automatically to each prompt.',
      },
      {
        kind: 'new',
        highlight: true,
        text: 'Full session persistence & Auto-Sync toggle',
        detail:
          'Reloading returns you right to your active Studio code file, Research Lab folder, or open document, and you can toggle Auto-Sync on or off anytime.',
      },
      {
        kind: 'new',
        highlight: true,
        text: 'Settings → Storage tab & 5 GB Local Document Vault',
        detail:
          'View privacy-safe live usage of the shared 10 GB cloud workspace alongside your separate 5 GB local browser vault, Persistent Storage protection, and manual local wipe.',
      },
      {
        kind: 'fix',
        text: 'AI rail header overlap & Studio Glass cleanup',
        detail:
          'Removed the idle watchdog status pill that overlapped the AI panel header and replaced remaining legacy Soft Glass labels.',
      },
    ],
  },
  {
    id: '2027-01-01-v3-4-0-forum-tests-updates-board',
    version: '3.4.0',
    date: '2027-01-01',
    title: 'Community Forum, Test Runner (Beta) & Instant Code Sharing',
    summary:
      'Discuss code with runnable snippets, test programs against multiple cases at once, share files with a single link, and browse updates more easily.',
    items: [
      {
        kind: 'new',
        highlight: true,
        text: 'Community Forum with runnable snippets',
        detail:
          'Ask questions, attach your active file in one click, and open any shared snippet straight into the editor.',
      },
      {
        kind: 'new',
        highlight: true,
        text: 'Multi-case Test Runner (Beta) & AI slash commands',
        detail:
          'Run multiple input/output tests with instant diffs, send failed cases to AI Auto-Fix, and trigger quick AI actions with / commands.',
      },
      {
        kind: 'new',
        highlight: true,
        text: 'Instant share links',
        detail:
          'Share any file with a single link (with optional program input)—stored right in the URL so anyone can open a copy without overwriting their workspace.',
      },
      {
        kind: 'improved',
        text: 'Auto-filled new files',
        detail:
          'New C++ files now start ready to run with #include <iostream>, using namespace std;, and int main(), with a 1-click toggle when you want a blank file.',
      },
      {
        kind: 'improved',
        text: 'Compiler speed & bug-checking controls',
        detail:
          'Choose optimization levels and turn on memory and crash checks right from Compiler Settings, with clickable error links.',
      },
      {
        kind: 'improved',
        text: 'Cleaner News & Updates board',
        detail:
          'Filter by category, search past releases, and jump straight to any version without digging through raw commit logs.',
      },
      {
        kind: 'fix',
        technical: true,
        text: 'Smoother AI Watchdog status indicator',
        detail:
          'Stopped the Watchdog pill from flickering between Checking and Clean on cursor movement or fast responses.',
      },
      {
        kind: 'improved',
        technical: true,
        text: 'Faster startup & offline support',
        detail:
          'Background caching and on-demand loading cut initial load time and keep the editor responsive even on flaky connections.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'Automatic weekly forum cleanup & stability limits',
        detail:
          'Old forum threads clear out weekly to keep storage fast, alongside rate limits and memory safety caps for reliable hosting.',
      },
    ],
  },
  {
    id: '2026-12-30-v3-3-8-web-security-hardening',
    version: '3.3.8',
    date: '2027-01-01',
    title: 'Free 10 GB Cloud Backups, Cleaner Settings & Stronger Security',
    summary:
      'Back up entire multi-file projects for free without a credit card, enjoy redesigned Settings and AI Vault controls, and stay protected with major under-the-hood sandbox hardening.',
    items: [
      {
        kind: 'new',
        highlight: true,
        text: 'Free 10 GB cloud workspace backups',
        detail:
          'Save and restore full multi-file workspaces in Settings -> Sync & Devices with private Backblaze B2 storage, automatic sensitive-file exclusion, and no credit card required.',
      },
      {
        kind: 'improved',
        highlight: true,
        text: 'Redesigned Settings, AI Vault & Announcements',
        detail:
          'Cleaner elevated cards, masked API key slots with 1-click copy/reveal, live announcement previews, and smoother dark/light and mobile layouts.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'Enforced HTTP security headers, strict CSP without unsafe-inline, and tightened CORS',
        detail:
          'Added server-enforced Content-Security-Policy, HSTS, X-Frame-Options, COOP/CORP, Referrer-Policy, and Permissions-Policy headers, extracted the inline theme bootstrap script, and removed localhost dev origins from production CORS.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'Hardened C++/GDB/polyglot execution sandbox and read-only production app tree',
        detail:
          'Locked /app/dist and /app/sandbox read-only in Docker, decoupled GDB/MI inferior stdin to block command injection, added preprocessor/assembler file-read guards, installed a strict SQLite authorizer, and hardened C#/Go/linter checks.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'Verified, non-disposable email gate, password safety notice, and per-account local isolation',
        detail:
          'Requires verified, valid email addresses to access the workspace, warns users never to enter their real email/Google account password, partitions IndexedDB & CryptoVault storage per user UID, and hardens Firestore Security Rules.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'SSRF redirect protection, WebSocket crash/rate guards, and DOCX/CSV import defenses',
        detail:
          'Blocks redirect SSRF and server API key forwarding on custom endpoints, isolates browser JS/TS execution in an opaque-origin sandbox, bounds DOCX decompression and AI attachments, and neutralizes CSV formula injection.',
      },
      {
        kind: 'fix',
        technical: true,
        text: 'Persistent live announcements across Render rebuilds',
        detail:
          'Added Backblaze B2 (S3-compatible), Firestore, and owner auto-restore persistence so active site announcements survive Render redeploys and container restarts with zero service account required.',
      },
    ],
  },
  {
    id: '2026-12-29-v3-3-7-security-settings-update',
    version: '3.3.7',
    date: '2026-12-29',
    title: 'Account & Sessions Tab, Login Alerts & Two-Way Device Sync',
    summary:
      'See every device signed into your account, get instant Gmail alerts for new sign-ins, and move workspaces cleanly between desktop and Android.',
    items: [
      {
        kind: 'new',
        highlight: true,
        text: 'Dedicated Account & Active Sessions tab',
        detail:
          'Manage your display name, sign-in alerts, and active devices in Settings, and sign out any other session in one click.',
      },
      {
        kind: 'improved',
        highlight: true,
        text: 'Two-way From -> To device backup & sync',
        detail:
          'Pick Source and Destination with a 1-click Swap button to push or pull files between Windows and Android with automatic safety backups.',
      },
      {
        kind: 'improved',
        text: 'Refreshed split-pane Settings layout',
        detail:
          'Left navigation rail on desktop, segmented mobile tabs, and a cleaner API Key Vault with zero horizontal clipping.',
      },
      {
        kind: 'security',
        technical: true,
        text: 'New-device Gmail login alerts with remote Log Out controls',
        detail:
          'When another device signs into your account, active devices show an instant security banner and the server emails a signed link to log the new device out remotely or mark it trusted.',
      },
    ],
  },
  {
    id: '2026-12-29-v3-3-3-hotfix-announcements',
    version: '3.3.3',
    date: '2026-12-29',
    title: 'Hotfix & Update Notice: Render-Only Live Announcements',
    summary:
      'Hotfix and update notice for the hosted Render web app introducing real-time owner-published top banners via SSE, server-side RS256 Google ID token verification, zero personal info in the browser bundle, and explicit exclusion from standalone Android APKs.',
    items: [
      {
        kind: 'new',
        text: 'Render-only live announcements with in-flow top banner display',
        detail:
          'Streams real-time status, maintenance, and update notices over Server-Sent Events into a clean in-flow top banner that never overlaps editor or toolbar controls.',
      },
      {
        kind: 'security',
        text: 'Server-side RS256 Firebase Google ID token verification',
        detail:
          'Verifies owner publishing and clearing actions exclusively on the server using Google x509 public keys, timing-safe owner checks, verified Google sign-in enforcement, and fail-closed defaults.',
      },
      {
        kind: 'security',
        text: 'Zero personal information leaked to the browser bundle or payloads',
        detail:
          'Broadcast payloads omit author email, UID, and photo fields, and server-side owner configuration is read only from runtime environment variables.',
      },
      {
        kind: 'improved',
        text: 'Standalone Android APK exclusion via build-time flag',
        detail:
          'Builds the Android APK with Vite android mode so live Render announcement polling, SSE streams, and UI controls are omitted from standalone mobile binaries.',
      },
      {
        kind: 'fix',
        text: 'Hotfix: resilient SSE connection caps and graceful cleanup',
        detail:
          'Adds per-IP and global SSE limits, dedicated stream connect throttling, automatic expiry timers, and clean shutdown disposal.',
      },
    ],
  },
  {
    id: '2026-12-27-v3-0-0-release',
    version: '3.0.0',
    date: '2026-12-27',
    title: 'V3 Soft Glass Workbench, Polyglot Checkers & GCC 16 Fix',
    summary:
      'Major UI and diagnostics release introducing V3 Soft Glass styling, Vesper Ice-Glass sign-in, Soft Slate light mode, Web Audio feedback, zero-setup polyglot checkers, and GCC 16.2.0 SARIF+PCH stability.',
    items: [
      {
        kind: 'new',
        text: 'V3 Soft Glass workbench and Vesper Ice-Glass sign-in',
        detail:
          'Refines toolbar, popover, dock, and authentication surfaces with opaque layered glass, crisp borders, and aligned grid badges.',
      },
      {
        kind: 'improved',
        text: 'Soft Slate light mode and optional Web Audio UI feedback',
        detail:
          'Rebalances contrast tokens across light surfaces and adds subtle synthesized audio cues.',
      },
      {
        kind: 'new',
        text: 'Zero-setup polyglot static diagnostics engine',
        detail:
          'Adds offline pseudocode analysis, Python AST checks, virtual TypeScript/Biome checking, HTML/SQLite validators, and Cppcheck/sanitizer capability probes.',
      },
      {
        kind: 'fix',
        text: 'GCC 16.2.0 SARIF + PCH silent abort and multi-TU parsing resolved',
        detail:
          'Fixes compiler abort behavior with precompiled headers and multi-translation-unit SARIF diagnostic extraction.',
      },
      {
        kind: 'improved',
        text: 'Node 24 Docker image and clean Render build logs',
        detail:
          'Upgrades container runtime to Node 24 LTS matching @firebase/* v13 and removes noisy npm audit/funding/cache warnings.',
      },
    ],
  },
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
    date: '2026-12-26',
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

function isValidEntry(entry: unknown): entry is ChangelogEntry {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Partial<ChangelogEntry>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.trim().length > 0 &&
    typeof candidate.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(candidate.date) &&
    typeof candidate.title === 'string' &&
    candidate.title.trim().length > 0 &&
    typeof candidate.summary === 'string' &&
    candidate.summary.trim().length > 0 &&
    Array.isArray(candidate.items) &&
    candidate.items.length > 0
  );
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function compareSemverDesc(a: string, b: string): number {
  const aMatch = SEMVER_RE.exec(a.trim());
  const bMatch = SEMVER_RE.exec(b.trim());
  if (!aMatch && !bMatch) return 0;
  if (!aMatch) return 1;
  if (!bMatch) return -1;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(bMatch[i]) - Number(aMatch[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Merges auto-generated git commit blocks with hand-curated releases:
 * deduplicated by `id`, suppresses raw git dumps for versions that already
 * have a hand-curated release entry, and sorts strictly newest-first by
 * ISO date then semver descending. New uncurated git pushes still precede
 * older releases and automatically advance `LATEST_UPDATE_ID`.
 */
export function buildMergedChangelog(
  gitEntries: readonly ChangelogEntry[],
  curatedEntries: readonly ChangelogEntry[] = CURATED_CHANGELOG
): ChangelogEntry[] {
  const seenIds = new Set<string>();
  const curatedVersions = new Set<string>();
  const combined: Array<{ entry: ChangelogEntry; index: number }> = [];

  for (const entry of curatedEntries) {
    if (!isValidEntry(entry)) continue;
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    if (typeof entry.version === 'string' && entry.version.trim().length > 0) {
      curatedVersions.add(entry.version.trim());
    }
    combined.push({ entry, index: combined.length });
  }

  for (const entry of gitEntries) {
    if (!isValidEntry(entry)) continue;
    if (seenIds.has(entry.id)) continue;
    if (curatedVersions.has(entry.version.trim())) continue;
    seenIds.add(entry.id);
    combined.push({ entry, index: combined.length });
  }

  combined.sort((a, b) => {
    const dateDiff = b.entry.date.localeCompare(a.entry.date);
    if (dateDiff !== 0) return dateDiff;
    const versionDiff = compareSemverDesc(a.entry.version, b.entry.version);
    if (versionDiff !== 0) return versionDiff;
    return a.index - b.index;
  });

  return combined.map((item) => item.entry);
}

function readInjectedGitChangelog(): ChangelogEntry[] {
  try {
    if (
      typeof __GIT_CHANGELOG_UPDATES__ !== 'undefined' &&
      Array.isArray(__GIT_CHANGELOG_UPDATES__)
    ) {
      return __GIT_CHANGELOG_UPDATES__;
    }
  } catch {
    // Default to [] when running outside Vite (e.g. Node/Vitest)
  }
  return [];
}

/**
 * Ordered strictly newest-first. Always keep `LATEST_UPDATE_ID` derived from
 * `APP_CHANGELOG[0].id` so the show-once update notice tracks the latest release.
 */
export const APP_CHANGELOG: ChangelogEntry[] = buildMergedChangelog(
  readInjectedGitChangelog(),
  CURATED_CHANGELOG
);

export const LATEST_UPDATE_ID: string = APP_CHANGELOG[0].id;
export const APP_VERSION: string = APP_CHANGELOG[0]?.version ?? '2.1.0';
