import { and, eq } from 'drizzle-orm';
import { getDb } from '../client.js';
import { campusMenuItems, mealSlots, orders } from '../schema.js';
import { buildRestaurantFinancials } from '../../server/financial-reports.js';
import { todayDateStr, type OrderStatus } from '../../server/portal-data.js';
import { pricingRepository } from './pricing.js';

export const restaurantRepository = {
  async getDashboard(user: { id: string; name: string; restaurantId: string | null }) {
    const restId = user.restaurantId || 'REST-01';
    const today = todayDateStr();
    const db = getDb();

    const [restOrders, slots, assignedMenu, pricing] = await Promise.all([
      db.select().from(orders).where(eq(orders.restaurantId, restId)),
      db.select().from(mealSlots),
      db
        .select()
        .from(campusMenuItems)
        .where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true))),
      pricingRepository.getActiveConfig(),
    ]);

    const todayOrders = restOrders.filter((o) => o.mealDate === today);
    const mealPrepCounts: Record<string, number> = {};
    const pickupPackingCounts: Record<string, number> = {};
    for (const o of todayOrders) {
      if (o.status !== 'cancelled' && o.status !== 'skipped') {
        mealPrepCounts[o.dishName] = (mealPrepCounts[o.dishName] || 0) + 1;
        pickupPackingCounts[o.pickupPointName] = (pickupPackingCounts[o.pickupPointName] || 0) + 1;
      }
    }

    return {
      profile: { id: user.id, name: user.name, restaurantId: restId },
      mealSlots: slots,
      assignedMenu: assignedMenu.map((m) => ({
        campusMenuId: m.campusMenuId,
        name: m.name,
        category: m.category,
        campusPriceInr: Number(m.campusPriceInr),
        isVeg: m.isVeg,
      })),
      todayOrders,
      historyOrders: restOrders.filter((o) => o.mealDate !== today || o.status === 'delivered'),
      summary: {
        confirmed: todayOrders.filter((o) => !['cancelled', 'skipped'].includes(o.status)).length,
        cancelled: todayOrders.filter((o) => o.status === 'cancelled').length,
        skipped: todayOrders.filter((o) => o.status === 'skipped').length,
      },
      mealPrepCounts,
      pickupPackingCounts,
      financials: buildRestaurantFinancials(
        restOrders.map((o) => ({
          ...o,
          amountInr: Number(o.amountInr),
          addonPriceInr: Number(o.addonPriceInr || 0),
        })),
        restId,
        pricing,
        today
      ),
    };
  },

  async updateOrderStatus(restId: string, orderId: string, status: OrderStatus) {
    const db = getDb();
    const [updated] = await db
      .update(orders)
      .set({ status })
      .where(and(eq(orders.orderId, orderId), eq(orders.restaurantId, restId)))
      .returning();
    return updated || null;
  },
};
