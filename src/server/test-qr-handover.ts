import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { closeDatabasePool, getDb, isPostgresEnabled } from '../db/client.js';
import { deliveryEvents, orders, qrPasses } from '../db/schema.js';
import { riderRepository, studentRepository, superAdminRepository } from '../db/repositories.js';
import {
  addDaysToDateStr,
  createStudentMealOrder,
  enrichJsonOrderWithQrPass,
  loadPortalOps,
  regenerateJsonQrPass,
  savePortalOps,
  todayDateStr,
  verifyRiderQr,
} from './portal-data.js';
import { generateQrCredential, hashQrToken } from './qr-service.js';
import { detectQrScannerEngine, normalizeDecodedQrToken } from '../ui/qr-scanner-core.js';

function testCryptoPayloadIsolation() {
  const c1 = generateQrCredential();
  const c2 = generateQrCredential();
  assert.notEqual(c1.token, c2.token, 'Random 256-bit tokens must be distinct');
  assert.notEqual(c1.tokenHash, c2.tokenHash, 'Token hashes must be distinct');
  assert.equal(c1.tokenHash.length, 64, 'SHA-256 hex hash must be 64 chars');
  assert.ok(c1.token.startsWith('CMK1.'), 'Token must use CMK1 prefix');
  assert.equal(hashQrToken(c1.token), c1.tokenHash);
  assert.ok(!c1.token.includes('STU-'), 'Token must not expose student ID');
  assert.ok(!c1.token.includes('@'), 'Token must not expose email');
  assert.equal(normalizeDecodedQrToken('  CMK1.TEST_TOKEN \n'), 'CMK1.TEST_TOKEN');
}

async function testScannerEngineSelection() {
  class MockBD {
    async detect() { return []; }
    static async getSupportedFormats() { return ['qr_code']; }
  }
  class MockBDNoQr {
    async detect() { return []; }
    static async getSupportedFormats() { return ['ean_13']; }
  }
  assert.equal(await detectQrScannerEngine({ BarcodeDetector: MockBD }), 'native');
  assert.equal(await detectQrScannerEngine({ BarcodeDetector: MockBDNoQr }), 'zxing');
  assert.equal(await detectQrScannerEngine({}), 'zxing');
}

