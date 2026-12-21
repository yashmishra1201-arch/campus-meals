import crypto from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import { deliveryBatches, deliveryEvents, failedHandovers, orders, pickupPoints, qrPasses, users } from '../schema.js';
import { buildRiderFinancials } from '../../server/financial-reports.js';
import { todayDateStr } from '../../server/portal-data.js';
import { hashQrToken, makeCorrelationId } from '../../server/qr-service.js';
import { pricingRepository } from './pricing.js';

export const riderRepository = {
  async getDashboard(user: { id: string; name: string; email: string; campusZone: string | null; availability?: string }) {
    const db = getDb();
    const today = todayDateStr();

    const [assignedOrders, myBatches, allRiderOrders, allRiderBatches, pps, riderRow, pricing, recentEvents] = await Promise.all([
      db.select().from(orders).where(and(eq(orders.riderId, user.id), eq(orders.mealDate, today))),
      db.select().from(deliveryBatches).where(and(eq(deliveryBatches.riderId, user.id), eq(deliveryBatches.mealDate, today))),
      db.select().from(orders).where(eq(orders.riderId, user.id)),
      db.select().from(deliveryBatches).where(eq(deliveryBatches.riderId, user.id)),
      db.select().from(pickupPoints).where(eq(pickupPoints.active, true)),
      db.select().from(users).where(eq(users.id, user.id)).limit(1),
      pricingRepository.getActiveConfig(),
      db.select().from(deliveryEvents).where(eq(deliveryEvents.riderId, user.id)).orderBy(desc(deliveryEvents.createdAt)).limit(25),
    ]);

    const pending = assignedOrders.filter((o) =>
      ['ready_for_dispatch', 'packed', 'handed_over', 'preparing', 'confirmed'].includes(o.status)
    );
    const completed = assignedOrders.filter((o) => o.status === 'delivered');
    const financials = buildRiderFinancials(
      allRiderOrders.map((o) => ({
        ...o,
        amountInr: Number(o.amountInr),
        addonPriceInr: Number(o.addonPriceInr || 0),
      })),
      allRiderBatches,
      user.id,
      pricing
    );

    return {
      profile: { id: user.id, name: user.name, email: user.email, zone: user.campusZone || undefined },
      availability: (riderRow[0]?.availability as 'online' | 'offline') || 'online',
      restaurantPickup: 'Central Partner Kitchen 01 — Staging Bay 1',
      pickupPoints: pps,
      assignedMealCount: assignedOrders.length,
      batches: myBatches,
      pendingDeliveries: pending,
      completedDeliveries: completed,
      recentEvents,
      financials,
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

  async lookupOrderForRider(riderId: string, orderId: string, correlationId = makeCorrelationId()) {
    const db = getDb();
    const cleanId = orderId.trim();
    const [ord] = await db.select().from(orders).where(eq(orders.orderId, cleanId)).limit(1);
    if (!ord) {
      await db.insert(deliveryEvents).values({
        eventId: `EVT-${crypto.randomUUID()}`,
        orderId: cleanId || null,
        riderId,
        actorId: riderId,
        actorRole: 'rider',
        result: 'rejected',
        errorCode: 'ORDER_NOT_FOUND',
        failureReason: 'Manual order lookup: order not found.',
        correlationId,
      });
      return { ok: false as const, status: 404, code: 'ORDER_NOT_FOUND', error: 'Order not found.' };
    }
    if (ord.riderId !== riderId) {
      await db.insert(deliveryEvents).values({
        eventId: `EVT-${crypto.randomUUID()}`,
        orderId: ord.orderId,
        studentId: ord.studentId,
        riderId,
        actorId: riderId,
        actorRole: 'rider',
        pickupPointId: ord.pickupPointId,
        mealDate: ord.mealDate,
        slotId: ord.slotId,
        result: 'rejected',
        errorCode: 'UNAUTHORIZED_RIDER',
        failureReason: 'Manual order lookup denied: order is not assigned to this rider.',
        correlationId,
      });
      return { ok: false as const, status: 403, code: 'UNAUTHORIZED_RIDER', error: 'Forbidden: order is not assigned to this rider.' };
    }
    return { ok: true as const, status: 200, order: ord };
  },

  async redeemQrAtomicTx(params: {
    qrToken: string;
    riderId: string;
    expectedPickupPointId?: string;
    expectedBatchId?: string;
    correlationId?: string;
  }) {
    const token = params.qrToken.trim();
    const today = todayDateStr();
    const db = getDb();
    const correlationId = params.correlationId || makeCorrelationId();

    const recordRejection = async (
      txOrDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
      opts: {
        status: number;
        code: string;
        reason: string;
        orderId?: string | null;
        passId?: string | null;
        studentId?: string | null;
        batchId?: string | null;
        pickupPointId?: string | null;
        mealDate?: string | null;
        slotId?: string | null;
      }
    ) => {
      const eventId = `EVT-${crypto.randomUUID()}`;
      await txOrDb.insert(deliveryEvents).values({
        eventId,
        orderId: opts.orderId ?? null,
        passId: opts.passId ?? null,
        studentId: opts.studentId ?? null,
        riderId: params.riderId,
        actorId: params.riderId,
        actorRole: 'rider',
        batchId: opts.batchId ?? params.expectedBatchId ?? null,
        pickupPointId: opts.pickupPointId ?? params.expectedPickupPointId ?? null,
        mealDate: opts.mealDate ?? today,
        slotId: opts.slotId ?? null,
        result: 'rejected',
        errorCode: opts.code,
        failureReason: opts.reason,
        correlationId,
      });
      await txOrDb.insert(failedHandovers).values({
        id: `FH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        riderId: params.riderId,
        pickupPointId: params.expectedPickupPointId ?? opts.pickupPointId ?? null,
        reason: opts.reason,
        qrSnippet: token ? `${token.slice(0, 12)}…` : 'EMPTY',
      });
      return {
        ok: false as const,
        status: opts.status,
        code: opts.code,
        error: opts.reason,
        eventId,
        correlationId,
      };
    };

    if (!token) {
      return recordRejection(db, {
        status: 400,
        code: 'INVALID_QR',
        reason: 'Invalid QR: QR code is empty.',
      });
    }

    const tokenHash = hashQrToken(token);

    return db.transaction(async (tx) => {
      const passRows = await tx.execute(
        sql`SELECT * FROM qr_passes WHERE token_hash = ${tokenHash} FOR UPDATE`
      );
      const pass = passRows.rows[0] as
        | {
            pass_id: string;
            order_id: string;
            student_id: string;
            meal_date: string;
            slot_id: string;
            batch_id: string | null;
            pickup_point_id: string;
            status: string;
            valid_from: Date;
            valid_until: Date;
            redeemed_at: Date | null;
          }
        | undefined;

      if (!pass) {
        return recordRejection(tx, {
          status: 400,
          code: 'INVALID_QR',
          reason: 'Invalid QR: Unrecognized Campus Meals QR credential.',
        });
      }

      const ordRows = await tx.execute(
        sql`SELECT * FROM orders WHERE order_id = ${pass.order_id} FOR UPDATE`
      );
      const ord = ordRows.rows[0] as
        | {
            order_id: string;
            student_id: string;
            student_name: string;
            restaurant_id: string;
            dish_name: string;
            meal_date: string;
            slot_id: string;
            pickup_point_id: string;
            pickup_point_name: string;
            status: string;
            rider_id: string;
            qr_verified_at: Date | null;
          }
        | undefined;

      const batchRows = ord
        ? await tx
            .select()
            .from(deliveryBatches)
            .where(
              and(
                eq(deliveryBatches.mealDate, ord.meal_date),
                eq(deliveryBatches.restaurantId, ord.restaurant_id),
                eq(deliveryBatches.pickupPointId, ord.pickup_point_id)
              )
            )
            .limit(1)
        : [];
      const batch = batchRows[0];
      const effectiveBatchId = pass.batch_id || batch?.batchId || null;

      const reject = (status: number, code: string, reason: string) =>
        recordRejection(tx, {
          status,
          code,
          reason,
          orderId: pass.order_id,
          passId: pass.pass_id,
          studentId: pass.student_id,
          batchId: effectiveBatchId,
          pickupPointId: ord?.pickup_point_id ?? pass.pickup_point_id,
          mealDate: ord?.meal_date ?? pass.meal_date,
          slotId: ord?.slot_id ?? pass.slot_id,
        });

      const now = new Date();
      if (pass.status === 'revoked') {
        return reject(409, 'QR_REVOKED', `Revoked QR: Pass ${pass.pass_id} has been revoked.`);
      }
      if (pass.status === 'redeemed' || pass.redeemed_at) {
        return reject(409, 'ALREADY_REDEEMED', `Already redeemed: Order ${pass.order_id} was already verified.`);
      }
      if (pass.status === 'expired' || now.getTime() > new Date(pass.valid_until).getTime()) {
        if (pass.status === 'active') {
          await tx.update(qrPasses).set({ status: 'expired' }).where(eq(qrPasses.passId, pass.pass_id));
        }
        return reject(400, 'QR_EXPIRED', `Expired QR: Pass ${pass.pass_id} validity window has ended.`);
      }
      if (!ord || ord.student_id !== pass.student_id) {
        return reject(400, 'ORDER_MISMATCH', 'Order mismatch: QR credential does not match an active student order.');
      }
      if (ord.status === 'delivered' || ord.qr_verified_at) {
        return reject(409, 'ALREADY_REDEEMED', `Already redeemed: Order ${ord.order_id} was already delivered.`);
      }
      if (ord.status === 'cancelled' || ord.status === 'skipped') {
        return reject(409, 'ORDER_NOT_ELIGIBLE', `Order ${ord.order_id} is ${ord.status} and cannot be handed over.`);
      }
      if (ord.meal_date !== today || now.getTime() < new Date(pass.valid_from).getTime()) {
        return reject(400, 'WRONG_DATE_SLOT', `Wrong meal date: QR is for ${ord.meal_date}, not today (${today}).`);
      }
      if (params.expectedBatchId && effectiveBatchId !== params.expectedBatchId) {
        return reject(400, 'WRONG_BATCH', `Wrong batch: Order belongs to ${effectiveBatchId || 'unassigned batch'}, not ${params.expectedBatchId}.`);
      }
      const assignedRiderId = batch?.riderId || ord.rider_id;
      if (assignedRiderId && assignedRiderId !== params.riderId) {
        return reject(403, 'UNAUTHORIZED_RIDER', `Unauthorized rider: Order ${ord.order_id} is assigned to ${assignedRiderId}.`);
      }
      if (params.expectedPickupPointId && ord.pickup_point_id !== params.expectedPickupPointId) {
        return reject(
          400,
          'WRONG_PICKUP_POINT',
          `Wrong pickup point: QR belongs to ${ord.pickup_point_name}, not the selected stop.`
        );
      }
      if (!['confirmed', 'preparing', 'packed', 'ready_for_dispatch', 'handed_over'].includes(ord.status)) {
        return reject(409, 'ORDER_NOT_ELIGIBLE', `Order ${ord.order_id} is in state ${ord.status} and not eligible for handover.`);
      }

      const passUpd = await tx
        .update(qrPasses)
        .set({
          status: 'redeemed',
          redeemedAt: now,
          redeemedByRiderId: params.riderId,
          batchId: effectiveBatchId,
        })
        .where(and(eq(qrPasses.passId, pass.pass_id), eq(qrPasses.status, 'active'), sql`${qrPasses.redeemedAt} IS NULL`))
        .returning();

      if (passUpd.length === 0) {
        return reject(409, 'ALREADY_REDEEMED', `Already redeemed: Concurrent redemption blocked for ${ord.order_id}.`);
      }

      const ordUpd = await tx
        .update(orders)
        .set({ status: 'delivered', qrVerifiedAt: now, verifiedByRiderId: params.riderId })
        .where(and(eq(orders.orderId, ord.order_id), ne(orders.status, 'delivered'), sql`${orders.qrVerifiedAt} IS NULL`))
        .returning();

      if (ordUpd.length === 0) {
        throw new Error('CONCURRENT_ORDER_DELIVERY_CONFLICT');
      }

      const eventId = `EVT-${crypto.randomUUID()}`;
      await tx.insert(deliveryEvents).values({
        eventId,
        orderId: ord.order_id,
        passId: pass.pass_id,
        studentId: ord.student_id,
        riderId: params.riderId,
        actorId: params.riderId,
        actorRole: 'rider',
        batchId: effectiveBatchId,
        pickupPointId: ord.pickup_point_id,
        mealDate: ord.meal_date,
        slotId: ord.slot_id,
        result: 'success',
        correlationId,
      });

      return {
        ok: true as const,
        status: 200,
        code: 'DELIVERED',
        eventId,
        correlationId,
        order: ordUpd[0],
        pass: passUpd[0],
      };
    });
  },
};
