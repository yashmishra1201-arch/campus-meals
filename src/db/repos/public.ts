import { and, eq } from 'drizzle-orm';
import { deduplicateCampusDishes } from '../../server/campus-menu.js';
import { computePlanSavingsVsStandard } from '../../server/pricing-engine.js';
import { getDb } from '../client.js';
import { campusMenuItems, contactInquiries, mealSlots, pickupPoints } from '../schema.js';
import { pricingRepository } from './pricing.js';

export const publicRepository = {
  async getPublicMenu() {
    const db = getDb();
    const [published, pps, slots, pricing] = await Promise.all([
      db
        .select()
        .from(campusMenuItems)
        .where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true))),
      db.select().from(pickupPoints).where(eq(pickupPoints.active, true)),
      db.select().from(mealSlots).where(eq(mealSlots.active, true)),
      pricingRepository.getActiveConfig(),
    ]);

    const menu = deduplicateCampusDishes(
      published.map((d) => ({
        id: d.campusMenuId,
        name: d.name,
        description: d.description || 'Approved Campus Meals dish',
        isVeg: d.isVeg,
        priceInr: Number(d.campusPriceInr),
        slotId: 'SLOT-2200',
        restaurantId: d.swiggyRestaurantId,
        restaurantName: d.restaurantName,
        imageUrl: d.imageUrl ?? undefined,
      }))
    );

    const plans = Object.values(pricing.plans).map((p) => {
      const sav = computePlanSavingsVsStandard(p, pricing.standardMealInr);
      return {
        id: p.id,
        name: p.name,
        meals: p.meals,
        days: p.days,
        priceInr: p.priceInr,
        perMealInr: p.perMealInr,
        badge: p.badge,
        savingsInr: sav.savingsInr,
      };
    });

    return {
      menu,
      pickupPoints: pps,
      mealSlots: slots,
      plans,
      pricing: {
        version: pricing.version,
        standardMealInr: pricing.standardMealInr,
        singleNightTrialInr: pricing.singleNightTrialInr,
        monthlyMealRateInr: pricing.monthlyMealRateInr,
        addons: pricing.addons,
      },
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
