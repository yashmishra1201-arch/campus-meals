import { escHtml, vegBadge } from './ui/a11y.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';

type StTab = 'dashboard' | 'menu' | 'subscriptions' | 'qr' | 'history';

interface StudentOrder {
  orderId: string;
  dishName: string;
  isVeg: boolean;
  mealDate: string;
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

let activeTab: StTab = 'dashboard';
let data: StudentDashboardData | null = null;
let orderDate = '';
let orderPickupId = '';
let orderSlotId = '';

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
    if (!orderPickupId && data.pickupPoints.length) {
      orderPickupId = data.todayOrder?.pickupPointId || data.pickupPoints[0].id;
    }
    if (!orderSlotId && data.mealSlots.length) {
      orderSlotId = data.mealSlots[0].id;
    }
    const badge = document.getElementById('stUserBadge');
    if (badge) badge.textContent = `${data.profile.name} · Student`;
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
  const plans = d.plans && d.plans.length ? d.plans : DEFAULT_PLANS;

  if (activeTab === 'dashboard') {
    const recentTx = (d.transactions || []).slice(0, 4);
    canvas.innerHTML = `
      <section class="cm-student-hero" aria-label="Student welcome">
        <div>
          <span class="cm-eyebrow">Campus Dining · ${escHtml(d.istClock?.timeStr || 'IST')} Asia/Kolkata</span>
          <h2 style="margin:2px 0 4px;font-size:22px">Welcome back, ${escHtml(d.profile.name)}</h2>
          <p style="margin:0;color:var(--cm-muted);font-size:13.5px">
            8:00 PM IST daily cutoff applies to all meal skips and dish changes.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Browse Campus Menu</button>
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-goto="qr">Open QR Pass</button>
        </div>
      </section>

      <div class="cm-grid-3">
        <div class="cm-card">
          <span class="cm-eyebrow">Campus Wallet (Simulated)</span>
          <h3 style="font-size:26px;margin:6px 0">₹${d.walletBalance}</h3>
          <p>Closed-loop demo meal credits</p>
          <div class="cm-wallet-inline">
            <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-topup="500">+ Top Up ₹500</button>
            <input id="stTopupCustomInput" class="cm-input" type="number" min="1" max="10000" placeholder="₹ Amount" aria-label="Custom top-up amount in INR" style="width:104px;padding:6px 10px" />
            <button type="button" id="stTopupCustomBtn" class="cm-btn cm-btn-ghost cm-btn-sm">Add</button>
          </div>
        </div>
        <div class="cm-card">
          <span class="cm-eyebrow">Active Subscription</span>
          <h3 style="margin:6px 0">${d.subscription ? `${escHtml(d.subscription.plan.toUpperCase())} (${escHtml(d.subscription.status)})` : 'No Active Plan'}</h3>
          <p>${
            d.subscription
              ? `<strong>${d.subscription.mealsRemaining}</strong>${d.subscription.mealsTotal ? `/${d.subscription.mealsTotal}` : ''} credits · ${escHtml(d.subscription.startDate || '')} → ${escHtml(d.subscription.endDate || '')}`
              : 'Activate a 3-day, 6-day, or monthly plan to schedule meals.'
          }</p>
          <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" style="margin-top:12px" data-st-goto="subscriptions">Manage Plan</button>
        </div>
        <div class="cm-card">
          <span class="cm-eyebrow">Next Scheduled Pickup</span>
          <h3 style="margin:6px 0">${escHtml(nextMeal?.pickupPointName || d.profile.campusZone || 'Not Scheduled')}</h3>
          <p>${escHtml(nextMeal ? `${nextMeal.mealDate} · ${nextMeal.slotLabel}` : d.mealSlots[0]?.label || 'Select a meal from Discovery')}</p>
        </div>
      </div>

      <section class="cm-card" aria-label="Today's scheduled meal">
        <div class="cm-visual-row">
          <div>
            <span class="cm-eyebrow">Today's Meal ${d.todayOrder ? `(${escHtml(d.todayOrder.mealDate)})` : ''}</span>
            <h3 style="margin:4px 0">${esc(d.todayOrder?.dishName || 'No meal scheduled for today')}</h3>
            <p style="margin:0;color:var(--cm-muted)">
              ${
                d.todayOrder
                  ? `Status: <strong>${escHtml(d.todayOrder.status)}</strong> · Pickup: ${escHtml(d.todayOrder.pickupPointName)} · ${escHtml(d.todayOrder.slotLabel)}`
                  : 'Go to Meal Discovery to schedule an upcoming meal.'
              }
            </p>
          </div>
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
            <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="qr">View QR Pass</button>
          </div>
        </div>
      </section>

      <section class="cm-card" aria-label="Upcoming scheduled meals">
        <h3 style="margin:0 0 12px">Upcoming Scheduled Meals (${d.upcomingOrders.length})</h3>
        ${
          d.upcomingOrders.length === 0
            ? renderEmptyState('No upcoming meals scheduled', 'Pick a published dish from Meal Discovery to schedule your next meal.')
            : `<div class="cm-table-wrap">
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
                          <td><span class="cm-pill ${o.status === 'skipped' ? 'cm-pill-muted' : 'cm-pill-green'}">${escHtml(o.status)}</span></td>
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
                ${d.menu
                  .map(
                    (m) => `<article class="cm-card">
                      <div style="display:flex;gap:12px;align-items:flex-start">
                        ${
                          m.imageUrl
                            ? `<img src="${escHtml(m.imageUrl)}" alt="${escHtml(m.name)}" style="width:76px;height:76px;border-radius:10px;object-fit:cover;flex:0 0 auto" loading="lazy" onerror="this.style.display='none'" />`
                            : ''
                        }
                        <div style="flex:1;min-width:0">
                          <div class="cm-visual-row">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                              ${vegBadge(m.isVeg, false)}
                              <strong>${escHtml(m.name)}</strong>
                            </div>
                            <strong>₹${m.priceInr}</strong>
                          </div>
                          <p style="margin:6px 0;font-size:13.5px;color:var(--cm-muted)">${escHtml(m.description || 'Freshly prepared campus meal.')}</p>
                          <div class="cm-visual-row" style="gap:8px;flex-wrap:wrap">
                            <small style="color:var(--cm-muted)">${escHtml(m.restaurantName)}</small>
                            <div style="display:flex;gap:6px;flex-wrap:wrap">
                              ${
                                d.todayOrder && d.todayOrder.status !== 'delivered' && d.todayOrder.status !== 'cancelled'
                                  ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-select-dish="${escHtml(m.id)}">Swap Tonight</button>`
                                  : ''
                              }
                              <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-order-dish="${escHtml(m.id)}">Schedule Meal</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>`
                  )
                  .join('')}
              </div>`
        }
      </section>`;
  } else if (activeTab === 'subscriptions') {
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Subscription plans">
        <h3 style="margin:0 0 6px">Manage Subscription</h3>
        <p style="margin:0 0 14px;color:var(--cm-muted)">
          Current Plan: <strong>${d.subscription ? `${escHtml(d.subscription.plan)} (${escHtml(d.subscription.status)})` : 'None'}</strong>
          ${d.subscription?.subscriptionId ? ` · ID: <code>${escHtml(d.subscription.subscriptionId)}</code> · ${escHtml(d.subscription.startDate || '')} to ${escHtml(d.subscription.endDate || '')}` : ''}
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px">
          ${d.subscription?.status === 'active' ? `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-st-sub="pause">Pause Subscription</button>` : ''}
          ${d.subscription?.status === 'paused' ? `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-sub="resume">Resume Subscription</button>` : ''}
          ${d.subscription && d.subscription.status !== 'cancelled' ? `<button type="button" class="cm-btn cm-btn-danger cm-btn-sm" data-st-sub="cancel">Cancel Subscription</button>` : ''}
        </div>
        <div class="cm-grid-3">
          ${plans
            .map(
              (p) => `<article class="cm-card">
                <span class="cm-pill cm-pill-orange">${p.meals} Meals</span>
                <h4 style="margin:10px 0 4px">${escHtml(p.name)}</h4>
                <p style="font-size:20px;font-weight:800;margin:4px 0;color:var(--cm-ink)">₹${p.priceInr} <small style="font-size:12.5px;font-weight:500;color:var(--cm-muted)">(₹${p.perMealInr}/meal)</small></p>
                <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" style="margin-top:10px" data-st-plan="${escHtml(p.id)}">Activate ${escHtml(p.id)}</button>
              </article>`
            )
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
    const o = d.todayOrder;
    const eligible = Boolean(o && o.status !== 'skipped' && o.status !== 'cancelled');
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Student meal QR pass">
        <h3 style="margin:0 0 12px">Student Meal QR Pass</h3>
        ${
          !o || !eligible
            ? renderEmptyState('No eligible QR pass for today', 'Today’s meal is skipped, cancelled, or not yet scheduled.', '<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-st-goto="menu">Browse Meal Discovery</button>')
            : `<div class="cm-qr-box">
                <span class="cm-pill ${o.status === 'delivered' ? 'cm-pill-green' : 'cm-pill-orange'}">
                  ${o.status === 'delivered' ? 'Verified & Handed Over' : 'Ready for Rider Scan'}
                </span>
                <h2 style="margin:10px 0 4px">${escHtml(o.dishName)}</h2>
                <div class="cm-qr-code">${escHtml(o.qrToken)}</div>
                <p style="margin:6px 0"><strong>Date:</strong> ${escHtml(o.mealDate)} · <strong>Slot:</strong> ${escHtml(o.slotLabel)} · <strong>Pickup:</strong> ${escHtml(o.pickupPointName)}</p>
                ${o.qrVerifiedAt ? `<p style="color:var(--cm-green);font-weight:600">Verified at ${new Date(o.qrVerifiedAt).toLocaleString()}</p>` : ''}
              </div>`
        }
      </section>`;
  } else {
    canvas.innerHTML = `
      <section class="cm-card" aria-label="Meal history">
        <h3 style="margin:0 0 12px">Meal History (${d.history.length})</h3>
        ${
          d.history.length === 0
            ? renderEmptyState('No meal history yet', 'Delivered, skipped, and cancelled meals will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Dish</th><th>Pickup Point</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.history
                      .map(
                        (h) => `<tr>
                          <td><code>${escHtml(h.orderId)}</code></td>
                          <td>${escHtml(h.mealDate)}</td>
                          <td>${escHtml(h.dishName)}</td>
                          <td>${escHtml(h.pickupPointName)}</td>
                          <td><span class="cm-pill ${h.status === 'delivered' ? 'cm-pill-green' : 'cm-pill-muted'}">${escHtml(h.status)}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
        <h4 style="margin:20px 0 8px">Previous Subscriptions</h4>
        ${
          d.subscriptionHistory.length === 0
            ? renderEmptyState('No previous subscriptions', 'Past or replaced subscription plans will appear here.')
            : `<ul style="margin:0;padding-left:18px">${d.subscriptionHistory.map((s) => `<li><strong>${escHtml(s.plan)}</strong> — ${escHtml(s.status)} (${escHtml(s.period)})</li>`).join('')}</ul>`
        }
      </section>`;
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
    orderPickupId = target.value;
    return;
  }
  if (target.id === 'stOrderSlot') {
    orderSlotId = target.value;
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
    '[data-st-tab],[data-st-goto],[data-st-topup],#stTopupCustomBtn,[data-st-skip],[data-st-unskip],[data-st-sub],[data-st-plan],[data-st-select-dish],[data-st-order-dish]'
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
