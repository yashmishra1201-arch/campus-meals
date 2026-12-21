import crypto from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { getDb } from '../client.js';
import {
  auditLogs,
  campusMenuItems,
  deliveryEvents,
  mcpActivityLogs,
  mcpShortlisted,
  mcpSyncedMenus,
  orders,
  partnerApplications,
  qrPasses,
  systemSettings,
  users,
} from '../schema.js';
import { makeCorrelationId, resolveEffectiveQrStatus } from '../../server/qr-service.js';
import { getMcpStatus } from '../../server/swiggy-mcp.js';

export const superAdminRepository = {
  async ensureSettings() {
    const db = getDb();
    const [existing] = await db.select().from(systemSettings).where(eq(systemSettings.id, 'default')).limit(1);
    if (existing) return existing;
    const [created] = await db
      .insert(systemSettings)
      .values({
        id: 'default',
        campusName: 'Campus Midnight Kitchen — Pilot',
        cutoffTime: '20:00',
        maxBatchCapacity: 60,
        maintenanceMode: false,
        requirePartnerApprovalBeforeSync: true,
      })
      .onConflictDoNothing()
      .returning();
    return created || (await db.select().from(systemSettings).where(eq(systemSettings.id, 'default')).limit(1))[0];
  },

  async getOverview() {
    const db = getDb();
    const [partners, shortlisted, published, allUsers, audits, mcpLogs, settings] = await Promise.all([
      db.select().from(partnerApplications),
      db.select().from(mcpShortlisted),
      db.select().from(campusMenuItems).where(and(eq(campusMenuItems.enabled, true), eq(campusMenuItems.published, true))),
      db.select().from(users).where(ne(users.role, 'super_admin')),
      db.select().from(auditLogs),
      db.select().from(mcpActivityLogs),
      this.ensureSettings(),
    ]);

    return {
      mcp: getMcpStatus(),
      partnersCount: partners.length,
      approvedPartnersCount: partners.filter((p) => p.status === 'Approved').length,
      shortlistedCount: shortlisted.length,
      publishedMenusCount: published.length,
      usersByRole: {
        student: allUsers.filter((u) => u.role === 'student').length,
        rider: allUsers.filter((u) => u.role === 'rider').length,
        restaurant: allUsers.filter((u) => u.role === 'restaurant').length,
        admin: allUsers.filter((u) => u.role === 'admin').length,
      },
      auditCount: audits.length,
      mcpLogsCount: mcpLogs.length,
      settings,
    };
  },

  async listUsers() {
    const db = getDb();
    const rows = await db.select().from(users).where(ne(users.role, 'super_admin'));
    return rows.map(({ passwordHash: _omit, ...u }) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      campusZone: u.campusZone || '—',
      lastActiveAt: (u.lastLoginAt || u.updatedAt).toISOString(),
    }));
  },

  async updateUserStatus(id: string, status: 'active' | 'suspended', actor: string, ip: string) {
    const db = getDb();
    const [updated] = await db
      .update(users)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(users.id, id), ne(users.role, 'super_admin')))
      .returning();
    if (!updated) return null;

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}`,
      actor,
      action: 'USER_STATUS_CHANGED',
      outcome: 'success',
      ip,
      detail: `Set ${updated.id} (${updated.role}) status to ${status}.`,
    });

    const list = await this.listUsers();
    const { passwordHash: _omit, ...safeUser } = updated;
    return { user: safeUser, users: list };
  },

  async getOrdersReadiness() {
    const db = getDb();
    const [settings, approvedPartners, synced] = await Promise.all([
      this.ensureSettings(),
      db.select().from(partnerApplications).where(eq(partnerApplications.status, 'Approved')),
      db.select().from(mcpSyncedMenus),
    ]);
    const syncedMap: Record<string, unknown> = {};
    for (const s of synced) syncedMap[s.partnerId] = s;
    return {
      cutoffTime: settings.cutoffTime,
      maxBatchCapacity: settings.maxBatchCapacity,
      approvedPartners,
      syncedMenus: syncedMap,
      note: 'Live partner & menu readiness from Neon PostgreSQL.',
    };
  },

  async updateSettings(
    patch: {
      campusName?: string;
      cutoffTime?: string;
      maxBatchCapacity?: number;
      maintenanceMode?: boolean;
      requirePartnerApprovalBeforeSync?: boolean;
    },
    actor: string,
    ip: string
  ) {
    const db = getDb();
    await this.ensureSettings();
    const [updated] = await db
      .update(systemSettings)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(systemSettings.id, 'default'))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}`,
      actor,
      action: 'SYSTEM_SETTINGS_UPDATED',
      outcome: 'success',
      ip,
      detail: `Updated settings (cutoff=${updated.cutoffTime}, maintenance=${updated.maintenanceMode}).`,
    });

    return updated;
  },

  async listAuditLogs() {
    const db = getDb();
    return db.select().from(auditLogs).orderBy(desc(auditLogs.timestamp)).limit(200);
  },

  async getQrAuditOverview() {
    const db = getDb();
    const [passes, events, allOrders] = await Promise.all([
      db.select().from(qrPasses).orderBy(desc(qrPasses.createdAt)).limit(200),
      db.select().from(deliveryEvents).orderBy(desc(deliveryEvents.createdAt)).limit(250),
      db.select().from(orders).orderBy(desc(orders.createdAt)).limit(200),
    ]);

    const safePasses = passes.map((p) => ({
      passId: p.passId,
      orderId: p.orderId,
      studentId: p.studentId,
      tokenPrefix: p.tokenPrefix,
      mealDate: p.mealDate,
      slotId: p.slotId,
      batchId: p.batchId,
      pickupPointId: p.pickupPointId,
      status: resolveEffectiveQrStatus(p.status as 'active' | 'redeemed' | 'expired' | 'revoked', p.validUntil),
      validFrom: p.validFrom.toISOString(),
      validUntil: p.validUntil.toISOString(),
      createdAt: p.createdAt.toISOString(),
      revokedAt: p.revokedAt ? p.revokedAt.toISOString() : null,
      revokedReason: p.revokedReason || null,
      redeemedAt: p.redeemedAt ? p.redeemedAt.toISOString() : null,
      redeemedByRiderId: p.redeemedByRiderId || null,
    }));

    const duplicateAttempts = events.filter((e) => e.errorCode === 'ALREADY_REDEEMED').length;
    const invalidAttempts = events.filter((e) => e.errorCode === 'INVALID_QR').length;
    const rejectedTotal = events.filter((e) => e.result === 'rejected').length;
    const overrideTotal = events.filter((e) => e.result === 'override').length;

    return {
      summary: {
        totalPasses: safePasses.length,
        activePasses: safePasses.filter((p) => p.status === 'active').length,
        redeemedPasses: safePasses.filter((p) => p.status === 'redeemed').length,
        revokedPasses: safePasses.filter((p) => p.status === 'revoked').length,
        expiredPasses: safePasses.filter((p) => p.status === 'expired').length,
        rejectedAttempts: rejectedTotal,
        duplicateAttempts,
        invalidAttempts,
        overrideEvents: overrideTotal,
      },
      passes: safePasses,
      events: events.map((e) => ({
        ...e,
        createdAt: e.createdAt.toISOString(),
      })),
      orders: allOrders.map((o) => ({
        orderId: o.orderId,
        studentId: o.studentId,
        studentName: o.studentName,
        dishName: o.dishName,
        mealDate: o.mealDate,
        slotId: o.slotId,
        pickupPointId: o.pickupPointId,
        pickupPointName: o.pickupPointName,
        status: o.status,
        riderId: o.riderId,
        verifiedByRiderId: o.verifiedByRiderId,
        qrVerifiedAt: o.qrVerifiedAt ? o.qrVerifiedAt.toISOString() : null,
      })),
    };
  },

  async manualHandoverOverrideTx(params: {
    orderId: string;
    action: 'mark_delivered' | 'revoke_pass';
    reason: string;
    actor: string;
    ip: string;
    correlationId?: string;
  }) {
    const reason = params.reason.trim();
    if (reason.length < 10) {
      return { ok: false as const, status: 400, error: 'Super Admin override requires a mandatory reason of at least 10 characters.' };
    }
    const db = getDb();
    const correlationId = params.correlationId || makeCorrelationId();

    return db.transaction(async (tx) => {
      const ordRows = await tx.execute(sql`SELECT * FROM orders WHERE order_id = ${params.orderId} FOR UPDATE`);
      const ord = ordRows.rows[0] as
        | {
            order_id: string;
            student_id: string;
            meal_date: string;
            slot_id: string;
            pickup_point_id: string;
            rider_id: string;
            status: string;
          }
        | undefined;
      if (!ord) {
        return { ok: false as const, status: 404, error: 'Order not found.' };
      }

      const now = new Date();
      let affectedPassId: string | null = null;

      if (params.action === 'revoke_pass') {
        const revoked = await tx
          .update(qrPasses)
          .set({ status: 'revoked', revokedAt: now, revokedReason: `super_admin_override:${reason}` })
          .where(and(eq(qrPasses.orderId, ord.order_id), eq(qrPasses.status, 'active')))
          .returning();
        affectedPassId = revoked[0]?.passId || null;
      } else if (params.action === 'mark_delivered') {
        if (ord.status === 'delivered') {
          return { ok: false as const, status: 409, error: 'Order is already marked delivered.' };
        }
        await tx
          .update(orders)
          .set({ status: 'delivered', qrVerifiedAt: now, verifiedByRiderId: `SA:${params.actor}` })
          .where(eq(orders.orderId, ord.order_id));

        const activePass = await tx
          .update(qrPasses)
          .set({ status: 'revoked', revokedAt: now, revokedReason: `super_admin_mark_delivered:${reason}` })
          .where(and(eq(qrPasses.orderId, ord.order_id), eq(qrPasses.status, 'active')))
          .returning();
        affectedPassId = activePass[0]?.passId || null;
      } else {
        return { ok: false as const, status: 400, error: 'Invalid override action.' };
      }

      const eventId = `EVT-${crypto.randomUUID()}`;
      await tx.insert(deliveryEvents).values({
        eventId,
        orderId: ord.order_id,
        passId: affectedPassId,
        studentId: ord.student_id,
        riderId: ord.rider_id,
        actorId: params.actor,
        actorRole: 'super_admin',
        pickupPointId: ord.pickup_point_id,
        mealDate: ord.meal_date,
        slotId: ord.slot_id,
        result: 'override',
        errorCode: params.action.toUpperCase(),
        failureReason: reason,
        correlationId,
      });

      await tx.insert(auditLogs).values({
        id: `aud_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        actor: params.actor,
        action: `SA_QR_OVERRIDE_${params.action.toUpperCase()}`,
        outcome: 'success',
        ip: params.ip,
        detail: `Super Admin override (${params.action}) on ${ord.order_id}: ${reason}`,
      });

      return { ok: true as const, status: 200, eventId, correlationId, orderId: ord.order_id, action: params.action };
    });
  },
};
