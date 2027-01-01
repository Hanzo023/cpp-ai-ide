---
trigger: model_decision
description: "Triggers whenever translating Figma designs via Figma MCP, auditing Drafting Slate design tokens, or adding/refactoring frontend UI components. Points agents to the canonical Figma Design System Rules in CLAUDE.md."
---

# Figma MCP Design System Rules Pointer

Whenever translating Figma frames/components via Figma MCP (`get_design_context`, `get_variable_defs`, `get_screenshot`), creating new UI components, or auditing design tokens in this repository:

1. **Read [CLAUDE.md](../../CLAUDE.md) first** — it contains the verified **Drafting Slate** token taxonomy, 38-component inventory, `@fontsource` / CSP constraints, `lucide-react` conventions, responsive breakpoint architecture (`<768px` / `768–1279px` / `>=1280px`), and the **Figma-to-Code MCP translation matrix**.
2. **Treat these files as the single source of truth** (never invent parallel palettes or assume legacy specs match runtime):
   - Runtime tokens & utilities: [src/index.css](../../src/index.css) and [tailwind.config.js](../../tailwind.config.js)
   - Canonical design specification: [DESIGN.md](../../DESIGN.md) and [UI-SPEC.md](../../UI-SPEC.md)
3. **Enforce hard invariants**:
   - Zero hardcoded hexes or `dark:` prefixes in TSX — bind every surface, border, text, and status color to Drafting Slate CSS custom properties (`var(--bg-*)`, `var(--border-*)`, `var(--text-*)`, `var(--accent*)`, `var(--status-*)`, `var(--diag-foreign*)`).
   - Zero `backdrop-blur-*`, purple/neon gradients, `rounded-2xl`/`rounded-3xl`, `shadow-2xl`, external CDN fonts/images (blocked by CSP), or raw exported UI icon SVGs when a `lucide-react` (`strokeWidth={1.75}`) icon exists.
   - Verify Dark & Light parity, WCAG AA contrast (`>= 4.5:1` text / `>= 3:1` borders), and zero overflow across `360px`–`1440px` viewports.
