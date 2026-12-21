import { escHtml, vegBadge } from './ui/a11y.js';
import { renderQrMatrixSvg } from './ui/charts.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';

type StTab = 'dashboard' | 'menu' | 'subscriptions' | 'schedule' | 'qr' | 'history' | 'profile';

interface StudentOrder {
  orderId: string;
  dishName: string;
  isVeg: boolean;
  mealDate: string;
  slotId?: string;
  slotLabel: string;
  pickupPointId: string;
  pickupPointName: string;
  status: string;
  qrToken: string;
  qrVerifiedAt?: string;
}

interface StudentPlan {
  id: '3-day' | '6-day' | 'monthly';
  name: string;
  meals: number;
  priceInr: number;
  perMealInr: number;
}

interface StudentDashboardData {
  profile: { id: string; name: string; email: string; campusZone?: string };
  istClock?: { dateStr: string; timeStr: string };
  walletBalance: number;
  subscription: {
    subscriptionId?: string;
    plan: '3-day' | '6-day' | 'monthly';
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
  todayOrder: StudentOrder | null;
  upcomingOrders: StudentOrder[];
  history: StudentOrder[];
  menu: Array<{
    id: string;
    name: string;
    description: string;
    isVeg: boolean;
    priceInr: number;
    slotId?: string;
    restaurantName: string;
    imageUrl?: string;
    isLiveCampusMenu?: boolean;
  }>;
  hasLiveCampusMenu?: boolean;
  pickupPoints: Array<{ id: string; name: string; zone: string }>;
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string }>;
}

const DEFAULT_PLANS: StudentPlan[] = [
  { id: '3-day', name: '3-Day Trial Pass', meals: 3, priceInr: 369, perMealInr: 123 },
  { id: '6-day', name: '6-Day Week Pass', meals: 6, priceInr: 714, perMealInr: 119 },
  { id: 'monthly', name: 'Monthly Campus Pass', meals: 26, priceInr: 2990, perMealInr: 115 },
];

const PLAN_BENEFITS: Record<string, string[]> = {
  '3-day': ['3 scheduled hostel-gate dinners', 'Skip or swap before 8:00 PM IST', 'QR-verified 60s pickup pass'],
  '6-day': ['6 scheduled campus dinners', 'Priority hostel-gate batching', 'Full skip & dish swap flexibility'],
  monthly: ['26 scheduled meals (lowest ₹115/meal)', 'Pause or resume anytime', 'All hostel pickup gates included'],
};

let activeTab: StTab = 'dashboard';
let data: StudentDashboardData | null = null;
let orderDate = '';
let orderPickupId = '';
let orderSlotId = '';
let menuDietFilter: 'all' | 'veg' | 'nonveg' = 'all';
let menuSlotFilter = 'all';
let menuMaxPrice = 'all';
let menuSearch = '';
let historySearch = '';
let historyStatusFilter = 'all';

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('stToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-st-tab]',
  tabAttribute: 'data-st-tab',
  portalLabel: 'Student Portal',
  onSelectTab: (next) => {
    activeTab = next as StTab;
    render();
  },
});

