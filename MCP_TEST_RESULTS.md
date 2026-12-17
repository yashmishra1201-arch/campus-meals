# Swiggy MCP Live Test Results

**Test Run Timestamp:** 2026-12-17T02:03:00+05:30  
**Mode:** Read-Only Live MCP Verification (Zero orders, payments, or mutations executed)

---

## 1. Live Swiggy MCP Protocol & Tool Tests

| Test | Tool / Endpoint | Observed Result | Status |
| --- | --- | --- | --- |
| Initialize & Tool Discovery | `initialize` + `notifications/initialized` + `tools/list` | Discovered **20** tools from `https://mcp.swiggy.com/food` | **PASS** |
| Delivery Address Lookup | `get_addresses` | Returned **9** saved delivery addresses; first `addressId`: `d0s06acc6dpo8sm5in10__AbqjaASiXPkPVBK5hWWbEn` | **PASS** |
| Restaurant Discovery | `search_restaurants` (`query: "biryani"`) | Returned **10** restaurants (`hasMore: true`); first: `458029` (`Behrouz Biryani (Ad)`) | **PASS** |
| Restaurant Menu Retrieval | `get_restaurant_menu` (`restaurantId: "458029"`) | Returned **5** categories and **38** items (`hasMore: true`); first item: `Hyderabadi Zaikedaar Paneer Biryani (Paneer Dum Biryani)(Spicy)` (`₹419`) | **PASS** |
| Dish Search | `search_menu` (`query: "paneer"`, `vegFilter: 1`) | Returned **10** vegetarian dish matches | **PASS** |
| Restaurant `imageUrl` Presence | `search_restaurants` response | Present: `https://media-assets.swiggy.com/swiggy/image/upload/FOOD_CATALOG/IMAGES/CMS/2026/2/2/8579fdd2-d448-4b34-8b6c-19a9d99649ad_324a5c58-910f-4567-83e5-174d560438ee.jpeg` | **PASS** |
| Dish `imageUrl` Presence | `get_restaurant_menu` response | Present: `https://media-assets.swiggy.com/swiggy/image/upload/FOOD_CATALOG/IMAGES/CMS/2026/2/2/53f43657-cbd6-48ad-98b4-5d8ee82755a9_33c1b066-1ae9-41ef-96f9-c32dc9c3aa04.jpeg` | **PASS** |

---

## 2. Audit Fixes Applied During Verification

