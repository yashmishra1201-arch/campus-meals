import { escHtml, vegBadge } from './ui/a11y.js';
import { Calendar, CheckCircle2, ChevronDown, Clock, Copy, iconHtml, MapPin, QrCode, RefreshCw, Store, Utensils, Wallet } from './ui/icons.js';
import { renderQrCodeSvg } from './ui/qr-svg.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, animateSidebarEntrance, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';

type StTab = 'dashboard' | 'menu' | 'subscriptions' | 'qr' | 'history' | 'profile';

interface StudentOrder {
  orderId: string;
  dishName: string;
  isVeg: boolean;
  mealDate: string;
  slotLabel: string;
  pickupPointId: string;
  pickupPointName: string;
  status: string;
  lockedAtCutoff?: boolean;
  qrToken: string;
  qrVerifiedAt?: string;
  qrPass?: {
    passId: string;
    status: 'active' | 'redeemed' | 'expired' | 'revoked';
    tokenPrefix: string;
    validFrom: string;
    validUntil: string;
    redeemedAt?: string | null;
    revokedAt?: string | null;
    revokedReason?: string | null;
    batchId?: string | null;
  } | null;
}

type PlanId = 'trial-1' | '5-night' | '15-day' | 'monthly';
type AddonId = 'none' | 'egg' | 'chicken';

interface StudentPlan {
  id: PlanId;
  name: string;
  meals: number;
  days: number;
  priceInr: number;
  perMealInr: number;
  badge?: string;
  savingsInr?: number;
}

interface StudentPricingConfig {
  version: number;
  standardMealInr: number;
  singleNightTrialInr: number;
  monthlyMealRateInr: number;
  addons: Record<AddonId, number>;
}

interface StudentDashboardData {
  profile: { id: string; name: string; email: string; campusZone?: string };
  selectedPickupPoint?: { id: string; name: string; zone: string } | null;
  istClock?: { dateStr: string; timeStr: string };
  walletBalance: number;
  subscription: {
    subscriptionId?: string;
    plan: PlanId;
    status: 'active' | 'paused' | 'expired' | 'cancelled';
    mealsTotal?: number;
    mealsRemaining: number;
    priceInr: number;
    startDate?: string;
    endDate?: string;
    pausedUntil?: string | null;
  } | null;
  subscriptionHistory: Array<{ plan: string; status: string; period: string }>;
  transactions?: Array<{
    txId: string;
    type: string;
    amountInr: number;
    creditsDelta: number;
    paymentStatus: string;
    note: string;
    timestamp: string;
  }>;
  plans?: StudentPlan[];
  pricingConfig?: StudentPricingConfig;
  todayOrder: StudentOrder | null;
  upcomingOrders: StudentOrder[];
  history: StudentOrder[];
  menu: Array<{
    id: string;
    name: string;
    description: string;
    isVeg: boolean;
    priceInr: number;
    restaurantName: string;
    imageUrl?: string;
    isLiveCampusMenu?: boolean;
  }>;
  hasLiveCampusMenu?: boolean;
  pickupPoints: Array<{ id: string; name: string; zone: string }>;
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string }>;
}

const DEFAULT_PLANS: StudentPlan[] = [
  { id: 'trial-1', name: 'Single-Night Trial', meals: 1, days: 1, priceInr: 159, perMealInr: 159, badge: 'Trial', savingsInr: 0 },
  { id: '5-night', name: '5-Night Weekday Pass', meals: 5, days: 7, priceInr: 745, perMealInr: 149, savingsInr: 0 },
  { id: '15-day', name: '15-Day Campus Pass', meals: 15, days: 15, priceInr: 2235, perMealInr: 149, badge: 'Popular', savingsInr: 0 },
  { id: 'monthly', name: 'Monthly Campus Pass', meals: 26, days: 30, priceInr: 3614, perMealInr: 139, badge: 'Best Value', savingsInr: 260 },
];

const DEFAULT_PRICING: StudentPricingConfig = {
  version: 1,
  standardMealInr: 149,
  singleNightTrialInr: 159,
  monthlyMealRateInr: 139,
  addons: { none: 0, egg: 20, chicken: 40 },
};

let activeTab: StTab = 'dashboard';
let data: StudentDashboardData | null = null;
let orderDate = '';
let orderPickupId = '';
let orderSlotId = '';
let orderAddon: AddonId = 'none';
let showAllOrderHistory = false;
let showAllSubHistory = false;
let pickupReqSeq = 0;

function updateSidebarIdentity(): void {
  if (!data) return;
  const initials = data.profile.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'ST';
  const avatarEl = document.getElementById('stSideAvatar');
  const nameEl = document.getElementById('stSideName');
  const zoneEl = document.getElementById('stSideZone');
  const pickupEl = document.getElementById('stSidePickupName');
  const activePickupName =
    data.selectedPickupPoint?.name ||
    data.pickupPoints.find((pp) => pp.id === orderPickupId)?.name ||
    data.profile.campusZone ||
    'Select gate';
  if (avatarEl) avatarEl.textContent = initials;
  if (nameEl) nameEl.textContent = data.profile.name;
  if (zoneEl) zoneEl.textContent = activePickupName;
  if (pickupEl) pickupEl.textContent = activePickupName;
}

