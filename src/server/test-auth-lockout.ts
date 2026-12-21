import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  buildRateLimitKey,
  clearAllRateLimits,
  DEFAULT_MAX_FAILED_ATTEMPTS,
  isRateLimited,
  recordFailedAttempt,
  resetRateLimit,
} from './rate-limit.js';
import { attemptPortalLogin } from './portal-auth.js';
import { attemptSuperAdminLogin, loadOrBootstrapSuperAdmin, syncSuperAdminFromEnv } from './super-admin.js';

function fakeReq(ip: string): http.IncomingMessage {
  return {
    headers: {},
    socket: { remoteAddress: ip },
  } as unknown as http.IncomingMessage;
}

function runRateLimitUnitTests(): void {
  clearAllRateLimits();
  const baseNow = 1_700_000_000_000;
  const studentKey = buildRateLimitKey('portal', 'student', '10.0.0.1');
  const adminKey = buildRateLimitKey('portal', 'admin', '10.0.0.1');
  const otherIpKey = buildRateLimitKey('portal', 'student', '10.0.0.2');

  // 1. Failed attempts are isolated per (account, IP)
  for (let i = 0; i < DEFAULT_MAX_FAILED_ATTEMPTS; i++) {
    recordFailedAttempt(studentKey, { now: baseNow, windowMs: 15 * 60 * 1000 });
  }
  assert.equal(isRateLimited(studentKey, { now: baseNow }).limited, true, 'studentKey should be locked after 5 failures');
  assert.equal(isRateLimited(adminKey, { now: baseNow }).limited, false, 'adminKey on same IP must NOT be locked');
  assert.equal(isRateLimited(otherIpKey, { now: baseNow }).limited, false, 'studentKey on different IP must NOT be locked');

  // 2. Lockout expires after windowMs
  const afterExpiry = baseNow + 15 * 60 * 1000 + 1;
  assert.equal(isRateLimited(studentKey, { now: afterExpiry }).limited, false, 'studentKey should unlock after 15m expiry');

  // 3. Successful login reset clears failed-attempt counter
  recordFailedAttempt(adminKey, { now: baseNow });
  recordFailedAttempt(adminKey, { now: baseNow });
  assert.equal(isRateLimited(adminKey, { now: baseNow }).remainingAttempts, 3);
  resetRateLimit(adminKey);
  assert.equal(isRateLimited(adminKey, { now: baseNow }).remainingAttempts, 5, 'resetRateLimit should restore full 5 attempts');
  console.log('[PASS] Rate-limit unit tests: per-account/IP isolation, expiry, and reset');
}

function runPortalAndSuperAdminIntegrationTests(): void {
  clearAllRateLimits();
  const reqIp1 = fakeReq('192.168.10.10');
  const reqIp2 = fakeReq('192.168.10.11');

  // 4. 4 failed attempts for student on IP1, then 1 successful login resets counter
  for (let i = 0; i < 4; i++) {
    const r = attemptPortalLogin('student', 'WrongPass!', 'student', reqIp1);
    assert.equal(r.ok, false);
    assert.equal(r.status, 401);
  }
  const okStudent = attemptPortalLogin('student', process.env.DEMO_STUDENT_PASSWORD || 'Student@123', 'student', reqIp1);
  assert.equal(okStudent.ok, true, 'Valid student login should succeed on 5th attempt and reset counter');

  // After reset, 5 failed attempts should be 401; the 6th attempt triggers 429 lockout
  for (let i = 0; i < 5; i++) {
    const r = attemptPortalLogin('student', 'WrongPass!', 'student', reqIp1);
    assert.equal(r.status, 401, 'Counter should have been reset after successful login');
  }

  // 6th attempt triggers 429 lockout for student on IP1, while admin on IP1 and student on IP2 remain unaffected
  const locked = attemptPortalLogin('student', 'WrongPass!', 'student', reqIp1);
  assert.equal(locked.ok, false);
  assert.equal(locked.status, 429);

  const okAdminSameIp = attemptPortalLogin('admin', process.env.DEMO_ADMIN_PASSWORD || 'Admin@123', 'admin', reqIp1);
  assert.equal(okAdminSameIp.ok, true, 'Admin on same IP must not be locked out by student failures');

  const okStudentOtherIp = attemptPortalLogin('student', process.env.DEMO_STUDENT_PASSWORD || 'Student@123', 'student', reqIp2);
  assert.equal(okStudentOtherIp.ok, true, 'Student on different IP must not be locked out');

  // 5. Super Admin lockout isolation & reset (only if configured in env for test)
  const saUser = process.env.SUPER_ADMIN_USERNAME;
  const saPass = process.env.SUPER_ADMIN_PASSWORD;
  if (saUser && saPass) {
    for (let i = 0; i < 4; i++) {
      const r = attemptSuperAdminLogin(saUser, 'WrongSaPass!', reqIp1);
      assert.equal(r.ok, false);
      assert.equal(r.status, 401);
    }
    const saOk = attemptSuperAdminLogin(saUser, saPass, reqIp1);
    assert.equal(saOk.ok, true, 'Valid Super Admin login should succeed and reset counter');
    for (let i = 0; i < 5; i++) {
      attemptSuperAdminLogin(saUser, 'WrongSaPass!', reqIp1);
    }
    const saLocked = attemptSuperAdminLogin(saUser, saPass, reqIp1);
    assert.equal(saLocked.status, 429, 'Super Admin should lock after 5 consecutive failures');
  }

  clearAllRateLimits();
  console.log('[PASS] Portal & Super Admin lockout, reset, and normal login integration tests');
}

