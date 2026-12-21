import fs from 'node:fs';
import path from 'node:path';

export type ActivePlanTier = 'trial-1' | '5-night' | '15-day' | 'monthly';
export type LegacyPlanTier = '3-day' | '6-day';
export type PlanTier = ActivePlanTier | LegacyPlanTier;
export type AddonType = 'none' | 'egg' | 'chicken';

export interface PlanDefinition {
  id: ActivePlanTier;
  name: string;
  meals: number;
  days: number;
  priceInr: number;
  perMealInr: number;
  badge?: string;
}

export interface UnitEconomicsAssumptions {
  foodCogsInr: number;
  packagingQrInr: number;
  utilitiesSpoilageInr: number;
  partnerNetPayoutInr: number;
  partnerCm1Inr: number;
  swiggyCommissionInr: number;
  deliveryCostPilotInr: number;
  walletMcpRefundReserveInr: number;
  swiggyNetCm1Inr: number;
  fixedMonthlyOpsInr: number;
}

export interface PricingConfig {
  version: number;
  updatedAt: string;
  updatedBy: string;
  note: string;
  standardMealInr: number;
  singleNightTrialInr: number;
  monthlyMealRateInr: number;
  addons: Record<AddonType, number>;
  plans: Record<ActivePlanTier, PlanDefinition>;
  unitEconomics: UnitEconomicsAssumptions;
}

export interface PricingVersionRecord {
  version: number;
  updatedAt: string;
  updatedBy: string;
  note: string;
  config: PricingConfig;
}

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  version: 1,
  updatedAt: '2026-12-22T00:00:00.000Z',
  updatedBy: 'memorandum-seed',
  note: 'Financial Memorandum — Swiggy Late-Night Campus Hub-and-Spoke Unit Economics',
  standardMealInr: 149,
  singleNightTrialInr: 159,
  monthlyMealRateInr: 139,
  addons: {
    none: 0,
    egg: 20,
    chicken: 40,
  },
  plans: {
    'trial-1': {
      id: 'trial-1',
      name: 'Single-Night Trial',
      meals: 1,
      days: 1,
      priceInr: 159,
      perMealInr: 159,
      badge: 'Trial',
    },
    '5-night': {
      id: '5-night',
      name: '5-Night Weekday Pass',
      meals: 5,
      days: 7,
      priceInr: 745,
      perMealInr: 149,
    },
    '15-day': {
      id: '15-day',
      name: '15-Day Campus Pass',
      meals: 15,
      days: 15,
      priceInr: 2235,
      perMealInr: 149,
      badge: 'Popular',
    },
    monthly: {
      id: 'monthly',
      name: 'Monthly Campus Pass',
      meals: 26,
      days: 30,
      priceInr: 3614,
      perMealInr: 139,
      badge: 'Best Value',
    },
  },
  unitEconomics: {
    foodCogsInr: 42.0,
    packagingQrInr: 11.5,
    utilitiesSpoilageInr: 9.5,
    partnerNetPayoutInr: 111.22,
    partnerCm1Inr: 48.22,
    swiggyCommissionInr: 26.0,
    deliveryCostPilotInr: 8.93,
    walletMcpRefundReserveInr: 3.5,
    swiggyNetCm1Inr: 13.57,
    fixedMonthlyOpsInr: 120000,
  },
};

export const LEGACY_PLAN_CATALOG: Record<LegacyPlanTier, { meals: number; days: number; priceInr: number; label: string }> = {
  '3-day': { meals: 3, days: 3, priceInr: 369, label: '3-Day Trial Pass (Legacy)' },
  '6-day': { meals: 6, days: 6, priceInr: 714, label: '6-Day Week Pass (Legacy)' },
};

const DATA_DIR = path.resolve(process.cwd(), '.data');
const PRICING_VERSIONS_PATH = path.join(DATA_DIR, 'pricing-versions.json');

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function roundInr(n: number): number {
  return Math.round(n * 100) / 100;
}

export function loadJsonPricingHistory(): PricingVersionRecord[] {
  ensureDir();
  if (!fs.existsSync(PRICING_VERSIONS_PATH)) {
    const initial: PricingVersionRecord[] = [
      {
        version: DEFAULT_PRICING_CONFIG.version,
        updatedAt: DEFAULT_PRICING_CONFIG.updatedAt,
        updatedBy: DEFAULT_PRICING_CONFIG.updatedBy,
        note: DEFAULT_PRICING_CONFIG.note,
        config: DEFAULT_PRICING_CONFIG,
      },
    ];
    fs.writeFileSync(PRICING_VERSIONS_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(PRICING_VERSIONS_PATH, 'utf8')) as PricingVersionRecord[];
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // fallback below
  }
  return [
    {
      version: DEFAULT_PRICING_CONFIG.version,
      updatedAt: DEFAULT_PRICING_CONFIG.updatedAt,
      updatedBy: DEFAULT_PRICING_CONFIG.updatedBy,
      note: DEFAULT_PRICING_CONFIG.note,
      config: DEFAULT_PRICING_CONFIG,
    },
  ];
}

