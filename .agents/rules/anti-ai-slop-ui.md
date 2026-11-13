---
trigger: model_decision
description: "Triggers whenever frontend UI, HTML, CSS, React, JSX/TSX, Tailwind, or layout components are created, refactored, or modified. Instructs the agent to enforce human-grade visual design standards and delegate layout organization and styling decisions to @ui-architect."
---

# Anti-AI-Slop & High-Craft Frontend Architecture Rule

When building, styling, or refactoring user interfaces, frontend components (HTML, JSX, TSX, CSS, Tailwind), or layouts in this repository, you **MUST** adhere to strict human-grade design discipline and prevent AI-generated frontend clichés.

## 1. Mandatory Subagent Delegation

Before writing or rewriting frontend layouts, panels, or component styling:
- Delegate the UI design research and layout architecture to `@ui-architect` (or invoke the `ui-architect` subagent / skill).
- The `@ui-architect` will analyze the exact product domain (e.g., C++ IDE, compiler workbench, terminal/debugger), inspect 2–3 live top-tier production benchmarks, and establish a concrete `UI-SPEC.md` specifying:
  1. High-density layout structure and panel ratios
  2. Spacing scale (strict 4px/8px grid)
  3. Color and surface elevation tokens (neutral base, subtle 1px borders)
  4. Monospace and sans-serif typography hierarchy

## 2. Hard Anti-AI-Slop Constraints

Every UI component in this workspace must pass these gatekeeper rules:
- **No Neon AI Gradients or Glowing Blobs**: Ban purple-to-cyan radial meshes, blurred glowing blobs, and saturated gradient backgrounds. Use clean, layered neutral surfaces (`#09090b`, `#121215`, `#18181b` or equivalent CSS custom properties).
- **No Marketing Cards in Functional Tools**: Never insert 3-column "feature cards with random Lucide icons" or promotional hero slogans into functional workbenches or IDE tools.
- **No Oversized Bubbly Radii**: Avoid `rounded-3xl` or `rounded-2xl` on functional panels, toolbars, and tables. Use `rounded-none` for docked panes, `rounded-md` (4–6px) for buttons/inputs, and `rounded-lg` (8px) for floating dialogs.
- **Crisp 1px Boundaries**: Prefer subtle, crisp `1px solid` border tokens (`border-white/10` or `hsl(var(--border))`) over fuzzy, heavy drop shadows.
- **Zero Real-Estate Waste**: Maximize active workspace area for core workflows (code editor, terminal output, diagnostics).

## 3. Workflow Sequence
1. Consult or invoke `@ui-architect`.
2. Review or produce the `UI-SPEC.md` design spec.
3. Implement components strictly adhering to the specified design tokens and spatial scales.
4. Verify visual hierarchy, density, and responsiveness.
