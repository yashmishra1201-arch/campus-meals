# Campus Meals — Neon PostgreSQL Migration Plan

**Created:** 2026-12-17  
**Target Database:** Neon Serverless PostgreSQL  
**ORM & Migration Tool:** Drizzle ORM (`drizzle-orm` + `@neondatabase/serverless` + `drizzle-kit`)

---

## 1. Existing Persistence Audit (`.data/` JSON Files)

Currently, Campus Meals persists all state in local JSON files under `.data/`:

| File | Current Writer | Entities Stored |
| --- | --- | --- |
| `.data/campus-meals-db.json` | `src/server/store.ts` | `shortlisted`, `searchHistory`, `partners`, `syncedMenus`, `activityLogs` |
| `.data/campus-menu.json` | `src/server/campus-menu.ts` | Curated `CampusMenuEntry[]` (`CMK-M-<restId>-<itemId>`) |
| `.data/portal-users.json` | `src/server/portal-auth.ts` | `student`, `rider`, `restaurant`, `admin` accounts (`scrypt` hashes) |
| `.data/portal-sessions.json` | `src/server/portal-auth.ts` | Operational role sessions (`tokenHash`, `expiresAt`) |
| `.data/portal-ops.json` | `src/server/portal-data.ts` | `walletBalances`, `subscriptions`, `subscriptionHistory`, `transactions`, `pickupPoints`, `mealSlots`, `menu`, `orders`, `batches`, `failedHandovers`, `riderAvailability`, `inquiries` |
| `.data/super-admin.json` | `src/server/super-admin.ts` | Super Admin account (`scrypt` hash) |
| `.data/super-admin-sessions.json` | `src/server/super-admin.ts` | Super Admin sessions |
| `.data/super-admin-audit.json` | `src/server/super-admin.ts` | Security & operational audit logs |
| `.data/super-admin-enterprise.json` | `src/server/super-admin.ts` | Managed user directory & `SystemSettings` |
| `.data/mcp-tokens.json` / `mcp-oauth-client.json` | `src/server/store.ts` | Swiggy MCP OAuth 2.1 PKCE tokens & dynamic client registration |

---

## 2. ORM Evaluation & Choice: Drizzle ORM vs. Prisma

| Criterion | Drizzle ORM (`drizzle-orm` + `@neondatabase/serverless`) | Prisma |
| --- | --- | --- |
| Bundle & Binary Footprint | Pure TypeScript, zero native query engine binary | Requires Rust query engine binary + `prisma generate` |
| `NodeNext` ESM Compatibility | Native ESM TypeScript without generated CJS shims | Requires custom generator config for `NodeNext` |
| Atomic Transactions & Row Locks | Direct `db.transaction()` with `FOR UPDATE` & `UPDATE ... WHERE ... RETURNING` | Limited native `FOR UPDATE` without raw SQL |
| Neon Serverless Support | Official `@neondatabase/serverless` Pool + WebSocket/HTTP driver | Supported via adapter |

**Decision:** **Drizzle ORM** with `@neondatabase/serverless` (pooled `DATABASE_URL` for runtime, direct `DIRECT_DATABASE_URL` for `drizzle-kit` migrations).

---

## 3. Proposed Normalized PostgreSQL Schema (`src/db/schema.ts`)

