import { escHtml, vegBadge } from './ui/a11y.js';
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

type KsTab = 'dashboard' | 'prep' | 'dispatch' | 'menu' | 'analytics' | 'history' | 'profile';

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

interface RestaurantDashboardData {
  profile: { id: string; name: string; restaurantId: string };
  mealSlots: Array<{ id: string; label: string; deliveryWindow: string; cutoffTime: string }>;
  assignedMenu?: Array<{ campusMenuId: string; name: string; category: string; campusPriceInr: number; isVeg: boolean }>;
  todayOrders: KitchenOrder[];
  historyOrders: KitchenOrder[];
  summary: { confirmed: number; cancelled: number; skipped: number };
  mealPrepCounts: Record<string, number>;
  pickupPackingCounts: Record<string, number>;
}

let tab: KsTab = 'dashboard';
let slotFilter = 'all';
let orderSearch = '';
let data: RestaurantDashboardData | null = null;

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('ksToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-ks-tab]',
  tabAttribute: 'data-ks-tab',
  portalLabel: 'Restaurant Portal',
  onSelectTab: (next) => {
    tab = next as KsTab;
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
    shell.setUserProfile(data.profile.name, `Partner ${data.profile.restaurantId}`);
    render();
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load Kitchen Portal.';
    if (msg === 'Unauthorized') return;
    renderErrorState(canvas, msg, () => void loadDashboard());
  }
}

function statusPillClass(status: string): string {
  if (status === 'delivered' || status === 'handed_over' || status === 'ready_for_dispatch') return 'cm-pill-green';
  if (status === 'cancelled' || status === 'skipped') return 'cm-pill-muted';
  return 'cm-pill-orange';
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
  return `<span class="cm-pill cm-pill-muted">Completed</span>`;
}

