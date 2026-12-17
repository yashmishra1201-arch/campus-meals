# Phase 7.5 — Student Portal Redesign Implementation Report

**Date:** 2026-12-17  
**Scope:** Student Portal (`src/portal-student.ts`, `portal.css`; preserving `portal-student.html`, backend APIs, and Neon PostgreSQL).

---

## 1. Files Changed
- **`src/portal-student.ts`** — Redesigned Student Dashboard, Meal Discovery, Subscriptions & Wallet, Pickup QR Pass, and Meal History views using `src/ui/` components.
- **`portal.css`** — Added `.cm-student-hero`, `.cm-order-toolbar`, `.cm-wallet-inline`, and `word-break: break-all` on `.cm-qr-code`.
- **`src/db/repos/student.ts`** (Post-Implementation Fix) — Updated `createOrderTx` catch block to traverse `err.cause` for PostgreSQL `code === '23505'` and `constraint === 'orders_student_date_active_uidx'` (Drizzle wraps the PG error inside `err.cause` rather than `err.message`), returning HTTP `409 Conflict` with `{ error: "You already have an active order for <date>." }` without suppressing unrelated DB errors.

## 2. Features Implemented
1. **Dashboard:**
   - Personalized greeting banner (`.cm-student-hero`) with `Asia/Kolkata` clock (`d.istClock?.timeStr`) and 8:00 PM cutoff notice.
   - **Campus Wallet (Simulated)** card with `+ Top Up ₹500` and custom top-up input (`#stTopupCustomInput` + `#stTopupCustomBtn`, ₹1–₹10,000).
   - **Active Subscription** card showing plan, status, `mealsRemaining`/`mealsTotal` credits, and validity dates.
   - **Next Scheduled Pickup** card derived dynamically from `d.todayOrder` / `d.upcomingOrders[0]` / `d.profile.campusZone` (removed hardcoded fallback strings).
   - **Today's Meal**, **Upcoming Scheduled Meals** (skip/undo-skip with `withButtonLoading`), and **Recent Wallet & Credit Activity**.
2. **Meal Discovery:**
   - Schedule toolbar (`#stOrderDate`, `#stOrderPickup`, `#stOrderSlot` with accessible `<label>`s).
   - Tonight's Pickup Point switcher (`#stPickupSelect` with `<label>`).
   - Menu cards with real `imageUrl` (when provided, graceful `onerror` hide), `vegBadge(m.isVeg)`, `₹${m.priceInr}`, restaurant name, **Swap Tonight** (`data-st-select-dish`), and **Schedule Meal** (`data-st-order-dish` → `POST /api/student/orders`).
3. **Subscriptions & Wallet:**
   - Pause, Resume, and **Cancel** (with `window.confirm` confirmation prompt) actions.
   - Plan cards (`3-day` ₹369, `6-day` ₹714, `monthly` ₹2,990) driven by `d.plans` (with `DEFAULT_PLANS` fallback if omitted).
   - Transaction & Credit History clearly labeled `(Simulated closed-loop wallet — not real payment processing)`.
4. **QR Pass & Meal History:**
   - High-contrast `.cm-qr-box` with wrapping `.cm-qr-code` and `renderEmptyState` when skipped/cancelled/unscheduled.
   - Meal History table + Previous Subscriptions list with `renderEmptyState`.
