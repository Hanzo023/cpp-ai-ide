---
version: "alpha"
name: "Drafting Slate"
description: "Universal anti-slop design system for editorial sites, documentation, SaaS apps, dashboards, and reactive C++/Wasm web notebooks."
colors:
  shell: "#EAEFF4"
  canvas: "#F5F7FA"
  surface: "#FFFFFF"
  surface-subtle: "#EEF1F5"
  surface-sunken: "#E5EAF0"
  border: "#D5DCE4"
  border-strong: "#768291"
  ink: "#14181F"
  ink-muted: "#4A5463"
  primary: "#0E5A64"
  primary-hover: "#0A464E"
  primary-subtle: "#E3F0F2"
  on-primary: "#FFFFFF"
  accent: "#B44318"
  accent-subtle: "#F9ECE7"
  status-success: "#166534"
  status-success-subtle: "#E8F3EC"
  status-warning: "#8A4B08"
  status-warning-subtle: "#FBF2E1"
  status-danger: "#B42318"
  status-danger-subtle: "#FBEAE8"
  status-info: "#184E77"
  status-info-subtle: "#E8F0F6"
  dark:
    shell: "#0A0D11"
    canvas: "#0F1216"
    surface: "#151A21"
    surface-raised: "#1D242E"
    border: "#252E3A"
    border-strong: "#627185"
    ink: "#E6EBF2"
    ink-muted: "#96A3B5"
    primary: "#4EB6C2"
    primary-hover: "#69C5D0"
    on-primary: "#071A1D"
    accent: "#E68A5C"
    status-success: "#5AC47D"
    status-warning: "#E8B24B"
    status-danger: "#F28076"
    status-info: "#76B9E8"
  syntax:
    keyword: "#0B5269"
    type: "#5A3E85"
    string: "#1B663E"
    number: "#9E3F13"
    comment: "#525D6D"
typography:
  display-lg:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "3rem"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  display-md:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "2.25rem"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  heading-1:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  heading-2:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  heading-3:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body-editorial:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "0em"
  body-lg:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  body-md:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.90625rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  ui-compact:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: "0em"
  label-md:
    fontFamily: "Schibsted Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0.01em"
    fontFeature: '"tnum" 1'
  code-md:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0em"
    fontFeature: '"tnum" 1, "zero" 1'
  code-sm:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
    fontFeature: '"tnum" 1, "zero" 1'
rounded:
  none: "0px"
  xs: "3px"
  sm: "6px"
  md: "10px"
  lg: "14px"
  full: "9999px"
spacing:
  zero: "0px"
  xs: "4px"
  sm: "8px"
  gutter: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
  xxxl: "64px"
  topbar-h: "48px"
  sidebar-w: "260px"
motion:
  instant:
    duration: "50ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.0, 0, 0.2, 1)"
  fast:
    duration: "150ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.4, 0, 0.2, 1)"
  enter:
    duration: "250ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.0, 0, 0.2, 1)"
  exit:
    duration: "150ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.4, 0, 1, 1)"
  moderate:
    duration: "300ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.4, 0, 0.2, 1)"
  slow:
    duration: "500ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.4, 0, 0.2, 1)"
  deliberate:
    duration: "800ms"
    delay: "0ms"
    timingFunction: "cubic-bezier(0.0, 0, 0.2, 1)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.ui-compact}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
    typography: "{typography.ui-compact}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.ui-compact}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "36px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    typography: "{typography.ui-compact}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "36px"
  button-danger:
    backgroundColor: "{colors.status-danger}"
    textColor: "{colors.on-primary}"
    typography: "{typography.ui-compact}"
    rounded: "{rounded.sm}"
    padding: "12px"
    height: "36px"
  input-default:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    padding: "10px"
    height: "36px"
  card-default:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: "16px"
  badge-primary:
    backgroundColor: "{colors.primary-subtle}"
    textColor: "{colors.primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "6px"
  badge-success:
    backgroundColor: "{colors.status-success-subtle}"
    textColor: "{colors.status-success}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "6px"
  badge-warning:
    backgroundColor: "{colors.status-warning-subtle}"
    textColor: "{colors.status-warning}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "6px"
  badge-danger:
    backgroundColor: "{colors.status-danger-subtle}"
    textColor: "{colors.status-danger}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "6px"
  badge-info:
    backgroundColor: "{colors.status-info-subtle}"
    textColor: "{colors.status-info}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "6px"
  code-cell:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    typography: "{typography.code-md}"
    rounded: "{rounded.md}"
    padding: "12px"
  cell-gutter:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.code-sm}"
    rounded: "{rounded.none}"
    padding: "8px"
  diagnostic-error-bar:
    backgroundColor: "{colors.status-danger-subtle}"
    textColor: "{colors.status-danger}"
    typography: "{typography.code-sm}"
    rounded: "{rounded.xs}"
    padding: "8px"
  diagnostic-warn-bar:
    backgroundColor: "{colors.status-warning-subtle}"
    textColor: "{colors.status-warning}"
    typography: "{typography.code-sm}"
    rounded: "{rounded.xs}"
    padding: "8px"
  tooltip-dark:
    backgroundColor: "{colors.dark.surface-raised}"
    textColor: "{colors.dark.ink}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xs}"
    padding: "8px"