async function syncGlobalPickupPoint(nextPickupId: string): Promise<void> {
  if (!data) return;
  const chosenPp = data.pickupPoints.find((pp) => pp.id === nextPickupId);
  if (!chosenPp) {
    toast('Selected pickup point is unavailable.', 'error');
    return;
  }

  const prevDataSnapshot = structuredClone(data);
  const prevOrderPickupId = orderPickupId;
  const reqSeq = ++pickupReqSeq;

  // Optimistically synchronize all unlocked student views
  orderPickupId = chosenPp.id;
  data.selectedPickupPoint = { ...chosenPp };
  data.profile.campusZone = chosenPp.name;

  const isEligibleToSync = (o: StudentOrder): boolean => {
    if (['delivered', 'handed_over', 'cancelled', 'skipped'].includes(o.status)) return false;
    if (o.lockedAtCutoff) return false;
    const todayIst = data?.istClock?.dateStr;
    if (todayIst && o.mealDate < todayIst) return false;
    return true;
  };

  if (data.todayOrder && isEligibleToSync(data.todayOrder)) {
    data.todayOrder.pickupPointId = chosenPp.id;
    data.todayOrder.pickupPointName = chosenPp.name;
  }
  data.upcomingOrders = data.upcomingOrders.map((o) =>
    isEligibleToSync(o) ? { ...o, pickupPointId: chosenPp.id, pickupPointName: chosenPp.name } : o
  );
  render();

  try {
    const res = await fetchJson<{
      ok: boolean;
      selectedPickupPoint: { id: string; name: string; zone: string };
      updatedOrdersCount?: number;
      skippedLockedCount?: number;
    }>('/api/student/pickup-point', {
      method: 'PUT',
      body: JSON.stringify({ pickupPointId: chosenPp.id }),
    });
    if (reqSeq !== pickupReqSeq) return; // Ignore stale response
    await loadDashboard();
    const lockNote = res.skippedLockedCount ? ` (${res.skippedLockedCount} locked order(s) unchanged)` : '';
    toast(`Pickup gate updated to ${chosenPp.name}${lockNote}.`);
  } catch (err) {
    if (reqSeq !== pickupReqSeq) return;
    // Revert optimistic changes on failure
    data = prevDataSnapshot;
    orderPickupId = prevOrderPickupId;
    render();
    toast((err as Error).message || 'Failed to update pickup point.', 'error');
  }
}

function orderStatusPillClass(status: string): string {
  if (status === 'delivered' || status === 'handed_over') return 'cm-pill-green';
  if (status === 'skipped') return 'cm-pill-muted';
  if (status === 'cancelled') return 'cm-pill-red';
  return 'cm-pill-orange';
}

function formatMealHistoryStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('stToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-st-tab]',
  tabAttribute: 'data-st-tab',
  onSelectTab: (next) => {
    activeTab = next as StTab;
    render();
  },
});

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  if (res.status === 401 || res.status === 403) {
    window.location.href = '/login/student';
    throw new Error('Unauthorized');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}

async function loadDashboard(): Promise<void> {
  const canvas = document.getElementById('stCanvas');
  if (!data && canvas) {
    canvas.innerHTML = renderLoadingSkeleton(3, 'Loading Student Portal…');
  }
  try {
    data = await fetchJson<StudentDashboardData>('/api/student/dashboard');
    if (!orderDate) {
      orderDate = data.istClock?.dateStr || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    }
    if (data.selectedPickupPoint?.id) {
      orderPickupId = data.selectedPickupPoint.id;
    } else if (!orderPickupId && data.pickupPoints.length) {
      orderPickupId = data.todayOrder?.pickupPointId || data.pickupPoints[0].id;
    }
    if (!orderSlotId && data.mealSlots.length) {
      orderSlotId = data.mealSlots[0].id;
    }
    const badge = document.getElementById('stUserBadge');
    if (badge) badge.textContent = `${data.profile.name} · Student`;
    animateSidebarEntrance(document.getElementById('portalSidebar'));
    render();
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load Student Portal.';
    if (msg === 'Unauthorized') return;
    renderErrorState(canvas, msg, () => void loadDashboard());
  }
}

let lastAnimatedTab = '';

