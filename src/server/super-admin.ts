import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildRateLimitKey, isRateLimited, recordFailedAttempt, resetRateLimit } from './rate-limit.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SA_ACCOUNT_PATH = path.join(DATA_DIR, 'super-admin.json');
const SA_SESSIONS_PATH = path.join(DATA_DIR, 'super-admin-sessions.json');
const SA_AUDIT_PATH = path.join(DATA_DIR, 'super-admin-audit.json');
const SA_ENTERPRISE_PATH = path.join(DATA_DIR, 'super-admin-enterprise.json');

export const SA_COOKIE_NAME = 'cmk_sa_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export interface SuperAdminAccount {
  username: string;
  passwordHash: string; // scrypt$<salt>$<hex>
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface SuperAdminSession {
  tokenHash: string;
  username: string;
  role: 'super_admin';
  createdAt: string;
  expiresAt: number;
  ip: string;
  isDemo?: boolean;
}

export interface SecurityAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  outcome: 'success' | 'failure' | 'blocked';
  ip: string;
  detail: string;
}

export type ManagedUserRole = 'student' | 'rider' | 'restaurant' | 'admin';

export interface ManagedUserAccount {
  id: string;
  name: string;
  email: string;
  role: ManagedUserRole;
  status: 'active' | 'suspended';
  campusZone: string;
  lastActiveAt: string;
}

export interface SystemSettings {
  campusName: string;
  cutoffTime: string;
  maxBatchCapacity: number;
  maintenanceMode: boolean;
  requirePartnerApprovalBeforeSync: boolean;
  updatedAt: string;
}

interface EnterpriseStore {
  users: ManagedUserAccount[];
  settings: SystemSettings;
}

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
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

export function getClientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

export function loadOrBootstrapSuperAdmin(): SuperAdminAccount | null {
  ensureDir();
  if (fs.existsSync(SA_ACCOUNT_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(SA_ACCOUNT_PATH, 'utf8')) as SuperAdminAccount;
      if (raw.username && raw.passwordHash) return raw;
    } catch {
      return null;
    }
  }

  const envUser = process.env.SUPER_ADMIN_USERNAME?.trim();
  const envPass = process.env.SUPER_ADMIN_PASSWORD;
  const envHash = process.env.SUPER_ADMIN_PASSWORD_HASH?.trim();

  if (!envUser || (!envPass && !envHash)) {
    return null;
  }

  const now = new Date().toISOString();
  const account: SuperAdminAccount = {
    username: envUser,
    passwordHash: envHash || hashPassword(envPass!),
    createdAt: now,
    updatedAt: now,
  };
  fs.writeFileSync(SA_ACCOUNT_PATH, JSON.stringify(account, null, 2), 'utf8');
  return account;
}

function saveSuperAdminAccount(acc: SuperAdminAccount): void {
  ensureDir();
  fs.writeFileSync(SA_ACCOUNT_PATH, JSON.stringify(acc, null, 2), 'utf8');
}

export function isSuperAdminIdentifier(identifier: string): boolean {
  const clean = identifier.trim();
  if (!clean) return false;
  const account = loadOrBootstrapSuperAdmin();
  return Boolean(account && clean === account.username);
}

/**
 * Explicitly synchronizes `.data/super-admin.json` with configured env credentials.
 * Intended for administrative CLI/sync use only — never called automatically on startup.
 */
