import { initSwiggyMcpCentre, refreshMcpCentreData, renderSwiggyMcpCentre, setMcpSubTab } from './mcp-centre.js';
import { escHtml, setAriaExpanded } from './ui/a11y.js';
import { mountIcons } from './ui/icons.js';
import { withButtonLoading } from './ui/view-states.js';
import { animatePanelEnter, animateSidebarEntrance } from './visual/motion-system.js';

type SaView =
  | 'overview'
  | 'financials'
  | 'mcp'
  | 'discovery'
  | 'partners'
  | 'menus'
  | 'users'
  | 'orders'
  | 'integrations'
  | 'settings'
  | 'qr-audit'
  | 'audit';

interface SaUser {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'rider' | 'restaurant' | 'admin';
  status: 'active' | 'suspended';
  campusZone: string;
  lastActiveAt: string;
}

interface SaAuditLog {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  outcome: 'success' | 'failure' | 'blocked';
  ip: string;
  detail: string;
}

interface SaSettings {
  campusName: string;
  cutoffTime: string;
  maxBatchCapacity: number;
  maintenanceMode: boolean;
  requirePartnerApprovalBeforeSync: boolean;
  updatedAt: string;
}

interface SaDbHealth {
  mode: 'postgres' | 'json';
  connected: boolean;
  latencyMs?: number;
  error?: string;
}

interface SaOverview {
  mcp: {
    endpoint: string;
    authenticated: boolean;
    authMode: string | null;
    tokenExpiresAt: string | null;
    sessionActive: boolean;
    lastError: string | null;
    tools: Array<{ name: string; description?: string }>;
  };
  partnersCount: number;
  approvedPartnersCount: number;
  shortlistedCount: number;
  publishedMenusCount: number;
  usersByRole: { student: number; rider: number; restaurant: number; admin: number };
  auditCount: number;
  mcpLogsCount: number;
  settings: SaSettings;
}

const VIEW_TITLES: Record<SaView, string> = {
  overview: 'Overview',
  financials: 'Consolidated Financial Control Centre',
  mcp: 'Swiggy MCP Centre',
  discovery: 'Restaurant Discovery',
  partners: 'Partner Management',
  menus: 'Menu Management',
  users: 'User Management',
  orders: 'Order Monitoring',
  integrations: 'Integrations',
  settings: 'System Settings',
  'qr-audit': 'QR & Delivery Audit',
  audit: 'Security & Audit Logs',
};

const saState = {
  view: 'overview' as SaView,
  username: '',
  expiresAt: '',
  overview: null as SaOverview | null,
  dbHealth: null as SaDbHealth | null,
  users: [] as SaUser[],
  userRoleFilter: 'all' as 'all' | 'student' | 'rider' | 'restaurant' | 'admin',
  userSearch: '',
  ordersData: null as {
    cutoffTime: string;
    maxBatchCapacity: number;
    approvedPartners: Array<{
      partnerId: string;
      restaurantName: string;
      swiggyRestaurantId: string;
      operatingSlots: { cutoffTime: string; dispatchWindow: string; maxBatchCapacity: number };
    }>;
    syncedMenus: Record<string, { publishedItems: unknown[]; lastPublishedAt?: string }>;
    note: string;
  } | null,
  settings: null as SaSettings | null,
  auditLogs: [] as SaAuditLog[],
  auditSearch: '',
  auditOutcome: 'all' as 'all' | 'success' | 'failure' | 'blocked',
  financials: null as {
    pricingVersion: number;
    summary: {
      eligibleMeals: number;
      deliveredMeals: number;
      grossMealRevenueInr: number;
      addonRevenueInr: number;
      gmvInr: number;
      averageSellingPriceInr: number;
      swiggyCommissionRevenueInr: number;
      partnerPayoutInr: number;
      deliveryCostInr: number;
      walletMcpReserveInr: number;
      swiggyNetContributionCm1Inr: number;
      fixedMonthlyOpsAssumedInr: number;
      breakEvenMealsPerMonth: number;
      projectedMonthlySwiggyCm1Inr: number;
      projectedMonthlyEbitdaInr: number;
    };
    byCampus: Array<{ campus: string; meals: number; gmvInr: number }>;
    byRestaurant: Array<{
      restaurantId: string;
      meals: number;
      gmvInr: number;
      partnerPayoutInr: number;
      swiggyCommissionInr: number;
      swiggyCm1Inr: number;
    }>;
    pricingConfig: {
      version: number;
      standardMealInr: number;
      singleNightTrialInr: number;
      monthlyMealRateInr: number;
      addons: { none: number; egg: number; chicken: number };
      plans: Record<string, { id: string; name: string; meals: number; days: number; priceInr: number; perMealInr: number }>;
      unitEconomics: {
        foodCogsInr: number;
        packagingQrInr: number;
        utilitiesSpoilageInr: number;
        partnerNetPayoutInr: number;
        partnerCm1Inr: number;
        swiggyCommissionInr: number;
        deliveryCostPilotInr: number;
        walletMcpRefundReserveInr: number;
        swiggyNetCm1Inr: number;
        fixedMonthlyOpsInr: number;
      };
    };
    versionHistory: Array<{ version: number; updatedAt: string; updatedBy: string; note: string }>;
    financialAuditLogs: Array<{ id: string; timestamp: string; actor: string; action: string; outcome: string; detail: string }>;
  } | null,
  qrAudit: null as {
    summary: {
      totalPasses: number;
      activePasses: number;
      redeemedPasses: number;
      revokedPasses: number;
      expiredPasses: number;
      rejectedAttempts: number;
      duplicateAttempts: number;
      invalidAttempts: number;
      overrideEvents: number;
    };
    passes: Array<{
      passId: string;
      orderId: string;
      studentId: string;
      tokenPrefix: string;
      mealDate: string;
      slotId: string;
      batchId: string | null;
      pickupPointId: string;
      status: string;
      validUntil: string;
      redeemedByRiderId: string | null;
    }>;
    events: Array<{
      eventId: string;
      orderId: string | null;
      passId: string | null;
      studentId: string | null;
      riderId: string | null;
      actorId: string | null;
      result: string;
      errorCode: string | null;
      failureReason: string | null;
      correlationId: string;
      createdAt: string;
    }>;
  } | null,
  viewError: '',
};

