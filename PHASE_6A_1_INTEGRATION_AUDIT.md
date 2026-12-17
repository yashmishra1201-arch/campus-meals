# Phase 6A.1 — PostgreSQL Integration Completeness Audit

**Audit Date:** 2026-12-17  
**Audit Mode:** Read-Only Architecture & Integration Audit  
**Current State:** **NOT PRODUCTION-READY FOR NEON.** The Drizzle schema (`src/db/schema.ts`), SQL migration (`drizzle/0000_medical_warhawk.sql`), connection pool (`src/db/client.ts`), and 5 partial repository functions (`src/db/repositories.ts`) exist, **but the backend still reads from `.data/*.json` on all GET routes and writes only to `.data/*.json` on most mutations.**

---

## 1. Endpoint-to-Persistence Mapping (All Endpoints in `src/server/local-server.ts`)

| Endpoint | Method | Current Persistence | Target PG Repo | Gap / Risk |
| --- | --- | --- | --- | --- |
| `/api/health/db` | `GET` | **PostgreSQL** (`SELECT 1`) / JSON mode check | — | **Complete** |
| `/api/public/menu` | `GET` | **Local JSON** (`portal-ops.json` + `campus-menu.json`) | `pgGetPublishedCampusMenu` exists, **unused here** | Reads JSON only |
| `/api/public/contact` | `POST` | **Local JSON** (`portal-ops.json`) | Missing | No PG insert |
| `/api/auth/demo-accounts` | `GET` | **In-Memory / Env** (`portal-auth.ts`) | N/A (env config) | Intentional |
| `/api/auth/login` | `POST` | **Local JSON** (`portal-users.json`, `portal-sessions.json`, `portal-audit.json`) + **In-Memory** rate limit | Missing | Auth & sessions not in PG |
| `/api/auth/logout` | `POST` | **Local JSON** (`portal-sessions.json`) | Missing | Sessions not in PG |
| `/api/auth/me` | `GET` | **Local JSON** (`portal-users.json`, `portal-sessions.json`) | Missing | Sessions not in PG |
| `/api/student/dashboard` | `GET` | **Local JSON** (`portal-ops.json`, `campus-menu.json`) | Missing | Reads JSON only |
| `/api/student/orders` | `POST` | **Local JSON** (`portal-ops.json`, `campus-menu.json`) | Missing | No PG `orders` insert / credit tx |
| `/api/student/subscription` | `POST` | **Dual-Write (PG on `activate` only) + Local JSON** | `pgActivateSubscription` (partial) | `pause`/`resume`/`cancel` are JSON-only; split-brain with JSON |
| `/api/student/meal-action` | `POST` | **Local JSON** (`portal-ops.json`, `campus-menu.json`) | Missing | `skip`, `undo-skip`, `select-dish`, `change-pickup` JSON-only |
| `/api/student/wallet/topup` | `POST` | **Dual-Write (PG + Local JSON)** | `pgTopUpWallet` | Still writes to JSON too |
| `/api/rider/dashboard` | `GET` | **Local JSON** (`portal-ops.json`) | Missing | Reads JSON only |
| `/api/rider/batches/:id/status` | `PATCH` | **Local JSON** (`portal-ops.json`) | Missing | Batch status transitions JSON-only |
| `/api/rider/availability` | `PATCH` | **Local JSON** (`portal-ops.json`) | Missing | Availability JSON-only |
| `/api/rider/verify-qr` | `POST` | **Dual-Write (PG + Local JSON)** | `pgRedeemQrAtomic` | Still calls JSON `verifyRiderQr()` after PG |
| `/api/restaurant/dashboard` | `GET` | **Local JSON** (`portal-ops.json`, `campus-menu.json`) | Missing | Reads JSON only |
| `/api/restaurant/orders/status` | `PATCH` | **Local JSON** (`portal-ops.json`) | Missing | Kitchen status JSON-only |
| `/api/admin/overview` | `GET` | **Local JSON** (`portal-ops.json`, `portal-users.json`) | Missing | Reads JSON only |
| `/api/admin/batches/assign` | `POST` | **Dual-Write (PG + Local JSON)** | `pgAssignBatch` | Still calls JSON `assignBatchToRider()` |
| `/api/admin/demand-lock` | `POST` | **Local JSON** (`portal-ops.json`) | Missing | Demand lock & batch sync JSON-only |
| `/api/admin/pickup-points` | `POST` | **Local JSON** (`portal-ops.json`) | Missing | Pickup point creation JSON-only |
| `/api/admin/meal-slots` | `PATCH` | **Local JSON** (`portal-ops.json`) | Missing | Slot cutoff edits JSON-only |
| `/api/super-admin/login` | `POST` | **Local JSON** (`super-admin.json`, `super-admin-sessions.json`, `super-admin-audit.json`) + **In-Memory** rate limit | Missing | Super Admin auth not in PG |
| `/api/super-admin/logout` | `POST` | **Local JSON** (`super-admin-sessions.json`) | Missing | Sessions not in PG |
| `/api/super-admin/me` | `GET` | **Local JSON** (`super-admin.json`, `super-admin-sessions.json`) | Missing | Sessions not in PG |
| `/api/super-admin/overview` | `GET` | **Local JSON** (`campus-meals-db.json`, `super-admin-*.json`) | Missing | Reads JSON only |
| `/api/super-admin/users` & `/:id` | `GET`/`PATCH` | **Local JSON** (`super-admin-enterprise.json`) | Missing | User directory JSON-only |
| `/api/super-admin/orders` | `GET` | **Local JSON** (`campus-meals-db.json`, `super-admin-enterprise.json`) | Missing | Reads JSON only |
| `/api/super-admin/settings` | `GET`/`PATCH` | **Local JSON** (`super-admin-enterprise.json`) | Missing | Settings JSON-only |
| `/api/super-admin/audit-logs` | `GET` | **Local JSON** (`super-admin-audit.json`) | Missing | Audit logs JSON-only |
| `/api/mcp/status`, `oauth/*`, `token`, `disconnect`, `connect` | `GET`/`POST` | **Local JSON** (`mcp-tokens.json`, `mcp-oauth-client.json`) + **In-Memory** (`pendingStates`, `mcpSessionId`, `cachedTools`, `cachedAddresses`) | Missing | Tokens & PKCE state not in PG |
| `/api/mcp/restaurants/*`, `/api/mcp/menu/search`, `/api/mcp/logs` | `GET`/`POST` | **Live Swiggy MCP + Local JSON** (`campus-meals-db.json`) | Missing | Search history & MCP logs JSON-only |
| `/api/campus/menu` & `/api/campus/menu/items*` | `GET`/`POST`/`PATCH` | **Local JSON** (`campus-menu.json`) | `pgGetPublishedCampusMenu` (read-only unused) | All Campus Menu CRUD JSON-only |
| `/api/campus/state`, `shortlist*`, `partners*` | `GET`/`POST`/`PATCH`/`DELETE` | **Local JSON** (`campus-meals-db.json`) | Missing | Shortlist, partners, syncedMenus JSON-only |

