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

type RdTab = 'dashboard' | 'route' | 'scanner' | 'completed' | 'profile';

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

type QrOutcome = 'none' | 'success' | 'already_redeemed' | 'wrong_stop' | 'wrong_date' | 'error';

let tab: RdTab = 'dashboard';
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
  portalLabel: 'Rider Portal',
  onSelectTab: (next) => {
    tab = next as RdTab;
    if (tab !== 'scanner') stopCamera();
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
    shell.setUserProfile(data.profile.name, `${data.profile.zone || 'Campus Loop'} · ${data.availability}`);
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
        const done = currentIdx >= sIdx;
        return `<span class="cm-batch-step ${done ? 'done' : ''}">${escHtml(s.label)}</span>`;
      })
      .join('')}
  </div>`;
}

function renderBatchActionButton(batch: RiderBatch): string {
  if (batch.status === 'assigned') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-rd-batch-status="${escHtml(batch.batchId)}:picked_up">Confirm Kitchen Pickup</button>`;
  }
  if (batch.status === 'picked_up') {
    return `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-rd-batch-status="${escHtml(batch.batchId)}:in_transit">Start Hostel Route</button>`;
  }
  if (batch.status === 'in_transit') {
    return `<button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-rd-batch-status="${escHtml(batch.batchId)}:completed">Mark Batch Completed</button>`;
  }
  return `<span class="cm-pill cm-pill-green">Batch Complete</span>`;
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

  const d = data;
  const batches = d.batches || [];
  const pendingPickups = batches.filter((b) => b.status === 'assigned' || b.status === 'pending_assignment').length;

  if (tab === 'dashboard') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <span class="cm-eyebrow">Campus Delivery Shift · ${escHtml(d.profile.zone || 'North Loop')}</span>
          <h1>Welcome, ${escHtml(d.profile.name)}</h1>
          <p>Pickup Kitchen: <strong>${escHtml(d.restaurantPickup)}</strong> · Status: <strong>${escHtml(d.availability.toUpperCase())}</strong></p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-rd-tab="scanner">Open QR Scanner</button>
          <button type="button" class="cm-btn cm-btn-outline cm-btn-sm" data-rd-tab="route">View Route &amp; Batches</button>
        </div>
      </div>

      <div class="cm-kpi-grid">
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Pending Pickups</span>
          <div class="cm-kpi-value">${pendingPickups}</div>
          <span class="cm-kpi-sub">Batches awaiting kitchen pickup</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Pending Handovers</span>
          <div class="cm-kpi-value">${d.pendingDeliveries.length}</div>
          <span class="cm-kpi-sub">Awaiting QR verification</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Completed Today</span>
          <div class="cm-kpi-value">${d.completedDeliveries.length}</div>
          <span class="cm-kpi-sub">QR-verified handovers</span>
        </div>
        <div class="cm-kpi-card">
          <span class="cm-kpi-label">Total Assigned Meals</span>
          <div class="cm-kpi-value">${d.assignedMealCount}</div>
          <span class="cm-kpi-sub">${batches.length} active batch(es)</span>
        </div>
      </div>

      <div class="cm-grid-2">
        <section class="cm-card">
          <h3 style="margin:0 0 10px">Assigned Campus Loop</h3>
          <p style="margin:0 0 12px;font-size:13.5px;color:var(--cm-muted)">Collect sealed batches from <strong>${escHtml(d.restaurantPickup)}</strong> and deliver in sequence:</p>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${d.pickupPoints
              .map(
                (pp, idx) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--cm-border);border-radius:10px">
                  <div><strong>${idx + 1}. ${escHtml(pp.name)}</strong><div style="font-size:12px;color:var(--cm-muted)">${escHtml(pp.zone)}</div></div>
                  <span class="cm-pill cm-pill-blue">${escHtml(pp.batchCode)}</span>
                </div>`
              )
              .join('')}
          </div>
        </section>

        <section class="cm-card">
          <div class="cm-visual-row" style="margin-bottom:10px">
            <h3 style="margin:0">Next Pending Handovers</h3>
            <button type="button" class="cm-btn cm-btn-ghost cm-btn-sm" data-rd-tab="scanner">Scan QR</button>
          </div>
          ${
            d.pendingDeliveries.length === 0
              ? renderEmptyState('All handovers complete', 'No pending student handovers right now.')
              : `<div style="display:flex;flex-direction:column;gap:8px">
                  ${d.pendingDeliveries
                    .slice(0, 5)
                    .map(
                      (o) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--cm-border);border-radius:10px">
                        <div><strong>${escHtml(o.studentName)}</strong><div style="font-size:12px;color:var(--cm-muted)">${escHtml(o.dishName)} · ${escHtml(o.pickupPointName)}</div></div>
                        <code>${escHtml(o.orderId)}</code>
                      </div>`
                    )
                    .join('')}
                </div>`
          }
        </section>
      </div>`;
    return;
  }

  if (tab === 'route') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Active Shift, Route &amp; Batches</h1>
          <p>Pickup Kitchen: <strong>${escHtml(d.restaurantPickup)}</strong> · Loop: <strong>${escHtml(d.profile.zone || 'North Loop')}</strong></p>
        </div>
      </div>

      <section class="cm-card">
        <h3 style="margin:0 0 12px">Assigned Delivery Batches</h3>
        ${
          batches.length === 0
            ? renderEmptyState('No assigned batches yet', 'Operations Admin will assign hostel-gate batches after the 8 PM demand lock.')
            : `<div class="cm-grid-2">
                ${batches
                  .map(
                    (b) => `<article class="cm-card" style="box-shadow:none">
                      <div class="cm-visual-row">
                        <strong>Batch ${escHtml(b.batchId)}</strong>
                        <span class="cm-pill cm-pill-blue">${b.orderIds.length} meals</span>
                      </div>
                      <p style="margin:6px 0 4px;font-size:13px"><strong>Pickup:</strong> ${escHtml(b.restaurantPickup)}</p>
                      <p style="margin:0 0 10px;font-size:13px"><strong>Destination:</strong> ${escHtml(b.pickupPointName)} · ${escHtml(b.mealDate)}</p>
                      ${formatBatchStep(b)}
                      <div style="margin-top:12px">${renderBatchActionButton(b)}</div>
                    </article>`
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="cm-card">
        <h3 style="margin:0 0 12px">Pending Meal Handovers (${d.pendingDeliveries.length})</h3>
        ${
          d.pendingDeliveries.length === 0
            ? renderEmptyState('No pending handovers', 'All assigned student meals have been delivered.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order</th><th>Student</th><th>Dish</th><th>Pickup Stop</th><th>Slot</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.pendingDeliveries
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td><strong>${escHtml(o.studentName)}</strong></td>
                          <td>${escHtml(o.dishName)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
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
    return;
  }

  if (tab === 'scanner') {
    const outcomeBanner =
      qrOutcome === 'success'
        ? `<div class="cm-alert-success" role="status">${escHtml(qrResultMsg)}</div>`
        : qrOutcome === 'already_redeemed'
          ? `<div class="cm-alert-error" role="alert"><strong>Already Redeemed:</strong> ${escHtml(qrResultMsg)}</div>`
          : qrOutcome === 'wrong_stop'
            ? `<div class="cm-alert-error" role="alert"><strong>Wrong Pickup Stop:</strong> ${escHtml(qrResultMsg)}</div>`
            : qrOutcome === 'wrong_date'
              ? `<div class="cm-alert-error" role="alert"><strong>Wrong Meal Date:</strong> ${escHtml(qrResultMsg)}</div>`
              : qrOutcome === 'error'
                ? `<div class="cm-alert-error" role="alert"><strong>Invalid QR:</strong> ${escHtml(qrResultMsg)}</div>`
                : '';

    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>QR Meal Pass Scanner &amp; Handover</h1>
          <p>Validate student QR meal passes at the selected hostel gate. Duplicate scans are rejected by backend validation.</p>
        </div>
      </div>

      <section class="cm-card">
        <div class="cm-grid-2">
          <div>
            <label class="cm-field" for="rdStopSelect">
              <span>Current Hostel Pickup Stop</span>
              <select id="rdStopSelect" class="cm-select">
                ${d.pickupPoints.map((pp) => `<option value="${escHtml(pp.id)}" ${pp.id === selectedStopId ? 'selected' : ''}>${escHtml(pp.name)} (${escHtml(pp.batchCode)})</option>`).join('')}
              </select>
            </label>

            <label class="cm-field" for="rdQrInput">
              <span>Student QR Token (Scan or Enter Manually)</span>
              <input id="rdQrInput" class="cm-input" placeholder="CMK-20261221-ORD-1001-..." autocomplete="off" />
            </label>

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
              <button type="button" id="rdVerifyBtn" class="cm-btn cm-btn-primary">Verify &amp; Record Handover</button>
              <button type="button" id="rdCameraBtn" class="cm-btn cm-btn-outline">Open Camera Scanner</button>
              <button type="button" id="rdStopCameraBtn" class="cm-btn cm-btn-ghost" hidden>Stop Camera</button>
            </div>
          </div>

          <div>
            <video id="rdCameraVideo" playsinline muted style="width:100%;max-height:220px;border-radius:14px;background:#171717;display:none;margin-bottom:10px"></video>
            ${outcomeBanner || renderEmptyState('Ready to scan', 'Select your current hostel stop and scan or paste a student QR meal pass token.')}
          </div>
        </div>
      </section>`;
    return;
  }

  if (tab === 'completed') {
    canvas.innerHTML = `
      <div class="cm-page-head">
        <div>
          <h1>Delivery History</h1>
          <p>Completed QR-verified student meal handovers.</p>
        </div>
      </div>

      <section class="cm-card">
        ${
          d.completedDeliveries.length === 0
            ? renderEmptyState('No completed handovers yet', 'Verified student meal handovers will appear here.')
            : `<div class="cm-table-wrap">
                <table class="cm-table">
                  <thead><tr><th>Order ID</th><th>Student</th><th>Dish</th><th>Pickup Stop</th><th>Verified At</th><th>Status</th></tr></thead>
                  <tbody>
                    ${d.completedDeliveries
                      .map(
                        (o) => `<tr>
                          <td><code>${escHtml(o.orderId)}</code></td>
                          <td><strong>${escHtml(o.studentName)}</strong></td>
                          <td>${escHtml(o.dishName)}</td>
                          <td>${escHtml(o.pickupPointName)}</td>
                          <td>${escHtml(o.qrVerifiedAt ? new Date(o.qrVerifiedAt).toLocaleString() : 'Verified')}</td>
                          <td><span class="cm-pill cm-pill-green">Verified Handover</span></td>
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
        <h1>Rider Profile &amp; Settings</h1>
        <p>Manage availability, assigned campus loop, and account security.</p>
      </div>
    </div>
    <div class="cm-grid-2">
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Rider Details</h3>
        <div style="display:flex;flex-direction:column;gap:10px">
          <div><span class="cm-kpi-label">Name</span><div style="font-weight:700">${escHtml(d.profile.name)}</div></div>
          <div><span class="cm-kpi-label">Email</span><div style="font-weight:700">${escHtml(d.profile.email)}</div></div>
          <div><span class="cm-kpi-label">Rider ID</span><div><code>${escHtml(d.profile.id)}</code></div></div>
          <div><span class="cm-kpi-label">Assigned Loop</span><div style="font-weight:700">${escHtml(d.profile.zone || 'North Loop')}</div></div>
        </div>
      </section>
      <section class="cm-card">
        <h3 style="margin:0 0 12px">Shift &amp; Availability</h3>
        <p style="color:var(--cm-muted);margin:0 0 14px">Toggle your availability using the Online/Offline button in the header.</p>
        <a class="cm-btn cm-btn-outline cm-btn-sm" href="/login/rider">Password &amp; Recovery</a>
      </section>
    </div>`;
}

document.getElementById('rdLogoutBtn')?.addEventListener('click', async () => {
  stopCamera();
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login/rider';
});

document.getElementById('rdAvailBtn')?.addEventListener('click', async () => {
  if (!data) return;
  const next = data.availability === 'online' ? 'offline' : 'online';
  const availBtn = document.getElementById('rdAvailBtn') as HTMLButtonElement | null;
  try {
    await withButtonLoading(availBtn, 'Updating…', async () => {
      await fetchJson('/api/rider/availability', { method: 'PATCH', body: JSON.stringify({ availability: next }) });
      toast(`Availability set to ${next}.`);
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
    '[data-rd-tab],[data-rd-batch-status],#rdVerifyBtn,#rdCameraBtn,#rdStopCameraBtn'
  ) as HTMLElement | null;
  if (!el) return;

  if (el.dataset.rdTab) {
    tab = el.dataset.rdTab as RdTab;
    if (tab !== 'scanner') stopCamera();
    render();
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
      const msg = e.message;
      if (e.status === 409 || /already redeemed/i.test(msg)) qrOutcome = 'already_redeemed';
      else if (/pickup stop|pickup point/i.test(msg)) qrOutcome = 'wrong_stop';
      else if (/date/i.test(msg)) qrOutcome = 'wrong_date';
      else qrOutcome = 'error';
      qrResultMsg = msg;
      toast(qrResultMsg, 'error');
      render();
    }
  }
});

void loadDashboard();

export {};