---

## Overview

A technical drafting desk and bound laboratory monograph: crisp mineral paper, deep carbon ink, hairline structural rules, and one disciplined verdigris-petrol color reserved for primary actions and active state. Calm under extended engineering sessions; structured enough for financial tables, long-form reading, and C++ compilation diagnostics.

Ground every screen in the actual subject matter before styling it. A children's learning app, an institutional ledger, and a WebAssembly C++ notebook do not share the same hero, copy, or visual density—adapt the layout archetype and surface rhythm below while keeping these token ratios, contrast floors, and layout invariants intact.

If the user's explicit brief specifies a brand palette, typeface, or layout direction, the user's brief overrides defaults in this file.

## Colors

Tokens follow a three-tier discipline: base values live in the YAML header above; components reference semantic roles (`surface`, `ink`, `primary`, `status-*`), never arbitrary inline hex literals. Roughly 70% or more of every screen stays neutral canvas, surface, and ink.

- **Canvas & Surfaces (Light):** `shell` (`#EAEFF4`) frames the recessed drafting desk shell, `canvas` (`#F5F7FA`) backs recessed tracks and modal rails, `surface` (`#FFFFFF`) elevates primary content panels, editors, forms, and inputs, `surface-subtle` (`#EEF1F5`) recesses code cells, table headers, and gutters, and `surface-sunken` (`#E5EAF0`) marks active gutters and subtle hover states.
- **Canvas & Surfaces (Dark):** Avoid pure `#000000` for large reading planes to prevent harsh halation. Frame the outer shell at `dark.shell` (`#0A0D11`), anchor the code canvas at `dark.canvas` (`#0F1216`), step up to `dark.surface` (`#151A21`) for panels and modals, and `dark.surface-raised` (`#1D242E`) for popovers, active controls, and tooltips.
- **Primary (`#0E5A64` light / `#4EB6C2` dark):** Deep verdigris-petrol. Reserve it strictly for the primary CTA per view, active navigation indicators, focused selections, and inline links. Never paint decorative hero backgrounds or multi-stop gradients with it. On dark surfaces, pair `dark.primary` with deep `dark.on-primary` (`#071A1D`) text, never white.
- **Accent (`#B44318` light / `#E68A5C` dark):** Drafting burnt ochre. Use sparingly for editorial markers, active breakpoints, or one highlighted data series—never for ordinary buttons alongside `primary`.
- **Borders:** `border` (`#D5DCE4` light / `#252E3A` dark) is for structural hairlines. Interactive controls (inputs, checkboxes, unfocused toggles, select triggers) must use `border-strong` (`#768291` light / `#627185` dark) so control boundaries clear 3:1 non-text contrast against even muted or raised adjacent surfaces.
- **Semantic Status Tokens:** `status-success` (deep green—darkened because green carries higher intrinsic luminance at equal perceived lightness), `status-warning` (deep ochre, never washed-out yellow), `status-danger` (crimson brick for destructive actions and compiler errors), and `status-info` (slate steel for compiler notes and neutral callouts). Use `dark.status-*` on dark surfaces, paired with dark translucent background tints (`12%` opacity on lines/banners, `20%` on gutters) instead of bright pastel fills. Always pair status text with an icon or explicit word—never communicate state by color alone.
- **Syntax & Diff Highlighting:** Use `colors.syntax.*` on light `surface-subtle`; keep comments at AA-readable contrast (`#525D6D`), never faint grey. On dark diff lines, layer translucent tints of solid status colors (`12%` opacity on line backgrounds, `20%` opacity on gutters) rather than opaque dark semantic fills, which overpower syntax tokens. Extend this translucent pattern to inline diagnostic lines in dark mode.
- **Contrast Floor:** Body and UI text must hit at least 4.5:1 (AA) against every surface it actually sits on, including muted/sunken surfaces and active states. Large headings must hit at least 3:1. High-contrast themes target 7:1. When tuning editor syntax palettes further, verify readability with APCA (target Lc 60+ against page and diff backgrounds) while choosing dark hairline borders by step value rather than APCA.

