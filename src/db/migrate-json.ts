import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { closeDatabasePool, getDb } from './client.js';
import {
  normalizeDateOnly,
  normalizeOptionalDateOnly,
  normalizeOptionalTimestamp,
  normalizeRequiredTimestamp,
} from './date-utils.js';
import {
  auditLogs,
  campusMenuItems,
  contactInquiries,
  deliveryBatches,
  deliveryEvents,
  failedHandovers,
  mcpActivityLogs,
  mcpOauthClients,
  mcpSearchHistory,
  mcpShortlisted,
  mcpSyncedMenus,
  mcpTokens,
  mealSlots,
  orders,
  partnerApplications,
  pickupPoints,
  qrPasses,
  restaurants,
  sessions,
  subscriptions,
  systemSettings,
  users,
  walletAccounts,
  walletTransactions,
} from './schema.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');

function readJsonSafe<T>(fileName: string): T | null {
  const fullPath = path.join(DATA_DIR, fileName);
  if (!fs.existsSync(fullPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
  } catch (err) {
    console.error(`Failed to parse ${fileName}:`, (err as Error).message);
    return null;
  }
}

export function backupJsonData(): string {
  if (!fs.existsSync(DATA_DIR)) {
    throw new Error('No .data directory found to backup.');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(DATA_DIR, 'backups', stamp);
  fs.mkdirSync(backupDir, { recursive: true });

  for (const entry of fs.readdirSync(DATA_DIR)) {
    const src = path.join(DATA_DIR, entry);
    if (fs.statSync(src).isFile() && entry.endsWith('.json')) {
      fs.copyFileSync(src, path.join(backupDir, entry));
    }
  }
  return backupDir;
}

export async function runJsonToPostgresImport(): Promise<{
  backupDir: string;
  imported: Record<string, number>;
  failed: Array<{ entity: string; id: string; reason: string }>;
  tableCounts: Record<string, number>;
}> {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required to run JSON-to-PostgreSQL migration.');
  }

  const backupDir = backupJsonData();
  const db = getDb();
  const imported: Record<string, number> = {};
  const failed: Array<{ entity: string; id: string; reason: string }> = [];
  let tableCounts: Record<string, number> = {};

  const inc = (k: string, n = 1) => {
    imported[k] = (imported[k] || 0) + n;
  };

  await db.transaction(async (tx) => {
    const knownUserIds = new Set<string>();
    const todayYmd = new Date().toISOString().slice(0, 10);

    // 1. Users (portal-users.json + super-admin.json + super-admin-enterprise.json)
    const portalUsers =
      readJsonSafe<
        Array<{
          id: string;
          username: string;
          email: string;
          name: string;
          role: string;
          status: string;
          passwordHash: string;
          restaurantId?: string;
          campusZone?: string;
          createdAt?: unknown;
          updatedAt?: unknown;
          lastLoginAt?: unknown;
        }>
      >('portal-users.json') || [];

    for (const u of portalUsers) {
      await tx
        .insert(users)
        .values({
          id: u.id,
          username: u.username,
          email: u.email,
          name: u.name,
          role: u.role,
          status: u.status || 'active',
          passwordHash: u.passwordHash,
          restaurantId: u.restaurantId ?? null,
          campusZone: u.campusZone ?? null,
          lastLoginAt: normalizeOptionalTimestamp(u.lastLoginAt, `users[${u.id}].lastLoginAt`, { allowEpochMs: true }),
          createdAt: normalizeRequiredTimestamp(u.createdAt, `users[${u.id}].createdAt`, { allowEpochMs: true }),
          updatedAt: normalizeRequiredTimestamp(u.updatedAt ?? u.createdAt, `users[${u.id}].updatedAt`, { allowEpochMs: true }),
        })
        .onConflictDoNothing();
      knownUserIds.add(u.id);
      inc('users');
    }

    const sa = readJsonSafe<{
      username: string;
      passwordHash: string;
      createdAt?: unknown;
      updatedAt?: unknown;
      lastLoginAt?: unknown;
    }>('super-admin.json');
    if (sa?.username && sa.passwordHash) {
      await tx
        .insert(users)
        .values({
          id: 'SA-001',
          username: sa.username,
          email: `${sa.username}@superadmin.campusmeals.local`,
          name: 'Super Admin',
          role: 'super_admin',
          status: 'active',
          passwordHash: sa.passwordHash,
          lastLoginAt: normalizeOptionalTimestamp(sa.lastLoginAt, 'super_admin.lastLoginAt', { allowEpochMs: true }),
          createdAt: normalizeRequiredTimestamp(sa.createdAt, 'super_admin.createdAt', { allowEpochMs: true }),
          updatedAt: normalizeRequiredTimestamp(sa.updatedAt ?? sa.createdAt, 'super_admin.updatedAt', { allowEpochMs: true }),
        })
        .onConflictDoNothing();
      knownUserIds.add('SA-001');
      inc('users');
    }

    // 1b. Super Admin enterprise users (super-admin-enterprise.json)
    const entData = readJsonSafe<{
      users?: Array<{
        id: string;
        name: string;
        email: string;
        role: string;
        status: string;
        campusZone?: string;
        lastActiveAt?: unknown;
      }>;
      settings?: {
        campusName: string;
        cutoffTime: string;
        maxBatchCapacity: number;
        maintenanceMode: boolean;
        requirePartnerApprovalBeforeSync: boolean;
        updatedAt?: unknown;
      };
    }>('super-admin-enterprise.json');
    for (const eu of entData?.users || []) {
      await tx
        .insert(users)
        .values({
          id: eu.id,
          username: eu.id.toLowerCase(),
          email: eu.email,
          name: eu.name,
          role: eu.role,
          status: eu.status || 'active',
          passwordHash: 'seeded-no-login',
          campusZone: eu.campusZone ?? null,
          lastLoginAt: normalizeOptionalTimestamp(eu.lastActiveAt, `enterprise_users[${eu.id}].lastActiveAt`, {
            allowEpochMs: true,
          }),
        })
        .onConflictDoNothing();
      knownUserIds.add(eu.id);
      inc('users');
    }

    // 1c. Sessions (portal-sessions.json + super-admin-sessions.json)
    const portalSessions =
      readJsonSafe<
        Array<{ tokenHash: string; userId: string; role: string; ip?: string; expiresAt: unknown; createdAt?: unknown }>
      >('portal-sessions.json') || [];
    for (const sess of portalSessions) {
      if (!knownUserIds.has(sess.userId)) continue;
      await tx
        .insert(sessions)
        .values({
          tokenHash: sess.tokenHash,
          userId: sess.userId,
          role: sess.role,
          ip: sess.ip || '127.0.0.1',
          expiresAt: normalizeRequiredTimestamp(sess.expiresAt, `sessions[${sess.userId}].expiresAt`, { allowEpochMs: true }),
          createdAt: normalizeRequiredTimestamp(sess.createdAt, `sessions[${sess.userId}].createdAt`, { allowEpochMs: true }),
        })
        .onConflictDoNothing();
      inc('sessions');
    }

    const saSessions =
      readJsonSafe<Array<{ tokenHash: string; username?: string; ip?: string; expiresAt: unknown; createdAt?: unknown }>>(
        'super-admin-sessions.json'
      ) || [];
    for (const sess of saSessions) {
      if (!knownUserIds.has('SA-001')) continue;
      await tx
        .insert(sessions)
        .values({
          tokenHash: sess.tokenHash,
          userId: 'SA-001',
          role: 'super_admin',
          ip: sess.ip || '127.0.0.1',
          expiresAt: normalizeRequiredTimestamp(sess.expiresAt, 'super_admin_sessions.expiresAt', { allowEpochMs: true }),
          createdAt: normalizeRequiredTimestamp(sess.createdAt, 'super_admin_sessions.createdAt', { allowEpochMs: true }),
        })
        .onConflictDoNothing();
      inc('sessions');
    }

    // 2. Pickup points, meal slots, wallets, subscriptions, orders, batches (portal-ops.json)
    const ops = readJsonSafe<{
      walletBalances?: Record<string, number>;
      subscriptions?: Record<
        string,
        {
          subscriptionId?: string;
          studentId: string;
          plan: string;
          status: string;
          mealsTotal?: number;
          mealsRemaining: number;
          priceInr: number;
          startDate?: unknown;
          endDate?: unknown;
          pausedUntil?: unknown;
          startedAt?: unknown;
        }
      >;
      transactions?: Array<{
        txId: string;
        studentId: string;
        subscriptionId?: string;
        type: string;
        amountInr: number;
        creditsDelta: number;
        paymentStatus: string;
        note: string;
        timestamp?: unknown;
      }>;
      pickupPoints?: Array<{ id: string; name: string; zone: string; batchCode: string; active: boolean }>;
      mealSlots?: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string; active: boolean }>;
      subscriptionHistory?: Array<{ subscriptionId?: string; studentId: string; plan: string; status: string; period?: string }>;
      riderAvailability?: Record<string, string>;
      orders?: Array<{
        orderId: string;
        studentId: string;
        studentName: string;
        subscriptionId?: string;
        restaurantId: string;
        dishId: string;
        dishName: string;
        isVeg: boolean;
        mealDate: unknown;
        slotId: string;
        slotLabel: string;
        pickupPointId: string;
        pickupPointName: string;
        status: string;
        paymentStatus?: string;
        lockedAtCutoff?: boolean;
        qrToken: string;
        qrVerifiedAt?: unknown;
        verifiedByRiderId?: string;
        riderId: string;
        amountInr: number;
        addonType?: string;
        addonPriceInr?: number;
        pricingVersion?: number;
        createdAt?: unknown;
      }>;
      qrPasses?: Array<{
        passId: string;
        orderId: string;
        studentId: string;
        tokenHash: string;
        tokenCiphertext?: string | null;
        tokenPrefix: string;
        mealDate: unknown;
        slotId: string;
        batchId?: string | null;
        pickupPointId: string;
        status: string;
        validFrom: unknown;
        validUntil: unknown;
        createdAt?: unknown;
        revokedAt?: unknown;
        revokedReason?: string | null;
        redeemedAt?: unknown;
        redeemedByRiderId?: string | null;
      }>;
      deliveryEvents?: Array<{
        eventId: string;
        orderId?: string | null;
        passId?: string | null;
        studentId?: string | null;
        riderId?: string | null;
        actorId?: string | null;
        actorRole?: string | null;
        batchId?: string | null;
        pickupPointId?: string | null;
        mealDate?: string | null;
        slotId?: string | null;
        result: string;
        errorCode?: string | null;
        failureReason?: string | null;
        correlationId: string;
        createdAt?: unknown;
      }>;
      batches?: Array<{
        batchId: string;
        mealDate: unknown;
        restaurantId: string;
        restaurantPickup: string;
        pickupPointId: string;
        pickupPointName: string;
        orderIds: string[];
        riderId?: string;
        status: string;
        assignedAt?: unknown;
        pickedUpAt?: unknown;
        completedAt?: unknown;
      }>;
      failedHandovers?: Array<{
        id: string;
        timestamp?: unknown;
        riderId: string;
        pickupPointId?: string;
        reason: string;
        qrSnippet: string;
      }>;
      inquiries?: Array<{ id: string; name: string; email: string; role: string; message: string; createdAt?: unknown }>;
    }>('portal-ops.json');

    if (ops) {
      for (const pp of ops.pickupPoints || []) {
        await tx
          .insert(pickupPoints)
          .values({
            id: pp.id,
            name: pp.name,
            zone: pp.zone,
            batchCode: pp.batchCode,
            active: Boolean(pp.active),
          })
          .onConflictDoNothing();
        inc('pickupPoints');
      }
      for (const ms of ops.mealSlots || []) {
        await tx
          .insert(mealSlots)
          .values({
            id: ms.id,
            label: ms.label,
            deliveryWindow: ms.deliveryWindow,
            cutoffTime: ms.cutoffTime || '20:00',
            active: Boolean(ms.active),
          })
          .onConflictDoNothing();
        inc('mealSlots');
      }
      for (const [studentId, balance] of Object.entries(ops.walletBalances || {})) {
        await tx
          .insert(walletAccounts)
          .values({ studentId, balanceInr: String(balance) })
          .onConflictDoNothing();
        inc('walletAccounts');
      }
      for (const sub of Object.values(ops.subscriptions || {})) {
        const subId = sub.subscriptionId || `SUB-${sub.studentId}`;
        await tx
          .insert(subscriptions)
          .values({
            subscriptionId: subId,
            studentId: sub.studentId,
            plan: sub.plan,
            status: sub.status,
            mealsTotal: sub.mealsTotal ?? sub.mealsRemaining,
            mealsRemaining: sub.mealsRemaining,
            priceInr: String(sub.priceInr),
            startDate: normalizeDateOnly(sub.startDate, `subscriptions[${subId}].startDate`, todayYmd),
            endDate: normalizeDateOnly(sub.endDate, `subscriptions[${subId}].endDate`, todayYmd),
            pausedUntil: normalizeOptionalDateOnly(sub.pausedUntil, `subscriptions[${subId}].pausedUntil`),
            startedAt: normalizeRequiredTimestamp(sub.startedAt, `subscriptions[${subId}].startedAt`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('subscriptions');
      }
      for (const t of ops.transactions || []) {
        await tx
          .insert(walletTransactions)
          .values({
            txId: t.txId,
            studentId: t.studentId,
            subscriptionId: t.subscriptionId ?? null,
            type: t.type,
            amountInr: String(t.amountInr),
            creditsDelta: t.creditsDelta,
            paymentStatus: t.paymentStatus,
            note: t.note,
            createdAt: normalizeRequiredTimestamp(t.timestamp, `walletTransactions[${t.txId}].timestamp`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('walletTransactions');
      }
      for (const [riderId, avail] of Object.entries(ops.riderAvailability || {})) {
        await tx
          .update(users)
          .set({ availability: avail === 'offline' ? 'offline' : 'online' })
          .where(sql`${users.id} = ${riderId}`);
      }
      for (const sh of ops.subscriptionHistory || []) {
        const subId = sh.subscriptionId || `SUB-HIST-${sh.studentId}`;
        await tx
          .insert(subscriptions)
          .values({
            subscriptionId: subId,
            studentId: sh.studentId,
            plan: sh.plan,
            status: sh.status === 'completed' ? 'expired' : sh.status,
            mealsTotal: 6,
            mealsRemaining: 0,
            priceInr: '0',
            startDate: '2026-01-01',
            endDate: '2026-01-07',
          })
          .onConflictDoNothing();
        inc('subscriptionHistory');
      }
      for (const o of ops.orders || []) {
        await tx
          .insert(orders)
          .values({
            orderId: o.orderId,
            studentId: o.studentId,
            studentName: o.studentName,
            subscriptionId: o.subscriptionId || 'SUB-SEED',
            restaurantId: o.restaurantId,
            dishId: o.dishId,
            dishName: o.dishName,
            isVeg: Boolean(o.isVeg),
            mealDate: normalizeDateOnly(o.mealDate, `orders[${o.orderId}].mealDate`),
            slotId: o.slotId,
            slotLabel: o.slotLabel,
            pickupPointId: o.pickupPointId,
            pickupPointName: o.pickupPointName,
            status: o.status,
            paymentStatus: o.paymentStatus || 'simulated_subscription_credit',
            lockedAtCutoff: Boolean(o.lockedAtCutoff),
            qrToken: o.qrToken,
            qrVerifiedAt: normalizeOptionalTimestamp(o.qrVerifiedAt, `orders[${o.orderId}].qrVerifiedAt`, {
              allowEpochMs: true,
            }),
            verifiedByRiderId: o.verifiedByRiderId ?? null,
            riderId: o.riderId,
            amountInr: String(o.amountInr),
            addonType: o.addonType || 'none',
            addonPriceInr: String(o.addonPriceInr ?? 0),
            pricingVersion: o.pricingVersion ?? 1,
            createdAt: normalizeRequiredTimestamp(o.createdAt, `orders[${o.orderId}].createdAt`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('orders');
      }
      for (const b of ops.batches || []) {
        await tx
          .insert(deliveryBatches)
          .values({
            batchId: b.batchId,
            mealDate: normalizeDateOnly(b.mealDate, `deliveryBatches[${b.batchId}].mealDate`),
            restaurantId: b.restaurantId,
            restaurantPickup: b.restaurantPickup,
            pickupPointId: b.pickupPointId,
            pickupPointName: b.pickupPointName,
            orderIds: b.orderIds || [],
            riderId: b.riderId ?? null,
            status: b.status,
            assignedAt: normalizeOptionalTimestamp(b.assignedAt, `deliveryBatches[${b.batchId}].assignedAt`, {
              allowEpochMs: true,
            }),
            pickedUpAt: normalizeOptionalTimestamp(b.pickedUpAt, `deliveryBatches[${b.batchId}].pickedUpAt`, {
              allowEpochMs: true,
            }),
            completedAt: normalizeOptionalTimestamp(b.completedAt, `deliveryBatches[${b.batchId}].completedAt`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('deliveryBatches');
      }
      for (const fh of ops.failedHandovers || []) {
        await tx
          .insert(failedHandovers)
          .values({
            id: fh.id,
            timestamp: normalizeRequiredTimestamp(fh.timestamp, `failedHandovers[${fh.id}].timestamp`, {
              allowEpochMs: true,
            }),
            riderId: fh.riderId,
            pickupPointId: fh.pickupPointId ?? null,
            reason: fh.reason,
            qrSnippet: fh.qrSnippet,
          })
          .onConflictDoNothing();
        inc('failedHandovers');
      }
      for (const qp of ops.qrPasses || []) {
        if (!knownUserIds.has(qp.studentId)) continue;
        await tx
          .insert(qrPasses)
          .values({
            passId: qp.passId,
            orderId: qp.orderId,
            studentId: qp.studentId,
            tokenHash: qp.tokenHash,
            tokenCiphertext: qp.tokenCiphertext ?? null,
            tokenPrefix: qp.tokenPrefix,
            mealDate: normalizeDateOnly(qp.mealDate, `qrPasses[${qp.passId}].mealDate`),
            slotId: qp.slotId,
            batchId: qp.batchId ?? null,
            pickupPointId: qp.pickupPointId,
            status: qp.status,
            validFrom: normalizeRequiredTimestamp(qp.validFrom, `qrPasses[${qp.passId}].validFrom`, { allowEpochMs: true }),
            validUntil: normalizeRequiredTimestamp(qp.validUntil, `qrPasses[${qp.passId}].validUntil`, { allowEpochMs: true }),
            createdAt: normalizeRequiredTimestamp(qp.createdAt, `qrPasses[${qp.passId}].createdAt`, { allowEpochMs: true }),
            revokedAt: normalizeOptionalTimestamp(qp.revokedAt, `qrPasses[${qp.passId}].revokedAt`, { allowEpochMs: true }),
            revokedReason: qp.revokedReason ?? null,
            redeemedAt: normalizeOptionalTimestamp(qp.redeemedAt, `qrPasses[${qp.passId}].redeemedAt`, { allowEpochMs: true }),
            redeemedByRiderId: qp.redeemedByRiderId ?? null,
          })
          .onConflictDoNothing();
        inc('qrPasses');
      }
      for (const ev of ops.deliveryEvents || []) {
        await tx
          .insert(deliveryEvents)
          .values({
            eventId: ev.eventId,
            orderId: ev.orderId ?? null,
            passId: ev.passId ?? null,
            studentId: ev.studentId ?? null,
            riderId: ev.riderId ?? null,
            actorId: ev.actorId ?? null,
            actorRole: ev.actorRole ?? null,
            batchId: ev.batchId ?? null,
            pickupPointId: ev.pickupPointId ?? null,
            mealDate: ev.mealDate ?? null,
            slotId: ev.slotId ?? null,
            result: ev.result,
            errorCode: ev.errorCode ?? null,
            failureReason: ev.failureReason ?? null,
            correlationId: ev.correlationId,
            createdAt: normalizeRequiredTimestamp(ev.createdAt, `deliveryEvents[${ev.eventId}].createdAt`, { allowEpochMs: true }),
          })
          .onConflictDoNothing();
        inc('deliveryEvents');
      }
      for (const inq of ops.inquiries || []) {
        await tx
          .insert(contactInquiries)
          .values({
            id: inq.id,
            name: inq.name,
            email: inq.email,
            role: inq.role,
            message: inq.message,
            createdAt: normalizeRequiredTimestamp(inq.createdAt, `contactInquiries[${inq.id}].createdAt`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('contactInquiries');
      }
    }

    const extraInquiries =
      readJsonSafe<Array<{ id: string; name: string; email: string; role?: string; topic?: string; message: string; createdAt?: unknown }>>(
        'portal-contact.json'
      ) || [];
    for (const inq of extraInquiries) {
      await tx
        .insert(contactInquiries)
        .values({
          id: inq.id,
          name: inq.name,
          email: inq.email,
          role: inq.role || inq.topic || 'general',
          message: inq.message,
          createdAt: normalizeRequiredTimestamp(inq.createdAt, `portal-contact[${inq.id}].createdAt`, {
            allowEpochMs: true,
          }),
        })
        .onConflictDoNothing();
      inc('contactInquiries');
    }

    // 3. Campus Menu (campus-menu.json)
    const cMenu =
      readJsonSafe<
        Array<{
          campusMenuId: string;
          partnerId: string;
          swiggyRestaurantId: string;
          restaurantName: string;
          swiggyItemId: string;
          name: string;
          category: string;
          description: string;
          isVeg: boolean;
          originalSwiggyPriceInr?: number;
          campusPriceInr: number;
          imageUrl?: string;
          enabled: boolean;
          published: boolean;
          lastSyncedAt?: unknown;
          updatedAt?: unknown;
        }>
      >('campus-menu.json') || [];

    for (const item of cMenu) {
      await tx
        .insert(campusMenuItems)
        .values({
          campusMenuId: item.campusMenuId,
          partnerId: item.partnerId,
          swiggyRestaurantId: item.swiggyRestaurantId,
          restaurantName: item.restaurantName,
          swiggyItemId: item.swiggyItemId,
          name: item.name,
          category: item.category,
          description: item.description,
          isVeg: Boolean(item.isVeg),
          originalSwiggyPriceInr:
            item.originalSwiggyPriceInr !== undefined ? String(item.originalSwiggyPriceInr) : null,
          campusPriceInr: String(item.campusPriceInr),
          imageUrl: item.imageUrl ?? null,
          enabled: Boolean(item.enabled),
          published: Boolean(item.published),
          lastSyncedAt: normalizeRequiredTimestamp(
            item.lastSyncedAt,
            `campusMenuItems[${item.campusMenuId}].lastSyncedAt`,
            { allowEpochMs: true }
          ),
          updatedAt: normalizeRequiredTimestamp(
            item.updatedAt ?? item.lastSyncedAt,
            `campusMenuItems[${item.campusMenuId}].updatedAt`,
            { allowEpochMs: true }
          ),
        })
        .onConflictDoNothing();
      inc('campusMenuItems');
    }

    // 4. Swiggy MCP state (campus-meals-db.json)
    const mcpDb = readJsonSafe<{
      shortlisted?: Array<{
        swiggyRestaurantId: string;
        name: string;
        cuisines: string[];
        area?: string;
        rating?: string;
        sla?: string;
        costForTwo?: string;
        shortlistedAt?: unknown;
      }>;
      searchHistory?: Array<{
        id: string;
        query: string;
        cuisine?: string;
        location?: string;
        addressId?: string;
        resultCount: number;
        success: boolean;
        timestamp?: unknown;
      }>;
      partners?: Array<{
        partnerId: string;
        swiggyRestaurantId: string;
        restaurantName: string;
        cuisines: string[];
        area?: string;
        status: string;
        contact: Record<string, unknown>;
        operatingSlots: Record<string, unknown>;
        kitchenDispatch: Record<string, unknown>;
        reviewNotes?: string;
        rejectedReason?: string;
        createdAt?: unknown;
        updatedAt?: unknown;
        approvedAt?: unknown;
      }>;
      syncedMenus?: Record<
        string,
        {
          partnerId: string;
          swiggyRestaurantId: string;
          lastSyncedAt?: unknown;
          lastPublishedAt?: unknown;
          syncHistory?: Array<Record<string, unknown>>;
          importedItems?: Array<Record<string, unknown>>;
          publishedItems?: Array<Record<string, unknown>>;
        }
      >;
      activityLogs?: Array<{
        id: string;
        toolName: string;
        timestamp?: unknown;
        success: boolean;
        durationMs: number;
        requestSummary: string;
        responseSummary: string;
        errorDetails?: string;
        httpStatus?: number;
      }>;
    }>('campus-meals-db.json');

    if (mcpDb) {
      for (const s of mcpDb.shortlisted || []) {
        await tx
          .insert(mcpShortlisted)
          .values({
            swiggyRestaurantId: s.swiggyRestaurantId,
            name: s.name,
            cuisines: s.cuisines || [],
            area: s.area ?? null,
            rating: s.rating ?? null,
            sla: s.sla ?? null,
            costForTwo: s.costForTwo ?? null,
            shortlistedAt: normalizeRequiredTimestamp(
              s.shortlistedAt,
              `mcpShortlisted[${s.swiggyRestaurantId}].shortlistedAt`,
              { allowEpochMs: true }
            ),
          })
          .onConflictDoNothing();
        inc('mcpShortlisted');
      }
      for (const h of mcpDb.searchHistory || []) {
        await tx
          .insert(mcpSearchHistory)
          .values({
            id: h.id,
            query: h.query,
            cuisine: h.cuisine ?? null,
            location: h.location ?? null,
            addressId: h.addressId ?? null,
            resultCount: h.resultCount ?? 0,
            success: h.success !== false,
            timestamp: normalizeRequiredTimestamp(h.timestamp, `mcpSearchHistory[${h.id}].timestamp`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        inc('mcpSearchHistory');
      }
      for (const p of mcpDb.partners || []) {
        const createdAt = normalizeRequiredTimestamp(p.createdAt, `partnerApplications[${p.partnerId}].createdAt`, {
          allowEpochMs: true,
        });
        await tx
          .insert(partnerApplications)
          .values({
            partnerId: p.partnerId,
            swiggyRestaurantId: p.swiggyRestaurantId,
            restaurantName: p.restaurantName,
            cuisines: p.cuisines || [],
            area: p.area ?? null,
            status: p.status,
            contact: p.contact || {},
            operatingSlots: p.operatingSlots || {},
            kitchenDispatch: p.kitchenDispatch || {},
            reviewNotes: p.reviewNotes ?? null,
            rejectedReason: p.rejectedReason ?? null,
            createdAt,
            updatedAt: normalizeRequiredTimestamp(
              p.updatedAt ?? p.createdAt,
              `partnerApplications[${p.partnerId}].updatedAt`,
              { allowEpochMs: true },
              createdAt
            ),
            approvedAt: normalizeOptionalTimestamp(p.approvedAt, `partnerApplications[${p.partnerId}].approvedAt`, {
              allowEpochMs: true,
            }),
          })
          .onConflictDoNothing();
        await tx
          .insert(restaurants)
          .values({
            id: p.partnerId,
            swiggyRestaurantId: p.swiggyRestaurantId,
            name: p.restaurantName,
            cuisines: p.cuisines || [],
            area: p.area ?? null,
            status: p.status === 'Approved' ? 'active' : 'pending',
            createdAt,
          })
          .onConflictDoNothing();
        inc('partnerApplications');
      }
      for (const l of mcpDb.activityLogs || []) {
        await tx
          .insert(mcpActivityLogs)
          .values({
            id: l.id,
            toolName: l.toolName,
            timestamp: normalizeRequiredTimestamp(l.timestamp, `mcpActivityLogs[${l.id}].timestamp`, {
              allowEpochMs: true,
            }),
            success: Boolean(l.success),
            durationMs: Number(l.durationMs ?? 0),
            requestSummary: l.requestSummary || '',
            responseSummary: l.responseSummary || '',
            errorDetails: l.errorDetails ?? null,
            httpStatus: l.httpStatus ?? null,
          })
          .onConflictDoNothing();
        inc('mcpActivityLogs');
      }
      for (const sm of Object.values(mcpDb.syncedMenus || {})) {
        await tx
          .insert(mcpSyncedMenus)
          .values({
            partnerId: sm.partnerId,
            swiggyRestaurantId: sm.swiggyRestaurantId,
            lastSyncedAt: normalizeOptionalTimestamp(sm.lastSyncedAt, `mcpSyncedMenus[${sm.partnerId}].lastSyncedAt`, {
              allowEpochMs: true,
            }),
            lastPublishedAt: normalizeOptionalTimestamp(
              sm.lastPublishedAt,
              `mcpSyncedMenus[${sm.partnerId}].lastPublishedAt`,
              { allowEpochMs: true }
            ),
            syncHistory: sm.syncHistory || [],
            importedItems: sm.importedItems || [],
            publishedItems: sm.publishedItems || [],
          })
          .onConflictDoNothing();
        inc('mcpSyncedMenus');
      }
    }

    // 4b. MCP Tokens & OAuth Client (mcp-tokens.json, mcp-oauth-client.json)
    const tok = readJsonSafe<{
      accessToken: string;
      refreshToken?: string;
      tokenType?: string;
      expiresAt?: unknown;
      scope?: string;
      obtainedAt?: unknown;
      authMode?: string;
    }>('mcp-tokens.json');
    if (tok?.accessToken) {
      await tx
        .insert(mcpTokens)
        .values({
          id: 'default',
          accessToken: tok.accessToken,
          refreshToken: tok.refreshToken ?? null,
          tokenType: tok.tokenType || 'Bearer',
          expiresAt: normalizeOptionalTimestamp(tok.expiresAt, 'mcpTokens.expiresAt', { allowEpochMs: true }),
          scope: tok.scope ?? null,
          obtainedAt: normalizeRequiredTimestamp(tok.obtainedAt, 'mcpTokens.obtainedAt', { allowEpochMs: true }),
          authMode: tok.authMode || 'oauth2_pkce',
        })
        .onConflictDoNothing();
      inc('mcpTokens');
    }
    const clientReg = readJsonSafe<{
      clientId: string;
      clientSecret?: string;
      redirectUri: string;
      registeredAt?: unknown;
    }>('mcp-oauth-client.json');
    if (clientReg?.clientId && clientReg?.redirectUri) {
      await tx
        .insert(mcpOauthClients)
        .values({
          redirectUri: clientReg.redirectUri,
          clientId: clientReg.clientId,
          clientSecret: clientReg.clientSecret ?? null,
          registeredAt: normalizeRequiredTimestamp(clientReg.registeredAt, 'mcpOauthClients.registeredAt', {
            allowEpochMs: true,
          }),
        })
        .onConflictDoNothing();
      inc('mcpOauthClients');
    }

    // 5. Audit logs (super-admin-audit.json + portal-audit.json) & System settings
    const saAudits =
      readJsonSafe<
        Array<{ id: string; timestamp?: unknown; actor: string; action: string; outcome: string; ip: string; detail: string }>
      >('super-admin-audit.json') || [];
    const portalAudits =
      readJsonSafe<
        Array<{ id: string; timestamp?: unknown; actor: string; action: string; outcome: string; ip: string; detail: string }>
      >('portal-audit.json') || [];

    for (const a of [...saAudits, ...portalAudits]) {
      const auditId =
        a.id ||
        `AUD-PORTAL-${crypto
          .createHash('sha256')
          .update(`${String(a.timestamp || '')}|${a.actor}|${a.action}|${a.detail}`)
          .digest('hex')
          .slice(0, 12)}`;
      await tx
        .insert(auditLogs)
        .values({
          id: auditId,
          timestamp: normalizeRequiredTimestamp(a.timestamp, `auditLogs[${auditId}].timestamp`, { allowEpochMs: true }),
          actor: a.actor,
          action: a.action,
          outcome: a.outcome,
          ip: a.ip || '127.0.0.1',
          detail: a.detail,
        })
        .onConflictDoNothing();
      inc('auditLogs');
    }

    if (entData?.settings) {
      await tx
        .insert(systemSettings)
        .values({
          id: 'default',
          campusName: entData.settings.campusName,
          cutoffTime: entData.settings.cutoffTime,
          maxBatchCapacity: entData.settings.maxBatchCapacity,
          maintenanceMode: Boolean(entData.settings.maintenanceMode),
          requirePartnerApprovalBeforeSync: Boolean(entData.settings.requirePartnerApprovalBeforeSync),
          updatedAt: normalizeRequiredTimestamp(entData.settings.updatedAt, 'systemSettings.updatedAt', {
            allowEpochMs: true,
          }),
        })
        .onConflictDoNothing();
      inc('systemSettings');
    }

    // Verify per-table counts inside transaction
    const countsRes = await tx.execute(sql`SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM sessions) AS sessions,
      (SELECT COUNT(*)::int FROM pickup_points) AS pickup_points,
      (SELECT COUNT(*)::int FROM meal_slots) AS meal_slots,
      (SELECT COUNT(*)::int FROM wallet_accounts) AS wallet_accounts,
      (SELECT COUNT(*)::int FROM subscriptions) AS subscriptions,
      (SELECT COUNT(*)::int FROM wallet_transactions) AS wallet_transactions,
      (SELECT COUNT(*)::int FROM orders) AS orders,
      (SELECT COUNT(*)::int FROM delivery_batches) AS delivery_batches,
      (SELECT COUNT(*)::int FROM campus_menu_items) AS campus_menu_items,
      (SELECT COUNT(*)::int FROM partner_applications) AS partner_applications,
      (SELECT COUNT(*)::int FROM mcp_shortlisted) AS mcp_shortlisted,
      (SELECT COUNT(*)::int FROM mcp_search_history) AS mcp_search_history,
      (SELECT COUNT(*)::int FROM mcp_activity_logs) AS mcp_activity_logs,
      (SELECT COUNT(*)::int FROM mcp_synced_menus) AS mcp_synced_menus,
      (SELECT COUNT(*)::int FROM mcp_tokens) AS mcp_tokens,
      (SELECT COUNT(*)::int FROM mcp_oauth_clients) AS mcp_oauth_clients,
      (SELECT COUNT(*)::int FROM audit_logs) AS audit_logs,
      (SELECT COUNT(*)::int FROM system_settings) AS system_settings
    `);
    const row = (countsRes.rows?.[0] || {}) as Record<string, number>;
    tableCounts = row;
  });

  return { backupDir, imported, failed, tableCounts };
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('migrate-json.js') ||
  process.argv[1]?.endsWith('migrate-json.ts')
) {
  runJsonToPostgresImport()
    .then((res) => {
      console.log('Backup created at:', res.backupDir);
      console.log('Imported counts:', JSON.stringify(res.imported, null, 2));
      console.log('Table counts in Neon:', JSON.stringify(res.tableCounts, null, 2));
      console.log('Failed records:', res.failed.length);
      return closeDatabasePool();
    })
    .catch(async (err) => {
      console.error('JSON migration failed:', (err as Error).message);
      await closeDatabasePool();
      process.exit(1);
    });
}