export function syncSuperAdminFromEnv(): {
  status: 'created' | 'updated' | 'unchanged' | 'unconfigured';
  username?: string;
} {
  ensureDir();
  const envUser = process.env.SUPER_ADMIN_USERNAME?.trim();
  const envPass = process.env.SUPER_ADMIN_PASSWORD;
  const envHash = process.env.SUPER_ADMIN_PASSWORD_HASH?.trim();
  if (!envUser || (!envPass && !envHash)) {
    return { status: 'unconfigured' };
  }

  let existing: SuperAdminAccount | null = null;
  if (fs.existsSync(SA_ACCOUNT_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(SA_ACCOUNT_PATH, 'utf8')) as SuperAdminAccount;
      if (raw.username && raw.passwordHash) existing = raw;
    } catch {
      existing = null;
    }
  }

  if (existing) {
    const sameUser = existing.username === envUser;
    const samePass = envPass ? verifyPassword(envPass, existing.passwordHash) : existing.passwordHash === envHash;
    if (sameUser && samePass) {
      return { status: 'unchanged', username: envUser };
    }
  }

  const now = new Date().toISOString();
  const account: SuperAdminAccount = {
    username: envUser,
    passwordHash: envHash || hashPassword(envPass!),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    lastLoginAt: existing?.lastLoginAt,
  };
  saveSuperAdminAccount(account);
  saveSessions([]);
  resetRateLimit(
    buildRateLimitKey('super_admin', envUser, 'unknown'),
    ...(existing ? [buildRateLimitKey('super_admin', existing.username, 'unknown')] : [])
  );
  appendSecurityAudit({
    actor: envUser,
    action: existing ? 'SUPER_ADMIN_CREDENTIAL_SYNC' : 'SUPER_ADMIN_CREDENTIAL_SEED',
    outcome: 'success',
    ip: 'cli',
    detail: 'Explicitly synchronized Super Admin credentials from environment configuration.',
  });
  return { status: existing ? 'updated' : 'created', username: envUser };
}

function loadSessions(): SuperAdminSession[] {
  ensureDir();
  if (!fs.existsSync(SA_SESSIONS_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(SA_SESSIONS_PATH, 'utf8')) as SuperAdminSession[];
    const now = Date.now();
    return Array.isArray(arr) ? arr.filter((s) => s.expiresAt > now) : [];
  } catch {
    return [];
  }
}

function saveSessions(sessions: SuperAdminSession[]): void {
  ensureDir();
  fs.writeFileSync(SA_SESSIONS_PATH, JSON.stringify(sessions, null, 2), 'utf8');
}

