import { and, desc, eq, gt, lt } from 'drizzle-orm';
import { getDb } from '../client.js';
import {
  mcpActivityLogs,
  mcpOauthClients,
  mcpOauthStates,
  mcpSearchHistory,
  mcpShortlisted,
  mcpSyncedMenus,
  mcpTokens,
  partnerApplications,
  restaurants,
} from '../schema.js';
import type {
  McpActivityLog,
  OAuthClientRegistration,
  OAuthTokenBundle,
  OnboardingStatus,
  PartnerMenuSyncRecord,
} from '../../server/types.js';

export const mcpRepository = {
  async getCampusState() {
    const db = getDb();
    const [shortlisted, searchHistory, partners, synced, logs] = await Promise.all([
      db.select().from(mcpShortlisted).orderBy(desc(mcpShortlisted.shortlistedAt)),
      db.select().from(mcpSearchHistory).orderBy(desc(mcpSearchHistory.timestamp)).limit(25),
      db.select().from(partnerApplications).orderBy(desc(partnerApplications.createdAt)),
      db.select().from(mcpSyncedMenus),
      db.select().from(mcpActivityLogs).orderBy(desc(mcpActivityLogs.timestamp)).limit(200),
    ]);

    const syncedMenus: Record<string, PartnerMenuSyncRecord> = {};
    for (const s of synced) {
      syncedMenus[s.partnerId] = {
        partnerId: s.partnerId,
        swiggyRestaurantId: s.swiggyRestaurantId,
        lastSyncedAt: s.lastSyncedAt?.toISOString(),
        lastPublishedAt: s.lastPublishedAt?.toISOString(),
        syncHistory: s.syncHistory as unknown as PartnerMenuSyncRecord['syncHistory'],
        importedItems: s.importedItems as unknown as PartnerMenuSyncRecord['importedItems'],
        publishedItems: s.publishedItems as unknown as PartnerMenuSyncRecord['publishedItems'],
      };
    }

    return {
      shortlisted,
      searchHistory,
      partners,
      syncedMenus,
      activityLogs: logs,
    };
  },

  async shortlistRestaurant(input: {
    swiggyRestaurantId: string;
    name: string;
    cuisines: string[];
    area?: string;
    rating?: string;
    sla?: string;
    costForTwo?: string;
  }) {
    const db = getDb();
    await db
      .insert(mcpShortlisted)
      .values({
        swiggyRestaurantId: input.swiggyRestaurantId,
        name: input.name,
        cuisines: input.cuisines,
        area: input.area ?? null,
        rating: input.rating ?? null,
        sla: input.sla ?? null,
        costForTwo: input.costForTwo ?? null,
      })
      .onConflictDoNothing();
    return db.select().from(mcpShortlisted).orderBy(desc(mcpShortlisted.shortlistedAt));
  },

  async removeShortlist(swiggyRestaurantId: string) {
    const db = getDb();
    await db.delete(mcpShortlisted).where(eq(mcpShortlisted.swiggyRestaurantId, swiggyRestaurantId));
    return db.select().from(mcpShortlisted).orderBy(desc(mcpShortlisted.shortlistedAt));
  },

  async appendSearchHistory(entry: {
    id: string;
    query: string;
    cuisine?: string;
    location?: string;
    addressId?: string;
    resultCount: number;
    success: boolean;
  }) {
    const db = getDb();
    await db.insert(mcpSearchHistory).values({
      ...entry,
      cuisine: entry.cuisine ?? null,
      location: entry.location ?? null,
      addressId: entry.addressId ?? null,
    });
  },

  async appendActivityLog(entry: McpActivityLog) {
    const db = getDb();
    await db.insert(mcpActivityLogs).values({
      id: entry.id,
      toolName: entry.toolName,
      timestamp: new Date(entry.timestamp),
      success: entry.success,
      durationMs: entry.durationMs,
      requestSummary: entry.requestSummary,
      responseSummary: entry.responseSummary,
      errorDetails: entry.errorDetails ?? null,
      httpStatus: entry.httpStatus ?? null,
    });
  },

  async listActivityLogs() {
    const db = getDb();
    return db.select().from(mcpActivityLogs).orderBy(desc(mcpActivityLogs.timestamp)).limit(200);
  },

  async createOrGetPartner(input: {
    swiggyRestaurantId: string;
    restaurantName: string;
    cuisines: string[];
    area?: string;
    status: OnboardingStatus;
    contact: Record<string, unknown>;
    operatingSlots: Record<string, unknown>;
    kitchenDispatch: Record<string, unknown>;
  }) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(partnerApplications)
      .where(eq(partnerApplications.swiggyRestaurantId, input.swiggyRestaurantId))
      .limit(1);
    if (existing) {
      const partners = await db.select().from(partnerApplications).orderBy(desc(partnerApplications.createdAt));
      return { partner: existing, partners, created: false };
    }

    const all = await db.select().from(partnerApplications);
    const partnerId = `CMK-P-${String(all.length + 1).padStart(3, '0')}`;
    const [partner] = await db
      .insert(partnerApplications)
      .values({
        partnerId,
        swiggyRestaurantId: input.swiggyRestaurantId,
        restaurantName: input.restaurantName,
        cuisines: input.cuisines,
        area: input.area ?? null,
        status: input.status,
        contact: input.contact,
        operatingSlots: input.operatingSlots,
        kitchenDispatch: input.kitchenDispatch,
      })
      .returning();

    await db
      .insert(restaurants)
      .values({
        id: partnerId,
        swiggyRestaurantId: input.swiggyRestaurantId,
        name: input.restaurantName,
        cuisines: input.cuisines,
        area: input.area ?? null,
        status: input.status === 'Approved' ? 'active' : 'pending',
      })
      .onConflictDoNothing();

    const partners = await db.select().from(partnerApplications).orderBy(desc(partnerApplications.createdAt));
    return { partner, partners, created: true };
  },

  async updatePartner(partnerId: string, patch: Record<string, unknown>) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(partnerApplications)
      .where(eq(partnerApplications.partnerId, partnerId))
      .limit(1);
    if (!existing) return null;

    const nextStatus = typeof patch.status === 'string' ? patch.status : existing.status;
    const [updated] = await db
      .update(partnerApplications)
      .set({
        status: nextStatus,
        contact: patch.contact ? { ...existing.contact, ...(patch.contact as Record<string, unknown>) } : existing.contact,
        operatingSlots: patch.operatingSlots
          ? { ...existing.operatingSlots, ...(patch.operatingSlots as Record<string, unknown>) }
          : existing.operatingSlots,
        kitchenDispatch: patch.kitchenDispatch
          ? { ...existing.kitchenDispatch, ...(patch.kitchenDispatch as Record<string, unknown>) }
          : existing.kitchenDispatch,
        reviewNotes: typeof patch.reviewNotes === 'string' ? patch.reviewNotes : existing.reviewNotes,
        rejectedReason: typeof patch.rejectedReason === 'string' ? patch.rejectedReason : existing.rejectedReason,
        updatedAt: new Date(),
        ...(nextStatus === 'Approved' ? { approvedAt: new Date() } : {}),
      })
      .where(eq(partnerApplications.partnerId, partnerId))
      .returning();

    if (nextStatus === 'Approved') {
      await db.update(restaurants).set({ status: 'active' }).where(eq(restaurants.id, partnerId));
    }

    const partners = await db.select().from(partnerApplications).orderBy(desc(partnerApplications.createdAt));
    return { partner: updated, partners };
  },

  async getSyncedMenu(partnerId: string): Promise<PartnerMenuSyncRecord | null> {
    const db = getDb();
    const [row] = await db.select().from(mcpSyncedMenus).where(eq(mcpSyncedMenus.partnerId, partnerId)).limit(1);
    if (!row) return null;
    return {
      partnerId: row.partnerId,
      swiggyRestaurantId: row.swiggyRestaurantId,
      lastSyncedAt: row.lastSyncedAt?.toISOString(),
      lastPublishedAt: row.lastPublishedAt?.toISOString(),
      syncHistory: row.syncHistory as unknown as PartnerMenuSyncRecord['syncHistory'],
      importedItems: row.importedItems as unknown as PartnerMenuSyncRecord['importedItems'],
      publishedItems: row.publishedItems as unknown as PartnerMenuSyncRecord['publishedItems'],
    };
  },

  async saveSyncedMenu(rec: PartnerMenuSyncRecord) {
    const db = getDb();
    await db
      .insert(mcpSyncedMenus)
      .values({
        partnerId: rec.partnerId,
        swiggyRestaurantId: rec.swiggyRestaurantId,
        lastSyncedAt: rec.lastSyncedAt ? new Date(rec.lastSyncedAt) : null,
        lastPublishedAt: rec.lastPublishedAt ? new Date(rec.lastPublishedAt) : null,
        syncHistory: rec.syncHistory as unknown as Array<Record<string, unknown>>,
        importedItems: rec.importedItems as unknown as Array<Record<string, unknown>>,
        publishedItems: rec.publishedItems as unknown as Array<Record<string, unknown>>,
      })
      .onConflictDoUpdate({
        target: mcpSyncedMenus.partnerId,
        set: {
          lastSyncedAt: rec.lastSyncedAt ? new Date(rec.lastSyncedAt) : null,
          lastPublishedAt: rec.lastPublishedAt ? new Date(rec.lastPublishedAt) : null,
          syncHistory: rec.syncHistory as unknown as Array<Record<string, unknown>>,
          importedItems: rec.importedItems as unknown as Array<Record<string, unknown>>,
          publishedItems: rec.publishedItems as unknown as Array<Record<string, unknown>>,
        },
      });
  },

  async saveTokens(bundle: OAuthTokenBundle) {
    const db = getDb();
    await db
      .insert(mcpTokens)
      .values({
        id: 'default',
        accessToken: bundle.accessToken,
        refreshToken: bundle.refreshToken ?? null,
        tokenType: bundle.tokenType,
        expiresAt: bundle.expiresAt ? new Date(bundle.expiresAt) : null,
        scope: bundle.scope ?? null,
        obtainedAt: new Date(bundle.obtainedAt),
        authMode: bundle.authMode,
      })
      .onConflictDoUpdate({
        target: mcpTokens.id,
        set: {
          accessToken: bundle.accessToken,
          refreshToken: bundle.refreshToken ?? null,
          expiresAt: bundle.expiresAt ? new Date(bundle.expiresAt) : null,
          scope: bundle.scope ?? null,
          obtainedAt: new Date(bundle.obtainedAt),
          authMode: bundle.authMode,
        },
      });
  },

  async loadTokens(): Promise<OAuthTokenBundle | null> {
    const db = getDb();
    const [row] = await db.select().from(mcpTokens).where(eq(mcpTokens.id, 'default')).limit(1);
    if (!row) return null;
    return {
      accessToken: row.accessToken,
      refreshToken: row.refreshToken ?? undefined,
      tokenType: row.tokenType,
      expiresAt: row.expiresAt?.getTime(),
      scope: row.scope ?? undefined,
      obtainedAt: row.obtainedAt.toISOString(),
      authMode: row.authMode as OAuthTokenBundle['authMode'],
    };
  },

  async clearTokens() {
    const db = getDb();
    await db.delete(mcpTokens).where(eq(mcpTokens.id, 'default'));
  },

  async saveOauthClient(reg: OAuthClientRegistration) {
    const db = getDb();
    await db
      .insert(mcpOauthClients)
      .values({
        redirectUri: reg.redirectUri,
        clientId: reg.clientId,
        clientSecret: reg.clientSecret ?? null,
        registeredAt: new Date(reg.registeredAt),
      })
      .onConflictDoUpdate({
        target: mcpOauthClients.redirectUri,
        set: { clientId: reg.clientId, clientSecret: reg.clientSecret ?? null },
      });
  },

  async loadOauthClient(redirectUri: string): Promise<OAuthClientRegistration | null> {
    const db = getDb();
    const [row] = await db.select().from(mcpOauthClients).where(eq(mcpOauthClients.redirectUri, redirectUri)).limit(1);
    if (!row) return null;
    return {
      clientId: row.clientId,
      clientSecret: row.clientSecret ?? undefined,
      redirectUri: row.redirectUri,
      registeredAt: row.registeredAt.toISOString(),
    };
  },

  async saveOauthState(entry: { state: string; codeVerifier: string; redirectUri: string; expiresAt: Date }) {
    const db = getDb();
    const now = new Date();
    await db.delete(mcpOauthStates).where(lt(mcpOauthStates.expiresAt, now));
    await db
      .insert(mcpOauthStates)
      .values({
        state: entry.state,
        codeVerifier: entry.codeVerifier,
        redirectUri: entry.redirectUri,
        createdAt: now,
        expiresAt: entry.expiresAt,
      })
      .onConflictDoUpdate({
        target: mcpOauthStates.state,
        set: {
          codeVerifier: entry.codeVerifier,
          redirectUri: entry.redirectUri,
          createdAt: now,
          expiresAt: entry.expiresAt,
        },
      });
  },

  async consumeOauthState(state: string): Promise<{ codeVerifier: string; redirectUri: string } | null> {
    const db = getDb();
    const now = new Date();
    // Atomic single-use consumption; expired rows are ignored and pruned.
    const [deleted] = await db
      .delete(mcpOauthStates)
      .where(and(eq(mcpOauthStates.state, state), gt(mcpOauthStates.expiresAt, now)))
      .returning({
        codeVerifier: mcpOauthStates.codeVerifier,
        redirectUri: mcpOauthStates.redirectUri,
      });
    await db.delete(mcpOauthStates).where(lt(mcpOauthStates.expiresAt, now));
    return deleted ?? null;
  },
};