function render(): void {
  const canvas = document.getElementById('stCanvas');
  const title = document.getElementById('stTopTitle');
  if (!canvas || !data) return;

  shell.setActiveTab(activeTab);
  updateSidebarIdentity();
  if (activeTab !== lastAnimatedTab) {
    lastAnimatedTab = activeTab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }
  if (title) {
    title.textContent =
      activeTab === 'dashboard'
        ? 'Student Dashboard'
        : activeTab === 'menu'
          ? 'Meal Discovery'
          : activeTab === 'subscriptions'
            ? 'Subscriptions & Wallet'
            : activeTab === 'qr'
              ? 'Pickup QR Pass'
              : 'Meal History';
  }

  const d = data;
  const nextMeal = d.todayOrder || d.upcomingOrders[0] || null;
  const activePickupName =
    d.selectedPickupPoint?.name ||
    d.pickupPoints.find((pp) => pp.id === orderPickupId)?.name ||
    d.profile.campusZone ||
    'Not Scheduled';
  const plans = Array.isArray(d.plans) && d.plans.length ? d.plans : DEFAULT_PLANS;
  const pricing = d.pricingConfig || DEFAULT_PRICING;
  const todayDishMedia = d.todayOrder
    ? d.menu.find((m) => m.name.toLowerCase() === d.todayOrder?.dishName.toLowerCase())?.imageUrl
    : undefined;

  if (activeTab === 'dashboard') {
    const recentTx = (d.transactions || []).slice(0, 4);
    canvas.innerHTML = `
      <header class="cm-st-header" aria-label="Student welcome">
        <div>
          <span class="cm-st-context-pill">${iconHtml(Clock, { size: 13 })}<span>${escHtml(d.istClock?.timeStr || 'IST')} · 8:00 PM Daily Cutoff</span></span>
          <h2>Welcome back, ${escHtml(d.profile.name)}</h2>
          <p>${escHtml(d.profile.campusZone || 'Campus Dining')} · Manage tonight's meal, credits, and hostel-gate pickup pass.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm cm-btn-spring" data-st-goto="qr">${iconHtml(QrCode, { size: 15 })}<span>Open QR Pass</span></button>
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm cm-btn-spring" data-st-goto="menu">${iconHtml(Utensils, { size: 15 })}<span>Browse Menu</span></button>
        </div>
      </header>

      <section class="cm-st-today-hero" aria-label="Today's scheduled meal">
        <div style="flex:1;min-width:240px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="cm-eyebrow" style="margin:0">Today's Meal ${d.todayOrder ? `· ${escHtml(d.todayOrder.mealDate)}` : ''}</span>
            ${
              d.todayOrder
                ? `<span class="cm-pill ${orderStatusPillClass(d.todayOrder.status)}">${escHtml(formatMealHistoryStatus(d.todayOrder.status))}</span>`
                : '<span class="cm-pill cm-pill-muted">Not Scheduled</span>'
            }
          </div>
          <h3 class="cm-st-today-dish">${esc(d.todayOrder?.dishName || 'No meal scheduled for today')}</h3>
          ${
            d.todayOrder
              ? `<div class="cm-st-today-meta">
                  <span>${iconHtml(Clock, { size: 14 })} ${escHtml(d.todayOrder.slotLabel)}</span>
                  <span>${iconHtml(MapPin, { size: 14 })} ${escHtml(d.todayOrder.pickupPointName)}</span>
                </div>`
              : `<p style="margin:4px 0 0;color:var(--cm-muted);font-size:13.5px">Browse Meal Discovery to schedule a dish for tonight or upcoming days.</p>`
          }
        </div>
        <div class="cm-st-today-aside">
          ${todayDishMedia ? `<img class="cm-st-today-thumb" src="${escHtml(todayDishMedia)}" alt="${escHtml(d.todayOrder?.dishName || 'Today meal')}" loading="lazy" />` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${
              d.todayOrder && d.todayOrder.status !== 'skipped' && d.todayOrder.status !== 'delivered' && d.todayOrder.status !== 'cancelled'
                ? `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-skip="${escHtml(d.todayOrder.orderId)}">Skip Before 8 PM</button>`
                : ''
            }
            ${
              d.todayOrder?.status === 'skipped'
                ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-unskip="${escHtml(d.todayOrder.orderId)}">Undo Skip</button>`
                : ''
            }
            <button type="button" class="cm-btn cm-btn-primary cm-btn-sm cm-btn-spring" data-st-goto="qr">${iconHtml(QrCode, { size: 15 })}<span>View QR Pass</span></button>
          </div>
        </div>
      </section>

      <div class="cm-st-overview-grid">
        <div class="cm-card cm-st-kpi-card cm-st-wallet-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Campus Wallet</span>
            <span class="cm-kpi-icon">${iconHtml(Wallet, { size: 16 })}</span>
          </div>
          <h3 class="cm-st-wallet-amount">₹${d.walletBalance}</h3>
          <p style="font-size:12.5px">Simulated closed-loop credits</p>
          <div class="cm-wallet-inline">
            <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-topup="500">+ ₹500</button>
            <input id="stTopupCustomInput" class="cm-input" type="number" min="1" max="10000" placeholder="₹ Amount" aria-label="Custom top-up amount in INR" style="width:96px;padding:6px 10px" />
            <button type="button" id="stTopupCustomBtn" class="cm-btn cm-btn-ghost cm-btn-sm">Add</button>
          </div>
        </div>
        <div class="cm-card cm-st-kpi-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Active Subscription</span>
            <span class="cm-kpi-icon green">${iconHtml(Calendar, { size: 16 })}</span>
          </div>
          <h3 style="margin:6px 0 4px;font-size:18px">${d.subscription ? `${escHtml(d.subscription.plan.toUpperCase())} (${escHtml(d.subscription.status)})` : 'No Active Plan'}</h3>
          <p style="font-size:13px">${
            d.subscription
              ? `<strong>${d.subscription.mealsRemaining}</strong>${d.subscription.mealsTotal ? `/${d.subscription.mealsTotal}` : ''} credits · ${escHtml(d.subscription.startDate || '')} → ${escHtml(d.subscription.endDate || '')}`
              : 'Activate a 3-day, 6-day, 15-day, or monthly pass.'
          }</p>
          ${
            d.subscription && d.subscription.mealsTotal
              ? `<div class="cm-progress" aria-hidden="true"><span style="width:${Math.min(100, Math.round((d.subscription.mealsRemaining / d.subscription.mealsTotal) * 100))}%"></span></div>`
              : ''
          }
          <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" style="margin-top:auto;align-self:flex-start;padding-left:0" data-st-goto="subscriptions">Manage Plan →</button>
        </div>
        <div class="cm-card cm-st-kpi-card">
          <div class="cm-kpi-head">
            <span class="cm-eyebrow">Next Scheduled Pickup</span>
            <span class="cm-kpi-icon amber">${iconHtml(MapPin, { size: 16 })}</span>
          </div>
          <h3 style="margin:6px 0 4px;font-size:18px">${escHtml(nextMeal?.pickupPointName || activePickupName)}</h3>
          <p style="font-size:13px">${escHtml(nextMeal ? `${nextMeal.mealDate} · ${nextMeal.slotLabel}` : d.mealSlots[0]?.label || 'Select a meal from Discovery')}</p>
        </div>
      </div>

      <section class="cm-card" aria-label="Upcoming scheduled meals">
        <div class="cm-visual-row" style="margin-bottom:12px">
          <h3 style="margin:0">Upcoming Scheduled Meals (${d.upcomingOrders.length})</h3>
          <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" data-st-goto="menu">+ Schedule Meal</button>
        </div>
        ${
          d.upcomingOrders.length === 0
            ? renderEmptyState('No upcoming meals scheduled', 'Pick a published dish from Meal Discovery to schedule your next meal.')
            : `<div class="cm-table-wrap cm-st-desktop-table">
                <table class="cm-table">
                  <thead><tr><th>Date</th><th>Dish</th><th>Slot</th><th>Pickup Point</th><th>Status</th><th>Action</th></tr></thead>
                  <tbody>
                    ${d.upcomingOrders
                      .map(
                        (o) => `<tr>
                          <td>${escHtml(o.mealDate)}</td>
                          <td><strong>${escHtml(o.dishName)}</strong></td>
                          <td>${escHtml(o.slotLabel)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td><span class="cm-pill ${orderStatusPillClass(o.status)}">${escHtml(formatMealHistoryStatus(o.status))}</span></td>
                          <td>${
                            o.status === 'skipped'
                              ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-unskip="${escHtml(o.orderId)}">Undo Skip</button>`
                              : `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-skip="${escHtml(o.orderId)}">Skip</button>`
                          }</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              <div class="cm-st-mobile-list">
                ${d.upcomingOrders
                  .map(
                    (o) => `<div class="cm-st-mobile-row">
                      <div class="cm-visual-row">
                        <strong>${escHtml(o.dishName)}</strong>
                        <span class="cm-pill ${orderStatusPillClass(o.status)}">${escHtml(formatMealHistoryStatus(o.status))}</span>
                      </div>
                      <small style="color:var(--cm-muted)">${escHtml(o.mealDate)} · ${escHtml(o.slotLabel)} · ${escHtml(o.pickupPointName)}</small>
                      <div>${
                        o.status === 'skipped'
                          ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-unskip="${escHtml(o.orderId)}">Undo Skip</button>`
                          : `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-skip="${escHtml(o.orderId)}">Skip</button>`
                      }</div>
                    </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="cm-card" aria-label="Recent wallet activity">
        <div class="cm-visual-row" style="margin-bottom:10px">
          <h3 style="margin:0">Recent Wallet &amp; Credit Activity</h3>
          <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" data-st-goto="subscriptions">Full Ledger</button>
        </div>
        ${
          recentTx.length === 0
            ? renderEmptyState('No wallet activity yet', 'Top up your demo wallet or activate a subscription to see ledger entries.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Time</th><th>Note</th><th>Amount</th><th>Credits</th></tr></thead>
                  <tbody>
                    ${recentTx
                      .map(
                        (t) => `<tr>
                          <td>${new Date(t.timestamp).toLocaleString()}</td>
                          <td>${escHtml(t.note)}</td>
                          <td>₹${t.amountInr}</td>
                          <td>${t.creditsDelta > 0 ? `+${t.creditsDelta}` : t.creditsDelta}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
  } else if (activeTab === 'menu') {
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Meal discovery">
        <div class="cm-visual-row" style="margin-bottom:10px">
          <div>
            <h3 style="margin:0">Campus Meal Discovery</h3>
            <p style="margin:4px 0 0;color:var(--cm-muted);font-size:13.5px">
              ${d.hasLiveCampusMenu ? 'Showing live published Campus Meals dishes.' : 'Showing published Campus Meals menu.'}
            </p>
          </div>
          <span class="cm-pill cm-pill-orange">${d.menu.length} Published Dish(es)</span>
        </div>

        <div class="cm-order-toolbar">
          <label class="cm-field" for="stOrderDate" style="margin:0">
            <span>Schedule Date</span>
            <input id="stOrderDate" class="cm-input" type="date" value="${escHtml(orderDate)}" />
          </label>
          <label class="cm-field" for="stOrderPickup" style="margin:0">
            <span>Pickup Gate</span>
            <select id="stOrderPickup" class="cm-select">
              ${d.pickupPoints
                .map((pp) => `<option value="${escHtml(pp.id)}" ${orderPickupId === pp.id ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.zone)})</option>`)
                .join('')}
            </select>
          </label>
          <label class="cm-field" for="stOrderSlot" style="margin:0">
            <span>Meal Slot</span>
            <select id="stOrderSlot" class="cm-select">
              ${d.mealSlots
                .map((s) => `<option value="${escHtml(s.id)}" ${orderSlotId === s.id ? 'selected' : ''}>${escHtml(s.label)} (${escHtml(s.deliveryWindow)})</option>`)
                .join('')}
            </select>
          </label>
          <label class="cm-field" for="stOrderAddon" style="margin:0">
            <span>Protein Upgrade</span>
            <select id="stOrderAddon" class="cm-select">
              <option value="none" ${orderAddon === 'none' ? 'selected' : ''}>Standard Base (+₹${pricing.addons.none})</option>
              <option value="egg" ${orderAddon === 'egg' ? 'selected' : ''}>Egg Upgrade (+₹${pricing.addons.egg})</option>
              <option value="chicken" ${orderAddon === 'chicken' ? 'selected' : ''}>Chicken Upgrade (+₹${pricing.addons.chicken})</option>
            </select>
          </label>
        </div>

        ${
          d.todayOrder && d.todayOrder.status !== 'delivered' && d.todayOrder.status !== 'cancelled'
            ? `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:16px">
                <label for="stPickupSelect" style="font-weight:700;font-size:13.5px">Change Tonight's Pickup Point:</label>
                <select id="stPickupSelect" class="cm-select" style="max-width:280px">
                  ${d.pickupPoints
                    .map((pp) => `<option value="${escHtml(pp.id)}" ${d.todayOrder?.pickupPointId === pp.id ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.zone)})</option>`)
                    .join('')}
                </select>
              </div>`
            : ''
        }

        ${
          d.menu.length === 0
            ? renderEmptyState('No published dishes available', 'Campus Operations has not published dishes for this slot yet.')
            : `<div class="cm-grid-2">
                ${(() => {
                  const seen = new Set<string>();
                  return d.menu
                    .filter((m) => {
                      const key = `${(m.restaurantName || '').trim().toLowerCase()}::${m.name.trim().toLowerCase()}`;
                      if (seen.has(key)) return false;
                      seen.add(key);
                      return true;
                    })
                    .map(
                      (m) => `<article class="cm-card">
                        <div class="cm-st-dish-card">
                          ${
                            m.imageUrl
                              ? `<img class="cm-st-dish-thumb" src="${escHtml(m.imageUrl)}" alt="${escHtml(m.name)}" loading="lazy" onerror="this.hidden=true;if(this.nextElementSibling)this.nextElementSibling.hidden=false;" /><div class="cm-st-dish-placeholder" aria-hidden="true" hidden>${iconHtml(Utensils, { size: 24 })}</div>`
                              : `<div class="cm-st-dish-placeholder" aria-hidden="true">${iconHtml(Utensils, { size: 24 })}</div>`
                          }
                          <div style="flex:1;min-width:0">
                            <div class="cm-visual-row" style="gap:8px">
                              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                                ${vegBadge(m.isVeg, false)}
                                <strong style="font-size:16px">${escHtml(m.name)}</strong>
                              </div>
                              <span class="cm-pill cm-pill-orange">₹${m.priceInr}</span>
                            </div>
                            <p style="margin:6px 0 8px;font-size:13.5px;color:var(--cm-muted)">${escHtml(m.description || 'Freshly prepared campus meal.')}</p>
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
                              <small style="color:var(--cm-muted);display:inline-flex;align-items:center;gap:5px">${iconHtml(Store, { size: 13 })}<span>${escHtml(m.restaurantName)}</span></small>
                              <span class="cm-pill cm-pill-green">Available</span>
                            </div>
                            <div style="display:flex;gap:6px;flex-wrap:wrap">
                              ${
                                d.todayOrder && d.todayOrder.status !== 'delivered' && d.todayOrder.status !== 'cancelled'
                                  ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm cm-btn-spring" data-st-select-dish="${escHtml(m.id)}">Swap Tonight</button>`
                                  : ''
                              }
                              <button type="button" class="cm-btn cm-btn-primary cm-btn-sm cm-btn-spring" data-st-order-dish="${escHtml(m.id)}">Schedule Meal</button>
                            </div>
                          </div>
                        </div>
                      </article>`
                    )
                    .join('');
                })()}
              </div>`
        }
      </section>`;
  } else if (activeTab === 'subscriptions') {
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Subscription plans">
        <div class="cm-visual-row" style="margin-bottom:10px;flex-wrap:wrap;gap:10px">
          <div>
            <span class="cm-eyebrow">Campus Meal Plans</span>
            <h3 style="margin:2px 0 4px">Manage Subscription</h3>
            <p style="margin:0;color:var(--cm-muted)">
              Current Plan: <strong>${d.subscription ? `${escHtml(d.subscription.plan.toUpperCase())} (${escHtml(d.subscription.status)})` : 'None'}</strong>
              ${d.subscription?.subscriptionId ? ` · ID: <code>${escHtml(d.subscription.subscriptionId)}</code> · ${escHtml(d.subscription.startDate || '')} to ${escHtml(d.subscription.endDate || '')}` : ''}
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${d.subscription?.status === 'active' ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-sub="pause">Pause Subscription</button>` : ''}
            ${d.subscription?.status === 'paused' ? `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-sub="resume">Resume Subscription</button>` : ''}
            ${d.subscription && d.subscription.status !== 'cancelled' ? `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-sub="cancel">Cancel Subscription</button>` : ''}
          </div>
        </div>
        <div class="cm-st-plans-grid" style="margin-top:16px">
          ${plans
            .map((p) => {
              const isNew = p.id === '15-day';
              const isBest = p.id === 'monthly';
              const days = p.days ?? 15;
              const savings = p.savingsInr ?? (pricing.standardMealInr * p.meals - p.priceInr);
              return `<article class="cm-card cm-st-plan-card ${isNew ? 'cm-st-plan-new' : ''} ${isBest ? 'cm-st-plan-featured' : ''}">
                <div class="cm-visual-row">
                  <span class="cm-pill cm-pill-orange">${days} ${days === 1 ? 'Day' : 'Days'}</span>
                  ${p.badge ? `<span class="cm-pill ${isBest ? 'cm-pill-green' : 'cm-pill-amber'}">${escHtml(p.badge)}</span>` : ''}
                </div>
                <h4 style="margin:12px 0 4px;font-size:17px">${escHtml(p.name)}</h4>
                <p style="font-size:26px;font-weight:800;margin:2px 0;color:var(--cm-ink);font-variant-numeric:tabular-nums">₹${p.priceInr}</p>
                <ul class="cm-st-plan-specs">
                  <li><span>Meal Credits</span><strong>${p.meals} ${p.meals === 1 ? 'meal' : 'meals'}</strong></li>
                  <li><span>Per Meal</span><strong>₹${p.perMealInr}/meal</strong></li>
                  <li><span>Validity</span><strong>${days} ${days === 1 ? 'day' : 'days'}</strong></li>
                  ${savings > 0 ? `<li><span>Savings vs ₹${pricing.standardMealInr}</span><strong style="color:var(--cm-green)">Save ₹${savings}</strong></li>` : ''}
                </ul>
                <button type="button" class="cm-btn cm-btn-primary cm-btn-sm cm-btn-spring" style="margin-top:auto" data-st-plan="${escHtml(p.id)}">Activate ${escHtml(p.id)}</button>
              </article>`;
            })
            .join('')}
        </div>
      </section>

      <section class="cm-card" aria-label="Transaction history">
        <h3 style="margin:0 0 12px">Transaction &amp; Credit History <small style="font-weight:500;color:var(--cm-muted)">(Simulated closed-loop wallet — not real payment processing)</small></h3>
        ${
          (d.transactions || []).length === 0
            ? renderEmptyState('No transactions yet', 'Wallet top-ups and subscription activations appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Time</th><th>Type</th><th>Amount</th><th>Credits</th><th>Status</th><th>Note</th></tr></thead>
                  <tbody>
                    ${(d.transactions || [])
                      .map(
                        (t) => `<tr>
                          <td>${new Date(t.timestamp).toLocaleString()}</td>
                          <td><code>${escHtml(t.type)}</code></td>
                          <td>₹${t.amountInr}</td>
                          <td>${t.creditsDelta > 0 ? `+${t.creditsDelta}` : t.creditsDelta}</td>
                          <td><span class="cm-pill cm-pill-muted">${escHtml(t.paymentStatus)}</span></td>
                          <td>${escHtml(t.note)}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>`;
  } else if (activeTab === 'qr') {
    const eligibleOrders = [d.todayOrder, ...d.upcomingOrders].filter(
      (x): x is StudentOrder => Boolean(x && x.status !== 'skipped' && x.status !== 'cancelled')
    );
    const selectedId = (window as unknown as { __cmSelectedQrOrderId?: string }).__cmSelectedQrOrderId;
    const o = eligibleOrders.find((x) => x.orderId === selectedId) || eligibleOrders[0] || null;
    const passStatus = o
      ? o.status === 'delivered'
        ? 'redeemed'
        : o.qrPass?.status || 'active'
      : 'revoked';
    const passPillClass =
      passStatus === 'redeemed'
        ? 'cm-pill-green'
        : passStatus === 'active'
          ? 'cm-pill-orange'
          : 'cm-pill-muted';
    const passLabel =
      passStatus === 'redeemed'
        ? 'Redeemed & Handed Over'
        : passStatus === 'active'
          ? 'Active · Ready for Rider Scan'
          : passStatus === 'expired'
            ? 'Expired Pass'
            : 'Revoked Pass';

    canvas.innerHTML = `
      <section class="cm-card" aria-label="Student meal QR pass">
        <div class="cm-visual-row" style="margin-bottom:16px;flex-wrap:wrap;gap:10px">
          <div>
            <span class="cm-eyebrow">One-Time Digital Gate Pass</span>
            <h3 style="margin:2px 0 0">Student Meal QR Pass</h3>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${o ? `<span class="cm-pill ${passPillClass}">${passLabel}</span>` : ''}
            <button type="button" id="stRefreshQrBtn" class="cm-btn cm-btn-outline cm-btn-sm">${iconHtml(RefreshCw, { size: 14 })}<span>Refresh</span></button>
          </div>
        </div>
        ${
          eligibleOrders.length > 1
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">
                ${eligibleOrders
                  .map(
                    (ord) =>
                      `<button type="button" class="cm-btn ${o?.orderId === ord.orderId ? 'cm-btn-primary' : 'cm-btn-outline'} cm-btn-sm" data-st-qr-order="${escHtml(ord.orderId)}">${escHtml(ord.mealDate)} · ${escHtml(ord.dishName)}</button>`
                  )
                  .join('')}
              </div>`
            : ''
        }
        ${
          !o
            ? renderEmptyState('No eligible QR pass for scheduled meals', 'Scheduled active meals each receive a dedicated one-time QR pass.', '<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Browse Meal Discovery</button>')
            : `<div class="cm-qr-ticket">
                <div class="cm-qr-ticket-head">
                  <span style="display:inline-flex;align-items:center;gap:6px;font-weight:700;font-size:13px;color:var(--cm-ink)">${iconHtml(QrCode, { size: 16 })}<span>${escHtml(o.orderId)}${o.qrPass?.passId ? ` · ${escHtml(o.qrPass.passId.slice(0, 12))}` : ''}</span></span>
                  <span class="cm-pill ${passPillClass}">${passLabel}</span>
                </div>
                <div class="cm-qr-ticket-body">
                  <h2 style="margin:0 0 6px;font-size:22px">${escHtml(o.dishName)}</h2>
                  <p style="margin:0 0 12px;font-size:13px;color:var(--cm-muted)">Unique single-use credential for this meal order only. Never shared across dates or orders.</p>
                  ${
                    passStatus === 'active'
                      ? `<div style="display:flex;justify-content:center;padding:12px;background:#FFF9F3;border:1px solid var(--cm-border);border-radius:14px;margin-bottom:12px">${renderQrCodeSvg(o.qrToken, 176)}</div>
                         <div class="cm-qr-token-row">
                           <div class="cm-qr-code" style="margin:0;font-size:12px;word-break:break-all">${escHtml(o.qrToken)}</div>
                           <button type="button" id="stCopyQrBtn" class="cm-btn cm-btn-outline cm-btn-sm" data-st-copy-qr="${escHtml(o.qrToken)}">${iconHtml(Copy, { size: 14 })}<span>Copy</span></button>
                         </div>`
                      : `<div class="cm-qr-token-row">
                           <div class="cm-qr-code" style="margin:0;opacity:0.75">${escHtml(o.qrPass?.tokenPrefix || o.qrToken)}</div>
                         </div>`
                  }
                  ${
                    passStatus === 'active'
                      ? `<div style="margin-top:10px;display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
                           <button type="button" id="stRegenerateQrBtn" class="cm-btn cm-btn-outline cm-btn-sm" data-st-regen-qr="${escHtml(o.orderId)}">${iconHtml(RefreshCw, { size: 14 })}<span>Regenerate Pass</span></button>
                         </div>`
                      : ''
                  }
                  ${o.qrVerifiedAt ? `<p style="color:var(--cm-green);font-weight:600;margin:8px 0 0;display:inline-flex;align-items:center;gap:6px">${iconHtml(CheckCircle2, { size: 15 })}<span>Verified at ${new Date(o.qrVerifiedAt).toLocaleString()}</span></p>` : ''}
                  <div class="cm-qr-ticket-meta">
                    <div><small>Date</small><strong>${escHtml(o.mealDate)}</strong></div>
                    <div><small>Meal Slot</small><strong>${escHtml(o.slotLabel)}</strong></div>
                    <div><small>Pickup Gate</small><strong>${escHtml(o.pickupPointName)}</strong></div>
                    ${o.qrPass ? `<div><small>Valid Until</small><strong>${new Date(o.qrPass.validUntil).toLocaleString()}</strong></div>` : ''}
                  </div>
                </div>
              </div>`
        }
      </section>`;
  } else if (activeTab === 'history') {
    const deliveredCount = d.history.filter((h) => h.status === 'delivered' || h.status === 'handed_over').length;
    const skippedCount = d.history.filter((h) => h.status === 'skipped').length;
    const visibleHistory = showAllOrderHistory ? d.history : d.history.slice(0, 8);
    const visibleSubs = showAllSubHistory ? d.subscriptionHistory : d.subscriptionHistory.slice(0, 6);

    canvas.innerHTML = `
      <section class="cm-card" aria-label="Meal history">
        <div class="cm-visual-row" style="margin-bottom:14px;flex-wrap:wrap;gap:10px">
          <div>
            <span class="cm-eyebrow">Order &amp; Plan Archive</span>
            <h3 style="margin:2px 0 0">Meal History (${d.history.length})</h3>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="cm-pill cm-pill-green">${deliveredCount} Delivered</span>
            <span class="cm-pill cm-pill-muted">${skippedCount} Skipped</span>
          </div>
        </div>
        ${
          d.history.length === 0
            ? renderEmptyState('No meal history yet', 'Delivered, skipped, and cancelled meals will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Dish</th><th>Pickup Point</th><th>Status</th></tr></thead>
                  <tbody>
                    ${visibleHistory
                      .map(
                        (h) => `<tr>
                          <td><code>${escHtml(h.orderId)}</code></td>
                          <td>${escHtml(h.mealDate)}</td>
                          <td><strong>${escHtml(h.dishName)}</strong></td>
                          <td>${escHtml(h.pickupPointName)}</td>
                          <td><span class="cm-pill ${orderStatusPillClass(h.status)}">${escHtml(formatMealHistoryStatus(h.status))}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              ${
                d.history.length > 8
                  ? `<div style="margin-top:12px;display:flex;justify-content:center">
                      <button type="button" id="stHistoryToggleBtn" class="cm-btn cm-btn-outline cm-btn-sm">${
                        showAllOrderHistory ? 'Show Less' : `Show More (${d.history.length - 8} more)`
                      }</button>
                    </div>`
                  : ''
              }`
        }

        <details class="cm-st-sub-history" ${d.subscriptionHistory.length <= 4 ? 'open' : ''}>
          <summary>
            <span>Previous Subscriptions (${d.subscriptionHistory.length})</span>
            <span style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--cm-muted)">${iconHtml(ChevronDown, { size: 15 })}<span>Toggle</span></span>
          </summary>
          ${
            d.subscriptionHistory.length === 0
              ? `<div style="padding:0 16px 16px">${renderEmptyState('No previous subscriptions', 'Past or replaced subscription plans will appear here.')}</div>`
              : `<div class="cm-st-sub-grid">
                  ${visibleSubs
                    .map(
                      (s) => `<div class="cm-st-sub-item">
                        <div class="cm-visual-row">
                          <strong>${escHtml(s.plan.toUpperCase())}</strong>
                          <span class="cm-pill ${s.status === 'active' ? 'cm-pill-green' : 'cm-pill-muted'}">${escHtml(s.status)}</span>
                        </div>
                        <small style="color:var(--cm-muted)">${escHtml(s.period)}</small>
                      </div>`
                    )
                    .join('')}
                </div>
                ${
                  d.subscriptionHistory.length > 6
                    ? `<div style="padding:0 16px 16px;display:flex;justify-content:center">
                        <button type="button" id="stSubHistoryToggleBtn" class="cm-btn cm-btn-ghost cm-btn-sm">${
                          showAllSubHistory ? 'Show Less' : `Show All (${d.subscriptionHistory.length})`
                        }</button>
                      </div>`
                    : ''
                }`
          }
        </details>
      </section>`;
    return;
  }

  if (activeTab === 'profile') {
    const savedDiet = localStorage.getItem('cm_st_diet_pref') || 'veg';
    const savedNotify = localStorage.getItem('cm_st_notify') !== 'false';
    canvas.innerHTML = `
      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Student Account Details</h3>
          <div style="display:flex;flex-direction:column;gap:10px;font-size:14px">
            <div><span class="cm-eyebrow">Full Name</span><div style="font-weight:700">${escHtml(d.profile.name)}</div></div>
            <div><span class="cm-eyebrow">Campus Email</span><div style="font-weight:700">${escHtml(d.profile.email)}</div></div>
            <div><span class="cm-eyebrow">Student ID</span><div><code>${escHtml(d.profile.id)}</code></div></div>
            <div><span class="cm-eyebrow">Hostel / Zone</span><div style="font-weight:700">${escHtml(d.profile.campusZone || 'Ganga Block A')}</div></div>
          </div>
        </section>
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Dining &amp; Notification Preferences</h3>
          <label class="cm-field" for="stPrefDiet">
            <span>Dietary Preference</span>
            <select id="stPrefDiet" class="cm-select">
              <option value="veg" ${savedDiet === 'veg' ? 'selected' : ''}>Vegetarian</option>
              <option value="all" ${savedDiet === 'all' ? 'selected' : ''}>Both Veg &amp; Non-Veg</option>
            </select>
          </label>
          <label style="display:flex;align-items:center;gap:10px;margin:12px 0;font-weight:600;font-size:13.5px">
            <input id="stPrefNotify" type="checkbox" ${savedNotify ? 'checked' : ''} />
            <span>Remind me before the 8:00 PM IST skip/swap cutoff</span>
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
            <button type="button" id="stSavePrefsBtn" class="cm-btn cm-btn-primary cm-btn-sm">Save Preferences</button>
            <a class="cm-btn cm-btn-outline cm-btn-sm" href="/login/student">Password &amp; Recovery</a>
          </div>
        </section>
      </div>`;
  }
}

function esc(v: unknown): string {
  return escHtml(v);
}

document.getElementById('stLogoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/student';
});

document.addEventListener('change', async (e) => {
  const target = e.target as HTMLInputElement | HTMLSelectElement | null;
  if (!target) return;
  if (target.id === 'stOrderDate') {
    orderDate = target.value;
    return;
  }
  if (target.id === 'stOrderPickup') {
    void syncGlobalPickupPoint(target.value);
    return;
  }
  if (target.id === 'stOrderSlot') {
    orderSlotId = target.value;
    return;
  }
  if (target.id === 'stOrderAddon') {
    orderAddon = target.value as AddonId;
    return;
  }
  if (target.id === 'stPickupSelect') {
    void syncGlobalPickupPoint(target.value);
    return;
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-st-tab],[data-st-goto],#stSidebarPickupBtn,[data-st-copy-qr],[data-st-qr-order],#stRefreshQrBtn,[data-st-regen-qr],#stHistoryToggleBtn,#stSubHistoryToggleBtn,[data-st-topup],#stTopupCustomBtn,#stSavePrefsBtn,[data-st-skip],[data-st-unskip],[data-st-sub],[data-st-plan],[data-st-select-dish],[data-st-order-dish]'
  ) as HTMLElement | null;
  if (!el) return;
  if (el.id === 'stSavePrefsBtn') {
    const diet = (document.getElementById('stPrefDiet') as HTMLSelectElement | null)?.value || 'veg';
    const notify = (document.getElementById('stPrefNotify') as HTMLInputElement | null)?.checked ?? true;
    localStorage.setItem('cm_st_diet_pref', diet);
    localStorage.setItem('cm_st_notify', String(notify));
    toast('Preferences saved.');
    return;
  }
  if (el.id === 'stSidebarPickupBtn') {
    activeTab = 'menu';
    shell.closeDrawer();
    render();
    queueMicrotask(() => {
      document.getElementById('stOrderPickup')?.focus();
    });
    return;
  }
  if (el.dataset.stTab) {
    activeTab = el.dataset.stTab as StTab;
    render();
    return;
  }
  if (el.dataset.stGoto) {
    activeTab = el.dataset.stGoto as StTab;
    render();
    return;
  }
  if (el.id === 'stHistoryToggleBtn') {
    showAllOrderHistory = !showAllOrderHistory;
    render();
    return;
  }
  if (el.id === 'stSubHistoryToggleBtn') {
    showAllSubHistory = !showAllSubHistory;
    render();
    return;
  }
  if (el.dataset.stQrOrder) {
    (window as unknown as { __cmSelectedQrOrderId?: string }).__cmSelectedQrOrderId = el.dataset.stQrOrder;
    render();
    return;
  }
  if (el.id === 'stRefreshQrBtn') {
    await loadDashboard();
    toast('QR pass status refreshed.');
    return;
  }
  if (el.dataset.stRegenQr) {
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Regenerating…', async () => {
        await fetchJson(`/api/student/orders/${encodeURIComponent(el.dataset.stRegenQr!)}/regenerate-qr`, { method: 'POST' });
        toast('New one-time QR pass issued; previous pass revoked.');
        await loadDashboard();
      });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    return;
  }
  if (el.dataset.stCopyQr) {
    try {
      await navigator.clipboard.writeText(el.dataset.stCopyQr);
      toast('QR pass token copied to clipboard.');
    } catch {
      toast('Unable to copy automatically — select the token above.', 'info');
    }
    return;
  }

  const btn = el instanceof HTMLButtonElement ? el : null;
  try {
    await withButtonLoading(btn, 'Working…', async () => {
      if (el.id === 'stTopupCustomBtn') {
        const amt = Number((document.getElementById('stTopupCustomInput') as HTMLInputElement | null)?.value || 0);
        if (!Number.isFinite(amt) || amt <= 0 || amt > 10000) {
          toast('Enter a valid amount between ₹1 and ₹10,000.', 'error');
          return;
        }
        await fetchJson('/api/student/wallet/topup', { method: 'POST', body: JSON.stringify({ amount: amt }) });
        toast(`Demo wallet topped up by ₹${amt}.`);
        await loadDashboard();
      } else if (el.dataset.stOrderDish) {
        await fetchJson('/api/student/orders', {
          method: 'POST',
          body: JSON.stringify({
            dishId: el.dataset.stOrderDish,
            mealDate: orderDate,
            pickupPointId: orderPickupId,
            slotId: orderSlotId || undefined,
            addonType: orderAddon,
          }),
        });
        toast(`Meal scheduled for ${orderDate}.`);
        await loadDashboard();
      } else if (el.dataset.stSelectDish && data?.todayOrder) {
        await fetchJson('/api/student/meal-action', {
          method: 'POST',
          body: JSON.stringify({ orderId: data.todayOrder.orderId, action: 'select-dish', dishId: el.dataset.stSelectDish }),
        });
        toast('Updated tonight’s meal selection.');
        await loadDashboard();
      } else if (el.dataset.stTopup) {
        await fetchJson('/api/student/wallet/topup', { method: 'POST', body: JSON.stringify({ amount: Number(el.dataset.stTopup) }) });
        toast('Demo wallet topped up.');
        await loadDashboard();
      } else if (el.dataset.stSkip) {
        await fetchJson('/api/student/meal-action', { method: 'POST', body: JSON.stringify({ orderId: el.dataset.stSkip, action: 'skip' }) });
        toast('Meal skipped.');
        await loadDashboard();
      } else if (el.dataset.stUnskip) {
        await fetchJson('/api/student/meal-action', { method: 'POST', body: JSON.stringify({ orderId: el.dataset.stUnskip, action: 'undo-skip' }) });
        toast('Meal restored.');
        await loadDashboard();
      } else if (el.dataset.stSub) {
        if (el.dataset.stSub === 'cancel' && !window.confirm('Cancel your active Campus Meals subscription?')) {
          return;
        }
        await fetchJson('/api/student/subscription', { method: 'POST', body: JSON.stringify({ action: el.dataset.stSub }) });
        toast(`Subscription ${el.dataset.stSub}d.`);
        await loadDashboard();
      } else if (el.dataset.stPlan) {
        await fetchJson('/api/student/subscription', { method: 'POST', body: JSON.stringify({ action: 'activate', plan: el.dataset.stPlan }) });
        toast(`Activated ${el.dataset.stPlan} plan.`);
        await loadDashboard();
      }
    });
  } catch (err) {
    if ((err as Error).message !== 'Action already in progress.') {
      toast((err as Error).message, 'error');
    }
  }
});

void loadDashboard();

export {};
