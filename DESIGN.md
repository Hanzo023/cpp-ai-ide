# DESIGN.md — C++ AI Studio (v4 · Precision Instrument)

> **Purpose:** Single source of truth for UI, typography, color tokens, layout density, and AI UX in `C++ AI Studio` (`Hanzo023/cpp-ai-ide`). Every human contributor and AI coding agent must follow this file strictly before adding or modifying any UI surface.

---

## 1. Visual Philosophy & Product Identity

**C++ AI Studio** is a **precision engineering instrument**, not a marketing SaaS dashboard and not a generic AI wrapper.

- **Reference lineage:** Linear (dark-first quiet chrome, keyboard velocity, strict density), Zed (matte high-FPS editor canvas, progressive disclosure), Raycast (cool blue-black foundations, paired inset/outer hairline depth), and Vercel (monochrome hierarchy where **color = state/meaning**).
- **One product, two focused workspaces:**
  1. **Code Studio** — Distraction-free C++/polyglot editor, compiler diagnostics, GDB/MI debugger, and test runner.
  2. **Research Lab** — Local-first PDF/note workspace for CS coursework, specs, and study notes that link directly into Code Studio.
- **Subtractive polish rule:** Before adding a pill, badge, button, or card to the screen, ask what can be **removed, merged, or moved behind `Ctrl+K` / a popover**. Real tools feel calm because non-essential controls stay out of sight until needed.

---

## 2. Color System & Semantic Tokens

Dark-first, cool-slate obsidian foundation. **Never use pure `#000000` backgrounds or pure `#FFFFFF` body copy.** Reserve accent color strictly for active selection, primary execution, and keyboard focus—never for large decorative fills.

### Surfaces (4-Step Elevation Ladder)
| Token | Hex / Value | Role |
| :--- | :--- | :--- |
| `--bg-shell` | `#080A0D` | Outer app frame, recessed segmented-control wells |
| `--bg-canvas` | `#0B0E13` | Primary matte editor & document reading canvas (zero blur) |
| `--bg-surface` | `#10141B` | Docked panels, sidebars, top bar, cards |
| `--bg-elevated` | `#161B24` | Popovers, menus, inputs, hoverable cards, user chat bubbles |
| `--bg-hover` | `rgba(255, 255, 255, 0.045)` | Subtle interactive row/button hover |
| `--bg-active-row` | `rgba(56, 189, 248, 0.10)` | Active file row, selected tab, active context chip |

### Borders & Paired Hairline Depth
| Token | Value | Role |
| :--- | :--- | :--- |
| `--border-subtle` | `rgba(255, 255, 255, 0.075)` | Standard panel dividers, card outlines, input frames |
| `--border-strong` | `rgba(255, 255, 255, 0.14)` | Focused inputs, popovers, modal frames |
| `--inset-highlight` | `inset 0 1px 0 rgba(255, 255, 255, 0.05)` | Subtle top edge on elevated surfaces and primary buttons |

### Typography Colors (WCAG AA ≥ 4.5:1)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--text-primary` | `#E6EDF5` | Headings, active labels, code-adjacent UI copy, AI responses |
| `--text-secondary` | `#9BA7B8` | Secondary labels, inactive nav tabs, descriptions |
| `--text-muted` | `#667385` | Timestamps, counts, placeholders, keyboard hints |

### Accent & Status (Color = Meaning Only)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--accent` | `#38BDF8` | Primary CTA (`Run`, `Send`), active mode indicator, focus rings, clickable citations |
| `--accent-fg` | `#06131F` | High-contrast text on solid `--accent` buttons |
| `--accent-subtle` | `rgba(56, 189, 248, 0.12)` | Active chip / selected pill background |
| `--status-success` | `#34D399` | Passed tests, clean compile, connected/free key dot |
| `--status-warning` | `#F59E0B` | Compiler warnings, rate-limit countdown, storage ≥ 80% |
| `--status-error` | `#F87171` | Compile/runtime errors, destructive actions, storage full |

### Soft Glass Budget (Performance-First)
- **Matte forever:** Code editor (`Monaco`), terminal/console, PDF canvas, and main Research Lab grid must **never** use `backdrop-filter`. Keep scrolling and typing locked at 60–120fps.
- **Glass allowed only on transient chrome:** Command palette (`Ctrl+K`), dropdown popovers, floating AI drawer, and modals (`background: rgba(16, 20, 27, 0.84); backdrop-filter: blur(12px);`).
- **Solid Mode fallback:** Honor `prefers-reduced-transparency` and the in-app Solid Mode toggle by replacing translucent surfaces with opaque `--bg-elevated`.

---

## 3. Typography & Rhythm

Two font families only. Never mix extra display fonts or decorative serif fonts into the IDE.