function mealImageFor(dishName: string, imageUrl?: string): string {
  if (imageUrl) return imageUrl;
  const lower = dishName.toLowerCase();
  if (lower.includes('paneer')) return '/assets/meal-paneer.jpg';
  if (lower.includes('roll') || lower.includes('chicken')) return '/assets/meal-roll.jpg';
  if (lower.includes('khichdi')) return '/assets/kitchen-batch.jpg';
  return '/assets/hero-meal.jpg';
}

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
    if (!orderPickupId && data.pickupPoints.length) {
      orderPickupId = data.todayOrder?.pickupPointId || data.pickupPoints[0].id;
    }
    if (!orderSlotId && data.mealSlots.length) {
      orderSlotId = data.mealSlots[0].id;
    }
    const badge = document.getElementById('stUserBadge');
    if (badge) badge.textContent = `${data.profile.name} · Student`;
    shell.setUserProfile(data.profile.name, data.profile.campusZone || 'Student');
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
  if (!canvas || !data) return;

  shell.setActiveTab(activeTab);
  if (activeTab !== lastAnimatedTab) {
    lastAnimatedTab = activeTab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }

  const d = data;
  const nextMeal = d.todayOrder || d.upcomingOrders[0] || null;
  const plans = d.plans && d.plans.length ? d.plans : DEFAULT_PLANS;
  const cutoffLabel = d.mealSlots[0]?.cutoffTime || '20:00';

  if (activeTab === 'dashboard') {
    const recentTx = (d.transactions || []).slice(0, 5);
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <span class="cm-eyebrow">Campus Dining · ${escHtml(d.istClock?.timeStr || 'IST')} Asia/Kolkata</span>
          <h1>Welcome back, ${escHtml(d.profile.name)}</h1>
          <p>Daily skip &amp; swap cutoff is ${escHtml(cutoffLabel)} IST. Collect hot batched meals at your hostel gate.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Explore Menu</button>
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-goto="qr">Open QR Pass</button>
        </div>
      </div>

      <div class="cm-kpi-grid">
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Active Subscription</span>
          <div class="cm-kpi-value">${d.subscription ? escHtml(d.subscription.plan.toUpperCase()) : 'None'}</div>
          <span class="cm-kpi-sub">${d.subscription ? `Status: ${escHtml(d.subscription.status)}` : 'Choose a meal plan'}</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Meal Credits Left</span>
          <div class="cm-kpi-value">${d.subscription ? d.subscription.mealsRemaining : 0}</div>
          <span class="cm-kpi-sub">${d.subscription?.mealsTotal ? `of ${d.subscription.mealsTotal} plan meals` : 'Activate a plan to earn credits'}</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Campus Wallet</span>
          <div class="cm-kpi-value">₹${d.walletBalance}</div>
          <span class="cm-kpi-sub">Simulated meal credits</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Scheduled Upcoming</span>
          <div class="cm-kpi-value">${(d.todayOrder ? 1 : 0) + d.upcomingOrders.length}</div>
          <span class="cm-kpi-sub">${nextMeal ? `Next: ${escHtml(nextMeal.mealDate)}` : 'No meal scheduled'}</span>
        </div>
      </div>

      <section class="cm-card" aria-label="Today at a Glance">
        <div class="cm-visual-row" style="margin-bottom:14px">
          <div>
            <span class="cm-eyebrow">Today at a Glance</span>
            <h2 style="margin:2px 0 0;font-size:19px">${nextMeal ? escHtml(nextMeal.dishName) : 'No Meal Scheduled Yet'}</h2>
          </div>
          ${nextMeal ? `<span class="cm-pill ${nextMeal.status === 'delivered' ? 'cm-pill-green' : nextMeal.status === 'skipped' ? 'cm-pill-muted' : 'cm-pill-orange'}">${escHtml(nextMeal.status)}</span>` : ''}
        </div>
        ${
          nextMeal
            ? `<div class="cm-grid-3">
                <div>
                  <span class="cm-kpi-label">Meal Date &amp; Window</span>
                  <p style="margin:4px 0 0;font-weight:700">${escHtml(nextMeal.mealDate)} · ${escHtml(nextMeal.slotLabel)}</p>
                </div>
                <div>
                  <span class="cm-kpi-label">Pickup Stop</span>
                  <p style="margin:4px 0 0;font-weight:700">${escHtml(nextMeal.pickupPointName)}</p>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
                  <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="qr">Show QR Pass</button>
                  <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-goto="schedule">Skip / Swap</button>
                </div>
              </div>`
            : renderEmptyState('Schedule your next meal', 'Browse the Campus Menu to book tonight’s or upcoming hostel-gate meals.', '<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Explore Menu</button>')
        }
      </section>

      <div class="cm-grid-2">
        <section class="cm-card">
          <div class="cm-visual-row" style="margin-bottom:12px">
            <h3 style="margin:0">Upcoming Meal Schedule</h3>
            <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" data-st-goto="schedule">Manage All</button>
          </div>
          ${
            d.upcomingOrders.length === 0 && !d.todayOrder
              ? renderEmptyState('No upcoming meals', 'Schedule a dish from Explore Menu.')
              : `<div style="display:flex;flex-direction:column;gap:8px">
                  ${[...(d.todayOrder ? [d.todayOrder] : []), ...d.upcomingOrders]
                    .slice(0, 4)
                    .map(
                      (o) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--cm-border);border-radius:12px">
                        <div>
                          <strong>${escHtml(o.dishName)}</strong>
                          <div style="font-size:12px;color:var(--cm-muted)">${escHtml(o.mealDate)} · ${escHtml(o.pickupPointName)}</div>
                        </div>
                        <span class="cm-pill ${o.status === 'skipped' ? 'cm-pill-muted' : 'cm-pill-orange'}">${escHtml(o.status)}</span>
                      </div>`
                    )
                    .join('')}
                </div>`
          }
        </section>

        <section class="cm-card">
          <div class="cm-visual-row" style="margin-bottom:12px">
            <h3 style="margin:0">Recent Wallet &amp; Credit Activity</h3>
            <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" data-st-goto="subscriptions">Wallet</button>
          </div>
          ${
            recentTx.length === 0
              ? renderEmptyState('No activity yet', 'Plan activations, meal bookings, and top-ups appear here.')
              : `<div style="display:flex;flex-direction:column;gap:8px">
                  ${recentTx
                    .map(
                      (tx) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--cm-border);border-radius:12px">
                        <div>
                          <strong style="font-size:13px">${escHtml(tx.note || tx.type)}</strong>
                          <div style="font-size:11.5px;color:var(--cm-muted)">${escHtml(new Date(tx.timestamp).toLocaleString())}</div>
                        </div>
                        <strong style="color:${tx.amountInr >= 0 ? 'var(--cm-green)' : 'var(--cm-ink)'}">₹${tx.amountInr}</strong>
                      </div>`
                    )
                    .join('')}
                </div>`
          }
        </section>
      </div>`;
    return;
  }

  if (activeTab === 'menu') {
    const filteredMenu = d.menu.filter((m) => {
      if (menuDietFilter === 'veg' && !m.isVeg) return false;
      if (menuDietFilter === 'nonveg' && m.isVeg) return false;
      if (menuSlotFilter !== 'all' && m.slotId && m.slotId !== menuSlotFilter) return false;
      if (menuMaxPrice !== 'all' && m.priceInr > Number(menuMaxPrice)) return false;
      if (menuSearch && !`${m.name} ${m.description} ${m.restaurantName}`.toLowerCase().includes(menuSearch.toLowerCase())) {
        return false;
      }
      return true;
    });

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Explore Campus Menu</h1>
          <p>Fresh partner-kitchen dishes available for consolidated hostel-gate delivery.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-order-toolbar">
          <label class="cm-field" style="margin:0" for="stOrderDate">
            <span>Meal Date</span>
            <input id="stOrderDate" class="cm-input" type="date" value="${escHtml(orderDate)}" />
          </label>
          <label class="cm-field" style="margin:0" for="stOrderPickup">
            <span>Hostel Pickup Gate</span>
            <select id="stOrderPickup" class="cm-select">
              ${d.pickupPoints.map((pp) => `<option value="${escHtml(pp.id)}" ${pp.id === orderPickupId ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.zone)})</option>`).join('')}
            </select>
          </label>
          <label class="cm-field" style="margin:0" for="stOrderSlot">
            <span>Delivery Slot</span>
            <select id="stOrderSlot" class="cm-select">
              ${d.mealSlots.map((ms) => `<option value="${escHtml(ms.id)}" ${ms.id === orderSlotId ? 'selected' : ''}>${escHtml(ms.label)} · ${escHtml(ms.deliveryWindow)}</option>`).join('')}
            </select>
          </label>
        </div>

        <div class="cm-filter-bar">
          <input id="stMenuSearch" class="cm-input" type="search" placeholder="Search dishes or kitchens..." value="${escHtml(menuSearch)}" style="max-width:260px" />
          <div class="cm-chip-row">
            <button type="button" class="cm-chip ${menuDietFilter === 'all' ? 'active' : ''}" data-st-diet="all">All</button>
            <button type="button" class="cm-chip ${menuDietFilter === 'veg' ? 'active' : ''}" data-st-diet="veg">Pure Veg</button>
            <button type="button" class="cm-chip ${menuDietFilter === 'nonveg' ? 'active' : ''}" data-st-diet="nonveg">Non-Veg</button>
          </div>
          <select id="stMenuSlotFilter" class="cm-select" style="width:auto">
            <option value="all" ${menuSlotFilter === 'all' ? 'selected' : ''}>All Meal Windows</option>
            ${d.mealSlots.map((ms) => `<option value="${escHtml(ms.id)}" ${menuSlotFilter === ms.id ? 'selected' : ''}>${escHtml(ms.label)}</option>`).join('')}
          </select>
          <select id="stMenuPriceFilter" class="cm-select" style="width:auto">
            <option value="all" ${menuMaxPrice === 'all' ? 'selected' : ''}>Any Price</option>
            <option value="125" ${menuMaxPrice === '125' ? 'selected' : ''}>Under ₹125</option>
            <option value="140" ${menuMaxPrice === '140' ? 'selected' : ''}>Under ₹140</option>
            <option value="160" ${menuMaxPrice === '160' ? 'selected' : ''}>Under ₹160</option>
          </select>
        </div>

        ${
          filteredMenu.length === 0
            ? renderEmptyState('No matching dishes', 'Try clearing your dietary or price filters.')
            : `<div class="cm-grid-3">
                ${filteredMenu
                  .map(
                    (m) => `<article class="cm-meal-card">
                      <img src="${escHtml(mealImageFor(m.name, m.imageUrl))}" alt="${escHtml(m.name)}" loading="lazy" />
                      <div class="cm-meal-card-body">
                        <div class="cm-visual-row">
                          ${vegBadge(m.isVeg)}
                          <strong>₹${m.priceInr}</strong>
                        </div>
                        <h3 style="margin:2px 0 0;font-size:16.5px">${escHtml(m.name)}</h3>
                        <p style="margin:0;font-size:13px;color:var(--cm-muted);flex:1">${escHtml(m.description)}</p>
                        <small style="color:var(--cm-muted)">${escHtml(m.restaurantName)}</small>
                        <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">
                          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" style="flex:1" data-st-order-dish="${escHtml(m.id)}">Schedule Meal</button>
                          ${d.todayOrder ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-select-dish="${escHtml(m.id)}">Swap Today</button>` : ''}
                        </div>
                      </div>
                    </article>`
                  )
                  .join('')}
              </div>`
        }
      </section>`;
    return;
  }

  if (activeTab === 'subscriptions') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Subscription Plans &amp; Wallet</h1>
          <p>Manage your active meal pass, credits, renewal period, and campus wallet balance.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-visual-row" style="margin-bottom:14px">
          <div>
            <span class="cm-eyebrow">My Subscription</span>
            <h2 style="margin:2px 0 0">${d.subscription ? `${escHtml(d.subscription.plan.toUpperCase())} Plan` : 'No Active Subscription'}</h2>
          </div>
          ${d.subscription ? `<span class="cm-pill ${d.subscription.status === 'active' ? 'cm-pill-green' : 'cm-pill-amber'}">${escHtml(d.subscription.status)}</span>` : ''}
        </div>
        ${
          d.subscription
            ? `<div class="cm-grid-3" style="margin-bottom:14px">
                <div><span class="cm-kpi-label">Remaining Credits</span><p style="margin:4px 0 0;font-weight:800;font-size:20px">${d.subscription.mealsRemaining}${d.subscription.mealsTotal ? ` / ${d.subscription.mealsTotal}` : ''}</p></div>
                <div><span class="cm-kpi-label">Validity Window</span><p style="margin:4px 0 0;font-weight:700">${escHtml(d.subscription.startDate || '—')} → ${escHtml(d.subscription.endDate || '—')}</p></div>
                <div><span class="cm-kpi-label">Plan Value</span><p style="margin:4px 0 0;font-weight:700">₹${d.subscription.priceInr}</p></div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                ${d.subscription.status === 'active' ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-sub="pause">Pause Plan</button>` : ''}
                ${d.subscription.status === 'paused' ? `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-sub="resume">Resume Plan</button>` : ''}
                ${d.subscription.status !== 'cancelled' ? `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-sub="cancel">Cancel Plan</button>` : ''}
              </div>`
            : `<p style="color:var(--cm-muted);margin:0">Select any plan below to activate credits immediately.</p>`
        }
      </section>

      <div class="cm-grid-3">
        ${plans
          .map((p) => {
            const isCurrent = d.subscription?.plan === p.id && d.subscription?.status !== 'cancelled';
            const benefits = PLAN_BENEFITS[p.id] || [];
            return `<article class="cm-card" style="${isCurrent ? 'border:1.5px solid var(--cm-orange)' : ''}">
              <div class="cm-visual-row">
                <span class="cm-pill cm-pill-orange">${p.meals} Meals</span>
                ${isCurrent ? '<span class="cm-pill cm-pill-green">Active Plan</span>' : ''}
              </div>
              <h3 style="margin:12px 0 4px">${escHtml(p.name)}</h3>
              <p style="font-size:24px;font-weight:800;margin:4px 0">₹${p.priceInr} <small style="font-size:13px;font-weight:600;color:var(--cm-muted)">(₹${p.perMealInr}/meal)</small></p>
              <ul style="margin:12px 0 16px;padding-left:18px;font-size:13px;color:var(--cm-muted);display:flex;flex-direction:column;gap:6px">
                ${benefits.map((b) => `<li>${escHtml(b)}</li>`).join('')}
              </ul>
              <button type="button" class="cm-btn ${isCurrent ? 'cm-btn-outline' : 'cm-btn-primary'} cm-btn-sm" style="width:100%" data-st-plan="${escHtml(p.id)}">
                ${isCurrent ? 'Renew / Re-activate' : `Activate ${escHtml(p.name)}`}
              </button>
            </article>`;
          })
          .join('')}
      </div>

      <section class="cm-card">
        <div class="cm-visual-row" style="flex-wrap:wrap;gap:12px">
          <div>
            <span class="cm-eyebrow">Campus Wallet</span>
            <h3 style="margin:2px 0 0">Balance: ₹${d.walletBalance}</h3>
          </div>
          <div class="cm-wallet-inline" style="margin:0">
            <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-topup="500">+ ₹500</button>
            <input id="stTopupCustomInput" class="cm-input" type="number" min="1" max="10000" placeholder="₹ Amount" style="width:110px;padding:6px 10px" />
            <button type="button" id="stTopupCustomBtn" class="cm-btn cm-btn-primary cm-btn-sm">Add Credits</button>
          </div>
        </div>
      </section>`;
    return;
  }

  if (activeTab === 'schedule') {
    const scheduled = [...(d.todayOrder ? [d.todayOrder] : []), ...d.upcomingOrders];
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Skip / Swap Meals</h1>
          <p>Cutoff is enforced at <strong>${escHtml(cutoffLabel)} IST</strong>. Skipped meal credits remain in your subscription.</p>
        </div>
        <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">+ Schedule New Meal</button>
      </div>

      <section class="cm-card">
        <div class="cm-visual-row" style="margin-bottom:14px">
          <strong>Scheduled Meals (${scheduled.length})</strong>
          <span class="cm-pill cm-pill-blue">Remaining Credits: ${d.subscription?.mealsRemaining ?? 0}</span>
        </div>
        ${
          scheduled.length === 0
            ? renderEmptyState('No meals scheduled', 'Explore the campus menu to schedule your upcoming meals.', '<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Explore Menu</button>')
            : `<div style="display:flex;flex-direction:column;gap:12px">
                ${scheduled
                  .map(
                    (o) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 16px;border:1px solid var(--cm-border);border-radius:14px">
                      <div>
                        <div style="display:flex;align-items:center;gap:8px">
                          ${vegBadge(o.isVeg, false)}
                          <strong>${escHtml(o.dishName)}</strong>
                          <span class="cm-pill ${o.status === 'skipped' ? 'cm-pill-muted' : o.status === 'delivered' ? 'cm-pill-green' : 'cm-pill-orange'}">${escHtml(o.status)}</span>
                        </div>
                        <div style="font-size:12.5px;color:var(--cm-muted);margin-top:4px">${escHtml(o.mealDate)} · ${escHtml(o.slotLabel)} · ${escHtml(o.pickupPointName)}</div>
                      </div>
                      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                        ${
                          o.status === 'skipped'
                            ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-unskip="${escHtml(o.orderId)}">Undo Skip</button>`
                            : o.status !== 'delivered'
                              ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-goto="menu">Swap Dish</button>
                                 <button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-skip="${escHtml(o.orderId)}">Skip Before ${escHtml(cutoffLabel)}</button>`
                              : ''
                        }
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>`;
    return;
  }

  if (activeTab === 'qr') {
    const passOrder = d.todayOrder || d.upcomingOrders[0] || null;
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Digital QR Meal Pass</h1>
          <p>Show this verified QR pass to your Campus Meals rider at the hostel pickup gate.</p>
        </div>
      </div>

      ${
        !passOrder
          ? renderEmptyState('No active QR meal pass', 'Schedule a meal first to generate a backend-verified QR handover pass.', '<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Schedule Meal</button>')
          : `<section class="cm-qr-pass-card">
              <div>
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
                  <span class="cm-pill ${passOrder.status === 'delivered' ? 'cm-pill-green' : 'cm-pill-orange'}">${passOrder.status === 'delivered' ? 'Redeemed' : 'Valid for Handover'}</span>
                  <span class="cm-pill cm-pill-muted">Order ${escHtml(passOrder.orderId)}</span>
                </div>
                <h2 style="margin:0 0 6px;font-size:22px">${escHtml(passOrder.dishName)}</h2>
                <p style="margin:0 0 14px;color:var(--cm-muted)">Prepared for <strong>${escHtml(d.profile.name)}</strong></p>
                <div class="cm-grid-2" style="gap:10px">
                  <div><span class="cm-kpi-label">Meal Date</span><p style="margin:2px 0 0;font-weight:700">${escHtml(passOrder.mealDate)}</p></div>
                  <div><span class="cm-kpi-label">Delivery Slot</span><p style="margin:2px 0 0;font-weight:700">${escHtml(passOrder.slotLabel)}</p></div>
                  <div><span class="cm-kpi-label">Assigned Pickup Gate</span><p style="margin:2px 0 0;font-weight:700">${escHtml(passOrder.pickupPointName)}</p></div>
                  <div><span class="cm-kpi-label">Expiry</span><p style="margin:2px 0 0;font-weight:700">End of ${escHtml(passOrder.mealDate)} batch</p></div>
                </div>
                ${
                  passOrder.status !== 'delivered'
                    ? `<div style="margin-top:16px">
                        <label class="cm-field" for="stPickupSelect" style="max-width:300px;margin:0">
                          <span>Change Pickup Stop (before ${escHtml(cutoffLabel)} IST)</span>
                          <select id="stPickupSelect" class="cm-select">
                            ${d.pickupPoints.map((pp) => `<option value="${escHtml(pp.id)}" ${pp.id === passOrder.pickupPointId ? 'selected' : ''}>${escHtml(pp.name)}</option>`).join('')}
                          </select>
                        </label>
                      </div>`
                    : `<p style="margin-top:12px;color:var(--cm-green);font-weight:700">Verified at ${escHtml(passOrder.qrVerifiedAt || 'pickup')}</p>`
                }
              </div>

              <div class="cm-qr-matrix-box">
                ${renderQrMatrixSvg(passOrder.qrToken, 165)}
                <div class="cm-qr-code">${escHtml(passOrder.qrToken)}</div>
                <div style="font-size:11.5px;color:var(--cm-muted)">Single-use cryptographic handover token</div>
              </div>
            </section>`
      }`;
    return;
  }

  if (activeTab === 'history') {
    const filteredHistory = d.history.filter((h) => {
      if (historyStatusFilter !== 'all' && h.status !== historyStatusFilter) return false;
      if (historySearch && !`${h.orderId} ${h.dishName} ${h.pickupPointName}`.toLowerCase().includes(historySearch.toLowerCase())) {
        return false;
      }
      return true;
    });

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Order &amp; Pickup History</h1>
          <p>Review past campus meals, QR verification timestamps, and subscription history.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-filter-bar">
          <input id="stHistorySearch" class="cm-input" type="search" placeholder="Search order ID, dish, or gate..." value="${escHtml(historySearch)}" style="max-width:280px" />
          <select id="stHistoryStatus" class="cm-select" style="width:auto">
            <option value="all" ${historyStatusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="delivered" ${historyStatusFilter === 'delivered' ? 'selected' : ''}>Delivered</option>
            <option value="skipped" ${historyStatusFilter === 'skipped' ? 'selected' : ''}>Skipped</option>
            <option value="cancelled" ${historyStatusFilter === 'cancelled' ? 'selected' : ''}>Cancelled</option>
          </select>
        </div>

        ${
          filteredHistory.length === 0
            ? renderEmptyState('No matching meal history', 'Completed, skipped, and cancelled meals will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order ID</th><th>Date</th><th>Dish</th><th>Pickup Gate</th><th>QR Verification</th><th>Status</th></tr></thead>
                  <tbody>
                    ${filteredHistory
                      .map(
                        (h) => `<tr>
                          <td><code>${escHtml(h.orderId)}</code></td>
                          <td>${escHtml(h.mealDate)}</td>
                          <td>${escHtml(h.dishName)}</td>
                          <td>${escHtml(h.pickupPointName)}</td>
                          <td>${h.qrVerifiedAt ? escHtml(new Date(h.qrVerifiedAt).toLocaleString()) : '—'}</td>
                          <td><span class="cm-pill ${h.status === 'delivered' ? 'cm-pill-green' : 'cm-pill-muted'}">${escHtml(h.status)}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }

        <h3 style="margin:22px 0 10px">Previous Subscriptions</h3>
        ${
          d.subscriptionHistory.length === 0
            ? renderEmptyState('No previous subscriptions', 'Past or replaced subscription plans will appear here.')
            : `<ul style="margin:0;padding-left:18px">${d.subscriptionHistory.map((s) => `<li><strong>${escHtml(s.plan)}</strong> — ${escHtml(s.status)} (${escHtml(s.period)})</li>`).join('')}</ul>`
        }
      </section>`;
    return;
  }

  // Profile & Settings
  const savedDiet = localStorage.getItem('cm_st_diet_pref') || 'veg';
  const savedNotify = localStorage.getItem('cm_st_notify') !== 'false';
  canvas.innerHTML = `
    <div class="cm-page-head">
      <div>
        <h1>Student Profile &amp; Settings</h1>
        <p>Manage your campus profile, pickup preferences, notifications, and account security.</p>
      </div>
    </div>

    <div class="cm-grid-2">
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Account Details</h3>
        <div style="display:flex;flex-direction:column;gap:10px;font-size:14px">
          <div><span class="cm-kpi-label">Full Name</span><div style="font-weight:700">${escHtml(d.profile.name)}</div></div>
          <div><span class="cm-kpi-label">Campus Email</span><div style="font-weight:700">${escHtml(d.profile.email)}</div></div>
          <div><span class="cm-kpi-label">Student ID</span><div><code>${escHtml(d.profile.id)}</code></div></div>
          <div><span class="cm-kpi-label">Hostel / Zone</span><div style="font-weight:700">${escHtml(d.profile.campusZone || 'Ganga Block A')}</div></div>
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

document.getElementById('stLogoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/student';
});

document.addEventListener('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (!target) return;
  if (target.id === 'stMenuSearch') {
    menuSearch = target.value;
    render();
  } else if (target.id === 'stHistorySearch') {
    historySearch = target.value;
    render();
  }
});

document.addEventListener('change', async (e) => {
  const target = e.target as HTMLInputElement | HTMLSelectElement | null;
  if (!target) return;
  if (target.id === 'stOrderDate') {
    orderDate = target.value;
    return;
  }
  if (target.id === 'stOrderPickup') {
    orderPickupId = target.value;
    return;
  }
  if (target.id === 'stOrderSlot') {
    orderSlotId = target.value;
    return;
  }
  if (target.id === 'stMenuSlotFilter') {
    menuSlotFilter = target.value;
    render();
    return;
  }
  if (target.id === 'stMenuPriceFilter') {
    menuMaxPrice = target.value;
    render();
    return;
  }
  if (target.id === 'stHistoryStatus') {
    historyStatusFilter = target.value;
    render();
    return;
  }
  if (target.id === 'stPickupSelect' && data?.todayOrder) {
    try {
      await fetchJson('/api/student/meal-action', {
        method: 'POST',
        body: JSON.stringify({ orderId: data.todayOrder.orderId, action: 'change-pickup', pickupPointId: target.value }),
      });
      toast('Pickup point updated.');
      await loadDashboard();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-st-tab],[data-st-goto],[data-st-diet],[data-st-topup],#stTopupCustomBtn,#stSavePrefsBtn,[data-st-skip],[data-st-unskip],[data-st-sub],[data-st-plan],[data-st-select-dish],[data-st-order-dish]'
  ) as HTMLElement | null;
  if (!el) return;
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
  if (el.dataset.stDiet) {
    menuDietFilter = el.dataset.stDiet as 'all' | 'veg' | 'nonveg';
    render();
    return;
  }
  if (el.id === 'stSavePrefsBtn') {
    const diet = (document.getElementById('stPrefDiet') as HTMLSelectElement | null)?.value || 'veg';
    const notify = (document.getElementById('stPrefNotify') as HTMLInputElement | null)?.checked ?? true;
    localStorage.setItem('cm_st_diet_pref', diet);
    localStorage.setItem('cm_st_notify', String(notify));
    toast('Preferences saved.');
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
