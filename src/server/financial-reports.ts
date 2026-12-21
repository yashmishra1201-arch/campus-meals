import {
  computeFinancialSummary,
  roundInr,
  type FinancialSummary,
  type OrderFinancialInput,
  type PricingConfig,
  type PricingVersionRecord,
} from './pricing-engine.js';

export interface RestaurantFinancialReport {
  restaurantId: string;
  pricingVersion: number;
  ordersReceived: number;
  mealsPreparedDispatched: number;
  grossOrderValueInr: number;
  addonRevenueInr: number;
  partnerPayoutInr: number;
  swiggyCommissionDeductionInr: number;
  costAssumptions: {
    foodCogsInr: number;
    packagingQrInr: number;
    utilitiesSpoilageInr: number;
    totalPartnerCostPerMealInr: number;
  };
  partnerCostModelledInr: number;
  partnerCm1TotalInr: number;
  partnerCm1PerMealInr: number;
  settlementHistory: Array<{
    mealDate: string;
    meals: number;
    grossInr: number;
    payoutInr: number;
    commissionInr: number;
    status: 'Settled' | 'Pending Cutoff';
  }>;
}

export interface RiderFinancialReport {
  riderId: string;
  pricingVersion: number;
  completedDeliveries: number;
  pendingDeliveries: number;
  assignedBatches: number;
  payoutPerDeliveryInr: number;
  totalEarningsInr: number;
  pendingSettlementInr: number;
  completedSettlementInr: number;
  completionRatePct: number;
  earningsByDay: Array<{ date: string; deliveries: number; earningsInr: number }>;
  earningsByMonth: Array<{ month: string; deliveries: number; earningsInr: number }>;
}

export interface AdminFinancialFilter {
  startDate?: string;
  endDate?: string;
  campus?: string;
  restaurantId?: string;
  vegFilter?: 'all' | 'veg' | 'nonveg';
}

export interface AdminFinancialReport {
  pricingVersion: number;
  filters: AdminFinancialFilter;
  summary: FinancialSummary;
  periods: {
    daily: { meals: number; gmvInr: number; date: string };
    weekly: { meals: number; gmvInr: number };
    monthly: { meals: number; gmvInr: number };
  };
  byRestaurant: Array<{
    restaurantId: string;
    meals: number;
    gmvInr: number;
    partnerPayoutInr: number;
    swiggyCommissionInr: number;
    swiggyCm1Inr: number;
  }>;
  byCampus: Array<{
    campus: string;
    meals: number;
    gmvInr: number;
  }>;
}

export function buildRestaurantFinancials(
  allOrders: OrderFinancialInput[],
  restaurantId: string,
  pricing: PricingConfig,
  todayStr: string
): RestaurantFinancialReport {
  const ownOrders = allOrders.filter((o) => o.restaurantId === restaurantId);
  const eligible = ownOrders.filter((o) => o.status !== 'cancelled' && o.status !== 'skipped');
  const preparedOrDispatched = eligible.filter((o) =>
    ['preparing', 'packed', 'ready_for_dispatch', 'handed_over', 'delivered'].includes(o.status)
  );
  const summary = computeFinancialSummary(eligible, pricing);
  const ue = pricing.unitEconomics;
  const totalPartnerCostPerMeal = roundInr(ue.foodCogsInr + ue.packagingQrInr + ue.utilitiesSpoilageInr);

  const byDate = new Map<string, OrderFinancialInput[]>();
  for (const o of eligible) {
    const list = byDate.get(o.mealDate) || [];
    list.push(o);
    byDate.set(o.mealDate, list);
  }

  const settlementHistory = Array.from(byDate.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([mealDate, list]) => {
      const s = computeFinancialSummary(list, pricing);
      const allDelivered = list.every((o) => o.status === 'delivered' || o.status === 'handed_over');
      return {
        mealDate,
        meals: s.eligibleMeals,
        grossInr: s.gmvInr,
        payoutInr: s.partnerPayoutInr,
        commissionInr: s.swiggyCommissionRevenueInr,
        status: (mealDate < todayStr || allDelivered ? 'Settled' : 'Pending Cutoff') as 'Settled' | 'Pending Cutoff',
      };
    });

  return {
    restaurantId,
    pricingVersion: pricing.version,
    ordersReceived: eligible.length,
    mealsPreparedDispatched: preparedOrDispatched.length,
    grossOrderValueInr: summary.gmvInr,
    addonRevenueInr: summary.addonRevenueInr,
    partnerPayoutInr: summary.partnerPayoutInr,
    swiggyCommissionDeductionInr: summary.swiggyCommissionRevenueInr,
    costAssumptions: {
      foodCogsInr: ue.foodCogsInr,
      packagingQrInr: ue.packagingQrInr,
      utilitiesSpoilageInr: ue.utilitiesSpoilageInr,
      totalPartnerCostPerMealInr: totalPartnerCostPerMeal,
    },
    partnerCostModelledInr: summary.partnerCostModelledInr,
    partnerCm1TotalInr: summary.partnerContributionCm1Inr,
    partnerCm1PerMealInr: ue.partnerCm1Inr,
    settlementHistory,
  };
}

