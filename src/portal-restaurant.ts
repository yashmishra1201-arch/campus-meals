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

let tab: 'prep' | 'dispatch' | 'history' = 'prep';
let slotFilter = 'all';
let data: RestaurantDashboardData | null = null;

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('ksToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-ks-tab]',
  tabAttribute: 'data-ks-tab',
  onSelectTab: (next) => {
    tab = next as 'prep' | 'dispatch' | 'history';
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
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="ksRefreshBtn">Refresh Queue</button>
      </div>
    </section>

    <div class="cm-grid-4">
      <div class="cm-card">
        <span class="cm-eyebrow">Pending Prep</span>
        <h3>${pendingPrep}</h3>
        <p>Confirmed orders awaiting prep</p>
      </div>
      <div class="cm-card">
        <span class="cm-eyebrow">Preparing / Packed</span>
        <h3>${inProgress}</h3>
        <p>In kitchen pipeline</p>
      </div>
      <div class="cm-card">
        <span class="cm-eyebrow">Ready for Pickup</span>
        <h3>${readyCount}</h3>
        <p>Awaiting rider handover</p>
      </div>
      <div class="cm-card">
        <span class="cm-eyebrow">Handed Over</span>
        <h3>${completedCount}</h3>
        <p>${d.summary.skipped} skipped · ${d.summary.cancelled} cancelled</p>
      </div>
    </div>`;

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

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest('[data-ks-tab],[data-ks-status],#ksRefreshBtn') as HTMLElement | null;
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