## Typography

Use three coordinated roles and never ship bare `Inter` with system defaults as your sole typographic decision:

1. **Editorial Display (`display-lg`, `display-md`, modal titles):** `Newsreader` (optical sizing enabled, weights 400/500/600 + 400 italic, fallback `Georgia`, `serif`) for auth, maintenance, recovery, release-note, settings section, and export titles. Keep dense toolbars, file trees, and code panes in `Schibsted Grotesk` + `IBM Plex Mono`.
2. **Product & UI Sans (`heading-*`, `body-*`, `ui-compact`, `label-md`):** `Schibsted Grotesk` (weights 400/500/600/700 + 400 italic) bundled via `@fontsource/schibsted-grotesk` so typography stays warm, sharp, and fully self-hosted under CSP `font-src 'self' data:`.
3. **Code & Technical Data (`code-md`, `code-sm`):** `IBM Plex Mono` (weights 400/500/600/700 + 400 italic for syntax comments) with OpenType `"tnum" 1, "zero" 1` for source code, memory addresses, compiler diagnostics, numeric table columns, and timestamps. Default editor size is `15px` (`1.6` line-height) with programming ligatures disabled by default.

### Sizing & Fluidity Rules

- **Context-Specific Base Sizes:** Long-form reading uses `body-editorial` (`1.125rem` / 18px); standard docs and marketing body use `body-lg` (`1rem` / 16px); dashboards and form apps use `body-md` (`0.90625rem` / 14.5px); dense IDE and notebook chrome uses `ui-compact` (`0.8125rem` / 13px).
- **Fluid Display Only, Fixed Body:** In CSS, display titles may scale smoothly with `clamp(2rem, 1.5rem + 2.5vw, 3rem)`. Never make body copy fluid—browser zoom and user font-size preferences must win.
- **Weight & Tracking:** Rely on three weights only (`400` body, `500` UI/labels, `600` headings). Use tight negative tracking (`-0.025em` to `-0.015em`) only on display and heading sizes; reset body copy (16px and smaller) to `0em`.
- **Measure:** As a default readability ceiling, cap prose reading columns at `62ch`–`70ch`. Widen only for data tables, code editors, matrices, and visual outputs.
- **Anti-Tell Rule:** Never color, italicize, or bold a single isolated word inside a headline. Never force all-caps onto ordinary labels, form captions, or eyebrow chrome. Differentiate H1–H3 by size and weight, never by color alone.

## Layout

Build on a `4px` base grid (`xs: 4px`, `sm: 8px`, `gutter: 12px`, `md: 16px`, `lg: 24px`, `xl: 32px`, `xxl: 48px`, `xxxl: 64px`). Stray unscaled values like `13px` or `19px` are prohibited outside optical glyph adjustments.

### Density Modes

Ship density as CSS custom property overrides on `[data-density="compact"]`, never as duplicate component trees. Compact mode trims control padding and vertical cell gaps by one step while preserving minimum legible text sizes and keyboard focus clarity.

### Container Queries & Flex/Grid Bug Prevention

Apply these defensive CSS defaults to every multi-pane app, dashboard, and notebook shell so layouts stay contained when real content arrives:

