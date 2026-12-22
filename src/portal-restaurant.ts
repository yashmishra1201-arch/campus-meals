import { escHtml, vegBadge } from './ui/a11y.js';
import { CheckCircle2, ChefHat, Clock, iconHtml, Package, RefreshCw } from './ui/icons.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, animateSidebarEntrance, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';

interface KitchenOrder {
  orderId: string;
  studentName?: string;
  dishName: string;
  isVeg?: boolean;
  mealDate: string;
  slotId?: string;
  slotLabel: string;
  pickupPointName: string;
  riderId?: string;
  status: string;
  lockedAtCutoff?: boolean;
}

interface RestaurantFinancials {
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
    status: string;
  }>;
}

interface RestaurantDashboardData {
  profile: { id: string; name: string; restaurantId: string };
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string }>;
  assignedMenu?: Array<{ campusMenuId: string; name: string; category: string; description?: string; campusPriceInr: number; isVeg: boolean; enabled?: boolean }>;
  todayOrders: KitchenOrder[];
  historyOrders: KitchenOrder[];
  summary: { confirmed: number; cancelled: number; skipped: number };
  mealPrepCounts: Record<string, number>;
  pickupPackingCounts: Record<string, number>;
  financials?: RestaurantFinancials;
}

let tab: 'prep' | 'dispatch' | 'menu' | 'financials' | 'history' = 'prep';
let slotFilter = 'all';
let data: RestaurantDashboardData | null = null;

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('ksToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-ks-tab]',
  tabAttribute: 'data-ks-tab',
  onSelectTab: (next) => {
    tab = next as 'prep' | 'dispatch' | 'menu' | 'financials' | 'history';
    render();
  },
});

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  if (res.status === 401 || res.status === 403) {
    window.location.href = '/login/restaurant';
    throw new Error('Unauthorized');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}

async function loadDashboard(): Promise<void> {
  const canvas = document.getElementById('ksCanvas');
  if (!data && canvas) {
    canvas.innerHTML = renderLoadingSkeleton(3, 'Loading Kitchen Portal…');
  }
  try {
    data = await fetchJson<RestaurantDashboardData>('/api/restaurant/dashboard');
    const badge = document.getElementById('ksUserBadge');
    if (badge) badge.textContent = `${data.profile.name} · ${data.profile.restaurantId}`;
    const avatar = document.getElementById('ksSideAvatar');
    const nameEl = document.getElementById('ksSideName');
    const roleEl = document.getElementById('ksSideRole');
    const kidEl = document.getElementById('ksSideKitchenId');
    if (avatar) {
      avatar.textContent = data.profile.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || 'KT';
    }
    if (nameEl) nameEl.textContent = data.profile.name;
    if (roleEl) roleEl.textContent = `Kitchen · ${data.profile.restaurantId}`;
    if (kidEl) kidEl.textContent = data.profile.restaurantId;
    animateSidebarEntrance(document.getElementById('portalSidebar'));
    render();
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load Kitchen Portal.';
    if (msg === 'Unauthorized') return;
    renderErrorState(canvas, msg, () => void loadDashboard());
  }
}

function statusPillClass(status: string): string {
  if (status === 'delivered' || status === 'handed_over' || status === 'ready_for_dispatch') return 'cm-pill-green';
  if (status === 'packed') return 'cm-pill-blue';
  if (status === 'preparing') return 'cm-pill-orange';
  if (status === 'confirmed') return 'cm-pill-amber';
  if (status === 'cancelled') return 'cm-pill-red';
  return 'cm-pill-muted';
}

