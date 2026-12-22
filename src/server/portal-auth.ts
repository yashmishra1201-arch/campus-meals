import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildRateLimitKey, isRateLimited, recordFailedAttempt, resetRateLimit } from './rate-limit.js';
import { getClientIp, parseCookies } from './super-admin.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const PORTAL_USERS_PATH = path.join(DATA_DIR, 'portal-users.json');
const PORTAL_SESSIONS_PATH = path.join(DATA_DIR, 'portal-sessions.json');
const PORTAL_AUDIT_PATH = path.join(DATA_DIR, 'portal-audit.json');

export const PORTAL_COOKIE_NAME = 'cmk_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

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

function savePortalUsers(users: PortalUserRecord[]): void {
  ensureDir();
  fs.writeFileSync(PORTAL_USERS_PATH, JSON.stringify(users, null, 2), 'utf8');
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
      id: 'STU-102',
      username: 'diya',
      email: 'diya.nair@campus.edu',
      name: 'Diya Nair',
      role: 'student',
      status: 'active',
      campusZone: 'Saraswati Hostel',
      passwordHash: hashPassword(studentPass),
      createdAt: now,
    },
    {
      id: 'STU-103',
      username: 'kabir',
      email: 'kabir.rao@campus.edu',
      name: 'Kabir Rao',
      role: 'student',
      status: 'active',
      campusZone: 'Yamuna Gate',
      passwordHash: hashPassword(studentPass),
      createdAt: now,
    },
    {
      id: 'STU-104',
      username: 'ananya',
      email: 'ananya.sharma@campus.edu',
      name: 'Ananya Sharma',
      role: 'student',
      status: 'active',
      campusZone: 'Tagore Court',
      passwordHash: hashPassword(studentPass),
      createdAt: now,
    },
    {
      id: 'STU-105',
      username: 'rohan',
      email: 'rohan.verma@campus.edu',
      name: 'Rohan Verma',
      role: 'student',
      status: 'active',
      campusZone: 'North Gate',
      passwordHash: hashPassword(studentPass),
      createdAt: now,
    },
    {
      id: 'STU-106',
      username: 'meera',
      email: 'meera.iyer@campus.edu',
      name: 'Meera Iyer',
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

export function updatePortalUserCampusZone(userId: string, campusZone: string): void {
  const users = loadPortalUsers();
  const target = users.find((u) => u.id === userId);
  if (!target) return;
  target.campusZone = campusZone;
  fs.writeFileSync(PORTAL_USERS_PATH, JSON.stringify(users, null, 2), 'utf8');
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
  const cleanId = identifier.trim().toLowerCase();
  const rateKey = buildRateLimitKey('portal', cleanId, ip);
  const rateStatus = isRateLimited(rateKey, { now });
  if (rateStatus.limited) {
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
  const user = users.find(
    (u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId
  );

  if (!user || !verifyPassword(password, user.passwordHash)) {
    recordFailedAttempt(rateKey, { now });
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

  resetRateLimit(
    rateKey,
    buildRateLimitKey('portal', user.username, ip),
    buildRateLimitKey('portal', user.email, ip)
  );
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

export interface DemoAccountEntry {
  id: string;
  role: PortalRole;
  name: string;
  username: string;
  label: string;
  identifier: string;
  password: string;
  campusZone?: string;
  description: string;
}

export function getDemoAccountsConfig(): {
  enabled: boolean;
  accounts: DemoAccountEntry[];
} {
  const explicit = process.env.ENABLE_DEMO_ACCOUNTS?.trim().toLowerCase();
  const enabled = explicit === 'false' ? false : process.env.NODE_ENV !== 'production' || explicit === 'true' || Boolean(process.env.VERCEL);
  if (!enabled) {
    return { enabled: false, accounts: [] };
  }
  const studentPass = process.env.DEMO_STUDENT_PASSWORD || 'Student@123';
  const riderPass = process.env.DEMO_RIDER_PASSWORD || 'Rider@123';
  const restaurantPass = process.env.DEMO_RESTAURANT_PASSWORD || 'Kitchen@123';
  const adminPass = process.env.DEMO_ADMIN_PASSWORD || 'Admin@123';

  return {
    enabled: true,
    accounts: [
      {
        id: 'STU-101',
        role: 'student',
        name: 'Aarav Mehta',
        username: 'student',
        label: 'Aarav Mehta (STU-101)',
        identifier: 'student',
        password: studentPass,
        campusZone: 'Ganga Block A',
        description: 'Monthly Campus Pass · Ganga Block A',
      },
      {
        id: 'STU-102',
        role: 'student',
        name: 'Diya Nair',
        username: 'diya',
        label: 'Diya Nair (STU-102)',
        identifier: 'diya',
        password: studentPass,
        campusZone: 'Saraswati Hostel',
        description: '15-Day Campus Pass · Saraswati Hostel',
      },
      {
        id: 'STU-103',
        role: 'student',
        name: 'Kabir Rao',
        username: 'kabir',
        label: 'Kabir Rao (STU-103)',
        identifier: 'kabir',
        password: studentPass,
        campusZone: 'Yamuna Gate',
        description: '5-Night Weekday Pass · Yamuna Gate',
      },
      {
        id: 'STU-104',
        role: 'student',
        name: 'Ananya Sharma',
        username: 'ananya',
        label: 'Ananya Sharma (STU-104)',
        identifier: 'ananya',
        password: studentPass,
        campusZone: 'Tagore Court',
        description: 'Monthly Campus Pass · Tagore Court',
      },
      {
        id: 'STU-105',
        role: 'student',
        name: 'Rohan Verma',
        username: 'rohan',
        label: 'Rohan Verma (STU-105)',
        identifier: 'rohan',
        password: studentPass,
        campusZone: 'North Gate',
        description: '15-Day Campus Pass · North Gate',
      },
      {
        id: 'STU-106',
        role: 'student',
        name: 'Meera Iyer',
        username: 'meera',
        label: 'Meera Iyer (STU-106)',
        identifier: 'meera',
        password: studentPass,
        campusZone: 'Ganga Block A',
        description: 'Single-Night Trial · Ganga Block A',
      },
      {
        id: 'RID-201',
        role: 'rider',
        name: 'Imran Khan',
        username: 'rider',
        label: 'Rider Demo Account',
        identifier: 'rider',
        password: riderPass,
        campusZone: 'North Loop',
        description: 'Campus batch route & backend QR handover scanner',
      },
      {
        id: 'KIT-301',
        role: 'restaurant',
        name: 'Lakshmi R. (Kitchen 01)',
        username: 'restaurant',
        label: 'Restaurant Demo Account',
        identifier: 'restaurant',
        password: restaurantPass,
        campusZone: 'Central Partner Kitchen 01',
        description: 'Consolidated prep counts, packing & dispatch',
      },
      {
        id: 'ADM-401',
        role: 'admin',
        name: 'Naina S.',
        username: 'admin',
        label: 'Operations Admin Demo Account',
        identifier: 'admin',
        password: adminPass,
        campusZone: 'Campus Control',
        description: 'Campus operations, pickup points & Swiggy MCP',
      },
    ],
  };
}

export const DEMO_ACCOUNT_IDS = new Set([
  'STU-101',
  'STU-102',
  'STU-103',
  'RID-201',
  'RID-202',
  'KIT-301',
  'KIT-302',
  'ADM-401',
]);

export function isDemoPortalUser(userId: string): boolean {
  return DEMO_ACCOUNT_IDS.has(userId) || userId.startsWith('DEMO-');
}

export function attemptPortalDemoLogin(
  role: PortalRole,
  req: http.IncomingMessage
): {
  ok: boolean;
  status: number;
  error?: string;
  cookie?: string;
  user?: Omit<PortalUserRecord, 'passwordHash'>;
  isDemo?: boolean;
} {
  const cfg = getDemoAccountsConfig();
  if (!cfg.enabled) {
    return { ok: false, status: 403, error: 'Demo login is disabled in this environment.' };
  }
  if (!['student', 'restaurant', 'rider', 'admin'].includes(role)) {
    return { ok: false, status: 400, error: 'Invalid portal role for demo login.' };
  }

  const users = loadPortalUsers();
  const user =
    users.find((u) => u.role === role && u.status === 'active' && isDemoPortalUser(u.id)) ||
    users.find((u) => u.role === role && u.status === 'active');

  if (!user) {
    return { ok: false, status: 404, error: `No active demo account available for "${role}".` };
  }

  const ip = getClientIp(req);
  const now = Date.now();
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
    action: 'PORTAL_DEMO_LOGIN_SUCCESS',
    outcome: 'success',
    ip,
    detail: `1-click demo sign-in to ${user.role} portal.`,
  });

  const { passwordHash: _omit, ...safeUser } = user;
  return {
    ok: true,
    status: 200,
    cookie: buildPortalCookie(rawToken, req, Math.floor(SESSION_TTL_MS / 1000)),
    user: safeUser,
    isDemo: true,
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

export type SelfRegisterRole = 'student' | 'rider' | 'restaurant';

const recoveryTokens = new Map<string, { userId: string; codeHash: string; expiresAt: number }>();

export function registerPortalUser(
  params: {
    role: SelfRegisterRole;
    name: string;
    email: string;
    password: string;
    campusZone?: string;
    restaurantName?: string;
  },
  req: http.IncomingMessage
): {
  ok: boolean;
  status: number;
  error?: string;
  cookie?: string;
  user?: Omit<PortalUserRecord, 'passwordHash'>;
} {
  const ip = getClientIp(req);
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  const password = params.password;
  const role = params.role;

  if (!['student', 'rider', 'restaurant'].includes(role)) {
    return { ok: false, status: 400, error: 'Registration is only available for Student, Restaurant, or Rider portals.' };
  }
  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Please enter your full name (at least 2 characters).' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }
  if (password.length < 8) {
    return { ok: false, status: 400, error: 'Password must be at least 8 characters long.' };
  }

  const users = loadPortalUsers();
  if (users.some((u) => u.email.toLowerCase() === email)) {
    return { ok: false, status: 409, error: 'An account with this email already exists. Please sign in instead.' };
  }

  const baseUsername = email.split('@')[0].replace(/[^a-z0-9._-]/g, '') || role;
  let username = baseUsername;
  let suffix = 1;
  while (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    username = `${baseUsername}${suffix++}`;
  }

  const prefix = role === 'student' ? 'STU' : role === 'rider' ? 'RID' : 'KIT';
  const id = `${prefix}-${crypto.randomInt(1000, 9999)}${Date.now().toString().slice(-3)}`;
  const now = new Date().toISOString();
  const displayName =
    role === 'restaurant' && params.restaurantName?.trim()
      ? `${name} (${params.restaurantName.trim()})`
      : name;

  const newUser: PortalUserRecord = {
    id,
    username,
    email,
    name: displayName,
    role,
    status: 'active',
    passwordHash: hashPassword(password),
    restaurantId: role === 'restaurant' ? `REST-${crypto.randomInt(10, 99)}` : undefined,
    campusZone: params.campusZone?.trim() || (role === 'student' ? 'Ganga Block A' : role === 'rider' ? 'North Loop' : 'Campus Partner Kitchen'),
    createdAt: now,
  };

  users.push(newUser);
  savePortalUsers(users);

  const rawToken = crypto.randomBytes(32).toString('hex');
  const sessions = loadSessions();
  sessions.push({
    tokenHash: hashToken(rawToken),
    userId: newUser.id,
    role: newUser.role,
    createdAt: now,
    expiresAt: Date.now() + SESSION_TTL_MS,
    ip,
  });
  saveSessions(sessions);

  appendPortalAudit({
    actor: newUser.email,
    role: newUser.role,
    action: 'PORTAL_REGISTER_SUCCESS',
    outcome: 'success',
    ip,
    detail: `Registered new ${newUser.role} account.`,
  });

  const { passwordHash: _omit, ...safeUser } = newUser;
  return {
    ok: true,
    status: 201,
    cookie: buildPortalCookie(rawToken, req, Math.floor(SESSION_TTL_MS / 1000)),
    user: safeUser,
  };
}

export function requestPortalPasswordRecovery(
  identifier: string,
  expectedRole: PortalRole | undefined,
  req: http.IncomingMessage
): { ok: boolean; status: number; message: string; demoCode?: string } {
  const ip = getClientIp(req);
  const cleanId = identifier.trim().toLowerCase();
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Enter your email or username.' };
  }

  const users = loadPortalUsers();
  const user = users.find((u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId);
  if (!user || (expectedRole && user.role !== expectedRole)) {
    appendPortalAudit({
      actor: cleanId,
      role: expectedRole || 'unknown',
      action: 'PORTAL_PASSWORD_RECOVERY_REQUEST',
      outcome: 'failure',
      ip,
      detail: 'Recovery requested for unknown or mismatched-role account.',
    });
    return {
      ok: true,
      status: 200,
      message: 'If a matching portal account exists, a 6-digit recovery code has been issued.',
    };
  }

  const code = String(crypto.randomInt(100000, 999999));
  recoveryTokens.set(user.id, {
    userId: user.id,
    codeHash: hashToken(code),
    expiresAt: Date.now() + 15 * 60 * 1000,
  });

  appendPortalAudit({
    actor: user.email,
    role: user.role,
    action: 'PORTAL_PASSWORD_RECOVERY_REQUEST',
    outcome: 'success',
    ip,
    detail: 'Issued 15-minute recovery code.',
  });

  const explicit = process.env.ENABLE_DEMO_ACCOUNTS?.trim().toLowerCase();
  const showDemoCode = explicit === 'false' ? false : process.env.NODE_ENV !== 'production' || explicit === 'true' || Boolean(process.env.VERCEL);
  return {
    ok: true,
    status: 200,
    message: 'Recovery code issued. Enter the 6-digit code and your new password below.',
    ...(showDemoCode ? { demoCode: code } : {}),
  };
}

export function resetPortalPasswordWithCode(
  params: { identifier: string; code: string; newPassword: string; expectedRole?: PortalRole },
  req: http.IncomingMessage
): { ok: boolean; status: number; error?: string; message?: string } {
  const ip = getClientIp(req);
  const cleanId = params.identifier.trim().toLowerCase();
  if (!cleanId || !params.code.trim()) {
    return { ok: false, status: 400, error: 'Email/username and recovery code are required.' };
  }
  if (params.newPassword.length < 8) {
    return { ok: false, status: 400, error: 'New password must be at least 8 characters long.' };
  }

  const users = loadPortalUsers();
  const user = users.find((u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId);
  if (!user || (params.expectedRole && user.role !== params.expectedRole)) {
    return { ok: false, status: 400, error: 'Invalid recovery code or account.' };
  }

  const entry = recoveryTokens.get(user.id);
  if (!entry || entry.expiresAt < Date.now() || entry.codeHash !== hashToken(params.code.trim())) {
    return { ok: false, status: 400, error: 'Invalid or expired recovery code.' };
  }

  user.passwordHash = hashPassword(params.newPassword);
  savePortalUsers(users);
  recoveryTokens.delete(user.id);

  appendPortalAudit({
    actor: user.email,
    role: user.role,
    action: 'PORTAL_PASSWORD_RESET',
    outcome: 'success',
    ip,
    detail: 'Password updated via recovery code.',
  });

  return { ok: true, status: 200, message: 'Password updated successfully. You can now sign in.' };
}
