import { escHtml } from './ui/a11y.js';
import { AlertCircle, CheckCircle2, iconHtml, Package, QrCode, RefreshCw, ShieldCheck, Truck } from './ui/icons.js';
import { initPortalShell } from './ui/portal-shell.js';
import { startCameraQrScanner, type CameraQrSession, type QrScannerStatus } from './ui/qr-scanner.js';
import { animatePanelEnter, animateSidebarEntrance, bindSpringButtons } from './visual/motion-system.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  showToast,
  withButtonLoading,
} from './ui/view-states.js';

interface RiderOrder {
  orderId: string;
  studentName: string;
  dishName: string;
  pickupPointId: string;
  pickupPointName: string;
  slotLabel: string;
  status: string;
  qrVerifiedAt?: string;
}

interface RiderBatch {
  batchId: string;
  mealDate: string;
  restaurantId: string;
  restaurantPickup: string;
  pickupPointId: string;
  pickupPointName: string;
  orderIds: string[];
  status: 'pending_assignment' | 'assigned' | 'picked_up' | 'in_transit' | 'completed';
  assignedAt?: string;
  pickedUpAt?: string;
  completedAt?: string;
}

interface RiderFinancials {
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

interface RiderDashboardData {
  profile: { id: string; name: string; email: string; zone?: string };
  availability: 'online' | 'offline';
  restaurantPickup: string;
  pickupPoints: Array<{ id: string; name: string; zone: string; batchCode: string }>;
  assignedMealCount: number;
  batches?: RiderBatch[];
  pendingDeliveries: RiderOrder[];
  completedDeliveries: RiderOrder[];
  recentEvents?: Array<{
    eventId: string;
    orderId?: string | null;
    result: string;
    errorCode?: string | null;
    failureReason?: string | null;
    createdAt: string;
  }>;
  financials?: RiderFinancials;
}

type QrOutcome = 'none' | 'success' | 'already_redeemed' | 'error';

let tab: 'route' | 'earnings' | 'completed' | 'profile' = 'route';
let data: RiderDashboardData | null = null;
let selectedStopId = '';
let qrResultMsg = '';
let qrOutcome: QrOutcome = 'none';
let lastVerifiedOrder: RiderOrder | null = null;
let lookupOrderResult: RiderOrder | null = null;
let lookupErrorMsg = '';
let scanInFlight = false;
let scannerStatus: QrScannerStatus = 'idle';
let scannerStatusText = '';
let activeCameraSession: CameraQrSession | null = null;

const SCANNER_STATE_LABELS: Record<QrScannerStatus, string> = {
  idle: '',
  camera_starting: 'Camera starting…',
  point_at_qr: 'Point at QR code',
  verifying: 'Verifying…',
  delivery_verified: 'Delivery verified',
  invalid_qr: 'Invalid QR',
  already_redeemed: 'Already redeemed',
  camera_unavailable: 'Camera unavailable',
};

function setScannerState(status: QrScannerStatus, message?: string): void {
  scannerStatus = status;
  scannerStatusText = message || SCANNER_STATE_LABELS[status] || '';
  const badge = document.getElementById('rdScannerStatus');
  if (badge) {
    badge.textContent = scannerStatusText;
    badge.dataset.state = status;
    badge.hidden = status === 'idle';
  }
}

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('rdToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-rd-tab]',
  tabAttribute: 'data-rd-tab',
  onSelectTab: (next) => {
    tab = next as 'route' | 'earnings' | 'completed' | 'profile';
    if (tab !== 'route') stopCamera();
    render();
  },
});

function stopCamera(): void {
  if (activeCameraSession) {
    activeCameraSession.stop();
    activeCameraSession = null;
  }
  const video = document.getElementById('rdCameraVideo') as HTMLVideoElement | null;
  const stopBtn = document.getElementById('rdStopCameraBtn') as HTMLButtonElement | null;
  if (video) {
    video.srcObject = null;
    video.style.display = 'none';
  }
  if (stopBtn) stopBtn.hidden = true;
}

