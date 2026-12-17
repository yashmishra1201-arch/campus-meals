# Phase 7.1 — Frontend Audit Report

**Date:** 2026-12-17  
**Scope:** Read-only audit of all HTML pages, TypeScript frontend modules, CSS stylesheets, `vgpu` / `motion` integrations, API mappings, responsive behavior, and accessibility across Campus Meals.

---

## 1. Executive Summary & Priority Ranking

The backend (Neon PostgreSQL, RBAC, 8 PM cutoff, QR concurrency, Swiggy MCP OAuth 2.1 + PKCE) is verified (`24/24` smoke tests passing). The frontend has solid functional foundations, **but suffers from 4 P0 blockers and widespread P1/P2 gaps**:

| Priority | Issue | Affected Area(s) |
| --- | --- | --- |
| **P0** | **Mobile sidebar navigation completely inaccessible (`<=960px`)**: `portal.css` hides `.cm-portal-sidebar` at `<=960px`, and none of `portal-student.html`, `portal-rider.html`, `portal-restaurant.html`, `portal-admin.html` have a mobile menu toggle button or drawer script. Users on mobile cannot switch tabs or sign out. | Student, Rider, Restaurant, Admin |
| **P0** | **Silent initial-load freeze (`no try/catch` in `loadDashboard` / `loadOverview`)**: Any network or 5xx error during initial fetch leaves `"Loading …"` on screen forever with zero error state or retry action. | Student, Rider, Restaurant, Admin |
| **P0** | **Super Admin sub-tab sync race (`switchView` `setTimeout` before DOM render)**: Clicking `Discovery`, `Partners`, or `Menus` from another view runs `querySelector('[data-mcp-tab="..."]')?.click()` before `#saCanvas` renders the MCP Centre, leaving the wrong sub-tab active. | Super Admin |
| **P0** | **Severe 8px/6.5px table typography & CSS collision**: `portal-admin.html` and `super-admin.html` load legacy `styles.css` (139 KB thesis stylesheet), causing `.campus-table` to render monitoring logs at `8px` cell / `6.5px` header font size and conflicting with `portal.css` / `super-admin.css`. | Admin, Super Admin, MCP Centre |
| **P1** | **Public mobile navbar links hidden with no drawer**: `index.html` hides `.cm-nav-links` at `<=960px` without a hamburger menu, hiding `/about`, `/contact`, and section links on mobile. | Public Homepage |
| **P1** | **Rider camera scanner has no Close/Stop button**: If `BarcodeDetector` is unsupported or user cancels, the camera `MediaStream` cannot be stopped from UI. | Rider Portal |
| **P1** | **Repeat dish search in MCP Centre hides loading/error states**: `if (mcpUi.menuSearchResults)` returns before checking `mcpUi.menuLoading` / `mcpUi.menuError`. | MCP Centre |
| **P1** | **Accessibility gaps**: Missing `:focus-visible` outlines in `portal.css` / `super-admin.css`; unlabeled `<select>` / `<input>` controls; `.cm-veg-dot` color-only; `#loginError` / `#stToast` / `#rdToast` / `#ksToast` / `#adToast` missing `role="alert"` / `aria-live`; `#FC8019` white-text contrast below 4.5:1 on small text. | All Portals |
| **P2** | **Restaurant order status buttons & dispatch tab**: `dispatch` tab duplicates `prep` table; all 4 status buttons remain enabled even after `handed_over`; `student` subscription cancel has no confirmation. | Restaurant, Student |
| **P2** | **Missing empty states & double-submit guards**: `contact.html` has no `try/catch` or submit lock; `portal-admin` / `portal-restaurant` / `portal-student` (`menu`) / `super-admin` (`users`) lack empty-state rows; `public-home.ts` silently leaves `"Loading…"` if `/api/public/menu` fails. | Public, Contact, All Portals |

---

## 2. Portal-by-Portal Audit

### 2.1 Public Homepage (`index.html`, `src/public-home.ts`, `portal.css`, `src/visual/*`)
- **API Integration:** `GET /api/public/menu` (`loadPublicHome`).
- **Existing Functionality:** `vgpu` WebGPU hero gradient (`mountHeroGradient` with automatic CSS fallback & `prefers-reduced-motion` guard), `motion` staggered reveals (`initSpringChoreography`), dynamic hero preview (`#publicMenuPreview`, first 3 items), dynamic plans (`#publicPlansGrid`), dynamic pickup points (`#publicPickupGrid`).
- **Issues:**
  - **P1:** `.cm-nav-links` (`display: none` at `<=960px`) has no mobile drawer, hiding navigation links on phones.
  - **P2:** `#featured-meals` cards (Rajma Chawal, Paneer Tikka Masala, Chicken Tikka Kathi Roll) and `"Tonight's Batch · 10:00 PM"` badge are hardcoded HTML rather than reflecting live `/api/public/menu` state.
  - **P2:** `loadPublicHome()` swallows `!res.ok` and `catch`, leaving `#publicMenuPreview` stuck on `"Loading active Campus Meals menu…"` and `#publicPickupGrid` blank.
  - **P2:** `.cm-hero-float` over `.cm-hero-photo` (`height: 320px` mobile) can crowd narrow `320px` screens.

