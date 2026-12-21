import { desc } from 'drizzle-orm';
import { getDb } from '../client.js';
import { pricingVersions } from '../schema.js';
import {
  DEFAULT_PRICING_CONFIG,
  type PricingConfig,
  type PricingVersionRecord,
} from '../../server/pricing-engine.js';

export const pricingRepository = {
  async ensureSeeded(): Promise<PricingConfig> {
    const db = getDb();
    const existing = await db
      .select()
      .from(pricingVersions)
      .orderBy(desc(pricingVersions.version))
      .limit(1);
    if (existing[0]) {
      return existing[0].config as unknown as PricingConfig;
    }

    await db
      .insert(pricingVersions)
      .values({
        version: DEFAULT_PRICING_CONFIG.version,
        config: DEFAULT_PRICING_CONFIG as unknown as Record<string, unknown>,
        updatedBy: DEFAULT_PRICING_CONFIG.updatedBy,
        note: DEFAULT_PRICING_CONFIG.note,
      })
      .onConflictDoNothing();

    return DEFAULT_PRICING_CONFIG;
  },

  async getActiveConfig(): Promise<PricingConfig> {
    return this.ensureSeeded();
  },

  async listVersions(limit = 30): Promise<PricingVersionRecord[]> {
    await this.ensureSeeded();
    const db = getDb();
    const rows = await db
      .select()
      .from(pricingVersions)
      .orderBy(desc(pricingVersions.version))
      .limit(limit);
    return rows.map((r) => ({
      version: r.version,
      updatedAt: r.createdAt.toISOString(),
      updatedBy: r.updatedBy,
      note: r.note,
      config: r.config as unknown as PricingConfig,
    }));
  },

  async saveNewVersion(config: PricingConfig): Promise<PricingVersionRecord[]> {
    const db = getDb();
    await db.insert(pricingVersions).values({
      version: config.version,
      config: config as unknown as Record<string, unknown>,
      updatedBy: config.updatedBy,
      note: config.note,
    });
    return this.listVersions();
  },
};