1. **Dish `imageUrl` Extraction ([types.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/server/types.ts), [swiggy-mcp.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/server/swiggy-mcp.ts)):** `normalizeMenuItem()` now extracts `imageUrl` (or `imageId`/`cloudinaryImageId`) onto `SwiggyMenuItem.imageUrl`, matching `normalizeRestaurant()`.
2. **Fetch Timeout Protection ([swiggy-mcp.ts](file:///d:/PROJECTS/Swiggy_CC/campus-meals/src/server/swiggy-mcp.ts)):** Added `signal: AbortSignal.timeout(MCP_TIMEOUT_MS)` (`20_000` ms default, configurable via `SWIGGY_MCP_TIMEOUT_MS`) to all 5 OAuth and MCP `fetch()` calls.

---

## 3. Code-Level Observations

- `search_restaurants` schema uses `offset` for pagination while `get_restaurant_menu` uses `page`/`pageSize`; `swiggy-mcp.ts` currently passes `page`/`cursor` when supplied.
- Partner onboarding (`Discovered → Shortlisted → Contacted → Verification Pending → Approved / Rejected`), non-destructive menu sync, and real MCP activity logs remain verified against `.data/campus-meals-db.json` and `/api/campus/*` endpoints.

---

## 4. Phase 2 Live End-to-End Integration Test Results (`task-456`)

| Test Case | Observed Live Result | Status |
| --- | --- | --- |
| Token Isolation (`GET /api/mcp/status`) | `auth=True`, `tokenLeaked=False` | **PASS** |
| Session Init (`POST /api/mcp/connect`) | `tools=20` | **PASS** |
| Address Lookup (`GET /api/mcp/addresses`) | `count=9` | **PASS** |
| Restaurant Discovery + `offset` Pagination | Page 1: `10` (`Behrouz Biryani (Ad)`), Page 2: `10` (`Veg Meals By Lunchbox (Ad)`), `img=True` | **PASS** |
| Restaurant Menu + `page` Pagination | Page 1: `38` items, Page 2: `39` items, `itemImg=True` | **PASS** |
| Dish Search (`search_menu`, `vegOnly=true`) | `count=10` vegetarian dishes | **PASS** |
| Disconnection & Recovery | `POST /api/mcp/disconnect` → `auth=False`; restore token + `POST /api/mcp/connect` → `connected=True`, `tools=20` | **PASS** |

---

## 5. Phase 3 Campus Menu & Operational Integration Test Results (`task-489`)

| Test Case | Observed Result | Status |
| --- | --- | --- |
| Live Swiggy Dish Import + Deduplication (`POST /api/campus/menu/items`) | `id=CMK-M-458029-188460237`, duplicate import kept `count=1` and `preservedPrice=159` | **PASS** |
| Price Validation (`PATCH` with `campusPriceInr: -10`) | Rejected with HTTP `400` | **PASS** |
| Publish & Price Update (`PATCH` `₹149`, `published=true`) | `price=149`, `published=True` | **PASS** |
| Unauthorized Access (`student` calling `PATCH /api/campus/menu/items/:id`) | Rejected with HTTP `403` | **PASS** |
| Student Portal Live Menu & `select-dish` | `hasLive=True`, `price=149`, `selectedDish=Hyderabadi Zaikedaar Paneer Biryani (Paneer Dum Biryani)(Spicy)` | **PASS** |
| Restaurant Portal `assignedMenu` | `count=1` | **PASS** |
| Server Restart Persistence (Server #1 killed → Server #2 started) | `persistedCount=1`, `price=149`, `published=True` | **PASS** |
| Unpublish (`published=false`) | Student Portal `hasLiveCampusMenu=False` | **PASS** |
| Student Wallet & Seeded Night Batch Orders | Closed-loop demo data in `.data/portal-ops.json` | **MOCKED** |

---

## 6. Phase 4 Subscription, Cutoff & Order Lifecycle Test Results

| Test Case | Observed Result | Status |
| --- | --- | --- |
| `Asia/Kolkata` 8 PM Cutoff Helper (`isPastCutoffForDate`) | `19:59 IST` → `false`, `20:01 IST` → `true`, tomorrow `20:01 IST` → `false` | **PASS** |
| Subscription Activation (`3-day`, `₹369`) | `id=SUB-101-09583`, `credits=3`, `2026-12-17 -> 2026-12-20`, `wallet=4131` | **PASS** |
| Meal Order Creation & Credit Deduction (`POST /api/student/orders`) | `id=ORD-409619`, `creditsAfter=2` | **PASS** |
| Duplicate Meal Prevention (same date) | Rejected with HTTP `409` | **PASS** |
| Unpublished / Fake Dish Rejection | Rejected with HTTP `400` | **PASS** |
| Skip & Undo-Skip Credit Accounting | Skip → `credits=3`; Undo-skip → `credits=2` | **PASS** |
| Student RBAC on `POST /api/admin/demand-lock` | Rejected with HTTP `403` | **PASS** |
| Admin Demand Lock & Aggregation | `newlyLocked=1`, `confirmed=1` | **PASS** |
| Locked Order Modification Rejection | Rejected with HTTP `400` | **PASS** |
| Server Restart Persistence | `subPlan=3-day`, `credits=2`, `txCount=5` | **PASS** |
| Closed-Loop Wallet & Subscription Payments | Simulated ledger (`simulated_paid` / `simulated_credit`) | **MOCKED** |
