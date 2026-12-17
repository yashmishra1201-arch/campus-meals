import { and, eq } from 'drizzle-orm';
import { getDb } from '../client.js';
import { campusMenuItems, contactInquiries, mealSlots, pickupPoints } from '../schema.js';

export const publicRepository = {
  async getPublicMenu() {
    const db = getDb();
    const [published, pps, slots] = await Promise.all([
      db
        .select()
        .from(campusMenuItems)
        .where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true))),
      db.select().from(pickupPoints).where(eq(pickupPoints.active, true)),
      db.select().from(mealSlots).where(eq(mealSlots.active, true)),
    ]);

    const menu = published.map((d) => ({
      id: d.campusMenuId,
      name: d.name,
      description: d.description || 'Approved Campus Meals dish',
      isVeg: d.isVeg,
      priceInr: Number(d.campusPriceInr),
      slotId: 'SLOT-2200',
      restaurantId: d.swiggyRestaurantId,
      restaurantName: d.restaurantName,
      imageUrl: d.imageUrl ?? undefined,
    }));

    return {
      menu,
      pickupPoints: pps,
      mealSlots: slots,
      plans: [
        { id: '3-day', name: '3-Day Trial Pass', meals: 3, priceInr: 369, perMealInr: 123 },
        { id: '6-day', name: '6-Day Week Pass', meals: 6, priceInr: 714, perMealInr: 119 },
        { id: 'monthly', name: 'Monthly Campus Pass', meals: 26, priceInr: 2990, perMealInr: 115 },
      ],
    };
  },

  async createContactInquiry(input: { name: string; email: string; role: string; message: string }) {
    const db = getDb();
    const id = `INQ-${Date.now()}`;
    const [created] = await db
      .insert(contactInquiries)
      .values({
        id,
        name: input.name,
        email: input.email,
        role: input.role,
        message: input.message,
      })
      .returning();
    return created;
  },
};