window.addEventListener('pagehide', stopCamera);
window.addEventListener('beforeunload', stopCamera);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
});

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  if (res.status === 401 || res.status === 403) {
    window.location.href = '/login/rider';
    throw new Error('Unauthorized');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const err = new Error(body.error || 'Request failed') as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return body;
}

async function loadDashboard(): Promise<void> {
  const canvas = document.getElementById('rdCanvas');
  if (!data && canvas) {
    canvas.innerHTML = renderLoadingSkeleton(3, 'Loading Rider Portal…');
  }
  try {
    data = await fetchJson<RiderDashboardData>('/api/rider/dashboard');
    if (!selectedStopId && data.pickupPoints.length) selectedStopId = data.pickupPoints[0].id;
    const badge = document.getElementById('rdUserBadge');
    const availBtn = document.getElementById('rdAvailBtn');
    if (badge) badge.textContent = `${data.profile.name} · Rider`;
    if (availBtn) {
      availBtn.textContent = data.availability === 'online' ? 'Online' : 'Offline';
      availBtn.className = `cm-btn cm-btn-sm ${data.availability === 'online' ? 'cm-btn-primary' : 'cm-btn-outline'}`;
    }
    const avatar = document.getElementById('rdSideAvatar');
    const nameEl = document.getElementById('rdSideName');
    const zoneEl = document.getElementById('rdSideZone');
    const statusEl = document.getElementById('rdSideStatus');
    const dotEl = document.getElementById('rdSideDot');
    if (avatar) {
      avatar.textContent = data.profile.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || 'RD';
    }
    if (nameEl) nameEl.textContent = data.profile.name;
    if (zoneEl) zoneEl.textContent = data.profile.zone || 'Campus Loop';
    if (statusEl) statusEl.textContent = data.availability === 'online' ? 'Online · Receiving' : 'Offline · Paused';
    if (dotEl) dotEl.style.background = data.availability === 'online' ? '#16845B' : '#D99124';
    animateSidebarEntrance(document.getElementById('portalSidebar'));
    render();
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load Rider Portal.';
    if (msg === 'Unauthorized') return;
    renderErrorState(canvas, msg, () => void loadDashboard());
  }
}

function formatBatchStep(batch: RiderBatch): string {
  const steps: Array<{ key: RiderBatch['status']; label: string }> = [
    { key: 'assigned', label: 'Assigned' },
    { key: 'picked_up', label: 'Picked Up' },
    { key: 'in_transit', label: 'In Transit' },
    { key: 'completed', label: 'Completed' },
  ];
  const order = ['pending_assignment', 'assigned', 'picked_up', 'in_transit', 'completed'];
  const currentIdx = order.indexOf(batch.status);
  return `<div class="cm-batch-steps" aria-label="Batch progress">
    ${steps
      .map((s) => {
        const sIdx = order.indexOf(s.key);
        const cls = sIdx < currentIdx ? 'done' : sIdx === currentIdx ? 'current' : '';
        return `<div class="cm-batch-step ${cls}">${s.label}</div>`;
      })
      .join('')}
  </div>`;
}

function renderBatchAction(b: RiderBatch): string {
  if (b.status === 'assigned') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-rd-batch-status="${escHtml(b.batchId)}:picked_up">Confirm Restaurant Pickup</button>`;
  }
  if (b.status === 'picked_up') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-rd-batch-status="${escHtml(b.batchId)}:in_transit">Start Delivery Loop</button>`;
  }
  if (b.status === 'in_transit') {
    return `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-rd-batch-status="${escHtml(b.batchId)}:completed">Mark Batch Completed</button>`;
  }
  return `<span class="cm-pill cm-pill-green">Handover Complete</span>`;
}

let lastAnimatedTab = '';