1. `users` (`id` PK, `username` UNIQUE, `email` UNIQUE, `name`, `role`, `status`, `password_hash`, `restaurant_id`, `campus_zone`, `last_login_at`, `created_at`, `updated_at`)
2. `sessions` (`token_hash` PK, `user_id` FK -> `users.id`, `role`, `ip`, `expires_at`, `created_at`)
3. `restaurants` (`id` PK, `swiggy_restaurant_id` UNIQUE, `name`, `cuisines`, `area`, `kitchen_address`, `fssai_number`, `staging_bay`, `packaging_type`, `status`, `created_at`)
4. `campus_menu_items` (`campus_menu_id` PK, `partner_id`, `swiggy_restaurant_id`, `restaurant_name`, `swiggy_item_id`, `name`, `category`, `description`, `is_veg`, `original_swiggy_price_inr` numeric(10,2), `campus_price_inr` numeric(10,2) CHECK > 0, `image_url`, `enabled`, `published`, `last_synced_at`, `updated_at`, UNIQUE(`swiggy_restaurant_id`, `swiggy_item_id`))
5. `pickup_points` (`id` PK, `name`, `zone`, `batch_code`, `active`)
6. `meal_slots` (`id` PK, `label`, `delivery_window`, `cutoff_time`, `active`)
7. `wallet_accounts` (`student_id` PK FK -> `users.id`, `balance_inr` numeric(10,2) CHECK >= 0, `updated_at`)
8. `subscriptions` (`subscription_id` PK, `student_id` FK -> `users.id`, `plan`, `status`, `meals_total`, `meals_remaining` CHECK >= 0, `price_inr` numeric(10,2), `start_date`, `end_date`, `paused_until`, `started_at`)
9. `wallet_transactions` (`tx_id` PK, `student_id` FK -> `users.id`, `subscription_id`, `type`, `amount_inr` numeric(10,2), `credits_delta`, `payment_status`, `note`, `created_at`)
10. `orders` (`order_id` PK, `student_id` FK -> `users.id`, `subscription_id`, `restaurant_id`, `dish_id`, `dish_name`, `is_veg`, `meal_date`, `slot_id`, `slot_label`, `pickup_point_id` FK -> `pickup_points.id`, `pickup_point_name`, `status`, `payment_status`, `locked_at_cutoff`, `qr_token` UNIQUE, `qr_verified_at`, `verified_by_rider_id`, `rider_id`, `amount_inr` numeric(10,2), `created_at`) — plus partial unique index on `(student_id, meal_date) WHERE status != 'cancelled'`!
11. `delivery_batches` (`batch_id` PK, `meal_date`, `restaurant_id`, `restaurant_pickup`, `pickup_point_id`, `pickup_point_name`, `order_ids` jsonb, `rider_id`, `status`, `assigned_at`, `picked_up_at`, `completed_at`)
12. `partner_applications` (`partner_id` PK, `swiggy_restaurant_id` UNIQUE, `restaurant_name`, `cuisines`, `area`, `status`, `contact` jsonb, `operating_slots` jsonb, `kitchen_dispatch` jsonb, `review_notes`, `rejected_reason`, `created_at`, `updated_at`, `approved_at`)
13. `mcp_shortlisted`, `mcp_search_history`, `mcp_activity_logs`, `mcp_synced_menus`, `mcp_tokens` (server-side only)
14. `audit_logs`, `failed_handovers`, `contact_inquiries`, `system_settings`

---

## 4. Transaction Boundaries & Concurrency Protection

- **Wallet & Subscription Activation:** `db.transaction()` locks `wallet_accounts` with `SELECT ... FOR UPDATE`, verifies `balance_inr >= price_inr`, atomically deducts balance, inserts `subscriptions` + `wallet_transactions`.
- **Meal Order Creation:** `db.transaction()` locks `subscriptions` row (`FOR UPDATE`), verifies `status = 'active'` and `meals_remaining > 0`, enforces unique `(student_id, meal_date)` constraint, decrements `meals_remaining`, inserts `orders` + `wallet_transactions`.
- **QR Redemption (Concurrent-Safe):** Single atomic `UPDATE orders SET status = 'delivered', qr_verified_at = NOW(), verified_by_rider_id = $riderId WHERE qr_token = $token AND status NOT IN ('delivered', 'cancelled', 'skipped') AND qr_verified_at IS NULL AND meal_date = $today AND pickup_point_id = $pickupPointId RETURNING *`. Two concurrent requests cannot both succeed.

---

## 5. Migration & Rollback Strategy

1. **Backup:** `npm run db:migrate-json` copies `.data/*.json` to `.data/backups/<timestamp>/` before any DB writes.
2. **Idempotent Import:** Uses `ON CONFLICT DO NOTHING` / `ON CONFLICT DO UPDATE` in dependency order (`users` → `pickup_points` / `meal_slots` → `wallet_accounts` → `subscriptions` → `campus_menu_items` → `orders` → `delivery_batches` → `audit_logs`).
3. **Rollback:** Existing `.data/*.json` files are never deleted or overwritten by the migration script. Setting `PERSISTENCE_MODE=json` (development only) or restoring `.data/backups/<timestamp>/` reverts cleanly. In `NODE_ENV=production`, missing `DATABASE_URL` fails fast at startup rather than silently falling back to local JSON.

## Phase 6A.2 Completion Summary
- **Schema (`drizzle/0001_serious_lethal_legion.sql`):** Expanded to 22 tables (`mcp_synced_menus`, `mcp_tokens`, `mcp_oauth_clients`, `users.availability`, `batches_date_rest_pp_uidx`, and `CHECK` constraints).
- **Repositories (`src/db/repos/`):** Implemented all 9 modules (`auth`, `public`, `campusMenu`, `student`, `rider`, `restaurant`, `admin`, `superAdmin`, `mcp`) exported via `src/db/repositories.ts`.
- **Single Source of Truth:** Removed split-brain dual-writes; when `isPostgresEnabled()` is `true`, all endpoints read and write exclusively to PostgreSQL. See [PHASE_6A_2_TEST_RESULTS.md](PHASE_6A_2_TEST_RESULTS.md).
