---
name: unslop
description: Apply the Unslop (heydamir/unslop) design refinement methodology to eliminate AI-generated UI slop (excessive neon glows, gradient card backgrounds, uneven spacing, weak typographic hierarchy) across the Worship Platform native mobile app (body.is-app / body.is-native ONLY).
---

# Unslop Design Refinement Skill

Use this skill whenever asked to "unslop", polish, or audit the UI/UX of the Worship Platform mobile app.

> **Strict Scope Rule:** All UI/UX changes MUST be scoped exclusively to the native mobile app (`body.is-app` / `body.is-native`) and MUST NEVER alter the regular desktop website (`body.website-theme`). Every change must work cleanly across all 4 app themes (`Classic Dark`, `Classic Light`, `Editorial Dark`, `Editorial Light`, plus `OLED`).

## The 4 Pillars

1. **Audit** — Inspect screens/CSS for common AI-slop artifacts:
   - Excessive neon `box-shadow` glows around buttons, cards, inputs, or avatars.
   - Muddy multi-stop `linear-gradient` card backgrounds instead of clean matte surfaces.
   - Competing accent colors on the same screen (multiple saturated hues fighting for attention).
   - Floating or cramped spacing, inconsistent border radii, and misaligned icon/text baselines.
   - Generic or redundant copy, overly loud badges, and flat typographic hierarchy.
2. **Direction** — Commit to a restrained, high-craft aesthetic:
   - **Surfaces:** Crisp matte obsidian/charcoal in Dark Mode (`#11131a` / `#161822`), pure matte paper/white in Light Mode (`#ffffff` / `#f6f7f9`), separated by crisp `1px` neutral hairline borders (`rgba(255,255,255,0.08)` / `rgba(15,23,42,0.08)`).
   - **Elevation:** Subtle directional shadow (`0 4px 14px rgba(0,0,0,0.22)`) rather than wide neon bloom.
   - **Accent Discipline:** One primary accent per view; reserve full saturation for the single primary CTA or active state.
3. **The 9 Passes** (execute in order):
   1. **Spacing** — Consistent 4px/8px rhythm, generous breathing room around headings and card groups.
   2. **Color** — Neutral matte surfaces first; strip unnecessary gradients and neon halos.
   3. **Icons** — Uniform stroke weight, optical alignment, muted resting state (`0.65–0.75` opacity).
   4. **Copy** — Concise, natural labels; eliminate filler badges and redundant subtitles.
   5. **Type** — Tight display tracking (`-0.02em`), clear size/weight contrast between title/meta, `font-variant-numeric: tabular-nums` on numbers, counters, and KPIs.
   6. **Layout** — Crisp visual grid, clear focal point, predictable horizontal alignment.
   7. **Details** — `1px` crisp borders, optical corner radii (inner radius = outer radius − padding), clean focus rings.
   8. **Visuals** — Harmonious avatar/media framing, subtle inset hairlines on media containers.
   9. **Motion** — Fast, purposeful spring/ease-out transitions (`160–220ms`), tactile press scale (`0.97–0.98`), zero gratuitous pulsing/bouncing.
4. **Visuals Verification** — Build the frontend (`npm run build`), verify all 4 themes have strong contrast and clean alignment, sync Capacitor (`npx cap sync`), and commit locally (never `git push` without explicit user permission).