function render(): void {
  const canvas = document.getElementById('rdCanvas');
  if (!canvas || !data) return;
  shell.setActiveTab(tab);
  if (tab !== lastAnimatedTab) {
    lastAnimatedTab = tab;
    queueMicrotask(() => {
      animatePanelEnter(canvas);
      bindSpringButtons(canvas);
    });
  }

  if (tab === 'profile') {
    canvas.innerHTML = `
      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Rider Details</h3>
          <div style="display:flex;flex-direction:column;gap:10px;font-size:14px">
            <div><span class="cm-eyebrow">Full Name</span><div style="font-weight:700">${escHtml(data.profile.name)}</div></div>
            <div><span class="cm-eyebrow">Email</span><div style="font-weight:700">${escHtml(data.profile.email)}</div></div>
            <div><span class="cm-eyebrow">Rider ID</span><div><code>${escHtml(data.profile.id)}</code></div></div>
            <div><span class="cm-eyebrow">Assigned Campus Loop</span><div style="font-weight:700">${escHtml(data.profile.zone || 'North Loop')}</div></div>
          </div>
        </section>
        <section class="cm-card">
          <h3 style="margin:0 0 12px">Shift &amp; Account Settings</h3>
          <p style="color:var(--cm-muted);margin:0 0 12px">Current availability: <strong>${escHtml(data.availability.toUpperCase())}</strong>. Use the Online/Offline toggle in the top header to pause or resume batch dispatch.</p>
          <a class="cm-btn cm-btn-outline cm-btn-sm" href="/login/rider">Password &amp; Recovery</a>
        </section>
      </div>`;
    return;
  }

  if (tab === 'earnings') {
    const f = data.financials;
    canvas.innerHTML = !f
      ? renderEmptyState('Earnings data unavailable', 'Refresh your rider dashboard to load delivery payout metrics.')
      : `<div class="cm-grid-4">
          <div class="cm-card">
            <span class="cm-eyebrow">Completed Deliveries</span>
            <h3 class="cm-kpi-value">${f.completedDeliveries}</h3>
            <p>${f.pendingDeliveries} pending · ${f.completionRatePct}% completion</p>
          </div>
          <div class="cm-card">
            <span class="cm-eyebrow">Assigned Batches</span>
            <h3 class="cm-kpi-value">${f.assignedBatches}</h3>
            <p>Payout rate: ₹${f.payoutPerDeliveryInr}/delivery</p>
          </div>
          <div class="cm-card">
            <span class="cm-eyebrow">Completed Settlement</span>
            <h3 class="cm-kpi-value" style="color:var(--cm-green)">₹${f.completedSettlementInr.toLocaleString('en-IN')}</h3>
            <p>Actual QR-verified earnings</p>
          </div>
          <div class="cm-card">
            <span class="cm-eyebrow">Pending Settlement</span>
            <h3 class="cm-kpi-value">₹${f.pendingSettlementInr.toLocaleString('en-IN')}</h3>
            <p>Upon handover verification</p>
          </div>
        </div>

        <div class="cm-grid-2">
          <section class="cm-card" aria-label="Earnings by day">
            <h3 style="margin:0 0 12px">Earnings by Day</h3>
            ${
              f.earningsByDay.length === 0
                ? renderEmptyState('No completed deliveries yet', 'Verified QR handovers will accumulate daily earnings here.')
                : `<div class="cm-table-wrap"><table class="cm-table"><thead><tr><th>Date</th><th>Deliveries</th><th>Earnings</th></tr></thead><tbody>
                    ${f.earningsByDay.map((d) => `<tr><td>${escHtml(d.date)}</td><td>${d.deliveries}</td><td><strong>₹${d.earningsInr.toFixed(2)}</strong></td></tr>`).join('')}
                  </tbody></table></div>`
            }
          </section>
          <section class="cm-card" aria-label="Earnings by month">
            <h3 style="margin:0 0 12px">Earnings by Month</h3>
            ${
              f.earningsByMonth.length === 0
                ? renderEmptyState('No monthly earnings yet', 'Monthly delivery payout totals appear once handovers are verified.')
                : `<div class="cm-table-wrap"><table class="cm-table"><thead><tr><th>Month</th><th>Deliveries</th><th>Earnings</th></tr></thead><tbody>
                    ${f.earningsByMonth.map((m) => `<tr><td>${escHtml(m.month)}</td><td>${m.deliveries}</td><td><strong>₹${m.earningsInr.toFixed(2)}</strong></td></tr>`).join('')}
                  </tbody></table></div>`
            }
          </section>
        </div>`;
    return;
  }

  if (tab === 'completed') {
    canvas.innerHTML = `<div class="cm-card">
      <div class="cm-visual-row" style="margin-bottom:12px">
        <h3 style="margin:0">Completed Handovers (${data.completedDeliveries.length})</h3>
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="rdRefreshBtn">Refresh</button>
      </div>
      ${
        data.completedDeliveries.length === 0
          ? renderEmptyState('No completed handovers yet', 'Verified QR handovers for tonight will appear here.')
          : `<div class="cm-table-wrap">
              <table class="cm-table">
                <thead><tr><th>Order</th><th>Student</th><th>Dish</th><th>Pickup Point</th><th>Verified At</th></tr></thead>
                <tbody>
                  ${data.completedDeliveries
                    .map(
                      (o) => `<tr>
                        <td><code>${escHtml(o.orderId)}</code></td>
                        <td>${escHtml(o.studentName)}</td>
                        <td>${escHtml(o.dishName)}</td>
                        <td>${escHtml(o.pickupPointName)}</td>
                        <td>${o.qrVerifiedAt ? new Date(o.qrVerifiedAt).toLocaleTimeString() : '—'}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </div>`;
    return;
  }

  const batches = data.batches || [];
  const qrBannerClass =
    qrOutcome === 'success'
      ? 'cm-qr-result cm-qr-result-ok'
      : qrOutcome === 'already_redeemed'
        ? 'cm-qr-result cm-qr-result-warn'
        : 'cm-qr-result cm-qr-result-err';

  canvas.innerHTML = `
    <section class="cm-rider-hero" aria-label="Rider route summary">
      <div>
        <span class="cm-eyebrow">Active Shift · ${escHtml(data.profile.zone || 'North Loop')}</span>
        <h2 style="margin:2px 0 4px;font-size:20px">Pickup: ${escHtml(data.restaurantPickup || 'Partner Kitchen')}</h2>
        <p style="margin:0;color:var(--cm-muted);font-size:13.5px">
          ${data.assignedMealCount} assigned meals · ${data.pendingDeliveries.length} pending · ${data.completedDeliveries.length} delivered
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="cm-pill ${data.availability === 'online' ? 'cm-pill-green' : 'cm-pill-amber'}">
          ${data.availability === 'online' ? 'Receiving Batches' : 'Shift Paused'}
        </span>
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm cm-btn-spring" id="rdRefreshBtn">${iconHtml(RefreshCw, { size: 14 })}<span>Refresh Route</span></button>
      </div>
    </section>

    <div class="cm-grid-3">
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Pending Pickups</span>
          <span class="cm-kpi-icon">${iconHtml(Truck, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${batches.filter((b) => b.status === 'assigned').length}</h3>
        <p>Batches awaiting kitchen pickup</p>
      </div>
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Pending Handovers</span>
          <span class="cm-kpi-icon amber">${iconHtml(Package, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${data.pendingDeliveries.length}</h3>
        <p>Students waiting at ${data.pickupPoints.length} stops</p>
      </div>
      <div class="cm-card">
        <div class="cm-kpi-head">
          <span class="cm-eyebrow">Completed Today</span>
          <span class="cm-kpi-icon green">${iconHtml(CheckCircle2, { size: 16 })}</span>
        </div>
        <h3 class="cm-kpi-value">${data.completedDeliveries.length}</h3>
        <p>QR-verified deliveries</p>
      </div>
    </div>

    <section class="cm-card" aria-label="Assigned delivery batches">
      <div class="cm-visual-row" style="margin-bottom:12px">
        <h3 style="margin:0">Assigned Delivery Batches (${batches.length})</h3>
      </div>
      ${
        batches.length === 0
          ? renderEmptyState('No batches assigned yet', 'Campus Operations will assign consolidated batches after the 8:00 PM cutoff lock.')
          : `<div class="cm-grid-2">
              ${batches
                .map(
                  (b) => `<article class="cm-batch-card">
                    <div class="cm-visual-row">
                      <div>
                        <strong style="font-size:15px">${escHtml(b.pickupPointName)}</strong>
                        <div style="font-size:12px;color:var(--cm-muted)">${escHtml(b.restaurantPickup)} → ${escHtml(b.pickupPointId)}</div>
                      </div>
                      <span class="cm-pill ${b.status === 'completed' ? 'cm-pill-green' : 'cm-pill-orange'}">${escHtml(b.status.replace(/_/g, ' '))}</span>
                    </div>
                    ${formatBatchStep(b)}
                    <div class="cm-batch-meta">
                      <span><code>${escHtml(b.batchId)}</code></span>
                      <span><strong>${b.orderIds.length}</strong> meal(s)</span>
                      <span>Date: ${escHtml(b.mealDate)}</span>
                      ${b.pickedUpAt ? `<span>Picked: ${new Date(b.pickedUpAt).toLocaleTimeString()}</span>` : ''}
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                      ${renderBatchAction(b)}
                    </div>
                  </article>`
                )
                .join('')}
            </div>`
      }
    </section>

    <section class="cm-card cm-qr-panel" aria-label="QR handover scanner">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px">
        <h3 style="margin:0;display:flex;align-items:center;gap:8px">${iconHtml(QrCode, { size: 18 })}<span>Backend-Validated QR Handover</span></h3>
        <span id="rdScannerStatus" class="cm-pill ${scannerStatus === 'delivery_verified' ? 'cm-pill-green' : scannerStatus === 'invalid_qr' || scannerStatus === 'already_redeemed' || scannerStatus === 'camera_unavailable' ? 'cm-pill-red' : 'cm-pill-orange'}" data-state="${escHtml(scannerStatus)}" ${scannerStatus === 'idle' ? 'hidden' : ''}>${escHtml(scannerStatusText)}</span>
      </div>
      <p style="margin:0 0 14px;color:var(--cm-muted);font-size:13.5px">
        Select your current hostel stop and open the camera scanner to automatically decode and verify the student's one-time QR pass.
      </p>
      ${qrResultMsg ? `<div class="${qrBannerClass}" role="alert" style="display:flex;align-items:center;gap:8px">${iconHtml(qrOutcome === 'success' ? ShieldCheck : AlertCircle, { size: 17 })}<span>${escHtml(qrResultMsg)}</span></div>` : ''}
      <div class="cm-qr-controls">
        <label class="cm-field" for="rdStopSelect" style="margin:0">
          <span>Current Pickup Stop</span>
          <select id="rdStopSelect" class="cm-select">
            ${data.pickupPoints
              .map((pp) => `<option value="${escHtml(pp.id)}" ${selectedStopId === pp.id ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.batchCode)})</option>`)
              .join('')}
          </select>
        </label>
        <div class="cm-qr-btns" style="align-self:end">
          <button type="button" class="cm-btn cm-btn-primary" id="rdCameraBtn">${iconHtml(QrCode, { size: 16 })}<span>Scan QR with Camera</span></button>
          <button type="button" class="cm-btn cm-btn-danger" id="rdStopCameraBtn" hidden>Close Camera</button>
        </div>
        <label class="cm-field" for="rdQrInput" style="margin:0">
          <span>Manual Token Fallback</span>
          <input id="rdQrInput" class="cm-input" placeholder="CMK1.…" autocomplete="off" />
        </label>
        <div class="cm-qr-btns" style="align-self:end">
          <button type="button" class="cm-btn cm-btn-outline" id="rdVerifyBtn">Verify Token</button>
        </div>
      </div>
      <video id="rdCameraVideo" style="display:none;width:100%;max-width:360px;margin-top:12px;border-radius:12px;border:1px solid var(--cm-border);background:#000" playsinline muted></video>
      ${
        lastVerifiedOrder && qrOutcome === 'success'
          ? `<div style="margin-top:12px;padding:12px 14px;border-radius:12px;background:#ECFDF5;border:1px solid #A7F3D0;font-size:13px">
               <strong>Verified Order Details:</strong> ${escHtml(lastVerifiedOrder.orderId)} · ${escHtml(lastVerifiedOrder.studentName)} · ${escHtml(lastVerifiedOrder.dishName)} · ${escHtml(lastVerifiedOrder.pickupPointName)}
             </div>`
          : ''
      }
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--cm-border);display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="cm-field" for="rdLookupOrderInput" style="margin:0;flex:1 1 200px">
          <span>Authorized Manual Order Lookup (Audited)</span>
          <input id="rdLookupOrderInput" class="cm-input" placeholder="ORD-…" autocomplete="off" />
        </label>
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="rdLookupBtn">Lookup Order</button>
      </div>
      ${lookupErrorMsg ? `<p style="margin:8px 0 0;color:var(--cm-red);font-size:12.5px">${escHtml(lookupErrorMsg)}</p>` : ''}
      ${
        lookupOrderResult
          ? `<div style="margin-top:8px;padding:10px 12px;border-radius:10px;background:#FFF9F3;border:1px solid var(--cm-border);font-size:12.5px">
               <strong>${escHtml(lookupOrderResult.orderId)}</strong> · ${escHtml(lookupOrderResult.studentName)} · ${escHtml(lookupOrderResult.dishName)} · ${escHtml(lookupOrderResult.pickupPointName)} · <span class="cm-pill cm-pill-muted">${escHtml(lookupOrderResult.status)}</span>
             </div>`
          : ''
      }
    </section>

    <section class="cm-card" aria-label="Pending batch deliveries">
      <h3 style="margin:0 0 12px">Pending Student Handovers (${data.pendingDeliveries.length})</h3>
      ${
        data.pendingDeliveries.length === 0
          ? renderEmptyState('All assigned meals delivered', 'Great job! No pending student handovers remain on your route.')
          : `<div class="cm-table-wrap">
              <table class="cm-table">
                <thead><tr><th>Order</th><th>Student</th><th>Dish</th><th>Pickup Stop</th><th>Slot</th><th>Status</th></tr></thead>
                <tbody>
                  ${data.pendingDeliveries
                    .map(
                      (o) => `<tr>
                        <td><code>${escHtml(o.orderId)}</code></td>
                        <td>${escHtml(o.studentName)}</td>
                        <td>${escHtml(o.dishName)}</td>
                        <td><strong>${escHtml(o.pickupPointName)}</strong></td>
                        <td>${escHtml(o.slotLabel)}</td>
                        <td><span class="cm-pill cm-pill-orange">${escHtml(o.status.replace(/_/g, ' '))}</span></td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>`;
}

document.getElementById('rdLogoutBtn')?.addEventListener('click', async () => {
  stopCamera();
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/rider';
});

document.getElementById('rdAvailBtn')?.addEventListener('click', async (e) => {
  if (!data) return;
  const btn = e.currentTarget as HTMLButtonElement;
  const next = data.availability === 'online' ? 'offline' : 'online';
  try {
    await withButtonLoading(btn, 'Updating…', async () => {
      await fetchJson('/api/rider/availability', { method: 'PATCH', body: JSON.stringify({ availability: next }) });
      toast(`Rider is now ${next}.`);
      await loadDashboard();
    });
  } catch (err) {
    if ((err as Error).message !== 'Action already in progress.') {
      toast((err as Error).message, 'error');
    }
  }
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement | null;
  if (t?.id === 'rdStopSelect') selectedStopId = t.value;
});

document.addEventListener('click', async (e) => {
  const el = (e.target as HTMLElement | null)?.closest(
    '[data-rd-tab],[data-rd-batch-status],#rdVerifyBtn,#rdLookupBtn,#rdCameraBtn,#rdStopCameraBtn,#rdRefreshBtn'
  ) as HTMLElement | null;
  if (!el) return;

  if (el.id === 'rdRefreshBtn') {
    await withButtonLoading(el as HTMLButtonElement, 'Refreshing…', () => loadDashboard());
    return;
  }

  if (el.id === 'rdStopCameraBtn') {
    stopCamera();
    setScannerState('idle');
    toast('Camera closed.', 'info');
    return;
  }

  if (el.dataset.rdBatchStatus) {
    const [batchId, status] = el.dataset.rdBatchStatus.split(':');
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Updating…', async () => {
        await fetchJson(`/api/rider/batches/${encodeURIComponent(batchId)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        });
        toast(`Batch ${batchId} updated to ${status.replace(/_/g, ' ')}.`);
        await loadDashboard();
      });
    } catch (err) {
      if ((err as Error).message !== 'Action already in progress.') {
        toast((err as Error).message, 'error');
      }
    }
    return;
  }

  if (el.id === 'rdCameraBtn') {
    const video = document.getElementById('rdCameraVideo') as HTMLVideoElement | null;
    const stopBtn = document.getElementById('rdStopCameraBtn') as HTMLButtonElement | null;
    if (!video) return;
    stopCamera();
    try {
      if (stopBtn) stopBtn.hidden = false;
      activeCameraSession = await startCameraQrScanner({
        video,
        onState: (st, msg) => setScannerState(st, msg),
        onToken: async (decodedToken) => {
          activeCameraSession = null;
          if (stopBtn) stopBtn.hidden = true;
          const input = document.getElementById('rdQrInput') as HTMLInputElement | null;
          if (input) input.value = decodedToken;
          await submitQrVerification(decodedToken, document.getElementById('rdVerifyBtn') as HTMLButtonElement | null);
        },
      });
    } catch {
      stopCamera();
      setScannerState('camera_unavailable', 'Camera unavailable — use manual token entry.');
      toast('Camera unavailable; use manual QR token entry.', 'error');
    }
    return;
  }

  if (el.id === 'rdLookupBtn') {
    const input = document.getElementById('rdLookupOrderInput') as HTMLInputElement | null;
    const orderId = input?.value.trim() || '';
    if (!orderId) {
      lookupErrorMsg = 'Enter an Order ID to look up.';
      lookupOrderResult = null;
      render();
      return;
    }
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Looking up…', async () => {
        const res = await fetchJson<{ order: RiderOrder }>(`/api/rider/orders/lookup?orderId=${encodeURIComponent(orderId)}`);
        lookupOrderResult = res.order;
        lookupErrorMsg = '';
        render();
      });
    } catch (err) {
      lookupOrderResult = null;
      lookupErrorMsg = (err as Error).message;
      toast(lookupErrorMsg, 'error');
      render();
    }
    return;
  }

  if (el.id === 'rdVerifyBtn') {
    const input = document.getElementById('rdQrInput') as HTMLInputElement | null;
    const qrToken = input?.value.trim() || '';
    const btn = el instanceof HTMLButtonElement ? el : null;
    await submitQrVerification(qrToken, btn);
  }
});

async function submitQrVerification(qrToken: string, btn: HTMLButtonElement | null): Promise<void> {
  if (scanInFlight) return;
  const clean = qrToken.trim();
  if (!clean) {
    qrOutcome = 'error';
    qrResultMsg = 'Enter or scan a QR token before verifying.';
    setScannerState('invalid_qr', 'Invalid QR');
    toast(qrResultMsg, 'error');
    render();
    return;
  }
  scanInFlight = true;
  setScannerState('verifying', 'Verifying…');
  try {
    await withButtonLoading(btn, 'Verifying…', async () => {
      const res = await fetchJson<{ order: RiderOrder }>('/api/rider/verify-qr', {
        method: 'POST',
        body: JSON.stringify({ qrToken: clean, pickupPointId: selectedStopId }),
      });
      lastVerifiedOrder = res.order;
      qrOutcome = 'success';
      qrResultMsg = `Verified handover for ${res.order.orderId} (${res.order.studentName} · ${res.order.pickupPointName}).`;
      setScannerState('delivery_verified', 'Delivery verified');
      toast('QR verified & handover complete.');
      await loadDashboard();
    });
  } catch (err) {
    const e = err as Error & { status?: number };
    if (e.message === 'Action already in progress.') return;
    const isRedeemed = e.status === 409 || /already redeemed/i.test(e.message);
    qrOutcome = isRedeemed ? 'already_redeemed' : 'error';
    qrResultMsg = e.message;
    lastVerifiedOrder = null;
    setScannerState(isRedeemed ? 'already_redeemed' : 'invalid_qr', isRedeemed ? 'Already redeemed' : 'Invalid QR');
    toast(qrResultMsg, 'error');
    render();
  } finally {
    scanInFlight = false;
  }
}

void loadDashboard();

export {};