export function appendSecurityAudit(entry: Omit<SecurityAuditEntry, 'id' | 'timestamp'>): void {
  ensureDir();
  const list = loadSecurityAudit();
  list.unshift({
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  fs.writeFileSync(SA_AUDIT_PATH, JSON.stringify(list.slice(0, 300), null, 2), 'utf8');
}

export function loadSecurityAudit(): SecurityAuditEntry[] {
  ensureDir();
  if (!fs.existsSync(SA_AUDIT_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(SA_AUDIT_PATH, 'utf8')) as SecurityAuditEntry[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

export function getAuthenticatedSuperAdmin(req: http.IncomingMessage): {
  session: SuperAdminSession;
  account: SuperAdminAccount;
} | null {
  const cookies = parseCookies(req);
  const rawToken = cookies[SA_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const sessions = loadSessions();
  const match = sessions.find((s) => s.tokenHash === tokenHash && s.expiresAt > Date.now());
  if (!match) return null;

  const account = loadOrBootstrapSuperAdmin();
  if (!account || account.username !== match.username) return null;

  return { session: match, account };
}

export function buildSessionCookie(token: string, req: http.IncomingMessage, maxAgeSec: number): string {
  const isProd = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SA_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

export function attemptSuperAdminLogin(
  username: string,
  password: string,
  req: http.IncomingMessage
): {
  ok: boolean;
  status: number;
  error?: string;
  cookie?: string;
  username?: string;
} {
  const ip = getClientIp(req);
  const now = Date.now();
  const cleanUser = username.trim();
  const rateKey = buildRateLimitKey('super_admin', cleanUser, ip);
  const rateStatus = isRateLimited(rateKey, { now });
  if (rateStatus.limited) {
    appendSecurityAudit({
      actor: cleanUser || 'unknown',
      action: 'LOGIN_RATE_LIMITED',
      outcome: 'blocked',
      ip,
      detail: 'Exceeded maximum failed Super Admin login attempts (5 per 15m).',
    });
    return {
      ok: false,
      status: 429,
      error: 'Too many failed login attempts. Try again in 15 minutes.',
    };
  }

  const account = loadOrBootstrapSuperAdmin();
  if (!account) {
    return {
      ok: false,
      status: 503,
      error: 'Super Admin credentials are not configured on the server (set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD).',
    };
  }

  const userMatch = cleanUser === account.username;
  const passMatch = userMatch && verifyPassword(password, account.passwordHash);

  if (!passMatch) {
    recordFailedAttempt(rateKey, { now });
    appendSecurityAudit({
      actor: cleanUser || 'unknown',
      action: 'LOGIN_FAILED',
      outcome: 'failure',
      ip,
      detail: 'Invalid Super Admin username or password.',
    });
    return { ok: false, status: 401, error: 'Invalid Super Admin credentials.' };
  }

  resetRateLimit(rateKey, buildRateLimitKey('super_admin', account.username, ip));
  const rawToken = crypto.randomBytes(32).toString('hex');
  const sessions = loadSessions();
  sessions.push({
    tokenHash: hashToken(rawToken),
    username: account.username,
    role: 'super_admin',
    createdAt: new Date().toISOString(),
    expiresAt: now + SESSION_TTL_MS,
    ip,
  });
  saveSessions(sessions);

  account.lastLoginAt = new Date().toISOString();
  saveSuperAdminAccount(account);

  appendSecurityAudit({
    actor: account.username,
    action: 'LOGIN_SUCCESS',
    outcome: 'success',
    ip,
    detail: 'Signed in.',
  });

  return {
    ok: true,
    status: 200,
    cookie: buildSessionCookie(rawToken, req, Math.floor(SESSION_TTL_MS / 1000)),
    username: account.username,
  };
}

export function attemptSuperAdminDemoLogin(req: http.IncomingMessage): {
  ok: boolean;
  status: number;
  error?: string;
  cookie?: string;
  username?: string;
  isDemo?: boolean;
} {
  const explicit = process.env.ENABLE_DEMO_ACCOUNTS?.trim().toLowerCase();
  const enabled = explicit === 'false' ? false : process.env.NODE_ENV !== 'production' || explicit === 'true' || Boolean(process.env.VERCEL);
  if (!enabled) {
    return { ok: false, status: 403, error: 'Super Admin demo login is disabled in this environment.' };
  }

  let account = loadOrBootstrapSuperAdmin();
  const now = Date.now();
  const isoNow = new Date().toISOString();
  if (!account) {
    account = {
      username: 'sa-demo',
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      createdAt: isoNow,
      updatedAt: isoNow,
    };
    saveSuperAdminAccount(account);
  }

  const ip = getClientIp(req);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const sessions = loadSessions();
  sessions.push({
    tokenHash: hashToken(rawToken),
    username: account.username,
    role: 'super_admin',
    createdAt: isoNow,
    expiresAt: now + SESSION_TTL_MS,
    ip,
    isDemo: true,
  });
  saveSessions(sessions);

  account.lastLoginAt = isoNow;
  saveSuperAdminAccount(account);

  appendSecurityAudit({
    actor: account.username,
    action: 'SUPER_ADMIN_DEMO_LOGIN',
    outcome: 'success',
    ip,
    detail: '1-click Super Admin demo sign-in.',
  });

  return {
    ok: true,
    status: 200,
    cookie: buildSessionCookie(rawToken, req, Math.floor(SESSION_TTL_MS / 1000)),
    username: account.username,
    isDemo: true,
  };
}

export function rotateSuperAdminPassword(
  username: string,
  currentPassword: string,
  newPassword: string,
  ip: string
): { ok: boolean; error?: string } {
  if (newPassword.length < 10) {
    return { ok: false, error: 'New password must be at least 10 characters.' };
  }
  const account = loadOrBootstrapSuperAdmin();
  if (!account || account.username !== username) {
    return { ok: false, error: 'Super Admin account not found.' };
  }
  if (!verifyPassword(currentPassword, account.passwordHash)) {
    appendSecurityAudit({
      actor: username,
      action: 'PASSWORD_ROTATION_FAILED',
      outcome: 'failure',
      ip,
      detail: 'Current password verification failed.',
    });
    return { ok: false, error: 'Current password is incorrect.' };
  }
  account.passwordHash = hashPassword(newPassword);
  account.updatedAt = new Date().toISOString();
  saveSuperAdminAccount(account);
  appendSecurityAudit({
    actor: username,
    action: 'PASSWORD_ROTATED',
    outcome: 'success',
    ip,
    detail: 'Super Admin password rotated successfully.',
  });
  return { ok: true };
}

export function logoutSuperAdmin(req: http.IncomingMessage): string {
  const cookies = parseCookies(req);
  const rawToken = cookies[SA_COOKIE_NAME];
  const ip = getClientIp(req);
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const sessions = loadSessions();
    const target = sessions.find((s) => s.tokenHash === tokenHash);
    saveSessions(sessions.filter((s) => s.tokenHash !== tokenHash));
    if (target) {
      appendSecurityAudit({
        actor: target.username,
        action: 'LOGOUT',
        outcome: 'success',
        ip,
        detail: 'Super Admin signed out.',
      });
    }
  }
  return buildSessionCookie('', req, 0);
}

export function loadEnterpriseStore(): EnterpriseStore {
  ensureDir();
  if (fs.existsSync(SA_ENTERPRISE_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(SA_ENTERPRISE_PATH, 'utf8')) as EnterpriseStore;
    } catch {
      // fall through to default
    }
  }
  const initial: EnterpriseStore = {
    users: [
      { id: 'STU-101', name: 'Aarav Mehta', email: 'aarav.m@campus.edu', role: 'student', status: 'active', campusZone: 'Ganga Block A', lastActiveAt: new Date().toISOString() },
      { id: 'STU-102', name: 'Diya Nair', email: 'diya.n@campus.edu', role: 'student', status: 'active', campusZone: 'Saraswati Hostel', lastActiveAt: new Date().toISOString() },
      { id: 'RID-201', name: 'Imran Khan', email: 'imran.rider@campusmeals.in', role: 'rider', status: 'active', campusZone: 'North Loop', lastActiveAt: new Date().toISOString() },
      { id: 'RID-202', name: 'Suresh Babu', email: 'suresh.rider@campusmeals.in', role: 'rider', status: 'active', campusZone: 'South Loop', lastActiveAt: new Date().toISOString() },
      { id: 'KIT-301', name: 'Lakshmi R.', email: 'lakshmi@kitchen01.in', role: 'restaurant', status: 'active', campusZone: 'Kitchen 01', lastActiveAt: new Date().toISOString() },
      { id: 'ADM-401', name: 'Naina S.', email: 'naina.ops@campusmeals.in', role: 'admin', status: 'active', campusZone: 'Campus Control', lastActiveAt: new Date().toISOString() },
    ],
    settings: {
      campusName: 'Campus Midnight Kitchen — Pilot',
      cutoffTime: '20:00',
      maxBatchCapacity: 60,
      maintenanceMode: false,
      requirePartnerApprovalBeforeSync: true,
      updatedAt: new Date().toISOString(),
    },
  };
  fs.writeFileSync(SA_ENTERPRISE_PATH, JSON.stringify(initial, null, 2), 'utf8');
  return initial;
}

export function saveEnterpriseStore(store: EnterpriseStore): void {
  ensureDir();
  fs.writeFileSync(SA_ENTERPRISE_PATH, JSON.stringify(store, null, 2), 'utf8');
}
