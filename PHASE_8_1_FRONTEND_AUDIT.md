# Phase 8.1 — Frontend Layout, Responsive & Browser Zoom Audit

**Date:** 2026-12-17  
**Method:** Direct inspection of `index.html`, `portal.css`, `super-admin.css`, `mcp-centre.css`, `portal-*.html`, `portal-*.ts`, `super-admin.ts`, and live headless Microsoft Edge (`playwright-core`) DOM metrics + `screenshots_before/` at `1440×900` and `375×812`.

---

## Root Causes Discovered

1. **White-on-Near-White Contrast Bug in `#partners` (`portal.css:321` vs `index.html:176`):**
   - `portal.css` defined `.cm-split-copy { color: #FFFFFF }` and `.cm-split-copy h2 { color: #FFFFFF }` for the dark-overlay left panel in `login.html`, colliding with `<div class="cm-split-copy">` inside `#partners` (`.cm-section-soft` warm-white/peach background) on `index.html`.
   - Confirmed in Edge DOM metrics: `partnersH2Color: "rgb(255, 255, 255)"` over a nearly white background.
2. **Blank Lazy Image in `#partners` (`index.html:174`):**
   - `/assets/kitchen-batch.jpg` had `loading="lazy"`, rendering as an empty white frame in full-page initial renders (`01-home-1440.png`).
3. **Excessive Peach Section Gradients (`portal.css:101`):**
   - `.cm-section-soft` applied a full-bleed `#FFFFFF → #FFF4EA → #FFE9D9` gradient across entire sections (`#how-it-works`, `#partners`), reducing contrast and visual clarity.
4. **Rigid Fixed-Column Grids & Narrow Portal Content (`portal.css:167-169, 238`, `super-admin.css:152`):**
   - `.cm-grid-4`, `.cm-grid-3`, `.cm-grid-2`, and `.sa-kpi-grid` used rigid `repeat(4, ...)` / `repeat(3, ...)` down to `960px`, squeezing cards at `1024px` and at `125%–175%` browser zoom.
   - `.cm-container` (`max-width: 1200px`) and `.cm-portal-content` (`max-width: 1180px`) left excessive empty margins at `1440px–1920px` and at `50%–75%` zoom-out.
5. **`[hidden]` Overridden by `.cm-btn { display: inline-flex }` (`portal.css:72`):**
   - `button[hidden]` (such as `#rdStopCameraBtn` in `04-rider-1440.png`) remained visible because `.cm-btn` sets `display: inline-flex` without a `[hidden] { display: none !important; }` rule.
6. **Table & Input Overflow Risks at High Zoom (`150%–200%`) & Mobile (`375px`):**
   - Long tokens (`NONEXISTENT-QR...`) and fixed `max-width` / `min-width` inline styles on inputs/selects inside `.cm-filter-bar` and `.cm-qr-controls` needed fluid `min(100%, ...)` and `word-break` wrapping.