export function getActiveJsonPricingConfig(): PricingConfig {
  const history = loadJsonPricingHistory();
  return history[0]?.config ?? DEFAULT_PRICING_CONFIG;
}

export function validateAndBuildNextPricingConfig(
  current: PricingConfig,
  patch: {
    standardMealInr?: number;
    singleNightTrialInr?: number;
    monthlyMealRateInr?: number;
    eggAddonInr?: number;
    chickenAddonInr?: number;
    foodCogsInr?: number;
    packagingQrInr?: number;
    utilitiesSpoilageInr?: number;
    partnerNetPayoutInr?: number;
    swiggyCommissionInr?: number;
    deliveryCostPilotInr?: number;
    walletMcpRefundReserveInr?: number;
    fixedMonthlyOpsInr?: number;
    note?: string;
  },
  updatedBy: string
): { ok: true; config: PricingConfig } | { ok: false; error: string } {
  const num = (v: unknown, fallback: number, min = 0, max = 500000): number | null => {
    if (v === undefined) return fallback;
    const parsed = Number(v);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
    return roundInr(parsed);
  };

  const standardMealInr = num(patch.standardMealInr, current.standardMealInr, 1, 5000);
  const singleNightTrialInr = num(patch.singleNightTrialInr, current.singleNightTrialInr, 1, 5000);
  const monthlyMealRateInr = num(patch.monthlyMealRateInr, current.monthlyMealRateInr, 1, 5000);
  const eggAddonInr = num(patch.eggAddonInr, current.addons.egg, 0, 1000);
  const chickenAddonInr = num(patch.chickenAddonInr, current.addons.chicken, 0, 1000);

  const foodCogsInr = num(patch.foodCogsInr, current.unitEconomics.foodCogsInr, 0, 5000);
  const packagingQrInr = num(patch.packagingQrInr, current.unitEconomics.packagingQrInr, 0, 1000);
  const utilitiesSpoilageInr = num(patch.utilitiesSpoilageInr, current.unitEconomics.utilitiesSpoilageInr, 0, 1000);
  const partnerNetPayoutInr = num(patch.partnerNetPayoutInr, current.unitEconomics.partnerNetPayoutInr, 0, 5000);
  const swiggyCommissionInr = num(patch.swiggyCommissionInr, current.unitEconomics.swiggyCommissionInr, 0, 5000);
  const deliveryCostPilotInr = num(patch.deliveryCostPilotInr, current.unitEconomics.deliveryCostPilotInr, 0, 1000);
  const walletMcpRefundReserveInr = num(
    patch.walletMcpRefundReserveInr,
    current.unitEconomics.walletMcpRefundReserveInr,
    0,
    1000
  );
  const fixedMonthlyOpsInr = num(patch.fixedMonthlyOpsInr, current.unitEconomics.fixedMonthlyOpsInr, 0, 10_000_000);

  if (
    standardMealInr === null ||
    singleNightTrialInr === null ||
    monthlyMealRateInr === null ||
    eggAddonInr === null ||
    chickenAddonInr === null ||
    foodCogsInr === null ||
    packagingQrInr === null ||
    utilitiesSpoilageInr === null ||
    partnerNetPayoutInr === null ||
    swiggyCommissionInr === null ||
    deliveryCostPilotInr === null ||
    walletMcpRefundReserveInr === null ||
    fixedMonthlyOpsInr === null
  ) {
    return { ok: false, error: 'All pricing and cost assumptions must be valid non-negative numbers within bounds.' };
  }

  const partnerCost = roundInr(foodCogsInr + packagingQrInr + utilitiesSpoilageInr);
  const partnerCm1Inr = roundInr(partnerNetPayoutInr - partnerCost);
  const swiggyNetCm1Inr = roundInr(swiggyCommissionInr - deliveryCostPilotInr - walletMcpRefundReserveInr);

  const now = new Date().toISOString();
  const nextVersion = current.version + 1;
  const note = (patch.note || '').trim() || `Pricing update v${nextVersion}`;

  const next: PricingConfig = {
    version: nextVersion,
    updatedAt: now,
    updatedBy,
    note,
    standardMealInr,
    singleNightTrialInr,
    monthlyMealRateInr,
    addons: {
      none: 0,
      egg: eggAddonInr,
      chicken: chickenAddonInr,
    },
    plans: {
      'trial-1': {
        id: 'trial-1',
        name: 'Single-Night Trial',
        meals: 1,
        days: 1,
        priceInr: singleNightTrialInr,
        perMealInr: singleNightTrialInr,
        badge: 'Trial',
      },
      '5-night': {
        id: '5-night',
        name: '5-Night Weekday Pass',
        meals: 5,
        days: 7,
        priceInr: roundInr(standardMealInr * 5),
        perMealInr: standardMealInr,
      },
      '15-day': {
        id: '15-day',
        name: '15-Day Campus Pass',
        meals: 15,
        days: 15,
        priceInr: roundInr(standardMealInr * 15),
        perMealInr: standardMealInr,
        badge: 'Popular',
      },
      monthly: {
        id: 'monthly',
        name: 'Monthly Campus Pass',
        meals: 26,
        days: 30,
        priceInr: roundInr(monthlyMealRateInr * 26),
        perMealInr: monthlyMealRateInr,
        badge: 'Best Value',
      },
    },
    unitEconomics: {
      foodCogsInr,
      packagingQrInr,
      utilitiesSpoilageInr,
      partnerNetPayoutInr,
      partnerCm1Inr,
      swiggyCommissionInr,
      deliveryCostPilotInr,
      walletMcpRefundReserveInr,
      swiggyNetCm1Inr,
      fixedMonthlyOpsInr,
    },
  };

  return { ok: true, config: next };
}

