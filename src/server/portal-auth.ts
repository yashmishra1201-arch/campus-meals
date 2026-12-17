import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getClientIp, parseCookies } from './super-admin.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const PORTAL_USERS_PATH = path.join(DATA_DIR, 'portal-users.json');
const PORTAL_SESSIONS_PATH = path.join(DATA_DIR, 'portal-sessions.json');
const PORTAL_AUDIT_PATH = path.join(DATA_DIR, 'portal-audit.json');

export const PORTAL_COOKIE_NAME = 'cmk_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

export type PortalRole = 'student' | 'rider' | 'restaurant' | 'admin';

export interface PortalUserRecord {
  id: string;
  username: string;
  email: string;
  name: string;
  role: PortalRole;
  status: 'active' | 'suspended';
  passwordHash: string;
  restaurantId?: string;
  campusZone?: string;
  createdAt: string;
}

export interface PortalSession {
  tokenHash: string;
  userId: string;
  role: PortalRole;
  createdAt: string;
  expiresAt: number;
  ip: string;
}

const failedByIp = new Map<string, { count: number; resetAt: number }>();

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function loadPortalUsers(): PortalUserRecord[] {
  ensureDir();
  if (fs.existsSync(PORTAL_USERS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PORTAL_USERS_PATH, 'utf8')) as PortalUserRecord[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // re-seed below
    }
  }

  const now = new Date().toISOString();
  const studentPass = process.env.DEMO_STUDENT_PASSWORD || 'Student@123';
  const riderPass = process.env.DEMO_RIDER_PASSWORD || 'Rider@123';
  const restaurantPass = process.env.DEMO_RESTAURANT_PASSWORD || 'Kitchen@123';
  const adminPass = process.env.DEMO_ADMIN_PASSWORD || 'Admin@123';

  const seeded: PortalUserRecord[] = [
    {
      id: 'STU-101',
      username: 'student',
      email: 'aarav.m@campus.edu',
      name: 'Aarav Mehta',
      role: 'student',
      status: 'active',
      campusZone: 'Ganga Block A',
      passwordHash: hashPassword(studentPass),
      createdAt: now,
    },
    {
      id: 'RID-201',
      username: 'rider',
      email: 'imran.rider@campusmeals.in',
      name: 'Imran Khan',
      role: 'rider',
      status: 'active',
      campusZone: 'North Loop',
      passwordHash: hashPassword(riderPass),
      createdAt: now,
    },
    {
      id: 'KIT-301',
      username: 'restaurant',
      email: 'lakshmi@kitchen01.in',
      name: 'Lakshmi R. (Kitchen 01)',
      role: 'restaurant',
      status: 'active',
      restaurantId: 'REST-01',
      campusZone: 'Central Partner Kitchen 01',
      passwordHash: hashPassword(restaurantPass),
      createdAt: now,
    },
    {
      id: 'ADM-401',
      username: 'admin',
      email: 'naina.ops@campusmeals.in',
      name: 'Naina S.',
      role: 'admin',
      status: 'active',
      campusZone: 'Campus Control',
      passwordHash: hashPassword(adminPass),
      createdAt: now,
    },
  ];
  fs.writeFileSync(PORTAL_USERS_PATH, JSON.stringify(seeded, null, 2), 'utf8');
  return seeded;
}

function loadSessions(): PortalSession[] {
  ensureDir();
  if (!fs.existsSync(PORTAL_SESSIONS_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(PORTAL_SESSIONS_PATH, 'utf8')) as PortalSession[];
    const now = Date.now();
    return Array.isArray(arr) ? arr.filter((s) => s.expiresAt > now) : [];
  } catch {
    return [];
  }
}

function saveSessions(sessions: PortalSession[]): void {
  ensureDir();
  fs.writeFileSync(PORTAL_SESSIONS_PATH, JSON.stringify(sessions, null, 2), 'utf8');
}

function appendPortalAudit(entry: { actor: string; role: string; action: string; outcome: string; ip: string; detail: string }): void {
  ensureDir();
  let list: Array<Record<string, unknown>> = [];
  if (fs.existsSync(PORTAL_AUDIT_PATH)) {
    try {
      list = JSON.parse(fs.readFileSync(PORTAL_AUDIT_PATH, 'utf8')) as Array<Record<string, unknown>>;
    } catch {
      list = [];
    }
  }
  list.unshift({ timestamp: new Date().toISOString(), ...entry });
  fs.writeFileSync(PORTAL_AUDIT_PATH, JSON.stringify(list.slice(0, 300), null, 2), 'utf8');
}

