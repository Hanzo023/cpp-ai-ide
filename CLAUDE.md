# CLAUDE.md — Drafting Slate Design System Rules (Figma MCP)

> **Canonical Contract**: Rules for translating Figma designs into production code via Figma MCP in **`cpp-ai-ide` (`v3.3.8`)**, governed by the **Drafting Slate** design system ([DESIGN.md](./DESIGN.md)), workbench interaction spec ([UI-SPEC.md](./UI-SPEC.md)), and runtime token sheet ([src/index.css](./src/index.css)).
> **Workspace Directives**: Follow [AGENTS.md](./AGENTS.md) and `D:\Claude skill\Claude skill.md` for communication and delegation standards. Every token, path, and snippet below is verified against the repository runtime.

---

## 1. Token Definitions

Drafting Slate uses a **CSS-custom-property-first** token architecture (`src/index.css`) mirrored into Tailwind utilities (`tailwind.config.js`), Monaco Editor themes (`src/components/editor/CodeEditor.tsx`), and a synchronous pre-paint FOUC guard (`public/theme-init.js`). **Never hardcode raw hex colors or `dark:` Tailwind prefixes in TSX components** when a semantic token exists.

### 1.1 Canonical Token Sources

| File | Role |
|---|---|
| `src/index.css` | Runtime source of truth: `:root` invariants, Dark/Light semantic variables, flat surface aliases, `@layer components`, Monaco decorations, focus rings, `solid-mode` & `reduced-motion` overrides |
| `tailwind.config.js` | Maps CSS custom properties to Tailwind `colors`, `fontFamily`, `fontSize`, and `boxShadow` utilities (`darkMode: 'class'`) |
| `public/theme-init.js` | Pre-paint synchronous FOUC guard reading `localStorage.getItem('cpp_studio_theme')` (defaults to `'dark'`) |
| `src/hooks/useTheme.ts` | React state syncing `html.dark`/`html.light`, `data-theme`, `colorScheme`, `<meta name="theme-color">`, and Monaco theme name (`workbench-dark` \| `workbench-light`) |
| `src/components/editor/CodeEditor.tsx` | Monaco theme definitions (`workbench-dark` / `workbench-light`, lines `65-144`) mirroring Drafting Slate canvas, gutter, selection, diff, and syntax tokens |
| `DESIGN.md` & `UI-SPEC.md` | Canonical YAML token spec, contrast floors, layout invariants, and responsive workbench contracts |

### 1.2 Dark & Light Semantic Color Tokens (`src/index.css`)

Dark mode attaches to `:root, .dark, [data-theme='dark']`; light mode attaches to `.light, [data-theme='light'], html:not(.dark)`.

| Role | CSS Variable | Dark (Default) | Light | Usage |
|---|---|---|---|---|
| **Shell** | `--bg-shell` | `#0A0D11` | `#EAEFF4` | Outer app frame & recessed segmented control tracks |
| **Editor Plane** | `--bg-editor` | `#0F1216` | `#FFFFFF` | Monaco code canvas, recessed console & listing panes |
| **Canvas** | `--bg-canvas` | `#0F1216` | `#F5F7FA` | Recessed tracks, modal side rails, subtle backing planes |
| **Surface** | `--bg-surface` | `#151A21` | `#FFFFFF` | Docked panels (TopBar, FileRail, BottomDock, AiRail), modals, primary cards |
| **Elevated** | `--bg-elevated` | `#1D242E` | `#EEF1F5` | Inputs, nested controls, popovers, raised active segments |
| **Hover** | `--bg-hover` | `#242D39` | `#E5EAF0` | Row hover, icon button hover |
| **Active Row** | `--bg-active-row` | `rgba(78, 182, 194, 0.11)` | `#E3F0F2` | Selected file row, active debug/ASM line, CommandPalette selection |
| **Subtle Border** | `--border-subtle` | `#252E3A` | `#D5DCE4` | `1px` structural hairlines, pane dividers, table rules |
| **Strong Border** | `--border-strong` | `#627185` | `#768291` | Interactive control boundaries (`>= 3:1` contrast), active splitters, modal frames |
| **Raised Border** | `--border-raised` | `rgba(230, 235, 242, 0.09)` | `#C8D1DC` | Dark-mode depth inversion hairline & crisp light modal/popover frame |
| **Primary Ink** | `--text-primary` | `#E6EBF2` | `#14181F` | Headings, body copy, active tabs (`>= 12:1` contrast) |
| **Secondary Ink** | `--text-secondary` | `#96A3B5` | `#4A5463` | Labels, metadata, inactive tabs (`>= 4.5:1` AA) |
| **Muted Ink** | `--text-muted` | `#7C8A9E` | `#525D6D` | Placeholders, disabled text, line-number gutters |
| **Primary Accent** | `--accent` | `#4EB6C2` | `#0E5A64` | Single primary CTA per view (`Run`), active indicators, focus rings |
| **Accent Hover** | `--accent-hover` | `#69C5D0` | `#0A464E` | Hover/active state on primary CTA |
| **Accent Subtle** | `--accent-subtle` | `rgba(78, 182, 194, 0.12)` | `#E3F0F2` | Pressed toggle wash, subtle accent pill fill |
| **On Accent** | `--accent-fg` | `#071A1D` | `#FFFFFF` | Text/icons on `--accent` and solid status pills (**never white on `#4EB6C2`**) |
| **Editorial / Breakpoint** | `--ochre-accent` | `#B44318` | `#B44318` | Debugger breakpoint glyph markers & editorial accents |
| **Success** | `--status-success` | `#5AC47D` | `#166534` | `exit: 0`, saved/synced state |
| **Warning** | `--status-warning` | `#E8B24B` | `#8A4B08` | Compiler warnings, unsaved dirty dots |
| **Error** | `--status-error` | `#F28076` | `#B42318` | Compiler errors, crashes, `Stop` CTA, `.diag-error-glyph` |
| **Info** | `--status-info` | `#76B9E8` | `#184E77` | Compiler notes and neutral informational badges |
| **Foreign Syntax** | `--diag-foreign` | `#E68A5C` | `#B44318` | Cross-language mismatch underline, ruler ticks, `Foreign Syntax` pill (`5.92:1` on `#1F2630`, `6.94:1` with `#071A1D` dark; `5.59:1` with `#FFFFFF` light) |
| **Foreign Syntax Fill** | `--diag-foreign-bg` | `rgba(230, 138, 92, 0.14)` | `#F9ECE7` | Subtle line/row wash for foreign-language diagnostics |
| **Diff Add / Del** | `--diff-add-bg` / `--diff-del-bg` | `rgba(90,196,125,0.12)` / `rgba(242,128,118,0.12)` | `#E8F3EC` / `#FBEAE8` | AI diff proposal additions and removals |
| **Overlay Shadows** | `--shadow-sm` / `--shadow-lg` & `--shadow-overlay` | `0 1px 2px rgba(0,0,0,0.36)` / `0 4px 16px rgba(0,0,0,0.48)` | `0 1px 2px rgba(20,24,31,0.08), 0 4px 12px rgba(20,24,31,0.06)` / `0 2px 6px rgba(20,24,31,0.10), 0 16px 36px rgba(20,24,31,0.12)` | Floating popovers (`--shadow-sm`) and modals/drawers (`--shadow-overlay`) only |
| **Focus Offset** | `--focus-ring-offset-bg` | `#0F1216` | `#FFFFFF` | Inner ring cutout for two-tone `:focus-visible` outline |

