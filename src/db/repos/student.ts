import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import {
  campusMenuItems,
  mealSlots,
  orders,
  pickupPoints,
  subscriptions,
  walletAccounts,
  walletTransactions,
} from '../schema.js';
import {
  addDaysToDateStr,
  getIstClock,
  isPastCutoffForDate,
  PLAN_CATALOG,
  todayDateStr,
  type PlanTier,
} from '../../server/portal-data.js';

function makeQrToken(orderId: string, mealDate: string): string {
  const sig = crypto.createHash('sha256').update(`${orderId}:${mealDate}:cmk-qr-v1`).digest('hex').slice(0, 8).toUpperCase();
  return `CMK-${mealDate.replace(/-/g, '')}-${orderId}-${sig}`;
}

export const studentRepository = {
  async getDashboard(user: { id: string; name: string; email: string; campusZone: string | null }) {
    const db = getDb();
    const today = todayDateStr();

    const [walletRows, subRows, txRows, myOrders, publishedDishes, pps, slots] = await Promise.all([
      db.select().from(walletAccounts).where(eq(walletAccounts.studentId, user.id)).limit(1),
      db.select().from(subscriptions).where(eq(subscriptions.studentId, user.id)).orderBy(desc(subscriptions.startedAt)),
      db.select().from(walletTransactions).where(eq(walletTransactions.studentId, user.id)).orderBy(desc(walletTransactions.createdAt)),
      db.select().from(orders).where(eq(orders.studentId, user.id)).orderBy(desc(orders.mealDate)),
      db.select().from(campusMenuItems).where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true))),
      db.select().from(pickupPoints).where(eq(pickupPoints.active, true)),
      db.select().from(mealSlots).where(eq(mealSlots.active, true)),
    ]);

    const activeSub = subRows.find((s) => s.status !== 'replaced') || null;
    const todayOrder = myOrders.find((o) => o.mealDate === today) || null;
    const upcomingOrders = myOrders.filter((o) => o.mealDate > today);
    const history = myOrders.filter((o) => ['delivered', 'skipped', 'cancelled'].includes(o.status));

    return {
      profile: { id: user.id, name: user.name, email: user.email, campusZone: user.campusZone || undefined },
      istClock: getIstClock(),
      walletBalance: walletRows[0] ? Number(walletRows[0].balanceInr) : 0,
      subscription: activeSub
        ? {
            subscriptionId: activeSub.subscriptionId,
            studentId: activeSub.studentId,
            plan: activeSub.plan as PlanTier,
            status: activeSub.status,
            mealsTotal: activeSub.mealsTotal,
            mealsRemaining: activeSub.mealsRemaining,
            priceInr: Number(activeSub.priceInr),
            startDate: activeSub.startDate,
            endDate: activeSub.endDate,
            pausedUntil: activeSub.pausedUntil,
          }
        : null,
      subscriptionHistory: subRows
        .filter((s) => s.subscriptionId !== activeSub?.subscriptionId)
        .map((s) => ({
          subscriptionId: s.subscriptionId,
          plan: s.plan,
          status: s.status,
          period: `${s.startDate} to ${s.endDate}`,
        })),
      transactions: txRows.map((t) => ({
        txId: t.txId,
        type: t.type,
        amountInr: Number(t.amountInr),
        creditsDelta: t.creditsDelta,
        paymentStatus: t.paymentStatus,
        note: t.note,
        timestamp: t.createdAt.toISOString(),
      })),
      plans: PLAN_CATALOG,
      todayOrder,
      upcomingOrders,
      history,
      menu: publishedDishes.map((d) => ({
        id: d.campusMenuId,
        name: d.name,
        description: d.description || 'Curated Campus Meals dish',
        isVeg: d.isVeg,
        priceInr: Number(d.campusPriceInr),
        slotId: 'SLOT-2200',
        restaurantId: d.swiggyRestaurantId,
        restaurantName: d.restaurantName,
        imageUrl: d.imageUrl ?? undefined,
        isLiveCampusMenu: true,
      })),
      hasLiveCampusMenu: publishedDishes.length > 0,
      pickupPoints: pps,
      mealSlots: slots,
    };
  },

  async createOrderTx(params: {
    studentId: string;
    studentName: string;
    dishId: string;
    mealDate: string;
    pickupPointId: string;
    slotId?: string;
  }) {
    if (isPastCutoffForDate(params.mealDate, '20:00')) {
      return { ok: false as const, status: 400, error: `8:00 PM IST cutoff has passed for ${params.mealDate}.` };
    }

    const db = getDb();
    return db.transaction(async (tx) => {
      const subRows = await tx.execute(
        sql`SELECT * FROM subscriptions WHERE student_id = ${params.studentId} AND status = 'active' ORDER BY started_at DESC LIMIT 1 FOR UPDATE`
      );
      const sub = subRows.rows[0] as { subscription_id: string; meals_remaining: number } | undefined;
      if (!sub) {
        return { ok: false as const, status: 400, error: 'An active subscription is required to schedule meals.' };
      }
      if (sub.meals_remaining <= 0) {
        await tx.update(subscriptions).set({ status: 'expired' }).where(eq(subscriptions.subscriptionId, sub.subscription_id));
        return { ok: false as const, status: 400, error: 'No remaining meal credits in your subscription.' };
      }

      const [dish] = await tx
        .select()
        .from(campusMenuItems)
        .where(and(eq(campusMenuItems.campusMenuId, params.dishId), eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true)))
        .limit(1);

      if (!dish) {
        return { ok: false as const, status: 400, error: 'Selected dish is not published or enabled in Campus Meals.' };
      }

      const [pp] = await tx.select().from(pickupPoints).where(and(eq(pickupPoints.id, params.pickupPointId), eq(pickupPoints.active, true))).limit(1);
      const [fallbackPp] = pp ? [pp] : await tx.select().from(pickupPoints).where(eq(pickupPoints.active, true)).limit(1);
      if (!fallbackPp) {
        return { ok: false as const, status: 400, error: 'No active campus pickup point configured.' };
      }

      const [slot] = await tx.select().from(mealSlots).where(eq(mealSlots.id, params.slotId || 'SLOT-2200')).limit(1);
      const [fallbackSlot] = slot ? [slot] : await tx.select().from(mealSlots).limit(1);

      const orderId = `ORD-${Date.now().toString().slice(-6)}`;
      try {
        const [created] = await tx
          .insert(orders)
          .values({
            orderId,
            studentId: params.studentId,
            studentName: params.studentName,
            subscriptionId: sub.subscription_id,
            restaurantId: dish.swiggyRestaurantId,
            dishId: dish.campusMenuId,
            dishName: dish.name,
            isVeg: dish.isVeg,
            mealDate: params.mealDate,
            slotId: fallbackSlot?.id || 'SLOT-2200',
            slotLabel: fallbackSlot ? `${fallbackSlot.label} (${fallbackSlot.deliveryWindow.split(' - ')[0]})` : 'Dinner Batch 1',
            pickupPointId: fallbackPp.id,
            pickupPointName: fallbackPp.name,
            status: 'confirmed',
            paymentStatus: 'simulated_subscription_credit',
            lockedAtCutoff: false,
            qrToken: makeQrToken(orderId, params.mealDate),
            riderId: 'RID-201',
            amountInr: dish.campusPriceInr,
          })
          .returning();

        const nextCredits = sub.meals_remaining - 1;
        await tx
          .update(subscriptions)
          .set({ mealsRemaining: nextCredits, status: nextCredits === 0 ? 'expired' : 'active' })
          .where(eq(subscriptions.subscriptionId, sub.subscription_id));

        await tx.insert(walletTransactions).values({
          txId: `TX-${Date.now()}`,
          studentId: params.studentId,
          subscriptionId: sub.subscription_id,
          type: 'meal_credit_deducted',
          amountInr: dish.campusPriceInr,
          creditsDelta: -1,
          paymentStatus: 'simulated_credit',
          note: `Scheduled ${dish.name} for ${params.mealDate}`,
        });

        return { ok: true as const, status: 201, order: created };
      } catch (err) {
        let cur: unknown = err;
        let isDuplicateActiveOrder = false;
        while (cur && typeof cur === 'object') {
          const e = cur as { code?: string; constraint?: string; message?: string; cause?: unknown };
          const msg = String(e.message || '');
          if (
            (e.code === '23505' && e.constraint === 'orders_student_date_active_uidx') ||
            msg.includes('orders_student_date_active_uidx')
          ) {
            isDuplicateActiveOrder = true;
            break;
          }
          cur = e.cause;
        }
        if (isDuplicateActiveOrder) {
          return { ok: false as const, status: 409, error: `You already have an active order for ${params.mealDate}.` };
        }
        throw err;
      }
    });
  },

  async activateSubscriptionTx(studentId: string, plan: PlanTier) {
    const chosen = PLAN_CATALOG[plan];
    if (!chosen) return { ok: false as const, status: 400, error: 'Invalid subscription plan.' };
    const today = todayDateStr();
    const endDate = addDaysToDateStr(today, chosen.days);
    const db = getDb();

    return db.transaction(async (tx) => {
      const walletRows = await tx.execute(
        sql`SELECT balance_inr FROM wallet_accounts WHERE student_id = ${studentId} FOR UPDATE`
      );
      const currentBalance = Number((walletRows.rows[0] as { balance_inr?: string } | undefined)?.balance_inr ?? 0);
      if (currentBalance < chosen.priceInr) {
        return {
          ok: false as const,
          status: 400,
          error: `Insufficient wallet balance (₹${currentBalance} available, ₹${chosen.priceInr} required). Top up wallet first.`,
        };
      }

      const newBalance = currentBalance - chosen.priceInr;
      await tx
        .update(walletAccounts)
        .set({ balanceInr: String(newBalance), updatedAt: new Date() })
        .where(eq(walletAccounts.studentId, studentId));

      await tx
        .update(subscriptions)
        .set({ status: 'replaced' })
        .where(and(eq(subscriptions.studentId, studentId), eq(subscriptions.status, 'active')));

      const subscriptionId = `SUB-${studentId.replace(/\D/g, '')}-${Date.now().toString().slice(-5)}`;
      const [createdSub] = await tx
        .insert(subscriptions)
        .values({
          subscriptionId,
          studentId,
          plan,
          status: 'active',
          mealsTotal: chosen.meals,
          mealsRemaining: chosen.meals,
          priceInr: String(chosen.priceInr),
          startDate: today,
          endDate,
        })
        .returning();

      await tx.insert(walletTransactions).values({
        txId: `TX-${Date.now()}`,
        studentId,
        subscriptionId,
        type: 'subscription_purchase',
        amountInr: String(chosen.priceInr),
        creditsDelta: chosen.meals,
        paymentStatus: 'simulated_paid',
        note: `Activated ${chosen.label} (simulated closed-loop wallet)`,
      });

      return { ok: true as const, status: 200, subscription: createdSub, walletBalance: newBalance };
    });
  },

  async updateSubscriptionStatus(studentId: string, action: 'pause' | 'resume' | 'cancel', pausedUntil?: string) {
    const db = getDb();
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.studentId, studentId), sql`${subscriptions.status} <> 'replaced'`))
      .orderBy(desc(subscriptions.startedAt))
      .limit(1);
    if (!sub) return { ok: false as const, status: 404, error: 'Subscription not found.' };

    const nextStatus =
      action === 'pause'
        ? 'paused'
        : action === 'cancel'
          ? 'cancelled'
          : sub.mealsRemaining > 0
            ? 'active'
            : 'expired';

    const [updated] = await db
      .update(subscriptions)
      .set({
        status: nextStatus,
        pausedUntil: action === 'pause' ? pausedUntil || 'Next 3 days' : action === 'resume' ? null : sub.pausedUntil,
      })
      .where(eq(subscriptions.subscriptionId, sub.subscriptionId))
      .returning();

    return { ok: true as const, status: 200, subscription: updated };
  },

  async mealActionTx(params: {
    studentId: string;
    orderId: string;
    action: string;
    pickupPointId?: string;
    dishId?: string;
  }) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const ordRows = await tx.execute(
        sql`SELECT * FROM orders WHERE order_id = ${params.orderId} AND student_id = ${params.studentId} FOR UPDATE`
      );
      const ord = ordRows.rows[0] as {
        order_id: string;
        meal_date: string;
        status: string;
        locked_at_cutoff: boolean;
        amount_inr: string;
        subscription_id: string;
      } | undefined;

      if (!ord) return { ok: false as const, status: 404, error: 'Order not found.' };
      if (ord.locked_at_cutoff || isPastCutoffForDate(ord.meal_date, '20:00')) {
        return { ok: false as const, status: 400, error: `8:00 PM IST cutoff has passed for ${ord.meal_date}; order is locked.` };
      }

      const subRows = await tx.execute(
        sql`SELECT * FROM subscriptions WHERE subscription_id = ${ord.subscription_id} FOR UPDATE`
      );
      const sub = subRows.rows[0] as { subscription_id: string; meals_remaining: number; status: string } | undefined;

      if (params.action === 'skip') {
        if (ord.status === 'skipped') return { ok: false as const, status: 400, error: 'Order is already skipped.' };
        await tx.update(orders).set({ status: 'skipped' }).where(eq(orders.orderId, ord.order_id));
        if (sub) {
          const nextCredits = sub.meals_remaining + 1;
          await tx
            .update(subscriptions)
            .set({ mealsRemaining: nextCredits, status: sub.status === 'expired' ? 'active' : sub.status })
            .where(eq(subscriptions.subscriptionId, sub.subscription_id));
          await tx.insert(walletTransactions).values({
            txId: `TX-${Date.now()}`,
            studentId: params.studentId,
            subscriptionId: sub.subscription_id,
            type: 'meal_credit_refunded',
            amountInr: ord.amount_inr,
            creditsDelta: 1,
            paymentStatus: 'simulated_credit',
            note: `Skipped ${ord.order_id} (${ord.meal_date}) before 8 PM IST`,
          });
        }
      } else if (params.action === 'undo-skip' && ord.status === 'skipped') {
        if (!sub || sub.meals_remaining <= 0) {
          return { ok: false as const, status: 400, error: 'No remaining subscription meal credits to restore this meal.' };
        }
        const nextCredits = sub.meals_remaining - 1;
        await tx.update(orders).set({ status: 'confirmed' }).where(eq(orders.orderId, ord.order_id));
        await tx
          .update(subscriptions)
          .set({ mealsRemaining: nextCredits, status: nextCredits === 0 ? 'expired' : sub.status })
          .where(eq(subscriptions.subscriptionId, sub.subscription_id));
        await tx.insert(walletTransactions).values({
          txId: `TX-${Date.now()}`,
          studentId: params.studentId,
          subscriptionId: sub.subscription_id,
          type: 'meal_credit_deducted',
          amountInr: ord.amount_inr,
          creditsDelta: -1,
          paymentStatus: 'simulated_credit',
          note: `Restored skipped meal ${ord.order_id} (${ord.meal_date})`,
        });
      } else if (params.action === 'change-pickup' && params.pickupPointId) {
        const [pp] = await tx.select().from(pickupPoints).where(eq(pickupPoints.id, params.pickupPointId)).limit(1);
        if (pp) {
          await tx.update(orders).set({ pickupPointId: pp.id, pickupPointName: pp.name }).where(eq(orders.orderId, ord.order_id));
        }
      } else if (params.action === 'select-dish' && params.dishId) {
        const [dish] = await tx
          .select()
          .from(campusMenuItems)
          .where(and(eq(campusMenuItems.campusMenuId, params.dishId), eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true)))
          .limit(1);
        if (!dish) {
          return { ok: false as const, status: 400, error: 'Selected dish is not published or enabled in Campus Meals.' };
        }
        await tx
          .update(orders)
          .set({
            dishId: dish.campusMenuId,
            dishName: dish.name,
            isVeg: dish.isVeg,
            restaurantId: dish.swiggyRestaurantId,
            amountInr: dish.campusPriceInr,
          })
          .where(eq(orders.orderId, ord.order_id));
      }

      const [updatedOrder] = await tx.select().from(orders).where(eq(orders.orderId, ord.order_id)).limit(1);
      const [updatedSub] = sub
        ? await tx.select().from(subscriptions).where(eq(subscriptions.subscriptionId, sub.subscription_id)).limit(1)
        : [undefined];
      return { ok: true as const, status: 200, order: updatedOrder, subscription: updatedSub };
    });
  },

  async topUpWalletTx(studentId: string, amountInr: number) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const [wallet] = await tx
        .insert(walletAccounts)
        .values({ studentId, balanceInr: String(amountInr) })
        .onConflictDoUpdate({
          target: walletAccounts.studentId,
          set: {
            balanceInr: sql`${walletAccounts.balanceInr} + ${String(amountInr)}`,
            updatedAt: new Date(),
          },
        })
        .returning();

      await tx.insert(walletTransactions).values({
        txId: `TX-${Date.now()}`,
        studentId,
        type: 'wallet_topup',
        amountInr: String(amountInr),
        creditsDelta: 0,
        paymentStatus: 'simulated_paid',
        note: 'Simulated closed-loop wallet top-up',
      });
      return Number(wallet.balanceInr);
    });
  },
};
