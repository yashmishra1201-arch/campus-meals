# Phase 7.8.1 — Final Security & QA Audit

**Date:** 2026-12-17

---

## 1. Security Defects Found & Fixed During Phase 7.8.1
1. **`passwordHash` Exposure in `PATCH /api/super-admin/users/:id` (`src/db/repos/super-admin.ts`):**
   - `superAdminRepository.updateUserStatus()` used `db.update(users)...returning()`, which returned all columns including `passwordHash` in the `{ user, users }` response.
   - **Fix:** Stripped `passwordHash` (`const { passwordHash: _omit, ...safeUser } = updated`) before returning. Verified in `verify_phase78_1.mjs` (`B1`, `B2`) that `'passwordHash' in res.user` is `false`.
2. **Invalid Payload Validation & Postgres-to-JSON Fallthrough (`src/server/local-server.ts`):**
   - `PATCH /api/super-admin/users/:id` previously checked `isPostgresEnabled() && (body.status === 'active' || body.status === 'suspended')`, causing invalid `status` values in Postgres mode to fall through to `loadEnterpriseStore()`.
   - **Fix:** Validated `body.status === 'active' || body.status === 'suspended'` upfront (`400 Bad Request` on invalid input), and added `maxBatchCapacity > 0` validation (`400`) on `PATCH /api/super-admin/settings`.

## 2. Production Data & Credential Hygiene
- The owner's real Super Admin credentials (`.data/super-admin.json` / Neon `SA-001`) were never read, exposed, overwritten, or reset.
- All disposable test files (`disp-sa-env`) and Neon test rows (`TEST-SA-QA-99`, `qa-verifier` audit logs) were cleaned up in `finally` blocks.

## 3. Readiness for Phase 7.9
- Backend security, Super Admin mutations, RBAC isolation, audit logging, and cross-portal regressions are verified (`11/11` + `23/23 PASS`).
- Visual QA across `375`–`1440px` remains marked **PENDING** for manual Chrome inspection. Ready for **Phase 7.9 (Swiggy MCP Centre Polish)**.