function renderNextTransitionButtons(o: KitchenOrder): string {
  if (o.status === 'confirmed') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ks-status="${escHtml(o.orderId)}:preparing">Start Preparing</button>`;
  }
  if (o.status === 'preparing') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ks-status="${escHtml(o.orderId)}:packed">Mark Packed</button>`;
  }
  if (o.status === 'packed') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ks-status="${escHtml(o.orderId)}:ready_for_dispatch">Ready for Pickup</button>`;
  }
  if (o.status === 'ready_for_dispatch') {
    return `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-ks-status="${escHtml(o.orderId)}:handed_over">Hand Over to Rider</button>`;
  }
  return `<span class="cm-pill cm-pill-muted">No actions</span>`;
}

let lastAnimatedTab = '';

function render(): void {
  const canvas = document.getElementById('ksCanvas');
  if (!canvas || !data) return;
  shell.setActiveTab(tab);
  if (tab !== lastAnimatedTab) {
    lastAnimatedTab = tab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }

  const d = data;
  const pendingPrep = d.todayOrders.filter((o) => o.status === 'confirmed').length;
  const inProgress = d.todayOrders.filter((o) => o.status === 'preparing' || o.status === 'packed').length;
  const readyCount = d.todayOrders.filter((o) => o.status === 'ready_for_dispatch').length;
  const completedCount = d.todayOrders.filter((o) => o.status === 'handed_over' || o.status === 'delivered').length;

  const heroHtml = `
    <section class="cm-kitchen-hero" aria-label="Kitchen overview">
      <div>
        <span class="cm-eyebrow">Partner Kitchen · ${escHtml(d.profile.restaurantId)}</span>
        <h2 style="margin:2px 0 4px;font-size:21px">${escHtml(d.profile.name)}</h2>
        <p style="margin:0;color:var(--cm-muted);font-size:13.5px">
          Active slots: ${d.mealSlots.map((s) => `${escHtml(s.label)} (cutoff ${escHtml(s.cutoffTime)})`).join(' · ') || 'Configured by Operations'}
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="cm-pill cm-pill-green">Kitchen Active</span>
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm cm-btn-spring" id="ksRefreshBtn">${iconHtml(RefreshCw, { size: 14 })}<span>Refresh Queue</span></button>
      </div>
    </section>

    <div class="cm-grid-4">
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Pending Prep</span>
          <span class="cm-kpi-icon amber">${iconHtml(Clock, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${pendingPrep}</h3>
        <p>Confirmed orders awaiting prep</p>
      </div>
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Preparing / Packed</span>
          <span class="cm-kpi-icon">${iconHtml(ChefHat, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${inProgress}</h3>
        <p>In kitchen pipeline</p>
      </div>
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Ready for Pickup</span>
          <span class="cm-kpi-icon blue">${iconHtml(Package, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${readyCount}</h3>
        <p>Awaiting rider handover</p>
      </div>
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Handed Over</span>
          <span class="cm-kpi-icon green">${iconHtml(CheckCircle2, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${completedCount}</h3>
        <p>${d.summary.skipped} skipped · ${d.summary.cancelled} cancelled</p>
      </div>
    </div>`;

  if (tab === 'financials') {
    const f = d.financials;
    canvas.innerHTML = `
      ${heroHtml}
      ${
        !f
          ? renderEmptyState('Financial summary unavailable', 'Refresh the kitchen dashboard to load your payout and settlement metrics.')
          : `<div class="cm-grid-4">
              <div class="cm-card">
                <span class="cm-eyebrow">Orders Received</span>
                <h3 class="cm-kpi-value">${f.ordersReceived}</h3>
                <p>${f.mealsPreparedDispatched} prepared / dispatched</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Gross Order Value</span>
                <h3 class="cm-kpi-value">₹${f.grossOrderValueInr.toLocaleString('en-IN')}</h3>
                <p>Includes ₹${f.addonRevenueInr.toLocaleString('en-IN')} add-ons</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Partner Net Payout</span>
                <h3 class="cm-kpi-value" style="color:var(--cm-green)">₹${f.partnerPayoutInr.toLocaleString('en-IN')}</h3>
                <p>Commission deduction: ₹${f.swiggyCommissionDeductionInr.toLocaleString('en-IN')}</p>
              </div>
              <div class="cm-card">
                <span class="cm-eyebrow">Partner CM1 (Modelled)</span>
                <h3 class="cm-kpi-value">₹${f.partnerCm1TotalInr.toLocaleString('en-IN')}</h3>
                <p>₹${f.partnerCm1PerMealInr}/meal contribution</p>
              </div>
            </div>

            <div class="cm-grid-2">
              <section class="cm-card" aria-label="Partner unit cost assumptions">
                <h3 style="margin:0 0 10px">Kitchen Cost Assumptions (Per Meal · v${f.pricingVersion})</h3>
                <p style="margin:0 0 12px;font-size:13px;color:var(--cm-muted)">Modelled unit-economics assumptions from the Campus Meals pricing sheet (distinct from verified live kitchen invoices).</p>
                <div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)"><span>Food COGS</span><strong>₹${f.costAssumptions.foodCogsInr.toFixed(2)}</strong></div>
                <div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)"><span>Packaging + QR Tag</span><strong>₹${f.costAssumptions.packagingQrInr.toFixed(2)}</strong></div>
                <div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)"><span>Fuel, Utilities &amp; Spoilage</span><strong>₹${f.costAssumptions.utilitiesSpoilageInr.toFixed(2)}</strong></div>
                <div class="cm-visual-row" style="padding:10px 0 0"><strong>Total Partner Cost / Meal</strong><strong>₹${f.costAssumptions.totalPartnerCostPerMealInr.toFixed(2)}</strong></div>
              </section>
              <section class="cm-card" aria-label="Partner settlement history">
                <h3 style="margin:0 0 10px">Settlement History (${f.settlementHistory.length})</h3>
                ${
                  f.settlementHistory.length === 0
                    ? renderEmptyState('No settlements yet', 'Completed kitchen batches will appear here by meal date.')
                    : `<div class="cm-table-wrap">
                        <table class="cm-table">
                          <thead><tr><th>Date</th><th>Meals</th><th>Gross</th><th>Net Payout</th><th>Commission</th><th>Status</th></tr></thead>
                          <tbody>
                            ${f.settlementHistory
                              .map(
                                (s) => `<tr>
                                  <td>${escHtml(s.mealDate)}</td>
                                  <td>${s.meals}</td>
                                  <td>₹${s.grossInr.toLocaleString('en-IN')}</td>
                                  <td><strong>₹${s.payoutInr.toLocaleString('en-IN')}</strong></td>
                                  <td>₹${s.commissionInr.toLocaleString('en-IN')}</td>
                                  <td><span class="cm-pill ${s.status === 'Settled' ? 'cm-pill-green' : 'cm-pill-amber'}">${escHtml(s.status)}</span></td>
                                </tr>`
                              )
                              .join('')}
                          </tbody>
                        </table>
                      </div>`
                }
              </section>
            </div>`
      }`;
    return;
  }

  if (tab === 'history') {
    canvas.innerHTML = `
      ${heroHtml}
      <section class="cm-card" aria-label="Restaurant order history">
        <h3 style="margin:0 0 12px">Restaurant Order History (${d.historyOrders.length})</h3>
        ${
          d.historyOrders.length === 0
            ? renderEmptyState('No historical orders yet', 'Completed and past-date kitchen orders will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Dish</th><th>Pickup Point</th><th>Rider</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.historyOrders
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td>${escHtml(o.mealDate)}</td>
                          <td><div style="display:flex;align-items:center;gap:6px">${vegBadge(o.isVeg !== false, false)}<span>${escHtml(o.dishName)}</span></div></td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td><code>${escHtml(o.riderId || '—')}</code></td>
                          <td><span class="cm-pill ${statusPillClass(o.status)}">${escHtml(o.status.replace(/_/g, ' '))}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
    return;
  }

  if (tab === 'menu') {
    const items = d.assignedMenu || [];
    canvas.innerHTML = `
      ${heroHtml}
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Add New Campus Dish</h3>
        <form id="ksAddMenuForm" class="cm-grid-3" style="gap:12px;align-items:end">
          <label class="cm-field" style="margin:0">
            <span>Dish Name *</span>
            <input id="ksMenuName" class="cm-input" required minlength="2" placeholder="e.g. Dal Makhani &amp; Jeera Rice" />
          </label>
          <label class="cm-field" style="margin:0">
            <span>Category</span>
            <select id="ksMenuCategory" class="cm-select">
              <option value="Main Course">Main Course</option>
              <option value="Bowl">Bowl</option>
              <option value="Rolls &amp; Wraps">Rolls &amp; Wraps</option>
              <option value="Combo">Combo</option>
            </select>
          </label>
          <label class="cm-field" style="margin:0">
            <span>Campus Price (₹) *</span>
            <input id="ksMenuPrice" class="cm-input" type="number" min="20" max="2000" required value="129" />
          </label>
          <label class="cm-field" style="margin:0">
            <span>Dietary Label</span>
            <select id="ksMenuVeg" class="cm-select">
              <option value="true">Pure Veg</option>
              <option value="false">Non-Veg</option>
            </select>
          </label>
          <label class="cm-field" style="margin:0">
            <span>Short Description</span>
            <input id="ksMenuDesc" class="cm-input" placeholder="Freshly prepared for hostel-gate delivery" />
          </label>
          <button type="submit" id="ksAddMenuBtn" class="cm-btn cm-btn-primary">Add Dish to Menu</button>
        </form>
      </section>

      <section class="cm-card">
        <h3 style="margin:0 0 12px">Published &amp; Kitchen Menu (${items.length})</h3>
        ${
          items.length === 0
            ? renderEmptyState('No menu items published yet', 'Use the form above to publish a dish to the campus menu.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Menu ID</th><th>Dish Name</th><th>Category</th><th>Dietary</th><th>Campus Price</th><th>Availability</th><th>Actions</th></tr></thead>
                  <tbody>
                    ${items
                      .map((it) => {
                        const isEnabled = it.enabled !== false;
                        return `<tr>
                          <td><code>${escHtml(it.campusMenuId)}</code></td>
                          <td><strong>${escHtml(it.name)}</strong>${it.description ? `<div style="font-size:12px;color:var(--cm-muted)">${escHtml(it.description)}</div>` : ''}</td>
                          <td>${escHtml(it.category)}</td>
                          <td>${vegBadge(it.isVeg)}</td>
                          <td><strong>₹${it.campusPriceInr}</strong></td>
                          <td><span class="cm-pill ${isEnabled ? 'cm-pill-green' : 'cm-pill-muted'}">${isEnabled ? 'Available' : 'Paused'}</span></td>
                          <td>
                            <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-ks-toggle-menu="${escHtml(it.campusMenuId)}:${isEnabled ? 'false' : 'true'}">
                              ${isEnabled ? 'Pause' : 'Enable'}
                            </button>
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
    return;
  }

  if (tab === 'dispatch') {
    const byPickup = new Map<string, KitchenOrder[]>();
    for (const o of d.todayOrders) {
      if (o.status === 'cancelled' || o.status === 'skipped') continue;
      const list = byPickup.get(o.pickupPointName) || [];
      list.push(o);
      byPickup.set(o.pickupPointName, list);
    }
    const groups = Array.from(byPickup.entries());

    canvas.innerHTML = `
      ${heroHtml}
      <section class="cm-card" aria-label="Rider handover dispatch groups">
        <h3 style="margin:0 0 6px">Batch Dispatch &amp; Rider Handover</h3>
        <p style="margin:0 0 14px;color:var(--cm-muted);font-size:13.5px">
          Orders grouped by hostel pickup gate. Mark orders ready for pickup, then confirm handover when the assigned rider collects the batch.
        </p>
        ${
          groups.length === 0
            ? renderEmptyState('No active dispatch batches tonight', 'Confirmed orders for today will group here by hostel pickup gate.')
            : `<div class="cm-grid-2">
                ${groups
                  .map(([ppName, list]) => {
                    const ready = list.filter((o) => o.status === 'ready_for_dispatch').length;
                    const handed = list.filter((o) => o.status === 'handed_over' || o.status === 'delivered').length;
                    const riderId = list.find((o) => o.riderId)?.riderId || 'Unassigned';
                    return `<article class="cm-card">
                      <div class="cm-visual-row">
                        <div>
                          <strong style="font-size:15px">${escHtml(ppName)}</strong>
                          <div style="font-size:12px;color:var(--cm-muted)">Rider: <code>${escHtml(riderId)}</code> · ${list.length} total box(es)</div>
                        </div>
                        <span class="cm-pill ${ready > 0 ? 'cm-pill-green' : 'cm-pill-orange'}">${ready} Ready · ${handed} Handed Over</span>
                      </div>
                      <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
                        ${list
                          .map(
                            (o) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;background:#F7F7F7;border-radius:10px">
                              <div style="min-width:0">
                                <code>${escHtml(o.orderId)}</code> · <strong>${escHtml(o.dishName)}</strong>
                                <div style="font-size:12px;color:var(--cm-muted)">${escHtml(o.slotLabel)} · ${escHtml(o.status.replace(/_/g, ' '))}</div>
                              </div>
                              <div>${renderNextTransitionButtons(o)}</div>
                            </div>`
                          )
                          .join('')}
                      </div>
                    </article>`;
                  })
                  .join('')}
              </div>`
        }
      </section>`;
    return;
  }

  // tab === 'prep'
  const prepEntries = Object.entries(d.mealPrepCounts);
  const packEntries = Object.entries(d.pickupPackingCounts);
  const filteredOrders = d.todayOrders
    .filter((o) => slotFilter === 'all' || o.slotLabel === slotFilter || o.slotId === slotFilter)
    .sort((a, b) => a.slotLabel.localeCompare(b.slotLabel) || a.pickupPointName.localeCompare(b.pickupPointName));

  canvas.innerHTML = `
    ${heroHtml}

    <div class="cm-grid-2">
      <section class="cm-card" aria-label="Meal-wise preparation list">
        <h3 style="margin:0 0 10px">Meal-Wise Preparation List</h3>
        ${
          prepEntries.length === 0
            ? renderEmptyState('No meals queued for prep', 'Confirmed orders for today will aggregate here by dish.')
            : prepEntries
                .map(
                  ([dish, qty]) => `<div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)">
                    <span>${escHtml(dish)}</span>
                    <strong>${qty} meal(s)</strong>
                  </div>`
                )
                .join('')
        }
      </section>
      <section class="cm-card" aria-label="Pickup-point packing list">
        <h3 style="margin:0 0 10px">Pickup-Point Packing List</h3>
        ${
          packEntries.length === 0
            ? renderEmptyState('No boxes to pack yet', 'Confirmed orders will group here by hostel pickup gate.')
            : packEntries
                .map(
                  ([pp, qty]) => `<div class="cm-visual-row" style="padding:8px 0;border-bottom:1px solid var(--cm-border)">
                    <span>${escHtml(pp)}</span>
                    <strong>${qty} box(es)</strong>
                  </div>`
                )
                .join('')
        }
      </section>
    </div>

    <section class="cm-card" aria-label="Published campus menu">
      <h3 style="margin:0 0 10px">Published Campus Menu Items (${(d.assignedMenu || []).length})</h3>
      ${
        !d.assignedMenu || d.assignedMenu.length === 0
          ? renderEmptyState('No published campus menu items', 'Operations Admin can publish curated items from the Swiggy MCP Centre.')
          : `<div class="cm-grid-3">
              ${d.assignedMenu
                .map(
                  (m) => `<article class="cm-card">
                    <div class="cm-visual-row">
                      ${vegBadge(m.isVeg)}
                      <span class="cm-pill cm-pill-green">Published</span>
                    </div>
                    <h4 style="margin:8px 0 4px">${escHtml(m.name)}</h4>
                    <p style="margin:0;font-size:13px;color:var(--cm-muted)">${escHtml(m.category)} · <strong>₹${m.campusPriceInr}</strong></p>
                  </article>`
                )
                .join('')}
            </div>`
      }
    </section>

    <section class="cm-card" aria-label="Kitchen preparation queue">
      <div class="cm-visual-row" style="margin-bottom:12px;gap:10px;flex-wrap:wrap">
        <h3 style="margin:0">Preparation Queue (${filteredOrders.length})</h3>
        <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px">
          <span>Slot:</span>
          <select id="ksSlotFilter" class="cm-select" style="width:auto;min-width:180px">
            <option value="all" ${slotFilter === 'all' ? 'selected' : ''}>All Meal Slots</option>
            ${d.mealSlots.map((s) => `<option value="${escHtml(s.id)}" ${slotFilter === s.id ? 'selected' : ''}>${escHtml(s.label)}</option>`).join('')}
          </select>
        </label>
      </div>
      ${
        filteredOrders.length === 0
          ? renderEmptyState('No kitchen orders for today', 'Orders placed for today will appear here for preparation and packing.')
          : `<div class="cm-table-wrap">
              <table class="cm-table">
                <thead><tr><th>Order</th><th>Dish</th><th>Student</th><th>Slot</th><th>Pickup Gate</th><th>Status</th><th>Next Action</th></tr></thead>
                <tbody>
                  ${filteredOrders
                    .map(
                      (o) => `<tr>
                        <td><code>${escHtml(o.orderId)}</code></td>
                        <td><div style="display:flex;align-items:center;gap:6px">${vegBadge(o.isVeg !== false, false)}<strong>${escHtml(o.dishName)}</strong></div></td>
                        <td>${escHtml(o.studentName || '—')}</td>
                        <td>${escHtml(o.slotLabel)}</td>
                        <td>${escHtml(o.pickupPointName)}</td>
                        <td><span class="cm-pill ${statusPillClass(o.status)}">${escHtml(o.status.replace(/_/g, ' '))}</span></td>
                        <td><div class="cm-kitchen-actions">${renderNextTransitionButtons(o)}</div></td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>`;
}

document.getElementById('ksLogoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/restaurant';
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement | null;
  if (t?.id === 'ksSlotFilter') {
    slotFilter = t.value;
    render();
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target as HTMLFormElement | null;
  if (form?.id !== 'ksAddMenuForm') return;
  e.preventDefault();
  const name = (document.getElementById('ksMenuName') as HTMLInputElement | null)?.value.trim() || '';
  const category = (document.getElementById('ksMenuCategory') as HTMLSelectElement | null)?.value || 'Main Course';
  const campusPriceInr = Number((document.getElementById('ksMenuPrice') as HTMLInputElement | null)?.value || 0);
  const isVeg = (document.getElementById('ksMenuVeg') as HTMLSelectElement | null)?.value !== 'false';
  const description = (document.getElementById('ksMenuDesc') as HTMLInputElement | null)?.value.trim() || '';
  const btn = document.getElementById('ksAddMenuBtn') as HTMLButtonElement | null;

  try {
    await withButtonLoading(btn, 'Adding…', async () => {
      await fetchJson('/api/restaurant/menu', {
        method: 'POST',
        body: JSON.stringify({ name, category, campusPriceInr, isVeg, description }),
      });
      toast(`Added "${name}" to campus menu.`);
      await loadDashboard();
    });
  } catch (err) {
    if ((err as Error).message !== 'Action already in progress.') {
      toast((err as Error).message, 'error');
    }
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest('[data-ks-tab],[data-ks-status],[data-ks-toggle-menu],#ksRefreshBtn') as HTMLElement | null;
  if (!el) return;
  if (el.id === 'ksRefreshBtn') {
    await withButtonLoading(el as HTMLButtonElement, 'Refreshing…', () => loadDashboard());
    return;
  }
  if (el.dataset.ksTab) {
    tab = el.dataset.ksTab as typeof tab;
    render();
    return;
  }
  if (el.dataset.ksToggleMenu) {
    const [campusMenuId, nextEnabled] = el.dataset.ksToggleMenu.split(':');
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Saving…', async () => {
        await fetchJson('/api/restaurant/menu', {
          method: 'PATCH',
          body: JSON.stringify({ campusMenuId, enabled: nextEnabled === 'true' }),
        });
        toast(`Menu item ${nextEnabled === 'true' ? 'enabled' : 'paused'}.`);
        await loadDashboard();
      });
    } catch (err) {
      if ((err as Error).message !== 'Action already in progress.') {
        toast((err as Error).message, 'error');
      }
    }
    return;
  }
  if (el.dataset.ksStatus) {
    const [orderId, status] = el.dataset.ksStatus.split(':');
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Updating…', async () => {
        await fetchJson('/api/restaurant/orders/status', { method: 'PATCH', body: JSON.stringify({ orderId, status }) });
        toast(`Order ${orderId} → ${status.replace(/_/g, ' ')}`);
        await loadDashboard();
      });
    } catch (err) {
      if ((err as Error).message !== 'Action already in progress.') {
        toast((err as Error).message, 'error');
      }
    }
  }
});

void loadDashboard();

export {};
