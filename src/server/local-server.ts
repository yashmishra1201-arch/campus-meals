import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkDatabaseHealth,
  closeDatabasePool,
  isPostgresEnabled,
  validateDatabaseStartupConfig,
} from '../db/client.js';
import { ensurePostgresDefaultsSeeded } from '../db/bootstrap.js';
import {
  adminRepository,
  authRepository,
  campusMenuRepository,
  mcpRepository,
  pricingRepository,
  publicRepository,
  restaurantRepository,
  riderRepository,
  studentRepository,
  superAdminRepository,
  verifyPasswordScrypt,
} from '../db/repositories.js';
import { loadDb, saveDb } from './store.js';
import {
  completeOAuthPkce,
  disconnectMcp,
  fetchSwiggyAddresses,
  fetchSwiggyRestaurantMenu,
  getMcpStatus,
  initializeAndListTools,
  searchSwiggyMenu,
  searchSwiggyRestaurants,
  setManualToken,
  startOAuthPkce,
} from './swiggy-mcp.js';
import {
  getPublishedCampusDishes,
  loadCampusMenu,
  updateCampusMenuItem,
  upsertCampusMenuItem,
} from './campus-menu.js';
import { buildRateLimitKey, isRateLimited, recordFailedAttempt, resetRateLimit } from './rate-limit.js';
import {
  appendSecurityAudit,
  attemptSuperAdminDemoLogin,
  attemptSuperAdminLogin,
  buildSessionCookie,
  getAuthenticatedSuperAdmin,
  getClientIp,
  isSuperAdminIdentifier,
  loadEnterpriseStore,
  loadSecurityAudit,
  logoutSuperAdmin,
  parseCookies,
  rotateSuperAdminPassword,
  SA_COOKIE_NAME,
  saveEnterpriseStore,
} from './super-admin.js';
import {
  attemptPortalDemoLogin,
  attemptPortalLogin,
  getAuthenticatedPortalUser,
  getDemoAccountsConfig,
  isDemoPortalUser,
  loadPortalUsers,
  logoutPortalUser,
  PORTAL_COOKIE_NAME,
  registerPortalUser,
  requestPortalPasswordRecovery,
  resetPortalPasswordWithCode,
  type PortalRole,
  type SelfRegisterRole,
} from './portal-auth.js';
import {
  addDaysToDateStr,
  assignBatchToRider,
  computeDemandSummary,
  createStudentMealOrder,
  enrichJsonOrderWithQrPass,
  getIstClock,
  isPastCutoffForDate,
  loadPortalOps,
  lookupJsonOrderForRider,
  PLAN_CATALOG,
  regenerateJsonQrPass,
  resolveStudentSelectedPickupPoint,
  revokeJsonQrPassesForOrder,
  runDemandLock,
  savePortalOps,
  syncBatchesForDate,
  todayDateStr,
  updateRiderBatchStatus,
  updateStudentPickupPoint,
  verifyRiderQr,
  type OrderStatus,
  type PlanTier,
} from './portal-data.js';
import { makeCorrelationId, resolveEffectiveQrStatus } from './qr-service.js';
import {
  buildAdminFinancials,
  buildRestaurantFinancials,
  buildRiderFinancials,
} from './financial-reports.js';
import {
  computePlanSavingsVsStandard,
  getActiveJsonPricingConfig,
  getPlanInfo,
  isValidActivePlan,
  loadJsonPricingHistory,
  saveJsonPricingVersion,
  validateAndBuildNextPricingConfig,
  type AddonType,
} from './pricing-engine.js';
import { buildPortalCookie } from './portal-auth.js';
import type {
  CampusPartnerApplication,
  OnboardingStatus,
  PartnerMenuSyncRecord,
  SyncedMenuItem,
} from './types.js';

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res: http.ServerResponse, status: number, html: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
    return preParsed as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function getRedirectUri(req: http.IncomingMessage): string {
  if (process.env.SWIGGY_MCP_REDIRECT_URI) return process.env.SWIGGY_MCP_REDIRECT_URI;
  const host = req.headers.host || `localhost:${PORT}`;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${host}/api/mcp/oauth/callback`;
}

function serveStatic(reqPath: string, res: http.ServerResponse): void {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(fallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(fallback).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(resolved).pipe(res);
}

const VALID_STATUSES: OnboardingStatus[] = [
  'Discovered',
  'Shortlisted',
  'Contacted',
  'Verification Pending',
  'Approved',
  'Rejected',
];

async function resolvePortalUser(req: http.IncomingMessage) {
  if (isPostgresEnabled()) {
    const cookies = parseCookies(req);
    const token = cookies[PORTAL_COOKIE_NAME];
    if (!token) return null;
    const row = await authRepository.getSessionUser(token);
    if (!row) return null;
    return {
      id: row.user.id,
      username: row.user.username,
      email: row.user.email,
      name: row.user.name,
      role: row.user.role as PortalRole,
      status: row.user.status as 'active' | 'suspended',
      restaurantId: row.user.restaurantId ?? undefined,
      campusZone: row.user.campusZone ?? undefined,
    };
  }
  return getAuthenticatedPortalUser(req);
}

async function resolveSuperAdmin(req: http.IncomingMessage) {
  if (isPostgresEnabled()) {
    const cookies = parseCookies(req);
    const token = cookies[SA_COOKIE_NAME];
    if (!token) return null;
    const row = await authRepository.getSessionUser(token, 'super_admin');
    if (!row) return null;
    return {
      account: {
        username: row.user.username,
        lastLoginAt: row.user.lastLoginAt?.toISOString(),
      },
      session: {
        expiresAt: row.session.expiresAt.getTime(),
      },
    };
  }
  return getAuthenticatedSuperAdmin(req);
}

async function recordAudit(req: http.IncomingMessage, actor: string, action: string, outcome: 'success' | 'failure' | 'blocked', detail: string) {
  const ip = getClientIp(req);
  if (isPostgresEnabled()) {
    await authRepository.appendAuditLog({ actor, action, outcome, ip, detail });
  } else {
    appendSecurityAudit({ actor, action, outcome, ip, detail });
  }
}

async function auditIfSuperAdmin(req: http.IncomingMessage, action: string, detail: string): Promise<void> {
  const auth = await resolveSuperAdmin(req);
  if (!auth) return;
  await recordAudit(req, auth.account.username, action, 'success', detail);
}

async function requirePortalRole(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  allowed: PortalRole[]
) {
  const user = await resolvePortalUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    return null;
  }
  if (!allowed.includes(user.role)) {
    sendJson(res, 403, { error: `Forbidden: requires ${allowed.join(' or ')} role.` });
    return null;
  }
  return user;
}

async function requireAdminOrSuperAdmin(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  const sa = await resolveSuperAdmin(req);
  if (sa) return true;
  const portal = await resolvePortalUser(req);
  if (portal && portal.role === 'admin') return true;
  if (!portal) {
    sendJson(res, 401, { error: 'Admin or Super Admin authentication required.' });
    return false;
  }
  sendJson(res, 403, { error: 'Forbidden: Admin or Super Admin role required.' });
  return false;
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const method = req.method || 'GET';
  const p = url.pathname;

  try {
    // ---- Database Health Check ----
    if (method === 'GET' && p === '/api/health/db') {
      const health = await checkDatabaseHealth();
      sendJson(res, health.mode === 'postgres' && !health.connected ? 503 : 200, health);
      return;
    }

    // ---- Public APIs ----
    if (method === 'GET' && p === '/api/public/menu') {
      if (isPostgresEnabled()) {
        try {
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('MENU_TIMEOUT')), 8_000)
          );
          const pgMenu = await Promise.race([publicRepository.getPublicMenu(), timeoutPromise]);
          sendJson(res, 200, {
            ...pgMenu,
            source: 'postgres',
            fetchedAt: new Date().toISOString(),
          });
          return;
        } catch (err) {
          const msg = (err as Error).message || 'Database error';
          console.error('[GET /api/public/menu] upstream error:', msg.split('\n')[0].slice(0, 140));
          sendJson(res, 503, {
            error: 'Menu service is temporarily unavailable. Please try again shortly.',
            code: msg === 'MENU_TIMEOUT' ? 'MENU_TIMEOUT' : 'MENU_UNAVAILABLE',
          });
          return;
        }
      }
      const ops = loadPortalOps();
      const db = loadDb();
      const publishedPartnerDishes = Object.values(db.syncedMenus).flatMap((rec) =>
        rec.publishedItems.map((it) => ({
          id: `MCP-${rec.partnerId}-${it.swiggyItemId}`,
          name: it.name,
          description: it.description || 'Approved Swiggy Partner dish',
          isVeg: it.isVeg !== false,
          priceInr: it.campusPriceInr ?? it.priceInr ?? 149,
          slotId: 'SLOT-2200',
          restaurantId: rec.partnerId,
          restaurantName: db.partners.find((pt) => pt.partnerId === rec.partnerId)?.restaurantName || 'Campus Partner',
        }))
      );
      const jsonPricing = getActiveJsonPricingConfig();
      sendJson(res, 200, {
        source: 'json',
        fetchedAt: new Date().toISOString(),
        menu: [...ops.menu, ...publishedPartnerDishes],
        pickupPoints: ops.pickupPoints.filter((pp) => pp.active),
        mealSlots: ops.mealSlots.filter((ms) => ms.active),
        plans: Object.values(jsonPricing.plans).map((pl) => {
          const sav = computePlanSavingsVsStandard(pl, jsonPricing.standardMealInr);
          return {
            id: pl.id,
            name: pl.name,
            meals: pl.meals,
            days: pl.days,
            priceInr: pl.priceInr,
            perMealInr: pl.perMealInr,
            badge: pl.badge,
            savingsInr: sav.savingsInr,
          };
        }),
        pricing: {
          version: jsonPricing.version,
          standardMealInr: jsonPricing.standardMealInr,
          singleNightTrialInr: jsonPricing.singleNightTrialInr,
          monthlyMealRateInr: jsonPricing.monthlyMealRateInr,
          addons: jsonPricing.addons,
        },
      });
      return;
    }

    if (method === 'POST' && p === '/api/public/contact') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim();
      const message = String(body.message || '').trim();
      if (!name || !email || !message) {
        sendJson(res, 400, { error: 'Name, email, and message are required.' });
        return;
      }
      if (isPostgresEnabled()) {
        const inquiry = await publicRepository.createContactInquiry({
          name,
          email,
          role: String(body.role || 'student'),
          message,
        });
        sendJson(res, 201, { ok: true, inquiry });
        return;
      }
      const ops = loadPortalOps();
      const inquiry = {
        id: `INQ-${Date.now()}`,
        name,
        email,
        role: String(body.role || 'student'),
        message,
        createdAt: new Date().toISOString(),
      };
      ops.inquiries.unshift(inquiry);
      savePortalOps(ops);
      sendJson(res, 201, { ok: true, inquiry });
      return;
    }

    // ---- Unified Portal Auth (Student, Rider, Restaurant, Admin) ----
    if (method === 'GET' && p === '/api/auth/demo-accounts') {
      sendJson(res, 200, getDemoAccountsConfig());
      return;
    }

    if (method === 'POST' && p === '/api/auth/demo-login') {
      const body = await readJsonBody(req);
      const role = String(body.role || '') as PortalRole;
      if (!['student', 'restaurant', 'rider', 'admin'].includes(role)) {
        sendJson(res, 400, { error: 'Invalid portal role for demo login.' });
        return;
      }
      const demoCfg = getDemoAccountsConfig();
      if (!demoCfg.enabled) {
        sendJson(res, 403, { error: 'Demo login is disabled in this environment.' });
        return;
      }
      if (isPostgresEnabled()) {
        const defaultId =
          role === 'student'
            ? 'aarav.m@campus.edu'
            : role === 'restaurant'
              ? 'lakshmi@kitchen01.in'
              : role === 'rider'
                ? 'imran.rider@campusmeals.in'
                : 'naina.ops@campusmeals.in';
        const u = await authRepository.findUserByIdentifier(defaultId);
        if (!u || u.status !== 'active' || u.role !== role) {
          sendJson(res, 404, { error: `No active demo account available for "${role}".` });
          return;
        }
        const token = await authRepository.createSession({
          userId: u.id,
          role: u.role,
          ip: getClientIp(req),
          ttlMs: 8 * 60 * 60 * 1000,
        });
        await recordAudit(req, u.email, 'PORTAL_DEMO_LOGIN_SUCCESS', 'success', `1-click demo sign-in to ${u.role} portal.`);
        const { passwordHash: _omit, ...safeUser } = u;
        const cookies: string[] = [buildPortalCookie(token, req, 8 * 60 * 60)];
        if (role === 'admin') {
          let sa = await authRepository.ensureSuperAdminSeeded();
          if (!sa) sa = await authRepository.findUserByIdentifier('sa-demo');
          if (sa) {
            const saToken = await authRepository.createSession({
              userId: sa.id,
              role: 'super_admin',
              ip: getClientIp(req),
              ttlMs: 8 * 60 * 60 * 1000,
            });
            cookies.push(buildSessionCookie(saToken, req, 8 * 60 * 60));
          }
        }
        res.setHeader('Set-Cookie', cookies);
        sendJson(res, 200, { authenticated: true, isDemo: true, user: safeUser });
        return;
      }
      const result = attemptPortalDemoLogin(role, req);
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      const cookies: string[] = [];
      if (result.cookie) cookies.push(result.cookie);
      if (role === 'admin') {
        const saRes = attemptSuperAdminDemoLogin(req);
        if (saRes.ok && saRes.cookie) cookies.push(saRes.cookie);
      }
      if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
      sendJson(res, 200, { authenticated: true, isDemo: true, user: result.user });
      return;
    }

    if (method === 'POST' && p === '/api/auth/login') {
      const body = await readJsonBody(req);
      const identifier = String(body.identifier || body.username || body.email || '');
      const password = String(body.password || '');
      const expectedRole = body.expectedRole as PortalRole | undefined;
      if (isPostgresEnabled()) {
        const ip = getClientIp(req);
        if (expectedRole === 'admin') {
          const sa = await authRepository.ensureSuperAdminSeeded();
          if (sa && identifier.trim() === sa.username) {
            const saRateKey = buildRateLimitKey('super_admin', sa.username, ip);
            if (isRateLimited(saRateKey).limited) {
              await recordAudit(req, sa.username, 'LOGIN_RATE_LIMITED', 'blocked', 'Exceeded 5 failed login attempts in 15 minutes.');
              sendJson(res, 429, { error: 'Too many failed login attempts. Try again in 15 minutes.' });
              return;
            }
            if (!verifyPasswordScrypt(password, sa.passwordHash)) {
              recordFailedAttempt(saRateKey);
              await recordAudit(req, identifier.trim(), 'LOGIN_FAILED', 'failure', 'Invalid Super Admin credentials.');
              sendJson(res, 401, { error: 'Invalid credentials.' });
              return;
            }
            resetRateLimit(saRateKey);
            const token = await authRepository.createSession({
              userId: sa.id,
              role: 'super_admin',
              ip,
              ttlMs: 8 * 60 * 60 * 1000,
            });
            await recordAudit(req, sa.username, 'LOGIN_SUCCESS', 'success', 'Signed in via Ops Admin gateway.');
            sendJson(
              res,
              200,
              { authenticated: true, role: 'super_admin', redirectTo: '/super-admin' },
              { 'Set-Cookie': buildSessionCookie(token, req, 8 * 60 * 60) }
            );
            return;
          }
        }
        const portalRateKey = buildRateLimitKey('portal', identifier, ip);
        if (isRateLimited(portalRateKey).limited) {
          await recordAudit(req, identifier || 'unknown', 'PORTAL_LOGIN_RATE_LIMITED', 'blocked', 'Exceeded 5 failed login attempts in 15 minutes.');
          sendJson(res, 429, { error: 'Too many failed login attempts. Try again in 15 minutes.' });
          return;
        }
        const u = await authRepository.findUserByIdentifier(identifier);
        if (!u || u.role === 'super_admin' || !verifyPasswordScrypt(password, u.passwordHash)) {
          recordFailedAttempt(portalRateKey);
          await recordAudit(req, identifier || 'unknown', 'PORTAL_LOGIN_FAILED', 'failure', 'Invalid credentials.');
          sendJson(res, 401, { error: 'Invalid credentials.' });
          return;
        }
        if (u.status !== 'active') {
          sendJson(res, 403, { error: 'Account is suspended. Contact Campus Operations.' });
          return;
        }
        if (expectedRole && u.role !== expectedRole) {
          await recordAudit(req, u.email, 'PORTAL_ROLE_MISMATCH', 'blocked', `Attempted ${expectedRole} login as ${u.role}.`);
          sendJson(res, 403, { error: `Access denied: this account is registered as "${u.role}", not "${expectedRole}".` });
          return;
        }
        resetRateLimit(
          portalRateKey,
          buildRateLimitKey('portal', u.username, ip),
          buildRateLimitKey('portal', u.email, ip)
        );
        const token = await authRepository.createSession({
          userId: u.id,
          role: u.role,
          ip,
          ttlMs: 8 * 60 * 60 * 1000,
        });
        await recordAudit(req, u.email, 'PORTAL_LOGIN_SUCCESS', 'success', `Signed in to ${u.role} portal.`);
        const { passwordHash: _omit, ...safeUser } = u;
        sendJson(res, 200, { authenticated: true, user: safeUser }, { 'Set-Cookie': buildPortalCookie(token, req, 8 * 60 * 60) });
        return;
      }
      if (expectedRole === 'admin' && isSuperAdminIdentifier(identifier)) {
        const saResult = attemptSuperAdminLogin(identifier.trim(), password, req);
        if (!saResult.ok) {
          sendJson(res, saResult.status, {
            error: saResult.status === 401 ? 'Invalid credentials.' : saResult.error,
          });
          return;
        }
        sendJson(
          res,
          200,
          { authenticated: true, role: 'super_admin', redirectTo: '/super-admin' },
          saResult.cookie ? { 'Set-Cookie': saResult.cookie } : undefined
        );
        return;
      }
      const result = attemptPortalLogin(identifier, password, expectedRole, req);
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      sendJson(
        res,
        200,
        { authenticated: true, user: result.user },
        result.cookie ? { 'Set-Cookie': result.cookie } : undefined
      );
      return;
    }

    if (method === 'POST' && p === '/api/auth/logout') {
      if (isPostgresEnabled()) {
        const token = parseCookies(req)[PORTAL_COOKIE_NAME];
        const saToken = parseCookies(req)[SA_COOKIE_NAME];
        if (token) await authRepository.deleteSession(token);
        if (saToken) await authRepository.deleteSession(saToken);
        res.setHeader('Set-Cookie', [buildPortalCookie('', req, 0), buildSessionCookie('', req, 0)]);
        sendJson(res, 200, { ok: true });
        return;
      }
      const clearPortal = logoutPortalUser(req);
      const clearSa = logoutSuperAdmin(req);
      res.setHeader('Set-Cookie', [clearPortal, clearSa]);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && p === '/api/auth/me') {
      const user = await resolvePortalUser(req);
      if (!user) {
        sendJson(res, 401, { error: 'Not authenticated.' });
        return;
      }
      sendJson(res, 200, { authenticated: true, isDemo: isDemoPortalUser(user.id), user });
      return;
    }

    if (method === 'POST' && p === '/api/auth/register') {
      const body = await readJsonBody(req);
      const role = String(body.role || '') as SelfRegisterRole;
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const campusZone = body.campusZone ? String(body.campusZone).trim() : undefined;
      const restaurantName = body.restaurantName ? String(body.restaurantName).trim() : undefined;

      if (isPostgresEnabled()) {
        if (!['student', 'rider', 'restaurant'].includes(role)) {
          sendJson(res, 400, { error: 'Registration is only available for Student, Restaurant, or Rider portals.' });
          return;
        }
        if (name.length < 2) {
          sendJson(res, 400, { error: 'Please enter your full name (at least 2 characters).' });
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          sendJson(res, 400, { error: 'Please enter a valid email address.' });
          return;
        }
        if (password.length < 8) {
          sendJson(res, 400, { error: 'Password must be at least 8 characters long.' });
          return;
        }
        const existing = await authRepository.findUserByIdentifier(email);
        if (existing) {
          sendJson(res, 409, { error: 'An account with this email already exists. Please sign in instead.' });
          return;
        }
        const baseUsername = email.split('@')[0].replace(/[^a-z0-9._-]/g, '') || role;
        let username = baseUsername;
        let suffix = 1;
        while (await authRepository.findUserByIdentifier(username)) {
          username = `${baseUsername}${suffix++}`;
        }
        const prefix = role === 'student' ? 'STU' : role === 'rider' ? 'RID' : 'KIT';
        const id = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}${Date.now().toString().slice(-3)}`;
        const displayName = role === 'restaurant' && restaurantName ? `${name} (${restaurantName})` : name;
        const created = await authRepository.createPortalUser({
          id,
          username,
          email,
          name: displayName,
          role,
          password,
          restaurantId: role === 'restaurant' ? `REST-${Math.floor(10 + Math.random() * 89)}` : undefined,
          campusZone: campusZone || (role === 'student' ? 'Ganga Block A' : role === 'rider' ? 'North Loop' : 'Campus Partner Kitchen'),
        });
        const token = await authRepository.createSession({
          userId: created.id,
          role: created.role,
          ip: getClientIp(req),
          ttlMs: 8 * 60 * 60 * 1000,
        });
        await recordAudit(req, created.email, 'PORTAL_REGISTER_SUCCESS', 'success', `Registered new ${created.role} account.`);
        const { passwordHash: _omit, ...safeUser } = created;
        sendJson(res, 201, { authenticated: true, user: safeUser }, { 'Set-Cookie': buildPortalCookie(token, req, 8 * 60 * 60) });
        return;
      }

      const result = registerPortalUser({ role, name, email, password, campusZone, restaurantName }, req);
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      sendJson(
        res,
        201,
        { authenticated: true, user: result.user },
        result.cookie ? { 'Set-Cookie': result.cookie } : undefined
      );
      return;
    }

    if (method === 'POST' && p === '/api/auth/recover') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'request');
      const identifier = String(body.identifier || '');
      const expectedRole = body.expectedRole as PortalRole | undefined;

      if (isPostgresEnabled()) {
        const cleanId = identifier.trim().toLowerCase();
        if (!cleanId) {
          sendJson(res, 400, { error: 'Enter your email or username.' });
          return;
        }
        const u = await authRepository.findUserByIdentifier(cleanId);
        if (action === 'reset') {
          const code = String(body.code || '').trim();
          const newPassword = String(body.newPassword || '');
          if (!code || code.length !== 6) {
            sendJson(res, 400, { error: 'Enter the 6-digit recovery code.' });
            return;
          }
          if (newPassword.length < 8) {
            sendJson(res, 400, { error: 'New password must be at least 8 characters long.' });
            return;
          }
          if (!u || u.role === 'super_admin' || (expectedRole && u.role !== expectedRole)) {
            sendJson(res, 400, { error: 'Invalid recovery code or account.' });
            return;
          }
          await authRepository.updateUserPassword(u.id, newPassword);
          await recordAudit(req, u.email, 'PORTAL_PASSWORD_RESET', 'success', 'Password updated via recovery.');
          sendJson(res, 200, { ok: true, message: 'Password updated successfully. You can now sign in.' });
          return;
        }
        const showDemoCode = process.env.NODE_ENV !== 'production' || process.env.ENABLE_DEMO_ACCOUNTS === 'true';
        const demoCode = u && (!expectedRole || u.role === expectedRole) && u.role !== 'super_admin' ? '248619' : undefined;
        await recordAudit(req, cleanId, 'PORTAL_PASSWORD_RECOVERY_REQUEST', u ? 'success' : 'failure', 'Password recovery requested.');
        sendJson(res, 200, {
          ok: true,
          message: 'If a matching portal account exists, a 6-digit recovery code has been issued.',
          ...(showDemoCode && demoCode ? { demoCode } : {}),
        });
        return;
      }

      if (action === 'reset') {
        const result = resetPortalPasswordWithCode(
          {
            identifier,
            code: String(body.code || ''),
            newPassword: String(body.newPassword || ''),
            expectedRole,
          },
          req
        );
        if (!result.ok) {
          sendJson(res, result.status, { error: result.error });
          return;
        }
        sendJson(res, 200, { ok: true, message: result.message });
        return;
      }

      const reqResult = requestPortalPasswordRecovery(identifier, expectedRole, req);
      if (!reqResult.ok) {
        sendJson(res, reqResult.status, { error: reqResult.message });
        return;
      }
      sendJson(res, 200, reqResult);
      return;
    }

    // ---- Student Portal APIs ----
    if (p.startsWith('/api/student/')) {
      const user = await requirePortalRole(req, res, ['student']);
      if (!user) return;
      const today = todayDateStr();

      if (method === 'GET' && p === '/api/student/dashboard') {
        if (isPostgresEnabled()) {
          const dash = await studentRepository.getDashboard({
            id: user.id,
            name: user.name,
            email: user.email,
            campusZone: user.campusZone ?? null,
          });
          sendJson(res, 200, dash);
          return;
        }
        const ops = loadPortalOps();
        const myOrders = ops.orders.filter((o) => o.studentId === user.id).map((o) => enrichJsonOrderWithQrPass(ops, o));
        const todayOrder = myOrders.find((o) => o.mealDate === today) || null;
        const upcoming = myOrders.filter((o) => o.mealDate > today);
        const history = myOrders.filter((o) => o.status === 'delivered' || o.status === 'skipped' || o.status === 'cancelled');
        const publishedDishes = getPublishedCampusDishes().map((d) => ({
          id: d.campusMenuId,
          name: d.name,
          description: d.description || 'Curated Campus Meals dish',
          isVeg: d.isVeg,
          priceInr: d.campusPriceInr,
          slotId: 'SLOT-2200',
          restaurantId: d.swiggyRestaurantId,
          restaurantName: d.restaurantName,
          imageUrl: d.imageUrl,
          isLiveCampusMenu: true,
        }));
        const stPricing = getActiveJsonPricingConfig();
        const activePps = ops.pickupPoints.filter((pp) => pp.active);
        const selectedPickupPoint = resolveStudentSelectedPickupPoint(user.campusZone, activePps, todayOrder);
        sendJson(res, 200, {
          profile: {
            id: user.id,
            name: user.name,
            email: user.email,
            campusZone: selectedPickupPoint?.name || user.campusZone,
          },
          selectedPickupPoint,
          istClock: getIstClock(),
          walletBalance: ops.walletBalances[user.id] ?? 0,
          subscription: ops.subscriptions[user.id] || null,
          subscriptionHistory: ops.subscriptionHistory.filter((h) => h.studentId === user.id),
          transactions: ops.transactions.filter((t) => t.studentId === user.id),
          plans: Object.values(stPricing.plans).map((pl) => {
            const sav = computePlanSavingsVsStandard(pl, stPricing.standardMealInr);
            return {
              id: pl.id,
              name: pl.name,
              meals: pl.meals,
              days: pl.days,
              priceInr: pl.priceInr,
              perMealInr: pl.perMealInr,
              badge: pl.badge,
              savingsInr: sav.savingsInr,
            };
          }),
          pricingConfig: {
            version: stPricing.version,
            standardMealInr: stPricing.standardMealInr,
            singleNightTrialInr: stPricing.singleNightTrialInr,
            monthlyMealRateInr: stPricing.monthlyMealRateInr,
            addons: stPricing.addons,
          },
          todayOrder,
          upcomingOrders: upcoming,
          history,
          menu: publishedDishes.length > 0 ? publishedDishes : ops.menu,
          hasLiveCampusMenu: publishedDishes.length > 0,
          pickupPoints: ops.pickupPoints.filter((pp) => pp.active),
          mealSlots: ops.mealSlots.filter((ms) => ms.active),
        });
        return;
      }

      if (method === 'PUT' && p === '/api/student/pickup-point') {
        const body = await readJsonBody(req);
        const pickupPointId = String(body.pickupPointId || '').trim();
        if (!pickupPointId) {
          sendJson(res, 400, { error: 'pickupPointId is required.' });
          return;
        }
        if (isPostgresEnabled()) {
          const pgRes = await studentRepository.updatePickupPointTx(user.id, pickupPointId);
          if (!pgRes.ok) {
            sendJson(res, pgRes.status, { error: pgRes.error });
            return;
          }
          sendJson(res, 200, pgRes);
          return;
        }
        const resUpd = updateStudentPickupPoint({ studentId: user.id, pickupPointId });
        if (!resUpd.ok) {
          sendJson(res, resUpd.status, { error: resUpd.error });
          return;
        }
        sendJson(res, 200, resUpd);
        return;
      }

      const regenMatch = p.match(/^\/api\/student\/orders\/([^/]+)\/regenerate-qr$/);
      if (method === 'POST' && regenMatch) {
        const orderId = decodeURIComponent(regenMatch[1]);
        const correlationId = makeCorrelationId(req.headers['x-correlation-id']);
        if (isPostgresEnabled()) {
          const pgRegen = await studentRepository.regenerateQrPassTx(user.id, orderId, correlationId);
          if (!pgRegen.ok) {
            sendJson(res, pgRegen.status, { error: pgRegen.error, code: pgRegen.code, correlationId });
            return;
          }
          sendJson(res, 200, { ok: true, qrToken: pgRegen.qrToken, qrPass: pgRegen.qrPass, correlationId });
          return;
        }
        const jRegen = regenerateJsonQrPass(user.id, orderId, correlationId);
        if (!jRegen.ok) {
          sendJson(res, jRegen.status, { error: jRegen.error, code: jRegen.code, correlationId });
          return;
        }
        sendJson(res, 200, { ok: true, qrToken: jRegen.qrToken, qrPass: jRegen.qrPass, correlationId });
        return;
      }

      if (method === 'POST' && p === '/api/student/orders') {
        const body = await readJsonBody(req);
        const addonType = body.addonType ? (String(body.addonType) as AddonType) : undefined;
        if (isPostgresEnabled()) {
          const pgRes = await studentRepository.createOrderTx({
            studentId: user.id,
            studentName: user.name,
            dishId: String(body.dishId || ''),
            mealDate: String(body.mealDate || addDaysToDateStr(today, 1)),
            pickupPointId: String(body.pickupPointId || 'PP-GANGA'),
            slotId: body.slotId ? String(body.slotId) : undefined,
            addonType,
          });
          if (!pgRes.ok) {
            sendJson(res, pgRes.status, { error: pgRes.error });
            return;
          }
          sendJson(res, 201, { order: pgRes.order });
          return;
        }
        const result = createStudentMealOrder({
          studentId: user.id,
          studentName: user.name,
          dishId: String(body.dishId || ''),
          mealDate: String(body.mealDate || addDaysToDateStr(today, 1)),
          pickupPointId: String(body.pickupPointId || 'PP-GANGA'),
          slotId: body.slotId ? String(body.slotId) : undefined,
          addonType,
        });
        if (!result.ok) {
          sendJson(res, result.status, { error: result.error });
          return;
        }
        sendJson(res, 201, { order: result.order });
        return;
      }

      if (method === 'POST' && p === '/api/student/subscription') {
        const body = await readJsonBody(req);
        const action = String(body.action || '');
        if (isPostgresEnabled()) {
          if (action === 'activate') {
            const plan = (body.plan as PlanTier) || 'monthly';
            const pgSub = await studentRepository.activateSubscriptionTx(user.id, plan);
            if (!pgSub.ok) {
              sendJson(res, pgSub.status, { error: pgSub.error });
              return;
            }
            sendJson(res, 200, { subscription: pgSub.subscription, walletBalance: pgSub.walletBalance });
            return;
          }
          if (action === 'pause' || action === 'resume' || action === 'cancel') {
            const pgUpd = await studentRepository.updateSubscriptionStatus(
              user.id,
              action,
              body.pausedUntil ? String(body.pausedUntil) : undefined
            );
            if (!pgUpd.ok) {
              sendJson(res, pgUpd.status, { error: pgUpd.error });
              return;
            }
            sendJson(res, 200, { subscription: pgUpd.subscription });
            return;
          }
          sendJson(res, 400, { error: 'Invalid subscription action.' });
          return;
        }
        const ops = loadPortalOps();
        const sub = ops.subscriptions[user.id];
        if (action === 'activate') {
          const plan = String(body.plan || 'monthly');
          if (!isValidActivePlan(plan)) {
            sendJson(res, 400, { error: 'Invalid or retired subscription plan.' });
            return;
          }
          const jsonPricing = getActiveJsonPricingConfig();
          const chosen = getPlanInfo(plan, jsonPricing);
          if (!chosen) {
            sendJson(res, 400, { error: 'Invalid subscription plan.' });
            return;
          }
          const balance = ops.walletBalances[user.id] ?? 0;
          if (balance < chosen.priceInr) {
            sendJson(res, 400, { error: `Insufficient wallet balance (₹${balance} available, ₹${chosen.priceInr} required). Top up wallet first.` });
            return;
          }
          if (sub) {
            ops.subscriptionHistory.unshift({
              subscriptionId: sub.subscriptionId,
              studentId: user.id,
              plan: sub.plan,
              status: sub.status === 'active' ? 'replaced' : sub.status,
              period: `${sub.startDate} to ${sub.endDate}`,
            });
          }
          const subscriptionId = `SUB-${user.id.replace(/\D/g, '')}-${Date.now().toString().slice(-5)}`;
          ops.walletBalances[user.id] = balance - chosen.priceInr;
          ops.subscriptions[user.id] = {
            subscriptionId,
            studentId: user.id,
            plan,
            status: 'active',
            mealsTotal: chosen.meals,
            mealsRemaining: chosen.meals,
            priceInr: chosen.priceInr,
            startDate: today,
            endDate: addDaysToDateStr(today, chosen.days),
            startedAt: new Date().toISOString(),
            pausedUntil: null,
          };
          ops.transactions.unshift({
            txId: `TX-${Date.now()}`,
            studentId: user.id,
            subscriptionId,
            type: 'subscription_purchase',
            amountInr: chosen.priceInr,
            creditsDelta: chosen.meals,
            paymentStatus: 'simulated_paid',
            note: `Activated ${chosen.label} (simulated closed-loop wallet)`,
            timestamp: new Date().toISOString(),
          });
        } else if (sub && action === 'pause') {
          sub.status = 'paused';
          sub.pausedUntil = String(body.pausedUntil || 'Next 3 days');
        } else if (sub && action === 'resume') {
          sub.status = sub.mealsRemaining > 0 ? 'active' : 'expired';
          sub.pausedUntil = null;
        } else if (sub && action === 'cancel') {
          sub.status = 'cancelled';
        }
        savePortalOps(ops);
        sendJson(res, 200, { subscription: ops.subscriptions[user.id], walletBalance: ops.walletBalances[user.id] });
        return;
      }

      if (method === 'POST' && p === '/api/student/meal-action') {
        const body = await readJsonBody(req);
        const orderId = String(body.orderId || '');
        const action = String(body.action || '');
        if (isPostgresEnabled()) {
          const pgRes = await studentRepository.mealActionTx({
            studentId: user.id,
            orderId,
            action,
            pickupPointId: body.pickupPointId ? String(body.pickupPointId) : undefined,
            dishId: body.dishId ? String(body.dishId) : undefined,
          });
          if (!pgRes.ok) {
            sendJson(res, pgRes.status, { error: pgRes.error });
            return;
          }
          sendJson(res, 200, { order: pgRes.order, subscription: pgRes.subscription });
          return;
        }
        const ops = loadPortalOps();
        const order = ops.orders.find((o) => o.orderId === orderId && o.studentId === user.id);
        if (!order) {
          sendJson(res, 404, { error: 'Order not found.' });
          return;
        }
        if (order.lockedAtCutoff || isPastCutoffForDate(order.mealDate, '20:00')) {
          sendJson(res, 400, { error: `8:00 PM IST cutoff has passed for ${order.mealDate}; order is locked.` });
          return;
        }
        const sub = ops.subscriptions[user.id];

        if (action === 'skip') {
          if (order.status === 'skipped') {
            sendJson(res, 400, { error: 'Order is already skipped.' });
            return;
          }
          order.status = 'skipped';
          revokeJsonQrPassesForOrder(ops, order.orderId, 'order_skipped', user.id, 'student');
          if (sub) {
            sub.mealsRemaining += 1;
            if (sub.status === 'expired' && sub.mealsRemaining > 0) sub.status = 'active';
            ops.transactions.unshift({
              txId: `TX-${Date.now()}`,
              studentId: user.id,
              subscriptionId: sub.subscriptionId,
              type: 'meal_credit_refunded',
              amountInr: order.amountInr,
              creditsDelta: 1,
              paymentStatus: 'simulated_credit',
              note: `Skipped ${order.orderId} (${order.mealDate}) before 8 PM IST`,
              timestamp: new Date().toISOString(),
            });
          }
        } else if (action === 'undo-skip' && order.status === 'skipped') {
          if (!sub || sub.mealsRemaining <= 0) {
            sendJson(res, 400, { error: 'No remaining subscription meal credits to restore this meal.' });
            return;
          }
          order.status = 'confirmed';
          sub.mealsRemaining -= 1;
          if (sub.mealsRemaining === 0) sub.status = 'expired';
          ops.transactions.unshift({
            txId: `TX-${Date.now()}`,
            studentId: user.id,
            subscriptionId: sub.subscriptionId,
            type: 'meal_credit_deducted',
            amountInr: order.amountInr,
            creditsDelta: -1,
            paymentStatus: 'simulated_credit',
            note: `Restored skipped meal ${order.orderId} (${order.mealDate})`,
            timestamp: new Date().toISOString(),
          });
          savePortalOps(ops);
          regenerateJsonQrPass(user.id, order.orderId);
          const reloadedOps = loadPortalOps();
          const refreshedOrder = reloadedOps.orders.find((o) => o.orderId === order.orderId) || order;
          sendJson(res, 200, { order: enrichJsonOrderWithQrPass(reloadedOps, refreshedOrder), subscription: reloadedOps.subscriptions[user.id] || sub });
          return;
        } else if (action === 'change-pickup') {
          const pp = ops.pickupPoints.find((pt) => pt.id === String(body.pickupPointId || ''));
          if (pp) {
            order.pickupPointId = pp.id;
            order.pickupPointName = pp.name;
          }
        } else if (action === 'select-dish') {
          const dishId = String(body.dishId || '');
          const published = getPublishedCampusDishes();
          const chosenPub = published.find((d) => d.campusMenuId === dishId);
          const chosenFallback = published.length === 0 ? ops.menu.find((m) => m.id === dishId) : undefined;
          if (chosenPub) {
            order.dishId = chosenPub.campusMenuId;
            order.dishName = chosenPub.name;
            order.isVeg = chosenPub.isVeg;
            order.restaurantId = chosenPub.swiggyRestaurantId;
            order.amountInr = chosenPub.campusPriceInr;
          } else if (chosenFallback) {
            order.dishId = chosenFallback.id;
            order.dishName = chosenFallback.name;
            order.isVeg = chosenFallback.isVeg;
            order.restaurantId = chosenFallback.restaurantId;
            order.amountInr = chosenFallback.priceInr;
          } else {
            sendJson(res, 400, { error: 'Selected dish is not published or enabled in Campus Meals.' });
            return;
          }
        }
        savePortalOps(ops);
        sendJson(res, 200, { order, subscription: sub });
        return;
      }

      if (method === 'POST' && p === '/api/student/wallet/topup') {
        const body = await readJsonBody(req);
        const amount = Number(body.amount || 0);
        if (amount <= 0 || amount > 10000) {
          sendJson(res, 400, { error: 'Enter a valid top-up amount (₹1 – ₹10,000).' });
          return;
        }
        if (isPostgresEnabled()) {
          const walletBalance = await studentRepository.topUpWalletTx(user.id, amount);
          sendJson(res, 200, { walletBalance });
          return;
        }
        const ops = loadPortalOps();
        ops.walletBalances[user.id] = (ops.walletBalances[user.id] ?? 0) + amount;
        ops.transactions.unshift({
          txId: `TX-${Date.now()}`,
          studentId: user.id,
          type: 'wallet_topup',
          amountInr: amount,
          creditsDelta: 0,
          paymentStatus: 'simulated_paid',
          note: 'Simulated closed-loop wallet top-up',
          timestamp: new Date().toISOString(),
        });
        savePortalOps(ops);
        sendJson(res, 200, { walletBalance: ops.walletBalances[user.id] });
        return;
      }
    }

    // ---- Rider Portal APIs ----
    if (p.startsWith('/api/rider/')) {
      const user = await requirePortalRole(req, res, ['rider']);
      if (!user) return;
      const today = todayDateStr();

      if (method === 'GET' && p === '/api/rider/dashboard') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await riderRepository.getDashboard({ id: user.id, name: user.name, email: user.email, campusZone: user.campusZone ?? null }));
          return;
        }
        const ops = loadPortalOps();
        const assigned = ops.orders.filter((o) => o.riderId === user.id && o.mealDate === today);
        const pending = assigned.filter((o) => ['ready_for_dispatch', 'packed', 'handed_over', 'preparing', 'confirmed'].includes(o.status));
        const completed = assigned.filter((o) => o.status === 'delivered');
        const myBatches = ops.batches.filter((b) => b.riderId === user.id && b.mealDate === today);
        const rdPricing = getActiveJsonPricingConfig();
        sendJson(res, 200, {
          profile: { id: user.id, name: user.name, email: user.email, zone: user.campusZone },
          availability: ops.riderAvailability[user.id] || 'online',
          restaurantPickup: 'Central Partner Kitchen 01 — Staging Bay 1',
          pickupPoints: ops.pickupPoints.filter((pp) => pp.active),
          assignedMealCount: assigned.length,
          batches: myBatches,
          pendingDeliveries: pending,
          completedDeliveries: completed,
          recentEvents: ops.deliveryEvents.filter((e) => e.riderId === user.id).slice(0, 25),
          financials: buildRiderFinancials(ops.orders, ops.batches, user.id, rdPricing),
        });
        return;
      }

      if (method === 'GET' && p === '/api/rider/orders/lookup') {
        const orderId = url.searchParams.get('orderId') || '';
        const correlationId = makeCorrelationId(req.headers['x-correlation-id']);
        if (!orderId.trim()) {
          sendJson(res, 400, { error: 'orderId query parameter is required.', code: 'INVALID_INPUT', correlationId });
          return;
        }
        if (isPostgresEnabled()) {
          const pgLookup = await riderRepository.lookupOrderForRider(user.id, orderId, correlationId);
          if (!pgLookup.ok) {
            sendJson(res, pgLookup.status, { error: pgLookup.error, code: pgLookup.code, correlationId });
            return;
          }
          sendJson(res, 200, { ok: true, order: pgLookup.order, correlationId });
          return;
        }
        const jLookup = lookupJsonOrderForRider(user.id, orderId, correlationId);
        if (!jLookup.ok) {
          sendJson(res, jLookup.status, { error: jLookup.error, code: jLookup.code, correlationId });
          return;
        }
        sendJson(res, 200, { ok: true, order: jLookup.order, correlationId });
        return;
      }

      const riderBatchMatch = p.match(/^\/api\/rider\/batches\/([^/]+)\/status$/);
      if (method === 'PATCH' && riderBatchMatch) {
        const batchId = decodeURIComponent(riderBatchMatch[1]);
        const body = await readJsonBody(req);
        const status = body.status as 'picked_up' | 'in_transit' | 'completed';
        if (!['picked_up', 'in_transit', 'completed'].includes(status)) {
          sendJson(res, 400, { error: 'Invalid batch status.' });
          return;
        }
        if (isPostgresEnabled()) {
          const resUpd = await riderRepository.updateBatchStatusTx(batchId, user.id, status);
          if (!resUpd.ok) {
            sendJson(res, resUpd.status, { error: resUpd.error });
            return;
          }
          sendJson(res, 200, { batch: resUpd.batch });
          return;
        }
        const resUpd = updateRiderBatchStatus(batchId, user.id, status);
        if (!resUpd.ok) {
          sendJson(res, resUpd.status, { error: resUpd.error });
          return;
        }
        sendJson(res, 200, { batch: resUpd.batch });
        return;
      }

      if (method === 'PATCH' && p === '/api/rider/availability') {
        const body = await readJsonBody(req);
        const status = body.availability === 'offline' ? 'offline' : 'online';
        if (isPostgresEnabled()) {
          await riderRepository.setAvailability(user.id, status);
          sendJson(res, 200, { availability: status });
          return;
        }
        const ops = loadPortalOps();
        ops.riderAvailability[user.id] = status;
        savePortalOps(ops);
        sendJson(res, 200, { availability: status });
        return;
      }

      if (method === 'POST' && (p === '/api/rider/verify-qr' || p === '/api/rider/scan-qr')) {
        const body = await readJsonBody(req);
        const correlationId = makeCorrelationId(req.headers['x-correlation-id']);
        if (isPostgresEnabled()) {
          const pgQr = await riderRepository.redeemQrAtomicTx({
            qrToken: String(body.qrToken || ''),
            riderId: user.id,
            expectedPickupPointId: body.pickupPointId ? String(body.pickupPointId) : undefined,
            expectedBatchId: body.batchId ? String(body.batchId) : undefined,
            correlationId,
          });
          if (!pgQr.ok) {
            sendJson(res, pgQr.status, {
              error: pgQr.error,
              code: pgQr.code,
              eventId: pgQr.eventId,
              correlationId: pgQr.correlationId,
            });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            code: pgQr.code,
            eventId: pgQr.eventId,
            correlationId: pgQr.correlationId,
            order: pgQr.order,
            pass: pgQr.pass,
          });
          return;
        }
        const result = verifyRiderQr({
          qrToken: String(body.qrToken || ''),
          riderId: user.id,
          expectedPickupPointId: body.pickupPointId ? String(body.pickupPointId) : undefined,
          expectedBatchId: body.batchId ? String(body.batchId) : undefined,
          correlationId,
        });
        if (!result.ok) {
          sendJson(res, result.status, {
            error: result.error,
            code: result.code,
            eventId: result.eventId,
            correlationId: result.correlationId,
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          code: result.code,
          eventId: result.eventId,
          correlationId: result.correlationId,
          order: result.order,
        });
        return;
      }
    }

    // ---- Restaurant Portal APIs ----
    if (p.startsWith('/api/restaurant/')) {
      const user = await requirePortalRole(req, res, ['restaurant']);
      if (!user) return;
      const restId = user.restaurantId || 'REST-01';
      const today = todayDateStr();

      if (method === 'GET' && p === '/api/restaurant/dashboard') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await restaurantRepository.getDashboard({ id: user.id, name: user.name, restaurantId: restId }));
          return;
        }
        const ops = loadPortalOps();
        const restOrders = ops.orders.filter((o) => o.restaurantId === restId);
        const todayOrders = restOrders.filter((o) => o.mealDate === today);
        const mealPrepCounts: Record<string, number> = {};
        const pickupPackingCounts: Record<string, number> = {};
        for (const o of todayOrders) {
          if (o.status !== 'cancelled' && o.status !== 'skipped') {
            mealPrepCounts[o.dishName] = (mealPrepCounts[o.dishName] || 0) + 1;
            pickupPackingCounts[o.pickupPointName] = (pickupPackingCounts[o.pickupPointName] || 0) + 1;
          }
        }
        const ksPricing = getActiveJsonPricingConfig();
        sendJson(res, 200, {
          profile: { id: user.id, name: user.name, restaurantId: restId },
          mealSlots: ops.mealSlots,
          assignedMenu: getPublishedCampusDishes(),
          todayOrders,
          historyOrders: restOrders.filter((o) => o.mealDate !== today || o.status === 'delivered'),
          summary: {
            confirmed: todayOrders.filter((o) => !['cancelled', 'skipped'].includes(o.status)).length,
            cancelled: todayOrders.filter((o) => o.status === 'cancelled').length,
            skipped: todayOrders.filter((o) => o.status === 'skipped').length,
          },
          mealPrepCounts,
          pickupPackingCounts,
          financials: buildRestaurantFinancials(ops.orders, restId, ksPricing, today),
        });
        return;
      }

      if (method === 'PATCH' && p === '/api/restaurant/orders/status') {
        const body = await readJsonBody(req);
        const orderId = String(body.orderId || '');
        const status = body.status as OrderStatus;
        const allowed: OrderStatus[] = ['confirmed', 'preparing', 'packed', 'ready_for_dispatch', 'handed_over'];
        if (!allowed.includes(status)) {
          sendJson(res, 400, { error: 'Invalid kitchen order status.' });
          return;
        }
        if (isPostgresEnabled()) {
          const updated = await restaurantRepository.updateOrderStatus(restId, orderId, status);
          if (!updated) {
            sendJson(res, 404, { error: 'Order not found for this restaurant.' });
            return;
          }
          sendJson(res, 200, { order: updated });
          return;
        }
        const ops = loadPortalOps();
        const order = ops.orders.find((o) => o.orderId === orderId && o.restaurantId === restId);
        if (!order) {
          sendJson(res, 404, { error: 'Order not found for this restaurant.' });
          return;
        }
        order.status = status;
        savePortalOps(ops);
        sendJson(res, 200, { order });
        return;
      }

      if (method === 'POST' && p === '/api/restaurant/menu') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const category = String(body.category || 'Main Course').trim();
        const description = String(body.description || '').trim();
        const campusPriceInr = Number(body.campusPriceInr ?? 0);
        const isVeg = body.isVeg !== false;
        const imageUrl = body.imageUrl ? String(body.imageUrl).trim() : undefined;

        if (name.length < 2) {
          sendJson(res, 400, { error: 'Dish name must be at least 2 characters.' });
          return;
        }
        if (!Number.isFinite(campusPriceInr) || campusPriceInr < 20 || campusPriceInr > 2000) {
          sendJson(res, 400, { error: 'Campus price must be between ₹20 and ₹2,000.' });
          return;
        }

        if (isPostgresEnabled()) {
          const item = await campusMenuRepository.upsertItem({
            partnerId: restId,
            swiggyRestaurantId: restId,
            restaurantName: user.name,
            swiggyItemId: `CUSTOM-${Date.now()}`,
            name,
            category,
            description,
            isVeg,
            campusPriceInr,
            imageUrl,
            enabled: true,
            published: true,
          });
          sendJson(res, 201, { item });
          return;
        }

        const item = upsertCampusMenuItem({
          partnerId: restId,
          swiggyRestaurantId: restId,
          restaurantName: user.name,
          swiggyItemId: `CUSTOM-${Date.now()}`,
          name,
          category,
          description,
          isVeg,
          campusPriceInr,
          imageUrl,
          enabled: true,
          published: true,
        });
        sendJson(res, 201, { item });
        return;
      }

      if (method === 'PATCH' && p === '/api/restaurant/menu') {
        const body = await readJsonBody(req);
        const campusMenuId = String(body.campusMenuId || '').trim();
        if (!campusMenuId) {
          sendJson(res, 400, { error: 'campusMenuId is required.' });
          return;
        }
        const patch: {
          name?: string;
          category?: string;
          description?: string;
          isVeg?: boolean;
          campusPriceInr?: number;
          enabled?: boolean;
          published?: boolean;
        } = {};
        if (typeof body.name === 'string' && body.name.trim().length >= 2) patch.name = body.name.trim();
        if (typeof body.category === 'string' && body.category.trim()) patch.category = body.category.trim();
        if (typeof body.description === 'string') patch.description = body.description.trim();
        if (typeof body.isVeg === 'boolean') patch.isVeg = body.isVeg;
        if (typeof body.enabled === 'boolean') {
          patch.enabled = body.enabled;
          patch.published = body.enabled;
        }
        if (body.campusPriceInr !== undefined) {
          const price = Number(body.campusPriceInr);
          if (!Number.isFinite(price) || price < 20 || price > 2000) {
            sendJson(res, 400, { error: 'Campus price must be between ₹20 and ₹2,000.' });
            return;
          }
          patch.campusPriceInr = price;
        }

        if (isPostgresEnabled()) {
          const updated = await campusMenuRepository.patchItem(campusMenuId, patch);
          if (!updated.ok) {
            sendJson(res, updated.status, { error: updated.error });
            return;
          }
          sendJson(res, 200, { item: updated.entry });
          return;
        }

        const updated = updateCampusMenuItem(campusMenuId, patch);
        if (!updated) {
          sendJson(res, 404, { error: 'Menu item not found.' });
          return;
        }
        sendJson(res, 200, { item: updated });
        return;
      }
    }

    // ---- Normal Campus Operations Admin APIs ----
    if (p.startsWith('/api/admin/')) {
      const user = await requirePortalRole(req, res, ['admin']);
      if (!user) return;

      if (method === 'GET' && p === '/api/admin/financials') {
        const filters = {
          startDate: url.searchParams.get('startDate') || undefined,
          endDate: url.searchParams.get('endDate') || undefined,
          campus: url.searchParams.get('campus') || undefined,
          restaurantId: url.searchParams.get('restaurantId') || undefined,
          vegFilter: (url.searchParams.get('vegFilter') as 'all' | 'veg' | 'nonveg' | null) || 'all',
        };
        const today = todayDateStr();
        if (isPostgresEnabled()) {
          const [ov, pricing] = await Promise.all([
            adminRepository.getOverview({ id: user.id, name: user.name, email: user.email }),
            pricingRepository.getActiveConfig(),
          ]);
          const orderInputs = ov.orders.map((o) => ({
            ...o,
            amountInr: Number(o.amountInr),
            addonPriceInr: Number((o as { addonPriceInr?: string | number }).addonPriceInr || 0),
          }));
          sendJson(res, 200, buildAdminFinancials(orderInputs, ov.pickupPoints, pricing, today, filters));
          return;
        }
        const ops = loadPortalOps();
        const pricing = getActiveJsonPricingConfig();
        sendJson(res, 200, buildAdminFinancials(ops.orders, ops.pickupPoints, pricing, today, filters));
        return;
      }

      if (method === 'GET' && p === '/api/admin/overview') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await adminRepository.getOverview({ id: user.id, name: user.name, email: user.email }));
          return;
        }
        const portalUsers = loadPortalUsers();
        const safeUsers = portalUsers.map(({ passwordHash: _omit, ...u }) => u);
        const today = todayDateStr();
        const batches = syncBatchesForDate(today);
        const refreshedOps = loadPortalOps();
        const riders = safeUsers
          .filter((u) => u.role === 'rider')
          .map((u) => ({ ...u, availability: refreshedOps.riderAvailability[u.id] || 'online' }));
        const todayOrders = refreshedOps.orders.filter((o) => o.mealDate === today && o.status !== 'skipped' && o.status !== 'cancelled');
        sendJson(res, 200, {
          admin: { id: user.id, name: user.name, email: user.email },
          istClock: getIstClock(),
          demandSummary: computeDemandSummary(today),
          batches,
          riders,
          failedHandovers: refreshedOps.failedHandovers,
          deliveryEvents: refreshedOps.deliveryEvents.slice(0, 100),
          kitchenStats: {
            total: todayOrders.length,
            packed: todayOrders.filter((o) => ['packed', 'ready_for_dispatch', 'handed_over', 'delivered'].includes(o.status)).length,
            ready: todayOrders.filter((o) => ['ready_for_dispatch', 'handed_over', 'delivered'].includes(o.status)).length,
            delivered: todayOrders.filter((o) => o.status === 'delivered').length,
          },
          users: safeUsers,
          subscriptions: Object.values(refreshedOps.subscriptions),
          orders: refreshedOps.orders,
          pickupPoints: refreshedOps.pickupPoints,
          mealSlots: refreshedOps.mealSlots,
          inquiries: refreshedOps.inquiries,
        });
        return;
      }

      const adminExMatch = p.match(/^\/api\/admin\/orders\/([^/]+)\/exception$/);
      if (method === 'POST' && adminExMatch) {
        const orderId = decodeURIComponent(adminExMatch[1]);
        const body = await readJsonBody(req);
        const reason = String(body.reason || '');
        const correlationId = makeCorrelationId(req.headers['x-correlation-id']);
        if (isPostgresEnabled()) {
          const pgEx = await adminRepository.recordExceptionTx({
            orderId,
            reason,
            actor: user.email,
            ip: getClientIp(req),
            correlationId,
          });
          if (!pgEx.ok) {
            sendJson(res, pgEx.status, { error: pgEx.error });
            return;
          }
          sendJson(res, 200, pgEx);
          return;
        }
        if (reason.trim().length < 5) {
          sendJson(res, 400, { error: 'Exception reason must be at least 5 characters.' });
          return;
        }
        const ops = loadPortalOps();
        const ord = ops.orders.find((o) => o.orderId === orderId);
        if (!ord) {
          sendJson(res, 404, { error: 'Order not found.' });
          return;
        }
        const eventId = `EVT-${crypto.randomUUID()}`;
        ops.deliveryEvents.unshift({
          eventId,
          orderId: ord.orderId,
          studentId: ord.studentId,
          riderId: ord.riderId,
          actorId: user.email,
          actorRole: 'admin',
          pickupPointId: ord.pickupPointId,
          mealDate: ord.mealDate,
          slotId: ord.slotId,
          result: 'rejected',
          errorCode: 'OPS_EXCEPTION_LOGGED',
          failureReason: reason.trim(),
          correlationId,
          createdAt: new Date().toISOString(),
        });
        savePortalOps(ops);
        appendSecurityAudit({
          actor: user.email,
          action: 'OPS_DELIVERY_EXCEPTION',
          outcome: 'success',
          ip: getClientIp(req),
          detail: `Logged delivery exception for ${ord.orderId}: ${reason.trim()}`,
        });
        sendJson(res, 200, { ok: true, eventId, correlationId });
        return;
      }

      if (method === 'POST' && p === '/api/admin/batches/assign') {
        const body = await readJsonBody(req);
        const batchId = String(body.batchId || '').trim();
        const riderId = String(body.riderId || '').trim();
        if (!batchId || !riderId) {
          sendJson(res, 400, { error: 'batchId and riderId are required.' });
          return;
        }
        if (isPostgresEnabled()) {
          const pgB = await adminRepository.assignBatchTx(batchId, riderId, user.email);
          if (!pgB.ok) {
            sendJson(res, pgB.status, { error: pgB.error });
            return;
          }
          sendJson(res, 200, { batch: pgB.batch });
          return;
        }
        const portalUsers = loadPortalUsers();
        const validRider = portalUsers.find((u) => u.id === riderId && u.role === 'rider' && u.status === 'active');
        if (!validRider) {
          sendJson(res, 404, { error: 'Active rider not found.' });
          return;
        }
        const assigned = assignBatchToRider(batchId, riderId);
        if (!assigned.ok) {
          sendJson(res, assigned.status, { error: assigned.error });
          return;
        }
        appendSecurityAudit({
          actor: user.email,
          action: 'BATCH_ASSIGNED',
          outcome: 'success',
          ip: getClientIp(req),
          detail: `Assigned ${batchId} to rider ${riderId}.`,
        });
        sendJson(res, 200, { batch: assigned.batch });
        return;
      }

      if (method === 'POST' && p === '/api/admin/demand-lock') {
        const body = await readJsonBody(req);
        const mealDate = String(body.mealDate || todayDateStr());
        if (isPostgresEnabled()) {
          sendJson(res, 200, await adminRepository.lockDemandBatchTx(mealDate));
          return;
        }
        const locked = runDemandLock(mealDate);
        sendJson(res, 200, locked);
        return;
      }

      if (method === 'POST' && p === '/api/admin/pickup-points') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const zone = String(body.zone || '').trim();
        if (!name) {
          sendJson(res, 400, { error: 'Pickup point name is required.' });
          return;
        }
        if (isPostgresEnabled()) {
          sendJson(res, 201, await adminRepository.createPickupPoint(name, zone));
          return;
        }
        const ops = loadPortalOps();
        const pp = {
          id: `PP-${Date.now().toString().slice(-4)}`,
          name,
          zone: zone || 'Campus Zone',
          active: true,
          batchCode: `B-${210 + ops.pickupPoints.length}`,
        };
        ops.pickupPoints.push(pp);
        savePortalOps(ops);
        sendJson(res, 201, { pickupPoint: pp, pickupPoints: ops.pickupPoints });
        return;
      }

      if (method === 'PATCH' && p === '/api/admin/meal-slots') {
        const body = await readJsonBody(req);
        const slotId = String(body.slotId || '');
        if (isPostgresEnabled()) {
          const updatedSlots = await adminRepository.updateMealSlot(slotId, {
            cutoffTime: typeof body.cutoffTime === 'string' ? body.cutoffTime : undefined,
            deliveryWindow: typeof body.deliveryWindow === 'string' ? body.deliveryWindow : undefined,
            active: typeof body.active === 'boolean' ? body.active : undefined,
          });
          if (!updatedSlots) {
            sendJson(res, 404, { error: 'Meal slot not found.' });
            return;
          }
          sendJson(res, 200, { mealSlots: updatedSlots });
          return;
        }
        const ops = loadPortalOps();
        const slot = ops.mealSlots.find((s) => s.id === slotId);
        if (!slot) {
          sendJson(res, 404, { error: 'Meal slot not found.' });
          return;
        }
        if (typeof body.cutoffTime === 'string') slot.cutoffTime = body.cutoffTime;
        if (typeof body.deliveryWindow === 'string') slot.deliveryWindow = body.deliveryWindow;
        if (typeof body.active === 'boolean') slot.active = body.active;
        savePortalOps(ops);
        sendJson(res, 200, { mealSlots: ops.mealSlots });
        return;
      }
    }

    // ---- Super Admin Auth & Protected APIs ----
    if (method === 'POST' && p === '/api/super-admin/login') {
      const body = await readJsonBody(req);
      const uname = String(body.username || '');
      const pass = String(body.password || '');
      if (isPostgresEnabled()) {
        const ip = getClientIp(req);
        const sa = await authRepository.ensureSuperAdminSeeded();
        if (!sa) {
          sendJson(res, 503, { error: 'Super Admin credentials are not configured on the server (set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD).' });
          return;
        }
        const saRateKey = buildRateLimitKey('super_admin', uname || sa.username, ip);
        if (isRateLimited(saRateKey).limited) {
          await recordAudit(req, uname || 'unknown', 'LOGIN_RATE_LIMITED', 'blocked', 'Exceeded 5 failed login attempts in 15 minutes.');
          sendJson(res, 429, { error: 'Too many failed login attempts. Try again in 15 minutes.' });
          return;
        }
        if (uname.trim() !== sa.username || !verifyPasswordScrypt(pass, sa.passwordHash)) {
          recordFailedAttempt(saRateKey);
          await recordAudit(req, uname || 'unknown', 'LOGIN_FAILED', 'failure', 'Invalid Super Admin credentials.');
          sendJson(res, 401, { error: 'Invalid Super Admin credentials.' });
          return;
        }
        resetRateLimit(saRateKey, buildRateLimitKey('super_admin', sa.username, ip));
        const token = await authRepository.createSession({
          userId: sa.id,
          role: 'super_admin',
          ip,
          ttlMs: 8 * 60 * 60 * 1000,
        });
        await recordAudit(req, sa.username, 'LOGIN_SUCCESS', 'success', 'Signed in.');
        sendJson(
          res,
          200,
          { authenticated: true, username: sa.username, role: 'super_admin' },
          { 'Set-Cookie': buildSessionCookie(token, req, 8 * 60 * 60) }
        );
        return;
      }
      const result = attemptSuperAdminLogin(uname, pass, req);
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      sendJson(
        res,
        200,
        {
          authenticated: true,
          username: result.username,
          role: 'super_admin',
        },
        result.cookie ? { 'Set-Cookie': result.cookie } : undefined
      );
      return;
    }

    if (method === 'POST' && p === '/api/super-admin/demo-login') {
      const demoCfg = getDemoAccountsConfig();
      if (!demoCfg.enabled) {
        sendJson(res, 403, { error: 'Super Admin demo login is disabled in this environment.' });
        return;
      }
      if (isPostgresEnabled()) {
        const ip = getClientIp(req);
        let sa = await authRepository.ensureSuperAdminSeeded();
        if (!sa) {
          sa = await authRepository.findUserByIdentifier('sa-demo');
        }
        if (!sa) {
          sendJson(res, 503, { error: 'Super Admin demo account is unavailable.' });
          return;
        }
        const token = await authRepository.createSession({
          userId: sa.id,
          role: 'super_admin',
          ip,
          ttlMs: 8 * 60 * 60 * 1000,
        });
        await recordAudit(req, sa.username, 'SUPER_ADMIN_DEMO_LOGIN', 'success', '1-click Super Admin demo sign-in.');
        sendJson(
          res,
          200,
          { authenticated: true, isDemo: true, username: sa.username, role: 'super_admin' },
          { 'Set-Cookie': buildSessionCookie(token, req, 8 * 60 * 60) }
        );
        return;
      }
      const result = attemptSuperAdminDemoLogin(req);
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      sendJson(
        res,
        200,
        { authenticated: true, isDemo: true, username: result.username, role: 'super_admin' },
        result.cookie ? { 'Set-Cookie': result.cookie } : undefined
      );
      return;
    }

    if (method === 'POST' && p === '/api/super-admin/logout') {
      if (isPostgresEnabled()) {
        const token = parseCookies(req)[SA_COOKIE_NAME];
        if (token) await authRepository.deleteSession(token);
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildSessionCookie('', req, 0) });
        return;
      }
      const clearCookie = logoutSuperAdmin(req);
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
      return;
    }

    if (p.startsWith('/api/super-admin/')) {
      const auth = await resolveSuperAdmin(req);
      if (!auth) {
        sendJson(res, 401, { error: 'Super Admin authentication required.' });
        return;
      }
      const ip = getClientIp(req);

      if (method === 'GET' && p === '/api/super-admin/me') {
        const sess = auth.session as { expiresAt: number; isDemo?: boolean };
        sendJson(res, 200, {
          authenticated: true,
          isDemo: Boolean(sess.isDemo || auth.account.username === 'sa-demo'),
          username: auth.account.username,
          role: 'super_admin',
          lastLoginAt: auth.account.lastLoginAt || null,
          expiresAt: new Date(auth.session.expiresAt).toISOString(),
        });
        return;
      }

      if (method === 'POST' && p === '/api/super-admin/rotate-password') {
        const body = await readJsonBody(req);
        const resRot = rotateSuperAdminPassword(
          auth.account.username,
          String(body.currentPassword || ''),
          String(body.newPassword || ''),
          ip
        );
        if (!resRot.ok) {
          sendJson(res, 400, { error: resRot.error });
          return;
        }
        sendJson(res, 200, { ok: true, mustRotatePassword: false });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/financials') {
        const today = todayDateStr();
        if (isPostgresEnabled()) {
          const [ov, pricing, versionHistory, auditRows] = await Promise.all([
            adminRepository.getOverview({ id: 'SA', name: 'Super Admin', email: 'sa@campusmeals.local' }),
            pricingRepository.getActiveConfig(),
            pricingRepository.listVersions(),
            superAdminRepository.listAuditLogs(),
          ]);
          const orderInputs = ov.orders.map((o: typeof ov.orders[number]) => ({
            ...o,
            amountInr: Number(o.amountInr),
            addonPriceInr: Number((o as { addonPriceInr?: string | number }).addonPriceInr || 0),
          }));
          const base = buildAdminFinancials(orderInputs, ov.pickupPoints, pricing, today, {});
          sendJson(res, 200, {
            ...base,
            pricingConfig: pricing,
            versionHistory,
            financialAuditLogs: auditRows
              .filter((a: typeof auditRows[number]) => /PRICING|FINANCIAL|SUBSCRIPTION|WALLET/i.test(a.action))
              .slice(0, 30),
          });
          return;
        }
        const ops = loadPortalOps();
        const pricing = getActiveJsonPricingConfig();
        const versionHistory = loadJsonPricingHistory();
        const auditRows = loadSecurityAudit();
        const base = buildAdminFinancials(ops.orders, ops.pickupPoints, pricing, today, {});
        sendJson(res, 200, {
          ...base,
          pricingConfig: pricing,
          versionHistory,
          financialAuditLogs: auditRows
            .filter((a) => /PRICING|FINANCIAL|SUBSCRIPTION|WALLET/i.test(a.action))
            .slice(0, 30),
        });
        return;
      }

      if (method === 'POST' && p === '/api/super-admin/pricing') {
        const body = await readJsonBody(req);
        const current = isPostgresEnabled()
          ? await pricingRepository.getActiveConfig()
          : getActiveJsonPricingConfig();
        const nextRes = validateAndBuildNextPricingConfig(current, body as Record<string, unknown>, auth.account.username);
        if (!nextRes.ok) {
          sendJson(res, 400, { error: nextRes.error });
          return;
        }
        if (isPostgresEnabled()) {
          const history = await pricingRepository.saveNewVersion(nextRes.config);
          await recordAudit(
            req,
            auth.account.username,
            'PRICING_CONFIG_UPDATED',
            'success',
            `Published pricing v${nextRes.config.version}: ${nextRes.config.note}`
          );
          sendJson(res, 200, { ok: true, pricingConfig: nextRes.config, versionHistory: history });
          return;
        }
        const history = saveJsonPricingVersion(nextRes.config);
        appendSecurityAudit({
          actor: auth.account.username,
          action: 'PRICING_CONFIG_UPDATED',
          outcome: 'success',
          ip: getClientIp(req),
          detail: `Published pricing v${nextRes.config.version}: ${nextRes.config.note}`,
        });
        sendJson(res, 200, { ok: true, pricingConfig: nextRes.config, versionHistory: history });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/qr-audit') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await superAdminRepository.getQrAuditOverview());
          return;
        }
        const ops = loadPortalOps();
        const safePasses = ops.qrPasses.map((p) => ({
          passId: p.passId,
          orderId: p.orderId,
          studentId: p.studentId,
          tokenPrefix: p.tokenPrefix,
          mealDate: p.mealDate,
          slotId: p.slotId,
          batchId: p.batchId || null,
          pickupPointId: p.pickupPointId,
          status: resolveEffectiveQrStatus(p.status, p.validUntil),
          validFrom: p.validFrom,
          validUntil: p.validUntil,
          createdAt: p.createdAt,
          revokedAt: p.revokedAt || null,
          revokedReason: p.revokedReason || null,
          redeemedAt: p.redeemedAt || null,
          redeemedByRiderId: p.redeemedByRiderId || null,
        }));
        const events = ops.deliveryEvents;
        sendJson(res, 200, {
          summary: {
            totalPasses: safePasses.length,
            activePasses: safePasses.filter((p) => p.status === 'active').length,
            redeemedPasses: safePasses.filter((p) => p.status === 'redeemed').length,
            revokedPasses: safePasses.filter((p) => p.status === 'revoked').length,
            expiredPasses: safePasses.filter((p) => p.status === 'expired').length,
            rejectedAttempts: events.filter((e) => e.result === 'rejected').length,
            duplicateAttempts: events.filter((e) => e.errorCode === 'ALREADY_REDEEMED').length,
            invalidAttempts: events.filter((e) => e.errorCode === 'INVALID_QR').length,
            overrideEvents: events.filter((e) => e.result === 'override').length,
          },
          passes: safePasses,
          events,
          orders: ops.orders.map((o) => ({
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
            verifiedByRiderId: o.verifiedByRiderId || null,
            qrVerifiedAt: o.qrVerifiedAt || null,
          })),
        });
        return;
      }

      if (method === 'POST' && p === '/api/super-admin/qr-override') {
        const body = await readJsonBody(req);
        const orderId = String(body.orderId || '').trim();
        const action = body.action === 'revoke_pass' ? 'revoke_pass' : body.action === 'mark_delivered' ? 'mark_delivered' : null;
        const reason = String(body.reason || '').trim();
        const correlationId = makeCorrelationId(req.headers['x-correlation-id']);
        if (!orderId || !action) {
          sendJson(res, 400, { error: 'orderId and valid action (mark_delivered | revoke_pass) are required.' });
          return;
        }
        if (reason.length < 10) {
          sendJson(res, 400, { error: 'Super Admin override requires a mandatory reason of at least 10 characters.' });
          return;
        }
        if (isPostgresEnabled()) {
          const pgOv = await superAdminRepository.manualHandoverOverrideTx({
            orderId,
            action,
            reason,
            actor: auth.account.username,
            ip,
            correlationId,
          });
          if (!pgOv.ok) {
            sendJson(res, pgOv.status, { error: pgOv.error });
            return;
          }
          sendJson(res, 200, pgOv);
          return;
        }
        const ops = loadPortalOps();
        const ord = ops.orders.find((o) => o.orderId === orderId);
        if (!ord) {
          sendJson(res, 404, { error: 'Order not found.' });
          return;
        }
        if (action === 'mark_delivered') {
          if (ord.status === 'delivered') {
            sendJson(res, 409, { error: 'Order is already marked delivered.' });
            return;
          }
          ord.status = 'delivered';
          ord.qrVerifiedAt = new Date().toISOString();
          ord.verifiedByRiderId = `SA:${auth.account.username}`;
          revokeJsonQrPassesForOrder(ops, ord.orderId, `super_admin_mark_delivered:${reason}`, auth.account.username, 'super_admin', correlationId);
        } else {
          revokeJsonQrPassesForOrder(ops, ord.orderId, `super_admin_override:${reason}`, auth.account.username, 'super_admin', correlationId);
        }
        const eventId = `EVT-${crypto.randomUUID()}`;
        ops.deliveryEvents.unshift({
          eventId,
          orderId: ord.orderId,
          studentId: ord.studentId,
          riderId: ord.riderId,
          actorId: auth.account.username,
          actorRole: 'super_admin',
          pickupPointId: ord.pickupPointId,
          mealDate: ord.mealDate,
          slotId: ord.slotId,
          result: 'override',
          errorCode: action.toUpperCase(),
          failureReason: reason,
          correlationId,
          createdAt: new Date().toISOString(),
        });
        savePortalOps(ops);
        appendSecurityAudit({
          actor: auth.account.username,
          action: `SA_QR_OVERRIDE_${action.toUpperCase()}`,
          outcome: 'success',
          ip,
          detail: `Super Admin override (${action}) on ${ord.orderId}: ${reason}`,
        });
        sendJson(res, 200, { ok: true, eventId, correlationId, orderId: ord.orderId, action });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/overview') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await superAdminRepository.getOverview());
          return;
        }
        const db = loadDb();
        const ent = loadEnterpriseStore();
        const audit = loadSecurityAudit();
        const mcp = getMcpStatus();
        sendJson(res, 200, {
          mcp,
          partnersCount: db.partners.length,
          approvedPartnersCount: db.partners.filter((pt) => pt.status === 'Approved').length,
          shortlistedCount: db.shortlisted.length,
          publishedMenusCount: Object.values(db.syncedMenus).reduce((sum, r) => sum + r.publishedItems.length, 0),
          usersByRole: {
            student: ent.users.filter((u) => u.role === 'student').length,
            rider: ent.users.filter((u) => u.role === 'rider').length,
            restaurant: ent.users.filter((u) => u.role === 'restaurant').length,
            admin: ent.users.filter((u) => u.role === 'admin').length,
          },
          auditCount: audit.length,
          mcpLogsCount: db.activityLogs.length,
          settings: ent.settings,
        });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/users') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, { users: await superAdminRepository.listUsers() });
          return;
        }
        const ent = loadEnterpriseStore();
        sendJson(res, 200, { users: ent.users });
        return;
      }

      const userPatchMatch = p.match(/^\/api\/super-admin\/users\/([^/]+)$/);
      if (method === 'PATCH' && userPatchMatch) {
        const id = decodeURIComponent(userPatchMatch[1]);
        const body = await readJsonBody(req);
        if (body.status !== 'active' && body.status !== 'suspended') {
          sendJson(res, 400, { error: 'Invalid status. Expected "active" or "suspended".' });
          return;
        }
        if (isPostgresEnabled()) {
          const pgRes = await superAdminRepository.updateUserStatus(id, body.status, auth.account.username, ip);
          if (!pgRes) {
            sendJson(res, 404, { error: 'User not found.' });
            return;
          }
          sendJson(res, 200, pgRes);
          return;
        }
        const ent = loadEnterpriseStore();
        const user = ent.users.find((u) => u.id === id);
        if (!user) {
          sendJson(res, 404, { error: 'User not found.' });
          return;
        }
        if (body.status === 'active' || body.status === 'suspended') {
          user.status = body.status;
          user.lastActiveAt = new Date().toISOString();
          saveEnterpriseStore(ent);
          appendSecurityAudit({
            actor: auth.account.username,
            action: 'USER_STATUS_CHANGED',
            outcome: 'success',
            ip,
            detail: `Set ${user.id} (${user.role}) status to ${user.status}.`,
          });
        }
        sendJson(res, 200, { user, users: ent.users });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/orders') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, await superAdminRepository.getOrdersReadiness());
          return;
        }
        const db = loadDb();
        const ent = loadEnterpriseStore();
        sendJson(res, 200, {
          cutoffTime: ent.settings.cutoffTime,
          maxBatchCapacity: ent.settings.maxBatchCapacity,
          approvedPartners: db.partners.filter((pt) => pt.status === 'Approved'),
          syncedMenus: db.syncedMenus,
          note: 'Live partner & menu readiness from server state; student/rider night batch execution runs in the Campus Midnight Kitchen prototype.',
        });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/settings') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, { settings: await superAdminRepository.ensureSettings() });
          return;
        }
        const ent = loadEnterpriseStore();
        sendJson(res, 200, { settings: ent.settings });
        return;
      }

      if (method === 'PATCH' && p === '/api/super-admin/settings') {
        const body = await readJsonBody(req);
        if (body.maxBatchCapacity !== undefined && (typeof body.maxBatchCapacity !== 'number' || body.maxBatchCapacity <= 0)) {
          sendJson(res, 400, { error: 'maxBatchCapacity must be a positive number.' });
          return;
        }
        if (isPostgresEnabled()) {
          const updated = await superAdminRepository.updateSettings(
            {
              ...(typeof body.campusName === 'string' && body.campusName.trim() ? { campusName: body.campusName.trim() } : {}),
              ...(typeof body.cutoffTime === 'string' && body.cutoffTime.trim() ? { cutoffTime: body.cutoffTime.trim() } : {}),
              ...(typeof body.maxBatchCapacity === 'number' && body.maxBatchCapacity > 0 ? { maxBatchCapacity: body.maxBatchCapacity } : {}),
              ...(typeof body.maintenanceMode === 'boolean' ? { maintenanceMode: body.maintenanceMode } : {}),
              ...(typeof body.requirePartnerApprovalBeforeSync === 'boolean'
                ? { requirePartnerApprovalBeforeSync: body.requirePartnerApprovalBeforeSync }
                : {}),
            },
            auth.account.username,
            ip
          );
          sendJson(res, 200, { settings: updated });
          return;
        }
        const ent = loadEnterpriseStore();
        if (typeof body.campusName === 'string' && body.campusName.trim()) {
          ent.settings.campusName = body.campusName.trim();
        }
        if (typeof body.cutoffTime === 'string' && body.cutoffTime.trim()) {
          ent.settings.cutoffTime = body.cutoffTime.trim();
        }
        if (typeof body.maxBatchCapacity === 'number' && body.maxBatchCapacity > 0) {
          ent.settings.maxBatchCapacity = body.maxBatchCapacity;
        }
        if (typeof body.maintenanceMode === 'boolean') {
          ent.settings.maintenanceMode = body.maintenanceMode;
        }
        if (typeof body.requirePartnerApprovalBeforeSync === 'boolean') {
          ent.settings.requirePartnerApprovalBeforeSync = body.requirePartnerApprovalBeforeSync;
        }
        ent.settings.updatedAt = new Date().toISOString();
        saveEnterpriseStore(ent);
        appendSecurityAudit({
          actor: auth.account.username,
          action: 'SYSTEM_SETTINGS_UPDATED',
          outcome: 'success',
          ip,
          detail: `Updated settings (cutoff=${ent.settings.cutoffTime}, maintenance=${ent.settings.maintenanceMode}).`,
        });
        sendJson(res, 200, { settings: ent.settings });
        return;
      }

      if (method === 'GET' && p === '/api/super-admin/audit-logs') {
        if (isPostgresEnabled()) {
          sendJson(res, 200, { logs: await superAdminRepository.listAuditLogs() });
          return;
        }
        sendJson(res, 200, { logs: loadSecurityAudit() });
        return;
      }

      sendJson(res, 404, { error: `Unknown Super Admin API route: ${method} ${p}` });
      return;
    }

    // ---- MCP Auth & Connection (Admin or Super Admin) ----
    if (p.startsWith('/api/mcp/') && p !== '/api/mcp/oauth/callback') {
      if (!(await requireAdminOrSuperAdmin(req, res))) return;
    }
    if (p.startsWith('/api/campus/')) {
      if (!(await requireAdminOrSuperAdmin(req, res))) return;
    }
    if (method === 'GET' && p === '/api/mcp/status') {
      sendJson(res, 200, getMcpStatus());
      return;
    }

    if (method === 'GET' && p === '/api/mcp/oauth/start') {
      const redirectUri = getRedirectUri(req);
      const result = await startOAuthPkce(redirectUri);
      sendJson(res, 200, { ...result, redirectUri });
      return;
    }

    if (method === 'GET' && p === '/api/mcp/oauth/callback') {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const oauthError = url.searchParams.get('error');
      const oauthErrorDesc = url.searchParams.get('error_description');

      if (oauthError) {
        sendHtml(
          res,
          400,
          `<!doctype html><html><body style="font-family:sans-serif;padding:32px;color:#282C3F">
            <h2>Swiggy MCP Authorization Denied</h2>
            <p>${oauthError}: ${oauthErrorDesc || ''}</p>
            <script>if(window.opener){window.opener.postMessage({type:'swiggy-mcp-oauth',ok:false,error:${JSON.stringify(oauthError)}},'*');window.close();}</script>
          </body></html>`
        );
        return;
      }

      if (!code || !state) {
        sendHtml(res, 400, '<h2>Missing code or state parameter.</h2>');
        return;
      }

      try {
        await completeOAuthPkce(code, state);
      } catch (err) {
        const msg = (err as Error).message || 'OAuth callback failed.';
        const isClientErr = msg.includes('Invalid or expired OAuth state') || msg.includes('not found');
        sendHtml(
          res,
          isClientErr ? 400 : 502,
          `<!doctype html><html><body style="font-family:sans-serif;padding:32px;color:#282C3F">
            <h2>Swiggy MCP Authorization Failed</h2>
            <p>${isClientErr ? 'Invalid or expired OAuth state parameter.' : 'OAuth token exchange failed.'}</p>
          </body></html>`
        );
        return;
      }
      sendHtml(
        res,
        200,
        `<!doctype html><html><body style="font-family:sans-serif;padding:32px;color:#282C3F">
          <h2 style="color:#FC8019">Swiggy MCP Connected</h2>
          <p>OAuth 2.1 PKCE token exchange succeeded. You can close this window and return to Campus Meals Admin.</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'swiggy-mcp-oauth', ok: true }, '*');
              setTimeout(() => window.close(), 400);
            } else {
              window.location.href = '/#admin-mcp';
            }
          </script>
        </body></html>`
      );
      return;
    }

    if (method === 'POST' && p === '/api/mcp/token') {
      const body = await readJsonBody(req);
      const accessToken = String(body.accessToken || '');
      const refreshToken = body.refreshToken ? String(body.refreshToken) : undefined;
      await setManualToken(accessToken, refreshToken);
      sendJson(res, 200, getMcpStatus());
      return;
    }

    if (method === 'POST' && p === '/api/mcp/disconnect') {
      await disconnectMcp();
      await auditIfSuperAdmin(req, 'MCP_DISCONNECTED', 'Cleared Swiggy MCP tokens and session.');
      sendJson(res, 200, getMcpStatus());
      return;
    }

    if (method === 'POST' && p === '/api/mcp/connect') {
      const result = await initializeAndListTools();
      auditIfSuperAdmin(req, 'MCP_SESSION_INITIALIZED', `Initialized MCP session (${result.tools.length} tools).`);
      sendJson(res, 200, { ...result, status: getMcpStatus() });
      return;
    }

    if (method === 'GET' && p === '/api/mcp/addresses') {
      const addresses = await fetchSwiggyAddresses();
      sendJson(res, 200, { addresses });
      return;
    }

    if (method === 'POST' && p === '/api/mcp/restaurants/search') {
      const body = await readJsonBody(req);
      const addressId = String(body.addressId || '').trim();
      const restaurantName = String(body.restaurantName || '').trim();
      const cuisine = String(body.cuisine || '').trim();
      const location = String(body.location || '').trim();
      const rawQuery = String(body.query || '').trim();
      const cursor = body.cursor ? String(body.cursor) : undefined;
      const offset = typeof body.offset === 'number' ? body.offset : undefined;
      const page = typeof body.page === 'number' ? body.page : undefined;

      const combinedQuery = [rawQuery, restaurantName, cuisine, location].filter(Boolean).join(' ').trim();
      if (!addressId) {
        sendJson(res, 400, { error: 'addressId is required by Swiggy MCP search_restaurants.' });
        return;
      }
      if (!combinedQuery) {
        sendJson(res, 400, { error: 'Enter a restaurant name, cuisine, or search query.' });
        return;
      }

      const result = await searchSwiggyRestaurants({ addressId, query: combinedQuery, offset, cursor, page });
      if (isPostgresEnabled()) {
        await mcpRepository.appendSearchHistory({
          id: `sh_${Date.now()}`,
          query: combinedQuery,
          cuisine: cuisine || undefined,
          location: location || undefined,
          addressId,
          resultCount: result.restaurants.length,
          success: true,
        });
      } else {
        const db = loadDb();
        db.searchHistory.unshift({
          id: `sh_${Date.now()}`,
          query: combinedQuery,
          cuisine: cuisine || undefined,
          location: location || undefined,
          addressId,
          resultCount: result.restaurants.length,
          success: true,
          timestamp: new Date().toISOString(),
        });
        db.searchHistory = db.searchHistory.slice(0, 25);
        saveDb(db);
      }

      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && p === '/api/mcp/restaurants/menu') {
      const body = await readJsonBody(req);
      const restaurantId = String(body.restaurantId || '').trim();
      const addressId = String(body.addressId || '').trim();
      const cursor = body.cursor ? String(body.cursor) : undefined;
      const page = typeof body.page === 'number' ? body.page : undefined;
      if (!restaurantId || !addressId) {
        sendJson(res, 400, { error: 'restaurantId and addressId are required.' });
        return;
      }
      const result = await fetchSwiggyRestaurantMenu({ restaurantId, addressId, cursor, page });
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && p === '/api/mcp/menu/search') {
      const body = await readJsonBody(req);
      const addressId = String(body.addressId || '').trim();
      const query = String(body.query || '').trim();
      const vegFilter = body.vegOnly ? 1 : undefined;
      if (!addressId || !query) {
        sendJson(res, 400, { error: 'addressId and query are required for search_menu.' });
        return;
      }
      const result = await searchSwiggyMenu({ addressId, query, vegFilter });
      sendJson(res, 200, result);
      return;
    }

    if (method === 'GET' && p === '/api/mcp/logs') {
      if (isPostgresEnabled()) {
        sendJson(res, 200, { logs: await mcpRepository.listActivityLogs() });
        return;
      }
      const db = loadDb();
      sendJson(res, 200, { logs: db.activityLogs });
      return;
    }

    // ---- Campus Meals Onboarding & Menu Sync ----
    // ---- Persistent Campus Menu Management (Admin / Super Admin) ----
    if (method === 'GET' && p === '/api/campus/menu') {
      if (isPostgresEnabled()) {
        sendJson(res, 200, { items: await campusMenuRepository.listAll() });
        return;
      }
      sendJson(res, 200, { items: loadCampusMenu() });
      return;
    }

    if (method === 'POST' && p === '/api/campus/menu/items') {
      const body = await readJsonBody(req);
      const itemInput = {
        partnerId: body.partnerId ? String(body.partnerId) : undefined,
        swiggyRestaurantId: String(body.swiggyRestaurantId || ''),
        restaurantName: String(body.restaurantName || 'Swiggy Partner'),
        swiggyItemId: String(body.swiggyItemId || ''),
        name: String(body.name || ''),
        category: body.category ? String(body.category) : undefined,
        description: body.description ? String(body.description) : undefined,
        isVeg: typeof body.isVeg === 'boolean' ? body.isVeg : undefined,
        originalSwiggyPriceInr: typeof body.originalSwiggyPriceInr === 'number' ? body.originalSwiggyPriceInr : undefined,
        campusPriceInr: typeof body.campusPriceInr === 'number' ? body.campusPriceInr : undefined,
        imageUrl: body.imageUrl ? String(body.imageUrl) : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
        published: typeof body.published === 'boolean' ? body.published : false,
      };
      const resUp = isPostgresEnabled()
        ? await campusMenuRepository.upsertItem(itemInput)
        : upsertCampusMenuItem(itemInput);
      if (!resUp.ok) {
        sendJson(res, 400, { error: resUp.error });
        return;
      }
      const sa = await resolveSuperAdmin(req);
      const pu = await resolvePortalUser(req);
      const actor = sa?.account.username || pu?.email || 'admin';
      await recordAudit(
        req,
        actor,
        'CAMPUS_MENU_ITEM_ADDED',
        'success',
        `Added/synced ${resUp.entry?.name} (${resUp.entry?.campusMenuId}) at ₹${resUp.entry?.campusPriceInr}.`
      );
      sendJson(res, 201, { entry: resUp.entry, items: (resUp as { items?: unknown }).items || (resUp as { menu?: unknown }).menu });
      return;
    }

    const campusMenuPatch = p.match(/^\/api\/campus\/menu\/items\/([^/]+)$/);
    if (method === 'PATCH' && campusMenuPatch) {
      const campusMenuId = decodeURIComponent(campusMenuPatch[1]);
      const body = await readJsonBody(req);
      const patchInput = {
        campusPriceInr: typeof body.campusPriceInr === 'number' ? body.campusPriceInr : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        published: typeof body.published === 'boolean' ? body.published : undefined,
      };
      const resPatch = isPostgresEnabled()
        ? await campusMenuRepository.patchItem(campusMenuId, patchInput)
        : updateCampusMenuItem(campusMenuId, patchInput);
      if (!resPatch.ok) {
        sendJson(res, resPatch.status, { error: resPatch.error });
        return;
      }
      const sa = await resolveSuperAdmin(req);
      const pu = await resolvePortalUser(req);
      const actor = sa?.account.username || pu?.email || 'admin';
      await recordAudit(
        req,
        actor,
        'CAMPUS_MENU_ITEM_UPDATED',
        'success',
        `Updated ${campusMenuId}: price=₹${resPatch.entry?.campusPriceInr}, enabled=${resPatch.entry?.enabled}, published=${resPatch.entry?.published}.`
      );
      sendJson(res, 200, { entry: resPatch.entry, items: (resPatch as { items?: unknown }).items || (resPatch as { menu?: unknown }).menu });
      return;
    }

    if (method === 'GET' && p === '/api/campus/state') {
      if (isPostgresEnabled()) {
        sendJson(res, 200, await mcpRepository.getCampusState());
        return;
      }
      const db = loadDb();
      sendJson(res, 200, db);
      return;
    }

    if (method === 'POST' && p === '/api/campus/shortlist') {
      const body = await readJsonBody(req);
      const swiggyRestaurantId = String(body.swiggyRestaurantId || '').trim();
      const name = String(body.name || '').trim();
      if (!swiggyRestaurantId || !name) {
        sendJson(res, 400, { error: 'swiggyRestaurantId and name are required.' });
        return;
      }
      if (isPostgresEnabled()) {
        const shortlisted = await mcpRepository.shortlistRestaurant({
          swiggyRestaurantId,
          name,
          cuisines: Array.isArray(body.cuisines) ? body.cuisines.map(String) : [],
          area: body.area ? String(body.area) : undefined,
          rating: body.rating ? String(body.rating) : undefined,
          sla: body.sla ? String(body.sla) : undefined,
          costForTwo: body.costForTwo ? String(body.costForTwo) : undefined,
        });
        sendJson(res, 200, { shortlisted });
        return;
      }
      const db = loadDb();
      if (!db.shortlisted.some((s) => s.swiggyRestaurantId === swiggyRestaurantId)) {
        db.shortlisted.unshift({
          swiggyRestaurantId,
          name,
          cuisines: Array.isArray(body.cuisines) ? body.cuisines.map(String) : [],
          area: body.area ? String(body.area) : undefined,
          rating: body.rating ? String(body.rating) : undefined,
          sla: body.sla ? String(body.sla) : undefined,
          costForTwo: body.costForTwo ? String(body.costForTwo) : undefined,
          shortlistedAt: new Date().toISOString(),
        });
        saveDb(db);
      }
      sendJson(res, 200, { shortlisted: db.shortlisted });
      return;
    }

    if (method === 'DELETE' && p.startsWith('/api/campus/shortlist/')) {
      const id = decodeURIComponent(p.replace('/api/campus/shortlist/', ''));
      if (isPostgresEnabled()) {
        sendJson(res, 200, { shortlisted: await mcpRepository.removeShortlist(id) });
        return;
      }
      const db = loadDb();
      db.shortlisted = db.shortlisted.filter((s) => s.swiggyRestaurantId !== id);
      saveDb(db);
      sendJson(res, 200, { shortlisted: db.shortlisted });
      return;
    }

    if (method === 'POST' && p === '/api/campus/partners') {
      const body = await readJsonBody(req);
      const swiggyRestaurantId = String(body.swiggyRestaurantId || '').trim();
      const restaurantName = String(body.restaurantName || '').trim();
      if (!swiggyRestaurantId || !restaurantName) {
        sendJson(res, 400, { error: 'swiggyRestaurantId and restaurantName are required.' });
        return;
      }
      const partnerPayload = {
        swiggyRestaurantId,
        restaurantName,
        cuisines: Array.isArray(body.cuisines) ? body.cuisines.map(String) : [],
        area: body.area ? String(body.area) : undefined,
        status: VALID_STATUSES.includes(body.status as OnboardingStatus)
          ? (body.status as OnboardingStatus)
          : ('Shortlisted' as OnboardingStatus),
        contact: {
          ownerName: String((body.contact as Record<string, unknown> | undefined)?.ownerName || ''),
          phone: String((body.contact as Record<string, unknown> | undefined)?.phone || ''),
          email: String((body.contact as Record<string, unknown> | undefined)?.email || ''),
          managerName: String((body.contact as Record<string, unknown> | undefined)?.managerName || ''),
        },
        operatingSlots: {
          dinnerPrepStart: String((body.operatingSlots as Record<string, unknown> | undefined)?.dinnerPrepStart || '19:30'),
          cutoffTime: String((body.operatingSlots as Record<string, unknown> | undefined)?.cutoffTime || '20:00'),
          dispatchWindow: String((body.operatingSlots as Record<string, unknown> | undefined)?.dispatchWindow || '21:45 - 22:30'),
          maxBatchCapacity: Number((body.operatingSlots as Record<string, unknown> | undefined)?.maxBatchCapacity || 60),
        },
        kitchenDispatch: {
          kitchenAddress: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.kitchenAddress || ''),
          fssaiNumber: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.fssaiNumber || ''),
          packagingType: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.packagingType || 'Tamper-evident 4-compartment tray'),
          stagingBay: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.stagingBay || 'Bay 1'),
          notes: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.notes || ''),
        },
      };
      if (isPostgresEnabled()) {
        const pgRes = await mcpRepository.createOrGetPartner(partnerPayload);
        sendJson(res, pgRes.created ? 201 : 200, { partner: pgRes.partner, partners: pgRes.partners });
        return;
      }
      const db = loadDb();
      const existing = db.partners.find((pt) => pt.swiggyRestaurantId === swiggyRestaurantId);
      if (existing) {
        sendJson(res, 200, { partner: existing, partners: db.partners });
        return;
      }

      const now = new Date().toISOString();
      const nextIndex = db.partners.length + 1;
      const partner: CampusPartnerApplication = {
        partnerId: `CMK-P-${String(nextIndex).padStart(3, '0')}`,
        swiggyRestaurantId,
        restaurantName,
        cuisines: Array.isArray(body.cuisines) ? body.cuisines.map(String) : [],
        area: body.area ? String(body.area) : undefined,
        status: VALID_STATUSES.includes(body.status as OnboardingStatus)
          ? (body.status as OnboardingStatus)
          : 'Shortlisted',
        contact: {
          ownerName: String((body.contact as Record<string, unknown> | undefined)?.ownerName || ''),
          phone: String((body.contact as Record<string, unknown> | undefined)?.phone || ''),
          email: String((body.contact as Record<string, unknown> | undefined)?.email || ''),
          managerName: String((body.contact as Record<string, unknown> | undefined)?.managerName || ''),
        },
        operatingSlots: {
          dinnerPrepStart: String((body.operatingSlots as Record<string, unknown> | undefined)?.dinnerPrepStart || '19:30'),
          cutoffTime: String((body.operatingSlots as Record<string, unknown> | undefined)?.cutoffTime || '20:00'),
          dispatchWindow: String((body.operatingSlots as Record<string, unknown> | undefined)?.dispatchWindow || '21:45 - 22:30'),
          maxBatchCapacity: Number((body.operatingSlots as Record<string, unknown> | undefined)?.maxBatchCapacity || 60),
        },
        kitchenDispatch: {
          kitchenAddress: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.kitchenAddress || ''),
          fssaiNumber: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.fssaiNumber || ''),
          packagingType: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.packagingType || 'Tamper-evident 4-compartment tray'),
          stagingBay: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.stagingBay || 'Bay 1'),
          notes: String((body.kitchenDispatch as Record<string, unknown> | undefined)?.notes || ''),
        },
        createdAt: now,
        updatedAt: now,
      };
      db.partners.unshift(partner);
      saveDb(db);
      sendJson(res, 201, { partner, partners: db.partners });
      return;
    }

    const partnerPatchMatch = p.match(/^\/api\/campus\/partners\/([^/]+)$/);
    if (method === 'PATCH' && partnerPatchMatch) {
      const partnerId = decodeURIComponent(partnerPatchMatch[1]);
      const body = await readJsonBody(req);
      if (isPostgresEnabled()) {
        const pgUpd = await mcpRepository.updatePartner(partnerId, body);
        if (!pgUpd) {
          sendJson(res, 404, { error: 'Partner application not found.' });
          return;
        }
        if (body.status === 'Approved' || body.status === 'Rejected') {
          await auditIfSuperAdmin(req, `PARTNER_${String(body.status).toUpperCase()}`, `Partner ${partnerId} (${pgUpd.partner.restaurantName}) set to ${body.status}.`);
        }
        sendJson(res, 200, pgUpd);
        return;
      }
      const db = loadDb();
      const partner = db.partners.find((pt) => pt.partnerId === partnerId);
      if (!partner) {
        sendJson(res, 404, { error: 'Partner application not found.' });
        return;
      }

      if (body.status && VALID_STATUSES.includes(body.status as OnboardingStatus)) {
        partner.status = body.status as OnboardingStatus;
        if (partner.status === 'Approved') partner.approvedAt = new Date().toISOString();
      }
      if (body.contact && typeof body.contact === 'object') {
        partner.contact = { ...partner.contact, ...(body.contact as Partial<typeof partner.contact>) };
      }
      if (body.operatingSlots && typeof body.operatingSlots === 'object') {
        partner.operatingSlots = {
          ...partner.operatingSlots,
          ...(body.operatingSlots as Partial<typeof partner.operatingSlots>),
        };
      }
      if (body.kitchenDispatch && typeof body.kitchenDispatch === 'object') {
        partner.kitchenDispatch = {
          ...partner.kitchenDispatch,
          ...(body.kitchenDispatch as Partial<typeof partner.kitchenDispatch>),
        };
      }
      if (typeof body.reviewNotes === 'string') partner.reviewNotes = body.reviewNotes;
      if (typeof body.rejectedReason === 'string') partner.rejectedReason = body.rejectedReason;
      partner.updatedAt = new Date().toISOString();

      saveDb(db);
      if (body.status === 'Approved' || body.status === 'Rejected') {
        await auditIfSuperAdmin(req, `PARTNER_${String(body.status).toUpperCase()}`, `Partner ${partnerId} (${partner.restaurantName}) set to ${body.status}.`);
      }
      sendJson(res, 200, { partner, partners: db.partners });
      return;
    }

    const syncMatch = p.match(/^\/api\/campus\/partners\/([^/]+)\/sync-menu$/);
    if (method === 'POST' && syncMatch) {
      const partnerId = decodeURIComponent(syncMatch[1]);
      const body = await readJsonBody(req);
      const addressId = String(body.addressId || '').trim();
      const db = isPostgresEnabled() ? null : loadDb();
      const partner = isPostgresEnabled()
        ? (await mcpRepository.getCampusState()).partners.find((pt) => pt.partnerId === partnerId)
        : db!.partners.find((pt) => pt.partnerId === partnerId);
      if (!partner) {
        sendJson(res, 404, { error: 'Partner not found.' });
        return;
      }
      if (partner.status !== 'Approved') {
        sendJson(res, 400, { error: 'Only Approved Campus Meals partners can synchronise menus.' });
        return;
      }
      if (!addressId) {
        sendJson(res, 400, { error: 'addressId is required to fetch menu from Swiggy MCP.' });
        return;
      }

      const existingRecord: PartnerMenuSyncRecord = (isPostgresEnabled()
        ? await mcpRepository.getSyncedMenu(partnerId)
        : db!.syncedMenus[partnerId]) || {
        partnerId,
        swiggyRestaurantId: partner.swiggyRestaurantId,
        syncHistory: [],
        importedItems: [],
        publishedItems: [],
      };

      try {
        const menuRes = await fetchSwiggyRestaurantMenu({
          restaurantId: partner.swiggyRestaurantId,
          addressId,
        });
        const existingById = new Map(existingRecord.importedItems.map((it) => [it.swiggyItemId, it]));
        const mergedItems: SyncedMenuItem[] = menuRes.items.map((item) => {
          const prev = existingById.get(item.swiggyItemId);
          return {
            ...item,
            selectedForCampus: prev ? prev.selectedForCampus : false,
            approvedForCampus: prev ? prev.approvedForCampus : false,
            campusPriceInr: prev?.campusPriceInr ?? item.priceInr,
          };
        });

        const now = new Date().toISOString();
        existingRecord.lastSyncedAt = now;
        existingRecord.importedItems = mergedItems;
        existingRecord.syncHistory.unshift({
          syncedAt: now,
          itemCount: mergedItems.length,
          success: true,
        });
        existingRecord.syncHistory = existingRecord.syncHistory.slice(0, 20);
        if (isPostgresEnabled()) {
          await mcpRepository.saveSyncedMenu(existingRecord);
        } else {
          db!.syncedMenus[partnerId] = existingRecord;
          saveDb(db!);
        }
        sendJson(res, 200, { syncRecord: existingRecord });
      } catch (err) {
        const message = (err as Error).message;
        existingRecord.syncHistory.unshift({
          syncedAt: new Date().toISOString(),
          itemCount: 0,
          success: false,
          error: message,
        });
        if (isPostgresEnabled()) {
          await mcpRepository.saveSyncedMenu(existingRecord);
        } else {
          db!.syncedMenus[partnerId] = existingRecord;
          saveDb(db!);
        }
        sendJson(res, 502, { error: message, syncRecord: existingRecord });
      }
      return;
    }

    const selMatch = p.match(/^\/api\/campus\/partners\/([^/]+)\/menu-selection$/);
    if (method === 'PATCH' && selMatch) {
      const partnerId = decodeURIComponent(selMatch[1]);
      const body = await readJsonBody(req);
      const swiggyItemId = String(body.swiggyItemId || '');
      const db = isPostgresEnabled() ? null : loadDb();
      const record = isPostgresEnabled()
        ? await mcpRepository.getSyncedMenu(partnerId)
        : db!.syncedMenus[partnerId];
      if (!record) {
        sendJson(res, 404, { error: 'No synced menu found for partner.' });
        return;
      }
      const target = record.importedItems.find((i) => i.swiggyItemId === swiggyItemId);
      if (!target) {
        sendJson(res, 404, { error: 'Menu item not found in imported items.' });
        return;
      }
      if (typeof body.selectedForCampus === 'boolean') target.selectedForCampus = body.selectedForCampus;
      if (typeof body.campusPriceInr === 'number' && !Number.isNaN(body.campusPriceInr)) {
        target.campusPriceInr = body.campusPriceInr;
      }
      if (isPostgresEnabled()) {
        await mcpRepository.saveSyncedMenu(record);
      } else {
        saveDb(db!);
      }
      sendJson(res, 200, { syncRecord: record });
      return;
    }

    const pubMatch = p.match(/^\/api\/campus\/partners\/([^/]+)\/publish-menu$/);
    if (method === 'POST' && pubMatch) {
      const partnerId = decodeURIComponent(pubMatch[1]);
      const db = isPostgresEnabled() ? null : loadDb();
      const record = isPostgresEnabled()
        ? await mcpRepository.getSyncedMenu(partnerId)
        : db!.syncedMenus[partnerId];
      if (!record) {
        sendJson(res, 404, { error: 'No synced menu found for partner.' });
        return;
      }
      const selected = record.importedItems.filter((i) => i.selectedForCampus);
      for (const item of selected) {
        item.approvedForCampus = true;
      }
      record.publishedItems = selected.map((i) => ({ ...i, approvedForCampus: true }));
      record.lastPublishedAt = new Date().toISOString();
      if (isPostgresEnabled()) {
        await mcpRepository.saveSyncedMenu(record);
      } else {
        saveDb(db!);
      }
      await auditIfSuperAdmin(req, 'MENU_PUBLISHED', `Published ${record.publishedItems.length} items for partner ${partnerId}.`);
      sendJson(res, 200, { syncRecord: record });
      return;
    }

    const unpubMatch = p.match(/^\/api\/campus\/partners\/([^/]+)\/unpublish-menu$/);
    if (method === 'POST' && unpubMatch) {
      const partnerId = decodeURIComponent(unpubMatch[1]);
      const body = await readJsonBody(req);
      const swiggyItemId = body.swiggyItemId ? String(body.swiggyItemId) : null;
      const db = isPostgresEnabled() ? null : loadDb();
      const record = isPostgresEnabled()
        ? await mcpRepository.getSyncedMenu(partnerId)
        : db!.syncedMenus[partnerId];
      if (!record) {
        sendJson(res, 404, { error: 'No synced menu found for partner.' });
        return;
      }
      if (swiggyItemId) {
        record.publishedItems = record.publishedItems.filter((i) => i.swiggyItemId !== swiggyItemId);
        const imp = record.importedItems.find((i) => i.swiggyItemId === swiggyItemId);
        if (imp) {
          imp.approvedForCampus = false;
          imp.selectedForCampus = false;
        }
      } else {
        record.publishedItems = [];
        for (const imp of record.importedItems) {
          imp.approvedForCampus = false;
        }
      }
      if (isPostgresEnabled()) {
        await mcpRepository.saveSyncedMenu(record);
      } else {
        saveDb(db!);
      }
      sendJson(res, 200, { syncRecord: record });
      return;
    }

    sendJson(res, 404, { error: `Unknown API route: ${method} ${p}` });
  } catch (err) {
    const error = err as Error & { httpStatus?: number };
    const status = error.httpStatus === 401 ? 401 : 500;
    sendJson(res, status, { error: error.message || 'Internal server error' });
  }
}

