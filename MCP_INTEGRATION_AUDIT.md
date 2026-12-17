# Swiggy MCP Integration Audit — Campus Meals

**Audit Date:** 2026-12-17  
**MCP Server:** `https://mcp.swiggy.com/food` (Streamable HTTP JSON-RPC 2.0 + SSE)  
**Auth Protocol:** OAuth 2.1 with PKCE (`S256`) & Dynamic Client Registration (`/auth/register`)

---

## 1. Executive Summary

- **Live OAuth & Session:** **PASS** — Server-side OAuth tokens exist in `.data/mcp-tokens.json` (never exposed to browser). `initialize` + `notifications/initialized` + `tools/list` succeeded against `https://mcp.swiggy.com/food`, discovering **20 official Swiggy Food MCP tools**.
- **Read-Only Discovery & Menu Sync:** **PASS** — `get_addresses` (9 addresses), `search_restaurants` (10 results), `get_restaurant_menu` (5 categories, 38 items), and `search_menu` (10 items) all returned live Swiggy data.
- **Image URLs:** **PASS** — Swiggy's live `search_restaurants` and `get_restaurant_menu` responses include `imageUrl` (`https://media-assets.swiggy.com/swiggy/image/upload/...`) on both restaurants and menu items. `normalizeRestaurant` and `normalizeMenuItem` in `src/server/swiggy-mcp.ts` now extract `imageUrl` for both.
- **Timeouts, Error Handling & Logging:** **PASS (Hardened during audit)** — Added `AbortSignal.timeout(20_000)` (`SWIGGY_MCP_TIMEOUT_MS`) to all 5 `fetch()` calls in `src/server/swiggy-mcp.ts`. All tool calls record duration, summary, HTTP status, and error details to `.data/campus-meals-db.json` (`activityLogs`).
- **Campus Meals Architecture Separation:** **PASS** — Swiggy's individual cart/order/payment tools (`update_food_cart`, `place_food_order`, `confirm_order`, etc.) are intentionally **NOT** wired into Campus Meals' student ordering, subscription, or batch delivery flows.

---

## 2. Security & Token Boundary Audit

| Check | Status | Details |
| --- | --- | --- |
| Tokens stored server-side only | **PASS** | Stored in `.data/mcp-tokens.json` (`.data/` is gitignored). `GET /api/mcp/status` returns only boolean `authenticated`, `authMode`, `tokenExpiresAt`, and `hasRefreshToken`. |
| OAuth 2.1 PKCE (`S256`) | **PASS** | `code_verifier` and `state` held server-side in memory during handshake; exchanged at `/auth/token`. |
| Automatic `refresh_token` | **PASS** | Refreshes within 60s of expiry in `getValidAccessToken()`. |
| Role-based access to `/api/mcp/*` | **PASS** | `local-server.ts` requires `admin` or `super_admin` (`401`/`403` for `student`, `rider`, `restaurant`, or unauthenticated). |
| Timeout handling | **PASS** | `AbortSignal.timeout(MCP_TIMEOUT_MS)` (default 20s) on metadata, registration, token exchange, refresh, and JSON-RPC calls. |

---

## 3. Integration Status Matrix (PASS / FAIL / MOCKED)

| Integration / Capability | Status | Notes |
| --- | --- | --- |
| OAuth 2.1 PKCE + Dynamic Registration | **PASS** | Verified live against `https://mcp.swiggy.com/auth`. |
| `initialize` & `tools/list` (20 tools) | **PASS** | Discovered all 20 tools live. |
| `get_addresses` | **PASS** | Returned 9 saved delivery addresses. |
| `search_restaurants` | **PASS** | Returned 10 live restaurants with `imageUrl`, ratings, SLA, `costForTwo`. |
| `get_restaurant_menu` | **PASS** | Returned 5 categories and 38 live menu items with `imageUrl`, `isVeg`, `price`, `description`. |
| `search_menu` | **PASS** | Returned 10 live dish matches with `vegFilter: 1`. |
| Shortlisting & Search History | **PASS** | Persisted server-side in `.data/campus-meals-db.json`. |
| Partner Onboarding Workflow | **PASS** | `Discovered → Shortlisted → Contacted → Verification Pending → Approved / Rejected` persisted server-side. |
| Menu Sync & Non-Destructive Publish | **PASS** | `POST /api/campus/partners/:id/sync-menu` imports without overwriting `publishedItems`. |
| MCP Activity Logs | **PASS** | Real JSON-RPC timings, summaries, and errors logged per call. |
| Individual Swiggy Cart / Checkout / Payment | **INTENTIONALLY EXCLUDED** | Campus Meals uses internal subscriptions, 8 PM cutoff batching, and QR handover. |
| Student Wallet Top-up & Seeded Night Orders | **MOCKED / SIMULATED** | Closed-loop demo wallet & seeded orders in `.data/portal-ops.json` (separate from Swiggy MCP). |

---

## 4. Phase 2 Live Integration Updates (2026-12-17)

- **Pagination Alignment:** `searchSwiggyRestaurants` now passes `offset` (`offset=0`, `offset=10`, ...) matching `search_restaurants`'s schema; `fetchSwiggyRestaurantMenu` passes `page` (`page=1`, `page=2`, ...) matching `get_restaurant_menu`'s schema.
- **Dish Images:** `mcp-centre.ts` now renders `imageUrl` thumbnails on both `get_restaurant_menu` and `search_menu` dish rows with graceful `onerror` fallback.
- **Campus Menu Builder:** Admins can edit `Campus ₹` selling prices alongside original Swiggy prices, enable/disable dishes, and publish/unpublish curated Campus Meals menus.
- **Deduplication & Caching:** `callMcpTool()` deduplicates concurrent identical tool calls (`inFlightCalls`), and `fetchSwiggyAddresses()` caches addresses for 30s (`cachedAddresses`, invalidated on `disconnectMcp()`).

---

## 5. Phase 3 Campus Menu Management & Operational Integration (2026-12-17)

- **Persistent Campus Menu DB:** Implemented in `src/server/campus-menu.ts` (`.data/campus-menu.json`), keyed by `(swiggyRestaurantId, swiggyItemId)` (`CMK-M-<restId>-<itemId>`) to prevent duplicate entries.
- **Pricing & State Isolation:** Stores `originalSwiggyPriceInr` separately from `campusPriceInr` (validated `> 0` and `<= 5000`), `enabled`, `published`, `imageUrl`, and `lastSyncedAt`. Re-syncing refreshes Swiggy metadata without overwriting curated Campus prices or publish flags.
- **Student Portal Integration:** `GET /api/student/dashboard` serves only `enabled && published` Campus Menu dishes (falling back to seeded dishes when none are published); `POST /api/student/meal-action` (`action: "select-dish"`) lets students select a published dish for tonight's order.
- **Restaurant Portal Integration:** `GET /api/restaurant/dashboard` exposes `assignedMenu` (`enabled && published`) alongside confirmed meal prep quantities and packing lists.
- **Audit Logging & RBAC:** `POST /api/campus/menu/items` and `PATCH /api/campus/menu/items/:id` require `admin` or `super_admin` (`403` for `student`/`rider`/`restaurant`) and write audit events to `.data/super-admin-audit.json`.
