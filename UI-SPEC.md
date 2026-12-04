# UI-SPEC.md — Ground-Up C++ Compiler & AI Workbench Design Specification

> **Status**: Architecture & Design Blueprint (Pre-Implementation)
> **Platforms**: Desktop Web (`>=1024px`), Tablet (`768px–1023px`), Mobile Web View (`360px–767px`)
> **Scope Note**: Legacy `android/` wrapper and `@capacitor/*` dependencies are deprecated and scheduled for removal during rebuild.

---

## 1. Domain Paradigm & Benchmark Grounding

This product is a **high-density developer compiler workbench and introspective debugger** paired with a **non-intrusive AI engineering rail**. Every visual and interaction choice optimizes for code legibility, rapid compile-run-inspect feedback loops, and zero chrome bloat.

| Benchmark Product | Pattern Adopted | Pattern Rejected |
|---|---|---|
| **Zed** | `0px` docked pane radii, `1px` crisp structural dividers, compact row heights, `Ctrl+Shift+M` diagnostics table, zero decorative blur/chrome. | Absence of beginner-friendly runtime memory visualization. |
| **VS Code (Compact Density)** | Strict `4px/8px` spatial grid, collapsible activity/sidebars (`Ctrl+B`), bottom dock panel, unified command palette (`Ctrl+K`/`F1`). | Expanding padding bloat, multi-row ribbon clutter. |
| **Compiler Explorer (Godbolt)** | Side-by-side / synchronized source-to-Intel-assembly line highlighting, progressive disclosure of compiler flags & intermediate views, browser-safe shortcuts. | Overlapping floating sub-windows (`GoldenLayout` drag chaos on mobile). |
| **Python Tutor** | Temporal VCR timeline scrubber (`Reset / First / Prev / Play / Next / Last`), call-stack frames + heap reference box-graph, per-step **delta highlighting**. | Hiding raw types/addresses completely (we retain `tabular-nums` types & addresses for C++ learners). |
| **Cursor** | Docked collapsible AI sidebar, `@file` / `Selection` / `Diagnostics` context pills, buffered streaming markdown, explicit **Propose → Diff Review → Accept/Reject** workflow. | Silent/auto-overwrite edits or floating modal chat popups that obscure code. |

---

## 2. Semantic Design Token System (Dark & Light Parity)

**Hard Rule**: **Zero hardcoded hex colors (`bg-[#0...]`, `text-white`, `border-white`) in TSX components.** Every surface, border, text tier, and diff color MUST resolve from semantic CSS custom properties in `src/index.css` and synchronize immediately with Monaco (`workbench-dark` / `workbench-light`).

### 2.1 Color & Surface Tokens

| Token | Obsidian Dark (Default) | Daylight Light | Usage |
|---|---|---|---|
| `--bg-canvas` | `#09090b` | `#ffffff` | Primary editor background & root app shell |
| `--bg-surface` | `#111113` | `#f8fafc` | Docked panels (File Rail, Bottom Dock, AI Rail, Header) |
| `--bg-elevated` | `#18181b` | `#f1f5f9` | Inputs, nested cards, popovers, active segmented pill |
| `--bg-hover` | `#27272a` | `#e2e8f0` | List row hover, icon button hover |
| `--bg-active-row` | `rgba(14, 165, 233, 0.12)` | `rgba(2, 132, 199, 0.10)` | Active file row, active diagnostic row |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | `rgba(15, 23, 42, 0.09)` | `1px solid` pane dividers, card edges, table rules |
| `--border-strong` | `rgba(255, 255, 255, 0.16)` | `rgba(15, 23, 42, 0.18)` | Focused inputs, active splitter handle, modal frames |
| `--text-primary` | `#f4f4f5` | `#0f172a` | Body copy, headings, active tabs (min contrast >= 12:1) |
| `--text-secondary` | `#a1a1aa` | `#475569` | Labels, metadata, inactive tabs (min contrast >= 4.5:1) |
| `--text-muted` | `#71717a` | `#64748b` | Placeholders, disabled labels, line-number gutters |
| `--accent` | `#0ea5e9` | `#0284c7` | Primary CTA (`Run`), active tab indicator, focus ring |
| `--accent-fg` | `#ffffff` | `#ffffff` | Text/icon on solid `--accent` button |
| `--status-success` | `#22c55e` | `#16a34a` | `exit: 0`, local disk synced, accepted diff |
| `--status-warning` | `#eab308` | `#ca8a04` | Compiler warnings, unsaved dirty dot, un-synced state |
| `--status-error` | `#ef4444` | `#dc2626` | Compiler errors, runtime crashes, memory leaks, `Stop` |
| `--diag-foreign` | `#a855f7` | `#9333ea` | Cross-language mismatch wavy underlines, ruler ticks, `Foreign Syntax` pill ONLY |
| `--diag-foreign-bg` | `rgba(168, 85, 247, 0.14)` | `rgba(147, 51, 234, 0.10)` | Subtle row/line tint for foreign-language mismatch diagnostics |
| `--diff-add-bg` | `rgba(34, 197, 94, 0.14)` | `rgba(22, 163, 74, 0.12)` | Added lines in AI diff preview |
| `--diff-del-bg` | `rgba(239, 68, 68, 0.14)` | `rgba(220, 38, 38, 0.12)` | Removed lines in AI diff preview |

