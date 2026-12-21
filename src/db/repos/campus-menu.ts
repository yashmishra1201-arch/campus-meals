import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import { campusMenuItems } from '../schema.js';
import { deduplicateCampusDishes, makeCampusMenuId } from '../../server/campus-menu.js';

export const campusMenuRepository = {
  async listAll() {
    const db = getDb();
    const rows = await db.select().from(campusMenuItems).orderBy(desc(campusMenuItems.updatedAt));
    return deduplicateCampusDishes(
      rows.map((r) => ({
        ...r,
        originalSwiggyPriceInr: r.originalSwiggyPriceInr ? Number(r.originalSwiggyPriceInr) : undefined,
        campusPriceInr: Number(r.campusPriceInr),
        imageUrl: r.imageUrl ?? undefined,
        lastSyncedAt: r.lastSyncedAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }))
    );
  },

  async listPublished() {
    const db = getDb();
    const rows = await db
      .select()
      .from(campusMenuItems)
      .where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true)))
      .orderBy(desc(campusMenuItems.updatedAt));
    return deduplicateCampusDishes(
      rows.map((r) => ({
        ...r,
        originalSwiggyPriceInr: r.originalSwiggyPriceInr ? Number(r.originalSwiggyPriceInr) : undefined,
        campusPriceInr: Number(r.campusPriceInr),
        imageUrl: r.imageUrl ?? undefined,
        lastSyncedAt: r.lastSyncedAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }))
    );
  },

  async upsertItem(input: {
    partnerId?: string;
    swiggyRestaurantId: string;
    restaurantName: string;
    swiggyItemId: string;
    name: string;
    category?: string;
    description?: string;
    isVeg?: boolean;
    originalSwiggyPriceInr?: number;
    campusPriceInr?: number;
    imageUrl?: string;
    enabled?: boolean;
    published?: boolean;
  }) {
    const swiggyRestaurantId = input.swiggyRestaurantId.trim();
    const swiggyItemId = input.swiggyItemId.trim();
    const name = input.name.trim();
    if (!swiggyRestaurantId || !swiggyItemId || !name) {
      return { ok: false as const, error: 'swiggyRestaurantId, swiggyItemId, and name are required.' };
    }
    const rawPrice =
      input.campusPriceInr !== undefined ? Number(input.campusPriceInr) : Number(input.originalSwiggyPriceInr ?? 129);
    if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 5000) {
      return { ok: false as const, error: 'campusPriceInr must be between ₹1 and ₹5000.' };
    }

    const db = getDb();
    const campusMenuId = makeCampusMenuId(swiggyRestaurantId, swiggyItemId);
    const now = new Date();

    // Prevent duplicate entries for the same restaurant + dish name even if swiggyItemId differs
    const existingByName = await db
      .select()
      .from(campusMenuItems)
      .where(
        and(
          eq(campusMenuItems.swiggyRestaurantId, swiggyRestaurantId),
          sql`lower(trim(${campusMenuItems.name})) = ${name.toLowerCase()}`
        )
      )
      .limit(1);

    let entry;
    if (existingByName[0] && existingByName[0].swiggyItemId !== swiggyItemId) {
      const [updated] = await db
        .update(campusMenuItems)
        .set({
          name,
          restaurantName: input.restaurantName || existingByName[0].restaurantName,
          category: input.category || existingByName[0].category,
          description: input.description !== undefined ? input.description : existingByName[0].description,
          isVeg: typeof input.isVeg === 'boolean' ? input.isVeg : existingByName[0].isVeg,
          originalSwiggyPriceInr:
            typeof input.originalSwiggyPriceInr === 'number'
              ? String(input.originalSwiggyPriceInr)
              : existingByName[0].originalSwiggyPriceInr,
          imageUrl: input.imageUrl || existingByName[0].imageUrl,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .where(eq(campusMenuItems.campusMenuId, existingByName[0].campusMenuId))
        .returning();
      entry = updated;
    } else {
      const [upserted] = await db
        .insert(campusMenuItems)
        .values({
          campusMenuId,
          partnerId: input.partnerId || 'SWIGGY-DIRECT',
          swiggyRestaurantId,
          restaurantName: input.restaurantName || 'Swiggy Partner',
          swiggyItemId,
          name,
          category: input.category || 'Main Course',
          description: input.description || '',
          isVeg: input.isVeg !== false,
          originalSwiggyPriceInr: input.originalSwiggyPriceInr !== undefined ? String(input.originalSwiggyPriceInr) : null,
          campusPriceInr: String(Math.round(rawPrice * 100) / 100),
          imageUrl: input.imageUrl ?? null,
          enabled: input.enabled !== false,
          published: Boolean(input.published),
          lastSyncedAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [campusMenuItems.swiggyRestaurantId, campusMenuItems.swiggyItemId],
          set: {
            // Refresh Swiggy metadata without overwriting curated campusPriceInr, enabled, or published
            name,
            restaurantName: input.restaurantName || undefined,
            category: input.category || undefined,
            description: input.description !== undefined ? input.description : undefined,
            isVeg: typeof input.isVeg === 'boolean' ? input.isVeg : undefined,
            originalSwiggyPriceInr:
              typeof input.originalSwiggyPriceInr === 'number' ? String(input.originalSwiggyPriceInr) : undefined,
            imageUrl: input.imageUrl || undefined,
            lastSyncedAt: now,
            updatedAt: now,
          },
        })
        .returning();
      entry = upserted;
    }

    const items = await this.listAll();
    return {
      ok: true as const,
      entry: {
        ...entry,
        originalSwiggyPriceInr: entry.originalSwiggyPriceInr ? Number(entry.originalSwiggyPriceInr) : undefined,
        campusPriceInr: Number(entry.campusPriceInr),
        imageUrl: entry.imageUrl ?? undefined,
        lastSyncedAt: entry.lastSyncedAt.toISOString(),
        updatedAt: entry.updatedAt.toISOString(),
      },
      items,
    };
  },

  async patchItem(campusMenuId: string, patch: { campusPriceInr?: number; enabled?: boolean; published?: boolean }) {
    const db = getDb();
    const updates: Partial<typeof campusMenuItems.$inferInsert> = { updatedAt: new Date() };
    if (patch.campusPriceInr !== undefined) {
      const p = Number(patch.campusPriceInr);
      if (!Number.isFinite(p) || p <= 0 || p > 5000) {
        return { ok: false as const, status: 400, error: 'campusPriceInr must be between ₹1 and ₹5000.' };
      }
      updates.campusPriceInr = String(Math.round(p * 100) / 100);
    }
    if (typeof patch.enabled === 'boolean') updates.enabled = patch.enabled;
    if (typeof patch.published === 'boolean') updates.published = patch.published;

    const [updated] = await db
      .update(campusMenuItems)
      .set(updates)
      .where(eq(campusMenuItems.campusMenuId, campusMenuId))
      .returning();

    if (!updated) return { ok: false as const, status: 404, error: 'Campus menu item not found.' };
    const items = await this.listAll();
    return {
      ok: true as const,
      status: 200,
      entry: {
        ...updated,
        originalSwiggyPriceInr: updated.originalSwiggyPriceInr ? Number(updated.originalSwiggyPriceInr) : undefined,
        campusPriceInr: Number(updated.campusPriceInr),
        imageUrl: updated.imageUrl ?? undefined,
        lastSyncedAt: updated.lastSyncedAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
      items,
    };
  },
};
