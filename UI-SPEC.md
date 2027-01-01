# UI-SPEC.md — C++ Compiler Workbench Design Specification

> **Status**: Implemented Specification (synced to **v3.3.8** — Drafting Slate design system; see [DESIGN.md](./DESIGN.md) for canonical tokens)
> **Platforms**: Desktop Web (`>=1280px`), Tablet (`768px–1279px`), Mobile Web (`360px–767px`), and **Android APK** (`android/` via Capacitor 8.6.x; no standalone iOS app — iPhone/iPad uses Safari web app)
> **AI UI Status**: **Restored in `3825f34`** and updated through `2d05980` (Gemini 3.5/3.8 defaults + Gemini 4 lineup, rotating/local key vault, Firebase Auth gate, Firestore cross-device sync, zero-token File Upload Card importer, show-once What's New notice). This spec describes the active **3-pane + bottom dock** workbench.

---

## 1. Domain Paradigm & Benchmark Grounding

This product is a **high-density developer compiler workbench and introspective debugger**. Every visual and interaction choice optimizes for code legibility, rapid compile-run-inspect feedback loops, and zero chrome bloat.

| Benchmark Product | Pattern Adopted | Pattern Rejected |
|---|---|---|
| **Zed** | `0px` docked pane radii, `1px` crisp structural dividers, compact row heights, structured diagnostics table, zero decorative blur/chrome. | Absence of beginner-friendly runtime memory visualization. |
| **VS Code (Compact Density)** | Strict `4px/8px` spatial grid, collapsible file rail (`Ctrl+B`), bottom dock panel (`Ctrl+J`), unified command palette (`Ctrl+K`/`F1`). | Expanding padding bloat, multi-row ribbon clutter. |
| **Compiler Explorer (Godbolt)** | Source-to-Intel-assembly line highlighting, progressive disclosure of compiler flags & intermediate views, browser-safe shortcuts. | Overlapping floating sub-windows (`GoldenLayout` drag chaos on mobile). |
| **Python Tutor** | Temporal VCR timeline scrubber (`Reset / First / Prev / Play / Next / Last`), call-stack frames + heap reference box-graph, per-step **delta highlighting**. | Hiding raw types/addresses completely (we retain `tabular-nums` types & addresses for C++ learners). |

---

## 2. Semantic Design Token System (Dark & Light Parity)

**Hard Rule**: **Zero hardcoded hex colors (`bg-[#0...]`, `text-white`, `border-white`) in TSX components.** Every surface, border, text tier, and diagnostic color MUST resolve from semantic CSS custom properties in `src/index.css` and synchronize immediately with Monaco (`workbench-dark` / `workbench-light`).

### 2.1 Color & Surface Tokens (`src/index.css` — Drafting Slate)

| Token | Drafting Slate Dark (Default) | Drafting Slate Light | Usage |
|---|---|---|---|
| `--bg-shell` | `#0A0D11` | `#EAEFF4` | Outer app shell frame & recessed segmented tracks |
| `--bg-editor` | `#0F1216` | `#FFFFFF` | Monaco code canvas, recessed console & listing panes |
| `--bg-canvas` | `#0F1216` | `#F5F7FA` | Recessed tracks, modal side rails, subtle backing planes |
| `--bg-surface` | `#151A21` | `#FFFFFF` | Docked panels (File Rail, Bottom Dock, Header, AiRail, Modals) |
| `--bg-elevated` | `#1D242E` | `#EEF1F5` | Inputs, nested cards, popovers, raised active segments |
| `--bg-hover` | `#242D39` | `#E5EAF0` | List row hover, icon button hover |
| `--bg-active-row` | `rgba(78, 182, 194, 0.11)` | `#E3F0F2` | Active file row, active diagnostic/debug line |
| `--border-subtle` | `#252E3A` | `#D5DCE4` | `1px solid` pane dividers, card edges, table rules |
| `--border-strong` | `#627185` | `#768291` | Focused inputs, active splitter handle, modal frames |
| `--border-raised` | `rgba(230, 235, 242, 0.09)` | `#C8D1DC` | Raised overlay hairline border in dark & light modes |
| `--text-primary` | `#E6EBF2` | `#14181F` | Body copy, headings, active tabs (min contrast >= 12:1) |
| `--text-secondary` | `#96A3B5` | `#4A5463` | Labels, metadata, inactive tabs (min contrast >= 4.5:1) |
| `--text-muted` | `#7C8A9E` | `#525D6D` | Placeholders, disabled labels, line-number gutters |
| `--accent` | `#4EB6C2` | `#0E5A64` | Primary CTA (`Run`), active tab indicator, focus ring |
| `--accent-fg` | `#071A1D` | `#FFFFFF` | Text/icon on solid `--accent` buttons |
| `--ochre-accent` | `#B44318` | `#B44318` | Breakpoint glyph marker & editorial accents |
| `--status-success` | `#5AC47D` | `#166534` | `exit: 0`, local disk synced, saved indicator |
| `--status-warning` | `#E8B24B` | `#8A4B08` | Compiler warnings, unsaved dirty dot |
| `--status-error` | `#F28076` | `#B42318` | Compiler errors, runtime crashes, memory leaks, `Stop` |
| `--diag-foreign` | `#E68A5C` | `#B44318` | Cross-language mismatch wavy underlines, ruler ticks, `Foreign Syntax` pill |
| `--diag-foreign-bg` | `rgba(230, 138, 92, 0.14)` | `#F9ECE7` | Subtle row/line tint for foreign-language mismatch diagnostics |
| `--diff-add-bg` | `rgba(90, 196, 125, 0.12)` | `#E8F3EC` | AI diff preview additions (`DiffEditor` / `DiffProposalCard`) |
| `--diff-del-bg` | `rgba(242, 128, 118, 0.12)` | `#FBEAE8` | AI diff preview removals (`DiffEditor` / `DiffProposalCard`) |
| `--shadow-overlay` | `0 4px 16px rgba(0, 0, 0, 0.48)` | `0 2px 6px rgba(20, 24, 31, 0.10), 0 16px 36px rgba(20, 24, 31, 0.12)` | Floating modal/drawer/popover elevation (`shadow-overlay`) |

### 2.2 Typography, Density & Geometry Scale

- **Display Serif (`.font-serif`)**: `'Newsreader', Georgia, serif` (optical sizing enabled, weights `400`, `400 italic`, `500`, `600`) for modal/auth/recovery/section/FileRail titles.
- **UI Sans (`font-sans`)**: `'Schibsted Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (weights `400`, `400 italic`, `500`, `600`, `700`; `-webkit-font-smoothing: antialiased`).
- **Code & Telemetry Mono (`font-mono`)**: `'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace` (weights `400`, `400 italic` for syntax comments, `500`, `600`, `700`; `"tnum" 1, "zero" 1`).
- **Modular Type Scale** (Tailwind `tailwind.config.js` + component floor):
  - `11px` floor: Micro badges, extension pills, compact counters (no `9px–10px` text in `src/`).
  - `11.5px–12px`: `.vesper-kbd` shortcut caps (`22px` tall), sub-labels, context chips.
  - `13px` (`text-xs`): Compact IDE chrome, toolbar buttons, status telemetry, editor tabs.
  - `14.5px` (`text-sm` / `body`): Body copy, descriptions, form labels.
  - `15px` default (user-configurable `12–22px` in Settings, `1.6x` line-height, ligatures off by default): Monaco editor code; `16px` minimum on `input[type='text|password|url|search']` and `textarea:not(.inputarea)` below `768px`.
  - All three families are self-hosted via `@fontsource` (CSP `font-src 'self' data:`) and Monaco calls `remeasureFonts()` on `document.fonts.ready`.
- **Spatial Grid (Strict `4px` / `8px` Increments)**:
  - Header height: `48px` desktop (`md:h-12`, matching `DESIGN.md` `topbar-h: 48px`); `min-h-[48px] py-0.5` mobile with `44px` touch targets (`TopBar.tsx:341`).
  - Row height (file tree / diagnostics): `28px` desktop (`44px` minimum hit area on `<768px`).
  - **Radius Discipline**:
    - Docked panes: `0px` (`rounded-none`) on mobile/tablet; `10px` (`lg:rounded-[10px]`, `--radius-md`) framed desktop workspace panes inside tightened `lg:gap-1.5 lg:p-1.5 xl:gap-2 xl:p-2` `--bg-shell` cadence.
    - Buttons, pills, inputs: `6px` (`--radius-sm`); cards, popovers, toasts: `10px` (`--radius-md`).
    - Floating modals (`SettingsModal`, `ExportModal`, `ImportFileModal`, `CommandPalette`, `WhatsNewModal`, `SyncSidePanel`, `SyncMergePromptModal`, `AnnouncementComposerModal`): `14px` (`rounded-[14px]`, `--radius-lg`) with crisp `1px solid var(--border-strong)` / `var(--border-raised)` and `--shadow-overlay`. **Zero `rounded-2xl`, `rounded-3xl`, `backdrop-blur-*`, or `shadow-2xl`.**

---

## 3. Responsive Layout Architecture & Collapsible Workspace Mechanics

### 3.1 Desktop Layout (`>= 1280px`)

```text
+-------------------------------------------------------------------------------------------------------------------+
| [Files] 3.cpp  [C++ v] [C++23 v]  [> Run] [Step] [Single|Multi]  [Local PC] [0E 0W] [Imp] [Exp] [AI] [Focus] [Theme] [Set] [⌘K] [Auth] |
+----------------+--------------------------------------------------------------+-----------------------------------+
| FILES (240px)  |  main.cpp *  |  3.cpp [x]  |  +                              | AI ASSISTANT (340px)              |
| [+] [Up] [Exp] +--------------------------------------------------------------+ Model: [Gemini 3.5 Flash-Lite v]  |
|                |  1  #include <iostream>                                      | Watchdog / Chat / Diff Proposals  |
| > 1.cpp        |  2  using namespace std;                                     |                                   |
| * 3.cpp        |  3  int main() {                                             | [Preview Diff] [Accept] [Reject]  |
|   7.cpp        |  4      cout << "Enter x: ";                                 |                                   |
|                |  5      int x; cin >> x;                                     |                                   |
| Storage:       |  6  }                                                        |                                   |
| [Disk | IDB]   +============================ DRAG / COLLAPSE =================+                                   |
|                | [Console] [Problems (0)] [Step & Memory] [Assembly] [^][v][x]|                                   |
|                | Enter x: [42______] [Send]                                   | [Ask AI...]                [Send] |
+----------------+--------------------------------------------------------------+-----------------------------------+
```

### 3.2 Pull-Up / Pull-Down & Complete-Collapse Workspace Contract

Users can enter **100% distraction-free coding** by dragging or toggling all peripheral panes to **collapsed**:

| Pane | Default Size | Drag Range | Complete Collapse Behavior | Reopen Mechanism |
|---|---|---|---|---|
| **Left File Rail** | `240px` | `180px – 380px` | Dragging below `90px` (or toggling) collapses completely to `0px`. | Header `[Files]` toggle (`Ctrl+B`) or Command Palette. |
| **Bottom Inspection Dock** | `240px` | `34px` bar or `120px – 75%` viewport (`55%` tablet) | Dragging below `72px` snaps cleanly to **collapsed (`34px` thin tab bar)**, or **full hide (`0px`)** via `[×]` / `Ctrl+J` / Focus Mode (`Ctrl+\`). | Clicking any dock tab, dragging the `34px` header grip up, clicking restore chevron, or pressing `Ctrl+J`. |
| **Right AI Rail** | `340px` | `280px – 520px` | Dragging below `120px` (or toggling) collapses completely to `0px`. | Header `[AI]` toggle (`Ctrl+Shift+A`) or Command Palette. |
| **Focus / Zen Mode (`Ctrl+\`)** | Inactive | — | Collapses Left Rail, Bottom Dock, and Right AI Rail simultaneously, maximizing Monaco editor to full viewport below the `40px` header. | `Ctrl+\`, `Esc` (when no modal/palette/stream is active), or header `[Exit Focus]` pill. |

**Splitter Ergonomics** (`ResizableSplitter.tsx`):
- `1px` visible border (`--border-subtle`) with an invisible pointer hit zone (`touch-action: none`) centered on the seam.
- Highlights in `--accent` on hover/active drag; **double-click / double-tap** resets to default size (`240px` left / `240px` bottom / `340px` right).
- Bottom Dock header bar stays draggable vertically so users can pull the dock **up** (`68%` expand button / up to `75%` drag height) or push it **down** to collapse smoothly.

### 3.3 Tablet (`768px – 1279px`) & Mobile Web (`360px – 767px`)

- **Tablet (`768×1024`)**:
  - Central Monaco Editor + Pull-Up/Down Bottom Dock (max `55%` height) occupy `100%` width.
  - Left File Rail (`w-[280px] max-w-[82vw]`) and Right AI Rail (`w-[360px] max-w-[88vw]`) render as **mutually exclusive slide-over drawers** (`1px` border, opaque `--bg-surface`, backdrop scrim) triggered from the header toggles.
- **Mobile (`360×800`, `390×844`, `430×932`)**:
  - **Single-Viewport Refolding**: Below `768px`, multi-pane splits collapse into a **single active pane** anchored by a `52px + env(safe-area-inset-bottom)` fixed **4-tab** bottom navigation bar (`MobileNav.tsx`): `Code` | `Console` | `AI` | `Files`.
  - **Compact Mobile Header (`min-h-[56px] py-1.5`)**: Only `[Language Pill]` · `[Primary Run / Stop]` · `[Overflow Tools Sheet (...)]`. Secondary actions (C++ standard / Pseudocode dialect selector, Step Debug with availability status, Build Scope, Problems, Import File/OCR, Export PDF/`.docx`/ZIP, Theme, Command Palette, Settings, Auth) live cleanly inside a bottom sheet (`max-w-[calc(100vw-16px)]`) with `44px` rows.
  - **Mobile Editor Ergonomics** (`CodeEditor.tsx:171-183`): Scrollable **Quick Symbol Bar** (`Tab`, `{`, `}`, `(`, `)`, `;`, `<`, `>`, `*`, `&`, `//`) keeps touch targets usable alongside the software keyboard.
  - **Touch-Friendly Stdin** (`ConsoleTab.tsx`, `00fad1b`):
    - Idle console displays an **`Input (stdin)`** button to open the collapsible Batch Stdin drawer immediately on touch devices.
    - While running, the inline stdin input stacks **full-width (`min-h-[44px]`, `16px` font)** with a `44px`-tall **`Send`** button (`enterKeyHint="send"`, `autoCapitalize="none"`, `autoCorrect="off"`, `autoComplete="off"`, `spellCheck={false}`), and auto-scrolls into view on focus.
    - Batch stdin textarea enforces `text-[16px]` below `768px` with `44px` mobile hit targets on drawer controls.
  - **Zero Clipping Invariants**: `100dvh` root shell (`h-dvh-screen`), `min-w-0` on all flex children, `truncate` on file paths/labels, zero horizontal page overflow (`scrollWidth <= innerWidth`), zero whole-app `zoom` or `transform: scale()`.

---

## 4. Workbench Views, Progressive Disclosure & State Machines

### 4.1 Unified Top Command Bar (`src/components/layout/TopBar.tsx`)

Desktop (`40px`) keeps controls cleanly clustered into 3 regions:
1. **Left**: Sidebar toggle (`Ctrl+B`) + Active filename (`hidden lg:inline-block truncate`) + searchable **Language/Runtime pill** covering **48** languages (`shared/languages.ts`: executable **C++, C, Python, JS/TS, SQL, HTML/CSS/JS, Pseudocode**, capability-detected **Java / Go / Rust / C#**, and highlight-only languages) + contextual **C++ Standard** (`C++17 / C++20 / C++23 / C++26`) or **Pseudocode Dialect** (`5` dialects) select with aligned chevron.
2. **Center**: Primary **`Run`** CTA (`Ctrl+Enter`, switches to red **`Stop`** while executing) + secondary **`Step`** CTA (`Ctrl+Shift+D`, visually muted with reason tooltip when GDB/GCC or backend is unavailable) + **`Single | Multi`** scope toggle (shown only when workspace has `>= 2` `.cpp`/`.c` files).
3. **Right**:
   - **Runtime Environment Pill** (`Local PC`, `Cloud Docker`, or `Browser-Only` from `GET /api/capabilities`) opening a popover listing detected toolchains and active storage mode.
   - **Diagnostics Badge** (`0E 0W` + optional ochre `NF` foreign-syntax count — clicking opens `Problems`).
   - **Unified Import & Export Triggers** (opens `ImportFileModal` for zero-token PDF/DOCX/OCR/Drive code extraction, or `ExportModal` for **PDF**, **Word `.docx`**, **ZIP**, or **Raw Source**).
   - **AI Rail Toggle** (`Ctrl+Shift+A`), **Focus / Zen Mode** (`Ctrl+\`), **Theme Toggle** (`Dark` / `Light`), **Settings** (`Ctrl+,`), **Command Palette** (`Ctrl+K` / `F1`), and **Firebase Auth** account trigger (when configured).

### 4.2 Left File Rail (`src/components/layout/FileRail.tsx`)

- **Header**: `Files` in `Newsreader` (`18px`) + tabular file count + 3 crisp `17px` icon actions (`New File`, `Upload / Open`, `Export...`).
- **Stacked Storage Switcher**: `Folder workspace/` or `Browser IndexedDB` line (`16px` `HardDrive`/`Database` icon + `IBM Plex Mono` path) above a full-width **`Local Disk` | `Sandbox`** toggle (shown when `diskAvailable`).
- **File List**: `Schibsted Grotesk` `13.5px` filenames (`font-medium` on active), `17px` icons (accent-colored on the active row only), subtle left accent bar (`2.5px`) + `--bg-active-row` tint without boxy outlines, dirty dot (`•`), persistent extension badge until hover, and `Rename` / `Delete` actions.

### 4.3 Center Multi-Tab Editor (`src/components/editor/CodeEditor.tsx`)

- **Scrollable Flush Tab Bar & Desktop Status Micro-Bar**: Open file tabs (`h-11 md:h-[36px]`) join seamlessly to `--bg-editor` with an edge-to-edge `2px` `--accent` active bar, dirty dot, hover/focus-revealed close `×`, **horizontal mouse-wheel scrolling** (`onWheel` translates vertical wheel delta to `scrollLeft`, `5e00470`), **auto-reveal of the active tab** inside the tab strip (`be98580`), and `+` new file button (`untitled_N.cpp`). Desktop renders a `24px` bottom **`editor-status-bar`** (`Ln X, Col Y`, breakpoint count, `Spaces: 4`, `UTF-8`, active language).
- **Completion Ergonomics**: `acceptSuggestionOnEnter: 'off'` and `acceptSuggestionOnCommitCharacter: false` (`e9ef34d`) so `Tab` accepts suggestions while `Enter` inserts newlines; `!inSnippetMode` guard preserves snippet tabstop jumps.
- **No Floating Occlusion**: Inline Monaco squiggles (`Error`/`Warning`) from SARIF 2.1.0 plus centered **red error dots** (`.diag-error-glyph`, `var(--status-error)`) just before the line number with `.diag-error-line` translucent wash and line-grouped hover tooltips — auto-enabling the mobile gutter when errors are present.
- **Tab Chrome**: Flat Drafting Slate semantic tokens (`--bg-surface`, `--bg-elevated`, `--border-subtle`, `--accent` indicator bar) with `Schibsted Grotesk` `13px` labels.
- **Cross-Language Mismatch Highlighting (`--diag-foreign`)**: Distinct **Drafting Burnt Ochre wavy underline** (`#E68A5C` dark / `#B44318` light) via Monaco `deltaDecorations` + overview ruler tick + subtle `--diag-foreign-bg` line highlight, with 1-click **`Switch to <Detected Lang>`** action in `Problems`.
- **Bidirectional Sync**: Active debug step highlights the executing line (`debug-active-line`); hovering/clicking an instruction in `Assembly` highlights its corresponding source line (`asm-highlight-line`).

### 4.4 Bottom Inspection Dock (`src/components/dock/BottomDock.tsx`)

Core tabs (`Console`, `Problems`, `Step & Memory`, `Assembly`) plus contextual language tabs (`SQL Results` for `sql`; `Live Preview` for `html`). The dock header (`34px` desktop / `min-h-[44px]` mobile) includes:
- Horizontally scrollable tab strip (`no-scrollbar`) with **auto-scroll to active tab** (`be98580`), Lucide icons, and tabular badge counts (`error` red, `foreign` ochre).
- Right utilities: execution badge (`exit 0 · 18ms`), **`Batch stdin`** toggle (`stdin` on narrow mobile), `Copy`, `Clear`, and desktop-only `Expand`, `Minimize`, `Hide`.

| Tab | Component | Primary Behavior | Empty / Active Notes |
|---|---|---|---|
| **Console** | `ConsoleTab.tsx` | Real-time WebSocket stdout/stderr stream with un-newlined prompt handling, **touch-friendly inline stdin** (`44px` / `16px` mobile), collapsible `Batch stdin` drawer, and idle `Input (stdin)` button. | Idle: `"Ready. Press Ctrl+Enter..."` (desktop) / `"Tap Run..."` (mobile). Non-zero exit shows formatted `stderr` block. |
| **Problems** | `ProblemsTab.tsx` | Filterable (`All / Errors / Warnings / Foreign Syntax`) diagnostic table with temp paths stripped. Click any row to jump to `line:col`. | Foreign Syntax rows include **`Switch to <Lang>`** and **`Convert with AI`**; compiler errors expose **`Fix with AI`**. |
| **Step & Memory** | `StepMemoryTab.tsx` | **GDB (`-i=mi`) / Pseudocode Stepper** with VCR timeline controls (`Reset`, `First`, `Prev`, `Play/Pause`, `Next`, `Last`, slider), call-stack frames, heap allocations, and **delta highlighting**. | Uses `getStepDebugAvailability()` to report `No GDB` / `No GCC` / `Offline` calmly when unavailable. |
| **Assembly** | `AssemblyTab.tsx` | **Godbolt-style Intel ASM (`-S -masm=intel`)** viewer (`-O0` / `-O2`) with source-line mapping and bidirectional hover/click highlight with Monaco. | Shows clear offline message when GCC backend is unreachable. |
| **SQL Results** *(contextual: `sql`)* | `SqlResultsTab.tsx` | Tabular query result grid (`tabular-nums`, sticky column headers, multi-statement support, row count + ms). | Falls back to in-browser `sql.js` WASM worker offline. |
| **Live Preview** *(contextual: `html`)* | `LivePreviewTab.tsx` | Strictly sandboxed `<iframe sandbox="allow-scripts">` with viewport presets (`Fit | 375px | 768px | 1280px`) and `ResizeObserver` proportional scaling. | Never zooms the outer workbench shell. |

### 4.5 Right AI Rail

The Right AI Rail (`340px` desktop default, `280–520px` drag range; `360px` tablet slide-over drawer; `AI` tab in mobile 4-tab nav) uses Drafting Slate tokens and zero-overlap responsive controls (`src/components/ai/{AiRail,DiffProposalCard,ThreadDrawer}.tsx`, `src/hooks/useAiAssistant.ts`):
- **Mode & Language Controls**: Fixed `grid-cols-3` segmented mode bar (**`Chat` | `Auto-Fix` | `Tutor`**) with `min-w-0 overflow-hidden` and full `title` tooltips; when Socratic Tutor is active, **`Tutor Language` (`EN | ខ្មែរ`)** renders on its own dedicated row so labels never collide at narrow rail widths.
- **Mobile Height Protection (`< 768px`)**: Merges the Watchdog indicator into a single `48px` top bar with a **`Model · Mode ▾`** toggle (`ai-mobile-controls-toggle`, opening a `max-h-[45dvh]` scrollable panel), moves the `Admin Key Locked` bar inside `ai-message-stream`, and switches the composer to a compact single-row `[Attach] [textarea rows=1] [Send]` layout (`44×44px` touch targets) so the chat stream stays readable even with the soft keyboard open.
- **Model Lineup (`shared/geminiModels.ts`)**: Defaults to **`gemini-3.5-flash-lite`** (fast chat & watchdog) alongside **`gemini-3.8-flash`** (balanced) and the **Gemini 4 lineup** (`gemini-4-helium`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, with pay-as-you-go notices for Neon/Carbon), plus Anthropic, OpenAI, and optional local Ollama.
- **Diff Preview Workflow**: Proposed `SEARCH/REPLACE` patches are hash-verified (`computeSha256`) and previewed inline in Monaco **`DiffEditor`** (`diffPreview` state in `src/App.tsx`) with explicit **Accept / Reject** controls preserving `Ctrl+Z` undo.
- **Inline Triggers**: `ProblemsTab` (`Fix with AI` / `Convert with AI`), `ConsoleTab` (`Explain with AI`), and `CodeEditor` (`Convert with AI`) route into the AI Rail and switch tablet/mobile focus cleanly.

### 4.6 Settings, Auth Gate, Sync, File Importer & Unified Export

- **Settings Modal (`src/components/modals/SettingsModal.tsx`, `max-w-[1120px]` 2-pane `md:w-[min(1120px,92vw)]`, `rounded-[14px]`)** — **6 tabs**:
  1. **`Account & Security`**: Firebase identity, display name, password reset, login alerts, and active device sessions (`AccountTab.tsx`).
  2. **`Sync & Devices`**: Cross-device Firestore sync controls (`useCloudSync.ts`, `syncService.ts`), device label & mode, conflict-safe manual merge preview (with `2d05980` remote-file reload-loop fix), R2/B2 cloud backups, and automatic pre-merge backup snapshots with one-click **Unmerge / Restore**.
  3. **`General`**: Color Theme (`Dark` / `Light`), Editor Font Size (`12–20px`), Solid Mode / Reduced Motion / Audio toggles, Workspace Storage (`Local Disk (workspace/)` / `Browser IndexedDB`), and **Backend Server URL Override** (optional HTTPS remote runner URL saved to `localStorage` for native C/C++/GDB in standalone/APK mode).
  4. **`AI & Vault`**: Provider/model selection (Gemini 3.5/3.8 defaults & Gemini 4 lineup), rotating/local-only AES-GCM API key vault (`cryptoVault.ts`, never synced to Firestore), server admin key lock unlock/lock controls, and free Google AI Studio API key setup guide.
  5. **`Compiler & Checkers`**: Default C++ Standard (`C++17 / C++20 / C++23 / C++26`, dynamically displays detected `g++` version), C/C++ Build Scope (`Single` / `Multi`), Pseudocode Dialect (`5` dialects), and Deep Check / Strict Mode diagnostics.
  6. **`News & Updates`**: Renders release notes from `shared/changelog.ts` (`APP_CHANGELOG` + build-time git commits) — **not** a live external C++ news feed. Viewing this tab clears the unread release indicator (`WhatsNewModal.tsx`, show-once per device via `LAST_SEEN_UPDATE_KEY`).
- **Firebase Auth Gate (`src/components/modals/AuthModal.tsx`, `3825f34`)**:
  - When Firebase env vars (`VITE_FIREBASE_*`) are configured and no user is signed in, `AuthModal` renders in blocking `gateMode`.
  - Supports **Email / Password** sign-in & account creation, **password reset**, and **Google OAuth on web** (disabled inside the Android APK WebView where popup sign-in is unsupported). **Passkey / WebAuthn sign-in is not implemented yet.**
- **Sync Merge Prompt (`src/components/modals/SyncMergePromptModal.tsx`, `70e56b0`)**: One-time prompt on a newly signed-in device offering **Merge** (snapshot-backed) vs. **Keep Separate** when other synced devices exist.
- **Zero-Token File Upload Card Importer (`src/components/modals/ImportFileModal.tsx`, `3825f34`)**:
  - Accepts **PDF** (`pdfjs-dist`), **Word `.docx`** (`jszip`), **images/screenshots via local OCR** (`tesseract.js`), clipboard image paste, shell drag-and-drop overlay, and Google Drive links (`server/import/driveLinkService.ts`).
  - Extracts code **locally with zero LLM tokens**, supports optional syntax preview checks, and lets users review before inserting into the workspace.
- **Unified Export Modal (`src/components/modals/ExportModal.tsx`, `max-w-[min(820px,calc(100vw-16px))]` 2-pane studio, `rounded-[14px]`)** — Single entry point (Header Export button, File Rail `Export...`, or `Ctrl+K` Command Palette):
  - Custom output filename prompt with live extension badge + validation
  - Batch file checklist (`Select All` / `Active Only`)
  - 4 format cards: **PDF (`.pdf`)**, **Word (`.docx`)**, **Workspace ZIP (`.zip`)**, **Raw Source**
  - Document options (for PDF/DOCX): `Include line numbers`, `Include compiler stdout/stderr`, `Force Light Print-Safe theme`.

---

## 5. Keyboard-First Ergonomics (Browser-Safe Shortcut Map)

Active shortcuts registered in `src/App.tsx` (avoiding browser-native `Ctrl+L`, `Ctrl+T`, `Ctrl+W`):

| Action | Shortcut | Notes |
|---|---|---|
| **Command Palette** | `Ctrl+K` / `F1` | Unified fuzzy finder for files, 48 languages, standards, and actions |
| **Compile & Run** | `Ctrl+Enter` | Runs active file/project; opens Console/SQL/Preview dock tab |
| **Step Debug & Memory** | `Ctrl+Shift+D` | Launches GDB/MI or Pseudocode stepper and opens `Step & Memory` tab |
| **Toggle Left File Rail** | `Ctrl+B` | Collapses/expands File Explorer to `0px` |
| **Toggle Bottom Dock** | `Ctrl+J` | Shows/hides Inspection Dock |
| **Toggle Right AI Rail** | `Ctrl+Shift+A` | Collapses/expands AI Assistant Rail to `0px` |
| **Focus / Zen Mode** | `Ctrl+\` | Collapses Left Rail, Bottom Dock, and Right AI Rail simultaneously |
| **Language / Dialect Picker** | `Ctrl+Shift+L` | Opens Command Palette pre-filled with `language ` |
| **Next / Prev Diagnostic** | `F8` / `Shift+F8` | Cycles compiler + foreign-syntax diagnostics |
| **Save Active File** | `Ctrl+S` | Saves to Disk (`workspace/`) or `IndexedDB` |
| **Settings** | `Ctrl+,` | Opens `SettingsModal` |
| **Stop Stream / Exit Focus** | `Esc` | Stops active AI stream or exits Focus Mode when no modal/palette is open |

*(On macOS, `Cmd` maps to `Ctrl`.)*

---

## 6. Anti-AI-Slop Ban List & Platform Notes

### 6.1 Explicit Bans from Legacy Audit

The workbench **MUST NOT** reintroduce any of the following scrapped files, effects, or anti-patterns:
- **Banned Files/Features**: `LiquidGlassPreflight.tsx`, `GlassReveal21st.tsx`, `PerspectiveTunnel.tsx`, `BackgroundCubesGrid.tsx`, `BackgroundBeams.tsx`, `Card3D.tsx`, `CommandNavbar.tsx`, `LiquidNavbar.tsx` (including `LiquidGlassWaterline` WebGL shader & `NimbusIcons`), `NetworkStatusBadge.tsx`, `usePerformanceMonitor.ts`, `admin_protocol.ts` hooks, `"Grammar Roast"` novelty tab, and `"21dev / Aceternity"` marketing entries.
- **Banned CSS/Visual Patterns**: `backdrop-blur-2xl`/`md` glassmorphism, purple-to-cyan gradients, radial glow blobs, `rounded-2xl`/`rounded-3xl` on panels/cards, `shadow-2xl`/`shadow-glow`, `animate-ping`/`animate-bounce` on static badges, Web Audio bubble SFX, hardcoded dark hex values in TSX, and duplicate `Save / Export` buttons across 3 separate bars.
- **Banned UX Bugs**: Unwired fake CLI writing into `stdin`, bypassed safety modals, fake voice banners, blind `String.replace()` overwrites, and floating bottom-right error banners occluding Monaco.

> **Policy Change Requirement**: These Anti-AI-Slop bans remain fully in force for v2.1. Any future v3 soft-glass pilot **requires explicit user approval and a formal amendment** to §6.1 before introducing blur/translucency tokens.
>
> **Drafting Slate Flat Matte Consolidation (`764e3a2c` onward)**: The earlier V3 Soft Glass pilot has been superseded by **Drafting Slate opaque matte surfaces** (`src/index.css`):
> - **Zero Blur & Zero Aurora**: `.v3-glass-chrome`, `.v3-glass-dock`, `.v3-glass-modal`, `.v3-glass-popover`, `.v3-ambient-shell`, `.v3-aurora-bg`, and `.v3-vesper-bg` are retained as structural class hooks but flattened to `--glass-blur: 0px`, `backdrop-filter: none`, `--glass-specular: none`, and `--aurora-color-*: transparent`. `AuthModal` uses a quiet `24px` drafting-paper dot grid (`.v3-vesper-bg`) with zero ambient animation loops.
> - **Opaque Semantic Surfaces**: Chrome, docks, popovers, and modals map directly to Drafting Slate semantic tokens (`--bg-canvas`, `--bg-surface`, `--bg-elevated`) with crisp `1px` structural borders (`--border-subtle` / `--border-strong` / `--border-raised`) and zero hardcoded dark backgrounds in Light mode.
> - **GPU-Only Micro-Motion & Accessibility Switches**: `.v3-panel-enter`, `.v3-run-shimmer`, `.v3-pulse-pass` / `.v3-pulse-fail`, and `.v3-interactive` animate `transform`/`opacity` only (transform-free fade below `768px` to protect `44px` touch hits). `html.solid-mode` enforces flat matte fallbacks; `html.reduced-motion` and `@media (prefers-reduced-motion: reduce)` disable all transitions/animations (`0ms !important`).

### 6.2 Mobile Packaging & Rule Maintenance

- **Supported mobile wrapper**: **Android APK** (`android/`, `@capacitor/core` + `@capacitor/android` + `@capacitor/cli` `8.6.3`, built by `.github/workflows/build-apk.yml`). Standalone **iOS** (`ios/`, `build-ipa.yml`, `@capacitor/ios`) has been removed; iPhone/iPad uses the hosted web app via Safari.
- **Rule consolidation**: `.agents/agents/ui-architect.md` and `.agents/rules/mobile-viewport-architecture.md` remain separate rule files and contain some legacy AI Rail references (see repo audit before modifying `.agents/**`).

---

## 7. Automated Responsive & Visual QA Gates (Playwright)

Every UI PR should pass Playwright verification (`e2e/`) across all 5 viewport profiles in **both Dark and Light themes**:

| Viewport Profile | Resolution | Required Layout Mode | Automated Gate Invariants |
|---|---|---|---|
| **Small Android** | `360 × 800` | Single-pane + 4-tab bottom nav | `scrollWidth <= 360`; `0` clipped controls; `>=44px` touch hits |
| **Standard iPhone** | `390 × 844` | Single-pane + 4-tab bottom nav | `scrollWidth <= 390`; `100dvh` bottom nav visible; `>=55%` editor area |
| **Large Phone** | `430 × 932` | Single-pane + 4-tab bottom nav | `scrollWidth <= 430`; bottom sheet compiler options unobstructed |
| **Tablet Portrait** | `768 × 1024` | Full-width editor + File/AI Rail drawers + dock | `scrollWidth <= 768`; drawers dismissible; dock pull-up/down works |
| **Desktop Standard** | `1440 × 900` | 3-pane + bottom dock | Left Rail, Right AI Rail & Bottom Dock collapse cleanly; zero console/page errors |
