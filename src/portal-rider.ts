import { escHtml } from './ui/a11y.js';
import { initPortalShell } from './ui/portal-shell.js';
import { animatePanelEnter, bindSpringButtons } from './visual/motion-system.js';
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

interface RiderDashboardData {
  profile: { id: string; name: string; email: string; zone?: string };
  availability: 'online' | 'offline';
  restaurantPickup: string;
  pickupPoints: Array<{ id: string; name: string; zone: string; batchCode: string }>;
  assignedMealCount: number;
  batches?: RiderBatch[];
  pendingDeliveries: RiderOrder[];
  completedDeliveries: RiderOrder[];
}

type QrOutcome = 'none' | 'success' | 'already_redeemed' | 'error';

let tab: 'route' | 'completed' = 'route';
let data: RiderDashboardData | null = null;
let selectedStopId = '';
let qrResultMsg = '';
let qrOutcome: QrOutcome = 'none';
let activeCameraStream: MediaStream | null = null;
let activeScanTimer: number | null = null;

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  showToast(document.getElementById('rdToast'), msg, type);
}

const shell = initPortalShell({
  navButtonSelector: '[data-rd-tab]',
  tabAttribute: 'data-rd-tab',
  onSelectTab: (next) => {
    tab = next as 'route' | 'completed';
    if (tab !== 'route') stopCamera();
    render();
  },
});

function stopCamera(): void {
  if (activeScanTimer !== null) {
    window.clearInterval(activeScanTimer);
    activeScanTimer = null;
  }
  if (activeCameraStream) {
    activeCameraStream.getTracks().forEach((t) => t.stop());
    activeCameraStream = null;
  }
  const video = document.getElementById('rdCameraVideo') as HTMLVideoElement | null;
  const stopBtn = document.getElementById('rdStopCameraBtn') as HTMLButtonElement | null;
  if (video) {
    video.srcObject = null;
    video.style.display = 'none';
  }
  if (stopBtn) stopBtn.hidden = true;
}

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
        <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" id="rdRefreshBtn">Refresh Route</button>
      </div>
    </section>

    <div class="cm-grid-3">
      <div class="cm-card">
        <span class="cm-eyebrow">Pending Pickups</span>
        <h3>${batches.filter((b) => b.status === 'assigned').length}</h3>
        <p>Batches awaiting kitchen pickup</p>
      </div>
      <div class="cm-card">
        <span class="cm-eyebrow">Pending Handovers</span>
        <h3>${data.pendingDeliveries.length}</h3>
        <p>Students waiting at ${data.pickupPoints.length} stops</p>
      </div>
      <div class="cm-card">
        <span class="cm-eyebrow">Completed Today</span>
        <h3>${data.completedDeliveries.length}</h3>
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
      <h3 style="margin:0 0 6px">Backend-Validated QR Handover</h3>
      <p style="margin:0 0 14px;color:var(--cm-muted);font-size:13.5px">
        Select your current hostel stop and scan or enter the student's QR token. Invalid, already-redeemed, cancelled, wrong-date, or wrong-stop passes are rejected atomically.
      </p>
      ${qrResultMsg ? `<div class="${qrBannerClass}" role="alert">${escHtml(qrResultMsg)}</div>` : ''}
      <div class="cm-qr-controls">
        <label class="cm-field" for="rdStopSelect" style="margin:0">
          <span>Current Pickup Stop</span>
          <select id="rdStopSelect" class="cm-select">
            ${data.pickupPoints
              .map((pp) => `<option value="${escHtml(pp.id)}" ${selectedStopId === pp.id ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.batchCode)})</option>`)
              .join('')}
          </select>
        </label>
        <label class="cm-field" for="rdQrInput" style="margin:0">
          <span>Student QR Token</span>
          <input id="rdQrInput" class="cm-input" placeholder="CMK-YYYYMMDD-ORD-..." autocomplete="off" />
        </label>
        <div class="cm-qr-btns">
          <button type="button" class="cm-btn cm-btn-primary" id="rdVerifyBtn">Verify &amp; Handover</button>
          <button type="button" class="cm-btn cm-btn-outline" id="rdCameraBtn">Camera Scan</button>
          <button type="button" class="cm-btn cm-btn-danger" id="rdStopCameraBtn" hidden>Stop Camera</button>
        </div>
      </div>
      <video id="rdCameraVideo" style="display:none;width:100%;max-width:340px;margin-top:12px;border-radius:12px;border:1px solid var(--cm-border)" playsinline muted></video>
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
    '[data-rd-tab],[data-rd-batch-status],#rdVerifyBtn,#rdCameraBtn,#rdStopCameraBtn,#rdRefreshBtn'
  ) as HTMLElement | null;
  if (!el) return;

  if (el.id === 'rdRefreshBtn') {
    await withButtonLoading(el as HTMLButtonElement, 'Refreshing…', () => loadDashboard());
    return;
  }

  if (el.id === 'rdStopCameraBtn') {
    stopCamera();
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
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      toast('Camera API unavailable; use manual QR token entry.', 'error');
      return;
    }
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      activeCameraStream = stream;
      video.srcObject = stream;
      video.style.display = 'block';
      if (stopBtn) stopBtn.hidden = false;
      await video.play();

      const BD = (
        window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (v: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
          };
        }
      ).BarcodeDetector;
      if (!BD) {
        toast('Camera opened; auto-decode unsupported in this browser — enter token manually or click Stop Camera.', 'info');
        return;
      }
      const detector = new BD({ formats: ['qr_code'] });
      activeScanTimer = window.setInterval(async () => {
        if (!activeCameraStream || video.style.display === 'none') {
          stopCamera();
          return;
        }
        const codes = await detector.detect(video).catch(() => []);
        if (codes.length > 0 && codes[0].rawValue) {
          stopCamera();
          const input = document.getElementById('rdQrInput') as HTMLInputElement | null;
          if (input) input.value = codes[0].rawValue;
          document.getElementById('rdVerifyBtn')?.click();
        }
      }, 450);
    } catch {
      stopCamera();
      toast('Camera permission denied; use manual QR token entry.', 'error');
    }
    return;
  }

  if (el.id === 'rdVerifyBtn') {
    const input = document.getElementById('rdQrInput') as HTMLInputElement | null;
    const qrToken = input?.value.trim() || '';
    if (!qrToken) {
      qrOutcome = 'error';
      qrResultMsg = 'Enter or scan a QR token before verifying.';
      toast(qrResultMsg, 'error');
      render();
      return;
    }
    const btn = el instanceof HTMLButtonElement ? el : null;
    try {
      await withButtonLoading(btn, 'Verifying…', async () => {
        const res = await fetchJson<{ order: RiderOrder }>('/api/rider/verify-qr', {
          method: 'POST',
          body: JSON.stringify({ qrToken, pickupPointId: selectedStopId }),
        });
        qrOutcome = 'success';
        qrResultMsg = `Verified handover for ${res.order.orderId} (${res.order.studentName} · ${res.order.pickupPointName}).`;
        toast('QR verified & handover complete.');
        await loadDashboard();
      });
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.message === 'Action already in progress.') return;
      const isRedeemed = e.status === 409 || /already redeemed/i.test(e.message);
      qrOutcome = isRedeemed ? 'already_redeemed' : 'error';
      qrResultMsg = e.message;
      toast(qrResultMsg, 'error');
      render();
    }
  }
});

void loadDashboard();

export {};
