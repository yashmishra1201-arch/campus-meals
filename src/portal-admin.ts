import { escHtml } from './ui/a11y.js';
import { AlertTriangle, CheckCircle2, ClipboardList, iconHtml, RefreshCw, Truck, Users } from './ui/icons.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, animateSidebarEntrance, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';
import { initSwiggyMcpCentre, refreshMcpCentreData, renderSwiggyMcpCentre } from './mcp-centre.js';

type AdTab = 'overview' | 'financials' | 'orders' | 'pickups' | 'directory' | 'mcp';

interface AdminFinancialsData {
  pricingVersion: number;
  summary: {
    eligibleMeals: number;
    deliveredMeals: number;
    grossMealRevenueInr: number;
    addonRevenueInr: number;
    gmvInr: number;
    averageSellingPriceInr: number;
    swiggyCommissionRevenueInr: number;
    partnerPayoutInr: number;
    deliveryCostInr: number;
    walletMcpReserveInr: number;
    swiggyNetContributionCm1Inr: number;
    refundsAndAdjustmentsInr: number;
    fixedMonthlyOpsAssumedInr: number;
    breakEvenMealsPerMonth: number;
    projectedMonthlySwiggyCm1Inr: number;
    projectedMonthlyEbitdaInr: number;
  };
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
}

interface AdminOverviewData {
  admin: { id: string; name: string; email: string };
  istClock?: { dateStr: string; timeStr: string };
  demandSummary?: {
    mealDate: string;
    totalConfirmed: number;
    totalSkipped: number;
    totalCancelled: number;
    estimatedRevenueInr: number;
    byRestaurantAndDish: Array<{ restaurantId: string; dishName: string; count: number }>;
    byPickupPoint: Record<string, number>;
    lockedCount: number;
  };
  batches?: Array<{ batchId: string; pickupPointName: string; orderIds: string[]; riderId?: string; status: string }>;
  riders?: Array<{ id: string; name: string; availability: string }>;
  failedHandovers?: Array<{ id: string; timestamp: string; riderId: string; reason: string; qrSnippet: string }>;
  deliveryEvents?: Array<{
    eventId: string;
    orderId?: string | null;
    riderId?: string | null;
    pickupPointId?: string | null;
    mealDate?: string | null;
    result: string;
    errorCode?: string | null;
    failureReason?: string | null;
    correlationId: string;
    createdAt: string;
  }>;
  kitchenStats?: { total: number; packed: number; ready: number; delivered: number };
  users: Array<{ id: string; name: string; email: string; role: string; status: string; campusZone?: string; availability?: string }>;
  subscriptions: Array<{ studentId: string; plan: string; status: string; mealsRemaining: number }>;
  orders: Array<{
    orderId: string;
    studentName: string;
    dishName: string;
    mealDate: string;
    slotLabel?: string;
    restaurantId?: string;
    pickupPointId?: string;
    pickupPointName: string;
    riderId?: string;
    status: string;
    amountInr: number;
  }>;
  pickupPoints: Array<{ id: string; name: string; zone: string; active: boolean; batchCode: string }>;
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string; active: boolean }>;
  inquiries: Array<{ id: string; name: string; email: string; role: string; message: string; createdAt: string }>;
}

let activeTab: AdTab = 'overview';
let data: AdminOverviewData | null = null;
let finData: AdminFinancialsData | null = null;
let finCampus = 'all';
let finRestaurant = 'all';
let finVeg = 'all';
let finStart = '';
let finEnd = '';
let orderSearch = '';
let orderStatusFilter = 'all';
let orderDateFilter = '';
let dirRoleFilter = 'all';
let dirSearch = '';

async function loadAdminFinancials(): Promise<void> {
  const qs = new URLSearchParams();
  if (finStart) qs.set('startDate', finStart);
  if (finEnd) qs.set('endDate', finEnd);
  if (finCampus !== 'all') qs.set('campus', finCampus);
  if (finRestaurant !== 'all') qs.set('restaurantId', finRestaurant);
  if (finVeg !== 'all') qs.set('vegFilter', finVeg);
  try {
    finData = await fetchJson<AdminFinancialsData>(`/api/admin/financials?${qs.toString()}`);
    if (activeTab === 'financials') render();
  } catch (err) {
    toast((err as Error).message, 'error');
  }
}

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('adToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-ad-tab]',
  tabAttribute: 'data-ad-tab',
  onSelectTab: (next) => {
    activeTab = next as AdTab;
    if (activeTab === 'mcp') void refreshMcpCentreData();
    if (activeTab === 'financials') void loadAdminFinancials();
    render();
  },
});

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  if (res.status === 401 || res.status === 403) {
    window.location.href = '/login/admin';
    throw new Error('Unauthorized');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}

