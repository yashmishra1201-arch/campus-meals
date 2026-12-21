import assert from 'node:assert/strict';
import {
  buildAdminFinancials,
  buildRestaurantFinancials,
  buildRiderFinancials,
} from './financial-reports.js';
import {
  computeFinancialSummary,
  computePlanSavingsVsStandard,
  DEFAULT_PRICING_CONFIG,
  getPlanInfo,
  isValidActivePlan,
  validateAndBuildNextPricingConfig,
} from './pricing-engine.js';

function testMemorandumCatalogue(): void {
  const c = DEFAULT_PRICING_CONFIG;
  assert.equal(c.singleNightTrialInr, 159);
  assert.equal(c.standardMealInr, 149);
  assert.equal(c.monthlyMealRateInr, 139);
  assert.equal(c.addons.egg, 20);
  assert.equal(c.addons.chicken, 40);

  assert.equal(c.plans['trial-1'].priceInr, 159);
  assert.equal(c.plans['trial-1'].meals, 1);
  assert.equal(c.plans['5-night'].priceInr, 745);
  assert.equal(c.plans['5-night'].meals, 5);
  assert.equal(c.plans['15-day'].priceInr, 2235);
  assert.equal(c.plans['15-day'].meals, 15);
  assert.equal(c.plans.monthly.priceInr, 3614);
  assert.equal(c.plans.monthly.meals, 26);
  assert.equal(c.plans.monthly.perMealInr, 139);

  // Outdated plans retired from active catalogue but readable for legacy history
  assert.equal(isValidActivePlan('3-day'), false);
  assert.equal(isValidActivePlan('6-day'), false);
  assert.equal(getPlanInfo('3-day')?.isLegacy, true);
  assert.equal(getPlanInfo('15-day', c)?.priceInr, 2235);

  const monthlySav = computePlanSavingsVsStandard(c.plans.monthly, c.standardMealInr);
  assert.equal(monthlySav.savingsInr, 260);
  assert.equal(monthlySav.savingsPerMealInr, 10);
  console.log('[PASS] Memorandum subscription catalogue & savings verified');
}

function testUnitEconomicsAndReports(): void {
  const c = DEFAULT_PRICING_CONFIG;
  const sampleOrders = [
    {
      orderId: 'O-1',
      restaurantId: 'REST-01',
      pickupPointId: 'PP-GANGA',
      pickupPointName: 'Ganga Block A',
      mealDate: '2026-12-22',
      status: 'delivered',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      isVeg: true,
      riderId: 'RID-201',
    },
    {
      orderId: 'O-2',
      restaurantId: 'REST-01',
      pickupPointId: 'PP-GANGA',
      pickupPointName: 'Ganga Block A',
      mealDate: '2026-12-22',
      status: 'delivered',
      amountInr: 169,
      addonType: 'egg',
      addonPriceInr: 20,
      isVeg: false,
      riderId: 'RID-201',
    },
    {
      orderId: 'O-3',
      restaurantId: 'REST-02',
      pickupPointId: 'PP-YAMUNA',
      pickupPointName: 'Yamuna Gate',
      mealDate: '2026-12-22',
      status: 'confirmed',
      amountInr: 189,
      addonType: 'chicken',
      addonPriceInr: 40,
      isVeg: false,
      riderId: 'RID-202',
    },
    {
      orderId: 'O-4',
      restaurantId: 'REST-01',
      pickupPointId: 'PP-GANGA',
      pickupPointName: 'Ganga Block A',
      mealDate: '2026-12-22',
      status: 'cancelled',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      isVeg: true,
      riderId: 'RID-201',
    },
  ];

  // Single standard meal unit economics exact check
  const single = computeFinancialSummary([sampleOrders[0]], c);
  assert.equal(single.gmvInr, 149);
  assert.equal(single.partnerPayoutInr, 111.22);
  assert.equal(single.partnerCostModelledInr, 63);
  assert.equal(single.partnerContributionCm1Inr, 48.22);
  assert.equal(single.swiggyCommissionRevenueInr, 26);
  assert.equal(single.deliveryCostInr, 8.93);
  assert.equal(single.walletMcpReserveInr, 3.5);
  assert.equal(single.swiggyNetContributionCm1Inr, 13.57);

  // Restaurant scoping: REST-01 sees only its 2 eligible orders (O-1, O-2), not REST-02 (O-3) or cancelled (O-4)
  const restReport = buildRestaurantFinancials(sampleOrders, 'REST-01', c, '2026-12-22');
  assert.equal(restReport.ordersReceived, 2);
  assert.equal(restReport.grossOrderValueInr, 318);
  assert.equal(restReport.addonRevenueInr, 20);
  assert.equal(restReport.partnerPayoutInr, 242.44);

  // Rider earnings: RID-201 has 2 delivered orders -> 2 * 8.93 = 17.86
  const riderReport = buildRiderFinancials(sampleOrders, [{ riderId: 'RID-201', status: 'completed' }], 'RID-201', c);
  assert.equal(riderReport.completedDeliveries, 2);
  assert.equal(riderReport.totalEarningsInr, 17.86);

  // Admin financials with filter
  const adminAll = buildAdminFinancials(
    sampleOrders,
    [
      { id: 'PP-GANGA', name: 'Ganga Block A', zone: 'North Campus' },
      { id: 'PP-YAMUNA', name: 'Yamuna Gate', zone: 'South Campus' },
    ],
    c,
    '2026-12-22',
    { campus: 'North Campus' }
  );
  assert.equal(adminAll.summary.eligibleMeals, 2);
  assert.equal(adminAll.summary.gmvInr, 318);
  console.log('[PASS] Unit economics, Restaurant/Rider scoping, and Admin aggregation verified');
}

function testPricingVersioning(): void {
  const invalid = validateAndBuildNextPricingConfig(DEFAULT_PRICING_CONFIG, { standardMealInr: -10 }, 'teatime_2627');
  assert.equal(invalid.ok, false);

  const valid = validateAndBuildNextPricingConfig(
    DEFAULT_PRICING_CONFIG,
    { standardMealInr: 155, monthlyMealRateInr: 145, note: 'Test v2' },
    'teatime_2627'
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.config.version, 2);
    assert.equal(valid.config.plans['5-night'].priceInr, 775);
    assert.equal(valid.config.plans['15-day'].priceInr, 2325);
    assert.equal(valid.config.plans.monthly.priceInr, 3770);
  }
  console.log('[PASS] Pricing versioning & validation verified');
}

testMemorandumCatalogue();
testUnitEconomicsAndReports();
testPricingVersioning();