function exportManifestCsv(orders: KitchenOrder[]): void {
  const rows = [
    ['Order ID', 'Dish', 'Dietary', 'Student', 'Slot', 'Pickup Gate', 'Rider', 'Status'],
    ...orders.map((o) => [
      o.orderId,
      o.dishName,
      o.isVeg === false ? 'Non-Veg' : 'Veg',
      o.studentName || '',
      o.slotLabel,
      o.pickupPointName,
      o.riderId || '',
      o.status,
    ]),
  ];
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kitchen-manifest-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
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
  const activeOrders = d.todayOrders.filter((o) => o.status !== 'cancelled' && o.status !== 'skipped');
  const pendingPrep = activeOrders.filter((o) => o.status === 'confirmed').length;
  const inProgress = activeOrders.filter((o) => o.status === 'preparing' || o.status === 'packed').length;
  const readyCount = activeOrders.filter((o) => o.status === 'ready_for_dispatch').length;
  const completedCount = activeOrders.filter((o) => o.status === 'handed_over' || o.status === 'delivered').length;
  const vegCount = activeOrders.filter((o) => o.isVeg !== false).length;
  const nonVegCount = activeOrders.length - vegCount;

  const filteredOrders = d.todayOrders.filter((o) => {
    if (slotFilter !== 'all' && o.slotId !== slotFilter) return false;
    if (orderSearch && !`${o.orderId} ${o.dishName} ${o.studentName || ''} ${o.pickupPointName}`.toLowerCase().includes(orderSearch.toLowerCase())) {
      return false;
    }
    return true;
  });

  if (tab === 'dashboard') {
    const prepEntries = Object.entries(d.mealPrepCounts).map(([label, value]) => ({ label, value, color: '#FC8019' }));
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <span class="cm-eyebrow">Partner Kitchen · ${escHtml(d.profile.restaurantId)}</span>
          <h1>${escHtml(d.profile.name)}</h1>
          <p>Active slots: ${d.mealSlots.map((s) => `${escHtml(s.label)} (cutoff ${escHtml(s.cutoffTime)})`).join(' · ') || 'Configured by Operations'}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ks-tab="prep">Open Kitchen Manifest</button>
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="ksRefreshBtn">Refresh</button>
        </div>
      </div>

      <div class="cm-kpi-grid">
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Today's Assigned Meals</span>
          <div class="cm-kpi-value">${activeOrders.length}</div>
          <span class="cm-kpi-sub">${d.summary.skipped} skipped · ${d.summary.cancelled} cancelled</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Pending Preparation</span>
          <div class="cm-kpi-value">${pendingPrep + inProgress}</div>
          <span class="cm-kpi-sub">${pendingPrep} queued · ${inProgress} cooking/packed</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Ready for Dispatch</span>
          <div class="cm-kpi-value">${readyCount}</div>
          <span class="cm-kpi-sub">Staged for rider pickup</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Completed Handovers</span>
          <div class="cm-kpi-value">${completedCount}</div>
          <span class="cm-kpi-sub">Handed over / delivered today</span>
        </div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Dish Preparation Demand</h3>
          ${renderBarChart(prepEntries, 'No dish demand queued for today yet.')}
        </section>
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Kitchen Fulfilment Status</h3>
          ${renderDonutChart(
            [
              { label: 'Queued', value: pendingPrep, color: '#F59E0B' },
              { label: 'Preparing / Packed', value: inProgress, color: '#FC8019' },
              { label: 'Ready', value: readyCount, color: '#3478C9' },
              { label: 'Handed Over', value: completedCount, color: '#16A34A' },
            ],
            'Meals'
          )}
        </section>
      </div>`;
    return;
  }

  if (tab === 'prep') {
    const manifestOrders = filteredOrders.filter((o) => o.status !== 'cancelled' && o.status !== 'skipped');
    const dishCounts: Record<string, { count: number; isVeg: boolean }> = {};
    const gateCounts: Record<string, number> = {};
    for (const o of manifestOrders) {
      if (!dishCounts[o.dishName]) dishCounts[o.dishName] = { count: 0, isVeg: o.isVeg !== false };
      dishCounts[o.dishName].count += 1;
      gateCounts[o.pickupPointName] = (gateCounts[o.pickupPointName] || 0) + 1;
    }

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Consolidated Kitchen Manifest</h1>
          <p>Locked counts after 8:00 PM IST cutoff. Pack and label sealed containers by hostel pickup gate.</p>
        </div>
        <div class="cm-no-print" style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="ksPrintManifestBtn">Print Manifest</button>
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="ksExportManifestBtn">Export CSV</button>
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" id="ksRefreshBtn">Refresh</button>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-filter-bar cm-no-print">
          <select id="ksSlotFilter" class="cm-select" style="width:auto">
            <option value="all" ${slotFilter === 'all' ? 'selected' : ''}>All Meal Batches</option>
            ${d.mealSlots.map((s) => `<option value="${escHtml(s.id)}" ${slotFilter === s.id ? 'selected' : ''}>${escHtml(s.label)} (${escHtml(s.deliveryWindow)})</option>`).join('')}
          </select>
          <span class="cm-pill cm-pill-green">Veg: ${vegCount}</span>
          <span class="cm-pill cm-pill-orange">Non-Veg: ${nonVegCount}</span>
          <span class="cm-pill cm-pill-blue">Total Required: ${manifestOrders.length}</span>
        </div>

        <div class="cm-grid-2">
          <div>
            <h3 style="margin:0 0 10px">Dish-Wise Prep Counts</h3>
            ${
              Object.keys(dishCounts).length === 0
                ? renderEmptyState('No meals to prepare', 'Confirmed student orders for the selected batch will appear here.')
                : `<div class="cm-table-wrap">
                    <table class="cm-table">
                      <thead><tr><th>Dish</th><th>Dietary</th><th>Qty</th></tr></thead>
                      <tbody>
                        ${Object.entries(dishCounts)
                          .map(
                            ([dish, info]) => `<tr>
                              <td><strong>${escHtml(dish)}</strong></td>
                              <td>${vegBadge(info.isVeg)}</td>
                              <td><strong style="font-size:15px">${info.count}</strong></td>
                            </tr>`
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
            }
          </div>
          <div>
            <h3 style="margin:0 0 10px">Hostel Gate Packing Summary</h3>
            ${
              Object.keys(gateCounts).length === 0
                ? renderEmptyState('No pickup batches', 'Hostel gate counts will appear once meals are scheduled.')
                : `<div class="cm-table-wrap">
                    <table class="cm-table">
                      <thead><tr><th>Pickup Gate</th><th>Sealed Packs</th></tr></thead>
                      <tbody>
                        ${Object.entries(gateCounts)
                          .map(([gate, qty]) => `<tr><td><strong>${escHtml(gate)}</strong></td><td><strong>${qty}</strong></td></tr>`)
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
            }
          </div>
        </div>
      </section>`;
    return;
  }

  if (tab === 'dispatch') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Order &amp; Batch Fulfilment</h1>
          <p>Advance kitchen preparation from confirmed through packed, ready for dispatch, and rider handover.</p>
        </div>
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="ksRefreshBtn">Refresh Queue</button>
      </div>

      <section class="cm-card">
        <div class="cm-filter-bar">
          <input id="ksOrderSearch" class="cm-input" type="search" placeholder="Search order ID, dish, student, or gate..." value="${escHtml(orderSearch)}" style="max-width:280px" />
          <select id="ksSlotFilter" class="cm-select" style="width:auto">
            <option value="all" ${slotFilter === 'all' ? 'selected' : ''}>All Batches</option>
            ${d.mealSlots.map((s) => `<option value="${escHtml(s.id)}" ${slotFilter === s.id ? 'selected' : ''}>${escHtml(s.label)}</option>`).join('')}
          </select>
        </div>

        ${
          filteredOrders.length === 0
            ? renderEmptyState('No matching orders', 'No kitchen orders match the current filter.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Dish</th><th>Student</th><th>Batch</th><th>Pickup Gate</th><th>Rider</th><th>Status</th><th>Action</th></tr></thead>
                  <tbody>
                    ${filteredOrders
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td><div style="display:flex;align-items:center;gap:6px">${vegBadge(o.isVeg !== false, false)}<strong>${escHtml(o.dishName)}</strong></div></td>
                          <td>${escHtml(o.studentName || '—')}</td>
                          <td>${escHtml(o.slotLabel)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td><code>${escHtml(o.riderId || 'Unassigned')}</code></td>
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
    return;
  }

  if (tab === 'menu') {
    const items = d.assignedMenu || [];
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Campus Menu Items</h1>
          <p>Dishes published to students from your kitchen partner catalog.</p>
        </div>
      </div>

      <section class="cm-card">
        ${
          items.length === 0
            ? renderEmptyState('No Swiggy-synced menu items assigned yet', 'Campus Operations publishes approved dishes via Swiggy MCP Centre.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Menu ID</th><th>Dish Name</th><th>Category</th><th>Dietary</th><th>Campus Price</th></tr></thead>
                  <tbody>
                    ${items
                      .map(
                        (it) => `<tr>
                          <td><code>${escHtml(it.campusMenuId)}</code></td>
                          <td><strong>${escHtml(it.name)}</strong></td>
                          <td>${escHtml(it.category)}</td>
                          <td>${vegBadge(it.isVeg)}</td>
                          <td><strong>₹${it.campusPriceInr}</strong></td>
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

  if (tab === 'analytics') {
    const totalActive = activeOrders.length;
    const completionPct = totalActive > 0 ? Math.round(((readyCount + completedCount) / totalActive) * 100) : 0;
    const prepEntries = Object.entries(d.mealPrepCounts).map(([label, value]) => ({ label, value, color: '#FC8019' }));
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Kitchen Performance Analytics</h1>
          <p>Live operational throughput derived from today's kitchen orders and historical completions.</p>
        </div>
      </div>

      <div class="cm-kpi-grid">
        <div class="cm-kpi-card"><span class="cm-kpi-label">Total Prepared Today</span><div class="cm-kpi-value">${readyCount + completedCount}</div><span class="cm-kpi-sub">Packed &amp; ready or handed over</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Completion Rate</span><div class="cm-kpi-value">${completionPct}%</div><span class="cm-kpi-sub">Of ${totalActive} active meals</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Historical Orders</span><div class="cm-kpi-value">${d.historyOrders.length}</div><span class="cm-kpi-sub">Completed / skipped archive</span></div>
        <div class="cm-kpi-card"><span class="cm-kpi-label">Dietary Split</span><div class="cm-kpi-value">${vegCount} / ${nonVegCount}</div><span class="cm-kpi-sub">Veg vs Non-Veg today</span></div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Meal Demand by Dish</h3>
          ${renderBarChart(prepEntries, 'No meal demand data for today.')}
        </section>
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Dietary Breakdown</h3>
          ${renderDonutChart(
            [
              { label: 'Vegetarian', value: vegCount, color: '#16A34A' },
              { label: 'Non-Vegetarian', value: nonVegCount, color: '#DC2626' },
            ],
            'Dishes'
          )}
        </section>
      </div>`;
    return;
  }

  if (tab === 'history') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Kitchen Order History</h1>
          <p>Archive of completed handovers, delivered meals, and pre-cutoff skips.</p>
        </div>
      </div>
      <section class="cm-card">
        ${
          d.historyOrders.length === 0
            ? renderEmptyState('No historical orders yet', 'Completed and skipped orders will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Dish</th><th>Student</th><th>Pickup Gate</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.historyOrders
                      .map(
                        (h) => `<tr>
                          <td><code>${escHtml(h.orderId)}</code></td>
                          <td>${escHtml(h.mealDate)}</td>
                          <td>${escHtml(h.dishName)}</td>
                          <td>${escHtml(h.studentName || '—')}</td>
                          <td>${escHtml(h.pickupPointName)}</td>
                          <td><span class="cm-pill ${statusPillClass(h.status)}">${escHtml(h.status)}</span></td>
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

  // Profile
  canvas.innerHTML = `
    <div class="cm-page-head">
      <div>
        <h1>Restaurant Kitchen Profile</h1>
        <p>Partner kitchen identity, active batch windows, and account security.</p>
      </div>
    </div>
    <div class="cm-grid-2">
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Kitchen Details</h3>
        <div style="display:flex;flex-direction:column;gap:10px">
          <div><span class="cm-kpi-label">Partner Name</span><div style="font-weight:700">${escHtml(d.profile.name)}</div></div>
          <div><span class="cm-kpi-label">Restaurant ID</span><div><code>${escHtml(d.profile.restaurantId)}</code></div></div>
          <div><span class="cm-kpi-label">Partner Status</span><div><span class="cm-pill cm-pill-green">Active Partner</span></div></div>
        </div>
      </section>
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Operating Batch Windows</h3>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${d.mealSlots.map((s) => `<div style="padding:10px 12px;border:1px solid var(--cm-border);border-radius:10px"><strong>${escHtml(s.label)}</strong><div style="font-size:12.5px;color:var(--cm-muted)">Window: ${escHtml(s.deliveryWindow)} · Cutoff: ${escHtml(s.cutoffTime)} IST</div></div>`).join('')}
        </div>
        <a class="cm-btn cm-btn-outline cm-btn-sm" style="margin-top:14px" href="/login/restaurant">Password &amp; Recovery</a>
      </section>
    </div>`;
}

document.getElementById('ksLogoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/restaurant';
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement | null;
  if (t?.id === 'ksOrderSearch') {
    orderSearch = t.value;
    render();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement | null;
  if (t?.id === 'ksSlotFilter') {
    slotFilter = t.value;
    render();
  }
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-ks-tab],[data-ks-status],#ksRefreshBtn,#ksPrintManifestBtn,#ksExportManifestBtn'
  ) as HTMLElement | null;
  if (!el) return;
  if (el.id === 'ksPrintManifestBtn') {
    window.print();
    return;
  }
  if (el.id === 'ksExportManifestBtn' && data) {
    exportManifestCsv(data.todayOrders);
    toast('Manifest exported as CSV.');
    return;
  }
  if (el.id === 'ksRefreshBtn') {
    await withButtonLoading(el as HTMLButtonElement, 'Refreshing…', () => loadDashboard());
    return;
  }
  if (el.dataset.ksTab) {
    tab = el.dataset.ksTab as KsTab;
    render();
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
