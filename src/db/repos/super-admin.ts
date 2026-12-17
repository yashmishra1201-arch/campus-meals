import { and, desc, eq, ne } from 'drizzle-orm';
import { getDb } from '../client.js';
import {
  auditLogs,
  campusMenuItems,
  mcpActivityLogs,
  mcpShortlisted,
  mcpSyncedMenus,
  partnerApplications,
  systemSettings,
  users,
} from '../schema.js';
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
};
