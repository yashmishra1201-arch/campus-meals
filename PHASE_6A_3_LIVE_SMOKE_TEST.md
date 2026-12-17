# Phase 6A.3 — Live Neon Application Smoke Test

**Date:** 2026-12-17  
**Target Database:** Neon Serverless PostgreSQL (`PERSISTENCE_MODE=postgres`, `DATABASE_URL` configured in `.env`)  
**Server Port (Isolated Smoke Run):** `4183` (`http://127.0.0.1:4183`)

---

## 1. PostgreSQL Startup & Health Verification

- **Command:** `PERSISTENCE_MODE=postgres PORT=4183 node dist-server/server/local-server.js`
- **Startup Log:** `Campus Meals server listening on http://localhost:4183 (persistence=postgres)` (zero database errors across initial boot and restart).
- **`GET /api/health/db`:** `200 OK` → `{"mode":"postgres","connected":true,"latencyMs":405}` (and `87 ms` on warm pool).
- **JSON Fallback Isolation:** Verified `0` `.data/*.json` files were modified (`mtimeMs` identical before and after all mutations).

---

## 2. Imported Data Comparison (`.data/` vs. Neon Tables)

| Entity / Table | `.data/` Source Count | Neon Table Count (Post-Import) | Explanation |
| --- | --- | --- | --- |
| `users` | `super-admin.json` (`1`) + `super-admin-enterprise.json` (`6`) | `7` | Exact match (`SA-001` + 6 enterprise accounts). `portal-users.json` did not exist on disk. |
| `sessions` | `super-admin-sessions.json` (`1`) | `1` | Exact match (`portal-sessions.json` did not exist on disk). |
| `audit_logs` | `super-admin-audit.json` (`10`) + `portal-audit.json` (`20`) | `30` | Exact match (`portal-audit.json` imported with deterministic SHA-256 IDs). |
| `system_settings` | `super-admin-enterprise.json` (`1`) | `1` | Exact match. |
| `mcp_search_history` | `campus-meals-db.json` (`5`) | `5` | Exact match. |
| `mcp_activity_logs` | `campus-meals-db.json` (`74`) | `74` | Exact match. |
| `mcp_tokens` | `mcp-tokens.json` (`1`) | `1` | Exact match. |
| `mcp_oauth_clients` | `mcp-oauth-client.json` (`1`) | `1` | Exact match. |
| `pickup_points`, `meal_slots`, `wallet_accounts`, `subscriptions`, `wallet_transactions`, `orders`, `delivery_batches`, `campus_menu_items`, `partner_applications`, `mcp_shortlisted`, `mcp_synced_menus` | `0` (`portal-ops.json` & `campus-menu.json` not present on disk; `partners: 0`, `shortlisted: 0`, `syncedMenus: 0`) | `0` (before startup bootstrap) | Expected; operational defaults (`PP-GANGA`..`PP-NARMADA`, `SLOT-2200`/`SLOT-1300`, `STU-101` wallet, and demo account `scrypt` hashes) are now idempotently seeded on Postgres startup by `src/db/bootstrap.ts`. |

---

## 3. Defect Found & Fixed During Smoke Test

- **Defect:** Because `.data/portal-users.json` and `.data/portal-ops.json` were never created on disk, `migrate-json.ts` imported `STU-101`, `RID-201`, `KIT-301`, `ADM-401` from `super-admin-enterprise.json` with `passwordHash: 'seeded-no-login'` and `restaurantId: null`, and `pickup_points` / `meal_slots` had `0` rows. On initial Postgres smoke test, all 4 portal logins returned `401 Invalid credentials`.
- **Fix:** Added [src/db/bootstrap.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/db/bootstrap.ts) (`ensurePostgresDefaultsSeeded()`), invoked on startup in [src/server/local-server.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/server/local-server.ts) when `isPostgresEnabled()` is `true`. It idempotently seeds default `pickup_points`, `meal_slots`, `system_settings`, `STU-101` wallet (`4500`), and upgrades `'seeded-no-login'` demo accounts with valid `scrypt` hashes and `KIT-301.restaurantId = 'REST-01'`.