---

## 2. Entity & Schema Coverage Audit (`src/db/schema.ts`)

| Domain Entity | In `schema.ts`? | Issues / Missing Constraints / Missing Columns |
| --- | --- | --- |
| `users` | Yes | Missing `CHECK (role IN ('student','rider','restaurant','admin','super_admin'))` and `CHECK (status IN ('active','suspended'))`. Missing `availability` column (or `rider_profiles` table) for rider `online`/`offline` status. |
| `sessions` | Yes | Has `user_id` FK (`ON DELETE CASCADE`) and `expires_at` index. Good, but unused by `portal-auth.ts` / `super-admin.ts`. |
| `restaurants` | Yes | Present, but `orders.restaurant_id` and `delivery_batches.restaurant_id` have no FK to `restaurants.id`. |
| `campus_menu_items` | Yes | Has `UNIQUE (swiggy_restaurant_id, swiggy_item_id)` and `CHECK (campus_price_inr > 0)`. Missing upper-bound check (`<= 5000`) and index on `(enabled, published)`. |
| `wallet_accounts` | Yes | Has `CHECK (balance_inr >= 0)` and `student_id` FK -> `users.id`. |
| `subscriptions` | Yes | Has `CHECK (meals_remaining >= 0)` and `student_id` FK -> `users.id`. Missing `CHECK (status IN ('active','paused','expired','cancelled','replaced'))`. |
| `wallet_transactions` | Yes | Has `student_id` FK -> `users.id`. Missing `subscription_id` FK (nullable) and `created_at` index. |
| `orders` | Yes | Has partial unique index `orders_student_date_active_uidx` and `qr_token` UNIQUE. **Missing FKs:** `student_id` has no FK to `users.id` (note: seeded `STU-102`, `STU-103` in `portal-ops.json` are not in `portal-users.json`, which would break a strict FK unless seeded in `users`!). `verified_by_rider_id` / `rider_id` have no FK to `users.id`. Missing `CHECK (amount_inr >= 0)`. |
| `delivery_batches` | Yes | Has `pickup_point_id` FK -> `pickup_points.id`. Missing `UNIQUE (meal_date, restaurant_id, pickup_point_id)` constraint! `rider_id` has no FK to `users.id`. |
| `pickup_points` & `meal_slots` | Yes | Present. Missing `created_at` / `updated_at`. |
| `partner_applications` | Yes | Present. |
| `mcp_shortlisted`, `mcp_search_history`, `mcp_activity_logs` | Yes | Present. |
| `mcp_synced_menus` | **NO** | **Missing from `schema.ts`** (present in `campus-meals-db.json` `syncedMenus` and `DATABASE_MIGRATION_PLAN.md`, not yet created as a table). |
| `mcp_tokens` & `mcp_oauth_clients` | **NO** | **Missing from `schema.ts`** (currently `.data/mcp-tokens.json` and `.data/mcp-oauth-client.json`; needed in DB for stateless/serverless hosting). |
| `mcp_pkce_states` / `rate_limits` | **NO** | Currently in-memory `Map`s (`pendingStates`, `failedAttemptsByIp`, `failedByIp`), lost on restart or multi-instance scaling. |
| `audit_logs`, `failed_handovers`, `contact_inquiries`, `system_settings` | Yes | Present. |

