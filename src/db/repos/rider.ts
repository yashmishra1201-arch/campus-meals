import { and, eq, ne, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import { deliveryBatches, failedHandovers, orders, pickupPoints, users } from '../schema.js';
import { todayDateStr } from '../../server/portal-data.js';

export const riderRepository = {
  async getDashboard(user: { id: string; name: string; email: string; campusZone: string | null; availability?: string }) {
    const db = getDb();
    const today = todayDateStr();

    const [assignedOrders, myBatches, pps, riderRow] = await Promise.all([
      db.select().from(orders).where(and(eq(orders.riderId, user.id), eq(orders.mealDate, today))),
      db.select().from(deliveryBatches).where(and(eq(deliveryBatches.riderId, user.id), eq(deliveryBatches.mealDate, today))),
      db.select().from(pickupPoints).where(eq(pickupPoints.active, true)),
      db.select().from(users).where(eq(users.id, user.id)).limit(1),
    ]);

    const pending = assignedOrders.filter((o) =>
      ['ready_for_dispatch', 'packed', 'handed_over', 'preparing', 'confirmed'].includes(o.status)
    );
    const completed = assignedOrders.filter((o) => o.status === 'delivered');

    return {
      profile: { id: user.id, name: user.name, email: user.email, zone: user.campusZone || undefined },
      availability: (riderRow[0]?.availability as 'online' | 'offline') || 'online',
      restaurantPickup: 'Central Partner Kitchen 01 — Staging Bay 1',
      pickupPoints: pps,
      assignedMealCount: assignedOrders.length,
      batches: myBatches,
      pendingDeliveries: pending,
      completedDeliveries: completed,
    };
  },

  async setAvailability(riderId: string, availability: 'online' | 'offline') {
    const db = getDb();
    await db.update(users).set({ availability, updatedAt: new Date() }).where(eq(users.id, riderId));
    return availability;
  },

  async updateBatchStatusTx(
    batchId: string,
    riderId: string,
    nextStatus: 'picked_up' | 'in_transit' | 'completed'
  ) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const rows = await tx.execute(sql`SELECT * FROM delivery_batches WHERE batch_id = ${batchId} FOR UPDATE`);
      const batch = rows.rows[0] as { rider_id?: string; status?: string } | undefined;
      if (!batch) return { ok: false as const, status: 404, error: 'Batch not found.' };
      if (batch.rider_id !== riderId) {
        return { ok: false as const, status: 403, error: 'Forbidden: batch is not assigned to this rider.' };
      }

      const validTransitions: Record<string, string[]> = {
        pending_assignment: [],
        assigned: ['picked_up'],
        picked_up: ['in_transit', 'completed'],
        in_transit: ['completed'],
        completed: [],
      };
      if (!validTransitions[batch.status || '']?.includes(nextStatus)) {
        return { ok: false as const, status: 400, error: `Invalid batch transition from ${batch.status} to ${nextStatus}.` };
      }

      const now = new Date();
      const [updated] = await tx
        .update(deliveryBatches)
        .set({
          status: nextStatus,
          ...(nextStatus === 'picked_up' ? { pickedUpAt: now } : {}),
          ...(nextStatus === 'completed' ? { completedAt: now } : {}),
        })
        .where(eq(deliveryBatches.batchId, batchId))
        .returning();

      return { ok: true as const, status: 200, batch: updated };
    });
  },

  async redeemQrAtomicTx(params: { qrToken: string; riderId: string; expectedPickupPointId?: string }) {
    const token = params.qrToken.trim();
    const today = todayDateStr();
    const db = getDb();

    if (!token) {
      await db.insert(failedHandovers).values({
        id: `FH-${Date.now()}`,
        riderId: params.riderId,
        pickupPointId: params.expectedPickupPointId ?? null,
        reason: 'Invalid QR: QR code is empty.',
        qrSnippet: 'EMPTY',
      });
      return { ok: false as const, status: 400, error: 'Invalid QR: QR code is empty.' };
    }

    return db.transaction(async (tx) => {
      const updated = await tx
        .update(orders)
        .set({ status: 'delivered', qrVerifiedAt: new Date(), verifiedByRiderId: params.riderId })
        .where(
          and(
            eq(orders.qrToken, token),
            ne(orders.status, 'delivered'),
            ne(orders.status, 'cancelled'),
            ne(orders.status, 'skipped'),
            sql`${orders.qrVerifiedAt} IS NULL`,
            eq(orders.mealDate, today),
            params.expectedPickupPointId ? eq(orders.pickupPointId, params.expectedPickupPointId) : sql`true`
          )
        )
        .returning();

      if (updated.length > 0) {
        return { ok: true as const, status: 200, order: updated[0] };
      }

      const [existing] = await tx.select().from(orders).where(eq(orders.qrToken, token)).limit(1);
      let status = 400;
      let reason = 'Invalid QR: Unrecognized Campus Meals QR token.';
      if (existing) {
        if (existing.status === 'delivered' || existing.qrVerifiedAt) {
          status = 409;
          reason = `Already redeemed: Order ${existing.orderId} was already verified.`;
        } else if (existing.status === 'cancelled' || existing.status === 'skipped') {
          status = 409;
          reason = `Order ${existing.orderId} is ${existing.status} and cannot be handed over.`;
        } else if (existing.mealDate !== today) {
          status = 400;
          reason = `Wrong meal date: QR is for ${existing.mealDate}, not today (${today}).`;
        } else if (params.expectedPickupPointId && existing.pickupPointId !== params.expectedPickupPointId) {
          status = 400;
          reason = `Wrong pickup point: QR belongs to ${existing.pickupPointName}, not the selected stop.`;
        }
      }

      await tx.insert(failedHandovers).values({
        id: `FH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        riderId: params.riderId,
        pickupPointId: params.expectedPickupPointId ?? null,
        reason,
        qrSnippet: `${token.slice(0, 14)}…`,
      });

      return { ok: false as const, status, error: reason };
    });
  },
};