### 2.2 Contact Page (`contact.html`, `portal.css`)
- **API Integration:** `POST /api/public/contact`.
- **Existing Functionality:** Clean single-card form (`#cName`, `#cEmail`, `#cRole`, `#cMsg`) with inline `#contactStatus` feedback.
- **Issues:**
  - **P2:** Inline `<script type="module">` lacks `try/catch` around `fetch` and does not disable the submit button while in flight (allows double-submit).
  - **P2:** `#contactStatus` lacks `role="status"` / `aria-live="polite"`.

### 2.3 Login Experience (`login.html`, `src/login.ts`, `super-admin-login.html`, `src/super-admin-login.ts`)
- **API Integration:** `POST /api/auth/login`, `GET /api/auth/demo-accounts`, `POST /api/super-admin/login`.
- **Existing Functionality:** Split-screen role-aware login (`/login/student|rider|restaurant|admin`), role switcher with `motion` transitions, show/hide password toggle, server-driven demo account autofill & quick login, isolated Super Admin login (`/super-admin/login`).
- **Issues:**
  - **P1 (A11y):** `login.html` uses `role="tablist"` on `.cm-role-grid` without `role="tab"`, `aria-selected`, or arrow-key handling; `#toggleLoginPass` and `#togglePassBtn` do not update `aria-label` to `"Hide password"` when toggled; `#loginError` lacks `role="alert"`.
  - **P2 (Responsive):** `.cm-demo-grid` stays 2-column (`repeat(2, 1fr)`) down to `320px`, crowding demo buttons.
  - **P2:** `#quickDemoBtn` lacks its own loading state; `super-admin-login.html` uses a plain centered card instead of the `.sa-split` layout defined in `super-admin.css`.

### 2.4 Student Portal (`portal-student.html`, `src/portal-student.ts`, `portal.css`)
- **API Integration:** `GET /api/student/dashboard`, `POST /api/student/meal-action`, `POST /api/student/wallet/topup`, `POST /api/student/subscription`, `POST /api/auth/logout`.
- **Existing Functionality:** 5 tabs (`dashboard`, `menu`, `subscriptions`, `qr`, `history`), wallet `+ Top Up ₹500`, skip/undo-skip, dish selection, pickup point change, subscription activate/pause/resume/cancel, QR pass, transaction & meal history.
- **Issues:**
  - **P0:** Mobile sidebar hidden at `<=960px` with no toggle button (`Menu`, `Subscriptions`, `QR Pass`, `History`, `Sign Out` unreachable).
  - **P0:** `loadDashboard()` has no `try/catch` (freezes on `"Loading Student Portal…"` on error).
  - **P2:** Hardcoded plan cards (lines `194–196`) and fallback strings (`'Ganga Block A'`, `'Dinner Batch 1'`); fixed ₹500 top-up only; `cancel` subscription has no confirmation dialog; missing empty states for `menu` and `subscriptionHistory`; `#stPickupSelect` lacks `<label>`/`aria-label`; `.cm-qr-code` lacks `word-break: break-all`.

### 2.5 Rider Portal (`portal-rider.html`, `src/portal-rider.ts`, `portal.css`)
- **API Integration:** `GET /api/rider/dashboard`, `PATCH /api/rider/availability`, `PATCH /api/rider/batches/:batchId/status`, `POST /api/rider/verify-qr`, `POST /api/auth/logout`.
- **Existing Functionality:** 2 tabs (`route`, `completed`), availability toggle, batch lifecycle (`picked_up` → `in_transit` → `completed`), stop selector, manual QR input + `BarcodeDetector` camera scanner.
- **Issues:**
  - **P0:** Mobile sidebar hidden at `<=960px` with no toggle button (`Completed Handovers` & `Sign Out` unreachable on mobile — especially critical for a mobile-first Rider app!).
  - **P0:** `loadDashboard()` has no `try/catch`; `#rdAvailBtn` click handler also lacks `try/catch`.
  - **P1:** Camera scanner (`#rdCameraBtn`) has no Stop/Close Camera button to release the `MediaStream`.
  - **P2:** Hardcoded `<h3>Kitchen 01</h3>`; `#rdStopSelect` & `#rdQrInput` lack `<label>`/`aria-label`; action buttons lack loading/disabled states.