---

## 3. Missing PostgreSQL Repositories (`src/db/repositories.ts`)

Currently `src/db/repositories.ts` implements only **5 functions** (`pgTopUpWallet`, `pgActivateSubscription`, `pgRedeemQrAtomic`, `pgAssignBatch`, `pgGetPublishedCampusMenu`).

**Missing Repositories:**
1. **`authRepository`:** User lookup/creation, `scrypt` login verification, session creation/lookup/deletion/expiry cleanup in `sessions`, DB-backed rate limiting, Super Admin account & audit log persistence.
2. **`studentRepository`:** `getStudentDashboard()`, `createMealOrderTx()` (atomic credit decrement + unique `(student_id, meal_date)`), `skipMealTx()` / `undoSkipMealTx()` (atomic credit refund/deduction + 8 PM IST check), `selectDishTx()`, `changePickupTx()`, `pauseOrCancelSubscription()`.
3. **`riderRepository`:** `getRiderDashboard()`, `setRiderAvailability()`, `updateBatchStatusTx()` (validates rider ownership & state machine).
4. **`restaurantRepository`:** `getRestaurantDashboard()`, `updateKitchenOrderStatus()`.
5. **`adminRepository`:** `getAdminOverview()`, `lockDemandBatchTx()` (atomic order locking + `delivery_batches` upsert), `createPickupPoint()`, `updateMealSlot()`, `getFailedHandovers()`.
6. **`campusMenuRepository`:** `listCampusMenu()`, `upsertCampusMenuItem()` (preserving curated price/enabled/published on re-sync), `patchCampusMenuItem()`.
7. **`mcpRepository`:** `getMcpState()`, `shortlistRestaurant()`, `removeShortlist()`, `appendSearchHistory()`, `appendMcpActivityLog()`, `upsertPartnerApplication()`, `updatePartnerApplication()`, `saveSyncedMenu()`, `saveMcpTokens()`, `loadMcpTokens()`.
8. **`publicRepository`:** `getPublicMenu()`, `createContactInquiry()`.
9. **`superAdminRepository`:** `getOverview()`, `listUsers()`, `updateUserStatus()`, `getSettings()`, `updateSettings()`, `listAuditLogs()`.