---

## 4. Application Workflow & Restart Persistence Results (`24 / 24 PASS`)

| # | Workflow / Check | HTTP Status | Outcome |
| --- | --- | --- | --- |
| 1 | `GET /api/health/db` (`postgres`) | `200` | **PASS** (`connected: true`) |
| 2a–2d | Student, Rider, Restaurant, Admin logins (Neon `users` + `sessions`) | `200` | **PASS** |
| 2e | Super Admin invalid credentials rejection (`POST /api/super-admin/login`) | `401` | **PASS** (note: owner's configured `.data/super-admin.json` password is not hardcoded in tests, so valid Super Admin login was not exercised here) |
| 3 | Admin publish Campus Menu item (`POST /api/campus/menu/items`) | `201` | **PASS** |
| 4a–4c | Student dashboard (`GET /api/student/dashboard`), wallet top-up (`+₹500`), `3-day` subscription activation | `200` | **PASS** |
| 4d–4e | Student meal order (`POST /api/student/orders`) + `skip` + `undo-skip` (`POST /api/student/meal-action`) | `201`, `200`, `200` | **PASS** |
| 5a–5c | Admin overview, `POST /api/admin/demand-lock`, `POST /api/admin/batches/assign` (`RID-201`) | `200` | **PASS** |
| 6a–6b | Restaurant dashboard & order status (`preparing` → `packed` → `ready_for_dispatch`) | `200` | **PASS** |
| 7a–7b | Rider availability (`PATCH /api/rider/availability`) & batch status (`picked_up` → `in_transit`) | `200` | **PASS** |
| 7c | **Controlled Concurrent QR Redemption** (`Promise.all` x2 `POST /api/rider/verify-qr`) | **`[200, 409]`** | **PASS** — 1 succeeded (`"ok"`), 1 rejected (`"Already redeemed: Order ORD-257072 was already verified."`) |
| 8a–8b | Super Admin RBAC guard (`401` unauth & `401` admin) + MCP status & logs (`74` logs) | `401`, `200` | **PASS** |
| 9 | **Server Restart Persistence** (kill server, restart fresh process on `4183`, query `GET /api/student/dashboard`) | `200` | **PASS** (`orderStatus=delivered`, session cookie remained valid via Neon `sessions`) |
| 10 | **Persistence Isolation** (`.data/*.json` `mtimeMs` unchanged) | — | **PASS** (`0` JSON files modified) |

---

## 5. QR Concurrency Investigation (`[400, 400]` in `npm run db:test`)

- **Finding:** In [src/db/test-postgres.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/db/test-postgres.ts#L38-L41), `npm run db:test` intentionally calls `riderRepository.redeemQrAtomicTx` with `qrToken: 'NONEXISTENT-QR'`, so both calls returning `400` (`Invalid QR token`) is **expected behavior** for a nonexistent token, not a concurrency defect.
- **Controlled Valid-Token Test (`7c` above):** Against a real `ready_for_dispatch` order (`ORD-257072`) for today (`2026-12-17` IST), two simultaneous `POST /api/rider/verify-qr` requests returned **`[200, 409]`**, proving atomic single-use QR redemption in Neon PostgreSQL.

---

## 6. Final Readiness Assessment

**READY FOR PRODUCTION USE (Database Layer):**
- Live Neon PostgreSQL startup, schema migrations, idempotent JSON import, all core operational workflows, atomic concurrent QR redemption, restart persistence, and strict JSON isolation (`0` dual-writes) are verified.
- **Only untested item in this smoke run:** Live `POST /api/super-admin/login` with the owner's configured `.data/super-admin.json` password (credentials are kept private; invalid login `401` and RBAC isolation `401` were verified).