export function buildRiderFinancials(
  allOrders: OrderFinancialInput[],
  allBatches: Array<{ riderId?: string | null; status: string }>,
  riderId: string,
  pricing: PricingConfig
): RiderFinancialReport {
  const riderOrders = allOrders.filter(
    (o) => o.riderId === riderId && o.status !== 'cancelled' && o.status !== 'skipped'
  );
  const completed = riderOrders.filter((o) => o.status === 'delivered' || o.status === 'handed_over');
  const pending = riderOrders.filter((o) => o.status !== 'delivered' && o.status !== 'handed_over');
  const assignedBatches = allBatches.filter((b) => b.riderId === riderId).length;
  const payout = pricing.unitEconomics.deliveryCostPilotInr;

  const byDay = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const o of completed) {
    byDay.set(o.mealDate, (byDay.get(o.mealDate) || 0) + 1);
    const month = o.mealDate.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) || 0) + 1);
  }

  const earningsByDay = Array.from(byDay.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, deliveries]) => ({
      date,
      deliveries,
      earningsInr: roundInr(deliveries * payout),
    }));

  const earningsByMonth = Array.from(byMonth.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, deliveries]) => ({
      month,
      deliveries,
      earningsInr: roundInr(deliveries * payout),
    }));

  const completedSettlementInr = roundInr(completed.length * payout);
  const pendingSettlementInr = roundInr(pending.length * payout);
  const completionRatePct =
    riderOrders.length > 0 ? Math.round((completed.length / riderOrders.length) * 100) : 0;

  return {
    riderId,
    pricingVersion: pricing.version,
    completedDeliveries: completed.length,
    pendingDeliveries: pending.length,
    assignedBatches,
    payoutPerDeliveryInr: payout,
    totalEarningsInr: completedSettlementInr,
    pendingSettlementInr,
    completedSettlementInr,
    completionRatePct,
    earningsByDay,
    earningsByMonth,
  };
}

export function buildAdminFinancials(
  allOrders: Array<OrderFinancialInput & { isVeg?: boolean }>,
  pickupPoints: Array<{ id: string; name: string; zone: string }>,
  pricing: PricingConfig,
  todayStr: string,
  filters: AdminFinancialFilter = {}
): AdminFinancialReport {
  const zoneByPpId = new Map(pickupPoints.map((p) => [p.id, p.zone]));
  const filtered = allOrders.filter((o) => {
    if (filters.startDate && o.mealDate < filters.startDate) return false;
    if (filters.endDate && o.mealDate > filters.endDate) return false;
    if (filters.restaurantId && filters.restaurantId !== 'all' && o.restaurantId !== filters.restaurantId) return false;
    if (filters.campus && filters.campus !== 'all') {
      const zone = zoneByPpId.get(o.pickupPointId) || '';
      if (zone !== filters.campus && o.pickupPointId !== filters.campus) return false;
    }
    if (filters.vegFilter === 'veg' && o.isVeg === false) return false;
    if (filters.vegFilter === 'nonveg' && o.isVeg !== false) return false;
    return true;
  });

  const summary = computeFinancialSummary(filtered, pricing);

  const todayOrders = filtered.filter((o) => o.mealDate === todayStr);
  const todaySummary = computeFinancialSummary(todayOrders, pricing);

  const weekAgoDate = new Date(`${todayStr}T00:00:00Z`);
  weekAgoDate.setUTCDate(weekAgoDate.getUTCDate() - 6);
  const weekStartStr = weekAgoDate.toISOString().slice(0, 10);
  const weekSummary = computeFinancialSummary(
    filtered.filter((o) => o.mealDate >= weekStartStr && o.mealDate <= todayStr),
    pricing
  );

  const monthPrefix = todayStr.slice(0, 7);
  const monthSummary = computeFinancialSummary(
    filtered.filter((o) => o.mealDate.startsWith(monthPrefix)),
    pricing
  );

  const restMap = new Map<string, OrderFinancialInput[]>();
  const campusMap = new Map<string, OrderFinancialInput[]>();
  for (const o of filtered) {
    if (o.status === 'cancelled' || o.status === 'skipped') continue;
    const rl = restMap.get(o.restaurantId) || [];
    rl.push(o);
    restMap.set(o.restaurantId, rl);

    const campus = zoneByPpId.get(o.pickupPointId) || o.pickupPointName;
    const cl = campusMap.get(campus) || [];
    cl.push(o);
    campusMap.set(campus, cl);
  }

  const byRestaurant = Array.from(restMap.entries()).map(([restaurantId, list]) => {
    const s = computeFinancialSummary(list, pricing);
    return {
      restaurantId,
      meals: s.eligibleMeals,
      gmvInr: s.gmvInr,
      partnerPayoutInr: s.partnerPayoutInr,
      swiggyCommissionInr: s.swiggyCommissionRevenueInr,
      swiggyCm1Inr: s.swiggyNetContributionCm1Inr,
    };
  });

  const byCampus = Array.from(campusMap.entries()).map(([campus, list]) => {
    const s = computeFinancialSummary(list, pricing);
    return {
      campus,
      meals: s.eligibleMeals,
      gmvInr: s.gmvInr,
    };
  });

  return {
    pricingVersion: pricing.version,
    filters,
    summary,
    periods: {
      daily: { meals: todaySummary.eligibleMeals, gmvInr: todaySummary.gmvInr, date: todayStr },
      weekly: { meals: weekSummary.eligibleMeals, gmvInr: weekSummary.gmvInr },
      monthly: { meals: monthSummary.eligibleMeals, gmvInr: monthSummary.gmvInr },
    },
    byRestaurant,
    byCampus,
  };
}

export interface SuperAdminFinancialReport extends AdminFinancialReport {
  pricingConfig: PricingConfig;
  versionHistory: PricingVersionRecord[];
  financialAuditLogs: Array<{
    id: string;
    timestamp: string;
    actor: string;
    action: string;
    outcome: string;
    detail: string;
  }>;
}