export async function handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', `http://${req.headers.host || `localhost:${PORT}`}`);
  if (url.pathname.startsWith('/api/')) {
    await handleApi(req, res, url);
    return;
  }
  if (url.pathname === '/super-admin/login' || url.pathname === '/super-admin/login/') {
    serveStatic('/super-admin-login.html', res);
    return;
  }
  if (url.pathname === '/super-admin' || url.pathname === '/super-admin/') {
    const auth = await resolveSuperAdmin(req);
    if (!auth) {
      res.writeHead(302, { Location: '/super-admin/login' });
      res.end();
      return;
    }
    serveStatic('/super-admin.html', res);
    return;
  }
  if (
    url.pathname === '/login' ||
    url.pathname === '/login/' ||
    url.pathname === '/login/student' ||
    url.pathname === '/login/rider' ||
    url.pathname === '/login/restaurant' ||
    url.pathname === '/login/admin'
  ) {
    serveStatic('/login.html', res);
    return;
  }
  if (url.pathname === '/student' || url.pathname === '/student/') {
    const user = await resolvePortalUser(req);
    if (!user || user.role !== 'student') {
      res.writeHead(302, { Location: '/login/student' });
      res.end();
      return;
    }
    serveStatic('/portal-student.html', res);
    return;
  }
  if (url.pathname === '/rider' || url.pathname === '/rider/') {
    const user = await resolvePortalUser(req);
    if (!user || user.role !== 'rider') {
      res.writeHead(302, { Location: '/login/rider' });
      res.end();
      return;
    }
    serveStatic('/portal-rider.html', res);
    return;
  }
  if (url.pathname === '/restaurant' || url.pathname === '/restaurant/') {
    const user = await resolvePortalUser(req);
    if (!user || user.role !== 'restaurant') {
      res.writeHead(302, { Location: '/login/restaurant' });
      res.end();
      return;
    }
    serveStatic('/portal-restaurant.html', res);
    return;
  }
  if (url.pathname === '/admin' || url.pathname === '/admin/') {
    const user = await resolvePortalUser(req);
    if (!user || user.role !== 'admin') {
      res.writeHead(302, { Location: '/login/admin' });
      res.end();
      return;
    }
    serveStatic('/portal-admin.html', res);
    return;
  }
  if (url.pathname === '/contact' || url.pathname === '/contact/') {
    serveStatic('/contact.html', res);
    return;
  }
  serveStatic(url.pathname, res);
}

let seedPromise: Promise<void> | null = null;

export async function ensurePostgresReady(): Promise<void> {
  if (!seedPromise) {
    validateDatabaseStartupConfig();
    seedPromise = ensurePostgresDefaultsSeeded().catch((err) => {
      console.error('Failed to seed PostgreSQL defaults:', (err as Error).message);
      if (process.env.NODE_ENV === 'production' && !process.env.VERCEL) process.exit(1);
      seedPromise = null;
    });
  }
  return seedPromise;
}

if (process.env.VERCEL !== '1') {
  const server = http.createServer((req, res) => {
    void handleHttp(req, res);
  });

  void ensurePostgresReady().finally(() => {
    server.listen(PORT, () => {
      console.log(`Campus Meals server listening on http://localhost:${PORT} (persistence=${isPostgresEnabled() ? 'postgres' : 'json'})`);
    });
  });

  const shutdown = async () => {
    server.close();
    await closeDatabasePool();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