```css
/* Prevent flex/grid children (code blocks, tables, long paths) from pushing past pane widths */
.pane, .flex-child, .grid-child {
  min-width: 0;
  min-height: 0;
}

/* Prefer inline-size containment on layout wrappers; reserve `size` strictly for fixed-height panes */
.panel-wrapper {
  container-type: inline-size;
  container-name: panel;
}

/* Dynamic viewport height with safe fallback for mobile browser chrome */
.app-shell {
  min-height: 100vh;
  min-height: 100dvh;
}

/* Reserve intrinsic media space to reduce Cumulative Layout Shift (CLS) */
img, video, iframe, canvas.plot-frame {
  max-width: 100%;
  aspect-ratio: var(--intrinsic-ratio, auto);
}

/* Keep focused/targeted controls clear of sticky headers and bottom bars (WCAG SC 2.4.11) */
:target, :focus-visible {
  scroll-margin-top: calc(var(--topbar-h, 48px) + 16px);
  scroll-margin-bottom: 64px;
}

/* Prevent page-level horizontal overflow while letting inner tables/editors scroll intentionally */
.table-scroll, .code-scroll {
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
}
```

- Query containers, not just viewports, for reusable cards, toolbars, and sidebars. Do not dynamically toggle `container-type` in JavaScript; toggle classes or CSS custom properties instead.
- Never apply `container-type` to hundreds of tiny list nodes.
- Do not write selector pairs that cancel each other's spacing (for example, `.section` margin colliding with `.cta` padding). Scope layout spacing on parent flex/grid `gap` rather than child margins.
- Verify every layout at `360px`, `768px`, `1280px`, and `>1400px` with zero unintended page-level horizontal scroll.

### Layering & Z-Index Stack

Never invent arbitrary `z-index` values like `999` or `99999`. Every positioned layer maps strictly to one named scale:

| Layer Token | Value | Permitted Elements |
| --- | --- | --- |
| `--z-base` | `0` | Normal document flow, notebook cells |
| `--z-sticky` | `10` | Table headers, pinned notebook scope lines, sticky cell runbars |
| `--z-header` | `20` | App top bar, fixed toolbars |
| `--z-drawer` | `30` | Sidebars, compiler flags drawer, inspector panels |
| `--z-popover` | `40` | Menus, autocomplete popups, hover diagnostics, tooltips |
| `--z-modal` | `50` | Dialogs, command palette, backdrops |
| `--z-toast` | `60` | Transient notifications (never permanently covering bottom-focused controls) |

### Universal Domain Layout Archetypes

Select one archetype per product surface—never stamp three identical centered card grids across every page:

| Web Type | Shell & Column Structure | Rhythm & Surface Treatment |
| --- | --- | --- |
| **Editorial / Marketing** | Single column capped at `1200px`; hero opens with the most characteristic artifact of the product + 1 headline + 1 primary CTA | Alternate band width, alignment, and subtle surface shifts (`canvas` vs `surface`). Avoid repeating identical 3-column card rows |
| **Documentation / Reading** | 3-column rail: collapsible nav (`260px`), prose (`65ch` default cap), sticky outline (`200px`); collapses cleanly below `1024px` | Flat reading plane on `canvas`; `1px` hairlines separate major sections; code blocks use `surface-subtle` |
| **SaaS Dashboard / Ledger** | Persistent left rail or compact `48px` top bar, primary filter bar, comparison tables first, summary KPIs compact at top | Borders over shadows; tabular numerals right-aligned in every numeric column; no decorative fake sparklines |
| **Interactive C++ / Wasm Notebook & IDE** | Full-bleed `100dvh` flex/grid shell: compact `48px` command bar, collapsible file/outline rail, scrollable notebook canvas (`min-width: 0`) OR resizable split panes (Source, Diagnostics/StdOut, Assembly/Plot/Memory Inspector) | Dense `13px` chrome, `15px` code; hairline dividers only; panes scroll independently inside fixed chrome without shifting sibling panes |

## Elevation & Depth

Use depth strictly to explain stacking relationships—never as a decorative badge of importance on every card.

- **Dense UIs (Tables, Notebooks, Docs):** Use `1px` hairline borders (`border`) and tonal surface steps (`canvas` → `surface` → `surface-subtle`) with zero drop shadows.
- **Two-Layer Shadows (Overlays Only):** Single wide blurry shadows read like floating stickers. When elevation is warranted (popovers, dropdowns, modals, drag handles), pair a tight contact shadow with a diffuse ambient shadow:
  - Light `shadow-sm` (popover/menu): `0 1px 2px rgba(20, 24, 31, 0.08), 0 4px 12px rgba(20, 24, 31, 0.06)`
  - Light `shadow-lg` (modal/palette): `0 2px 6px rgba(20, 24, 31, 0.10), 0 16px 36px rgba(20, 24, 31, 0.12)`
