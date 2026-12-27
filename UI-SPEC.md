# UI-SPEC.md — C++ Compiler Workbench Design Specification

> **Status**: Implemented Specification (synced to `2d05980`, v`2.1.0`)
> **Platforms**: Desktop Web (`>=1024px`), Tablet (`768px–1023px`), Mobile Web (`360px–767px`), and **Android APK** (`android/` via Capacitor 8.6.3; no standalone iOS app — iPhone/iPad uses Safari web app)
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

### 2.1 Color & Surface Tokens (`src/index.css`)

| Token | Obsidian Dark (Default) | Daylight Light | Usage |
|---|---|---|---|
| `--bg-canvas` | `#09090b` | `#ffffff` | Primary editor background & root app shell |
| `--bg-surface` | `#111113` | `#f8fafc` | Docked panels (File Rail, Bottom Dock, Header, Modals) |
| `--bg-elevated` | `#18181b` | `#f1f5f9` | Inputs, nested cards, popovers, active tab/pill |
| `--bg-hover` | `#27272a` | `#e2e8f0` | List row hover, icon button hover |
| `--bg-active-row` | `rgba(14, 165, 233, 0.12)` | `rgba(2, 132, 199, 0.10)` | Active file row, active diagnostic/debug line |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | `rgba(15, 23, 42, 0.09)` | `1px solid` pane dividers, card edges, table rules |
| `--border-strong` | `rgba(255, 255, 255, 0.16)` | `rgba(15, 23, 42, 0.18)` | Focused inputs, active splitter handle, modal frames |
| `--text-primary` | `#f4f4f5` | `#0f172a` | Body copy, headings, active tabs (min contrast >= 12:1) |
| `--text-secondary` | `#a1a1aa` | `#475569` | Labels, metadata, inactive tabs (min contrast >= 4.5:1) |
| `--text-muted` | `#71717a` | `#64748b` | Placeholders, disabled labels, line-number gutters |
| `--accent` | `#0ea5e9` | `#0284c7` | Primary CTA (`Run`), active tab indicator, focus ring |
| `--accent-fg` | `#ffffff` | `#ffffff` | Text/icon on solid `--accent` / error buttons |
| `--status-success` | `#22c55e` | `#16a34a` | `exit: 0`, local disk synced, saved indicator |
| `--status-warning` | `#eab308` | `#ca8a04` | Compiler warnings, unsaved dirty dot |
| `--status-error` | `#ef4444` | `#dc2626` | Compiler errors, runtime crashes, memory leaks, `Stop` |
| `--diag-foreign` | `#a855f7` | `#9333ea` | Cross-language mismatch wavy underlines, ruler ticks, `Foreign Syntax` pill ONLY |
| `--diag-foreign-bg` | `rgba(168, 85, 247, 0.14)` | `rgba(147, 51, 234, 0.10)` | Subtle row/line tint for foreign-language mismatch diagnostics |
| `--diff-add-bg` | `rgba(34, 197, 94, 0.14)` | `rgba(22, 163, 74, 0.12)` | AI diff preview additions (`DiffEditor` / `DiffProposalCard`, restored in `3825f34`) |
| `--diff-del-bg` | `rgba(239, 68, 68, 0.14)` | `rgba(220, 38, 38, 0.12)` | AI diff preview removals (`DiffEditor` / `DiffProposalCard`, restored in `3825f34`) |
| `--shadow-overlay` | `0 8px 24px rgba(0, 0, 0, 0.28)` | `0 8px 24px rgba(15, 23, 42, 0.10)` | Floating modal/drawer/popover elevation (`shadow-overlay`) |

> **Scope Guard for `--diag-foreign`**: Violet is reserved exclusively for semantic cross-language syntax markers (`foreign_syntax`), keeping it visually unmistakable from Red (`--status-error`) compiler errors and Yellow (`--status-warning`) warnings without introducing purple surface gradients or blobs.

### 2.2 Typography, Density & Geometry Scale