const esc = escHtml;

function toast(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
  const el = document.getElementById('saToast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${type} show`;
  setTimeout(() => el.classList.remove('show'), 3200);
}

async function saFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  if (res.status === 401) {
    window.location.href = '/super-admin/login';
    throw new Error('Unauthorized');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function loadViewData(view: SaView): Promise<void> {
  saState.viewError = '';
  if (view === 'overview' || view === 'integrations') {
    const [ov, dbRes] = await Promise.all([
      saFetch<SaOverview>('/api/super-admin/overview'),
      fetch('/api/health/db').then((r) => r.json() as Promise<SaDbHealth>).catch(() => null),
    ]);
    saState.overview = ov;
    if (dbRes) saState.dbHealth = dbRes;
  } else if (view === 'mcp' || view === 'discovery' || view === 'partners' || view === 'menus') {
    await refreshMcpCentreData();
  } else if (view === 'users') {
    const res = await saFetch<{ users: SaUser[] }>('/api/super-admin/users');
    saState.users = res.users;
  } else if (view === 'orders') {
    saState.ordersData = await saFetch('/api/super-admin/orders');
  } else if (view === 'settings') {
    const res = await saFetch<{ settings: SaSettings }>('/api/super-admin/settings');
    saState.settings = res.settings;
  } else if (view === 'financials') {
    saState.financials = await saFetch('/api/super-admin/financials');
  } else if (view === 'qr-audit') {
    saState.qrAudit = await saFetch('/api/super-admin/qr-audit');
  } else if (view === 'audit') {
    const res = await saFetch<{ logs: SaAuditLog[] }>('/api/super-admin/audit-logs');
    saState.auditLogs = res.logs;
  }
}

function renderOverview(): string {
  const ov = saState.overview;
  if (!ov) return '<div class="sa-card"><p class="sa-muted">Loading overview…</p></div>';
  const totalUsers =
    ov.usersByRole.student + ov.usersByRole.rider + ov.usersByRole.restaurant + ov.usersByRole.admin;
  const db = saState.dbHealth;

  return `
    <section class="sa-hero" aria-label="Super Admin control header">
      <div>
        <span class="sa-eyebrow">Enterprise Super Admin · Privileged Boundary</span>
        <h2 style="margin:2px 0 4px;font-size:21px">${esc(ov.settings.campusName)}</h2>
        <p class="sa-muted">
          Session: <strong>${esc(saState.username)}</strong>
          ${saState.expiresAt ? ` · Expires ${new Date(saState.expiresAt).toLocaleString()}` : ''}
          · Maintenance: <strong>${ov.settings.maintenanceMode ? 'ON' : 'OFF'}</strong>
        </p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="${db?.connected ? 'sa-pill-ok' : 'sa-pill-warn'}">
          DB: ${esc(db?.mode || 'postgres')} ${db?.connected ? `(${db.latencyMs ?? 0}ms)` : '(check)'}
        </span>
        <button type="button" class="sa-btn sa-btn-ghost" id="saRefreshOverviewBtn">Refresh</button>
      </div>
    </section>

    <div class="sa-kpi-grid">
      <div class="sa-card sa-kpi-card">
        <span>Total Managed Users</span>
        <strong>${totalUsers}</strong>
        <small>${ov.usersByRole.student} Students · ${ov.usersByRole.rider} Riders · ${ov.usersByRole.restaurant} Kitchens · ${ov.usersByRole.admin} Admins</small>
      </div>
      <div class="sa-card sa-kpi-card">
        <span>Swiggy MCP Status</span>
        <strong>${ov.mcp.sessionActive ? 'Connected' : ov.mcp.authenticated ? 'Auth Ready' : 'Disconnected'}</strong>
        <small>${ov.mcp.tools.length} tools · ${ov.mcpLogsCount} MCP calls logged</small>
      </div>
      <div class="sa-card sa-kpi-card">
        <span>Campus Partners &amp; Dishes</span>
        <strong>${ov.approvedPartnersCount} / ${ov.partnersCount}</strong>
        <small>${ov.publishedMenusCount} published dishes (${ov.shortlistedCount} shortlisted)</small>
      </div>
      <div class="sa-card sa-kpi-card">
        <span>Security &amp; Audit Events</span>
        <strong>${ov.auditCount}</strong>
        <small>Cutoff ${esc(ov.settings.cutoffTime)} · Batch cap ${ov.settings.maxBatchCapacity}</small>
      </div>
    </div>

    <div class="sa-card">
      <div class="smcp-section-head">
        <div>
          <h3>Privileged Controls</h3>
          <p class="sa-muted">All mutations require a verified Super Admin session and write to Security &amp; Audit Logs.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="sa-btn sa-btn-ghost" data-sa-goto="users">User Management</button>
          <button type="button" class="sa-btn sa-btn-ghost" data-sa-goto="settings">System Settings</button>
          <button type="button" class="sa-btn sa-btn-ghost" data-sa-goto="audit">Audit Logs</button>
          <button type="button" class="sa-btn sa-btn-primary" data-sa-goto="mcp">Swiggy MCP</button>
        </div>
      </div>
    </div>`;
}

function renderUsers(): string {
  const q = saState.userSearch.trim().toLowerCase();
  const filtered = saState.users.filter((u) => {
    if (saState.userRoleFilter !== 'all' && u.role !== saState.userRoleFilter) return false;
    if (q && !`${u.id} ${u.name} ${u.email} ${u.campusZone}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const roles: Array<'all' | 'student' | 'rider' | 'restaurant' | 'admin'> = ['all', 'student', 'rider', 'restaurant', 'admin'];

  return `<div class="sa-card">
    <div class="smcp-section-head">
      <div>
        <h3>User &amp; Access Management (${filtered.length} of ${saState.users.length})</h3>
        <p class="sa-muted">Manage Student, Rider, Restaurant, and Administrator accounts. Passwords are never exposed.</p>
      </div>
      <div class="smcp-rest-actions">
        ${roles
          .map(
            (r) =>
              `<button type="button" class="smcp-filter-chip ${saState.userRoleFilter === r ? 'active' : ''}" data-sa-user-role="${r}">${r.toUpperCase()}</button>`
          )
          .join('')}
      </div>
    </div>
    <div class="sa-filter-bar">
      <input id="saUserSearch" class="sa-input" style="min-width:240px" placeholder="Search ID, name, email, zone…" value="${esc(saState.userSearch)}" aria-label="Search users" />
    </div>
    ${
      filtered.length === 0
        ? '<div class="sa-state-empty">No user accounts match the current role filter or search query.</div>'
        : `<div class="sa-table-wrap">
            <table class="sa-table">
              <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th><th>Zone</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${filtered
                  .map(
                    (u) => `<tr>
                      <td><code>${esc(u.id)}</code></td>
                      <td><strong>${esc(u.name)}</strong></td>
                      <td>${esc(u.email)}</td>
                      <td>${esc(u.role)}</td>
                      <td>${esc(u.campusZone)}</td>
                      <td><span class="${u.status === 'active' ? 'sa-pill-ok' : 'sa-pill-bad'}">${esc(u.status)}</span></td>
                      <td>
                        <button type="button" class="sa-btn sa-btn-ghost" data-sa-toggle-user="${esc(u.id)}:${u.status === 'active' ? 'suspended' : 'active'}">
                          ${u.status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
    }
  </div>`;
}

function renderOrders(): string {
  const od = saState.ordersData;
  if (!od) return '<div class="sa-card"><p class="sa-muted">Loading order &amp; batch readiness…</p></div>';
  return `<div class="sa-card">
    <h3>Order &amp; Batch Slot Readiness</h3>
    <p class="sa-muted">${esc(od.note)}</p>
    <div class="smcp-sync-stats" style="margin-top:14px">
      <div><span>Meal Slot Cutoff</span><strong>${esc(od.cutoffTime)}</strong></div>
      <div><span>Max Batch Capacity</span><strong>${od.maxBatchCapacity} meals/batch</strong></div>
      <div><span>Approved Partner Kitchens</span><strong>${od.approvedPartners.length}</strong></div>
      <div><span>QR Verification</span><strong>Enabled (Atomic Single-Use)</strong></div>
    </div>
    <div class="sa-table-wrap">
      <table class="sa-table">
        <thead><tr><th>Partner ID</th><th>Restaurant</th><th>Swiggy ID</th><th>Dispatch Window</th><th>Published Dishes</th></tr></thead>
        <tbody>
          ${
            od.approvedPartners.length === 0
              ? '<tr><td colspan="5" class="sa-muted">No approved partners yet. Approve a partner in Partner Management to monitor batch readiness.</td></tr>'
              : od.approvedPartners
                  .map((p) => {
                    const pubCount = od.syncedMenus[p.partnerId]?.publishedItems?.length || 0;
                    return `<tr>
                      <td><code>${esc(p.partnerId)}</code></td>
                      <td><strong>${esc(p.restaurantName)}</strong></td>
                      <td><code>${esc(p.swiggyRestaurantId)}</code></td>
                      <td>${esc(p.operatingSlots.dispatchWindow)}</td>
                      <td>${pubCount}</td>
                    </tr>`;
                  })
                  .join('')
          }
        </tbody>
      </table>
    </div>
  </div>`;
}

function renderIntegrations(): string {
  const mcp = saState.overview?.mcp;
  if (!mcp) return '<div class="sa-card"><p class="sa-muted">Loading integration status…</p></div>';
  const db = saState.dbHealth;
  return `<div class="sa-card">
    <div class="smcp-section-head">
      <div>
        <h3>Swiggy Food MCP &amp; Database Integrations</h3>
        <p class="sa-muted">Single shared OAuth 2.1 + PKCE backend integration and Neon PostgreSQL pool. Tokens and DB URLs are never exposed to the browser.</p>
      </div>
      <button type="button" class="sa-btn sa-btn-primary" data-sa-goto="mcp">Open MCP Controls</button>
    </div>
    <div class="smcp-sync-stats">
      <div><span>MCP Endpoint</span><strong>${esc(mcp.endpoint)}</strong></div>
      <div><span>OAuth Status</span><strong>${mcp.authenticated ? `Authenticated (${esc(mcp.authMode)})` : 'Disconnected'}</strong></div>
      <div><span>Token Expiry</span><strong>${mcp.tokenExpiresAt ? new Date(mcp.tokenExpiresAt).toLocaleString() : 'N/A'}</strong></div>
      <div><span>Database Health</span><strong>${db ? `${esc(db.mode)} · ${db.connected ? 'Connected' : 'Error'}` : 'Unknown'}</strong></div>
    </div>
    ${mcp.lastError ? `<div class="sa-alert-error" role="alert">${esc(mcp.lastError)}</div>` : ''}
  </div>`;
}

function renderSettings(): string {
  const s = saState.settings;
  if (!s) return '<div class="sa-card"><p class="sa-muted">Loading settings…</p></div>';
  return `<div class="sa-card">
    <h3>System Settings</h3>
    <p class="sa-muted">Changes are persisted server-side in Neon PostgreSQL and recorded in Security &amp; Audit Logs.</p>
    <div class="sa-settings-grid">
      <label class="sa-field" for="setCampusName"><span>Campus Name</span><input id="setCampusName" value="${esc(s.campusName)}" /></label>
      <label class="sa-field" for="setCutoff"><span>8 PM Skip / Cutoff Time</span><input id="setCutoff" value="${esc(s.cutoffTime)}" /></label>
      <label class="sa-field" for="setBatchCap"><span>Max Batch Capacity</span><input id="setBatchCap" type="number" min="1" max="500" value="${s.maxBatchCapacity}" /></label>
      <label class="sa-field" for="setLastUpdated"><span>Last Updated</span><input id="setLastUpdated" value="${new Date(s.updatedAt).toLocaleString()}" disabled /></label>
    </div>
    <div style="display:flex;gap:16px;flex-wrap:wrap;margin:14px 0">
      <label class="smcp-toggle"><input id="setMaint" type="checkbox" ${s.maintenanceMode ? 'checked' : ''} /><span>Maintenance Mode</span></label>
      <label class="smcp-toggle"><input id="setApprovalGate" type="checkbox" ${s.requirePartnerApprovalBeforeSync ? 'checked' : ''} /><span>Require Partner Approval Before Menu Sync</span></label>
    </div>
    <button type="button" class="sa-btn sa-btn-primary" id="saveSettingsBtn">Save System Settings</button>
  </div>`;
}

function renderAudit(): string {
  const q = saState.auditSearch.trim().toLowerCase();
  const filtered = saState.auditLogs.filter((l) => {
    if (saState.auditOutcome !== 'all' && l.outcome !== saState.auditOutcome) return false;
    if (q && !`${l.actor} ${l.action} ${l.ip} ${l.detail}`.toLowerCase().includes(q)) return false;
    return true;
  });

  return `<div class="sa-card">
    <div class="smcp-section-head">
      <div>
        <h3>Security &amp; Audit Logs (${filtered.length} of ${saState.auditLogs.length})</h3>
        <p class="sa-muted">Restricted to Super Admin. Captures authentication, rate limits, MCP changes, partner approvals, and config updates.</p>
      </div>
      <button type="button" class="sa-btn sa-btn-ghost" data-sa-refresh-audit="1">Refresh</button>
    </div>
    <div class="sa-filter-bar">
      <input id="saAuditSearch" class="sa-input" style="min-width:240px" placeholder="Search actor, action, IP, detail…" value="${esc(saState.auditSearch)}" aria-label="Search audit logs" />
      <select id="saAuditOutcome" class="sa-input" aria-label="Filter audit logs by outcome">
        <option value="all" ${saState.auditOutcome === 'all' ? 'selected' : ''}>All Outcomes</option>
        <option value="success" ${saState.auditOutcome === 'success' ? 'selected' : ''}>Success</option>
        <option value="failure" ${saState.auditOutcome === 'failure' ? 'selected' : ''}>Failure</option>
        <option value="blocked" ${saState.auditOutcome === 'blocked' ? 'selected' : ''}>Blocked</option>
      </select>
    </div>
    ${
      filtered.length === 0
        ? '<div class="sa-state-empty">No matching security audit events found.</div>'
        : `<div class="sa-table-wrap">
            <table class="sa-table">
              <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Outcome</th><th>IP</th><th>Detail</th></tr></thead>
              <tbody>
                ${filtered
                  .map(
                    (l) => `<tr>
                      <td>${new Date(l.timestamp).toLocaleString()}</td>
                      <td><strong>${esc(l.actor)}</strong></td>
                      <td><code>${esc(l.action)}</code></td>
                      <td><span class="${l.outcome === 'success' ? 'sa-pill-ok' : l.outcome === 'blocked' ? 'sa-pill-warn' : 'sa-pill-bad'}">${esc(l.outcome)}</span></td>
                      <td><code>${esc(l.ip)}</code></td>
                      <td>${esc(l.detail)}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
    }
  </div>`;
}

function renderFinancials(): string {
  const f = saState.financials;
  if (!f) return '<div class="sa-card"><p class="sa-muted">Loading financial control centre…</p></div>';
  const s = f.summary;
  const pc = f.pricingConfig;
  const ue = pc.unitEconomics;

  return `
    <div class="sa-kpi-grid">
      <div class="sa-kpi-card"><span>Consolidated GMV</span><strong>₹${s.gmvInr.toLocaleString('en-IN')}</strong><small>Meals: ₹${s.grossMealRevenueInr.toLocaleString('en-IN')} · Add-ons: ₹${s.addonRevenueInr.toLocaleString('en-IN')}</small></div>
      <div class="sa-kpi-card"><span>Swiggy Commission Rev</span><strong>₹${s.swiggyCommissionRevenueInr.toLocaleString('en-IN')}</strong><small>${s.eligibleMeals} eligible meals · ASP ₹${s.averageSellingPriceInr.toFixed(2)}</small></div>
      <div class="sa-kpi-card"><span>Swiggy Net CM1</span><strong>₹${s.swiggyNetContributionCm1Inr.toLocaleString('en-IN')}</strong><small>₹${ue.swiggyNetCm1Inr.toFixed(2)}/meal · Rider cost: ₹${s.deliveryCostInr.toFixed(2)}</small></div>
      <div class="sa-kpi-card"><span>Projected Monthly EBITDA</span><strong>₹${s.projectedMonthlyEbitdaInr.toLocaleString('en-IN')}</strong><small>Break-even: ${s.breakEvenMealsPerMonth} meals/mo (Fixed ops ₹${ue.fixedMonthlyOpsInr.toLocaleString('en-IN')})</small></div>
    </div>

    <div class="sa-grid-2" style="margin-top:16px">
      <section class="sa-card">
        <h3 style="margin:0 0 10px">Campus-Wise &amp; Restaurant-Wise Performance</h3>
        <div class="sa-table-wrap">
          <table class="sa-table">
            <thead><tr><th>Segment</th><th>Meals</th><th>GMV</th><th>Payout / Comm.</th></tr></thead>
            <tbody>
              ${f.byCampus.map((c) => `<tr><td>Campus: <strong>${esc(c.campus)}</strong></td><td>${c.meals}</td><td>₹${c.gmvInr.toLocaleString('en-IN')}</td><td>—</td></tr>`).join('')}
              ${f.byRestaurant.map((r) => `<tr><td>Kitchen: <code>${esc(r.restaurantId)}</code></td><td>${r.meals}</td><td>₹${r.gmvInr.toLocaleString('en-IN')}</td><td>Payout ₹${r.partnerPayoutInr.toLocaleString('en-IN')} · Comm ₹${r.swiggyCommissionInr.toLocaleString('en-IN')}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="sa-card">
        <h3 style="margin:0 0 10px">Active Subscription Catalogue (v${pc.version})</h3>
        <div class="sa-table-wrap">
          <table class="sa-table">
            <thead><tr><th>Plan</th><th>Meals</th><th>Days</th><th>Total</th><th>Rate/Meal</th></tr></thead>
            <tbody>
              ${Object.values(pc.plans).map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${p.meals}</td><td>${p.days}</td><td>₹${p.priceInr}</td><td>₹${p.perMealInr}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <section class="sa-card" style="margin-top:16px">
      <h3 style="margin:0 0 6px">Pricing &amp; Unit Economics Configuration (Creates New Version)</h3>
      <p class="sa-muted" style="margin:0 0 14px">Changes apply to future orders and subscriptions only; historical records retain their original purchase terms.</p>
      <div class="sa-settings-grid">
        <label class="sa-field"><span>Standard Meal (₹)</span><input id="saFinStdMeal" type="number" step="0.01" value="${pc.standardMealInr}" /></label>
        <label class="sa-field"><span>Single-Night Trial (₹)</span><input id="saFinTrial" type="number" step="0.01" value="${pc.singleNightTrialInr}" /></label>
        <label class="sa-field"><span>Monthly Meal Rate (₹)</span><input id="saFinMonthlyRate" type="number" step="0.01" value="${pc.monthlyMealRateInr}" /></label>
        <label class="sa-field"><span>Egg Upgrade (₹)</span><input id="saFinEgg" type="number" step="0.01" value="${pc.addons.egg}" /></label>
        <label class="sa-field"><span>Chicken Upgrade (₹)</span><input id="saFinChicken" type="number" step="0.01" value="${pc.addons.chicken}" /></label>
        <label class="sa-field"><span>Food COGS / Meal (₹)</span><input id="saFinCogs" type="number" step="0.01" value="${ue.foodCogsInr}" /></label>
        <label class="sa-field"><span>Packaging + QR / Meal (₹)</span><input id="saFinPack" type="number" step="0.01" value="${ue.packagingQrInr}" /></label>
        <label class="sa-field"><span>Utilities &amp; Spoilage / Meal (₹)</span><input id="saFinUtil" type="number" step="0.01" value="${ue.utilitiesSpoilageInr}" /></label>
        <label class="sa-field"><span>Partner Net Payout / Meal (₹)</span><input id="saFinPayout" type="number" step="0.01" value="${ue.partnerNetPayoutInr}" /></label>
        <label class="sa-field"><span>Swiggy Commission / Meal (₹)</span><input id="saFinComm" type="number" step="0.01" value="${ue.swiggyCommissionInr}" /></label>
        <label class="sa-field"><span>Delivery Cost Pilot / Meal (₹)</span><input id="saFinDeliv" type="number" step="0.01" value="${ue.deliveryCostPilotInr}" /></label>
        <label class="sa-field"><span>Wallet/MCP/Refund Reserve (₹)</span><input id="saFinReserve" type="number" step="0.01" value="${ue.walletMcpRefundReserveInr}" /></label>
        <label class="sa-field"><span>Fixed Monthly Ops (₹)</span><input id="saFinFixedOps" type="number" step="1" value="${ue.fixedMonthlyOpsInr}" /></label>
        <label class="sa-field"><span>Version Note</span><input id="saFinNote" type="text" placeholder="Reason for pricing update" /></label>
      </div>
      <div style="margin-top:12px"><button type="button" id="saSavePricingBtn" class="sa-btn sa-btn-primary">Publish New Pricing Version</button></div>
    </section>

    <div class="sa-grid-2" style="margin-top:16px">
      <section class="sa-card">
        <h3 style="margin:0 0 10px">Pricing Version History (${f.versionHistory.length})</h3>
        <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Ver</th><th>Updated By</th><th>Note</th><th>Timestamp</th></tr></thead><tbody>
          ${f.versionHistory.map((v) => `<tr><td><strong>v${v.version}</strong></td><td>${esc(v.updatedBy)}</td><td>${esc(v.note)}</td><td>${new Date(v.updatedAt).toLocaleString()}</td></tr>`).join('')}
        </tbody></table></div>
      </section>
      <section class="sa-card">
        <h3 style="margin:0 0 10px">Financial Audit Logs (${f.financialAuditLogs.length})</h3>
        ${
          f.financialAuditLogs.length === 0
            ? '<p class="sa-muted">No financial audit events recorded yet.</p>'
            : `<div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Actor</th><th>Action</th><th>Detail</th><th>Time</th></tr></thead><tbody>
                ${f.financialAuditLogs.map((a) => `<tr><td>${esc(a.actor)}</td><td><code>${esc(a.action)}</code></td><td>${esc(a.detail)}</td><td>${new Date(a.timestamp).toLocaleString()}</td></tr>`).join('')}
              </tbody></table></div>`
        }
      </section>
    </div>`;
}

function renderQrAudit(): string {
  const qa = saState.qrAudit;
  if (!qa) return '<div class="sa-card"><p class="sa-muted">Loading QR &amp; delivery audit data…</p></div>';
  const s = qa.summary;
  return `
    <div class="sa-kpi-row">
      <div class="sa-kpi"><span class="sa-eyebrow">Active Passes</span><strong class="sa-kpi-val">${s.activePasses}</strong><span class="sa-muted">${s.totalPasses} total issued</span></div>
      <div class="sa-kpi"><span class="sa-eyebrow">Redeemed</span><strong class="sa-kpi-val">${s.redeemedPasses}</strong><span class="sa-muted">${s.revokedPasses} revoked · ${s.expiredPasses} expired</span></div>
      <div class="sa-kpi"><span class="sa-eyebrow">Rejected Scans</span><strong class="sa-kpi-val">${s.rejectedAttempts}</strong><span class="sa-muted">${s.duplicateAttempts} duplicates · ${s.invalidAttempts} invalid</span></div>
      <div class="sa-kpi"><span class="sa-eyebrow">SA Overrides</span><strong class="sa-kpi-val">${s.overrideEvents}</strong><span class="sa-muted">Immutable audit trail</span></div>
    </div>

    <section class="sa-card" style="margin-bottom:16px">
      <h3 style="margin:0 0 6px">Restricted Super Admin Manual Override</h3>
      <p class="sa-muted" style="margin:0 0 12px">Requires mandatory reason (min 10 chars). Every override is permanently logged with actor identity and correlation ID.</p>
      <div class="sa-settings-grid">
        <label class="sa-field"><span>Order ID</span><input id="saOverrideOrderInput" placeholder="ORD-…" /></label>
        <label class="sa-field"><span>Action</span>
          <select id="saOverrideActionSelect">
            <option value="revoke_pass">Revoke Active QR Pass</option>
            <option value="mark_delivered">Mark Order Delivered (Emergency)</option>
          </select>
        </label>
        <label class="sa-field" style="grid-column:span 2"><span>Mandatory Audit Reason</span><input id="saOverrideReasonInput" placeholder="Detailed operational justification (min 10 chars)" /></label>
      </div>
      <div style="margin-top:12px"><button type="button" id="saOverrideSubmitBtn" class="sa-btn sa-btn-primary">Execute Audited Override</button></div>
    </section>

    <div class="sa-grid-2">
      <section class="sa-card">
        <h3 style="margin:0 0 10px">QR Passes (${qa.passes.length})</h3>
        <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Pass</th><th>Order</th><th>Prefix</th><th>Date</th><th>Status</th><th>Rider</th></tr></thead><tbody>
          ${qa.passes
            .slice(0, 40)
            .map(
              (p) => `<tr><td><code>${esc(p.passId.slice(0, 12))}</code></td><td><code>${esc(p.orderId)}</code></td><td><code>${esc(p.tokenPrefix)}</code></td><td>${esc(p.mealDate)}</td><td><strong>${esc(p.status)}</strong></td><td>${esc(p.redeemedByRiderId || '—')}</td></tr>`
            )
            .join('')}
        </tbody></table></div>
      </section>
      <section class="sa-card">
        <h3 style="margin:0 0 10px">Immutable Delivery Audit Events (${qa.events.length})</h3>
        <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Result</th><th>Order</th><th>Code / Reason</th><th>Actor</th><th>Time</th></tr></thead><tbody>
          ${qa.events
            .slice(0, 40)
            .map(
              (ev) => `<tr><td><strong>${esc(ev.result)}</strong></td><td><code>${esc(ev.orderId || '—')}</code></td><td>${esc(ev.failureReason || ev.errorCode || 'OK')}</td><td>${esc(ev.actorId || ev.riderId || '—')}</td><td>${new Date(ev.createdAt).toLocaleString()}</td></tr>`
            )
            .join('')}
        </tbody></table></div>
      </section>
    </div>`;
}

function renderCurrentView(): void {
  const canvas = document.getElementById('saCanvas');
  const titleEl = document.getElementById('saTopTitle');
  if (!canvas) return;
  if (titleEl) titleEl.textContent = VIEW_TITLES[saState.view];

  document.querySelectorAll<HTMLElement>('[data-sa-view]').forEach((btn) => {
    const active = btn.dataset.saView === saState.view;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  if (saState.viewError) {
    canvas.innerHTML = `<div class="sa-state-error" role="alert">
      <strong>Unable to load ${esc(VIEW_TITLES[saState.view])}</strong>
      <p style="margin:6px 0 12px">${esc(saState.viewError)}</p>
      <button type="button" class="sa-btn sa-btn-primary" id="saRetryViewBtn">Retry</button>
    </div>`;
    return;
  }

  if (saState.view === 'overview') canvas.innerHTML = renderOverview();
  else if (saState.view === 'financials') canvas.innerHTML = renderFinancials();
  else if (saState.view === 'mcp' || saState.view === 'discovery' || saState.view === 'partners' || saState.view === 'menus') {
    canvas.innerHTML = renderSwiggyMcpCentre();
  } else if (saState.view === 'users') canvas.innerHTML = renderUsers();
  else if (saState.view === 'orders') canvas.innerHTML = renderOrders();
  else if (saState.view === 'integrations') canvas.innerHTML = renderIntegrations();
  else if (saState.view === 'settings') canvas.innerHTML = renderSettings();
  else if (saState.view === 'qr-audit') canvas.innerHTML = renderQrAudit();
  else if (saState.view === 'audit') canvas.innerHTML = renderAudit();
}

function setupMobileDrawer(): { closeDrawer: (restore?: boolean) => void } {
  const sidebar = document.getElementById('saSidebar');
  const toggleBtn = document.getElementById('saMenuToggle') as HTMLButtonElement | null;
  if (toggleBtn && sidebar) {
    toggleBtn.setAttribute('aria-controls', 'saSidebar');
    toggleBtn.setAttribute('aria-expanded', 'false');
  }
  const backdrop = document.createElement('div');
  backdrop.className = 'sa-drawer-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  document.body.appendChild(backdrop);

  const openDrawer = () => {
    sidebar?.classList.add('open');
    backdrop.classList.add('show');
    document.body.classList.add('sa-drawer-open');
    setAriaExpanded(toggleBtn, true);
  };
  const closeDrawer = (restore = false) => {
    const wasOpen = sidebar?.classList.contains('open');
    sidebar?.classList.remove('open');
    backdrop.classList.remove('show');
    document.body.classList.remove('sa-drawer-open');
    setAriaExpanded(toggleBtn, false);
    if (wasOpen && restore) toggleBtn?.focus();
  };

  toggleBtn?.addEventListener('click', () => {
    if (sidebar?.classList.contains('open')) closeDrawer(true);
    else openDrawer();
  });
  backdrop.addEventListener('click', () => closeDrawer(true));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar?.classList.contains('open')) {
      e.preventDefault();
      closeDrawer(true);
    }
  });
  return { closeDrawer };
}

async function switchView(view: SaView): Promise<void> {
  saState.view = view;
  const canvas = document.getElementById('saCanvas');
  if (canvas) {
    canvas.innerHTML = `<div class="sa-card"><p class="sa-muted">Loading ${esc(VIEW_TITLES[view])}…</p></div>`;
  }
  if (view === 'discovery') setMcpSubTab('discovery');
  else if (view === 'partners') setMcpSubTab('onboarding');
  else if (view === 'menus') setMcpSubTab('menus');
  else if (view === 'mcp') setMcpSubTab('monitoring');

  try {
    await loadViewData(view);
  } catch (err) {
    const msg = (err as Error).message || 'Failed to load view.';
    if (msg === 'Unauthorized') return;
    saState.viewError = msg;
    toast(msg, 'error');
  }
  renderCurrentView();
  animatePanelEnter(document.getElementById('saCanvas'));
}

async function bootSuperAdmin(): Promise<void> {
  try {
    const me = await saFetch<{ username: string; expiresAt: string; isDemo?: boolean }>('/api/super-admin/me');
    saState.username = me.username;
    saState.expiresAt = me.expiresAt;
    const pill = document.getElementById('saUserPill');
    if (pill) pill.textContent = `${me.username} · Super Admin`;
    if (me.isDemo && pill?.parentElement && !document.getElementById('saDemoBadge')) {
      const badge = document.createElement('span');
      badge.id = 'saDemoBadge';
      badge.className = 'sa-demo-badge';
      badge.title = 'You are exploring a demonstration account. Changes may be reset.';
      badge.textContent = 'DEMO MODE';
      pill.parentElement.insertBefore(badge, pill);
    }
    if (sessionStorage.getItem('cm_demo_welcome') === '1') {
      sessionStorage.removeItem('cm_demo_welcome');
      window.setTimeout(() => toast('Welcome to Campus Meals Demo!'), 120);
    }
    const sideName = document.getElementById('saSideName');
    const sideAvatar = document.getElementById('saSideAvatar');
    if (sideName) sideName.textContent = me.username;
    if (sideAvatar) sideAvatar.textContent = me.username.slice(0, 2).toUpperCase() || 'SA';
  } catch {
    return;
  }

  const drawer = setupMobileDrawer();
  mountIcons(document);
  animateSidebarEntrance(document.getElementById('saSidebar'));

  initSwiggyMcpCentre(toast, () => {
    if (['mcp', 'discovery', 'partners', 'menus'].includes(saState.view)) {
      renderCurrentView();
    }
  });

  const handleSaLogout = async () => {
    await fetch('/api/super-admin/logout', { method: 'POST' });
    window.location.href = '/super-admin/login';
  };
  document.getElementById('saLogoutBtn')?.addEventListener('click', handleSaLogout);
  document.getElementById('saSideLogoutBtn')?.addEventListener('click', handleSaLogout);

  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | null;
    if (!t) return;
    if (t.id === 'saUserSearch') {
      saState.userSearch = t.value;
      renderCurrentView();
      document.getElementById('saUserSearch')?.focus();
    } else if (t.id === 'saAuditSearch') {
      saState.auditSearch = t.value;
      renderCurrentView();
      document.getElementById('saAuditSearch')?.focus();
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement | null;
    if (t?.id === 'saAuditOutcome') {
      saState.auditOutcome = t.value as typeof saState.auditOutcome;
      renderCurrentView();
    }
  });

  document.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const navBtn = target.closest('[data-sa-view]') as HTMLElement | null;
    if (navBtn?.dataset.saView) {
      drawer.closeDrawer(false);
      await switchView(navBtn.dataset.saView as SaView);
      return;
    }
    const gotoBtn = target.closest('[data-sa-goto]') as HTMLElement | null;
    if (gotoBtn?.dataset.saGoto) {
      await switchView(gotoBtn.dataset.saGoto as SaView);
      return;
    }
    if (target.id === 'saRetryViewBtn' || target.id === 'saRefreshOverviewBtn') {
      await switchView(saState.view);
      return;
    }
    const roleBtn = target.closest('[data-sa-user-role]') as HTMLElement | null;
    if (roleBtn?.dataset.saUserRole) {
      saState.userRoleFilter = roleBtn.dataset.saUserRole as typeof saState.userRoleFilter;
      renderCurrentView();
      return;
    }

    const toggleUserBtn = target.closest('[data-sa-toggle-user]') as HTMLButtonElement | null;
    if (toggleUserBtn?.dataset.saToggleUser) {
      const [id, status] = toggleUserBtn.dataset.saToggleUser.split(':');
      if (!window.confirm(`Change account ${id} status to "${status}"? This action is audited.`)) {
        return;
      }
      try {
        await withButtonLoading(toggleUserBtn, 'Updating…', async () => {
          const res = await saFetch<{ users: SaUser[] }>(`/api/super-admin/users/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status }),
          });
          saState.users = res.users;
          toast(`User ${id} updated to ${status}.`);
          renderCurrentView();
        });
      } catch (err) {
        if ((err as Error).message !== 'Action already in progress.') {
          toast((err as Error).message, 'error');
        }
      }
      return;
    }

    if (target.id === 'saOverrideSubmitBtn') {
      const btn = target as HTMLButtonElement;
      const orderId = (document.getElementById('saOverrideOrderInput') as HTMLInputElement | null)?.value.trim() || '';
      const action = (document.getElementById('saOverrideActionSelect') as HTMLSelectElement | null)?.value || 'revoke_pass';
      const reason = (document.getElementById('saOverrideReasonInput') as HTMLInputElement | null)?.value.trim() || '';
      if (!orderId || reason.length < 10) {
        toast('Order ID and mandatory reason (min 10 chars) are required.', 'error');
        return;
      }
      try {
        await withButtonLoading(btn, 'Executing…', async () => {
          await saFetch('/api/super-admin/qr-override', {
            method: 'POST',
            body: JSON.stringify({ orderId, action, reason }),
          });
          await loadViewData('qr-audit');
          toast('Super Admin override recorded in immutable audit log.');
          renderCurrentView();
        });
      } catch (err) {
        toast((err as Error).message, 'error');
      }
      return;
    }

    if (target.id === 'saSavePricingBtn') {
      const btn = target as HTMLButtonElement;
      const numVal = (id: string) => Number((document.getElementById(id) as HTMLInputElement | null)?.value || 0);
      const note = (document.getElementById('saFinNote') as HTMLInputElement | null)?.value || '';
      try {
        await withButtonLoading(btn, 'Publishing…', async () => {
          await saFetch('/api/super-admin/pricing', {
            method: 'POST',
            body: JSON.stringify({
              standardMealInr: numVal('saFinStdMeal'),
              singleNightTrialInr: numVal('saFinTrial'),
              monthlyMealRateInr: numVal('saFinMonthlyRate'),
              eggAddonInr: numVal('saFinEgg'),
              chickenAddonInr: numVal('saFinChicken'),
              foodCogsInr: numVal('saFinCogs'),
              packagingQrInr: numVal('saFinPack'),
              utilitiesSpoilageInr: numVal('saFinUtil'),
              partnerNetPayoutInr: numVal('saFinPayout'),
              swiggyCommissionInr: numVal('saFinComm'),
              deliveryCostPilotInr: numVal('saFinDeliv'),
              walletMcpRefundReserveInr: numVal('saFinReserve'),
              fixedMonthlyOpsInr: numVal('saFinFixedOps'),
              note,
            }),
          });
          await loadViewData('financials');
          toast('New pricing version published and audited.');
          renderCurrentView();
        });
      } catch (err) {
        toast((err as Error).message, 'error');
      }
      return;
    }

    if (target.id === 'saveSettingsBtn') {
      const btn = target as HTMLButtonElement;
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '';
      const chk = (id: string) => Boolean((document.getElementById(id) as HTMLInputElement | null)?.checked);
      const maintenanceMode = chk('setMaint');
      if (maintenanceMode && !saState.settings?.maintenanceMode) {
        if (!window.confirm('Enable Maintenance Mode across Campus Meals?')) return;
      }
      try {
        await withButtonLoading(btn, 'Saving…', async () => {
          const res = await saFetch<{ settings: SaSettings }>('/api/super-admin/settings', {
            method: 'PATCH',
            body: JSON.stringify({
              campusName: val('setCampusName'),
              cutoffTime: val('setCutoff'),
              maxBatchCapacity: Number(val('setBatchCap')) || 60,
              maintenanceMode,
              requirePartnerApprovalBeforeSync: chk('setApprovalGate'),
            }),
          });
          saState.settings = res.settings;
          toast('System settings saved and audited.');
          renderCurrentView();
        });
      } catch (err) {
        if ((err as Error).message !== 'Action already in progress.') {
          toast((err as Error).message, 'error');
        }
      }
      return;
    }

    const refreshAuditBtn = target.closest('[data-sa-refresh-audit]') as HTMLButtonElement | null;
    if (refreshAuditBtn) {
      try {
        await withButtonLoading(refreshAuditBtn, 'Refreshing…', async () => {
          await loadViewData('audit');
          renderCurrentView();
        });
      } catch (err) {
        if ((err as Error).message !== 'Action already in progress.') {
          toast((err as Error).message, 'error');
        }
      }
    }
  });

  await switchView('overview');
}

void bootSuperAdmin();