> **Flat Surface Aliases (`--glass-*` & `--vesper-*`)**: Legacy class hooks in `src/index.css` (`--glass-bg-*`, `--glass-modal-*`, `--vesper-*`) remain wired as **opaque, matte Drafting Slate tokens** (`--glass-blur: 0px`, `backdrop-filter: none`, `--aurora-color-*: transparent`, `--glass-specular: none`). Do not re-enable blur or translucent aurora meshes on them.

### 1.3 Spacing, Radii, Elevation & Motion Invariants (`:root`)

| Category | CSS Custom Properties | Contract |
|---|---|---|
| **Spacing (`4px` grid)** | `--space-xs: 4px`, `--space-sm: 8px`, `--space-gutter: 12px`, `--space-md: 16px`, `--space-lg: 24px`, `--space-xl: 32px`, `--topbar-h: 48px`, `--sidebar-w: 260px` | No stray unscaled values (`13px`, `19px`) outside optical adjustments |
| **Density** | Default: `--control-pad-y: 8px`, `--control-pad-x: 12px`, `--cell-gap: 12px`; `[data-density='compact']`: `4px / 8px / 8px` | Density switches via CSS custom properties, never duplicate component trees |
| **Radii** | `--radius-none: 0px`, `--radius-xs: 3px`, `--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`, `--radius-full: 9999px` | **Nested Radius Rule**: `inner = max(0px, outer - padding)` |
| **Z-Index Stack** | `--z-base: 0`, `--z-sticky: 10`, `--z-header: 20`, `--z-drawer: 30`, `--z-popover: 40`, `--z-modal: 50`, `--z-toast: 60` | Never use arbitrary values like `z-[999]` or `z-[9999]` |
| **Motion** | `--motion-instant: 50ms`, `--motion-fast: 150ms`, `--motion-enter: 250ms`, `--motion-exit: 150ms`, `--motion-moderate: 300ms`, `--motion-slow: 500ms`; `--ease-standard`, `--ease-enter`, `--ease-exit` | Exit is `60%` of enter duration; `prefers-reduced-motion` forces `0ms !important` |

### 1.4 Typography Scale & Self-Hosted Font Stacks

Three coordinated font families are self-hosted via `@fontsource/*` in `src/main.tsx:1-14`. **Neither `Inter` nor `JetBrains Mono` exists in this codebase.**