export function saveJsonPricingVersion(config: PricingConfig): PricingVersionRecord[] {
  const history = loadJsonPricingHistory();
  const next: PricingVersionRecord[] = [
    {
      version: config.version,
      updatedAt: config.updatedAt,
      updatedBy: config.updatedBy,
      note: config.note,
      config,
    },
    ...history,
  ].slice(0, 50);
  ensureDir();
  fs.writeFileSync(PRICING_VERSIONS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function isValidActivePlan(plan: string): plan is ActivePlanTier {
  return plan === 'trial-1' || plan === '5-night' || plan === '15-day' || plan === 'monthly';
}

export function isValidAddonType(addon: string): addon is AddonType {
  return addon === 'none' || addon === 'egg' || addon === 'chicken';
}

export function getPlanInfo(
  plan: string,
  config: PricingConfig = DEFAULT_PRICING_CONFIG
): { meals: number; days: number; priceInr: number; perMealInr: number; label: string; isLegacy: boolean } | null {
  if (isValidActivePlan(plan)) {
    const p = config.plans[plan];
    return {
      meals: p.meals,
      days: p.days,
      priceInr: p.priceInr,
      perMealInr: p.perMealInr,
      label: p.name,
      isLegacy: false,
    };
  }
  if (plan === '3-day' || plan === '6-day') {
    const leg = LEGACY_PLAN_CATALOG[plan];
    return {
      meals: leg.meals,
      days: leg.days,
      priceInr: leg.priceInr,
      perMealInr: roundInr(leg.priceInr / leg.meals),
      label: leg.label,
      isLegacy: true,
    };
  }
  return null;
}

export function computePlanSavingsVsStandard(
  plan: PlanDefinition,
  standardMealInr: number
): { savingsInr: number; savingsPerMealInr: number } {
  const standardTotal = roundInr(standardMealInr * plan.meals);
  const diff = roundInr(standardTotal - plan.priceInr);
  if (diff <= 0) return { savingsInr: 0, savingsPerMealInr: 0 };
  return {
    savingsInr: diff,
    savingsPerMealInr: roundInr(diff / plan.meals),
  };
}

export interface OrderFinancialInput {
  orderId: string;
  restaurantId: string;
  restaurantName?: string;
  pickupPointId: string;
  pickupPointName: string;
  mealDate: string;
  status: string;
  amountInr: number;
  addonType?: string;
  addonPriceInr?: number;
  dishId?: string;
  dishName?: string;
  riderId?: string;
}

export interface FinancialSummary {
  pricingVersion: number;
  eligibleMeals: number;
  deliveredMeals: number;
  cancelledOrSkippedMeals: number;
  grossMealRevenueInr: number;
  addonRevenueInr: number;
  gmvInr: number;
  averageSellingPriceInr: number;
  swiggyCommissionRevenueInr: number;
  partnerPayoutInr: number;
  partnerCostModelledInr: number;
  partnerContributionCm1Inr: number;
  deliveryCostInr: number;
  walletMcpReserveInr: number;
  swiggyNetContributionCm1Inr: number;
  refundsAndAdjustmentsInr: number;
  fixedMonthlyOpsAssumedInr: number;
  breakEvenMealsPerMonth: number;
  projectedMonthlySwiggyCm1Inr: number;
  projectedMonthlyEbitdaInr: number;
}

/**
 * Computes transparent unit-economics & operational financials from actual orders
 * using the Financial Memorandum's definitions (GMV != Swiggy Revenue).
 */
export function computeFinancialSummary(
  orders: OrderFinancialInput[],
  config: PricingConfig,
  refundsAndAdjustmentsInr = 0
): FinancialSummary {
  const ue = config.unitEconomics;
  const eligible = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'skipped');
  const delivered = eligible.filter((o) => o.status === 'delivered' || o.status === 'handed_over');
  const nonEligible = orders.filter((o) => o.status === 'cancelled' || o.status === 'skipped');

  let grossMealRevenue = 0;
  let addonRevenue = 0;
  for (const o of eligible) {
    const addon = roundInr(Number(o.addonPriceInr || 0));
    const total = roundInr(Number(o.amountInr || config.standardMealInr));
    const base = Math.max(0, roundInr(total - addon));
    grossMealRevenue += base;
    addonRevenue += addon;
  }

  grossMealRevenue = roundInr(grossMealRevenue);
  addonRevenue = roundInr(addonRevenue);
  const gmvInr = roundInr(grossMealRevenue + addonRevenue);
  const eligibleMeals = eligible.length;
  const asp = eligibleMeals > 0 ? roundInr(gmvInr / eligibleMeals) : config.standardMealInr;

  const swiggyCommissionRevenueInr = roundInr(eligibleMeals * ue.swiggyCommissionInr);
  const partnerPayoutInr = roundInr(eligibleMeals * ue.partnerNetPayoutInr + addonRevenue);
  const partnerCostModelledInr = roundInr(
    eligibleMeals * (ue.foodCogsInr + ue.packagingQrInr + ue.utilitiesSpoilageInr)
  );
  const partnerContributionCm1Inr = roundInr(partnerPayoutInr - partnerCostModelledInr);
  const deliveryCostInr = roundInr(eligibleMeals * ue.deliveryCostPilotInr);
  const walletMcpReserveInr = roundInr(eligibleMeals * ue.walletMcpRefundReserveInr);
  const swiggyNetContributionCm1Inr = roundInr(
    swiggyCommissionRevenueInr - deliveryCostInr - walletMcpReserveInr - refundsAndAdjustmentsInr
  );

  const breakEvenMealsPerMonth =
    ue.swiggyNetCm1Inr > 0 ? Math.ceil(ue.fixedMonthlyOpsInr / ue.swiggyNetCm1Inr) : 0;

  // Projected monthly run-rate assuming 30-day extrapolation of observed daily rate (or minimum 1 day)
  const uniqueDates = new Set(eligible.map((o) => o.mealDate)).size || 1;
  const avgMealsPerDay = eligibleMeals / uniqueDates;
  const projectedMonthlyMeals = avgMealsPerDay * 30;
  const projectedMonthlySwiggyCm1Inr = roundInr(projectedMonthlyMeals * ue.swiggyNetCm1Inr);
  const projectedMonthlyEbitdaInr = roundInr(projectedMonthlySwiggyCm1Inr - ue.fixedMonthlyOpsInr);

  return {
    pricingVersion: config.version,
    eligibleMeals,
    deliveredMeals: delivered.length,
    cancelledOrSkippedMeals: nonEligible.length,
    grossMealRevenueInr: grossMealRevenue,
    addonRevenueInr: addonRevenue,
    gmvInr,
    averageSellingPriceInr: asp,
    swiggyCommissionRevenueInr,
    partnerPayoutInr,
    partnerCostModelledInr,
    partnerContributionCm1Inr,
    deliveryCostInr,
    walletMcpReserveInr,
    swiggyNetContributionCm1Inr,
    refundsAndAdjustmentsInr: roundInr(refundsAndAdjustmentsInr),
    fixedMonthlyOpsAssumedInr: ue.fixedMonthlyOpsInr,
    breakEvenMealsPerMonth,
    projectedMonthlySwiggyCm1Inr,
    projectedMonthlyEbitdaInr,
  };
}
