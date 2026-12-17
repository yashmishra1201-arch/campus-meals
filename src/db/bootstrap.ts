import { eq } from 'drizzle-orm';
import { getDb, isPostgresEnabled } from './client.js';
import { hashPasswordScrypt } from './repos/auth.js';
import { mealSlots, pickupPoints, systemSettings, users, walletAccounts } from './schema.js';

let bootstrapped = false;

/**
 * Idempotently seeds baseline operational reference data (pickup points, meal slots,
 * system settings) and ensures the 4 portal demo accounts have valid scrypt hashes
 * when imported from super-admin-enterprise.json with 'seeded-no-login'.
 */
export async function ensurePostgresDefaultsSeeded(): Promise<void> {
  if (!isPostgresEnabled() || bootstrapped) return;
  bootstrapped = true;

  const db = getDb();
  const demoAccounts = [
    {
      id: 'STU-101',
      username: 'student',
      email: 'aarav.m@campus.edu',
      name: 'Aarav Mehta',
      role: 'student',
      campusZone: 'Ganga Block A',
      restaurantId: null as string | null,
      password: process.env.DEMO_STUDENT_PASSWORD || 'Student@123',
    },
    {
      id: 'RID-201',
      username: 'rider',
      email: 'imran.rider@campusmeals.in',
      name: 'Imran Khan',
      role: 'rider',
      campusZone: 'North Loop',
      restaurantId: null as string | null,
      password: process.env.DEMO_RIDER_PASSWORD || 'Rider@123',
    },
    {
      id: 'KIT-301',
      username: 'restaurant',
      email: 'lakshmi@kitchen01.in',
      name: 'Lakshmi R. (Kitchen 01)',
      role: 'restaurant',
      campusZone: 'Central Partner Kitchen 01',
      restaurantId: 'REST-01',
      password: process.env.DEMO_RESTAURANT_PASSWORD || 'Kitchen@123',
    },
    {
      id: 'ADM-401',
      username: 'admin',
      email: 'naina.ops@campusmeals.in',
      name: 'Naina S.',
      role: 'admin',
      campusZone: 'Campus Control',
      restaurantId: null as string | null,
      password: process.env.DEMO_ADMIN_PASSWORD || 'Admin@123',
    },
  ];

  for (const acc of demoAccounts) {
    const existing = await db.select().from(users).where(eq(users.id, acc.id)).limit(1);
    if (!existing[0]) {
      await db
        .insert(users)
        .values({
          id: acc.id,
          username: acc.username,
          email: acc.email,
          name: acc.name,
          role: acc.role,
          status: 'active',
          passwordHash: hashPasswordScrypt(acc.password),
          restaurantId: acc.restaurantId,
          campusZone: acc.campusZone,
        })
        .onConflictDoNothing();
    } else if (existing[0].passwordHash === 'seeded-no-login') {
      await db
        .update(users)
        .set({
          username: acc.username,
          passwordHash: hashPasswordScrypt(acc.password),
          restaurantId: acc.restaurantId ?? existing[0].restaurantId,
        })
        .where(eq(users.id, acc.id));
    }
  }

  await db
    .insert(walletAccounts)
    .values({ studentId: 'STU-101', balanceInr: '4500' })
    .onConflictDoNothing();

  const defaultPickupPoints = [
    { id: 'PP-GANGA', name: 'Ganga Hostel Block A Gate', zone: 'North Campus', batchCode: 'B-N1', active: true },
    { id: 'PP-YAMUNA', name: 'Yamuna Wing Lobby', zone: 'North Campus', batchCode: 'B-N2', active: true },
    { id: 'PP-KAVERI', name: 'Kaveri Academic Atrium', zone: 'Central Campus', batchCode: 'B-C1', active: true },
    { id: 'PP-NARMADA', name: 'Narmada Mess Lawns', zone: 'South Campus', batchCode: 'B-S1', active: true },
  ];
  for (const pp of defaultPickupPoints) {
    await db.insert(pickupPoints).values(pp).onConflictDoNothing();
  }

  const defaultMealSlots = [
    { id: 'SLOT-2200', label: 'Night Batch (10:00 PM)', deliveryWindow: '10:00 PM – 10:25 PM', cutoffTime: '20:00', active: true },
    { id: 'SLOT-1300', label: 'Lunch Batch (1:00 PM)', deliveryWindow: '1:00 PM – 1:25 PM', cutoffTime: '11:00', active: true },
  ];
  for (const ms of defaultMealSlots) {
    await db.insert(mealSlots).values(ms).onConflictDoNothing();
  }

  await db
    .insert(systemSettings)
    .values({
      id: 'default',
      campusName: 'Campus Meals — Central University',
      cutoffTime: '20:00',
      maxBatchCapacity: 60,
      maintenanceMode: false,
      requirePartnerApprovalBeforeSync: true,
    })
    .onConflictDoNothing();
}