export function buildPortalCookie(token: string, req: http.IncomingMessage, maxAgeSec: number): string {
  const isProd = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${PORTAL_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

export function getAuthenticatedPortalUser(req: http.IncomingMessage): PortalUserRecord | null {
  const cookies = parseCookies(req);
  const rawToken = cookies[PORTAL_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const sessions = loadSessions();
  const match = sessions.find((s) => s.tokenHash === tokenHash && s.expiresAt > Date.now());
  if (!match) return null;

  const users = loadPortalUsers();
  const user = users.find((u) => u.id === match.userId && u.status === 'active');
  return user || null;
}

export function attemptPortalLogin(
  identifier: string,
  password: string,
  expectedRole: PortalRole | undefined,
  req: http.IncomingMessage
): {
  ok: boolean;
  status: number;
  error?: string;
  cookie?: string;
  user?: Omit<PortalUserRecord, 'passwordHash'>;
} {
  const ip = getClientIp(req);
  const now = Date.now();
  const rate = failedByIp.get(ip);
  if (rate && rate.resetAt > now && rate.count >= MAX_FAILED_ATTEMPTS) {
    appendPortalAudit({
      actor: identifier || 'unknown',
      role: expectedRole || 'unknown',
      action: 'PORTAL_LOGIN_RATE_LIMITED',
      outcome: 'blocked',
      ip,
      detail: 'Exceeded 5 failed login attempts in 15 minutes.',
    });
    return { ok: false, status: 429, error: 'Too many failed login attempts. Try again in 15 minutes.' };
  }

  const users = loadPortalUsers();
  const cleanId = identifier.trim().toLowerCase();
  const user = users.find(
    (u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId
  );

  if (!user || !verifyPassword(password, user.passwordHash)) {
    const current = rate && rate.resetAt > now ? rate : { count: 0, resetAt: now + RATE_WINDOW_MS };
    current.count += 1;
    failedByIp.set(ip, current);
    appendPortalAudit({
      actor: identifier || 'unknown',
      role: expectedRole || 'unknown',
      action: 'PORTAL_LOGIN_FAILED',
      outcome: 'failure',
      ip,
      detail: 'Invalid username/email or password.',
    });
    return { ok: false, status: 401, error: 'Invalid credentials.' };
  }

  if (user.status !== 'active') {
    return { ok: false, status: 403, error: 'Account is suspended. Contact Campus Operations.' };
  }

  if (expectedRole && user.role !== expectedRole) {
    appendPortalAudit({
      actor: user.email,
      role: user.role,
      action: 'PORTAL_ROLE_MISMATCH',
      outcome: 'blocked',
      ip,
      detail: `Attempted ${expectedRole} login with ${user.role} account.`,
    });
    return {
      ok: false,
      status: 403,
      error: `Access denied: this account is registered as "${user.role}", not "${expectedRole}".`,
    };
  }

  failedByIp.delete(ip);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const sessions = loadSessions();
  sessions.push({
    tokenHash: hashToken(rawToken),
    userId: user.id,
    role: user.role,
    createdAt: new Date().toISOString(),
    expiresAt: now + SESSION_TTL_MS,
    ip,
  });
  saveSessions(sessions);

  appendPortalAudit({
    actor: user.email,
    role: user.role,
    action: 'PORTAL_LOGIN_SUCCESS',
    outcome: 'success',
    ip,
    detail: `Signed in to ${user.role} portal.`,
  });

  const { passwordHash: _omit, ...safeUser } = user;
  return {
    ok: true,
    status: 200,
    cookie: buildPortalCookie(rawToken, req, Math.floor(SESSION_TTL_MS / 1000)),
    user: safeUser,
  };
}

export function getDemoAccountsConfig(): {
  enabled: boolean;
  accounts: Array<{ role: PortalRole; label: string; identifier: string; password: string; description: string }>;
} {
  const enabled = process.env.NODE_ENV !== 'production' || process.env.ENABLE_DEMO_ACCOUNTS === 'true';
  if (!enabled) {
    return { enabled: false, accounts: [] };
  }
  return {
    enabled: true,
    accounts: [
      {
        role: 'student',
        label: 'Student Demo Account',
        identifier: 'aarav.m@campus.edu',
        password: process.env.DEMO_STUDENT_PASSWORD || 'Student@123',
        description: 'Subscriptions, 8 PM skip/swap, wallet & QR pass',
      },
      {
        role: 'rider',
        label: 'Rider Demo Account',
        identifier: 'imran.rider@campusmeals.in',
        password: process.env.DEMO_RIDER_PASSWORD || 'Rider@123',
        description: 'Campus batch route & backend QR handover scanner',
      },
      {
        role: 'restaurant',
        label: 'Restaurant Demo Account',
        identifier: 'lakshmi@kitchen01.in',
        password: process.env.DEMO_RESTAURANT_PASSWORD || 'Kitchen@123',
        description: 'Consolidated prep counts, packing & dispatch',
      },
      {
        role: 'admin',
        label: 'Operations Admin Demo Account',
        identifier: 'naina.ops@campusmeals.in',
        password: process.env.DEMO_ADMIN_PASSWORD || 'Admin@123',
        description: 'Campus operations, pickup points & Swiggy MCP',
      },
    ],
  };
}

export function logoutPortalUser(req: http.IncomingMessage): string {
  const cookies = parseCookies(req);
  const rawToken = cookies[PORTAL_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const sessions = loadSessions();
    saveSessions(sessions.filter((s) => s.tokenHash !== tokenHash));
  }
  return buildPortalCookie('', req, 0);
}