| Role | Family | Size / Line-Height | Weight | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Workspace Title** | `Geist Sans`, `Inter`, sans-serif | `18px` / `1.3` | `600` | Tight tracking `-0.02em` |
| **Section Heading** | `Geist Sans`, `Inter`, sans-serif | `13px` / `1.4` | `600` | Sentence case, never all-caps shouting |
| **UI Body / Controls** | `Geist Sans`, `Inter`, sans-serif | `13px` / `1.45` | `400`–`500` | Crisp, compact, single-line buttons |
| **AI Chat Prose** | `Geist Sans`, `Inter`, sans-serif | `13.5px` / `1.58` | `400` | Comfortable reading measure (`≤ 62ch`) |
| **Metadata / Micro** | `Geist Sans`, `Inter`, sans-serif | `11.5px`–`12px` / `1.35` | `500` | Always pair numbers with `tabular-nums` |
| **Code / Paths / Shortcuts** | `Geist Mono`, `IBM Plex Mono`, monospace | `12px`–`13px` / `1.5` | `400`–`500` | Inline code, `[Line 14]`, `[p.7]`, `Ctrl+K` |

- **Spacing grid:** Strict `4px` base unit (`4, 8, 12, 16, 20, 24, 32`).
- **Radii scale:** `4px` (inline code/citations), `6px` (buttons, chips, rows), `8px` (inputs, user messages, small cards), `10px` (panels, popovers, modals). Never mix pill-shaped (`9999px`) CTAs with boxy `4px` buttons in the same toolbar.

---

## 4. Top Bar & Navigation Discipline (Zero Chrome Sprawl)

The top bar is a **44px** strip (`h-11`). It is **not** a dumping ground for secondary features or admin flags.

### Hard Top-Bar Budget
- **Left zone (max 3 items):**
  1. Compact brand mark (`C++ Studio` — no version badges or marketing tags).
  2. Segmented mode switch: `Research Lab` | `Code Studio`.
  3. *(Code Studio only)* Active file/standard/compiler pill.
- **Right zone (max 4 items):**
  1. *(Code Studio only)* Primary `Run` button (`Ctrl+Enter`).
  2. `Sync` status button (icon + quiet status dot; auto-sync toggle & manual actions live inside its popover).
  3. `AI` rail toggle (`Ctrl+Shift+A`).
  4. Account avatar button — houses **Settings**, **Storage**, **Forum**, **Updates/Changelog**, and **Admin controls** (e.g., Maintenance toggle) in a clean categorized popover.
- **Progressive disclosure rules:**
  - **Forum** and **Updates** are secondary destinations: reachable from the Research Lab overview, the Account menu, or `Ctrl+K`—never competing with `Run` and `AI` in the Code Studio top bar.
  - **Admin-only status (`Maintenance ON`)** must never sit as a bright orange pill in the normal toolbar; when active, show a slim `28px` system notice strip or a quiet status indicator inside the Account menu.

---

## 5. Research Lab Layout & Density Rules

Eliminate dead dark voids and oversized empty cards.

- **Centered readable container:** `max-w-[1120px]` with `px-6 py-5` on desktop, collapsing cleanly to `px-4 py-4` on tablet/mobile.
- **Header row:** Single horizontal bar with title + compact inline stats (`2 folders · 0 PDFs · 19 code files` in `12px` `--text-muted` `tabular-nums`) on the left, and at most **3 quiet actions** on the right (`New Folder`, `Upload PDF`, `Search Ctrl+K`). Do **not** duplicate the mode switch with a bright cyan `Switch to Code Studio ->` button when the top bar already has `Research Lab | Code Studio`.
- **Folder Grid:** `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3`. Fixed compact card height (`148px`–`164px`) with subtle folder-tab silhouette, crisp `1px` border, and hover-revealed secondary actions (`+`, `⋮`) so resting cards stay quiet.
- **Balanced Lower Section (No Empty Viewport Void):**
  - Use a responsive `2-column` split (`grid-cols-1 lg:grid-cols-12 gap-4`): `Recent Code Files` (`lg:col-span-7`) and `Active Discussions` / `Quick Notes` (`lg:col-span-5`).
  - Dense scannable rows (`h-9` / `36px` desktop, `min-h-[44px]` touch): filename in monospace, quiet language tag, relative timestamp (`tabular-nums`), and a subtle hover arrow (`->`) instead of repeating `Open in Code Studio ↗` buttons on every single row.
- **Designed Empty States:** One crisp line of muted copy + one inline ghost button (e.g., `Drop a PDF or create a note to start this folder`). Never render huge empty dashed boxes taller than the content around them.

---

## 6. AI Sidebar & Assistant UX (Anti-Slop Rules)

The AI sidebar is the fastest place for an app to look like "AI slop" if context, formatting, or tone leaks.

### Strict Mode Isolation
- **Code Studio (`appMode === 'code'`):**
  - Modes: `Chat` | `Auto-Fix` | `Tutor`.
  - Context chips: `@activeFile.cpp`, `+ Selection`, `+ Errors (N)`, `+ Terminal` (only when non-empty).
  - Prompt hints: concrete C++/debugging tasks.