function runSuperAdminSyncTests(): void {
  clearAllRateLimits();
  const saFile = path.resolve(process.cwd(), '.data', 'super-admin.json');
  const hadFile = fs.existsSync(saFile);
  const prevContent = hadFile ? fs.readFileSync(saFile, 'utf8') : null;
  const prevUser = process.env.SUPER_ADMIN_USERNAME;
  const prevPass = process.env.SUPER_ADMIN_PASSWORD;

  try {
    process.env.SUPER_ADMIN_USERNAME = 'test_sa_sync';
    process.env.SUPER_ADMIN_PASSWORD = 'InitialSyncPassword!1';
    const created = syncSuperAdminFromEnv();
    assert.ok(created.status === 'created' || created.status === 'updated');

    // Change env password: startup loadOrBootstrapSuperAdmin() must NOT silently overwrite existing hash
    process.env.SUPER_ADMIN_PASSWORD = 'UpdatedSyncPassword!2';
    const loaded = loadOrBootstrapSuperAdmin();
    assert.equal(loaded?.username, 'test_sa_sync');
    const req = fakeReq('192.168.10.22');
    const rejectedOld = attemptSuperAdminLogin('test_sa_sync', 'UpdatedSyncPassword!2', req);
    assert.equal(rejectedOld.ok, false, 'Startup must not silently overwrite existing Super Admin hash');

    // Explicit syncSuperAdminFromEnv() updates outdated hash so new password authenticates
    const synced = syncSuperAdminFromEnv();
    assert.equal(synced.status, 'updated');
    const unchanged = syncSuperAdminFromEnv();
    assert.equal(unchanged.status, 'unchanged');
    const acceptedNew = attemptSuperAdminLogin('test_sa_sync', 'UpdatedSyncPassword!2', req);
    assert.equal(acceptedNew.ok, true, 'Explicit sync should allow authentication with configured password');
    console.log('[PASS] Super Admin explicit credential sync & no-silent-overwrite tests');
  } finally {
    clearAllRateLimits();
    if (prevUser === undefined) delete process.env.SUPER_ADMIN_USERNAME;
    else process.env.SUPER_ADMIN_USERNAME = prevUser;
    if (prevPass === undefined) delete process.env.SUPER_ADMIN_PASSWORD;
    else process.env.SUPER_ADMIN_PASSWORD = prevPass;
    if (hadFile && prevContent !== null) {
      fs.writeFileSync(saFile, prevContent, 'utf8');
    } else if (!hadFile && fs.existsSync(saFile)) {
      fs.unlinkSync(saFile);
    }
  }
}

runRateLimitUnitTests();
runPortalAndSuperAdminIntegrationTests();
runSuperAdminSyncTests();