| Role | Class / Stack | Weights Loaded | Usage & OpenType Rules |
|---|---|---|---|
| **UI Sans** | `font-sans`: `'Schibsted Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` | `400`, `400i`, `500`, `600`, `700` | Default body (`14.5px` / `1.5`), toolbars, buttons, settings labels |
| **Editorial Serif** | `font-serif`: `'Newsreader', Georgia, serif` (`font-optical-sizing: auto`) | `400`, `400i`, `500`, `600` | Auth titles, FileRail heading, recovery/maintenance/release headings |
| **Code & Telemetry** | `font-mono`: `'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace` | `400`, `400i`, `500`, `600`, `700` | `font-feature-settings: 'tnum' 1, 'zero' 1`; Monaco default `15px` (`1.6x` line-height, ligatures off) |

**Tailwind Type Scale Overrides (`tailwind.config.js:40-44`)**:
- `text-xs`: `0.8125rem` (`13px`, line-height `1.45`) — compact IDE chrome, tabs, toolbar controls.
- `text-sm`: `0.90625rem` (`14.5px`, line-height `1.5`) — default body copy and descriptions.
- `text-base`: `1rem` (`16px`, line-height `1.55`) — larger copy and mobile input floor (`font-size: 16px` forced below `768px` in `src/index.css:478-487` to prevent mobile zoom).
- **Micro Floor**: `11px` minimum (`text-[11px]`) for compact badges/counters; **zero `9px` or `10px` text**.

### 1.5 Tailwind Mapping & Pre-Paint FOUC Guard

```js
// tailwind.config.js (verified excerpt — fontFamily/fontSize in §1.4)
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        shell: 'var(--bg-shell)', editor: 'var(--bg-editor)',
        canvas: 'var(--bg-canvas)', surface: 'var(--bg-surface)', elevated: 'var(--bg-elevated)',
        hover: 'var(--bg-hover)', 'active-row': 'var(--bg-active-row)',
        subtle: 'var(--border-subtle)', strong: 'var(--border-strong)',
        primary: 'var(--text-primary)', secondary: 'var(--text-secondary)', muted: 'var(--text-muted)',
        accent: { DEFAULT: 'var(--accent)', fg: 'var(--accent-fg)' },
        status: { success: 'var(--status-success)', warning: 'var(--status-warning)', error: 'var(--status-error)' },
        diag: { foreign: 'var(--diag-foreign)', 'foreign-bg': 'var(--diag-foreign-bg)' },
        diff: { add: 'var(--diff-add-bg)', del: 'var(--diff-del-bg)' },
      },
      boxShadow: { overlay: 'var(--shadow-overlay)', 'ds-sm': 'var(--shadow-sm)', 'ds-lg': 'var(--shadow-lg)' },
    },
  },
};
```

Components predominantly use explicit CSS-variable arbitrary classes (`bg-[var(--bg-surface)]`, `text-[var(--text-primary)]`, `border-[var(--border-subtle)]`) alongside mapped utilities (`shadow-overlay`, `bg-canvas`, `text-primary`). Before React mounts, `public/theme-init.js` synchronously reads `localStorage.getItem('cpp_studio_theme')`, defaults to `'dark'`, sets `html.dark`, `data-theme`, `style.colorScheme`, and updates `<meta name="theme-color">` (`#0F1216` / `#F7F8FA`) to eliminate theme flash.

---

## 2. Component Library

### 2.1 Directory Map (`src/components/` — 38 TSX Files)

| Feature Directory | Count | Components |
|---|---|---|
| `src/components/ai/` | 4 | `AiRail.tsx`, `AgentTraceTimeline.tsx`, `DiffProposalCard.tsx`, `ThreadDrawer.tsx` |
| `src/components/dock/` | 7 | `BottomDock.tsx`, `ConsoleTab.tsx`, `ProblemsTab.tsx`, `StepMemoryTab.tsx`, `AssemblyTab.tsx`, `SqlResultsTab.tsx`, `LivePreviewTab.tsx` |
| `src/components/editor/` | 1 | `CodeEditor.tsx` (`forwardRef<CodeEditorHandle, CodeEditorProps>`, wraps Monaco `Editor` + `DiffEditor`) |
| `src/components/layout/` | 6 | `TopBar.tsx`, `FileRail.tsx`, `MobileNav.tsx`, `ResizableSplitter.tsx`, `AnnouncementBanner.tsx`, `SecurityAlertBanner.tsx` |
| `src/components/modals/` | 11 | `SettingsModal.tsx`, `ExportModal.tsx`, `ImportFileModal.tsx`, `AuthModal.tsx`, `AnnouncementComposerModal.tsx` (lazy-loaded), `CommandPalette.tsx` (`cmdk`), `SyncSidePanel.tsx`, `WhatsNewModal.tsx`, `SyncMergePromptModal.tsx`, `MaintenanceScreen.tsx`, `ErrorBoundary.tsx` |
| `src/components/modals/settings/` | 9 | `SettingsPrimitives.tsx`, `GeneralTab.tsx`, `AiVaultTab.tsx`, `CompilerTab.tsx`, `AccountTab.tsx`, `SyncDevicesTab.tsx`, `SyncFileBrowser.tsx`, `R2CloudBackupsSection.tsx`, `NewsTab.tsx` |

### 2.2 Reusable Primitives & Architectural Patterns

