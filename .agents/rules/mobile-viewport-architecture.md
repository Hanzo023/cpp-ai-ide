---
trigger: model_decision
description: "Triggers whenever responsive layouts, mobile viewports, tablet screens, horizontal overflow, canvas aspect-ratio scaling, or clipping issues are audited or modified. Instructs the agent to enforce mobile viewport ergonomics and delegate to @mobile-viewport-architect."
---

# Mobile Viewport Architecture & Zero-Clipping Ergonomics Rule

When building, styling, or refactoring responsive user interfaces, mobile/tablet layouts, canvas viewports, or header navigation, you **MUST** adhere to strict viewport ergonomics and eliminate clipping or overflow bugs.

## 1. Mandatory Subagent Delegation
- Delegate responsive architecture analysis and viewport refactoring to `@mobile-viewport-architect`.
- Ensure multi-pane layouts refold into single-viewport structures below 768px.
- Enforce proportional canvas scaling via `ResizeObserver` without whole-app zooming.

## 2. Hard Ergonomic Constraints
- **Zero Horizontal Overflow**: `document.documentElement.scrollWidth <= window.innerWidth`.
- **Zero Edge Clipping**: No button, tab, or input extends beyond `window.innerWidth` or before `x = 0`.
- **True Mobile Units**: Use `100dvh` and safe-area insets.
- **Touch Target Floor**: 44px × 44px minimum touch targets.
- **Floating Overlay Constraint**: Constrain floating overlays to `max-w-[calc(100vw-16px)]` and collapse to a corner pill below 640px.
