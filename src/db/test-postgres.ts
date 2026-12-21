import 'dotenv/config';
import { checkDatabaseHealth, closeDatabasePool, isPostgresEnabled } from './client.js';
import { runJsonToPostgresImport } from './migrate-json.js';
import {
  adminRepository,
  campusMenuRepository,
  publicRepository,
  riderRepository,
  studentRepository,
  superAdminRepository,
} from './repositories.js';

async function main() {
  if (!isPostgresEnabled()) {
    console.log('SKIPPED: DATABASE_URL is not configured. Configure Neon DATABASE_URL in .env to run live PostgreSQL integration tests.');
    return;
  }

  const health = await checkDatabaseHealth();
  console.log('1. DB Health:', JSON.stringify(health));
  if (!health.connected) {
    throw new Error(`Database connection failed: ${health.error}`);
  }

  const migration = await runJsonToPostgresImport();
  console.log('2. JSON Import:', JSON.stringify(migration.imported), 'failed:', migration.failed.length);

  const migration2 = await runJsonToPostgresImport();
  console.log('3. Idempotent Re-import failed count:', migration2.failed.length);

  const pub = await publicRepository.getPublicMenu();
  const cMenu = await campusMenuRepository.listAll();
  const bal = await studentRepository.topUpWalletTx('STU-101', 500);
  const sub = await studentRepository.activateSubscriptionTx('STU-101', 'trial-1');
  const saOv = await superAdminRepository.getOverview();
  const adOv = await adminRepository.getOverview({ id: 'ADM-401', name: 'Naina S.', email: 'naina.ops@campusmeals.in' });

  const [r1, r2] = await Promise.all([
    riderRepository.redeemQrAtomicTx({ qrToken: 'NONEXISTENT-QR', riderId: 'RID-201' }),
    riderRepository.redeemQrAtomicTx({ qrToken: 'NONEXISTENT-QR', riderId: 'RID-201' }),
  ]);

  console.log('4. Repos:', JSON.stringify({
    publicMenu: pub.menu.length,
    campusMenu: cMenu.length,
    walletBalance: bal,
    subOk: sub.ok,
    saPartners: saOv.partnersCount,
    adminOrders: adOv.orders.length,
    qrChecks: [r1.status, r2.status],
  }));

  await closeDatabasePool();
}

main().catch(async (err) => {
  console.error('PostgreSQL integration test failed:', (err as Error).message);
  await closeDatabasePool();
  process.exit(1);
});