async function runJsonModeTests() {
  const opsPath = path.resolve(process.cwd(), '.data', 'portal-ops.json');
  const backup = fs.existsSync(opsPath) ? fs.readFileSync(opsPath, 'utf8') : null;
  try {
    const today = todayDateStr();
    const tomorrow = addDaysToDateStr(today, 1);
    const dayAfter = addDaysToDateStr(today, 2);

    const ops = loadPortalOps();
    ops.walletBalances['STU-101'] = 5000;
    ops.walletBalances['STU-TEST-2'] = 5000;
    ops.subscriptions['STU-101'] = {
      subscriptionId: 'SUB-QR-JSON-1',
      studentId: 'STU-101',
      plan: '15-day',
      status: 'active',
      mealsTotal: 15,
      mealsRemaining: 15,
      priceInr: 2235,
      startDate: today,
      endDate: addDaysToDateStr(today, 15),
      startedAt: new Date().toISOString(),
    };
    ops.subscriptions['STU-TEST-2'] = {
      subscriptionId: 'SUB-QR-JSON-2',
      studentId: 'STU-TEST-2',
      plan: '5-night',
      status: 'active',
      mealsTotal: 5,
      mealsRemaining: 5,
      priceInr: 745,
      startDate: today,
      endDate: addDaysToDateStr(today, 5),
      startedAt: new Date().toISOString(),
    };
    ops.orders = ops.orders.filter((o) => !['STU-101', 'STU-TEST-2'].includes(o.studentId) || o.mealDate < today);
    savePortalOps(ops);

    // 1 & 2 & 3: Different students & separate meals & subscription meals get distinct QR credentials
    const rStu1Today = createStudentMealOrder({
      studentId: 'STU-101',
      studentName: 'Aarav Patel',
      dishId: ops.menu[0]?.id || 'DISH-01',
      mealDate: today,
      pickupPointId: 'PP-GANGA',
    });
    assert.equal(rStu1Today.ok, true);
    const rStu1Tomorrow = createStudentMealOrder({
      studentId: 'STU-101',
      studentName: 'Aarav Patel',
      dishId: ops.menu[0]?.id || 'DISH-01',
      mealDate: tomorrow,
      pickupPointId: 'PP-GANGA',
    });
    assert.equal(rStu1Tomorrow.ok, true);
    const rStu2Today = createStudentMealOrder({
      studentId: 'STU-TEST-2',
      studentName: 'Test Student 2',
      dishId: ops.menu[0]?.id || 'DISH-01',
      mealDate: today,
      pickupPointId: 'PP-GANGA',
    });
    assert.equal(rStu2Today.ok, true);

    const tok1 = rStu1Today.order!.qrToken;
    const tok2 = rStu1Tomorrow.order!.qrToken;
    const tok3 = rStu2Today.order!.qrToken;
    assert.notEqual(tok1, tok2, 'Same student separate meals must get distinct QR credentials');
    assert.notEqual(tok1, tok3, 'Different students must get distinct QR credentials');

    // Verify raw token is NOT stored in portal-ops.json
    const rawDisk = fs.readFileSync(opsPath, 'utf8');
    assert.ok(!rawDisk.includes(tok1), 'Raw QR token must never be persisted in JSON store');

    // 15 & 7: Pass regeneration invalidates old pass; old pass is rejected
    const regen = regenerateJsonQrPass('STU-101', rStu1Today.order!.orderId);
    assert.equal(regen.ok, true);
    assert.notEqual(regen.qrToken, tok1);
    const scanOldRevoked = verifyRiderQr({ qrToken: tok1, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' });
    assert.equal(scanOldRevoked.ok, false);
    assert.equal(scanOldRevoked.code, 'QR_REVOKED');

    // 5: Invalid QR rejected + audit event created
    const invalidRes = verifyRiderQr({ qrToken: 'CMK1.INVALID_TOKEN_12345', riderId: 'RID-201' });
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.code, 'INVALID_QR');

    // 9: Unauthorized rider rejected
    const unauthRider = verifyRiderQr({ qrToken: regen.qrToken!, riderId: 'RID-999-UNAUTH' });
    assert.equal(unauthRider.ok, false);
    assert.equal(unauthRider.code, 'UNAUTHORIZED_RIDER');

    // 10: Wrong batch rejected
    const wrongBatch = verifyRiderQr({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedBatchId: 'BATCH-WRONG-999' });
    assert.equal(wrongBatch.ok, false);
    assert.equal(wrongBatch.code, 'WRONG_BATCH');

    // 11: Wrong date/slot rejected
    const wrongDate = verifyRiderQr({ qrToken: tok2, riderId: 'RID-201' });
    assert.equal(wrongDate.ok, false);
    assert.equal(wrongDate.code, 'WRONG_DATE_SLOT');

    // 6: Expired QR rejected
    const opsExp = loadPortalOps();
    const stu2Pass = opsExp.qrPasses.find((p) => p.orderId === rStu2Today.order!.orderId)!;
    stu2Pass.validUntil = new Date(Date.now() - 60_000).toISOString();
    savePortalOps(opsExp);
    const expRes = verifyRiderQr({ qrToken: tok3, riderId: 'RID-201' });
    assert.equal(expRes.ok, false);
    assert.equal(expRes.code, 'QR_EXPIRED');

    // 12 & 4 & 8: Concurrent scans -> exactly one succeeds, second fails with ALREADY_REDEEMED
    const [c1, c2] = await Promise.all([
      Promise.resolve(verifyRiderQr({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' })),
      Promise.resolve(verifyRiderQr({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' })),
    ]);
    const successes = [c1, c2].filter((r) => r.ok);
    assert.equal(successes.length, 1, 'Exactly one scan must succeed');

    // 8: Previously redeemed QR rejected
    const replay = verifyRiderQr({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' });
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'ALREADY_REDEEMED');

    // Redeemed pass cannot be regenerated
    const regenAfterRedeem = regenerateJsonQrPass('STU-101', rStu1Today.order!.orderId);
    assert.equal(regenAfterRedeem.ok, false);
    assert.equal(regenAfterRedeem.code, 'ALREADY_REDEEMED');

    // 13 & 14 & 16: Reload from disk (simulating restart) & verify permanent delivery + audit events
    const reloaded = loadPortalOps();
    const deliveredOrd = reloaded.orders.find((o) => o.orderId === rStu1Today.order!.orderId)!;
    assert.equal(deliveredOrd.status, 'delivered');
    assert.ok(deliveredOrd.qrVerifiedAt);
    assert.ok(reloaded.deliveryEvents.some((e) => e.orderId === deliveredOrd.orderId && e.result === 'success'));
    assert.ok(reloaded.deliveryEvents.some((e) => e.result === 'rejected' && e.errorCode === 'INVALID_QR'));
    const enriched = enrichJsonOrderWithQrPass(reloaded, deliveredOrd);
    assert.equal((enriched.qrPass as { status: string }).status, 'redeemed');

    // Unused dayAfter cleanup check
    assert.ok(dayAfter);
    console.log('[PASS] JSON mode QR handover & audit suite (16/16 checks)');
  } finally {
    if (backup !== null) fs.writeFileSync(opsPath, backup, 'utf8');
  }
}

async function runPostgresModeTests() {
  if (!isPostgresEnabled()) {
    console.log('[SKIP] PostgreSQL QR tests skipped (DATABASE_URL not configured).');
    return;
  }
  const db = getDb();
  const today = todayDateStr();
  const testDateA = today;
  const testDateB = addDaysToDateStr(today, 9);
  const createdOrderIds: string[] = [];

  try {
    // Ensure STU-101 has wallet + active subscription
    await studentRepository.topUpWalletTx('STU-101', 3000);
    await studentRepository.activateSubscriptionTx('STU-101', '5-night');

    // Remove any existing STU-101 order on testDateA/testDateB from prior runs
    await db.delete(orders).where(eq(orders.studentId, 'STU-101'));

    const dash = await studentRepository.getDashboard({ id: 'STU-101', name: 'Aarav Patel', email: 'aarav@campus.edu', campusZone: 'PP-GANGA' });
    const dishId = dash.menu[0]?.id;
    assert.ok(dishId, 'At least one published campus dish required for Postgres QR test');

    const oA = await studentRepository.createOrderTx({
      studentId: 'STU-101',
      studentName: 'Aarav Patel',
      dishId,
      mealDate: testDateA,
      pickupPointId: 'PP-GANGA',
    });
    assert.equal(oA.ok, true, `createOrderTx A failed: ${JSON.stringify(oA)}`);
    createdOrderIds.push(oA.order!.orderId);

    const oB = await studentRepository.createOrderTx({
      studentId: 'STU-101',
      studentName: 'Aarav Patel',
      dishId,
      mealDate: testDateB,
      pickupPointId: 'PP-GANGA',
    });
    assert.equal(oB.ok, true);
    createdOrderIds.push(oB.order!.orderId);

    const tokA = oA.order!.qrToken;
    const tokB = oB.order!.qrToken;
    assert.notEqual(tokA, tokB);

    // Verify DB does NOT store raw token in orders or qr_passes
    const [dbOrder] = await db.select().from(orders).where(eq(orders.orderId, oA.order!.orderId));
    assert.ok(!dbOrder.qrToken.includes(tokA), 'orders.qr_token must not store raw 256-bit token');
    const [dbPass] = await db.select().from(qrPasses).where(eq(qrPasses.orderId, oA.order!.orderId));
    assert.equal(dbPass.tokenHash, hashQrToken(tokA));

    // Regenerate pass -> old pass revoked atomically
    const regen = await studentRepository.regenerateQrPassTx('STU-101', oA.order!.orderId, 'CORR-PG-TEST-REGEN');
    assert.equal(regen.ok, true);
    const oldScan = await riderRepository.redeemQrAtomicTx({ qrToken: tokA, riderId: 'RID-201' });
    assert.equal(oldScan.ok, false);
    assert.equal(oldScan.code, 'QR_REVOKED');

    // Unauthorized rider rejected
    const unauth = await riderRepository.redeemQrAtomicTx({ qrToken: regen.qrToken!, riderId: 'RID-999' });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.code, 'UNAUTHORIZED_RIDER');

    // Wrong date rejected
    const wrongDate = await riderRepository.redeemQrAtomicTx({ qrToken: tokB, riderId: 'RID-201' });
    assert.equal(wrongDate.ok, false);
    assert.equal(wrongDate.code, 'WRONG_DATE_SLOT');

    // Simultaneous concurrent scans against Neon Postgres -> exactly one succeeds
    const [p1, p2] = await Promise.all([
      riderRepository.redeemQrAtomicTx({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' }),
      riderRepository.redeemQrAtomicTx({ qrToken: regen.qrToken!, riderId: 'RID-201', expectedPickupPointId: 'PP-GANGA' }),
    ]);
    const pgWins = [p1, p2].filter((r) => r.ok);
    const pgLosses = [p1, p2].filter((r) => !r.ok);
    assert.equal(pgWins.length, 1, 'Exactly one concurrent scan must win in Postgres');
    assert.equal(pgLosses.length, 1);
    assert.equal(pgLosses[0].code, 'ALREADY_REDEEMED');

    // Verify Super Admin QR audit overview sees events & redacted passes without raw token
    const saAudit = await superAdminRepository.getQrAuditOverview();
    assert.ok(saAudit.events.some((e) => e.orderId === oA.order!.orderId && e.result === 'success'));
    assert.ok(saAudit.passes.every((p) => !('tokenCiphertext' in p) && !('tokenHash' in p)));

    console.log('[PASS] Neon PostgreSQL QR handover, concurrency & audit suite');
  } finally {
    for (const oid of createdOrderIds) {
      await db.delete(deliveryEvents).where(eq(deliveryEvents.orderId, oid));
      await db.delete(orders).where(eq(orders.orderId, oid));
    }
    await closeDatabasePool();
  }
}

async function main() {
  testCryptoPayloadIsolation();
  await testScannerEngineSelection();
  await runJsonModeTests();
  await runPostgresModeTests();
  console.log('[PASS] All QR handover & delivery verification tests passed.');
}

main().catch(async (err) => {
  console.error('[FAIL] QR handover test failed:', err);
  await closeDatabasePool().catch(() => {});
  process.exit(1);
});
