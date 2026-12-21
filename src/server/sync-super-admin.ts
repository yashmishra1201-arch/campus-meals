import 'dotenv/config';
import { checkDatabaseHealth, closeDatabasePool, isPostgresEnabled } from '../db/client.js';
import { authRepository } from '../db/repos/auth.js';
import { syncSuperAdminFromEnv as syncJsonSuperAdmin } from './super-admin.js';

async function main(): Promise<void> {
  if (isPostgresEnabled()) {
    const health = await checkDatabaseHealth();
    if (!health.connected) {
      await closeDatabasePool();
      throw new Error(
        `PostgreSQL is enabled (PERSISTENCE_MODE=${process.env.PERSISTENCE_MODE || 'auto'}) but unreachable: ${health.error || 'connection failed'}. ` +
          'If using Neon PostgreSQL, set a valid DATABASE_URL and run "npm run db:migrate" first. ' +
          'If using local JSON mode, set PERSISTENCE_MODE=json in .env.'
      );
    }

    const res = await authRepository.syncSuperAdminFromEnv();
    console.log(`Super Admin sync (postgres): status=${res.status}${res.username ? ` username=${res.username}` : ''}`);
    await closeDatabasePool();
    if (res.status === 'unconfigured') process.exitCode = 1;
    return;
  }

  const res = syncJsonSuperAdmin();
  console.log(`Super Admin sync (json): status=${res.status}${res.username ? ` username=${res.username}` : ''}`);
  if (res.status === 'unconfigured') process.exitCode = 1;
}

main().catch(async (err) => {
  console.error('Super Admin sync failed:', (err as Error).message);
  await closeDatabasePool();
  process.exit(1);
});