- **Settings Primitives (`src/components/modals/settings/SettingsPrimitives.tsx`)**:
  - `SettingsSection` (`title`, `description?`, `action?`, `children`, `testId?`): Renders a `.v3-glass-card` (`rounded-[10px]`, `divide-y divide-[var(--border-subtle)]`).
  - `SettingsRow` (`label`, `description?`, `control`, `className?`): Responsive stacked-to-horizontal row (`min-h-[56px]`).
  - `SettingsSwitchRow`: Accessible `role="switch"` with `aria-checked`, `.v3-glass-switch`, and mobile touch-area expansion (`before:-inset-2.5 md:before:hidden`).
  - `SettingsSegmented<T extends string>`: Accessible `<fieldset>` with `aria-pressed` buttons (`min-h-[44px] md:min-h-[28px]`, `.v3-glass-segmented` / `.v3-glass-segmented-active`).
  - `DevicePlatformTile`: Maps platform strings (`android`, `iphone`, `ipad`, `win`, `mac`, `linux`) to Lucide device icons inside a `size-8 rounded-lg` tile.
- **Accessible Splitters (`src/components/layout/ResizableSplitter.tsx`)**: Implements `role="separator"`, `aria-orientation`, pointer capture, 8px invisible hit zone (`-inset-x-1` / `-inset-y-1`), `touchAction: 'none'`, Arrow/Shift+Arrow keyboard resizing, and `Home`/`Enter`/double-click reset. (Do **not** import `react-resizable-panels`.)
- **Modal Shells**:
  - Backdrop (`v3-modal-backdrop`), outer dialog (`v3-glass-modal v3-panel-enter rounded-[14px] shadow-overlay`), left rail (`v3-glass-modal-rail`), cards (`v3-glass-card`), inputs (`v3-glass-field`), buttons (`v3-glass-btn`, `v3-glass-primary-btn`, `v3-glass-success-btn`), badges (`v3-glass-badge`). All dialogs — including `SyncSidePanel.tsx`, `SyncMergePromptModal.tsx`, and `CommandPalette.tsx` — share the unified `rounded-[14px]` (`--radius-lg`) shell and `Newsreader` editorial headings.
  - `SettingsModal.tsx` uses a `1120px` 2-pane shell (`md:w-[232px]` rail) with **6 tabs** (`account`, `sync`, `general`, `ai`, `compiler`, `news`).
  - `ExportModal.tsx` uses an `820px` 2-pane studio (`md:w-[272px]` format rail, `rounded-[14px]`). Its live "Force Light Print-Safe" preview intentionally renders Drafting Slate light hexes (`#FFFFFF`, `#F7F8FA`, `#14181F`, `#0E5A64`, `#D1D7E0`) even in dark mode.
  - `AuthModal.tsx` uses `.v3-vesper-bg` (24px drafting-paper dot grid, zero aurora/blur) + `.v3-vesper-card` (`rounded-[14px]`).
- **Notifications & Command Palette**: `sonner` (`<Toaster theme={theme} position="bottom-right" />` styled via `[data-sonner-toast]` in `src/index.css:1599-1675`) and `cmdk` (`CommandPalette.tsx` with unified `--bg-surface` header, `inset_2px_0_0_var(--accent)` selection rail, and `.vesper-kbd` footer legend).
- **Editor Chrome (`src/components/editor/CodeEditor.tsx`)**: Flush architectural tabs (`h-11 md:h-[36px]`, edge-to-edge `2px` `--accent` indicator, active tab joined to `--bg-editor`), `24px` desktop `editor-status-bar` (`Ln/Col`, breakpoints, `Spaces: 4`, `UTF-8`, active language), and `--bg-shell` mobile symbol keycap tray.
- **Coding Conventions**: Named exports (`export const Foo: React.FC<FooProps>`), strict TypeScript prop interfaces, `data-testid` on primary interactive surfaces, and template-literal conditional classes (**no `cn()` helper** — `clsx` and `tailwind-merge` are installed in `package.json` but imported `0` times in `src/`).

### 2.3 Component Documentation Status

**No Storybook, Ladle, or Histoire exists** in this repository. Component contracts, state machines, and visual specifications live in [DESIGN.md](./DESIGN.md), [UI-SPEC.md](./UI-SPEC.md), and Playwright visual gates (`e2e/05-responsive-visual-audit.spec.ts`).

---

## 3. Frameworks & Libraries

### 3.1 Exact Stack Versions (`package.json` — `cpp-ai-ide` `v3.3.8`)

