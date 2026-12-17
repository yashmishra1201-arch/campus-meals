# Phase 7 — Campus Meals Unified Design System

**Date:** 2026-12-17  
**Goal:** Replace fragmented stylesheets (`portal.css`, `super-admin.css`, and legacy `styles.css` collisions) with a single cohesive, WCAG-accessible, Swiggy-inspired food-tech design system across all 9 portals.

---

## 1. Brand & Color Tokens

| Token | Value | Usage | Contrast Rule |
| --- | --- | --- | --- |
| `--cm-orange` | `#FC8019` | Primary brand mark, active borders, focus rings, large CTA backgrounds, hero accents | Never use `#FC8019` for small body text on `#FFFFFF` or `#FFF5EB` (fails 4.5:1) |
| `--cm-orange-dark` | `#C84B00` | Hover state for primary CTAs, small orange text/links/badges on light surfaces | Passes WCAG AA (>= 4.5:1) on `#FFFFFF` and `#FFF5EB` |
| `--cm-coral` | `#FF7043` | Subtle CTA/hero gradient stop paired with `#FC8019` | Decorative/gradient stop only |
| `--cm-cream` | `#FFF5EB` | Warm hero/highlight surface tint | Pair with `--cm-ink` (`#282C3F`) or `--cm-orange-dark` |
| `--cm-white` | `#FFFFFF` | Primary card, sidebar, and form surface | — |
| `--cm-bg` | `#F7F7F7` | App shell / dashboard canvas background | — |
| `--cm-ink` | `#282C3F` | Primary headings, body text, table cells | 13.4:1 on `#FFFFFF` |
| `--cm-muted` | `#595D6B` | Secondary labels, captions, table headers | Adjusted from `#686B78` to ensure >= 4.5:1 on `#F7F7F7` |
| `--cm-border` | `#E9E9EB` | Hairline card/table/input borders | — |
| `--cm-green` / `--cm-green-soft` | `#137A54` / `#E6F6EF` | Veg dot, verified QR, active/approved badges | Adjusted `#1BA672` → `#137A54` for >= 4.5:1 text contrast on `#E6F6EF` |
| `--cm-red` / `--cm-red-soft` | `#B91C1C` / `#FCE8E6` | Non-veg dot, errors, rejected/suspended badges | >= 4.5:1 on `#FCE8E6` |
| `--cm-amber` / `--cm-amber-soft` | `#92400E` / `#FEF3C7` | Pending / cutoff warning badges | >= 4.5:1 on `#FEF3C7` |

---

## 2. Typography & Spacing Scale

- **Font Stack:** `"Plus Jakarta Sans", "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif` (body `15px`, line-height `1.55`); monospace `Consolas, "SFMono-Regular", Menlo, monospace` for QR tokens, order IDs, and timestamps.
- **Type Scale:**
  - Hero Display: `clamp(2rem, 4vw, 3.25rem)` / weight `800` / tracking `-0.025em`
  - Page / Section H1: `1.5rem–2rem` / weight `700`
  - Card H2 / H3: `1.0625rem–1.25rem` / weight `700`
  - Table Header: `12px` uppercase / weight `700` / tracking `0.05em` (replacing legacy `6.5px` `.campus-table`)
  - Table Cell: `13.5px–14px` (replacing legacy `8px` `.campus-table`)
- **Spacing & Radii:**
  - Base grid: `4px` (`8px`, `12px`, `16px`, `20px`, `24px`, `32px`)
  - Radii: `--cm-radius-sm: 8px` (badges/inputs), `--cm-radius-md: 12px` (buttons/pills), `--cm-radius-lg: 16px` (cards), `--cm-radius-xl: 22px` (hero media)
  - Shadows: subtle elevation `0 4px 16px rgba(40, 44, 63, 0.06)` on cards; `0 12px 32px rgba(40, 44, 63, 0.10)` on modals/drawers.

---

## 3. Core Component Specifications

1. **Unified App Shell (`.cm-portal-shell`):**
   - Fixed `256px` left sidebar on desktop (`>960px`); slide-over drawer with backdrop scrim + `Escape` close + `#portalMenuToggle` (`aria-expanded`, `aria-controls`) in the topbar on mobile (`<=960px`).
   - Topbar wraps cleanly at `320px` without clipping Sign Out or status badges.
2. **State Primitives (Required on Every Async View):**
   - **Loading Skeleton:** Shimmering `.cm-skeleton` blocks matching card/table geometry (never frozen `"Loading…"` text).
   - **Error Banner + Retry:** `.cm-state-error` (`role="alert"`) with clear message and a working `Retry` button.
   - **Empty State:** `.cm-state-empty` with icon, concise explanation, and optional primary action (e.g., `"Browse Campus Menu"`).
3. **Interactive Controls & A11y:**
   - Global `:focus-visible { outline: 2px solid #FC8019; outline-offset: 2px; }` across all stylesheets.
   - Every `<input>` and `<select>` paired with `<label for="...">` or `aria-label`.
   - Every `.cm-veg-dot` paired with `aria-label="Vegetarian"` / `"Non-vegetarian"` or visible text (`Veg` / `Non-Veg`).
   - All toast containers use `role="status"` + `aria-live="polite"`; inline form errors use `role="alert"`.
   - Primary action buttons show disabled + `"Working…"` state while requests are in flight to prevent double-submits.
4. **Restrained `vgpu` & `motion` Usage:**
   - Keep `mountHeroGradient` strictly on the Public Homepage hero (`prefers-reduced-motion` + IntersectionObserver + CSS fallback).
   - Keep `motion` spring transitions subtle (`150–350ms`) on tab switches, role pills, and card reveals; never animate data tables or auth inputs.
5. **CSS Isolation:**
   - Extract dedicated MCP Centre styles out of legacy `styles.css` into a standalone `mcp-centre.css` (or unified `portal.css`), so `portal-admin.html` and `super-admin.html` **stop loading `styles.css`**.