> **Scope Guard for `--diag-foreign`**: Violet is reserved exclusively for semantic cross-language syntax markers (`foreign_syntax`), keeping it visually unmistakable from Red (`--status-error`) compiler errors and Yellow (`--status-warning`) warnings without introducing purple surface gradients or blobs.

### 2.2 Typography, Density & Geometry Scale

- **UI Sans**: `'Inter', system-ui, -apple-system, sans-serif` (`-webkit-font-smoothing: antialiased`).
- **Code & Telemetry Mono**: `'JetBrains Mono', 'Fira Code', 'Cascadia Code', ui-monospace, monospace` with `font-variant-numeric: tabular-nums` enforced on line numbers, execution timings, memory addresses, step counters, and problem tables.
- **Modular Type Scale**:
  - `11px` (`leading-4`): Micro badges, keyboard shortcut chips (`kbd`), table headers.
  - `12px` (`leading-4`): Panel headers, file tree rows, status telemetry, toolbar controls.
  - `13px` (`leading-5`): AI chat prose, settings labels, command palette items.
  - `14px` (`leading-[1.55]`): Monaco editor desktop code (`15px` on mobile touch viewports; `16px` minimum on all `<input>` / `<textarea>` below `768px` to prevent Safari/Chrome auto-zoom).
- **Spatial Grid (Strict `4px` / `8px` Increments)**:
  - Header height: `40px` desktop (`44px` touch-friendly mobile header).
  - Row height (file tree / diagnostics / threads): `28px` desktop (`44px` minimum hit area on `<768px`).
  - **Radius Discipline**:
    - Docked panes (Left Rail, Editor, Bottom Dock, Right AI Rail): `0px` (`rounded-none`).
    - Buttons, pills, inputs, code cards: `4px–6px` (`rounded` / `rounded-md`).
    - Floating overlays (Command Palette, Settings, PDF Export modal): `8px` (`rounded-lg`) with crisp `1px solid var(--border-strong)` and subtle ambient shadow (`0 8px 24px rgba(0,0,0,0.28)` dark / `0 8px 24px rgba(15,23,42,0.10)` light). **Zero `rounded-2xl`, `rounded-3xl`, `backdrop-blur-2xl`, or `shadow-2xl`.**

---

## 3. Responsive Layout Architecture & Collapsible Workspace Mechanics

### 3.1 Desktop Layout (`>= 1024px`)

```text
+---------------------------------------------------------------------------------------------------+
| [Files] workspace/3.cpp  | [C++23 v] [> Run] [Step] [Single|Multi] | [Local PC] [0E 0W] [Export] [Theme] [AI] |
+----------------+---------------------------------------------------+------------------------------+
| FILES (240px)  |  main.cpp *  |  3.cpp [x]  |  +                   | AI RAIL (340px)              |
| [+] [Up] [Exp] +---------------------------------------------------+------------------------------+
|                |  1  #include <iostream>                           | Watchdog: OK                 |
| > 1.cpp        |  2  using namespace std;                          | [Threads] [Gemini 3.8]       |
| * 3.cpp        |  3  int main() {                                  +------------------------------+
|   7.cpp        |  4      cout << "Enter x: ";                      | Stream Chat                  |
|                |  5      int x; cin >> x;                          | - Thinking v                 |
| Storage:       |  6  }                                             | - Search/Repl Diff Review    |
| [Disk | Sandbx]|                                                   |   [Preview] [Accept|Reject]  |
|                +=================== DRAG / COLLAPSE ===============+------------------------------+
|                | [Console] [Problems (0)] [Step & Memory] [ASM] [v]| @3.cpp +Sel                  |
|                | Enter x: [42______] [Send]                        | [Composer...]                |
+----------------+---------------------------------------------------+------------------------------+
```