- **Dark Mode Depth Inversion:** Light-mode shadows vanish or create muddy halos on dark backgrounds. In dark mode, separate raised layers via **lighter surface steps** (`#0A0D11` → `#0F1216` → `#151A21` → `#1D242E`) plus crisp `1px` translucent borders (`rgba(230, 235, 242, 0.09)`).

## Shapes

Radii express structural hierarchy, never a uniform `16px` stamp applied to every element:

- `none` (`0px`): Full-width band dividers, notebook execution bars, gutter strips, diff indicators.
- `xs` (`3px`): Inline code spans, status badges, checkboxes, keyboard shortcut caps, tooltips.
- `sm` (`6px`): Buttons, inputs, selects, tabs, dropdown menu items.
- `md` (`10px`): Code cells, standalone cards, popovers, inline output trays.
- `lg` (`14px`): Modals, outer drawers, shell sheets containing padded inner controls.
- `full` (`9999px`): Status indicator dots, switch tracks, circular avatars only.

**Nested Radius Rule (mandatory):** Whenever a rounded element sits tightly inside a padded rounded container, set `inner-radius = max(0px, outer-radius - container-padding)`. For example, a `14px` (`lg`) container with `8px` (`sm`) padding wraps `6px` (`sm`) inner controls cleanly; when container padding equals or exceeds the outer radius (such as a `16px`-padded `10px` card), corner radii decouple and inner controls keep their own small structural radius (`xs` or `sm`). Equal inner and outer radii look optically pinched.

## Motion & Micro-interaction

Motion exists solely to clarify state changes (selection, opening, progress, spatial continuity). Zero decorative ambient loops on work-focused screens, and never delay initial content behind an entrance animation.