- **UI Sans**: `'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (`-webkit-font-smoothing: antialiased`).
- **Code & Telemetry Mono**: `'JetBrains Mono', 'Fira Code', 'Cascadia Code', ui-monospace, SFMono-Regular, Consolas, monospace` with `font-variant-numeric: tabular-nums` enforced on line numbers, execution timings, memory addresses, step counters, and problem tables.
- **Modular Type Scale**:
  - `10px–11px` (`leading-4`): Micro badges, keyboard shortcut chips (`kbd`), table headers.
  - `12px` (`leading-4`): Panel headers, file tree rows, status telemetry, toolbar controls.
  - `13px` (`leading-5`): Settings labels, command palette items.
  - `14px` default (user-configurable `12–20px` in Settings): Monaco editor code; `16px` minimum on `input[type='text|password|url|search']` and `textarea:not(.inputarea)` below `768px` (`src/index.css:202-211`) to prevent browser auto-zoom without breaking Monaco's `.inputarea` sizing.
- **Spatial Grid (Strict `4px` / `8px` Increments)**:
  - Header height: `40px` desktop (`h-10`); `min-h-[56px] py-1.5` mobile with `44px` touch targets (`TopBar.tsx:249`).
  - Row height (file tree / diagnostics): `28px` desktop (`44px` minimum hit area on `<768px`).
  - **Radius Discipline**:
    - Docked panes (Left Rail, Editor, Bottom Dock): `0px` (`rounded-none`).
    - Buttons, pills, inputs, code cards: `4px–6px` (`rounded` / `rounded-md`).
    - Floating overlays (Command Palette, Settings, Export modal): `8px` (`rounded-lg`) with crisp `1px solid var(--border-strong)` and `--shadow-overlay`. **Zero `rounded-2xl`, `rounded-3xl`, `backdrop-blur-2xl`, or `shadow-2xl`.**

---

## 3. Responsive Layout Architecture & Collapsible Workspace Mechanics

### 3.1 Desktop Layout (`>= 1024px`)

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
| **Bottom Inspection Dock** | `240px` | `34px` bar or `120px – 75%` viewport (`65%` tablet) | Dragging below `72px` snaps cleanly to **collapsed (`34px` thin tab bar)**, or **full hide (`0px`)** via `[×]` / `Ctrl+J` / Focus Mode (`Ctrl+\`). | Clicking any dock tab, dragging the `34px` header grip up, clicking restore chevron, or pressing `Ctrl+J`. |
| **Right AI Rail** | `340px` | `280px – 520px` | Dragging below `120px` (or toggling) collapses completely to `0px`. | Header `[AI]` toggle (`Ctrl+Shift+A`) or Command Palette. |
| **Focus / Zen Mode (`Ctrl+\`)** | Inactive | — | Collapses Left Rail, Bottom Dock, and Right AI Rail simultaneously, maximizing Monaco editor to full viewport below the `40px` header. | `Ctrl+\`, `Esc` (when no modal/palette/stream is active), or header `[Exit Focus]` pill. |

**Splitter Ergonomics** (`ResizableSplitter.tsx`):
- `1px` visible border (`--border-subtle`) with an invisible pointer hit zone (`touch-action: none`) centered on the seam.
- Highlights in `--accent` on hover/active drag; **double-click / double-tap** resets to default size (`240px` left / `240px` bottom / `340px` right).
- Bottom Dock header bar stays draggable vertically so users can pull the dock **up** (`68%` expand button / up to `75%` drag height) or push it **down** to collapse smoothly.

### 3.3 Tablet (`768px – 1023px`) & Mobile Web (`360px – 767px`)

- **Tablet (`768×1024`)**:
  - Central Monaco Editor + Pull-Up/Down Bottom Dock (max `65%` height) occupy `100%` width.
  - Left File Rail (`w-[300px] max-w-[85vw]`) and Right AI Rail (`w-[320px] max-w-[85vw]`) render as **mutually exclusive slide-over drawers** (`1px` border, opaque `--bg-surface`, backdrop scrim) triggered from the header toggles.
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
   - **Diagnostics Badge** (`0E 0W` + optional violet `NF` foreign-syntax count — clicking opens `Problems`).
   - **Unified Import & Export Triggers** (opens `ImportFileModal` for zero-token PDF/DOCX/OCR/Drive code extraction, or `ExportModal` for **PDF**, **Word `.docx`**, **ZIP**, or **Raw Source**).
   - **AI Rail Toggle** (`Ctrl+Shift+A`), **Focus / Zen Mode** (`Ctrl+\`), **Theme Toggle** (`Dark` / `Light`), **Settings** (`Ctrl+,`), **Command Palette** (`Ctrl+K` / `F1`), and **Firebase Auth** account trigger (when configured).

### 4.2 Left File Rail (`src/components/layout/FileRail.tsx`)

- **Header**: `FILES` + Storage Mode Pill (`Disk: workspace/` | `Browser: IndexedDB`) + 3 compact icon actions: `New File`, `Upload / Open`, `Export...` (routes to the unified Export dialog).
- **File List**: Rows with extension badge, truncated filename, dirty indicator (`•`), and hover/focus actions (`Rename`, `Delete` with non-blocking confirmation).
- **Browser Sandbox vs Local Disk**: Explicit storage badge indicates whether edits write to `workspace/` on disk (available in `Local PC` mode when `diskAvailable`) or browser `IndexedDB` (default in `Cloud Docker` / `Browser-Only`).

### 4.3 Center Multi-Tab Editor (`src/components/editor/CodeEditor.tsx`)

- **Scrollable Tab Bar**: Open file tabs with dirty dot, close `×`, **horizontal mouse-wheel scrolling** (`onWheel` translates vertical wheel delta to `scrollLeft`, `5e00470`), **auto-reveal of the active tab** inside the tab strip (`be98580`), and `+` new file button (`untitled_N.cpp`).
- **Completion Ergonomics**: `acceptSuggestionOnEnter: 'off'` and `acceptSuggestionOnCommitCharacter: false` (`e9ef34d`) so `Tab` accepts suggestions while `Enter` inserts newlines; `!inSnippetMode` guard preserves snippet tabstop jumps.
- **No Floating Occlusion**: Inline Monaco squiggles (`Error`/`Warning`) from SARIF 2.1.0 only — no bottom-right floating error banner occluding code.
- **Cross-Language Mismatch Highlighting (`--diag-foreign`)**: Distinct **Violet wavy underline** via Monaco `deltaDecorations` + overview ruler tick + subtle `--diag-foreign-bg` line highlight, with 1-click **`Switch to <Detected Lang>`** action in `Problems`.
- **Bidirectional Sync**: Active debug step highlights the executing line (`debug-active-line`); hovering/clicking an instruction in `Assembly` highlights its corresponding source line (`asm-highlight-line`).

### 4.4 Bottom Inspection Dock (`src/components/dock/BottomDock.tsx`)

Core tabs (`Console`, `Problems`, `Step & Memory`, `Assembly`) plus contextual language tabs (`SQL Results` for `sql`; `Live Preview` for `html`). The dock header (`34px` desktop / `min-h-[44px]` mobile) includes:
- Horizontally scrollable tab strip (`no-scrollbar`) with **auto-scroll to active tab** (`be98580`), Lucide icons, and tabular badge counts (`error` red, `foreign` violet).
- Right utilities: execution badge (`exit 0 · 18ms`), **`Batch stdin`** toggle (`stdin` on narrow mobile), `Copy`, `Clear`, and desktop-only `Expand`, `Minimize`, `Hide`.

| Tab | Component | Primary Behavior | Empty / Active Notes |
|---|---|---|---|
| **Console** | `ConsoleTab.tsx` | Real-time WebSocket stdout/stderr stream with un-newlined prompt handling, **touch-friendly inline stdin** (`44px` / `16px` mobile), collapsible `Batch stdin` drawer, and idle `Input (stdin)` button. | Idle: `"Ready. Press Ctrl+Enter..."` (desktop) / `"Tap Run..."` (mobile). Non-zero exit shows formatted `stderr` block. |
| **Problems** | `ProblemsTab.tsx` | Filterable (`All / Errors / Warnings / Foreign Syntax`) diagnostic table with temp paths stripped. Click any row to jump to `line:col`. | Foreign Syntax rows include **`Switch to <Lang>`** and **`Convert with AI`**; compiler errors expose **`Fix with AI`**. |
| **Step & Memory** | `StepMemoryTab.tsx` | **GDB (`-i=mi`) / Pseudocode Stepper** with VCR timeline controls (`Reset`, `First`, `Prev`, `Play/Pause`, `Next`, `Last`, slider), call-stack frames, heap allocations, and **delta highlighting**. | Uses `getStepDebugAvailability()` to report `No GDB` / `No GCC` / `Offline` calmly when unavailable. |
| **Assembly** | `AssemblyTab.tsx` | **Godbolt-style Intel ASM (`-S -masm=intel`)** viewer (`-O0` / `-O2`) with source-line mapping and bidirectional hover/click highlight with Monaco. | Shows clear offline message when GCC backend is unreachable. |
| **SQL Results** *(contextual: `sql`)* | `SqlResultsTab.tsx` | Tabular query result grid (`tabular-nums`, sticky column headers, multi-statement support, row count + ms). | Falls back to in-browser `sql.js` WASM worker offline. |
| **Live Preview** *(contextual: `html`)* | `LivePreviewTab.tsx` | Strictly sandboxed `<iframe sandbox="allow-scripts">` with viewport presets (`Fit | 375px | 768px | 1280px`) and `ResizeObserver` proportional scaling. | Never zooms the outer workbench shell. |

### 4.5 Right AI Rail *(Restored in `3825f34`)*

The Right AI Rail (`340px` desktop default, `280–520px` drag range; `320px` tablet slide-over drawer; `AI` tab in mobile 4-tab nav) is **active** (`src/components/ai/{AiRail,DiffProposalCard,ThreadDrawer}.tsx`, `src/hooks/useAiAssistant.ts`):
- **Model Lineup (`shared/geminiModels.ts`, `5bca894`, `45ec101`, `70e56b0`)**: Defaults to **`gemini-3.5-flash-lite`** (fast chat & watchdog) alongside **`gemini-3.8-flash`** (balanced) and the **Gemini 4 lineup** (`gemini-4-helium`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, with pay-as-you-go notices for Neon/Carbon), plus Anthropic, OpenAI, and optional local Ollama.
- **Diff Preview Workflow**: Proposed `SEARCH/REPLACE` patches are hash-verified (`computeSha256`) and previewed inline in Monaco **`DiffEditor`** (`diffPreview` state in `src/App.tsx`) with explicit **Accept / Reject** controls preserving `Ctrl+Z` undo.
- **Inline Triggers**: `ProblemsTab` (`Fix with AI` / `Convert with AI`), `ConsoleTab` (`Explain with AI`), and `CodeEditor` (`Convert with AI`) route into the AI Rail and switch tablet/mobile focus cleanly.

### 4.6 Settings, Auth Gate, Sync, File Importer & Unified Export

- **Settings Modal (`src/components/modals/SettingsModal.tsx`, `max-w-[min(560px,calc(100vw-16px))]`, `rounded-lg`)** — **5 tabs**:
  1. **`General`**: Color Theme (`Dark` / `Light`), Editor Font Size (`12–20px`), Workspace Storage (`Local Disk (workspace/)` / `Browser IndexedDB`), and **Backend Server URL Override** (optional HTTPS remote runner URL saved to `localStorage` for native C/C++/GDB in standalone/APK mode).
  2. **`AI & Vault`**: Provider/model selection (Gemini 3.5/3.8 defaults & Gemini 4 lineup), rotating/local-only AES-GCM API key vault (`cryptoVault.ts`, never synced to Firestore), server admin key lock unlock/lock controls, and free Google AI Studio API key setup guide.
  3. **`Compiler`**: Default C++ Standard (`C++17 / C++20 / C++23 / C++26`, dynamically displays detected `g++` version), C/C++ Build Scope (`Single` / `Multi`), and Pseudocode Dialect (`5` dialects).
  4. **`Sync & Devices`**: Cross-device Firestore sync controls (`useCloudSync.ts`, `syncService.ts`), device label & mode, conflict-safe manual merge preview (with `2d05980` remote-file reload-loop fix), and automatic pre-merge backup snapshots with one-click **Unmerge / Restore**.
  5. **`News & Updates`**: Renders **static release notes from `shared/changelog.ts` (`APP_CHANGELOG`)** — **not** a live external C++ news feed. Viewing this tab clears the unread release indicator (`WhatsNewModal.tsx`, show-once per device via `LAST_SEEN_UPDATE_KEY`).
- **Firebase Auth Gate (`src/components/modals/AuthModal.tsx`, `3825f34`)**:
  - When Firebase env vars (`VITE_FIREBASE_*`) are configured and no user is signed in, `AuthModal` renders in blocking `gateMode`.
  - Supports **Email / Password** sign-in & account creation, **password reset**, and **Google OAuth on web** (disabled inside the Android APK WebView where popup sign-in is unsupported). **Passkey / WebAuthn sign-in is not implemented yet.**
- **Sync Merge Prompt (`src/components/modals/SyncMergePromptModal.tsx`, `70e56b0`)**: One-time prompt on a newly signed-in device offering **Merge** (snapshot-backed) vs. **Keep Separate** when other synced devices exist.
- **Zero-Token File Upload Card Importer (`src/components/modals/ImportFileModal.tsx`, `3825f34`)**:
  - Accepts **PDF** (`pdfjs-dist`), **Word `.docx`** (`jszip`), **images/screenshots via local OCR** (`tesseract.js`), clipboard image paste, shell drag-and-drop overlay, and Google Drive links (`server/import/driveLinkService.ts`).
  - Extracts code **locally with zero LLM tokens**, supports optional syntax preview checks, and lets users review before inserting into the workspace.
- **Unified Export Modal (`src/components/modals/ExportModal.tsx`, `max-w-[min(440px,calc(100vw-16px))]`, `rounded-lg`)** — Single entry point (Header Export button, File Rail `Export...`, or `Ctrl+K` Command Palette):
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
> **V3 Soft Glass Amendment (User-Approved)**: Soft Glass chrome is now permitted strictly under these zero-lag guardrails (`src/index.css`):
> - **Strict 4-Panel Blur Budget**: `.v3-glass-chrome` / `.v3-glass-dock` may be applied only to **`TopBar`**, **`FileRail`**, **`AiRail`**, and **`BottomDock`** (plus the frosted **`AuthModal`** card while mounted). **Zero `backdrop-filter` or translucency behind the Monaco code editor canvas (`CodeEditor.tsx`).**
> - **Readability Floor**: `--glass-bg-dock` maintains **`88%` dark / `90%` light opacity (`>=85%`)** so terminal logs remain crisp in both themes; zero hardcoded dark backgrounds in Light mode.
> - **GPU-Only Micro-Motion**: `.v3-panel-enter` (`180ms`), `.v3-run-shimmer`, `.v3-pulse-pass` / `.v3-pulse-fail`, `.v3-interactive`, and `.v3-aurora-bg` animate **`transform`/`opacity` only** (never `backdrop-filter`/`blur()`). `.v3-aurora-bg` is a pure-CSS radial gradient mounted **exclusively inside `AuthModal`** so zero animation loops run while coding (no WebGL shaders, no canvas loops).
> - **Mandatory Accessibility & Performance Switches**: `html.solid-mode` disables `backdrop-filter` and snaps chrome back to opaque semantic surfaces (`--bg-surface` / `--bg-elevated`); `html.reduced-motion` and `@media (prefers-reduced-motion: reduce)` disable all motion animations while keeping instant state indicators.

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
