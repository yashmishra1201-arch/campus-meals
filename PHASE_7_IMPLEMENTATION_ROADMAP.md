# Phase 7 — Frontend Implementation Roadmap

**Date:** 2026-12-17  
**Prerequisite:** Phase 7.1 Audit & Design System approved. Backend, Neon schema, RBAC, and Swiggy MCP OAuth remain untouched.

---

## 1. Recommended Implementation Order

Execute in **6 incremental steps**, verifying TypeScript checks, production build, and live browser interactions after each step:

### Step 1 — Shared UI Primitives & Stylesheet Cleanup (Build First)
Create `src/ui/` shared modules so all portals share identical drawer, state, toast, and accessibility behavior:
1. **`src/ui/portal-shell.ts`**: Mobile drawer toggle (`#portalMenuToggle`), backdrop scrim, `Escape` key close, `aria-expanded` & `aria-current="page"` management.
2. **`src/ui/view-states.ts`**: Reusable `renderSkeleton()`, `renderErrorState(message, onRetry)`, `renderEmptyState(title, desc, cta?)`, `showToast()`, and `withButtonLoading(btn, asyncFn)`.
3. **`src/ui/a11y.ts`**: `vegBadge(isVeg)` (accessible `Veg`/`Non-Veg` indicator), `escHtml()`, and focus-safe helpers.
4. **CSS Consolidation**:
   - Update `portal.css` and `super-admin.css` with Phase 7 contrast-safe tokens, `:focus-visible`, drawer scrim, and state styles.
   - Extract `.smcp-*` styles from legacy `styles.css` into `mcp-centre.css` (fixing `.campus-table` `8px` typography and `.smcp-dish-row` mobile wrapping), and remove `/styles.css` from `portal-admin.html` and `super-admin.html`.

### Step 2 — Public Homepage, Contact & Login Experience
1. **`index.html` + `src/public-home.ts`**: Add mobile nav drawer, error/retry fallback in `loadPublicHome()`, sync `#featured-meals` with live `/api/public/menu` when available, refine mobile hero float card spacing.
2. **`contact.html`**: Add `try/catch`, submit button loading lock, and `role="status"` / `role="alert"`.
3. **`login.html` + `src/login.ts` + `super-admin-login.html` + `src/super-admin-login.ts`**: Fix `role="tab"` + `aria-selected` + arrow-key nav, dynamic `aria-label` on password toggle, `role="alert"` on errors, 1-col `.cm-demo-grid` at `<=480px`, and loading state on `#quickDemoBtn`.

### Step 3 — Rider Portal (Mobile-First Priority)
- Add mobile drawer toggle + scrim in `portal-rider.html` / `portal-rider.ts`.
- Wrap `loadDashboard()` and `#rdAvailBtn` in `try/catch` with `renderErrorState` + retry.
- Add **Stop / Close Camera** button to QR scanner (`#rdCameraBtn`) to cleanly release `MediaStream` tracks.
- Add `<label>` / `aria-label` to `#rdStopSelect` and `#rdQrInput`, and `withButtonLoading` on batch & QR verify buttons.

### Step 4 — Student & Restaurant Portals
1. **Student (`portal-student.html`, `src/portal-student.ts`)**:
   - Add mobile drawer toggle + `try/catch` + `renderErrorState` + retry.
   - Drive plan cards from `d.plans` (no hardcoded pricing), add custom top-up amount option, add confirmation prompt before cancelling subscription, add empty states for `menu` and `subscriptionHistory`, add `word-break: break-all` on `.cm-qr-code`.
2. **Restaurant (`portal-restaurant.html`, `src/portal-restaurant.ts`)**:
   - Add mobile drawer toggle + `try/catch` + `renderErrorState` + retry.
   - Differentiate `dispatch` tab (batch-grouped pickup-point packing & rider handover readiness) from `prep` tab; disable invalid/completed status transitions; add empty states for `todayOrders` & `historyOrders`; fix `<td>` flex alignment.

### Step 5 — Operations Admin & Super Admin Portals
1. **Admin (`portal-admin.html`, `src/portal-admin.ts`)**:
   - Add mobile drawer toggle + `try/catch` + `renderErrorState` + retry; remove `/styles.css`.
   - Add search/filter on `orders` and `directory`, pickup-point active toggle, labeled inputs, and table empty states.
2. **Super Admin (`super-admin.html`, `src/super-admin.ts`)**:
   - Fix `switchView()` sub-tab race (pass initial MCP tab directly into `mountMcpCentre` / `setMcpActiveTab` after render instead of `setTimeout(..., 0)`).
   - Remove `/styles.css`; wrap all async click handlers in `try/catch` with toast/error UI; add drawer backdrop scrim + `Escape` close + `aria-expanded` + `.sa-topbar` `flex-wrap`.

### Step 6 — Swiggy MCP Centre Polish (`src/mcp-centre.ts`)
- Fix `runDishSearch()` render precedence (`menuLoading` / `menuError` checked before `menuSearchResults`).
- Add error/retry UI in `refreshMcpCentreData()` and `try/catch` in `handleDisconnectMcp()`.
- Replace `:` delimiter in `data-mcp-open-rest` with separate `data-mcp-rest-id` + `data-mcp-rest-name` attributes.
- Add `<label>`/`aria-label` to all search/token/price inputs and `✕` buttons; replace `.campus-table` with `.cm-table` (`13.5px`).

---

## 2. Preservation & Verification Checklist

- **Never modify:** `src/db/*`, `src/server/*`, API routes, RBAC checks, or Swiggy MCP OAuth 2.1 + PKCE logic.
- **After each step:** Run `npx tsc --noEmit -p tsconfig.json`, `npm run build`, and verify live browser flows against Neon (`PERSISTENCE_MODE=postgres`) on desktop (`1440px`) and mobile (`375px`).