- **Duration & Easing Pairing:** Use `instant` (`50ms`) for checkboxes, toggles, and inline active ticks; `fast` (`150ms`) for hover, click, and tooltip response; `enter` (`250ms`, `cubic-bezier(0.0, 0, 0.2, 1)` decelerate) for opening overlays; `exit` (`150ms`, `cubic-bezier(0.4, 0, 1, 1)` accelerate) for closing them (60% of enter duration so departing UI gets out of the way). Reserve `moderate` (`300ms`) for large drawers/modals and `slow` (`500ms`) for skeletons or route transitions.
- **Zero Keyboard Lag:** Never animate keyboard navigation, editor caret movement, cell focus jumps, command-palette filtering, or dense table row hovers that shift text under a reader's eyes.
- **Conditional Unmount Boundary:** CSS transitions cannot animate elements removed from the DOM immediately on close. Use lifecycle-aware transitions (such as `AnimatePresence` or View Transitions) sharing the exact token easing curves when overlays unmount.
- **Reduced Motion:** Set durations to `0ms` rather than removing transition declarations entirely, so state changes remain functional and happen instantly:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0ms !important;
    animation-duration: 0ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }
}
```

## Voice & Content Strategy

Interface copy is design structure, not filler. Write from the end user's task perspective using plain active verbs and sentence case.

- **Headlines:** Name concretely what the product does and for whom (e.g., "Compile and inspect C++23 cells in the browser"). Never write vague slogans ("Build the future", "Supercharge your workflow", "Scale without limits").
- **CTAs:** State the exact outcome ("Run cell", "Save changes", "Export HTML", "Download binary"), never generic "Submit" or "Click here".
- **Flow Continuity:** Keep one verb across the entire workflow. A button labeled "Publish" produces a toast labeled "Published", not "Deployment successful".
- **Errors & Diagnostics:** Never apologize ("Oops! Something went wrong!"). State what failed, why, and the next concrete action ("Link error: undefined reference to `foo(int)`. Define `foo` in an earlier cell or add `-lfoo` to linker flags.").
- **Empty States:** Treat an empty canvas or table as a direct invitation to act ("No notebook cells yet. Press `Ctrl+Enter` or click New C++ cell to start.")—never a decorative sad-icon placeholder.
- **Realistic Content:** Never leave `Lorem ipsum`, fake testimonial avatars, or placeholder metrics like `99.99%` / `10x faster`. Use domain-authentic sample code, real units, and plausible edge-case strings (long filenames, negative numbers, zero values, truncation tests).

## Components

### Core Primitive Rules

- **Action Hierarchy:** Exactly one primary button (`button-primary`) per viewport or local action group. Separate destructive actions (`button-danger`) visually and require confirmation only for irreversible loss. Pair every disabled button with a nearby explanation when the reason is not obvious.
- **Cards vs. Lists vs. Tables:** Choose by user job—never wrap everything in rounded cards:

| Need | Use | Structural Rule |
| --- | --- | --- |
| Self-contained object with summary + action | Card (`card-default`) | Never nest clickable buttons/links inside a fully clickable card wrapper |
| Sequence of homogeneous records | List | Hairline dividers; zero redundant card borders around each row |
| Compare attributes across records | Table | Sticky header (`--z-sticky`), right-aligned tabular numbers, horizontal scroll inside wrapper |

- **Navigation & Selection:** Keep global navigation separate from page-level tabs and local filters. Use `<a href>` for navigation and `<button>` for in-place state changes. Mark the active destination structurally (weight, border bar, `aria-current="page"`), not by accent color alone.
- **Focus Rings (Two-Tone Accessible):** Single-color rings disappear when focus lands on a button matching the ring hue. Apply a two-tone ring clearing 3:1 against both the control and surrounding surface:

```css
:focus-visible {
  outline: 2px solid #0E5A64; /* light mode; #4EB6C2 in dark mode */
  outline-offset: 2px;
  box-shadow: 0 0 0 2px #FFFFFF; /* #0F1216 in dark mode */
}
```

- **Pointer, Touch & Drag Parity:** Do not gate essential actions (delete, edit, run cell, inspect) behind `:hover`—touch devices have no hover. Give every drag-to-reorder or split-pane resize interaction a single-pointer or keyboard alternative (aligning with WCAG 2.2 SC 2.5.7). Keep compact desktop controls (`36px` height) padded comfortably on touch viewports with clear spacing between adjacent hit targets (aligning with WCAG 2.2 SC 2.5.8).
- **Forms & Inputs:** Visible `<label>` above every input (placeholders are not labels). Show inline validation linked via `aria-describedby` below the field; preserve user input on error; prevent duplicate submissions with visible progress state.

### C++ & Interactive Web Notebook Components

Apply these mandatory rules whenever building code playgrounds, reactive notebooks (e.g., Marimo-style DAG or JupyterLite/`xeus-cpp` Wasm kernels), or compiler explorers:

- **Cell State Machine (6 Explicit States):** Every executable cell carries one unmistakable, text-plus-icon status indicator in its execution rail (never color alone): `idle`, `queued`, `running` (elapsed ms counter + `Cancel`/`Interrupt` action), `stale` (distinct amber stripe when an upstream cell changed while reactive autorun is disabled), `succeeded` (execution index + duration in tabular mono), and `error` (crimson left bar + jump-to-first-diagnostic link).
- **Deterministic Reactivity & No Hidden State:** Visually tie upstream/downstream cell dependencies when hovered or selected, and reflect deleted-variable invalidation immediately so outputs never silently lie about stale state.
- **Wasm Kernel Lifecycle Banner:** Client-side C++ Wasm runtimes (`xeus-cpp`, Emscripten toolchains) have visible cold-start downloads and compilation phases. Show a compact, non-blocking status chip (`Fetching toolchain…`, `Compiling cell…`, `Kernel ready — C++20`, `Out of memory — Restart kernel`) inside the top chrome—never a full-screen spinner locking the editor while users want to read or edit code.
- **Split-Pane & Gutter Integrity:** Keep line-number and diagnostic gutters fixed during horizontal code scrolling (`fixedGutter` behavior) with an explicit opaque surface filler beside horizontal scrollbars so code never bleeds behind numbers. Provide code-folding arrows, pinned scope headers (sticky scroll) inside long functions or namespaces, and clickable diagnostic markers in the gutter that reveal an inline peek view rather than jumping users away from context. Use resizable split handles with `role="separator"`, `aria-orientation`, keyboard arrow resizing, double-click reset, and `min-width: 0` on both panes so long mangled C++ template errors wrap or scroll inside their pane instead of collapsing the editor.
- **Editor Composition & Browser Bug Defenses:** Never style `::selection` as `transparent` or rely on custom transparent overlays that break native selection rendering across browsers. Do not insert adjacent whitespace marker spans or reconstruct DOM widget buffers in ways that split active IME composition preedit text or break CJK/dead-key input. Offload or throttle heavy syntax parsing and AST linting off the main thread on budget mobile WebViews so typing remains responsive. Keep editor font sizing readable (`code-md` 15px, `1.6` line-height), offer toggleable word-wrap, and separate `stdout`, `stderr`, structured plots/tables, and disassembly views as switchable output tabs with copy/clear controls and bounded max-height scrolling.
- **Keyboard-First Conflict Hygiene:** Document shortcuts via compact `<kbd>` caps (`Shift+Enter` run & advance, `Ctrl/Cmd+Enter` run, `Ctrl/Cmd+K` command palette). Support Vim/Emacs opt-in keymaps without hijacking browser essentials (`Ctrl/Cmd+L`, `Ctrl/Cmd+T`, or trapping `Tab`—provide an explicit keyboard exit mode from the editor).

## Do's and Don'ts

### Visual Anti-Slop Rules

- **Do** use one concrete subject-grounded identity with restrained neutrals and one primary accent. **Don't** default to purple-to-blue gradients, neon glow borders, floating 3D plastic blobs, or glassmorphism blur cards stacked on dark meshes.
- **Do** vary section widths, alignment, and surface cadence across marketing/landing pages. **Don't** repeat three identical rounded card rows filled with emoji or generic sparkle icons.
- **Do** calibrate radii by hierarchy and apply `inner = max(0px, outer - padding)`. **Don't** give every card, modal, button, and badge the same `16px` radius and `24px` padding.
- **Do** reserve uppercase mono tags strictly for compact technical flags (e.g., `C++23`, `O2`, `STALE`). **Don't** slap tracked-out all-caps eyebrows above every heading or append decorative arrows to every link.
- **Do** display real data, units, code, and interactive widgets. **Don't** pad dashboards with invented charts, stock office photos, or aspirational slogan headlines.

### Engineering & Bug-Prevention Rules

- **Do** use `min-width: 0` on flex/grid children, explicit `aspect-ratio` / dimensions on media and plots, `100dvh` with `100vh` fallback, and container queries for reusable widgets. **Don't** let long C++ template errors, URLs, or wide tables force horizontal page scroll.
- **Do** keep every length with an explicit unit (even `0px` / `0em`), route all colors/spacing/radii/motion/z-index through tokens, and keep component contrast ≥ 4.5:1 (borders ≥ 3:1). **Don't** sprinkle magic numbers, arbitrary `z-index: 9999`, or unverified hex codes in component CSS.
- **Do** honor `prefers-reduced-motion: reduce` (`0ms` durations), visible two-tone `:focus-visible` rings, non-obscured focus (WCAG SC 2.4.11), and single-pointer alternatives to dragging (WCAG SC 2.5.7). **Don't** hide focus outlines (`outline: none` without replacement) or trap keyboard focus inside code editors.

### Mandatory Agent Execution Workflow (Two-Pass Protocol)

Before writing UI code for any screen, execute this exact sequence:

1. **Plan:** State in 4–8 lines the product subject, audience, chosen layout archetype, exact tokens referenced from this `DESIGN.md`, and primary CTA.
2. **Anti-Generic Self-Review:** Ask *"Would I produce this exact layout for any unrelated SaaS template?"* Check for banned clichés (bare Inter, purple/blue gradient, uniform card kit, single-word colored headline, all-caps eyebrows, placeholder copy). Revise and state what changed.
3. **Build:** Implement using semantic tokens, container queries, `min-width: 0`, full component states (default, hover, focus-visible, active, disabled, loading, empty, error), and light/dark appearance parity.
4. **Rendered Critique:** Inspect the actual rendered output across `360px`, `768px`, and `1280px` (via browser/screenshot tool when available) for clipping, overflow, contrast, focus visibility, specificity collisions, and nested-radius alignment. Fix every issue before finishing; if no visual renderer is available, explicitly flag that pixel verification still requires a human check.