| Layer | Packages & Verified Versions | Role |
|---|---|---|
| **Runtime & Core** | `node >=24.0.0`, `"type": "module"`, `react@^19.0.0`, `react-dom@^19.0.0`, `typescript@^5.8.2` | Strict React 19 SPA (`jsx: "react-jsx"`, `target: "ES2022"`) |
| **Styling & UI** | `tailwindcss@^3.4.17`, `postcss@^8.5.3`, `autoprefixer@^10.4.21`, `lucide-react@^1.66.0`, `sonner@^2.0.8`, `cmdk@^1.1.1` | Utility styling, icons, toasts, command palette |
| **Fonts** | `@fontsource/schibsted-grotesk@^6.0.2`, `@fontsource/newsreader@^6.0.3`, `@fontsource/ibm-plex-mono@^6.0.2` | 100% self-hosted WOFF2 typography |
| **Code Editor** | `@monaco-editor/react@^4.7.0`, `monaco-editor@^0.52.2` | Primary editor & diff viewer (NOT CodeMirror) |
| **Bundler** | `vite@^6.2.1`, `@vitejs/plugin-react@^4.3.4` | ES build, manual chunks, `?worker` Monaco bundling |
| **Backend & Realtime** | `express@^4.21.2`, `ws@^8.18.1`, `tsx@^4.19.3`, `cors@^2.8.5`, `firebase@^13.5.1`, `@google/genai@^3.6.1`, `@anthropic-ai/sdk@^0.39.0`, `nodemailer@^11.4.1` | C++/GDB execution server, WebSocket console, Auth/Firestore sync, AI providers |
| **Local Workers & I/O** | `idb@^8.0.4`, `sql.js@^1.17.0`, `jspdf@^4.2.1`, `docx@^9.15.3`, `jszip@^3.10.2`, `pdfjs-dist@^6.5.438`, `tesseract.js@^7.0.0` | IndexedDB storage, browser SQL WASM, local PDF/DOCX/ZIP export & OCR import |
| **Mobile Wrapper** | `@capacitor/core@^8.6.0`, `@capacitor/android@^8.6.0`, `@capacitor/cli@^8.6.0` | Android APK packaging (`webDir: 'dist'`, `androidScheme: 'https'`); no standalone iOS app |
| **QA & Lint** | `vitest@^4.1.12`, `@playwright/test@^1.65.1`, `@biomejs/biome@^2.6.12` | Unit/integration tests, Chromium E2E/visual audit, Biome lint |

> **Installed-but-Unused Packages**: `clsx@^2.1.1`, `tailwind-merge@^3.0.2`, and `react-resizable-panels@^4.19.1` appear in `package.json` but have **zero imports in `src/`**. Do not assume a `cn()` helper or `react-resizable-panels` wrapper exists.

### 3.2 Build, TypeScript & Test Pipeline

- **Path Aliases (`tsconfig.json` & `vite.config.ts`)**: `@/*` resolves to `src/*`; `@shared/*` resolves to `shared/*`. TypeScript enforces `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`.
- **Vite Bundling (`vite.config.ts`)**: Splits `monaco-core`, `vendor-react`, and `vendor-icons` manual chunks; sets `worker: { format: 'es' }` and `assetsInclude: ['**/*.wasm']`; includes `sql.js` in `optimizeDeps` while keeping `pdfjs-dist` and `tesseract.js` lazy; proxies `/api` and `/ws` to `127.0.0.1:3001`; injects `__GIT_CHANGELOG_UPDATES__` and `__ENABLE_ANNOUNCEMENTS__`.
- **Key Scripts**: `npm run typecheck` (`tsc --noEmit`), `npm run build` (`tsc -p tsconfig.build.json --noEmit && vite build`), `npm run lint` (`biome lint`), `npm test` (`vitest run`), `npm run test:e2e` (`playwright test`), `npm run apk:build`.

---

## 4. Asset Management

- **`public/` Directory**: Contains only `public/theme-init.js` (pre-paint theme script) and `public/manifest.json` (PWA metadata aligned to `#0F1216` background / `#4EB6C2` accent). There is **no `public/images/` or static icon folder**.
- **`index.html` Shell**: Embeds an inline SVG data-URI favicon (`#0F1216` rounded square + `#4EB6C2` mono `C++`), links `/manifest.json`, loads `/theme-init.js` synchronously in `<head>`, and declares critical pre-CSS `100dvh` + `#0F1216`/`#F7F8FA` styles.
- **Self-Hosted Fonts**: All 14 `@fontsource/*` weight CSS files imported in `src/main.tsx:1-14` compile into `dist/assets/*.woff2`. `CodeEditor.tsx` invokes `monacoInstance.editor.remeasureFonts()` once `document.fonts.ready` resolves.
- **Strict CSP Constraints (`index.html:13-16` & `server/index.ts:451-507`)**:
  - `font-src 'self' data:` — **blocks Google Fonts and external font CDNs**. Any new font MUST be bundled via `@fontsource` or local WOFF2.
  - `img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.google.com` — **blocks arbitrary external image URLs** (including temporary Figma CDN URLs). Convert Figma illustrations/icons to `lucide-react`, inline semantic `<svg>`, or locally bundled assets.
  - `script-src 'self' 'wasm-unsafe-eval' blob: https://apis.google.com`, `style-src 'self' 'unsafe-inline'`, `worker-src 'self' blob:`, `object-src 'none'`.
- **Static Hosting & Deployment**: Multi-stage `Dockerfile` (`node:24-bookworm-slim`) builds `dist/` read-only (`chmod -R a-w`), served by Express (`express.static(distDir, { index: false })` + SPA fallback in `server/index.ts:2438-2451`). Deployed on Render Docker (`render.yaml`, no separate CDN; `buildFilter.ignoredPaths` skips rebuilds for `*.md` / `**/*.md`).

---

## 5. Icon System

### 5.1 `lucide-react` Conventions