async function loadOverview(): Promise<void> {
  const canvas = document.getElementById('adCanvas');
  if (!data && canvas && activeTab !== 'mcp') {
    canvas.innerHTML = renderLoadingSkeleton(4, 'Loading Operations Admin…');
  }
  try {
    data = await fetchJson<AdminOverviewData>('/api/admin/overview');
    const badge = document.getElementById('adUserBadge');
    if (badge) badge.textContent = `${data.admin.name} · Ops Admin`;
    const avatar = document.getElementById('adSideAvatar');
    const nameEl = document.getElementById('adSideName');
    const ctxEl = document.getElementById('adSideContext');
    if (avatar) {
      avatar.textContent = data.admin.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || 'OA';
    }
    if (nameEl) nameEl.textContent = data.admin.name;
    if (ctxEl) ctxEl.textContent = `${data.pickupPoints.length} gates · ${data.mealSlots.length} slots`;
    animateSidebarEntrance(document.getElementById('portalSidebar'));
    render();
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load Operations Admin.';
    if (msg === 'Unauthorized') return;
    if (activeTab !== 'mcp') {
      renderErrorState(canvas, msg, () => void loadOverview());
    }
  }
}

function orderPillClass(status: string): string {
  if (status === 'delivered' || status === 'handed_over' || status === 'ready_for_dispatch') return 'cm-pill-green';
  if (status === 'cancelled' || status === 'skipped') return 'cm-pill-muted';
  return 'cm-pill-orange';
}

let lastAnimatedTab = '';