### 3.2 Pull-Up / Pull-Down & Complete-Collapse Workspace Contract

Users can enter **100% distraction-free coding** by dragging or toggling any peripheral pane to **completely collapsed (`0px`)**:

| Pane | Default Size | Drag Range | Complete Collapse Behavior | Reopen Mechanism |
|---|---|---|---|---|
| **Left File Rail** | `240px` | `180px – 380px` | Collapses completely to `0px` (no 36px dead strip wasting width unless user pins rail). | Header `[Files]` toggle (`Ctrl+B`) or Command Palette. |
| **Bottom Inspection Dock** | `240px` | `0px` or `120px – 75% viewport` | Dragging below `72px` snaps cleanly to **collapsed (`32px` thin tab bar)** OR **full hide (`0px`)** in Focus Mode (`Ctrl+J` / `Ctrl+\`). | Clicking any collapsed dock tab (`Console`, `Problems`, `Step & Memory`, `Assembly`, `SQL Results`, `Live Preview`), dragging the `32px` header grip up, or pressing `Ctrl+J`. |
| **Right AI Rail** | `340px` | `280px – 520px` | Collapses completely to `0px`. | Header `[AI]` toggle (`Ctrl+Shift+A`) or `Ask AI` action from Problems/Console. |
| **Zen / Focus Mode (`Ctrl+\`)** | Inactive | — | Collapses Left Rail, Bottom Dock, and Right AI Rail simultaneously, maximizing Monaco editor to full viewport below the `40px` (or auto-compact) header. | `Ctrl+\` or `Esc` (when no modal/drawer open) or header `[Exit Focus]` pill. |

**Splitter Ergonomics**:
- `1px` visible border (`--border-subtle`) with an invisible `8px` pointer hit zone (`touch-action: none`) centered on the seam.
- Highlights in `--accent` on hover/active drag; **double-click / double-tap** resets to default size (`240px` / `240px` / `340px`).
- Bottom Dock header bar stays draggable vertically so users can pull the dock **up** (`60–75%` height for deep Memory/Assembly inspection) or push it **down** to collapse smoothly.

### 3.3 Tablet (`768px – 1023px`) & Mobile Web View (`360px – 767px`)

- **Tablet (`768×1024`)**:
  - Central Monaco Editor + Pull-Up/Down Bottom Dock occupy `100%` width.
  - Left File Rail and Right AI Rail render as **slide-over drawers** (`max-w-[320px]`, `1px` border, opaque `--bg-surface`, backdrop scrim) triggered from header toggles.
- **Mobile Web View (`360×800`, `390×844`, `430×932`)**:
  - **Single-Viewport Refolding**: Below `768px`, multi-pane splits collapse into a **single active pane** anchored by a `52px + env(safe-area-inset-bottom)` fixed bottom navigation bar: `Code` | `Console` | `AI` | `Files`.
  - **Compact Mobile Header (`44px`)**: Only `[Language/Std Pill]` · `[Primary Run]` · `[Overflow/Tools Sheet (...)]`. Secondary actions (Step Debug, Single/Multi, Runtime Environment badge, Storage Mode, Theme, Unified Export for PDF/`.docx`/ZIP, Command Palette) live cleanly inside a bottom sheet (`max-w-[calc(100vw-16px)]`) with `44px` rows.
  - **Mobile Editor Ergonomics**: Optional toggleable **Quick Symbol Bar** (`Tab`, `{`, `}`, `(`, `)`, `;`, `<`, `>`, `*`, `&`, `//`) pinned directly above the bottom nav / software keyboard when the `Code` tab is active, keeping touch targets `>= 44×44px` height/width or `40px+` scrollable keys with `touch-action: manipulation`.
  - **Zero Clipping Invariants**: `100dvh` root shell, `min-w-0` on all flex children, `truncate` on file paths/labels, zero horizontal page overflow (`scrollWidth <= innerWidth`), zero whole-app `zoom` or `transform: scale()`.

---

## 4. Workbench Views, Progressive Disclosure & State Machines

### 4.1 Unified Top Command Bar (`40px` Desktop / `44px` Mobile)

Keep top-level controls strictly minimal (~8 purposeful slots max):
1. **Left**: Sidebar toggle (`Ctrl+B`) + Active Workspace/File breadcrumb (`workspace/main.cpp`) + searchable **Language/Runtime pill** (`Ctrl+Shift+L`) covering executable **C++, C, Python, JS/TS, SQL, HTML/CSS/JS, Universal Pseudocode**, capability-detected **Java / Go / Rust / C#**, and 30+ Monaco syntax-highlighted languages.
2. **Center**:
   - **Standard / Dialect Pill** (contextual: `-std=c++23` with `C++17 / C++20 / C++23 / C++26` when in C++; Dialect selector `Universal | Cambridge IGCSE | IB | French | Textbook` when in Pseudocode).
   - **Primary `Run` CTA** (`Ctrl+Enter`) — switches cleanly to `Stop` (`red`) while running.
   - **Secondary `Step` CTA** (`Ctrl+Shift+D`) — compiles with `-g -O0` (or Pseudocode stepper) and opens `Step & Memory` tab.
   - **Scope Toggle** (only shown when workspace has `>= 2` `.cpp` files): `Single` vs `Multi`.
3. **Right**:
   - **Runtime Environment Indicator** (single calm pill sourced from `GET /api/capabilities`: `Local PC`, `Cloud Docker`, or `Browser-Only` — zero pulsing ping dots or legacy failover jargon). Clicking opens a compact popover listing detected toolchains (`g++`, `gdb`, `python3`, `sqlite`) and active storage mode.
   - **Diagnostics Badge** (`0E · 0W` + optional violet `Foreign` count — clicking toggles/jumps to `Problems` tab).
   - **Unified Export Trigger** (opens single `Export` dialog for **PDF**, **Word `.docx`**, **ZIP**, or single-file download — zero duplicated export buttons across editor/tree/header).
   - **Theme Toggle** (`Dark` / `Light`) + **Settings** (`Ctrl+,`) + **Command Palette** (`⌘K`) + **AI Rail Toggle** (`Ctrl+Shift+A`).

### 4.2 Left File Rail & Storage Switcher

- **Header**: `FILES` + Storage Mode Pill (`Disk: workspace/` | `Browser: IndexedDB`) + 3 compact icon actions: `New File`, `Upload / Open`, `Export...` (routes to the unified Export dialog).
- **File List**: Flat or folder-grouped rows with language extension glyph, truncated filename, dirty indicator (`•`), and hover/focus actions (`Rename`, `Delete` with non-blocking confirmation).
- **Browser Sandbox vs Local Disk**: Switching mode updates the badge explicitly so users always know whether edits write to `workspace/` on disk (available in `Local PC` mode) or browser `IndexedDB` (default in `Cloud Docker` / `Browser-Only` modes).

### 4.3 Center Multi-Tab Editor

- **True Tab Bar (`32px`)**: Open file tabs with dirty dot, middle-click/close `×`, horizontal scroll (`no-scrollbar`) without overflowing viewport, and `+` new file button.
- **No Floating Occlusion**: Ban the legacy bottom-right floating red error overlay (`CodeEditor.tsx:660`). Show inline Monaco squiggles (`Error`/`Warning`) from SARIF 2.1.0 + clickable gutter/status indicators (`Ask AI` action inside hover tooltip and Problems row).
- **Cross-Language Mismatch Highlighting (`--diag-foreign`)**:
  - When `detectForeignLanguageSyntax(code, selectedLanguage)` detects constructs belonging to a different language (e.g., Python `def`/`elif`/`print()` inside a C++ file, or `cout <<` inside Python), render a **distinct Violet wavy underline (`--diag-foreign`)** via Monaco `deltaDecorations` + overview ruler tick + subtle `--diag-foreign-bg` line highlight—visually unmistakable from Red (`--status-error`) compiler diagnostics.
  - Hovering the decoration or viewing its non-blocking inline hint surfaces two 1-click actions: **`Switch to <Detected Lang>`** and **`Convert with AI`** (which triggers an AI `SEARCH/REPLACE` diff proposal in the AI Rail).
- **Bidirectional Sync**:
  - Stepping in `Step & Memory` highlights the active source line (`--accent` left border + tinted row) and shows changed variables inline in the editor margin/gutter or step bar.
  - Hovering/clicking an instruction block in `Assembly` highlights its corresponding source line in Monaco (Godbolt-style).

### 4.4 Bottom Inspection Dock (Pull-Up / Pull-Down, Contextual Tabs)

The Bottom Dock uses progressive disclosure: core tabs (`Console`, `Problems`, `Step & Memory`, `Assembly`) plus contextual language tabs (`SQL Results` when active language is `sql`; `Live Preview` when active language is `html`/web). All tabs share a compact `34px` dock header containing:
- Scrollable tab strip (`overflow-x-auto no-scrollbar`) with semantic Lucide icons and tabular counts (errors + warnings + distinct violet `Foreign` badge if > 0).
- Contextual right utilities: execution badge (`exit 0 · 18ms · C++23`), `Batch stdin` toggle (for pre-filled competitive programming inputs), `Copy`, `Clear`, `Expand/Restore` chevron, and `Collapse Dock` (`×` / `v`).

| Tab | Primary Purpose & UX Behavior | Empty / Idle State | Error / Active State |
|---|---|---|---|
| **Console** | Real-time WebSocket stdout/stderr stream. Renders un-newlined prompts (`cout << "Enter n: ";`) immediately, placing an **inline focusable stdin prompt** right after stdout so `1.cpp`–`12.cpp` interactive `cin` programs feel like a native terminal. Collapsible `Batch stdin` drawer sits cleanly at top when toggled. | `"Ready. Press Ctrl+Enter to compile & run."` | Live streaming text + inline `Enter ↵` input when process waits on stdin; formatted `stderr` block with `Ask AI to Explain` button on non-zero exit. |
| **Problems** | Structured **SARIF 2.1.0** diagnostic table (`Severity`, `Rule ID`, `Location`, `Message`, `Action`) plus a dedicated **`Foreign Syntax`** category section/filter styled with `--diag-foreign` badges. All temp build paths stripped before display. Clicking any row jumps Monaco to `line:col`. | `"No compiler diagnostics or language mismatches."` | Filterable by `All / Errors / Warnings / Foreign Syntax`; compiler rows include `Fix with AI`; `Foreign Syntax` rows include 1-click **`Switch to <Lang>`** and **`Convert with AI`** buttons. |
| **Step & Memory** | **GDB (`-i=mi`) / Pseudocode Stepper** with **Python-Tutor VCR Deck** (`Reset`, `First`, `Prev`, `Play/Pause`, `Next`, `Last`, timeline slider, `Step X / Y · Line Z`). Below deck: 2-column grid (1-col `<768px`): **Call Stack Frames** (variables, types, addresses, **delta highlight** on mutated values) & **Heap Allocations** (pointer target arrows, freed/unfreed state). | `"Run Step Debug (Ctrl+Shift+D) to trace stack frames, pointers, and line-by-line state."` | Highlighted mutated variable chips (`sum: 0 -> 15`), active frame badge, unfreed leak warning in `--status-error`. |
| **Assembly** | **Godbolt-style Intel ASM (`-S -masm=intel`)** viewer with source-line mapping badges (`L04`), filter toggles (`Hide directives`, `Demangle`), and synchronized hover/click highlight with Monaco. | `"Compile C/C++ to inspect Intel x86-64 assembly."` | Clean monospace listing with alternating subtle source-group tinting so users see which C++ line emitted which instructions. |
| **SQL Results** *(contextual: `sql`)* | High-density tabular query output grid (`tabular-nums`, sticky column headers, horizontal scroll inside dock, multi-statement result selector, row count + execution ms badge). | `"Execute SQL statements (Ctrl+Enter) to inspect result tables."` | Clean grid with `NULL` muted badges and CSV/JSON copy action; syntax/runtime errors shown inline above grid. |
| **Live Preview** *(contextual: `html`)* | Strictly sandboxed `<iframe sandbox="allow-scripts">` rendering HTML/CSS/JS with viewport preset switcher (`Fit | 375px | 768px | 1280px`) using `ResizeObserver` proportional scaling (never whole-app zoom) + toggleable mini preview console (`log` / `error`). | `"Edit HTML/CSS/JS and run or auto-refresh preview."` | Live isolated preview frame + error banner if runtime script throws inside sandbox. |

### 4.5 Right AI Rail (`320px–520px`, Collapsible)

1. **Watchdog Status Strip (Non-Blocking, `28px`)**:
   - Powered by debounced `gemini-3.5-flash-lite` checks on pause/edit.
   - Quiet when clean (`Watchdog: Clean`); when a subtle logic/runtime trap is spotted (e.g., `(a + b) / 2` integer division in `7.cpp`), displays a slim 1-line amber notice (`L08: Integer division truncates float result`) with `View` / `Dismiss` buttons—never interrupts typing or opens modals.
2. **Header & Controls (`36px`)**:
   - Thread switcher button (`Threads (N)` -> compact slide-over thread list backed by `IndexedDB` with search, rename, delete, `+ New Thread`), Provider/Model pill (`Gemini 3.8 Flash` + `Thinking: Low | Med | High` selector), and Collapse Rail (`×`).
3. **Streaming Chat Stream**:
   - User messages: clean right-aligned or compact full-width neutral card with attached `@` context chips.
   - Assistant messages:
     - **Collapsible `Thinking` Accordion**: Streams reasoning tokens cleanly inside a muted monospace sub-block (`Thinking...` -> collapses or stays toggleable once final answer arrives).
     - **Buffered Markdown & Code Blocks**: Clean syntax-formatted code blocks with `Copy` and `Insert at Cursor` (only for snippets), plus clickable `[Line X]` anchors that scroll and highlight Monaco.
     - **Strict Diff Review Card (`SEARCH/REPLACE` + SHA-256 Verified)**:
       - Displays target filename + unified/inline diff (`--diff-add-bg` / `--diff-del-bg`) and a button to **`Preview in Editor`** (opens Monaco `DiffEditor` side-by-side or inline).
       - Explicit **`Accept`** and **`Reject`** buttons (verified against active file's SHA-256 hash—if file changed since proposal, prompts `Rebase / Regenerate` instead of corrupting code).
     - **Rate-Limit Resilience**: HTTP 429 renders an inline countdown badge (`Rate limited — retrying in 12s`) without throwing raw stack traces.
4. **Pinned Composer**:
   - Context pill row (`@activeFile.cpp` toggle, `+ Selection`, `+ SARIF Errors`, media attachment preview).
   - Auto-growing `<textarea>` (`Enter` sends, `Shift+Enter` newlines) + Attachment upload (`image/pdf/code`) + **Model Thinking Override** (`Low | Med | High`) + **`Send`** (swaps to **`Stop`** button wired to `AbortController` during streaming).

### 4.6 Settings, API Key Vault & Unified Export Dialog

- **Settings Modal (`max-w-[560px]`, `rounded-lg`)**: 3 crisp tabs:
  1. `General`: Theme (`Dark / Light`), Editor font size, Storage mode default (`Disk / Browser`), Auto-run Watchdog toggle.
  2. `AI & Vault`: Provider (`Gemini`, `Claude`, `OpenAI`, `Ollama`), Model dropdown, Web Crypto **Non-Extractable API Key Vault** (masked input, multi-key rotation, custom base URL, zero raw key logging).
  3. `Compiler`: Default C++ standard (`C++17 / C++20 / C++23 / C++26`), extra warning flags (`-Wall -Wextra -Wpedantic`), Pseudocode default dialect.
- **Unified Export Dialog (`max-w-[440px]`, `rounded-lg`)**: One single entry point (Header Export button, File Rail `Export...`, or `Ctrl+K` Command Palette — **zero duplicated PDF/DOCX buttons across toolbars**). Supports:
  - **PDF (`.pdf` via `jspdf`)** — clean A4 print-safe layout
  - **Word Document (`.docx` via `docx`)** — structured source/output document
  - **Workspace ZIP (`.zip` via `jszip`)** & **Raw Source Download**
  - Configurable checkboxes: `Include line numbers`, `Include compiler stdout/stderr`, `Force Light Print-Safe theme`.

---

## 5. Keyboard-First Ergonomics (Browser-Safe Shortcut Map)

All editor/workbench shortcuts avoid overriding browser-native tab/address-bar bindings (`Ctrl+L`, `Ctrl+T`, `Ctrl+W`, `Ctrl+N` when outside editor unless handled safely via Palette):

| Action | Shortcut | Notes |
|---|---|---|
| **Command Palette** | `Ctrl+K` / `F1` | Unified fuzzy finder for files, languages, standards, and actions |
| **Compile & Run** | `Ctrl+Enter` | Runs active file/project; opens Console if dock collapsed |
| **Step Debug & Memory** | `Ctrl+Shift+D` | Compiles `-g` and opens `Step & Memory` tab |
| **Toggle Left File Rail** | `Ctrl+B` | Collapses/expands File Explorer to `0px` |
| **Toggle Bottom Dock** | `Ctrl+J` | Pulls up / collapses Terminal, Problems, Step, ASM dock |
| **Toggle Right AI Rail** | `Ctrl+Shift+A` | Collapses/expands AI Copilot sidebar |
| **Focus / Zen Mode** | `Ctrl+\` | Collapses all 3 peripheral panels simultaneously |
| **Language / Dialect Picker** | `Ctrl+Shift+L` | Opens searchable multi-language + Pseudocode dialect switcher |
| **Next / Prev Diagnostic** | `F8` / `Shift+F8` | Mirrors Monaco/Zed diagnostic stepping |
| **Save Active File** | `Ctrl+S` | Saves to Disk (`workspace/`) or `IndexedDB` |
| **Stop Run / Stop AI Stream** | `Esc` (contextual) | Aborts active dialog/stream when focused |

---

## 6. Anti-AI-Slop Ban List & Rule Consolidation

### 6.1 Explicit Bans from Legacy Audit

The rebuild **MUST NOT** reintroduce any of the following scrapped files, effects, or anti-patterns:
- **Banned Files/Features**: `LiquidGlassPreflight.tsx`, `GlassReveal21st.tsx`, `PerspectiveTunnel.tsx`, `BackgroundCubesGrid.tsx`, `BackgroundBeams.tsx`, `Card3D.tsx`, `CommandNavbar.tsx`, `LiquidNavbar.tsx` (including `LiquidGlassWaterline` WebGL shader & `NimbusIcons`), `NetworkStatusBadge.tsx` (internal failover matrix exposed to users), `usePerformanceMonitor.ts`, `admin_protocol.ts` hooks, `"Grammar Roast"` novelty tab, and `"21dev / Aceternity"` marketing entries in `CommandPalette` / `TerminalConsole`.
- **Banned CSS/Visual Patterns**: `backdrop-blur-2xl`/`md` glassmorphism, purple-to-cyan gradients, radial glow blobs, `rounded-2xl`/`rounded-3xl` on panels/cards, `shadow-2xl`/`shadow-glow`, `animate-ping`/`animate-bounce` on static badges, Web Audio bubble sound effects, hardcoded dark hex values in TSX, and duplicate `Save / Export` buttons across 3 separate bars.
- **Banned UX Bugs**: Unwired fake CLI (`Warp CLI` writing commands into `stdin`), bypassed safety modals (`Remote Control` toggling without consent), fake voice banner (`speechSynthesis` masquerading as `"Gemini Live Voice"`), blind `String.replace()` AI code overwrites, and floating bottom-right error banners occluding Monaco.

### 6.2 Rule & Spec Consolidation Plan (To Execute During Rebuild)

1. Consolidate `.agents/agents/ui-architect.md` and `.agents/rules/mobile-viewport-architecture.md` cleanly into `.agents/agents/ui-architect.md` (adding light-mode semantic token enforcement, streaming diff UX, and compiler progressive disclosure rules).
2. Remove the duplicate root `ui-architect.md`, delete `android/` and `@capacitor/*` packages from `package.json`, and remove `21st`/`aceternity`/`framer-motion` bloat scripts unless an explicit lightweight motion primitive is needed.

---

## 7. Automated Responsive & Visual QA Gates (Playwright)

Every rebuild PR touching UI must pass automated Playwright verification across all 5 viewport profiles in **both Dark and Light themes**:

| Viewport Profile | Resolution | Required Layout Mode | Automated Gate Invariants |
|---|---|---|---|
| **Small Android** | `360 × 800` | Single-pane + bottom nav | `scrollWidth <= 360`; `0` clipped controls; `>=44px` touch hits |
| **Standard iPhone** | `390 × 844` | Single-pane + bottom nav | `scrollWidth <= 390`; `100dvh` bottom nav visible; `>=55%` editor area |
| **Large Phone** | `430 × 932` | Single-pane + bottom nav | `scrollWidth <= 430`; bottom sheet compiler options unobstructed |
| **Tablet Portrait** | `768 × 1024` | Full-width editor + slide-over drawers + dock | `scrollWidth <= 768`; drawers dismissible; dock pull-up/down works |
| **Desktop Standard** | `1440 × 900` | 3-pane + bottom dock | All 3 peripheral rails collapse to `0px`/collapsed; zero console/page errors |
