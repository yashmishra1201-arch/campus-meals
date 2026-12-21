import crypto from 'node:crypto';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import {
  auditLogs,
  contactInquiries,
  deliveryBatches,
  deliveryEvents,
  failedHandovers,
  mealSlots,
  orders,
  pickupPoints,
  qrPasses,
  subscriptions,
  users,
} from '../schema.js';
import { getIstClock, todayDateStr } from '../../server/portal-data.js';
import { makeCorrelationId } from '../../server/qr-service.js';

export const adminRepository = {
  async computeDemandSummary(mealDate: string) {
    const db = getDb();
    const dateOrders = await db.select().from(orders).where(eq(orders.mealDate, mealDate));
    const confirmed = dateOrders.filter((o) => o.status !== 'skipped' && o.status !== 'cancelled');
    const skipped = dateOrders.filter((o) => o.status === 'skipped');
    const cancelled = dateOrders.filter((o) => o.status === 'cancelled');

    const byRestaurantAndDish: Record<string, { restaurantId: string; dishName: string; count: number }> = {};
    const byPickupPoint: Record<string, number> = {};
    let revenueInr = 0;

    for (const o of confirmed) {
      const key = `${o.restaurantId}::${o.dishName}`;
      if (!byRestaurantAndDish[key]) {
        byRestaurantAndDish[key] = { restaurantId: o.restaurantId, dishName: o.dishName, count: 0 };
      }
      byRestaurantAndDish[key].count += 1;
      byPickupPoint[o.pickupPointName] = (byPickupPoint[o.pickupPointName] || 0) + 1;
      revenueInr += Number(o.amountInr);
    }

    return {
      mealDate,
      totalConfirmed: confirmed.length,
      totalSkipped: skipped.length,
      totalCancelled: cancelled.length,
      estimatedRevenueInr: revenueInr,
      byRestaurantAndDish: Object.values(byRestaurantAndDish),
      byPickupPoint,
      lockedCount: confirmed.filter((o) => o.lockedAtCutoff).length,
    };
  },

  async syncBatchesForDate(mealDate: string) {
    const db = getDb();
    const eligible = await db
      .select()
      .from(orders)
      .where(and(eq(orders.mealDate, mealDate), ne(orders.status, 'skipped'), ne(orders.status, 'cancelled')));

    const grouped = new Map<string, typeof eligible>();
    for (const o of eligible) {
      const key = `${o.restaurantId}::${o.pickupPointId}`;
      const arr = grouped.get(key) || [];
      arr.push(o);
      grouped.set(key, arr);
    }

    for (const [key, groupOrders] of grouped.entries()) {
      const [restaurantId, pickupPointId] = key.split('::');
      const batchId = `BATCH-${mealDate.replace(/-/g, '')}-${pickupPointId}`;
      const orderIds = groupOrders.map((o) => o.orderId);
      await db
        .insert(deliveryBatches)
        .values({
          batchId,
          mealDate,
          restaurantId,
          restaurantPickup: 'Central Partner Kitchen 01 — Staging Bay 1',
          pickupPointId,
          pickupPointName: groupOrders[0].pickupPointName,
          orderIds,
          status: 'pending_assignment',
        })
        .onConflictDoUpdate({
          target: [deliveryBatches.mealDate, deliveryBatches.restaurantId, deliveryBatches.pickupPointId],
          set: { orderIds },
        });
      if (orderIds.length > 0) {
        await db.update(qrPasses).set({ batchId }).where(inArray(qrPasses.orderId, orderIds));
      }
    }

    return db.select().from(deliveryBatches).where(eq(deliveryBatches.mealDate, mealDate));
  },

  async getOverview(adminUser: { id: string; name: string; email: string }) {
    const db = getDb();
    const today = todayDateStr();
    const batches = await this.syncBatchesForDate(today);

    const [allUsers, subs, allOrders, pps, slots, inqs, fhs, devents, demandSummary] = await Promise.all([
      db.select().from(users),
      db.select().from(subscriptions),
      db.select().from(orders).orderBy(desc(orders.createdAt)),
      db.select().from(pickupPoints),
      db.select().from(mealSlots),
      db.select().from(contactInquiries).orderBy(desc(contactInquiries.createdAt)),
      db.select().from(failedHandovers).orderBy(desc(failedHandovers.timestamp)),
      db.select().from(deliveryEvents).orderBy(desc(deliveryEvents.createdAt)).limit(100),
      this.computeDemandSummary(today),
    ]);

    const safeUsers = allUsers
      .filter((u) => u.role !== 'super_admin')
      .map(({ passwordHash: _omit, ...u }) => u);
    const riders = safeUsers.filter((u) => u.role === 'rider');
    const todayOrders = allOrders.filter((o) => o.mealDate === today && o.status !== 'skipped' && o.status !== 'cancelled');

    return {
      admin: adminUser,
      istClock: getIstClock(),
      demandSummary,
      batches,
      riders,
      failedHandovers: fhs,
      deliveryEvents: devents,
      kitchenStats: {
        total: todayOrders.length,
        packed: todayOrders.filter((o) => ['packed', 'ready_for_dispatch', 'handed_over', 'delivered'].includes(o.status)).length,
        ready: todayOrders.filter((o) => ['ready_for_dispatch', 'handed_over', 'delivered'].includes(o.status)).length,
        delivered: todayOrders.filter((o) => o.status === 'delivered').length,
      },
      users: safeUsers,
      subscriptions: subs,
      orders: allOrders,
      pickupPoints: pps,
      mealSlots: slots,
      inquiries: inqs,
    };
  },

  async lockDemandBatchTx(mealDate: string) {
    const db = getDb();
    const locked = await db
      .update(orders)
      .set({ lockedAtCutoff: true })
      .where(
        and(
          eq(orders.mealDate, mealDate),
          ne(orders.status, 'skipped'),
          ne(orders.status, 'cancelled'),
          eq(orders.lockedAtCutoff, false)
        )
      )
      .returning();

    const batches = await this.syncBatchesForDate(mealDate);
    const summary = await this.computeDemandSummary(mealDate);
    return { newlyLocked: locked.length, batches, summary };
  },

  async assignBatchTx(batchId: string, riderId: string, actor: string) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const [rider] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, riderId), eq(users.role, 'rider'), eq(users.status, 'active')))
        .limit(1);
      if (!rider) return { ok: false as const, status: 404, error: 'Active rider not found.' };

      const rows = await tx.execute(sql`SELECT * FROM delivery_batches WHERE batch_id = ${batchId} FOR UPDATE`);
      const batch = rows.rows[0] as { rider_id?: string; status?: string; order_ids?: string[] } | undefined;
      if (!batch) return { ok: false as const, status: 404, error: 'Delivery batch not found.' };
      if (batch.rider_id === riderId && batch.status !== 'pending_assignment') {
        return { ok: false as const, status: 409, error: `Batch ${batchId} is already assigned to ${riderId}.` };
      }

      const [updated] = await tx
        .update(deliveryBatches)
        .set({ riderId, status: 'assigned', assignedAt: new Date() })
        .where(eq(deliveryBatches.batchId, batchId))
        .returning();

      for (const oid of batch.order_ids || []) {
        await tx.update(orders).set({ riderId }).where(eq(orders.orderId, oid));
      }
      if ((batch.order_ids || []).length > 0) {
        await tx.update(qrPasses).set({ batchId }).where(inArray(qrPasses.orderId, batch.order_ids || []));
      }

      await tx.insert(auditLogs).values({
        id: `aud_${Date.now()}`,
        actor,
        action: 'BATCH_ASSIGNED',
        outcome: 'success',
        ip: 'server',
        detail: `Assigned ${batchId} to rider ${riderId} (PostgreSQL).`,
      });

      return { ok: true as const, status: 200, batch: updated };
    });
  },

  async createPickupPoint(name: string, zone: string) {
    const db = getDb();
    const existing = await db.select().from(pickupPoints);
    const [created] = await db
      .insert(pickupPoints)
      .values({
        id: `PP-${Date.now().toString().slice(-4)}`,
        name,
        zone: zone || 'Campus Zone',
        active: true,
        batchCode: `B-${210 + existing.length}`,
      })
      .returning();
    const all = await db.select().from(pickupPoints);
    return { pickupPoint: created, pickupPoints: all };
  },

  async updateMealSlot(slotId: string, patch: { cutoffTime?: string; deliveryWindow?: string; active?: boolean }) {
    const db = getDb();
    const [updated] = await db.update(mealSlots).set(patch).where(eq(mealSlots.id, slotId)).returning();
    if (!updated) return null;
    return db.select().from(mealSlots);
  },

  async recordExceptionTx(params: {
    orderId: string;
    reason: string;
    actor: string;
    ip: string;
    correlationId?: string;
  }) {
    const reason = params.reason.trim();
    if (reason.length < 5) {
      return { ok: false as const, status: 400, error: 'Exception reason must be at least 5 characters.' };
    }
    const db = getDb();
    const correlationId = params.correlationId || makeCorrelationId();
    return db.transaction(async (tx) => {
      const [ord] = await tx.select().from(orders).where(eq(orders.orderId, params.orderId)).limit(1);
      if (!ord) return { ok: false as const, status: 404, error: 'Order not found.' };

      const eventId = `EVT-${crypto.randomUUID()}`;
      await tx.insert(deliveryEvents).values({
        eventId,
        orderId: ord.orderId,
        studentId: ord.studentId,
        riderId: ord.riderId,
        actorId: params.actor,
        actorRole: 'admin',
        pickupPointId: ord.pickupPointId,
        mealDate: ord.mealDate,
        slotId: ord.slotId,
        result: 'rejected',
        errorCode: 'OPS_EXCEPTION_LOGGED',
        failureReason: reason,
        correlationId,
      });

      await tx.insert(auditLogs).values({
        id: `aud_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        actor: params.actor,
        action: 'OPS_DELIVERY_EXCEPTION',
        outcome: 'success',
        ip: params.ip,
        detail: `Logged delivery exception for ${ord.orderId}: ${reason}`,
      });

      return { ok: true as const, status: 200, eventId, correlationId };
    });
  },
};
