import crypto from 'node:crypto';
import { and, eq, gt, or } from 'drizzle-orm';
import { getDb } from '../client.js';
import { auditLogs, sessions, users } from '../schema.js';

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export const authRepository = {
  async findUserByIdentifier(identifier: string) {
    const clean = identifier.trim().toLowerCase();
    const db = getDb();
    const rows = await db
      .select()
      .from(users)
      .where(or(eq(users.username, clean), eq(users.email, clean)))
      .limit(1);
    if (rows[0]) return rows[0];
    // Case-insensitive fallback
    const all = await db.select().from(users);
    return all.find((u) => u.username.toLowerCase() === clean || u.email.toLowerCase() === clean) || null;
  },

  async findUserById(id: string) {
    const db = getDb();
    const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return u || null;
  },

  async ensureSuperAdminSeeded() {
    const db = getDb();
    const existing = await db.select().from(users).where(eq(users.role, 'super_admin')).limit(1);
    if (existing[0]) return existing[0];

    const username = process.env.SUPER_ADMIN_USERNAME?.trim();
    const pass = process.env.SUPER_ADMIN_PASSWORD;
    const hash = process.env.SUPER_ADMIN_PASSWORD_HASH?.trim();
    if (!username || (!pass && !hash)) return null;

    const [created] = await db
      .insert(users)
      .values({
        id: 'SA-001',
        username,
        email: `${username}@superadmin.campusmeals.local`,
        name: 'Super Admin',
        role: 'super_admin',
        status: 'active',
        passwordHash: hash || hashPasswordScrypt(pass!),
      })
      .onConflictDoNothing()
      .returning();
    return created || null;
  },

  /**
   * Explicitly synchronizes the Super Admin record with configured credentials.
   * Intended for administrative CLI/sync use only — never called automatically on startup.
   */
  async syncSuperAdminFromEnv(): Promise<{ status: 'created' | 'updated' | 'unchanged' | 'unconfigured'; username?: string }> {
    const username = process.env.SUPER_ADMIN_USERNAME?.trim();
    const pass = process.env.SUPER_ADMIN_PASSWORD;
    const envHash = process.env.SUPER_ADMIN_PASSWORD_HASH?.trim();
    if (!username || (!pass && !envHash)) {
      return { status: 'unconfigured' };
    }

    const db = getDb();
    const existing = await db.select().from(users).where(eq(users.role, 'super_admin')).limit(1);
    const nextHash = envHash || hashPasswordScrypt(pass!);

    if (!existing[0]) {
      await db.insert(users).values({
        id: 'SA-001',
        username,
        email: `${username}@superadmin.campusmeals.local`,
        name: 'Super Admin',
        role: 'super_admin',
        status: 'active',
        passwordHash: nextHash,
      });
      return { status: 'created', username };
    }

    const current = existing[0];
    const sameUsername = current.username === username;
    const samePassword = pass ? verifyPasswordScrypt(pass, current.passwordHash) : current.passwordHash === envHash;
    if (sameUsername && samePassword && current.status === 'active') {
      return { status: 'unchanged', username };
    }

    await db
      .update(users)
      .set({
        username,
        email: `${username}@superadmin.campusmeals.local`,
        passwordHash: nextHash,
        status: 'active',
        updatedAt: new Date(),
      })
      .where(eq(users.id, current.id));

    // Invalidate existing Super Admin sessions after credential synchronization
    await db.delete(sessions).where(eq(sessions.userId, current.id));
    return { status: 'updated', username };
  },

  async createSession(params: { userId: string; role: string; ip: string; ttlMs: number }) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const db = getDb();
    await db.insert(sessions).values({
      tokenHash,
      userId: params.userId,
      role: params.role,
      ip: params.ip,
      expiresAt: new Date(Date.now() + params.ttlMs),
    });
    await db.update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, params.userId));
    return rawToken;
  },

  async getSessionUser(rawToken: string, expectedRole?: 'super_admin') {
    if (!rawToken) return null;
    const tokenHash = sha256Hex(rawToken);
    const db = getDb();
    const now = new Date();
    const rows = await db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    const row = rows[0];
    if (!row || row.user.status !== 'active') return null;
    if (expectedRole && row.user.role !== expectedRole) return null;
    if (!expectedRole && row.user.role === 'super_admin') return null;
    return row;
  },

  async deleteSession(rawToken: string) {
    if (!rawToken) return null;
    const tokenHash = sha256Hex(rawToken);
    const db = getDb();
    const [deleted] = await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).returning();
    return deleted || null;
  },

  async createPortalUser(params: {
    id: string;
    username: string;
    email: string;
    name: string;
    role: 'student' | 'rider' | 'restaurant';
    password: string;
    restaurantId?: string;
    campusZone?: string;
  }) {
    const db = getDb();
    const [created] = await db
      .insert(users)
      .values({
        id: params.id,
        username: params.username,
        email: params.email.toLowerCase(),
        name: params.name,
        role: params.role,
        status: 'active',
        passwordHash: hashPasswordScrypt(params.password),
        restaurantId: params.restaurantId ?? null,
        campusZone: params.campusZone ?? null,
      })
      .returning();
    return created;
  },

  async updateUserPassword(userId: string, newPassword: string) {
    const db = getDb();
    await db
      .update(users)
      .set({ passwordHash: hashPasswordScrypt(newPassword), updatedAt: new Date() })
      .where(eq(users.id, userId));
  },

  async appendAuditLog(entry: { actor: string; action: string; outcome: string; ip: string; detail: string }) {
    const db = getDb();
    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      actor: entry.actor,
      action: entry.action,
      outcome: entry.outcome,
      ip: entry.ip,
      detail: entry.detail,
    });
  },
};