### 2.6 Restaurant Portal (`portal-restaurant.html`, `src/portal-restaurant.ts`, `portal.css`)
- **API Integration:** `GET /api/restaurant/dashboard`, `PATCH /api/restaurant/orders/status`, `POST /api/auth/logout`.
- **Existing Functionality:** 3 tabs (`prep`, `dispatch`, `history`), summary KPIs, meal-wise prep counts, pickup-point packing summary, assigned menu pills, per-order status buttons.
- **Issues:**
  - **P0:** Mobile sidebar hidden at `<=960px` with no toggle button.
  - **P0:** `loadDashboard()` has no `try/catch`.
  - **P2:** `dispatch` tab duplicates the `prep` orders table instead of showing batch-grouped handover readiness; all 4 status buttons remain enabled regardless of current status; missing empty states for `todayOrders` and `historyOrders`; inline `style="display:flex"` on `<td>` can misalign table cells.

### 2.7 Admin Portal (`portal-admin.html`, `src/portal-admin.ts`, `portal.css`, `styles.css`)
- **API Integration:** `GET /api/admin/overview`, `POST /api/admin/batches/assign`, `POST /api/admin/demand-lock`, `POST /api/admin/pickup-points`, `PATCH /api/admin/meal-slots`, `POST /api/auth/logout`, plus `mcp-centre.ts`.
- **Existing Functionality:** 5 tabs (`overview`, `orders`, `pickups`, `directory`, `mcp`), demand KPIs, 8 PM demand-lock, batch-to-rider assignment, failed handovers, inquiries, pickup point & slot management, directory, embedded MCP Centre.
- **Issues:**
  - **P0:** Mobile sidebar hidden at `<=960px` with no toggle button.
  - **P0:** `loadOverview()` has no `try/catch`.
  - **P0:** Loads legacy `styles.css` alongside `portal.css`, causing CSS collisions and `8px` `.campus-table` text in MCP Monitoring.
  - **P2:** No search/filter on `orders` or `directory`; no pickup point active toggle; unlabeled inputs (`#batchRider_*`, `#adNewPpName`, `#adNewPpZone`, `#slotCutoff_*`); missing empty states on tables.

### 2.8 Super Admin Portal (`super-admin.html`, `src/super-admin.ts`, `super-admin.css`, `styles.css`)
- **API Integration:** `GET /api/super-admin/me`, `POST /api/super-admin/logout`, `GET /api/super-admin/overview`, `GET/PATCH /api/super-admin/users*`, `GET /api/super-admin/orders`, `GET/PATCH /api/super-admin/settings`, `GET /api/super-admin/audit-logs`, plus `mcp-centre.ts`.
- **Existing Functionality:** 10 sidebar views, mobile menu toggle (`#saMenuToggle`), user role filter & status toggle, settings editor, audit logs, MCP integration.
- **Issues:**
  - **P0:** `switchView()` `setTimeout` clicks `[data-mcp-tab]` before `loadViewData()` / `renderCurrentView()` mounts the MCP DOM.
  - **P0:** Loads legacy `styles.css` alongside `super-admin.css`.
  - **P1:** Click handlers (`switchView`, `[data-sa-toggle-user]`, `#saveSettingsBtn`, `[data-sa-refresh-audit]`) lack `try/catch` and loading indicators in `#saCanvas`.
  - **P2:** Mobile sidebar lacks backdrop scrim & Escape-to-close; `.sa-topbar` lacks `flex-wrap: wrap`; missing empty state in `renderUsers()`.

### 2.9 MCP Restaurant Discovery Centre (`src/mcp-centre.ts`, `styles.css`)
- **API Integration:** Full live Swiggy MCP OAuth 2.1 + PKCE, `search_restaurants`, `get_restaurant_menu`, `search_menu`, addresses, shortlisting, partner onboarding, menu sync, persistent campus menu curation, and activity logs.
- **Issues:**
  - **P0:** Monitoring table uses `.campus-table` (`8px` cells / `6.5px` headers in `styles.css`).
  - **P1:** Repeat dish search (`runDishSearch`) skips `menuLoading` / `menuError` when `menuSearchResults` already exists; `refreshMcpCentreData` swallows errors silently; `handleDisconnectMcp` lacks `try/catch`; `.smcp-dish-row` lacks `flex-wrap: wrap` on mobile.
  - **P2:** Unlabeled inputs (`#smcpManualToken`, `#smcpAddressSelect`, `#smcpSearchName`, `#smcpDishQuery`, price inputs, `✕` button); `data-mcp-open-rest` splits on `:` (fragile if restaurant name contains `:`); full-DOM rerender on select/checkbox drops keyboard focus.