---

## 4. Migration Script Audit (`src/db/migrate-json.ts`)

| Check | Status | Finding |
| --- | --- | --- |
| Timestamped backup before writes | **PASS** | Copies `.data/*.json` to `.data/backups/<timestamp>/`. |
| Never deletes `.data/*.json` | **PASS** | Read-only on source JSON files. |
| Repeated execution idempotent | **PASS** | Uses `onConflictDoNothing()`. |
| Missing JSON files imported | **GAPS** | 1. `super-admin-enterprise.json` `users[]` (`STU-102`, `RID-202`, etc.) is **not** imported into `users`.<br>2. `portal-ops.json` `subscriptionHistory` is **not** imported into `subscriptions`.<br>3. `portal-ops.json` `riderAvailability` is **not** imported.<br>4. `campus-meals-db.json` `syncedMenus` is **not** imported (table missing).<br>5. `portal-sessions.json` / `super-admin-sessions.json` are **not** imported. |
| FK & Seed Consistency Risk | **HIGH** | `portal-ops.json` contains `ORD-902` (`STU-102`) and `ORD-903` (`STU-103`) who exist in `super-admin-enterprise.json` / seeded orders but **not** in `portal-users.json`. Adding FKs on `orders.student_id` or `wallet_accounts.student_id` without importing `super-admin-enterprise.json` users + placeholder `STU-103` will fail migration. |
| Record Count Verification | **PARTIAL** | Only runs `SELECT COUNT(*) FROM users`; does not compare per-table source vs. target counts. |

---

## 5. Transaction & Concurrency Gaps

1. **Split-Brain Dual-Write:** `local-server.ts` currently runs `pgTopUpWallet`, `pgActivateSubscription`, `pgRedeemQrAtomic`, and `pgAssignBatch` AND then mutates `.data/portal-ops.json`. Reads still come from `.data/portal-ops.json`, so PostgreSQL and JSON can diverge.
2. **In-Memory Locks Still Active:**
   - `verifyRiderQr()` in `portal-data.ts` still uses in-memory `redeemingTokens = new Set<string>()`.
   - `student/orders` and `student/meal-action` still mutate `.data/portal-ops.json` without DB transactions when `DATABASE_URL` is set.
   - `pendingStates` (OAuth PKCE) and `failedAttemptsByIp` (login rate limiting) are in-memory `Map`s.

---

## 6. Exact Work Remaining Before Neon Is Fully Integrated

1. **Complete `src/db/schema.ts` + new migration:** Add `mcp_synced_menus`, `mcp_tokens`, `mcp_oauth_clients`, `rider_availability` (or `users.availability`), `CHECK` constraints, `UNIQUE (meal_date, restaurant_id, pickup_point_id)` on `delivery_batches`, and FKs after ensuring all seeded users (`STU-102`, `STU-103`, `RID-202`) are seeded in `users`.
2. **Implement all 9 PostgreSQL repositories** in `src/db/repositories/` with full `db.transaction()` protection on meal orders, skip/undo credit refunds, demand lock, and batch status transitions.
3. **Remove dual-write split-brain in `src/server/local-server.ts`:** Route **all** reads and writes cleanly to PostgreSQL repositories when `isPostgresEnabled()` is true, and to JSON only when `PERSISTENCE_MODE=json` in non-production dev.
4. **Update `src/db/migrate-json.ts`:** Import `super-admin-enterprise.json` users, `subscriptionHistory`, `riderAvailability`, `syncedMenus`, and output a full source-vs-target row count verification table.
5. **Run live Neon integration tests** (`npm run db:migrate`, `npm run db:migrate-json`, `npm run db:test`, and full Phases 1–5 E2E suite against Neon).
