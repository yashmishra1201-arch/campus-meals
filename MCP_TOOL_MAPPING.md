# Swiggy MCP Tool Mapping (All 20 Discovered Tools)

Discovered live via `tools/list` from `https://mcp.swiggy.com/food`.

## 1. Integrated Read-Only Discovery & Menu Tools (5 Tools)

| # | Swiggy MCP Tool | Required Args | Optional Args | Campus Meals Backend Service | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `get_addresses` | — | `page`, `pageSize`, `explicitAddressId`, `selectedAddressId`, `latitude`, `longitude` | `fetchSwiggyAddresses()` → `GET /api/mcp/addresses` | **PASS** |
| 2 | `search_restaurants` | `query` | `addressId`, `latitude`, `longitude`, `offset` | `searchSwiggyRestaurants()` → `POST /api/mcp/restaurants/search` | **PASS** |
| 3 | `get_restaurant_menu` | `restaurantId`, `addressId` | `page`, `pageSize` | `fetchSwiggyRestaurantMenu()` → `POST /api/mcp/restaurants/menu` & `POST /api/campus/partners/:id/sync-menu` | **PASS** |
| 4 | `search_menu` | `query` | `addressId`, `latitude`, `longitude`, `restaurantIdOfAddedItem`, `vegFilter`, `offset` | `searchSwiggyMenu()` → `POST /api/mcp/menu/search` | **PASS** |
| 5 | `report_error` | `tool`, `errorMessage` | `domain`, `flowDescription`, `toolContext`, `userNotes` | Available for future admin diagnostics; currently logged internally via `appendActivityLog()` | **NOT WIRED** |

## 2. Address Mutation Tools (2 Tools — Excluded)

| # | Swiggy MCP Tool | Required Args | Campus Meals Mapping | Status |
| --- | --- | --- | --- | --- |
| 6 | `create_address` | `fullAddress`, `addressLine`, `addressLine2`, `city`, `postalCode`, `addressCategory`, `userName`, `userPhone` | Excluded — Campus pickup points are managed internally in `portal-data.ts` (`POST /api/admin/pickup-points`). | **EXCLUDED** |
| 7 | `delete_address` | `addressId` | Excluded — Prevents destructive mutation of user's Swiggy account addresses. | **EXCLUDED** |

## 3. Individual Food Cart, Order & Payment Tools (13 Tools — Intentionally Excluded)

Per Campus Meals architecture separation, Swiggy's individual food ordering & payment flow must **not** substitute for Campus Meals' subscription, 8 PM cutoff, consolidated kitchen prep, rider batch loop, and QR handover system.

| # | Swiggy MCP Tool | Required Args | Reason Excluded | Status |
| --- | --- | --- | --- | --- |
| 8 | `get_food_cart` | `addressId` | Individual cart flow not used | **EXCLUDED** |
| 9 | `update_food_cart` | `restaurantId`, `cartItems` | Individual cart flow not used | **EXCLUDED** |
| 10 | `flush_food_cart` | — | Destructive cart mutation | **EXCLUDED** |
| 11 | `fetch_food_coupons` | `restaurantId`, `addressId` | Individual checkout not used | **EXCLUDED** |
| 12 | `apply_food_coupon` | `couponCode`, `addressId` | Individual checkout not used | **EXCLUDED** |
| 13 | `place_food_order` | `addressId` | Must not place real Swiggy orders | **EXCLUDED** |
| 14 | `get_food_orders` | `addressId` | Campus orders are in `portal-ops.json` | **EXCLUDED** |
| 15 | `get_food_order_details` | `orderId` | Campus orders are in `portal-ops.json` | **EXCLUDED** |
| 16 | `track_food_order` | — | Campus batch tracking is in Rider/Student portals | **EXCLUDED** |
| 17 | `get_food_delivery_status` | `orderId` | Campus QR handover is in `verifyRiderQr()` | **EXCLUDED** |
| 18 | `get_payment_options` | — | Payment checkout not used | **EXCLUDED** |
| 19 | `check_payment_status` | `paasId` | Payment checkout not used | **EXCLUDED** |
| 20 | `confirm_order` | `orderId` | Must not confirm real Swiggy orders | **EXCLUDED** |

---

## 4. Phase 2 Pagination & UI Parameter Mapping

| Tool | Pagination Parameter | Response Fields Used |
| --- | --- | --- |
| `search_restaurants` | `offset` (`0`, `10`, ...) | `restaurants[]`, `imageUrl`, `avgRating`, `cuisines`, `costForTwo`, `areaName`, `availabilityStatus`, `hasMore` |
| `get_restaurant_menu` | `page` (`1`, `2`, ...) | `categories[]`, `items[]`, `imageUrl`, `isVeg`, `price`, `description`, `variants`, `hasMore` |
| `search_menu` | `vegFilter: 1` (when Veg Only checked) | `items[]`, `imageUrl`, `isVeg`, `price`, `restaurantId`, `restaurantName` |
