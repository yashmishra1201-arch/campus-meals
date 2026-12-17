import { initSwiggyMcpCentre, refreshMcpCentreData, renderSwiggyMcpCentre, setMcpSubTab } from './mcp-centre.js';
import { escHtml, setAriaExpanded } from './ui/a11y.js';
import { withButtonLoading } from './ui/view-states.js';
import { animatePanelEnter } from './visual/motion-system.js';

type SaView =
  | 'overview'
  | 'mcp'
  | 'discovery'
  | 'partners'
  | 'menus'
  | 'users'
  | 'orders'
  | 'integrations'
  | 'settings'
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
  mcp: 'Swiggy MCP Centre',
  discovery: 'Restaurant Discovery',
  partners: 'Partner Management',
  menus: 'Menu Management',
  users: 'User Management',
  orders: 'Order Monitoring',
  integrations: 'Integrations',
  settings: 'System Settings',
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
  else if (saState.view === 'mcp' || saState.view === 'discovery' || saState.view === 'partners' || saState.view === 'menus') {
    canvas.innerHTML = renderSwiggyMcpCentre();
  } else if (saState.view === 'users') canvas.innerHTML = renderUsers();
  else if (saState.view === 'orders') canvas.innerHTML = renderOrders();
  else if (saState.view === 'integrations') canvas.innerHTML = renderIntegrations();
  else if (saState.view === 'settings') canvas.innerHTML = renderSettings();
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
    const me = await saFetch<{ username: string; expiresAt: string }>('/api/super-admin/me');
    saState.username = me.username;
    saState.expiresAt = me.expiresAt;
    const pill = document.getElementById('saUserPill');
    if (pill) pill.textContent = `${me.username} · Super Admin`;
  } catch {
    return;
  }

  const drawer = setupMobileDrawer();

  initSwiggyMcpCentre(toast, () => {
    if (['mcp', 'discovery', 'partners', 'menus'].includes(saState.view)) {
      renderCurrentView();
    }
  });

  document.getElementById('saLogoutBtn')?.addEventListener('click', async () => {
    await fetch('/api/super-admin/logout', { method: 'POST' });
    window.location.href = '/super-admin/login';
  });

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
