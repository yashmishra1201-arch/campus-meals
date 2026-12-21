import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  addDaysToDateStr,
  loadPortalOps,
  resolveStudentSelectedPickupPoint,
  savePortalOps,
  todayDateStr,
  updateStudentPickupPoint,
} from './portal-data.js';
import { loadPortalUsers } from './portal-auth.js';

function testPickupPointSyncJson(): void {
  const opsPath = path.resolve(process.cwd(), '.data', 'portal-ops.json');
  const usersPath = path.resolve(process.cwd(), '.data', 'portal-users.json');
  const hadOps = fs.existsSync(opsPath);
  const prevOps = hadOps ? fs.readFileSync(opsPath, 'utf8') : null;
  const hadUsers = fs.existsSync(usersPath);
  const prevUsers = hadUsers ? fs.readFileSync(usersPath, 'utf8') : null;

  try {
    const ops = loadPortalOps();
    const today = todayDateStr();
    const tomorrow = addDaysToDateStr(today, 1);

    // Ensure clean orders for STU-101 and another student STU-999
    ops.orders.push(
      {
        orderId: 'ORD-SYNC-FUTURE',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: 'SUB-101',
        restaurantId: 'REST-01',
        dishId: 'DISH-1',
        dishName: 'Rajma Chawal & Mint Raita Bowl',
        isVeg: true,
        mealDate: tomorrow,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Hostel Gate A',
        status: 'confirmed',
        paymentStatus: 'simulated_subscription_credit',
        lockedAtCutoff: false,
        qrToken: 'CMK-SYNC-FUTURE',
        riderId: 'RID-201',
        amountInr: 149,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-SYNC-LOCKED',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: 'SUB-101',
        restaurantId: 'REST-01',
        dishId: 'DISH-1',
        dishName: 'Rajma Chawal & Mint Raita Bowl',
        isVeg: true,
        mealDate: tomorrow,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Hostel Gate A',
        status: 'confirmed',
        paymentStatus: 'simulated_subscription_credit',
        lockedAtCutoff: true,
        qrToken: 'CMK-SYNC-LOCKED',
        riderId: 'RID-201',
        amountInr: 149,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-SYNC-HIST',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: 'SUB-101',
        restaurantId: 'REST-01',
        dishId: 'DISH-1',
        dishName: 'Rajma Chawal & Mint Raita Bowl',
        isVeg: true,
        mealDate: '2026-01-01',
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Hostel Gate A',
        status: 'delivered',
        paymentStatus: 'simulated_subscription_credit',
        lockedAtCutoff: true,
        qrToken: 'CMK-SYNC-HIST',
        riderId: 'RID-201',
        amountInr: 149,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-OTHER-STU',
        studentId: 'STU-999',
        studentName: 'Other Student',
        subscriptionId: 'SUB-999',
        restaurantId: 'REST-01',
        dishId: 'DISH-1',
        dishName: 'Rajma Chawal & Mint Raita Bowl',
        isVeg: true,
        mealDate: tomorrow,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Hostel Gate A',
        status: 'confirmed',
        paymentStatus: 'simulated_subscription_credit',
        lockedAtCutoff: false,
        qrToken: 'CMK-OTHER-STU',
        riderId: 'RID-201',
        amountInr: 149,
        createdAt: new Date().toISOString(),
      }
    );
    savePortalOps(ops);

    // 1. Invalid pickup point is rejected
    const invalid = updateStudentPickupPoint({
      studentId: 'STU-101',
      pickupPointId: 'PP-INVALID-999',
      now: new Date(`${today}T12:00:00+05:30`),
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.status, 400);

    // 2. Valid pickup point updates STU-101 preference + unlocked future order, leaves locked, historical, and STU-999 untouched
    const targetPp = ops.pickupPoints.find((pp) => pp.id !== 'PP-GANGA' && pp.active)!;
    const upd = updateStudentPickupPoint({
      studentId: 'STU-101',
      pickupPointId: targetPp.id,
      now: new Date(`${today}T12:00:00+05:30`),
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.selectedPickupPoint?.id, targetPp.id);
    assert.ok((upd.updatedOrdersCount || 0) >= 1);
    assert.ok((upd.skippedLockedCount || 0) >= 1);

    const afterOps = loadPortalOps();
    const futureOrd = afterOps.orders.find((o) => o.orderId === 'ORD-SYNC-FUTURE');
    const lockedOrd = afterOps.orders.find((o) => o.orderId === 'ORD-SYNC-LOCKED');
    const histOrd = afterOps.orders.find((o) => o.orderId === 'ORD-SYNC-HIST');
    const otherOrd = afterOps.orders.find((o) => o.orderId === 'ORD-OTHER-STU');

    assert.equal(futureOrd?.pickupPointId, targetPp.id, 'Unlocked future order should update');
    assert.equal(lockedOrd?.pickupPointId, 'PP-GANGA', 'Locked order must NOT be modified');
    assert.equal(histOrd?.pickupPointId, 'PP-GANGA', 'Historical delivered order must NOT be modified');
    assert.equal(otherOrd?.pickupPointId, 'PP-GANGA', 'Another student order must NOT be affected');

    const stuUser = loadPortalUsers().find((u) => u.id === 'STU-101');
    const resolved = resolveStudentSelectedPickupPoint(stuUser?.campusZone, afterOps.pickupPoints, null);
    assert.equal(resolved?.id, targetPp.id, 'Student persisted preference should resolve to new pickup point');
    console.log('[PASS] Global pickup-point sync, lock/cutoff protection, historical preservation, and student isolation verified');
  } finally {
    if (hadOps && prevOps !== null) fs.writeFileSync(opsPath, prevOps, 'utf8');
    else if (!hadOps && fs.existsSync(opsPath)) fs.unlinkSync(opsPath);
    if (hadUsers && prevUsers !== null) fs.writeFileSync(usersPath, prevUsers, 'utf8');
    else if (!hadUsers && fs.existsSync(usersPath)) fs.unlinkSync(usersPath);
  }
}

testPickupPointSyncJson();


import http from 'node:http';
import { isPostgresEnabled, closeDatabasePool } from '../db/client.js';

async function runHttpAndVercelHandlerTests(): Promise<void> {
  process.env.VERCEL = '1';
  const { handleHttp } = await import('./local-server.js');
  // Start an ephemeral HTTP server wrapping handleHttp (the exact handler used by both local-server.ts and api/index.ts)
  const server = http.createServer((req, res) => {
    void handleHttp(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Unauthenticated PUT /api/student/pickup-point -> 401
    const unauthRes = await fetch(`${baseUrl}/api/student/pickup-point`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupPointId: 'PP-GANGA' }),
    });
    assert.equal(unauthRes.status, 401, `Expected 401 for unauthenticated PUT, got ${unauthRes.status}`);

    // 2. Login as student
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'student', password: 'Student@123', expectedRole: 'student' }),
    });
    assert.equal(loginRes.status, 200, 'Student login should succeed');
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(cookie, 'Student session cookie required');

    // Read current dashboard to save original pickup point
    const dashBefore = (await (await fetch(`${baseUrl}/api/student/dashboard`, { headers: { Cookie: cookie } })).json()) as {
      selectedPickupPoint?: { id: string };
      pickupPoints: Array<{ id: string }>;
    };
    const origPpId = dashBefore.selectedPickupPoint?.id || dashBefore.pickupPoints[0]?.id;
    const altPp = dashBefore.pickupPoints.find((pp: { id: string }) => pp.id !== origPpId);
    assert.ok(altPp, 'Need at least 2 active pickup points for test');

    // 3. Invalid pickup point returns 400 (NOT 404 Unknown API route)
    const badRes = await fetch(`${baseUrl}/api/student/pickup-point`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ pickupPointId: 'PP-NONEXISTENT-999' }),
    });
    assert.equal(badRes.status, 400, `Expected 400 for invalid pickup point, got ${badRes.status}`);

    // 4. Valid PUT /api/student/pickup-point returns 200 & updates dashboard
    const okRes = await fetch(`${baseUrl}/api/student/pickup-point`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ pickupPointId: altPp.id }),
    });
    assert.equal(okRes.status, 200, `Expected 200 for valid PUT, got ${okRes.status}`);
    const okBody = (await okRes.json()) as { ok: boolean; selectedPickupPoint?: { id: string } };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.selectedPickupPoint?.id, altPp.id);

    const dashAfter = (await (await fetch(`${baseUrl}/api/student/dashboard`, { headers: { Cookie: cookie } })).json()) as {
      selectedPickupPoint?: { id: string };
    };
    assert.equal(dashAfter.selectedPickupPoint?.id, altPp.id, 'Dashboard should return updated pickup point');

    // 5. Non-student role (rider) cannot call PUT /api/student/pickup-point -> 403
    const riderLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'rider', password: 'Rider@123', expectedRole: 'rider' }),
    });
    const riderCookie = riderLogin.headers.get('set-cookie')?.split(';')[0] || '';
    const riderPut = await fetch(`${baseUrl}/api/student/pickup-point`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: riderCookie },
      body: JSON.stringify({ pickupPointId: altPp.id }),
    });
    assert.equal(riderPut.status, 403, `Expected 403 for rider role, got ${riderPut.status}`);

    // Restore original pickup point for student
    await fetch(`${baseUrl}/api/student/pickup-point`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ pickupPointId: origPpId }),
    });

    console.log(`[PASS] HTTP & Vercel handler PUT /api/student/pickup-point verified (mode=${isPostgresEnabled() ? 'postgres' : 'json'})`);
  } finally {
    server.close();
    if (isPostgresEnabled()) await closeDatabasePool();
  }
}

void runHttpAndVercelHandlerTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