All 38 components and `src/App.tsx` import icons directly via named imports from `lucide-react@^1.66.0` (no central icon registry or wrapper component).

| Context | Size Class | Stroke Width | Required Props / Classes |
|---|---|---|---|
| **Chevrons & Micro Controls** | `h-3 w-3` (`12px`) | `strokeWidth={1.75}` | `shrink-0`, `aria-hidden="true"` when decorative |
| **Toolbar & Button Icons** | `h-3.5 w-3.5` (`14px`) | `strokeWidth={1.75}` | `shrink-0` (primary default across `src/`) |
| **Headers, Nav Tabs, Modals** | `h-4 w-4` (`16px`) | `strokeWidth={1.75}` | `shrink-0` |
| **FileRail Header Actions** | `h-[17px] w-[17px]` (`17px`) | `strokeWidth={1.75}` | `shrink-0` |

**Coloring Rule**: Inherit `currentColor` from parent buttons or bind explicitly to `text-[var(--text-secondary)]`, `text-[var(--text-muted)]`, `text-[var(--accent)]`, or `text-[var(--status-success|warning|error)]`. Never hardcode Tailwind palette colors (`text-blue-400`, `text-slate-500`) on icons.

```tsx
import { Play } from 'lucide-react';

<button type="button" className="inline-flex items-center gap-1.5 text-[var(--accent-fg)]">
  <Play className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
  <span>Run</span>
</button>
```

### 5.2 Custom Inline `<svg>` Inventory (6 in `src/`)

Only **6** custom inline `<svg>` elements exist across `src/` (plus data-URI app icons in `index.html` and `public/manifest.json`):
1. `src/components/modals/AuthModal.tsx` — `GoogleGlyph` (`24×24`, `fill="currentColor"` OAuth brand mark).
2. `src/components/ai/AiRail.tsx` — `22×22` AI Copilot empty-state terminal emblem.
3. `src/components/dock/ConsoleTab.tsx` — `28×24` `.vesper-term-emblem` terminal empty state.
4. `src/components/dock/ProblemsTab.tsx` — `30×30` `.vesper-term-emblem` shield-check empty state.
5. `src/components/dock/StepMemoryTab.tsx` — `28×24` `.vesper-term-emblem` stack-frames emblem (`stroke="var(--accent)"`).
6. `src/components/dock/AssemblyTab.tsx` — `28×28` `.vesper-term-emblem` CPU-chip emblem (`stroke="var(--accent)"`).

**Rule for Figma Icons**: Always replace exported Figma UI icon SVGs with the closest semantic `lucide-react` icon (`strokeWidth={1.75}`). Preserve inline `<svg>` strictly for brand glyphs or hairline empty-state emblems using `currentColor` / `var(--accent)`.

---

## 6. Styling Approach & Responsive Architecture

### 6.1 CSS Layering, Theme Switching & Accessibility

- **Layer Structure (`src/index.css`)**: Begins with `@tailwind base; @tailwind components; @tailwind utilities;`, defines semantic CSS custom properties, wraps `.vesper-theme-toggle` and `.vesper-kbd` in `@layer components`, and provides unlayered semantic surface/decoration classes (`.v3-*`, `.vesper-*`, `.diag-*`, `.debug-*`, `.asm-highlight-line`, `[data-sonner-toast]`).
- **Accessibility Preferences (`src/hooks/useUiPreferences.ts`)**:
  - `html.solid-mode` (`cpp_studio_solid_mode`): Enforces strict matte surfaces and removes shadows/transitions on chrome hooks.
  - `html.reduced-motion` (`cpp_studio_reduced_motion`) + `@media (prefers-reduced-motion: reduce)`: Zeroes all animation and transition durations (`0ms !important`) while preserving instant state changes.
- **Two-Tone Accessible Focus Ring (`src/index.css:1588-1597`)**:
  ```css
  :where(button, a, summary, [tabindex], input, textarea, select):focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--focus-ring-offset-bg);
  }
  .monaco-editor :focus-visible { outline: none; box-shadow: none; }
  ```

### 6.2 Responsive Breakpoints & Mobile Viewport Invariants

Breakpoints are driven by `COMPACT_WORKBENCH_BREAKPOINT = 1280` in `src/App.tsx:121` and Tailwind's `md` (`768px`) / `lg` (`1024px`) / `xl` (`1280px`):

