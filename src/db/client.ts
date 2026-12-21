import 'dotenv/config';
import { neonConfig, Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { sql } from 'drizzle-orm';
import ws from 'ws';
import * as schema from './schema.js';

neonConfig.webSocketConstructor = ws;

let pool: Pool | null = null;
let dbInstance: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function isPostgresEnabled(): boolean {
  const mode = process.env.PERSISTENCE_MODE?.trim().toLowerCase();
  if (mode === 'json' && process.env.NODE_ENV !== 'production') {
    return false;
  }
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function validateDatabaseStartupConfig(): void {
  const isProd = process.env.NODE_ENV === 'production';
  const isVercel = Boolean(process.env.VERCEL);
  const mode = process.env.PERSISTENCE_MODE?.trim().toLowerCase();
  const hasUrl = Boolean(process.env.DATABASE_URL?.trim());

  if (isProd && !hasUrl) {
    if (isVercel) {
      console.warn('[Campus Meals] DATABASE_URL is not configured on Vercel; running with /tmp seeded JSON store.');
      return;
    }
    throw new Error(
      'FATAL: DATABASE_URL is required in production (silent fallback to local JSON is disabled).'
    );
  }
  if (mode === 'postgres' && !hasUrl) {
    throw new Error('FATAL: PERSISTENCE_MODE=postgres is set, but DATABASE_URL is missing.');
  }
}

export function getPool(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }
  pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err: Error) => {
    // Never log connection strings
    console.error('Neon PostgreSQL pool error:', err.message);
  });
  return pool;
}

export function getDb() {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export async function checkDatabaseHealth(): Promise<{
  mode: 'postgres' | 'json';
  connected: boolean;
  latencyMs?: number;
  error?: string;
}> {
  if (!isPostgresEnabled()) {
    return {
      mode: 'json',
      connected: false,
      error: 'DATABASE_URL not configured; running in local JSON development mode.',
    };
  }
  const started = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return { mode: 'postgres', connected: true, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      mode: 'postgres',
      connected: false,
      latencyMs: Date.now() - started,
      error: (err as Error).message,
    };
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}
