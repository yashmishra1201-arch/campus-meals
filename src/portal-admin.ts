import { escHtml } from './ui/a11y.js';
import { renderBarChart, renderDonutChart } from './ui/charts.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';
import { initSwiggyMcpCentre, refreshMcpCentreData, renderSwiggyMcpCentre } from './mcp-centre.js';

type AdTab = 'overview' | 'orders' | 'batches' | 'pickups' | 'directory' | 'analytics' | 'mcp';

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
    pickupPointName: string;
    status: string;
    amountInr: number;
  }>;
  pickupPoints: Array<{ id: string; name: string; zone: string; active: boolean; batchCode: string }>;
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string; active: boolean }>;
  inquiries: Array<{ id: string; name: string; email: string; role: string; message: string; createdAt: string }>;
}

let activeTab: AdTab = 'overview';
let data: AdminOverviewData | null = null;
let orderSearch = '';
let orderStatusFilter = 'all';
let orderDateFilter = '';
let orderPage = 1;
const ORDERS_PER_PAGE = 12;
let dirRoleFilter = 'all';
let dirSearch = '';

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('adToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-ad-tab]',
  tabAttribute: 'data-ad-tab',
  portalLabel: 'Operations Admin',
  onSelectTab: (next) => {
    activeTab = next as AdTab;
    if (activeTab === 'mcp') void refreshMcpCentreData();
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
    shell.setUserProfile(data.admin.name, 'Operations Admin');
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
  if (!canvas) return;

  shell.setActiveTab(activeTab);
  if (activeTab !== lastAnimatedTab) {
    lastAnimatedTab = activeTab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }

  if (activeTab === 'mcp') {
    renderSwiggyMcpCentre();
    return;
  }

  if (!data) return;
  const d = data;
  const students = d.users.filter((u) => u.role === 'student' && u.status === 'active');
  const activeSubs = d.subscriptions.filter((s) => s.status === 'active');
  const restaurants = d.users.filter((u) => u.role === 'restaurant' && u.status === 'active');
  const riders = d.users.filter((u) => u.role === 'rider' && u.status === 'active');
  const batches = d.batches || [];
  const pendingBatches = batches.filter((b) => b.status !== 'completed');
  const summary = d.demandSummary;

  if (activeTab === 'overview') {
    const dishBars = (summary?.byRestaurantAndDish || []).map((x) => ({
      label: x.dishName,
      value: x.count,
      color: '#FC8019',
      hint: x.restaurantId,
    }));
    const gateBars = Object.entries(summary?.byPickupPoint || {}).map(([label, value]) => ({
      label,
      value,
      color: '#3478C9',
    }));

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <span class="cm-eyebrow">Campus Control · ${escHtml(d.istClock?.timeStr || 'IST')} Asia/Kolkata</span>
          <h1>Campus Operations Command Center</h1>
          <p>Real-time visibility across student subscriptions, kitchen prep manifests, rider batches, and QR handovers.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" id="adLockDemandBtn" class="cm-btn cm-btn-primary cm-btn-sm">Lock 8 PM Demand</button>
          <button type="button" id="adRefreshBtn" class="cm-btn cm-btn-outline cm-btn-sm">Refresh</button>
        </div>
      </div>

      <div class="cm-kpi-grid">
        <div class="cm-kpi-card"><span class="cm-kpi-label">Active Students</span><div class="cm-kpi-value">${students.length}</div><span class="cm-kpi-sub">${activeSubs.length} active subscriptions</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Today's Expected Meals</span><div class="cm-kpi-value">${summary?.totalConfirmed ?? 0}</div><span class="cm-kpi-sub">${summary?.lockedCount ?? 0} locked at cutoff</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Meals Prepared / Delivered</span><div class="cm-kpi-value">${(d.kitchenStats?.ready ?? 0) + (d.kitchenStats?.delivered ?? 0)}</div><span class="cm-kpi-sub">${d.kitchenStats?.delivered ?? 0} QR handovers complete</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Ecosystem Partners</span><div class="cm-kpi-value">${restaurants.length} / ${riders.length}</div><span class="cm-kpi-sub">${pendingBatches.length} pending batch(es)</span></div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Consolidated Kitchen Demand</h3>
          ${renderBarChart(dishBars, 'No confirmed orders in today’s batch yet.')}
        </section>
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Hostel Pickup Gate Distribution</h3>
          ${renderBarChart(gateBars, 'No pickup gate distribution yet.')}
        </section>
      </div>

      <section class="cm-card">
        <div class="cm-visual-row" style="margin-bottom:10px">
          <h3 style="margin:0">Recent Support &amp; Partner Inquiries (${d.inquiries.length})</h3>
        </div>
        ${
          d.inquiries.length === 0
            ? renderEmptyState('No inquiries yet', 'Messages submitted on the Contact & Support page appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>From</th><th>Type</th><th>Message</th><th>Received</th></tr></thead>
                  <tbody>
                    ${d.inquiries
                      .slice(0, 6)
                      .map(
                        (inq) => `<tr>
                          <td><strong>${escHtml(inq.name)}</strong><div style="font-size:12px;color:var(--cm-muted)">${escHtml(inq.email)}</div></td>
                          <td><span class="cm-pill cm-pill-blue">${escHtml(inq.role)}</span></td>
                          <td>${escHtml(inq.message)}</td>
                          <td>${escHtml(new Date(inq.createdAt).toLocaleString())}</td>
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

  if (activeTab === 'orders') {
    const filtered = d.orders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (orderDateFilter && o.mealDate !== orderDateFilter) return false;
      if (orderSearch && !`${o.orderId} ${o.studentName} ${o.dishName} ${o.pickupPointName}`.toLowerCase().includes(orderSearch.toLowerCase())) {
        return false;
      }
      return true;
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / ORDERS_PER_PAGE));
    if (orderPage > totalPages) orderPage = totalPages;
    const pageRows = filtered.slice((orderPage - 1) * ORDERS_PER_PAGE, orderPage * ORDERS_PER_PAGE);

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Order &amp; Meal Lifecycle Monitoring</h1>
          <p>Track every order from subscription allocation through cutoff lock, kitchen prep, and QR verification.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-filter-bar">
          <input id="adOrderSearch" class="cm-input" type="search" placeholder="Search order, student, dish, or gate..." value="${escHtml(orderSearch)}" style="max-width:260px" />
          <input id="adOrderDateFilter" class="cm-input" type="date" value="${escHtml(orderDateFilter)}" style="width:auto" />
          <select id="adOrderStatusFilter" class="cm-select" style="width:auto">
            <option value="all" ${orderStatusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="confirmed" ${orderStatusFilter === 'confirmed' ? 'selected' : ''}>Confirmed</option>
            <option value="preparing" ${orderStatusFilter === 'preparing' ? 'selected' : ''}>Preparing</option>
            <option value="packed" ${orderStatusFilter === 'packed' ? 'selected' : ''}>Packed</option>
            <option value="ready_for_dispatch" ${orderStatusFilter === 'ready_for_dispatch' ? 'selected' : ''}>Ready for Dispatch</option>
            <option value="handed_over" ${orderStatusFilter === 'handed_over' ? 'selected' : ''}>Handed Over</option>
            <option value="delivered" ${orderStatusFilter === 'delivered' ? 'selected' : ''}>Delivered</option>
            <option value="skipped" ${orderStatusFilter === 'skipped' ? 'selected' : ''}>Skipped</option>
          </select>
          <button type="button" id="adClearOrderFilters" class="cm-btn cm-btn-ghost cm-btn-sm">Reset</button>
        </div>

        ${
          pageRows.length === 0
            ? renderEmptyState('No matching orders', 'Adjust your search or status filter.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Student</th><th>Dish</th><th>Pickup Gate</th><th>Amount</th><th>Status</th></tr></thead>
                  <tbody>
                    ${pageRows
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td>${escHtml(o.mealDate)}</td>
                          <td><strong>${escHtml(o.studentName)}</strong></td>
                          <td>${escHtml(o.dishName)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td>₹${o.amountInr}</td>
                          <td><span class="cm-pill ${orderPillClass(o.status)}">${escHtml(o.status.replace(/_/g, ' '))}</span></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              <div class="cm-visual-row" style="margin-top:12px">
                <span style="font-size:12.5px;color:var(--cm-muted)">Showing ${(orderPage - 1) * ORDERS_PER_PAGE + 1}–${Math.min(orderPage * ORDERS_PER_PAGE, filtered.length)} of ${filtered.length}</span>
                <div style="display:flex;gap:6px">
                  <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="adOrdersPrev" ${orderPage <= 1 ? 'disabled' : ''}>Prev</button>
                  <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="adOrdersNext" ${orderPage >= totalPages ? 'disabled' : ''}>Next</button>
                </div>
              </div>`
        }
      </section>`;
    return;
  }

  if (activeTab === 'batches') {
    const riderOpts = (d.riders || riders).map((r) => `<option value="${escHtml(r.id)}">${escHtml(r.name)} (${escHtml(r.availability || 'online')})</option>`).join('');
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Batch Management &amp; Rider Assignment</h1>
          <p>Assign consolidated hostel-gate batches to available campus riders and monitor dispatch progress.</p>
        </div>
      </div>

      <section class="cm-card">
        ${
          batches.length === 0
            ? renderEmptyState('No batches generated yet', 'Batches are created automatically as orders are scheduled.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Batch ID</th><th>Pickup Gate</th><th>Meals</th><th>Status</th><th>Assigned Rider</th><th>Action</th></tr></thead>
                  <tbody>
                    ${batches
                      .map(
                        (b) => `<tr>
                          <td><code>${escHtml(b.batchId)}</code></td>
                          <td><strong>${escHtml(b.pickupPointName)}</strong></td>
                          <td>${b.orderIds.length}</td>
                          <td><span class="cm-pill cm-pill-blue">${escHtml(b.status.replace(/_/g, ' '))}</span></td>
                          <td>
                            <select id="batchRider_${escHtml(b.batchId)}" class="cm-select" style="width:auto;min-width:170px">
                              ${riderOpts}
                            </select>
                          </td>
                          <td><button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ad-assign-batch="${escHtml(b.batchId)}">Assign Rider</button></td>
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

  if (activeTab === 'pickups') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Pickup Gates &amp; Cutoff Schedules</h1>
          <p>Configure campus hostel pickup points and daily meal cutoff times.</p>
        </div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Active Campus Pickup Gates</h3>
          <div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap">
            <input id="adNewPpName" class="cm-input" placeholder="Gate Name (e.g. Kaveri Gate)" style="flex:1;min-width:160px" />
            <input id="adNewPpZone" class="cm-input" placeholder="Zone (e.g. West Hostel)" style="flex:1;min-width:140px" />
            <button type="button" id="adAddPpBtn" class="cm-btn cm-btn-primary cm-btn-sm">Add Gate</button>
          </div>
          <div class="cm-table-wrap">
            <table class="cm-table">
              <thead><tr><th>ID</th><th>Name</th><th>Zone</th><th>Batch Code</th></tr></thead>
              <tbody>
                ${d.pickupPoints.map((pp) => `<tr><td><code>${escHtml(pp.id)}</code></td><td><strong>${escHtml(pp.name)}</strong></td><td>${escHtml(pp.zone)}</td><td><span class="cm-pill cm-pill-muted">${escHtml(pp.batchCode)}</span></td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="cm-card">
          <h3 style="margin:0 0 12px">Meal Slots &amp; Cutoff Enforcement</h3>
          <div style="display:flex;flex-direction:column;gap:12px">
            ${d.mealSlots
              .map(
                (ms) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px;border:1px solid var(--cm-border);border-radius:12px;flex-wrap:wrap">
                  <div>
                    <strong>${escHtml(ms.label)}</strong>
                    <div style="font-size:12px;color:var(--cm-muted)">${escHtml(ms.deliveryWindow)}</div>
                  </div>
                  <div style="display:flex;gap:8px;align-items:center">
                    <input id="slotCutoff_${escHtml(ms.id)}" class="cm-input" type="time" value="${escHtml(ms.cutoffTime)}" style="width:120px" />
                    <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-ad-save-slot="${escHtml(ms.id)}">Save</button>
                  </div>
                </div>`
              )
              .join('')}
          </div>
        </section>
      </div>`;
    return;
  }

  if (activeTab === 'directory') {
    const filteredUsers = d.users.filter((u) => {
      if (dirRoleFilter !== 'all' && u.role !== dirRoleFilter) return false;
      if (dirSearch && !`${u.id} ${u.name} ${u.email} ${u.campusZone || ''}`.toLowerCase().includes(dirSearch.toLowerCase())) {
        return false;
      }
      return true;
    });

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Ecosystem Directory</h1>
          <p>All registered students, partner restaurants, and campus riders.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-filter-bar">
          <input id="adDirSearch" class="cm-input" type="search" placeholder="Search name, email, or zone..." value="${escHtml(dirSearch)}" style="max-width:260px" />
          <div class="cm-chip-row">
            <button type="button" class="cm-chip ${dirRoleFilter === 'all' ? 'active' : ''}" data-ad-dir-role="all">All</button>
            <button type="button" class="cm-chip ${dirRoleFilter === 'student' ? 'active' : ''}" data-ad-dir-role="student">Students</button>
            <button type="button" class="cm-chip ${dirRoleFilter === 'restaurant' ? 'active' : ''}" data-ad-dir-role="restaurant">Restaurants</button>
            <button type="button" class="cm-chip ${dirRoleFilter === 'rider' ? 'active' : ''}" data-ad-dir-role="rider">Riders</button>
          </div>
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
    return;
  }

  // Analytics & Reporting
  const delivered = d.orders.filter((o) => o.status === 'delivered').length;
  const skipped = d.orders.filter((o) => o.status === 'skipped').length;
  const activeOrdersCount = d.orders.filter((o) => o.status !== 'skipped' && o.status !== 'cancelled').length;

  canvas.innerHTML = `
    <div class="cm-page-head">
      <div>
        <h1>Operations Analytics &amp; Reporting</h1>
        <p>Live metrics derived directly from database orders, subscriptions, and QR handovers.</p>
      </div>
    </div>

    <div class="cm-kpi-grid">
      <div class="cm-kpi-card"><span class="cm-kpi-label">Estimated Batch Revenue</span><div class="cm-kpi-value">₹${summary?.estimatedRevenueInr ?? 0}</div><span class="cm-kpi-sub">Today's confirmed meals</span></div>
      <div class="cm-kpi-card"><span class="cm-kpi-label">Active Subscriptions</span><div class="cm-kpi-value">${activeSubs.length}</div><span class="cm-kpi-sub">Of ${students.length} active students</span></div>
      <div class="cm-kpi-card"><span class="cm-kpi-label">Pre-Cutoff Skips</span><div class="cm-kpi-value">${skipped}</div><span class="cm-kpi-sub">Zero kitchen wastage</span></div>
      <div class="cm-kpi-card"><span class="cm-kpi-label">Completed Handovers</span><div class="cm-kpi-value">${delivered}</div><span class="cm-kpi-sub">QR-verified deliveries</span></div>
    </div>

    <div class="cm-grid-2">
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Order Lifecycle Breakdown</h3>
        ${renderDonutChart(
          [
            { label: 'Delivered', value: delivered, color: '#16A34A' },
            { label: 'In Progress', value: Math.max(0, activeOrdersCount - delivered), color: '#FC8019' },
            { label: 'Skipped', value: skipped, color: '#737373' },
          ],
          'Orders'
        )}
      </section>
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Pickup Gate Demand</h3>
        ${renderBarChart(
          Object.entries(summary?.byPickupPoint || {}).map(([label, value]) => ({ label, value, color: '#3478C9' })),
          'No pickup gate demand recorded yet.'
        )}
      </section>
    </div>`;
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
    orderPage = 1;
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
    orderPage = 1;
    render();
  } else if (t.id === 'adOrderDateFilter') {
    orderDateFilter = t.value;
    orderPage = 1;
    render();
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-ad-tab],#adRefreshBtn,#adClearOrderFilters,#adOrdersPrev,#adOrdersNext,[data-ad-dir-role],#adAddPpBtn,#adLockDemandBtn,[data-ad-assign-batch],[data-ad-save-slot]'
  ) as HTMLElement | null;
  if (!el) return;

  if (el.dataset.adTab) {
    activeTab = el.dataset.adTab as AdTab;
    if (activeTab === 'mcp') void refreshMcpCentreData();
    render();
    return;
  }
  if (el.id === 'adOrdersPrev') {
    if (orderPage > 1) {
      orderPage -= 1;
      render();
    }
    return;
  }
  if (el.id === 'adOrdersNext') {
    orderPage += 1;
    render();
    return;
  }
  if (el.id === 'adClearOrderFilters') {
    orderSearch = '';
    orderDateFilter = '';
    orderStatusFilter = 'all';
    orderPage = 1;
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