| Viewport Tier | Width Range | Active Layout Architecture | Key Invariants |
|---|---|---|---|
| **Mobile** | `< 768px` | Single active pane in `<main>` + 4-tab `MobileNav` (`Code \| Console \| AI \| Files`) | `100dvh` shell (`.h-dvh-screen`), `pb-[env(safe-area-inset-bottom)]`, `>= 44×44px` touch targets, `TopBar` overflow sheet, `AiRail` collapsible mobile controls (`max-h-[45dvh]`) + single-row composer, `CodeEditor` `MOBILE_SYMBOL_KEYS` bar, `16px` input font-size floor, transform-free fade entrances (`src/index.css:692-705`) |
| **Tablet** | `768px – 1279px` | Full-width Monaco Editor + Bottom Dock (`maxHeight: 55%`) + mutually exclusive slide-over drawers | `FileRail` (`w-[280px] max-w-[82vw]`) and `AiRail` (`w-[360px] max-w-[88vw]`) slide over cleanly without squeezing editor |
| **Desktop** | `>= 1280px` | Full 3-pane + Bottom Dock (`lg:rounded-[10px]` studio panes, `lg:gap-1.5 lg:p-1.5 xl:gap-2 xl:p-2` on `--bg-shell`) | `FileRail` `240px` (`180–380px`), `BottomDock` `240px` (`maxHeight: 75%`), `AiRail` `340px` (`280–520px`); all peripheral panes collapsible to `0px` (`Ctrl+\` Focus Mode) |

**Mandatory Containment Rules**:
- Every flex/grid child holding code, tables, or paths MUST include `min-w-0` / `min-h-0` (`.pane`, `.flex-child`, `.grid-child`) and `truncate` where appropriate.
- Every modal MUST obey `max-h-[90dvh]` (or `92dvh`) and `max-w-[calc(100vw-16px)]`.
- **Zero horizontal page overflow** (`document.documentElement.scrollWidth <= window.innerWidth`) and **zero whole-app `zoom` or `transform: scale()`**.

---

## 7. Project Structure

```text
d:/C++_compiler_with_ai_agent/
├── index.html                        # Entry HTML, CSP meta, inline SVG favicon, /theme-init.js
├── CLAUDE.md                         # Figma MCP Design System Rules (this file)
├── DESIGN.md                         # Canonical Drafting Slate token YAML & design principles
├── UI-SPEC.md                        # Workbench layout, interaction & Playwright QA spec
├── AGENTS.md / GEMINI.md             # Workspace agent directives & subagent delegation rules
├── tailwind.config.js                # Tailwind CSS-var token mappings
├── vite.config.ts / tsconfig.json    # Build, chunking, aliases (@/*, @shared/*), strict TS
├── render.yaml / Dockerfile          # Render Docker production deployment
├── public/                           # theme-init.js, manifest.json
├── src/
│   ├── main.tsx                      # @fontsource imports (14 CSS weights) + React root
│   ├── App.tsx                       # Root workbench state & responsive layout orchestrator
│   ├── index.css                     # Drafting Slate CSS vars, @layer components, Monaco styles
│   ├── components/                   # 38 UI components (ai/, dock/, editor/, layout/, modals/)
│   ├── hooks/                        # 10 domain hooks (useAiAssistant, useAnnouncements, useAuth,
│   │                                 #   useCloudSync, useCompiler, useDebugger, useDeviceSecurity,
│   │                                 #   useTheme, useUiPreferences, useWorkspace)
│   ├── services/                     # 18 clients & Web Workers (apiClient, authService, exportService,
│   │                                 #   fileImportService, ocrService, syncService, {js,pseudocode,sql}.worker.ts…)
│   ├── storage/                      # cryptoVault.ts (AES-GCM), idbStore.ts (IndexedDB)
│   └── types/workbench.ts            # Frontend UI types
├── shared/                           # 10 cross-boundary TS contracts + pseudocode/ (5-file interpreter)
├── server/                           # Express + WebSocket C++/GDB/AI/import/security backend
├── tests/                            # 29 unit + 5 integration Vitest suites
├── e2e/                              # 5 Playwright specs + helpers.ts
├── android/                          # Capacitor 8.6 Android APK wrapper
└── .agents/rules/                    # claude-skill, subagent-routing, anti-ai-slop-ui,
                                      #   mobile-viewport-architecture, figma-design-system-rules
```

**Feature-Slicing Boundary**: Keep `src/components/` focused on rendering, accessibility, and local UI interaction. Keep compilation, debugging, AI streaming, auth, and Firestore sync inside `src/hooks/` and `src/services/`, and shared payload types inside `shared/`.

---

## 8. Figma-to-Code MCP Integration Rules

When generating or modifying UI from a Figma frame via Figma MCP (`get_design_context`, `get_variable_defs`, `get_screenshot`), translate **every raw Figma output** through these deterministic rules before writing TSX/CSS.

### 8.1 Figma Property -> Drafting Slate Translation Matrix

| Figma Output | Mandatory Codebase Mapping | Never Output |
|---|---|---|
| **Background Fills** (`#0A0D11`/`#EAEFF4`, `#0F1216`/`#F5F7FA`, `#151A21`/`#FFFFFF`, `#1D242E`/`#EEF1F5`, `#242D39`/`#E5EAF0`) | `bg-[var(--bg-shell)]`, `bg-[var(--bg-editor)]`, `bg-[var(--bg-canvas)]`, `bg-[var(--bg-surface)]`, `bg-[var(--bg-elevated)]`, `bg-[var(--bg-hover)]` (or `.v3-glass-modal` / `.v3-glass-card`) | Hardcoded `bg-[#...]`, `bg-zinc-*`, `bg-slate-*`, `bg-white`, `dark:bg-*` |
| **Brand / Primary Fill** (Teal/Petrol CTA) | `bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]` (or `.v3-glass-primary-btn`) | `bg-blue-*`, `bg-indigo-*`, `bg-sky-*`, `bg-gradient-to-*`, `text-white` on dark `--accent` |
| **Status / Semantic Fills** | `text-[var(--status-success\|warning\|error\|info)]`, `text-[var(--diag-foreign)]`, `bg-[var(--diag-foreign-bg)]`, `bg-[var(--diff-add-bg\|diff-del-bg)]` | `text-red-500`, `text-purple-500`, `text-emerald-400`, `#ef4444`, `#a855f7` |
| **Strokes / Borders (`1px`)** | Structural: `border-[var(--border-subtle)]`; Interactive controls & inputs: `border-[var(--border-strong)]`; Raised dark edges: `border-[var(--border-raised)]` | `border-white/10`, `border-gray-*`, `border-slate-*`, `border-2` decorative outlines |
| **Typography Styles** | UI: `font-sans` (`Schibsted Grotesk`), Display/Modal headings: `font-serif` (`Newsreader`), Code/Numbers: `font-mono tabular-nums` (`IBM Plex Mono`); min size `11px` | `Inter`, `JetBrains Mono`, `text-[9px]`, `text-[10px]`, all-caps eyebrows on ordinary labels |
| **Auto Layout** | Tailwind `flex` / `grid` with `4px`-grid spacing (`gap-1`, `gap-2`, `gap-3`, `gap-4`, `p-2`, `p-3`, `p-4`) + mandatory `min-w-0` on flexible text/code containers | Absolute pixel positioning for flow layouts, unscaled gaps (`gap-[13px]`), child margin collisions |
| **Corner Radii** | `0px` dividers/gutters, `rounded-[3px]` badges/kbd/tooltips, `rounded-[6px]` buttons/inputs/tabs, `rounded-[10px]` desktop panes/cards/popovers/toasts (`lg:rounded-[10px]`), `rounded-[14px]` modals, `rounded-full` switches/dots only; apply `inner = max(0px, outer - padding)` | `rounded-2xl`, `rounded-3xl`, uniform `rounded-xl` stamped on every button/badge |
| **Effects / Drop Shadows** | Flat panels: **zero shadow** (`shadow-none`); Popovers: `shadow-ds-sm`; Modals/Drawers: `shadow-overlay` | `shadow-2xl`, `shadow-xl`, `backdrop-blur-*`, colored neon glow shadows, inset white glass sheens |
| **Icons & Vector Nodes** | Map to named `lucide-react` icon (`strokeWidth={1.75}`, `h-3.5 w-3.5` or `h-4 w-4`, `shrink-0`) | Raw exported multi-path `<svg>` files or external Figma asset URLs |
| **Repeated Settings / Split UI** | Reuse `SettingsSection`, `SettingsRow`, `SettingsSwitchRow`, `SettingsSegmented`, `DevicePlatformTile`, `ResizableSplitter`, `.vesper-icon-well`, `.vesper-kbd` | Hand-rolled duplicate toggles, segmented pills, or custom drag bars |

### 8.2 Hard Anti-AI-Slop Bans (Zero Exceptions)

Reject and replace any Figma MCP suggestion containing:
- **Glassmorphism & Ambient Effects**: `backdrop-blur-*`, translucent blurred panels, aurora/mesh gradients, radial glow blobs, WebGL shaders, or `shadow-[inset_0_1px_0_rgba(255,255,255,...)]` glass sheens.
- **Legacy Palette Drift**: Purple/violet/indigo/blue/sky gradients or hardcoded hexes (`#09090b`, `#0ea5e9`, `#a855f7`, `#ef4444`, `text-white` on dynamic surfaces).
- **Oversized Chrome**: `rounded-2xl`, `rounded-3xl`, `shadow-2xl`, `animate-ping`/`animate-bounce` on static badges, or promotional 3-column feature cards inside IDE screens.
- **CSP Violations**: External Google Fonts `<link>` tags or external CDN `<img>` URLs (`figma.com`, `unsplash.com`, etc.).
- **Focus & Touch Regressions**: Removing `:focus-visible` outlines without replacement, hover-only essential actions, or sub-`44px` mobile touch targets.

### 8.3 Mandatory Verification Checklist After Implementing a Figma Design

1. **Token & Theme Parity**: Verify zero raw hexes / `dark:` prefixes leaked into TSX and test both **Drafting Slate Dark** and **Drafting Slate Light** (`useTheme`). Confirm text contrast `>= 4.5:1` (AA) and control borders `>= 3:1` on every surface.
2. **Responsive Audit**: Confirm zero horizontal overflow (`scrollWidth <= innerWidth`), zero clipped buttons, `>= 44×44px` mobile touch targets, and `16px` mobile input text across `360×800`, `390×844`, `430×932`, `768×1024`, and `1440×900`.
3. **Accessibility Modes**: Confirm clean rendering under both `html.solid-mode` and `html.reduced-motion` / `prefers-reduced-motion: reduce`, plus keyboard Tab/Escape traversal.
4. **Automated Gates**: Run `npm run typecheck`, `npm run build`, and `npm test` (plus `npm run test:e2e` for layout/modal changes) before marking complete.