function render(): void {
  const canvas = document.getElementById('adCanvas');
  const title = document.getElementById('adTopTitle');
  if (!canvas) return;

  shell.setActiveTab(activeTab);
  if (activeTab !== lastAnimatedTab) {
    lastAnimatedTab = activeTab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }
  if (title) {
    title.textContent =
      activeTab === 'overview'
        ? 'Operations Overview'
        : activeTab === 'financials'
          ? 'Operational Financials & Margins'
          : activeTab === 'orders'
            ? 'Orders & Subscriptions'
            : activeTab === 'pickups'
              ? 'Pickup Points & Meal Slots'
              : activeTab === 'directory'
                ? 'Students, Riders & Kitchens'
                : 'Swiggy MCP Centre';
  }

  if (activeTab === 'mcp') {
    canvas.innerHTML = renderSwiggyMcpCentre();
    return;
  }

  if (!data) return;
  const d = data;
  const activeStudents = d.users.filter((u) => u.role === 'student' && u.status === 'active').length;
  const activeSubs = d.subscriptions.filter((s) => s.status === 'active').length;
  const onlineRiders = (d.riders || []).filter((r) => r.availability === 'online').length;
  const totalRiders = (d.riders || []).length;
  const todayStr = d.demandSummary?.mealDate || d.istClock?.dateStr || '';
  const todayOrders = d.orders.filter((o) => o.mealDate === todayStr);
  const pendingPrep = todayOrders.filter((o) => o.status === 'confirmed' || o.status === 'preparing').length;

  if (activeTab === 'financials') {
    const f = finData;
    const zones = Array.from(new Set(d.pickupPoints.map((p) => p.zone)));
    const restaurants = Array.from(new Set(d.orders.map((o) => o.restaurantId)));
    const s = f?.summary;
    const breakEvenPct = s && s.breakEvenMealsPerMonth > 0
      ? Math.min(100, Math.round((f!.periods.monthly.meals / s.breakEvenMealsPerMonth) * 100))
      : 0;

    canvas.innerHTML = `
      <section class="cm-card" aria-label="Financial filters">
        <div class="cm-visual-row" style="margin-bottom:12px;flex-wrap:wrap;gap:10px">
          <div>
            <span class="cm-eyebrow">Unit Economics · Pricing v${f?.pricingVersion ?? 1}</span>
            <h3 style="margin:2px 0 0">Operational Financial Dashboard</h3>
          </div>
          <button type="button" id="adFinApplyBtn" class="cm-btn cm-btn-primary cm-btn-sm">Apply Filters</button>
        </div>
        <div class="cm-filter-bar">
          <label class="cm-field" style="margin:0"><span>From</span><input id="adFinStart" class="cm-input" type="date" value="${escHtml(finStart)}" /></label>
          <label class="cm-field" style="margin:0"><span>To</span><input id="adFinEnd" class="cm-input" type="date" value="${escHtml(finEnd)}" /></label>
          <label class="cm-field" style="margin:0"><span>Campus Zone</span>
            <select id="adFinCampus" class="cm-select">
              <option value="all">All Campuses</option>
              ${zones.map((z) => `<option value="${escHtml(z)}" ${finCampus === z ? 'selected' : ''}>${escHtml(z)}</option>`).join('')}
            </select>
          </label>
          <label class="cm-field" style="margin:0"><span>Restaurant</span>
            <select id="adFinRest" class="cm-select">
              <option value="all">All Kitchens</option>
              ${restaurants.map((r) => `<option value="${escHtml(r)}" ${finRestaurant === r ? 'selected' : ''}>${escHtml(r)}</option>`).join('')}
            </select>
          </label>
          <label class="cm-field" style="margin:0"><span>Category</span>
            <select id="adFinVeg" class="cm-select">
              <option value="all" ${finVeg === 'all' ? 'selected' : ''}>All Meals</option>
              <option value="veg" ${finVeg === 'veg' ? 'selected' : ''}>Veg Only</option>
              <option value="nonveg" ${finVeg === 'nonveg' ? 'selected' : ''}>Non-Veg / Upgrades</option>
            </select>
          </label>
        </div>
      </section>

      ${
        !s || !f
          ? renderLoadingSkeleton(3, 'Loading operational financials…')
          : `<div class="cm-grid-4">
              <div class="cm-card">
                <span class="cm-eyebrow">GMV (Filtered)</span>
                <h3 class="cm-kpi-value">₹${s.gmvInr.toLocaleString('en-IN')}</h3>
                <p>Meals: ₹${s.grossMealRevenueInr.toLocaleString('en-IN')} · Add-ons: ₹${s.addonRevenueInr.toLocaleString('en-IN')}</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Meals Sold &amp; ASP</span>
                <h3 class="cm-kpi-value">${s.eligibleMeals}</h3>
                <p>ASP: ₹${s.averageSellingPriceInr.toFixed(2)} · Delivered: ${s.deliveredMeals}</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Swiggy Commission Rev</span>
                <h3 class="cm-kpi-value">₹${s.swiggyCommissionRevenueInr.toLocaleString('en-IN')}</h3>
                <p>Distinct from GMV · Payouts: ₹${s.partnerPayoutInr.toLocaleString('en-IN')}</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Swiggy Net CM1</span>
                <h3 class="cm-kpi-value" style="color:${s.swiggyNetContributionCm1Inr >= 0 ? 'var(--cm-green)' : 'var(--cm-red)'}">₹${s.swiggyNetContributionCm1Inr.toLocaleString('en-IN')}</h3>
                <p>Delivery: ₹${s.deliveryCostInr.toFixed(2)} · Reserve: ₹${s.walletMcpReserveInr.toFixed(2)}</p>
              </div>
            </div>

            <div class="cm-grid-3">
              <div class="cm-card"><span class="cm-eyebrow">Daily GMV (${escHtml(f.periods.daily.date)})</span><h3 class="cm-kpi-value">₹${f.periods.daily.gmvInr.toLocaleString('en-IN')}</h3><p>${f.periods.daily.meals} eligible meals</p></div>
              <div class="cm-card"><span class="cm-eyebrow">7-Day GMV</span><h3 class="cm-kpi-value">₹${f.periods.weekly.gmvInr.toLocaleString('en-IN')}</h3><p>${f.periods.weekly.meals} eligible meals</p></div>
              <div class="cm-card"><span class="cm-eyebrow">Monthly GMV</span><h3 class="cm-kpi-value">₹${f.periods.monthly.gmvInr.toLocaleString('en-IN')}</h3><p>${f.periods.monthly.meals} / ${s.breakEvenMealsPerMonth} break-even meals (${breakEvenPct}%)</p><div class="cm-progress"><span style="width:${breakEvenPct}%"></span></div></div>
            </div>

            <section class="cm-card" aria-label="Restaurant financial breakdown">
              <h3 style="margin:0 0 12px">Restaurant-Level Financial Performance (Actuals + Modelled Unit Economics)</h3>
              ${
                f.byRestaurant.length === 0
                  ? renderEmptyState('No matching orders', 'Adjust filters to view restaurant-level financials.')
                  : `<div class="cm-table-wrap"><table class="cm-table"><thead><tr><th>Restaurant</th><th>Meals</th><th>GMV</th><th>Partner Payout</th><th>Swiggy Comm.</th><th>Swiggy CM1</th></tr></thead><tbody>
                      ${f.byRestaurant.map((r) => `<tr><td><code>${escHtml(r.restaurantId)}</code></td><td>${r.meals}</td><td>₹${r.gmvInr.toLocaleString('en-IN')}</td><td>₹${r.partnerPayoutInr.toLocaleString('en-IN')}</td><td>₹${r.swiggyCommissionInr.toLocaleString('en-IN')}</td><td><strong>₹${r.swiggyCm1Inr.toLocaleString('en-IN')}</strong></td></tr>`).join('')}
                    </tbody></table></div>`
              }
            </section>`
      }`;
    return;
  }

  if (activeTab === 'overview') {
    const demandRows = d.demandSummary?.byRestaurantAndDish || [];
    const ppDemand = Object.entries(d.demandSummary?.byPickupPoint || {});
    canvas.innerHTML = `
      <section class="cm-admin-hero" aria-label="Operations control header">
        <div>
          <span class="cm-eyebrow">Campus Operations Control · ${escHtml(d.istClock?.timeStr || 'IST')} Asia/Kolkata</span>
          <h2 style="margin:2px 0 4px;font-size:21px">Welcome, ${escHtml(d.admin.name)}</h2>
          <p style="margin:0;color:var(--cm-muted);font-size:13.5px">
            ${d.pickupPoints.length} pickup gates · ${d.mealSlots.length} meal slots · ${d.demandSummary?.lockedCount ?? 0} orders locked for ${escHtml(todayStr)}
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm cm-btn-spring" id="adRefreshBtn">${iconHtml(RefreshCw, { size: 14 })}<span>Refresh</span></button>
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm cm-btn-spring" id="adLockDemandBtn">Lock 8 PM Demand Batch</button>
        </div>
      </section>

      ${
        (d.failedHandovers || []).length > 0
          ? `<div class="cm-alert-banner" role="alert">
              <span style="display:inline-flex;align-items:center;gap:8px">${iconHtml(AlertTriangle, { size: 17 })}<span>${(d.failedHandovers || []).length} failed QR handover attempt(s) detected tonight — review below.</span></span>
            </div>`
          : ''
      }

      <div class="cm-grid-4">
        <div class="cm-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Active Students &amp; Plans</span>
            <span class="cm-kpi-icon">${iconHtml(Users, { size: 16 })}</span>
          </div>
          <h3 class="cm-kpi-value">${activeStudents} / ${activeSubs}</h3>
          <p>${activeStudents} active students · ${activeSubs} active plans</p>
        </div>
        <div class="cm-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Confirmed Today</span>
            <span class="cm-kpi-icon green">${iconHtml(CheckCircle2, { size: 16 })}</span>
          </div>
          <h3 class="cm-kpi-value">${d.demandSummary?.totalConfirmed ?? 0}</h3>
          <p>${d.demandSummary?.totalSkipped ?? 0} skipped · ${d.demandSummary?.totalCancelled ?? 0} cancelled</p>
        </div>
        <div class="cm-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Kitchen &amp; Pickup</span>
            <span class="cm-kpi-icon blue">${iconHtml(ClipboardList, { size: 16 })}</span>
          </div>
          <h3 class="cm-kpi-value">${pendingPrep} / ${d.kitchenStats?.ready ?? 0}</h3>
          <p>${pendingPrep} prepping · ${d.kitchenStats?.ready ?? 0} ready · ${d.kitchenStats?.delivered ?? 0} delivered</p>
        </div>
        <div class="cm-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Riders &amp; Exceptions</span>
            <span class="cm-kpi-icon ${(d.failedHandovers || []).length > 0 ? 'red' : 'amber'}">${iconHtml(Truck, { size: 16 })}</span>
          </div>
          <h3 class="cm-kpi-value">${onlineRiders} / ${totalRiders}</h3>
          <p>${onlineRiders} riders online · ${(d.failedHandovers || []).length} failed QR</p>
        </div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card" aria-label="Restaurant-wise demand">
          <h3 style="margin:0 0 10px">Restaurant-Wise Demand (${escHtml(todayStr)})</h3>
          ${
            demandRows.length === 0
              ? renderEmptyState('No confirmed demand today', 'Confirmed orders for today will aggregate here by restaurant and dish.')
              : demandRows
                  .map(
                    (row) => `<div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)">
                      <span><strong>${escHtml(row.dishName)}</strong> <small style="color:var(--cm-muted)">(${escHtml(row.restaurantId)})</small></span>
                      <strong>${row.count} meals</strong>
                    </div>`
                  )
                  .join('')
          }
        </section>
        <section class="cm-card" aria-label="Pickup gate demand">
          <h3 style="margin:0 0 10px">Demand by Pickup Gate</h3>
          ${
            ppDemand.length === 0
              ? renderEmptyState('No pickup-gate demand today', 'Confirmed orders will group here by hostel pickup gate.')
              : ppDemand
                  .map(
                    ([pp, count]) => `<div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)">
                      <span>${escHtml(pp)}</span>
                      <strong>${count} boxes</strong>
                    </div>`
                  )
                  .join('')
          }
        </section>
      </div>

      <section class="cm-card" aria-label="Delivery batches and rider assignment">
        <div class="cm-visual-row" style="margin-bottom:10px">
          <h3 style="margin:0">Delivery Batches &amp; Rider Dispatch (${(d.batches || []).length})</h3>
          <span class="cm-muted">Kitchen packed: ${d.kitchenStats?.packed ?? 0}/${d.kitchenStats?.total ?? 0}</span>
        </div>
        ${
          (d.batches || []).length === 0
            ? renderEmptyState('No delivery batches for today', 'Use Lock 8 PM Demand Batch once confirmed orders exist for today.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Batch</th><th>Pickup Point</th><th>Meals</th><th>Status</th><th>Rider</th><th>Assign</th></tr></thead>
                  <tbody>
                    ${(d.batches || [])
                      .map(
                        (b) => `<tr>
                          <td><code>${escHtml(b.batchId)}</code></td>
                          <td>${escHtml(b.pickupPointName)}</td>
                          <td>${b.orderIds.length}</td>
                          <td><span class="cm-pill ${b.status === 'completed' ? 'cm-pill-green' : 'cm-pill-orange'}">${escHtml(b.status.replace(/_/g, ' '))}</span></td>
                          <td>
                            <select class="cm-select" style="max-width:190px" id="batchRider_${escHtml(b.batchId)}" aria-label="Select rider for batch ${escHtml(b.batchId)}">
                              ${(d.riders || [])
                                .map((r) => `<option value="${escHtml(r.id)}" ${b.riderId === r.id ? 'selected' : ''}>${escHtml(r.name)} (${escHtml(r.availability)})</option>`)
                                .join('')}
                            </select>
                          </td>
                          <td><button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ad-assign-batch="${escHtml(b.batchId)}">Assign</button></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>

      <div class="cm-grid-2">
        <section class="cm-card" aria-label="Failed handover monitoring">
          <h3 style="margin:0 0 10px">Failed Handover Monitoring (${(d.failedHandovers || []).length})</h3>
          ${
            (d.failedHandovers || []).length === 0
              ? renderEmptyState('No failed QR handovers', 'Invalid, expired, or wrong-stop QR scan attempts appear here.')
              : `<div class="cm-table-wrap">
                  <table class="cm-table">
                    <thead><tr><th>Time</th><th>Rider</th><th>Reason</th><th>Token</th></tr></thead>
                    <tbody>
                      ${(d.failedHandovers || [])
                        .slice(0, 8)
                        .map(
                          (f) => `<tr>
                            <td>${new Date(f.timestamp).toLocaleTimeString()}</td>
                            <td><code>${escHtml(f.riderId)}</code></td>
                            <td>${escHtml(f.reason)}</td>
                            <td><code>${escHtml(f.qrSnippet)}</code></td>
                          </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </section>

        <section class="cm-card" aria-label="Recent contact inquiries">
          <h3 style="margin:0 0 10px">Recent Inquiries (${d.inquiries.length})</h3>
          ${
            d.inquiries.length === 0
              ? renderEmptyState('No contact inquiries yet', 'Submissions from the Contact page appear here.')
              : d.inquiries
                  .slice(0, 5)
                  .map(
                    (inq) => `<div style="padding:8px 0;border-bottom:1px solid var(--cm-border)">
                      <strong>${escHtml(inq.name)}</strong> <small style="color:var(--cm-muted)">(${escHtml(inq.role)}) · ${escHtml(inq.email)}</small>
                      <p style="margin:4px 0 0;font-size:13.5px">${escHtml(inq.message)}</p>
                    </div>`
                  )
                  .join('')
          }
        </section>
      </div>`;
  } else if (activeTab === 'orders') {
    const q = orderSearch.trim().toLowerCase();
    const orderPickupFilter = (window as unknown as { __adOrderPickupFilter?: string }).__adOrderPickupFilter || 'all';
    const orderRiderFilter = (window as unknown as { __adOrderRiderFilter?: string }).__adOrderRiderFilter || 'all';
    const filtered = d.orders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (orderDateFilter && o.mealDate !== orderDateFilter) return false;
      if (orderPickupFilter !== 'all' && o.pickupPointName !== orderPickupFilter) return false;
      if (orderRiderFilter !== 'all' && o.riderId !== orderRiderFilter) return false;
      if (q && !`${o.orderId} ${o.studentName} ${o.dishName} ${o.pickupPointName}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const events = d.deliveryEvents || [];

    canvas.innerHTML = `
      <section class="cm-card" aria-label="Order monitoring">
        <div class="cm-visual-row" style="margin-bottom:12px">
          <h3 style="margin:0">Order &amp; Cancellation Monitoring (${filtered.length} of ${d.orders.length})</h3>
          <span class="cm-pill cm-pill-muted">Simulated closed-loop amounts</span>
        </div>
        <div class="cm-filter-bar">
          <input id="adOrderSearch" class="cm-input" style="max-width:240px" placeholder="Search order, student, dish…" value="${escHtml(orderSearch)}" aria-label="Search orders" />
          <input id="adOrderDateFilter" class="cm-input" type="date" style="max-width:170px" value="${escHtml(orderDateFilter)}" aria-label="Filter orders by meal date" />
          <select id="adOrderStatusFilter" class="cm-select" style="max-width:180px" aria-label="Filter orders by status">
            <option value="all" ${orderStatusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
            ${['confirmed', 'preparing', 'packed', 'ready_for_dispatch', 'handed_over', 'delivered', 'skipped', 'cancelled']
              .map((st) => `<option value="${st}" ${orderStatusFilter === st ? 'selected' : ''}>${st.replace(/_/g, ' ')}</option>`)
              .join('')}
          </select>
          <select id="adOrderPickupFilter" class="cm-select" style="max-width:190px" aria-label="Filter orders by pickup point">
            <option value="all" ${orderPickupFilter === 'all' ? 'selected' : ''}>All Pickup Gates</option>
            ${d.pickupPoints.map((pp) => `<option value="${escHtml(pp.name)}" ${orderPickupFilter === pp.name ? 'selected' : ''}>${escHtml(pp.name)}</option>`).join('')}
          </select>
          <select id="adOrderRiderFilter" class="cm-select" style="max-width:170px" aria-label="Filter orders by rider">
            <option value="all" ${orderRiderFilter === 'all' ? 'selected' : ''}>All Riders</option>
            ${(d.riders || []).map((r) => `<option value="${escHtml(r.id)}" ${orderRiderFilter === r.id ? 'selected' : ''}>${escHtml(r.name)}</option>`).join('')}
          </select>
          ${orderSearch || orderDateFilter || orderStatusFilter !== 'all' ? '<button type="button" id="adClearOrderFilters" class="cm-btn cm-btn-ghost cm-btn-sm">Reset Filters</button>' : ''}
        </div>
        ${
          filtered.length === 0
            ? renderEmptyState('No matching orders', 'Try adjusting your search query, date, or status filter.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Student</th><th>Dish</th><th>Date</th><th>Pickup Point</th><th>Status</th><th>Credit Value</th></tr></thead>
                  <tbody>
                    ${filtered
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td>${escHtml(o.studentName)}</td>
                          <td>${escHtml(o.dishName)}</td>
                          <td>${escHtml(o.mealDate)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td><span class="cm-pill ${orderPillClass(o.status)}">${escHtml(o.status.replace(/_/g, ' '))}</span></td>
                          <td>₹${o.amountInr}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>

      <section class="cm-card" aria-label="Delivery audit and operational exceptions">
        <h3 style="margin:0 0 10px">QR Delivery Events (${events.length}) &amp; Ops Exception Logging</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px">
          <label class="cm-field" for="adExOrderInput" style="margin:0;min-width:160px">
            <span>Order ID</span>
            <input id="adExOrderInput" class="cm-input" placeholder="ORD-…" />
          </label>
          <label class="cm-field" for="adExReasonInput" style="margin:0;flex:1 1 240px">
            <span>Operational Exception Reason (Audited)</span>
            <input id="adExReasonInput" class="cm-input" placeholder="e.g. Student reported damaged seal at gate" />
          </label>
          <button type="button" id="adLogExceptionBtn" class="cm-btn cm-btn-outline cm-btn-sm">Log Exception</button>
        </div>
        ${
          events.length === 0
            ? renderEmptyState('No QR delivery events yet', 'QR issuances, scans, and rejections will appear here.')
            : `<div class="cm-table-wrap"><table class="cm-table"><thead><tr><th>Time</th><th>Order</th><th>Rider</th><th>Result</th><th>Code / Detail</th></tr></thead><tbody>
                ${events
                  .slice(0, 20)
                  .map(
                    (ev) => `<tr>
                      <td>${new Date(ev.createdAt).toLocaleString()}</td>
                      <td><code>${escHtml(ev.orderId || '—')}</code></td>
                      <td><code>${escHtml(ev.riderId || '—')}</code></td>
                      <td><span class="cm-pill ${ev.result === 'success' ? 'cm-pill-green' : ev.result === 'rejected' ? 'cm-pill-red' : 'cm-pill-muted'}">${escHtml(ev.result)}</span></td>
                      <td>${escHtml(ev.failureReason || ev.errorCode || 'Verified')}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody></table></div>`
        }
      </section>

      <section class="cm-card" aria-label="Subscriptions overview">
        <h3 style="margin:0 0 12px">Student Subscriptions (${d.subscriptions.length})</h3>
        ${
          d.subscriptions.length === 0
            ? renderEmptyState('No subscriptions recorded', 'Activated student meal plans will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Student ID</th><th>Plan</th><th>Status</th><th>Remaining Credits</th></tr></thead>
                  <tbody>
                    ${d.subscriptions
                      .map(
                        (s) => `<tr>
                          <td><code>${escHtml(s.studentId)}</code></td>
                          <td><strong>${escHtml(s.plan)}</strong></td>
                          <td><span class="cm-pill ${s.status === 'active' ? 'cm-pill-green' : 'cm-pill-muted'}">${escHtml(s.status)}</span></td>
                          <td>${s.mealsRemaining}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
  } else if (activeTab === 'pickups') {
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Campus pickup points">
        <h3 style="margin:0 0 12px">Campus Pickup Points (${d.pickupPoints.length})</h3>
        <div class="cm-filter-bar">
          <input id="adNewPpName" class="cm-input" style="max-width:240px" placeholder="New pickup gate name" aria-label="New pickup point name" />
          <input id="adNewPpZone" class="cm-input" style="max-width:190px" placeholder="Campus zone" aria-label="Campus zone" />
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" id="adAddPpBtn">Add Pickup Point</button>
        </div>
        ${
          d.pickupPoints.length === 0
            ? renderEmptyState('No pickup points configured', 'Add a campus hostel gate above.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>ID</th><th>Name</th><th>Zone</th><th>Batch</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.pickupPoints
                      .map(
                        (pp) => `<tr>
                          <td><code>${escHtml(pp.id)}</code></td>
                          <td><strong>${escHtml(pp.name)}</strong></td>
                          <td>${escHtml(pp.zone)}</td>
                          <td>${escHtml(pp.batchCode)}</td>
                          <td><span class="cm-pill ${pp.active ? 'cm-pill-green' : 'cm-pill-muted'}">${pp.active ? 'Active' : 'Inactive'}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>

      <section class="cm-card" aria-label="Meal slot configuration">
        <h3 style="margin:0 0 12px">Meal Slot Configuration (${d.mealSlots.length})</h3>
        ${
          d.mealSlots.length === 0
            ? renderEmptyState('No meal slots configured', 'Meal slots control kitchen cutoff and delivery windows.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Slot</th><th>Delivery Window</th><th>Cutoff Time</th><th>Action</th></tr></thead>
                  <tbody>
                    ${d.mealSlots
                      .map(
                        (s) => `<tr>
                          <td><strong>${escHtml(s.label)}</strong></td>
                          <td>${escHtml(s.deliveryWindow)}</td>
                          <td><input class="cm-input" style="max-width:110px" id="slotCutoff_${escHtml(s.id)}" value="${escHtml(s.cutoffTime)}" aria-label="Cutoff time for ${escHtml(s.label)}" /></td>
                          <td><button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-ad-save-slot="${escHtml(s.id)}">Save Cutoff</button></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
  } else {
    const dq = dirSearch.trim().toLowerCase();
    const filteredUsers = d.users.filter((u) => {
      if (dirRoleFilter !== 'all' && u.role !== dirRoleFilter) return false;
      if (dq && !`${u.id} ${u.name} ${u.email} ${u.campusZone || ''}`.toLowerCase().includes(dq)) return false;
      return true;
    });

    canvas.innerHTML = `
      <section class="cm-card" aria-label="Campus directory">
        <h3 style="margin:0 0 12px">Students, Riders &amp; Restaurants Directory (${filteredUsers.length})</h3>
        <div class="cm-filter-bar">
          <div class="cm-chip-row" role="group" aria-label="Filter directory by role">
            ${['all', 'student', 'rider', 'restaurant', 'admin']
              .map(
                (r) => `<button type="button" class="cm-chip ${dirRoleFilter === r ? 'active' : ''}" data-ad-dir-role="${r}">${r === 'all' ? 'All Roles' : r[0].toUpperCase() + r.slice(1)}</button>`
              )
              .join('')}
          </div>
          <input id="adDirSearch" class="cm-input" style="max-width:240px" placeholder="Search name, email, zone…" value="${escHtml(dirSearch)}" aria-label="Search directory" />
        </div>
        ${
          filteredUsers.length === 0
            ? renderEmptyState('No matching accounts', 'Try a different role filter or search query.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th><th>Zone</th><th>Status</th></tr></thead>
                  <tbody>
                    ${filteredUsers
                      .map(
                        (u) => `<tr>
                          <td><code>${escHtml(u.id)}</code></td>
                          <td><strong>${escHtml(u.name)}</strong></td>
                          <td>${escHtml(u.email)}</td>
                          <td><span class="cm-pill cm-pill-orange">${escHtml(u.role)}</span></td>
                          <td>${escHtml(u.campusZone || '—')}</td>
                          <td>
                            <span class="cm-pill ${u.status === 'active' ? 'cm-pill-green' : 'cm-pill-red'}">${escHtml(u.status)}</span>
                            ${u.role === 'rider' && u.availability ? ` <span class="cm-pill cm-pill-muted">${escHtml(u.availability)}</span>` : ''}
                          </td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
  }
}

initSwiggyMcpCentre(toast, () => {
  if (activeTab === 'mcp') render();
});

document.getElementById('adLogoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/admin';
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement | null;
  if (!t) return;
  if (t.id === 'adOrderSearch') {
    orderSearch = t.value;
    render();
    document.getElementById('adOrderSearch')?.focus();
  } else if (t.id === 'adDirSearch') {
    dirSearch = t.value;
    render();
    document.getElementById('adDirSearch')?.focus();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement | null;
  if (!t) return;
  if (t.id === 'adOrderStatusFilter') {
    orderStatusFilter = t.value;
    render();
  } else if (t.id === 'adOrderDateFilter') {
    orderDateFilter = t.value;
    render();
  } else if (t.id === 'adOrderPickupFilter') {
    (window as unknown as { __adOrderPickupFilter?: string }).__adOrderPickupFilter = t.value;
    render();
  } else if (t.id === 'adOrderRiderFilter') {
    (window as unknown as { __adOrderRiderFilter?: string }).__adOrderRiderFilter = t.value;
    render();
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-ad-tab],#adRefreshBtn,#adFinApplyBtn,#adClearOrderFilters,#adLogExceptionBtn,[data-ad-dir-role],#adAddPpBtn,#adLockDemandBtn,[data-ad-assign-batch],[data-ad-save-slot]'
  ) as HTMLElement | null;
  if (!el) return;

  if (el.dataset.adTab) {
    activeTab = el.dataset.adTab as AdTab;
    if (activeTab === 'mcp') void refreshMcpCentreData();
    render();
    return;
  }
  if (el.id === 'adFinApplyBtn') {
    finStart = (document.getElementById('adFinStart') as HTMLInputElement | null)?.value || '';
    finEnd = (document.getElementById('adFinEnd') as HTMLInputElement | null)?.value || '';
    finCampus = (document.getElementById('adFinCampus') as HTMLSelectElement | null)?.value || 'all';
    finRestaurant = (document.getElementById('adFinRest') as HTMLSelectElement | null)?.value || 'all';
    finVeg = (document.getElementById('adFinVeg') as HTMLSelectElement | null)?.value || 'all';
    void loadAdminFinancials();
    return;
  }
  if (el.id === 'adClearOrderFilters') {
    orderSearch = '';
    orderDateFilter = '';
    orderStatusFilter = 'all';
    render();
    return;
  }
  if (el.dataset.adDirRole) {
    dirRoleFilter = el.dataset.adDirRole;
    render();
    return;
  }
  if (el.id === 'adRefreshBtn') {
    await withButtonLoading(el as HTMLButtonElement, 'Refreshing…', () => loadOverview());
    return;
  }

  const btn = el instanceof HTMLButtonElement ? el : null;
  try {
    await withButtonLoading(btn, 'Working…', async () => {
      if (el.id === 'adLogExceptionBtn') {
        const orderId = (document.getElementById('adExOrderInput') as HTMLInputElement | null)?.value.trim() || '';
        const reason = (document.getElementById('adExReasonInput') as HTMLInputElement | null)?.value.trim() || '';
        if (!orderId || reason.length < 5) {
          toast('Order ID and an exception reason (min 5 chars) are required.', 'error');
          return;
        }
        await fetchJson(`/api/admin/orders/${encodeURIComponent(orderId)}/exception`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        toast(`Logged operational exception for ${orderId}.`);
        await loadOverview();
        return;
      }
      if (el.dataset.adAssignBatch) {
        const batchId = el.dataset.adAssignBatch;
        const riderId = (document.getElementById(`batchRider_${batchId}`) as HTMLSelectElement | null)?.value || '';
        await fetchJson('/api/admin/batches/assign', { method: 'POST', body: JSON.stringify({ batchId, riderId }) });
        toast(`Assigned ${batchId} to ${riderId}.`);
        await loadOverview();
      } else if (el.id === 'adLockDemandBtn') {
        const res = await fetchJson<{ newlyLocked: number; summary: { totalConfirmed: number } }>('/api/admin/demand-lock', {
          method: 'POST',
          body: '{}',
        });
        toast(`Demand locked: ${res.newlyLocked} newly locked (${res.summary.totalConfirmed} total confirmed).`);
        await loadOverview();
      } else if (el.id === 'adAddPpBtn') {
        const name = (document.getElementById('adNewPpName') as HTMLInputElement | null)?.value.trim() || '';
        const zone = (document.getElementById('adNewPpZone') as HTMLInputElement | null)?.value.trim() || '';
        if (!name || !zone) {
          toast('Enter both pickup point name and campus zone.', 'error');
          return;
        }
        await fetchJson('/api/admin/pickup-points', { method: 'POST', body: JSON.stringify({ name, zone }) });
        toast('Pickup point added.');
        await loadOverview();
      } else if (el.dataset.adSaveSlot) {
        const slotId = el.dataset.adSaveSlot;
        const cutoffTime = (document.getElementById(`slotCutoff_${slotId}`) as HTMLInputElement | null)?.value.trim() || '20:00';
        await fetchJson('/api/admin/meal-slots', { method: 'PATCH', body: JSON.stringify({ slotId, cutoffTime }) });
        toast('Meal slot cutoff updated.');
        await loadOverview();
      }
    });
  } catch (err) {
    if ((err as Error).message !== 'Action already in progress.') {
      toast((err as Error).message, 'error');
    }
  }
});

void loadOverview();

export {};