- **Research Lab (`appMode === 'lab'`):**
  - Modes: `Chat` | `Tutor` (hide `Auto-Fix`, which is C++ compiler repair).
  - Context chips: **only** document grounding (`+ Doc`, active/pinned PDFs & notes, token meter). **Never** auto-attach `@module8_1_1.cpp` or `+ Errors (0)` while the user is in Research Lab.
  - Prompt hints: concrete PDF/note study tasks.

### Anti-Slop AI Microcopy & Persona
- **Never self-announce:** Ban boilerplate openings like *"Hello! I am your Principal Systems & Polyglot Code Engineer embedded inside C++ AI Studio."* Start directly with the answer or a 1-sentence helpful reply.
- **No fluff or fake enthusiasm:** Never output *"Great question!"*, *"Certainly!"*, *"Let's dive in!"*, or robotic recaps.
- **Complete Markdown rendering:** Render **bold**, *italics* (`*text*` / `_text_`), inline `` `code` ``, fenced code blocks (with Copy / Insert), bullet/numbered lists, tables, clickable `[Line X]` anchors, and clickable `[p.X]` document citations. **Raw `*asterisks*` or unparsed markdown tokens are a P1 visual bug.**

### Header & Composer Hygiene
- **Single calm header row:** `Threads (N)` on left; quiet `Free` dot (green dot + text, no heavy box), `Clear`, `Float`, `Collapse` icon buttons on right.
- **No idle status pills:** Never show `Watchdog Ready` or `AI Online` badges when nothing is wrong; surface alerts only when actionable.
- **Composer:** Crisp `1px` `--border-strong` frame, `8px` radius, subtle `--accent` focus ring, `Enter` to send / `Shift+Enter` newline, and `/` slash-command popover.

---

## 7. Motion, Sound & Responsiveness

- **Fast, utilitarian motion:** `120ms–160ms` `cubic-bezier(0.2, 0, 0, 1)` on `opacity` and `transform` only. Never bounce, pulse, or animate layout properties (`width`, `height`, `top`).
- **Reduced motion:** Respect `prefers-reduced-motion: reduce` and the in-app Reduced Motion toggle globally.
- **Breakpoints:**
  - Desktop (`≥ 1280px`): Docked rails with `1px` resizable splitters.
  - Tablet Landscape (`768px–1279px`, e.g., Xiaomi Pad 8): Mutually exclusive overlay drawers so the editor or PDF reader keeps 100% width.
  - Mobile (`< 768px`): `44px` minimum touch targets, bottom nav bar in Code Studio, compact single-row AI header.

---

## 8. The 12 Hard Don'ts (Agent Guardrails)

Any PR or agent edit violating these rules must be rejected and refactored:

1. **Don't** use purple/pink/rainbow gradients, neon glow halos, or decorative mesh backgrounds anywhere in the app.
2. **Don't** put emojis in UI chrome, buttons, tabs, empty states, or headings (use `lucide-react` `1.75px` stroke icons only).
3. **Don't** apply `backdrop-filter: blur()` to the code editor, terminal, PDF viewer, or scrolling lists.
4. **Don't** exceed the Top Bar budget (max 3 left, max 4 right) or add admin/debug pills permanently to the main bar.
5. **Don't** duplicate navigation buttons (e.g., a giant `Switch to Code Studio ->` button when the top bar already has a `Code Studio` tab).
6. **Don't** repeat identical text buttons on every list row (`Open in Code Studio ↗` × 6); make the whole row clickable with a quiet hover affordance.
7. **Don't** leak Code Studio context (`@file.cpp`, `+ Errors (0)`, `Auto-Fix`) into Research Lab AI chats.
8. **Don't** let the AI announce its persona or job title in greetings (*"I am your Principal Systems & Polyglot Code Engineer..."*).
9. **Don't** ship partial Markdown parsers that leave raw `*italics*` or `###` tokens visible in chat messages.
10. **Don't** use marketing filler copy (*"Supercharge your workflow"*, *"AI-powered magic"*, *"Welcome back, superstar!"*).
11. **Don't** invent one-off hex colors or arbitrary spacing values outside the tokens in Sections 2 & 3.
12. **Don't** leave unaligned vertical voids or cards with wildly mismatched visual weight on overview screens.

---

## 9. Pre-Merge UI Audit Checklist

Before committing any UI change, verify:
- [ ] **Colors:** Every surface, border, and text color uses CSS custom properties from Section 2.
- [ ] **Density:** Rows are scannable (`36px–40px` desktop, `44px` touch) with `tabular-nums` on all numbers.
- [ ] **Top Bar:** Still within the 3-left / 4-right budget at `1440px`, `1280px`, and `390px`.
- [ ] **Mode Isolation:** Switching between `Research Lab` and `Code Studio` never leaks stale context chips or wrong mode tabs.
- [ ] **Markdown & Copy:** Zero raw markdown syntax, zero emojis in chrome, zero self-announcing AI greetings.
- [ ] **Performance:** Zero `backdrop-filter` on scrolling/editing surfaces; animations `≤ 160ms` on `opacity`/`transform` only.
