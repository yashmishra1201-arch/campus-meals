import { Check, iconHtml, Star, X } from './ui/icons.js';

/* =========================================================
   SWIGGY MCP RESTAURANT DISCOVERY & PARTNER MANAGEMENT CENTRE
   ========================================================= */

type McpSubTab = 'discovery' | 'menu' | 'onboarding' | 'menus' | 'monitoring';
type OnboardingStatus =
  | 'Discovered'
  | 'Shortlisted'
  | 'Contacted'
  | 'Verification Pending'
  | 'Approved'
  | 'Rejected';

interface McpStatusResponse {
  endpoint: string;
  authenticated: boolean;
  authMode: string | null;
  tokenObtainedAt: string | null;
  tokenExpiresAt: string | null;
  hasRefreshToken: boolean;
  sessionActive: boolean;
  lastConnectedAt: string | null;
  lastError: string | null;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
}

interface SwiggyAddress {
  id: string;
  label?: string;
  addressLine?: string;
  area?: string;
  city?: string;
}

interface SwiggyRestaurant {
  swiggyRestaurantId: string;
  name: string;
  cuisines: string[];
  area?: string;
  locality?: string;
  rating?: string;
  totalRatings?: string;
  sla?: string;
  costForTwo?: string;
  isVeg?: boolean;
  availabilityStatus?: string;
  imageUrl?: string;
}

interface SwiggyMenuItem {
  swiggyItemId: string;
  name: string;
  category: string;
  description?: string;
  isVeg?: boolean;
  priceInr?: number;
  inStock?: boolean;
  imageUrl?: string;
  variants: Array<{ name: string; priceInr?: number; isDefault?: boolean }>;
}

interface SyncedMenuItem extends SwiggyMenuItem {
  selectedForCampus: boolean;
  approvedForCampus: boolean;
  campusPriceInr?: number;
}

interface PartnerApplication {
  partnerId: string;
  swiggyRestaurantId: string;
  restaurantName: string;
  cuisines: string[];
  area?: string;
  status: OnboardingStatus;
  contact: { ownerName: string; phone: string; email: string; managerName?: string };
  operatingSlots: {
    dinnerPrepStart: string;
    cutoffTime: string;
    dispatchWindow: string;
    maxBatchCapacity: number;
  };
  kitchenDispatch: {
    kitchenAddress: string;
    fssaiNumber: string;
    packagingType: string;
    stagingBay: string;
    notes?: string;
  };
  reviewNotes?: string;
  rejectedReason?: string;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
}

interface PartnerMenuSyncRecord {
  partnerId: string;
  swiggyRestaurantId: string;
  lastSyncedAt?: string;
  lastPublishedAt?: string;
  syncHistory: Array<{ syncedAt: string; itemCount: number; success: boolean; error?: string }>;
  importedItems: SyncedMenuItem[];
  publishedItems: SyncedMenuItem[];
}

interface McpActivityLog {
  id: string;
  toolName: string;
  timestamp: string;
  success: boolean;
  durationMs: number;
  requestSummary: string;
  responseSummary: string;
  errorDetails?: string;
  httpStatus?: number;
}

interface CampusStateResponse {
  shortlisted: Array<{
    swiggyRestaurantId: string;
    name: string;
    cuisines: string[];
    area?: string;
    rating?: string;
    sla?: string;
    costForTwo?: string;
    shortlistedAt: string;
  }>;
  searchHistory: Array<{
    id: string;
    query: string;
    cuisine?: string;
    location?: string;
    addressId?: string;
    resultCount: number;
    success: boolean;
    timestamp: string;
  }>;
  partners: PartnerApplication[];
  syncedMenus: Record<string, PartnerMenuSyncRecord>;
  activityLogs: McpActivityLog[];
}

interface CampusMenuEntry {
  campusMenuId: string;
  partnerId: string;
  swiggyRestaurantId: string;
  restaurantName: string;
  swiggyItemId: string;
  name: string;
  category: string;
  description: string;
  isVeg: boolean;
  originalSwiggyPriceInr?: number;
  campusPriceInr: number;
  imageUrl?: string;
  enabled: boolean;
  published: boolean;
  lastSyncedAt: string;
  updatedAt: string;
}

const CUISINE_CHIPS = ['North Indian', 'Biryani', 'South Indian', 'Bowls', 'Chinese', 'Healthy'];
const TRACKER_STEPS: OnboardingStatus[] = [
  'Discovered',
  'Shortlisted',
  'Contacted',
  'Verification Pending',
  'Approved',
];

const mcpUi = {
  subTab: 'discovery' as McpSubTab,
  status: null as McpStatusResponse | null,
  addresses: [] as SwiggyAddress[],
  selectedAddressId: '',
  manualAddressId: '',
  showTokenInput: false,
  campus: {
    shortlisted: [],
    searchHistory: [],
    partners: [],
    syncedMenus: {},
    activityLogs: [],
  } as CampusStateResponse,
  campusMenu: [] as CampusMenuEntry[],

  // Discovery state
  searchName: '',
  searchCuisine: '',
  searchLocation: '',
  discoveryVegOnly: false,
  searchLoading: false,
  searchError: null as string | null,
  searchHasRun: false,
  restaurants: [] as SwiggyRestaurant[],
  searchNextCursor: null as string | null,
  searchNextOffset: 0,
  searchHasMore: false,

  // Restaurant Details & Menu state
  selectedRestaurant: null as SwiggyRestaurant | null,
  menuLoading: false,
  menuError: null as string | null,
  menuCategories: [] as string[],
  menuActiveCategory: 'ALL',
  menuItems: [] as SwiggyMenuItem[],
  menuNextCursor: null as string | null,
  menuNextPage: 1,
  menuHasMore: false,
  menuSearchQuery: '',
  menuSearchVegOnly: false,
  menuSearchResults: null as Array<SwiggyMenuItem & { restaurantId?: string; restaurantName?: string }> | null,

  // Onboarding & Menu Management state
  selectedPartnerId: '' as string,
  showNewPartnerForm: false,
  syncLoading: false,
  syncError: null as string | null,
};

let initializedListeners = false;
let autoConnectAttempted = false;
let notifyToast: (msg: string, type?: 'success' | 'error' | 'info') => void = () => {};
let rerenderCallback: () => void = () => {};

function hEsc(value: unknown): string {
  const s = String(value ?? '');
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'CM';
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function refreshMcpCentreData(): Promise<void> {
  try {
    const [status, campus, cMenu] = await Promise.all([
      apiJson<McpStatusResponse>('/api/mcp/status'),
      apiJson<CampusStateResponse>('/api/campus/state'),
      apiJson<{ items: CampusMenuEntry[] }>('/api/campus/menu').catch(() => ({ items: [] })),
    ]);
    mcpUi.status = status;
    mcpUi.campus = campus;
    mcpUi.campusMenu = cMenu.items || [];
    if (status.authenticated && !status.sessionActive && !status.lastError && !autoConnectAttempted) {
      autoConnectAttempted = true;
      try {
        await apiJson('/api/mcp/connect', { method: 'POST' });
        mcpUi.status = await apiJson<McpStatusResponse>('/api/mcp/status');
      } catch {
        // Real error recorded in backend activity logs and status.lastError
      }
    }
    if (!mcpUi.selectedPartnerId && campus.partners.length > 0) {
      mcpUi.selectedPartnerId = campus.partners[0].partnerId;
    }
    if (mcpUi.status?.authenticated && mcpUi.addresses.length === 0) {
      try {
        const addrRes = await apiJson<{ addresses: SwiggyAddress[] }>('/api/mcp/addresses');
        mcpUi.addresses = addrRes.addresses;
        if (!mcpUi.selectedAddressId && addrRes.addresses.length > 0) {
          mcpUi.selectedAddressId = addrRes.addresses[0].id;
        }
      } catch {
        // Logged on backend activity logs
      }
    }
  } catch {
    // Backend unreachable
  }
  rerenderCallback();
}

function activeAddressId(): string {
  return (mcpUi.manualAddressId || mcpUi.selectedAddressId || '').trim();
}

async function handleOAuthConnect(): Promise<void> {
  try {
    const { authorizeUrl } = await apiJson<{ authorizeUrl: string }>('/api/mcp/oauth/start');
    const popup = window.open(authorizeUrl, 'swiggyMcpOAuth', 'width=540,height=720');
    if (!popup || popup.closed || typeof popup.closed === 'undefined') {
      window.location.href = authorizeUrl;
      return;
    }
    notifyToast('Complete Swiggy OAuth 2.1 login in the popup window.', 'info');
  } catch (err) {
    notifyToast((err as Error).message, 'error');
  }
}

async function handleInitializeMcp(): Promise<void> {
  try {
    await apiJson('/api/mcp/connect', { method: 'POST' });
    notifyToast('Swiggy MCP session initialized and tool schemas refreshed.', 'success');
    await refreshMcpCentreData();
  } catch (err) {
    notifyToast((err as Error).message, 'error');
    await refreshMcpCentreData();
  }
}

async function handleDisconnectMcp(): Promise<void> {
  await apiJson('/api/mcp/disconnect', { method: 'POST' });
  mcpUi.addresses = [];
  mcpUi.selectedAddressId = '';
  autoConnectAttempted = false;
  notifyToast('Disconnected from Swiggy MCP.', 'info');
  await refreshMcpCentreData();
}

async function handleLoadAddresses(): Promise<void> {
  try {
    const res = await apiJson<{ addresses: SwiggyAddress[] }>('/api/mcp/addresses');
    mcpUi.addresses = res.addresses;
    if (!mcpUi.selectedAddressId && res.addresses.length > 0) {
      mcpUi.selectedAddressId = res.addresses[0].id;
    }
    notifyToast(`Loaded ${res.addresses.length} saved Swiggy address(es).`, 'success');
    await refreshMcpCentreData();
  } catch (err) {
    notifyToast((err as Error).message, 'error');
    await refreshMcpCentreData();
  }
}

async function runRestaurantSearch(append = false): Promise<void> {
  const addressId = activeAddressId();
  if (!addressId) {
    mcpUi.searchError = 'Select or enter a Swiggy addressId before searching restaurants.';
    rerenderCallback();
    return;
  }
  if (!mcpUi.searchName.trim() && !mcpUi.searchCuisine.trim() && !mcpUi.searchLocation.trim()) {
    mcpUi.searchError = 'Enter a restaurant name, cuisine, or location keyword.';
    rerenderCallback();
    return;
  }

  mcpUi.searchLoading = true;
  mcpUi.searchError = null;
  mcpUi.searchHasRun = true;
  rerenderCallback();

  try {
    const res = await apiJson<{
      restaurants: SwiggyRestaurant[];
      nextCursor: string | null;
      nextOffset: number;
      hasMore: boolean;
    }>('/api/mcp/restaurants/search', {
      method: 'POST',
      body: JSON.stringify({
        addressId,
        restaurantName: mcpUi.searchName,
        cuisine: mcpUi.searchCuisine,
        location: mcpUi.searchLocation,
        offset: append ? mcpUi.searchNextOffset : 0,
        cursor: append ? mcpUi.searchNextCursor : undefined,
      }),
    });
    mcpUi.restaurants = append ? [...mcpUi.restaurants, ...res.restaurants] : res.restaurants;
    mcpUi.searchNextCursor = res.nextCursor;
    mcpUi.searchNextOffset = res.nextOffset ?? mcpUi.restaurants.length;
    mcpUi.searchHasMore = res.hasMore;
    await refreshMcpCentreData();
  } catch (err) {
    mcpUi.searchError = (err as Error).message;
    await refreshMcpCentreData();
  } finally {
    mcpUi.searchLoading = false;
    rerenderCallback();
  }
}

async function openRestaurantMenu(restaurant: SwiggyRestaurant, append = false): Promise<void> {
  const addressId = activeAddressId();
  if (!addressId) {
    notifyToast('Select or enter a Swiggy addressId first.', 'error');
    return;
  }
  mcpUi.selectedRestaurant = restaurant;
  mcpUi.subTab = 'menu';
  mcpUi.menuLoading = true;
  mcpUi.menuError = null;
  if (!append) {
    mcpUi.menuItems = [];
    mcpUi.menuCategories = [];
    mcpUi.menuActiveCategory = 'ALL';
    mcpUi.menuSearchResults = null;
  }
  rerenderCallback();

  try {
    const res = await apiJson<{
      restaurant: SwiggyRestaurant;
      categories: string[];
      items: SwiggyMenuItem[];
      nextCursor: string | null;
      nextPage?: number;
      hasMore: boolean;
    }>('/api/mcp/restaurants/menu', {
      method: 'POST',
      body: JSON.stringify({
        restaurantId: restaurant.swiggyRestaurantId,
        addressId,
        page: append ? mcpUi.menuNextPage : 1,
        cursor: append ? mcpUi.menuNextCursor : undefined,
      }),
    });
    mcpUi.selectedRestaurant = { ...restaurant, ...res.restaurant };
    mcpUi.menuItems = append ? [...mcpUi.menuItems, ...res.items] : res.items;
    const catSet = new Set([...(append ? mcpUi.menuCategories : []), ...res.categories]);
    mcpUi.menuCategories = Array.from(catSet);
    mcpUi.menuNextCursor = res.nextCursor;
    mcpUi.menuNextPage = res.nextPage ?? (append ? mcpUi.menuNextPage + 1 : 2);
    mcpUi.menuHasMore = res.hasMore;
    await refreshMcpCentreData();
  } catch (err) {
    mcpUi.menuError = (err as Error).message;
    await refreshMcpCentreData();
  } finally {
    mcpUi.menuLoading = false;
    rerenderCallback();
  }
}

async function runDishSearch(): Promise<void> {
  const addressId = activeAddressId();
  if (!addressId || !mcpUi.menuSearchQuery.trim()) {
    notifyToast('Enter a dish keyword and select an addressId.', 'error');
    return;
  }
  mcpUi.menuLoading = true;
  mcpUi.menuError = null;
  rerenderCallback();

  try {
    const res = await apiJson<{
      items: Array<SwiggyMenuItem & { restaurantId?: string; restaurantName?: string }>;
    }>('/api/mcp/menu/search', {
      method: 'POST',
      body: JSON.stringify({
        addressId,
        query: mcpUi.menuSearchQuery.trim(),
        vegOnly: mcpUi.menuSearchVegOnly,
      }),
    });
    mcpUi.menuSearchResults = res.items;
    await refreshMcpCentreData();
  } catch (err) {
    mcpUi.menuError = (err as Error).message;
    await refreshMcpCentreData();
  } finally {
    mcpUi.menuLoading = false;
    rerenderCallback();
  }
}

function renderTopHeader(): string {
  const st = mcpUi.status;
  const auth = Boolean(st?.authenticated);
  const session = Boolean(st?.sessionActive);
  const statusLabel = session ? 'Live MCP Connected' : auth ? 'Authenticated · Idle' : 'Disconnected';
  const statusTone = session ? 'ok' : auth ? 'warn' : 'off';

  const addrOptions = mcpUi.addresses
    .map(
      (a) =>
        `<option value="${hEsc(a.id)}" ${mcpUi.selectedAddressId === a.id ? 'selected' : ''}>${hEsc(
          `${a.label || 'Saved Address'} · ${a.area || a.addressLine || a.id}`
        )}</option>`
    )
    .join('');

  return `<header class="smcp-hero">
    <div class="smcp-hero-main">
      <div class="smcp-hero-kicker">
        <span class="smcp-status-dot smcp-dot-${statusTone}"></span>
        <span class="smcp-status-text">${statusLabel}</span>
        <span class="smcp-sep">·</span>
        <span class="smcp-endpoint-pill">${hEsc(st?.endpoint || 'https://mcp.swiggy.com/food')}</span>
      </div>
      <h2>Swiggy Restaurant Discovery &amp; Partner Centre</h2>
      <p>Discover Swiggy kitchens, inspect live menus, onboard verified Campus Meals partners, and manage curated campus menus.</p>
    </div>
    <div class="smcp-hero-actions">
      ${
        !auth
          ? `<button class="smcp-btn smcp-btn-primary" data-mcp-action="oauth-connect">Connect with Swiggy</button>
             <button class="smcp-btn smcp-btn-ghost" data-mcp-action="toggle-token-input">Bearer Token</button>`
          : `<button class="smcp-btn smcp-btn-primary" data-mcp-action="init-session">${session ? 'Refresh MCP' : 'Initialize Session'}</button>
             <button class="smcp-btn smcp-btn-ghost" data-mcp-action="load-addresses">Sync Addresses</button>
             <button class="smcp-btn smcp-btn-danger" data-mcp-action="disconnect">Disconnect</button>`
      }
    </div>
  </header>
  ${
    mcpUi.showTokenInput
      ? `<div class="smcp-surface smcp-token-bar">
          <input id="smcpManualToken" class="smcp-input" type="password" placeholder="Paste server-side Swiggy MCP OAuth Bearer token" />
          <button class="smcp-btn smcp-btn-primary" data-mcp-action="save-manual-token">Save Token</button>
        </div>`
      : ''
  }
  <div class="smcp-location-strip">
    <span class="smcp-loc-label">Delivery Location (<code>addressId</code>)</span>
    <select id="smcpAddressSelect" class="smcp-select">
      <option value="">Select saved Swiggy address…</option>
      ${addrOptions}
    </select>
    <input id="smcpManualAddress" class="smcp-input smcp-input-compact" type="text" value="${hEsc(mcpUi.manualAddressId)}" placeholder="Or paste addressId" />
  </div>`;
}

function renderSecondaryNav(): string {
  const navItems: Array<{ id: McpSubTab; label: string; badge?: number }> = [
    { id: 'discovery', label: 'Restaurant Discovery', badge: mcpUi.restaurants.length || undefined },
    { id: 'menu', label: 'Restaurant Details', badge: mcpUi.menuItems.length || undefined },
    { id: 'onboarding', label: 'Partner Onboarding', badge: mcpUi.campus.partners.length || undefined },
    { id: 'menus', label: 'Menu Management', badge: Object.keys(mcpUi.campus.syncedMenus).length || undefined },
    { id: 'monitoring', label: 'MCP Monitoring', badge: mcpUi.campus.activityLogs.length || undefined },
  ];

  return `<nav class="smcp-subnav" aria-label="Swiggy MCP sections">
    ${navItems
      .map(
        (item) =>
          `<button class="smcp-subnav-item ${mcpUi.subTab === item.id ? 'active' : ''}" data-mcp-tab="${item.id}">
            <span>${hEsc(item.label)}</span>
            ${item.badge !== undefined ? `<em class="smcp-nav-badge">${item.badge}</em>` : ''}
          </button>`
      )
      .join('')}
  </nav>`;
}

function renderDiscoverySection(): string {
  const shortlistedIds = new Set(mcpUi.campus.shortlisted.map((s) => s.swiggyRestaurantId));
  const partnerIds = new Set(mcpUi.campus.partners.map((p) => p.swiggyRestaurantId));

  const visibleRestaurants = mcpUi.discoveryVegOnly
    ? mcpUi.restaurants.filter((r) => r.isVeg === true)
    : mcpUi.restaurants;

  const cuisineChips = CUISINE_CHIPS.map(
    (c) =>
      `<button class="smcp-filter-chip ${mcpUi.searchCuisine.toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-mcp-cuisine="${hEsc(c)}">${hEsc(c)}</button>`
  ).join('');

  const historyChips = mcpUi.campus.searchHistory
    .slice(0, 6)
    .map(
      (h) =>
        `<button class="smcp-history-chip" data-mcp-history="${hEsc(h.query)}">${hEsc(h.query)} <span>${h.resultCount}</span></button>`
    )
    .join('');

  let resultsMarkup = '';
  if (mcpUi.searchLoading) {
    resultsMarkup = `<div class="smcp-grid">
      ${[1, 2, 3]
        .map(
          () => `<div class="smcp-skeleton-card">
            <div class="smcp-skel-img"></div>
            <div class="smcp-skel-line lg"></div>
            <div class="smcp-skel-line sm"></div>
          </div>`
        )
        .join('')}
    </div>`;
  } else if (mcpUi.searchError) {
    resultsMarkup = `<div class="smcp-empty smcp-empty-error">
      <strong>Unable to fetch Swiggy restaurants</strong>
      <p>${hEsc(mcpUi.searchError)}</p>
      <button class="smcp-btn smcp-btn-primary" data-mcp-action="search-restaurants">Retry Search</button>
    </div>`;
  } else if (!mcpUi.searchHasRun) {
    resultsMarkup = `<div class="smcp-empty">
      <strong>Ready to discover Swiggy kitchens</strong>
      <p>Search by restaurant name, pick a cuisine chip, or enter a campus area to invoke <code>search_restaurants</code>.</p>
    </div>`;
  } else if (visibleRestaurants.length === 0) {
    resultsMarkup = `<div class="smcp-empty">
      <strong>No matching restaurants found</strong>
      <p>Try clearing the Vegetarian filter or searching a broader cuisine keyword.</p>
    </div>`;
  } else {
    resultsMarkup = `<div class="smcp-grid">
      ${visibleRestaurants
        .map((r) => {
          const isShortlisted = shortlistedIds.has(r.swiggyRestaurantId);
          const isPartner = partnerIds.has(r.swiggyRestaurantId);
          const media = r.imageUrl
            ? `<img class="smcp-rest-img" src="${hEsc(r.imageUrl)}" alt="${hEsc(r.name)}" loading="lazy" />`
            : `<div class="smcp-rest-monogram"><span>${hEsc(initials(r.name))}</span><small>Swiggy Partner</small></div>`;
          return `<article class="smcp-rest-card">
            <div class="smcp-rest-media">
              ${media}
              ${r.rating ? `<span class="smcp-rating-badge">${iconHtml(Star, { size: 12, className: 'cm-icon-filled' })} ${hEsc(r.rating)}</span>` : ''}
              ${r.isVeg ? `<span class="smcp-veg-badge">PURE VEG</span>` : ''}
            </div>
            <div class="smcp-rest-body">
              <div class="smcp-rest-title-row">
                <h3>${hEsc(r.name)}</h3>
                ${r.availabilityStatus ? `<span class="smcp-avail-tag">${hEsc(r.availabilityStatus)}</span>` : ''}
              </div>
              <p class="smcp-cuisines">${hEsc(r.cuisines.join(' · ') || 'Cuisine details unavailable')}</p>
              <div class="smcp-rest-meta">
                <span>${hEsc(r.area || r.locality || 'Area N/A')}</span>
                ${r.sla ? `<span>· ${hEsc(r.sla)}</span>` : ''}
                ${r.costForTwo ? `<span>· ${hEsc(r.costForTwo)}</span>` : ''}
              </div>
              <div class="smcp-rest-actions">
                <button class="smcp-btn smcp-btn-primary" data-mcp-view-menu="${hEsc(r.swiggyRestaurantId)}">View Menu</button>
                <button class="smcp-btn smcp-btn-ghost" data-mcp-shortlist="${hEsc(r.swiggyRestaurantId)}">${
                  isShortlisted ? `Shortlisted ${iconHtml(Check, { size: 13 })}` : 'Shortlist'
                }</button>
                <button class="smcp-btn smcp-btn-ghost" data-mcp-onboard="${hEsc(r.swiggyRestaurantId)}">${
                  isPartner ? 'In Pipeline' : 'Onboard'
                }</button>
              </div>
            </div>
          </article>`;
        })
        .join('')}
    </div>
    ${
      mcpUi.searchHasMore
        ? `<div class="smcp-load-more"><button class="smcp-btn smcp-btn-ghost" data-mcp-action="search-more">Load More Restaurants</button></div>`
        : ''
    }`;
  }

  return `<section class="smcp-surface smcp-search-panel">
    <div class="smcp-search-bar">
      <input id="smcpSearchName" class="smcp-search-input" type="text" value="${hEsc(mcpUi.searchName)}" placeholder="Search restaurants by name (e.g. Meghana, Empire, Bowl Company)…" />
      <input id="smcpSearchLocation" class="smcp-input smcp-input-compact" type="text" value="${hEsc(mcpUi.searchLocation)}" placeholder="Area / locality" />
      <label class="smcp-toggle"><input id="smcpDiscoveryVeg" type="checkbox" ${mcpUi.discoveryVegOnly ? 'checked' : ''} /><span>Veg only</span></label>
      <button class="smcp-btn smcp-btn-primary" data-mcp-action="search-restaurants">Search</button>
    </div>
    <div class="smcp-filter-row">
      <span class="smcp-filter-label">Cuisines:</span>
      ${cuisineChips}
      ${mcpUi.searchCuisine ? `<button class="smcp-clear-link" data-mcp-cuisine="">Clear</button>` : ''}
    </div>
    ${historyChips ? `<div class="smcp-filter-row"><span class="smcp-filter-label">Recent:</span>${historyChips}</div>` : ''}
  </section>

  ${resultsMarkup}

  ${
    mcpUi.campus.shortlisted.length > 0
      ? `<section class="smcp-surface">
          <div class="smcp-section-head">
            <h3>Shortlisted Restaurants (${mcpUi.campus.shortlisted.length})</h3>
            <span class="smcp-muted">Saved for Campus Meals evaluation</span>
          </div>
          <div class="smcp-shortlist-strip">
            ${mcpUi.campus.shortlisted
              .map(
                (s) => `<div class="smcp-shortlist-pill">
                  <div><strong>${hEsc(s.name)}</strong><small>${hEsc(s.area || s.swiggyRestaurantId)}</small></div>
                  <button class="smcp-btn smcp-btn-primary smcp-btn-xs" data-mcp-onboard-shortlist="${hEsc(s.swiggyRestaurantId)}">Onboard</button>
                  <button class="smcp-btn smcp-btn-ghost smcp-btn-xs" aria-label="Remove ${hEsc(s.name)} from shortlist" data-mcp-unshortlist="${hEsc(s.swiggyRestaurantId)}">${iconHtml(X, { size: 14 })}</button>
                </div>`
              )
              .join('')}
          </div>
        </section>`
      : ''
  }`;
}

function renderRestaurantDetailsSection(): string {
  const rest = mcpUi.selectedRestaurant;
  const linkedPartner = rest
    ? mcpUi.campus.partners.find((p) => p.swiggyRestaurantId === rest.swiggyRestaurantId)
    : undefined;

  const dishSearchBar = `<div class="smcp-surface smcp-dish-search">
    <div class="smcp-search-bar">
      <input id="smcpDishQuery" class="smcp-search-input" type="text" value="${hEsc(mcpUi.menuSearchQuery)}" placeholder="Search dishes across Swiggy menus (search_menu)… e.g. Paneer Butter Masala, Biryani" />
      <label class="smcp-toggle"><input id="smcpDishVegOnly" type="checkbox" ${mcpUi.menuSearchVegOnly ? 'checked' : ''} /><span>Veg only</span></label>
      <button class="smcp-btn smcp-btn-primary" data-mcp-action="search-menu">Search Dishes</button>
    </div>
  </div>`;

  if (mcpUi.menuSearchResults) {
    return `${dishSearchBar}
    <section class="smcp-surface">
      <div class="smcp-section-head">
        <h3>Dish Search Results (${mcpUi.menuSearchResults.length})</h3>
        <button class="smcp-btn smcp-btn-ghost" data-mcp-action="clear-dish-search">Back to Restaurant Details</button>
      </div>
      <div class="smcp-dish-list">
        ${
          mcpUi.menuSearchResults.length === 0
            ? '<div class="smcp-empty"><p>No matching dishes returned by Swiggy MCP.</p></div>'
            : mcpUi.menuSearchResults
                .map(
                  (it) => `<div class="smcp-dish-row">
                    ${it.imageUrl ? `<img class="smcp-dish-thumb" src="${hEsc(it.imageUrl)}" alt="${hEsc(it.name)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
                    <div class="smcp-dish-info" style="flex:1">
                      <div class="smcp-dish-title">
                        ${it.isVeg !== undefined ? `<span class="smcp-veg ${it.isVeg ? 'veg' : 'nonveg'}"></span>` : ''}
                        <strong>${hEsc(it.name)}</strong>
                        ${it.restaurantName ? `<span class="smcp-tag">${hEsc(it.restaurantName)}</span>` : ''}
                      </div>
                      ${it.description ? `<p>${hEsc(it.description)}</p>` : ''}
                    </div>
                    <div class="smcp-rest-actions" style="align-items:center">
                      <span class="smcp-dish-price">${it.priceInr !== undefined ? `₹${it.priceInr}` : 'Price N/A'}</span>
                      <button class="smcp-btn smcp-btn-primary smcp-btn-xs" data-mcp-add-search-dish="${hEsc(it.swiggyItemId)}">+ Campus Menu</button>
                      ${it.restaurantId ? `<button class="smcp-btn smcp-btn-outline smcp-btn-xs" data-mcp-open-rest="${hEsc(it.restaurantId)}:${hEsc(it.restaurantName || 'Restaurant')}">Open Menu</button>` : ''}
                    </div>
                  </div>`
                )
                .join('')
        }
      </div>
    </section>`;
  }

  if (!rest) {
    return `${dishSearchBar}
    <div class="smcp-empty">
      <strong>Select a restaurant to view details &amp; menu</strong>
      <p>Click <strong>View Menu</strong> on any restaurant card in Restaurant Discovery to load live categories and dishes via <code>get_restaurant_menu</code>.</p>
    </div>`;
  }

  const filteredItems =
    mcpUi.menuActiveCategory === 'ALL'
      ? mcpUi.menuItems
      : mcpUi.menuItems.filter((it) => it.category === mcpUi.menuActiveCategory);

  return `${dishSearchBar}
  <section class="smcp-detail-banner">
    <div class="smcp-detail-media">
      ${
        rest.imageUrl
          ? `<img src="${hEsc(rest.imageUrl)}" alt="${hEsc(rest.name)}" />`
          : `<div class="smcp-rest-monogram lg"><span>${hEsc(initials(rest.name))}</span></div>`
      }
    </div>
    <div class="smcp-detail-info">
      <span class="smcp-id-pill">Swiggy ID: ${hEsc(rest.swiggyRestaurantId)}</span>
      <h2>${hEsc(rest.name)}</h2>
      <p>${hEsc(rest.cuisines.join(' · ') || 'Cuisine info not provided')}</p>
      <div class="smcp-rest-meta">
        ${rest.rating ? `<span class="smcp-rating-inline">${iconHtml(Star, { size: 13, className: 'cm-icon-filled' })} ${hEsc(rest.rating)}</span>` : ''}
        ${rest.area ? `<span>${hEsc(rest.area)}</span>` : ''}
        ${rest.sla ? `<span>· ${hEsc(rest.sla)}</span>` : ''}
        ${rest.costForTwo ? `<span>· ${hEsc(rest.costForTwo)}</span>` : ''}
      </div>
    </div>
    <div class="smcp-detail-actions">
      <button class="smcp-btn smcp-btn-ghost" data-mcp-action="reload-menu">Reload Menu</button>
      ${
        linkedPartner?.status === 'Approved'
          ? `<button class="smcp-btn smcp-btn-primary" data-mcp-sync-menu="${hEsc(linkedPartner.partnerId)}">Sync to Campus Menu</button>`
          : `<button class="smcp-btn smcp-btn-primary" data-mcp-onboard="${hEsc(rest.swiggyRestaurantId)}">Start Onboarding</button>`
      }
    </div>
  </section>

  <section class="smcp-surface">
    ${
      mcpUi.menuLoading
        ? '<div class="smcp-empty"><p>Loading menu categories and items from Swiggy MCP…</p></div>'
        : mcpUi.menuError
          ? `<div class="smcp-empty smcp-empty-error"><strong>Menu Retrieval Error</strong><p>${hEsc(mcpUi.menuError)}</p></div>`
          : `
            <div class="smcp-cat-bar">
              <button class="smcp-filter-chip ${mcpUi.menuActiveCategory === 'ALL' ? 'active' : ''}" data-mcp-cat="ALL">All (${mcpUi.menuItems.length})</button>
              ${mcpUi.menuCategories
                .map(
                  (c) =>
                    `<button class="smcp-filter-chip ${mcpUi.menuActiveCategory === c ? 'active' : ''}" data-mcp-cat="${hEsc(c)}">${hEsc(c)}</button>`
                )
                .join('')}
            </div>
            <div class="smcp-dish-list">
              ${
                filteredItems.length === 0
                  ? '<div class="smcp-empty"><p>No items in this category.</p></div>'
                  : filteredItems
                      .map(
                        (it) => `<div class="smcp-dish-row">
                          ${it.imageUrl ? `<img class="smcp-dish-thumb" src="${hEsc(it.imageUrl)}" alt="${hEsc(it.name)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
                          <div class="smcp-dish-info" style="flex:1">
                            <div class="smcp-dish-title">
                              ${it.isVeg !== undefined ? `<span class="smcp-veg ${it.isVeg ? 'veg' : 'nonveg'}"></span>` : ''}
                              <strong>${hEsc(it.name)}</strong>
                              <span class="smcp-tag">${hEsc(it.category)}</span>
                            </div>
                            ${it.description ? `<p>${hEsc(it.description)}</p>` : ''}
                            ${
                              it.variants.length > 0
                                ? `<small class="smcp-muted">Variants: ${it.variants
                                    .map((v) => `${hEsc(v.name)}${v.priceInr !== undefined ? ` (₹${v.priceInr})` : ''}`)
                                    .join(', ')}</small>`
                                : ''
                            }
                          </div>
                          <div class="smcp-rest-actions" style="align-items:center">
                            <span class="smcp-dish-price">${it.priceInr !== undefined ? `₹${it.priceInr}` : 'Price N/A'}</span>
                            <button class="smcp-btn smcp-btn-primary smcp-btn-xs" data-mcp-add-menu-dish="${hEsc(it.swiggyItemId)}">+ Campus Menu</button>
                          </div>
                        </div>`
                      )
                      .join('')
              }
            </div>
            ${
              mcpUi.menuHasMore
                ? `<div class="smcp-load-more"><button class="smcp-btn smcp-btn-ghost" data-mcp-action="menu-load-more">Load More Items</button></div>`
                : ''
            }
          `
    }
  </section>`;
}

function renderOnboardingSection(): string {
  const partners = mcpUi.campus.partners;
  const selected = partners.find((p) => p.partnerId === mcpUi.selectedPartnerId) || partners[0] || null;
  const activeStepIdx = selected ? TRACKER_STEPS.indexOf(selected.status) : -1;

  return `<section class="smcp-surface">
    <div class="smcp-section-head">
      <div>
        <h3>Partner Onboarding Workflow</h3>
        <p class="smcp-muted">Swiggy discovery never auto-approves partners. Each kitchen passes Campus Meals verification.</p>
      </div>
      <button class="smcp-btn smcp-btn-primary" data-mcp-action="toggle-new-partner">+ New Partner Application</button>
    </div>

    ${
      mcpUi.showNewPartnerForm
        ? `<div class="smcp-form-panel">
            <div class="smcp-form-grid">
              <div><label class="smcp-label">Swiggy Restaurant ID</label><input id="npSwiggyId" class="smcp-input" placeholder="e.g. 123456" /></div>
              <div><label class="smcp-label">Restaurant Name</label><input id="npName" class="smcp-input" placeholder="Kitchen name" /></div>
              <div><label class="smcp-label">Owner Name</label><input id="npOwner" class="smcp-input" placeholder="Primary contact" /></div>
              <div><label class="smcp-label">Phone</label><input id="npPhone" class="smcp-input" placeholder="+91 ..." /></div>
              <div><label class="smcp-label">Email</label><input id="npEmail" class="smcp-input" placeholder="partner@kitchen.in" /></div>
              <div><label class="smcp-label">Kitchen Address</label><input id="npAddress" class="smcp-input" placeholder="Full street address" /></div>
            </div>
            <div class="smcp-rest-actions" style="margin-top:12px">
              <button class="smcp-btn smcp-btn-primary" data-mcp-action="create-partner">Create Application</button>
              <button class="smcp-btn smcp-btn-ghost" data-mcp-action="toggle-new-partner">Cancel</button>
            </div>
          </div>`
        : ''
    }

    <div class="smcp-split-layout">
      <div class="smcp-partner-sidebar">
        ${
          partners.length === 0
            ? '<div class="smcp-empty"><p>No partner applications yet.</p></div>'
            : partners
                .map(
                  (p) => `<button class="smcp-partner-item ${selected?.partnerId === p.partnerId ? 'active' : ''}" data-mcp-select-partner="${hEsc(p.partnerId)}">
                    <div>
                      <strong>${hEsc(p.restaurantName)}</strong>
                      <small>${hEsc(p.partnerId)} · Swiggy ${hEsc(p.swiggyRestaurantId)}</small>
                    </div>
                    <span class="smcp-status-pill st-${p.status.toLowerCase().replace(/\s+/g, '-')}">${hEsc(p.status)}</span>
                  </button>`
                )
                .join('')
        }
      </div>

      <div class="smcp-partner-detail">
        ${
          !selected
            ? '<div class="smcp-empty"><p>Select a partner application to review onboarding status and dispatch details.</p></div>'
            : `
              <div class="smcp-section-head">
                <div>
                  <span class="smcp-id-pill">Campus ID: ${hEsc(selected.partnerId)} · Swiggy ID: ${hEsc(selected.swiggyRestaurantId)}</span>
                  <h3>${hEsc(selected.restaurantName)}</h3>
                </div>
                <span class="smcp-status-pill st-${selected.status.toLowerCase().replace(/\s+/g, '-')}">${hEsc(selected.status)}</span>
              </div>

              <div class="smcp-tracker">
                ${TRACKER_STEPS.map((step, i) => {
                  const done = selected.status !== 'Rejected' && activeStepIdx >= i;
                  const current = selected.status === step;
                  return `<div class="smcp-track-step ${done ? 'done' : ''} ${current ? 'current' : ''}">
                    <span class="smcp-track-dot">${i + 1}</span>
                    <small>${hEsc(step)}</small>
                  </div>`;
                }).join('')}
              </div>

              <div class="smcp-form-grid">
                <div><label class="smcp-label">Owner Name</label><input id="edOwner" class="smcp-input" value="${hEsc(selected.contact.ownerName)}" /></div>
                <div><label class="smcp-label">Phone</label><input id="edPhone" class="smcp-input" value="${hEsc(selected.contact.phone)}" /></div>
                <div><label class="smcp-label">Email</label><input id="edEmail" class="smcp-input" value="${hEsc(selected.contact.email)}" /></div>
                <div><label class="smcp-label">Prep Start</label><input id="edPrepStart" class="smcp-input" value="${hEsc(selected.operatingSlots.dinnerPrepStart)}" /></div>
                <div><label class="smcp-label">8 PM Cutoff</label><input id="edCutoff" class="smcp-input" value="${hEsc(selected.operatingSlots.cutoffTime)}" /></div>
                <div><label class="smcp-label">Dispatch Window</label><input id="edDispatch" class="smcp-input" value="${hEsc(selected.operatingSlots.dispatchWindow)}" /></div>
                <div><label class="smcp-label">Max Batch Capacity</label><input id="edCapacity" type="number" class="smcp-input" value="${selected.operatingSlots.maxBatchCapacity}" /></div>
                <div><label class="smcp-label">FSSAI License</label><input id="edFssai" class="smcp-input" value="${hEsc(selected.kitchenDispatch.fssaiNumber)}" /></div>
                <div><label class="smcp-label">Kitchen Address</label><input id="edKitchenAddr" class="smcp-input" value="${hEsc(selected.kitchenDispatch.kitchenAddress)}" /></div>
                <div><label class="smcp-label">Staging Bay</label><input id="edBay" class="smcp-input" value="${hEsc(selected.kitchenDispatch.stagingBay)}" /></div>
              </div>

              <div class="smcp-checklist">
                <span><strong>Verification Checklist:</strong></span>
                <label class="smcp-toggle"><input type="checkbox" ${selected.kitchenDispatch.fssaiNumber ? 'checked' : ''} disabled /><span>FSSAI License Recorded</span></label>
                <label class="smcp-toggle"><input type="checkbox" ${selected.contact.phone ? 'checked' : ''} disabled /><span>Kitchen Contact Verified</span></label>
                <label class="smcp-toggle"><input type="checkbox" ${selected.operatingSlots.cutoffTime ? 'checked' : ''} disabled /><span>8 PM Cutoff Slot Configured</span></label>
              </div>

              <div class="smcp-rest-actions" style="margin-top:14px;flex-wrap:wrap">
                <button class="smcp-btn smcp-btn-primary" data-mcp-save-partner="${hEsc(selected.partnerId)}">Save Details</button>
                <button class="smcp-btn smcp-btn-ghost" data-mcp-status="${hEsc(selected.partnerId)}:Contacted">Mark Contacted</button>
                <button class="smcp-btn smcp-btn-ghost" data-mcp-status="${hEsc(selected.partnerId)}:Verification Pending">Verification Pending</button>
                <button class="smcp-btn smcp-btn-approve" data-mcp-status="${hEsc(selected.partnerId)}:Approved">Approve Partner</button>
                <button class="smcp-btn smcp-btn-danger" data-mcp-status="${hEsc(selected.partnerId)}:Rejected">Reject</button>
              </div>
            `
        }
      </div>
    </div>
  </section>`;
}

function renderMenuManagementSection(): string {
  const curated = mcpUi.campusMenu;
  const curatedCard = `<section class="smcp-surface" style="margin-bottom:16px">
    <div class="smcp-section-head">
      <div>
        <h3>Persistent Campus Meals Menu (${curated.length})</h3>
        <p class="smcp-muted">Only dishes that are both <strong>Enabled</strong> and <strong>Published</strong> appear in the Student Portal.</p>
      </div>
      <span class="smcp-muted">${curated.filter((c) => c.enabled && c.published).length} live for students</span>
    </div>
    ${
      curated.length === 0
        ? '<div class="smcp-empty"><p>No dishes added to Campus Menu yet. Open any restaurant in <strong>Restaurant Discovery</strong> or <strong>Restaurant Details</strong> and click <strong>+ Campus Menu</strong>.</p></div>'
        : `<div class="smcp-dish-list">
            ${curated
              .map(
                (c) => `<div class="smcp-dish-row">
                  ${c.imageUrl ? `<img class="smcp-dish-thumb" src="${hEsc(c.imageUrl)}" alt="${hEsc(c.name)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
                  <div class="smcp-dish-info" style="flex:1">
                    <div class="smcp-dish-title">
                      <span class="smcp-veg ${c.isVeg ? 'veg' : 'nonveg'}"></span>
                      <strong>${hEsc(c.name)}</strong>
                      <span class="smcp-tag">${hEsc(c.restaurantName)}</span>
                      <span class="smcp-status-pill ${c.published && c.enabled ? 'st-approved' : ''}">${c.published ? (c.enabled ? 'Published' : 'Published (Disabled)') : 'Draft'}</span>
                    </div>
                    <small class="smcp-muted">Swiggy ID: ${hEsc(c.swiggyRestaurantId)} / ${hEsc(c.swiggyItemId)} · Swiggy Price: ${c.originalSwiggyPriceInr !== undefined ? `₹${c.originalSwiggyPriceInr}` : 'N/A'} · Synced: ${new Date(c.lastSyncedAt).toLocaleString()}</small>
                  </div>
                  <div class="smcp-rest-actions" style="align-items:center">
                    <label class="smcp-muted" style="font-size:11px">Campus ₹</label>
                    <input type="number" class="smcp-input" style="width:76px;padding:5px 8px" value="${c.campusPriceInr}" data-mcp-curated-price="${hEsc(c.campusMenuId)}" />
                    <button class="smcp-btn smcp-btn-ghost smcp-btn-xs" data-mcp-curated-toggle="${hEsc(c.campusMenuId)}:${!c.enabled}">${c.enabled ? 'Disable' : 'Enable'}</button>
                    <button class="smcp-btn ${c.published ? 'smcp-btn-danger' : 'smcp-btn-primary'} smcp-btn-xs" data-mcp-curated-pub="${hEsc(c.campusMenuId)}:${!c.published}">${c.published ? 'Unpublish' : 'Publish'}</button>
                  </div>
                </div>`
              )
              .join('')}
          </div>`
    }
  </section>`;

  const approvedPartners = mcpUi.campus.partners.filter((p) => p.status === 'Approved');
  const selected =
    approvedPartners.find((p) => p.partnerId === mcpUi.selectedPartnerId) || approvedPartners[0] || null;
  const syncRecord = selected ? mcpUi.campus.syncedMenus[selected.partnerId] : undefined;

  if (approvedPartners.length === 0) {
    return `${curatedCard}<div class="smcp-empty">
      <strong>No Approved Campus Partners Yet</strong>
      <p>Approve a restaurant in <strong>Partner Onboarding</strong> to enable partner-level full menu sync.</p>
    </div>`;
  }

  return `${curatedCard}<section class="smcp-surface">
    <div class="smcp-section-head">
      <div>
        <h3>Campus Menu Management</h3>
        <p class="smcp-muted">Import Swiggy menu items, review selections, and publish to Campus Meals without overwriting prior approvals.</p>
      </div>
      <div class="smcp-rest-actions">
        <select id="smcpMenuPartnerSelect" class="smcp-select">
          ${approvedPartners
            .map(
              (p) =>
                `<option value="${hEsc(p.partnerId)}" ${selected?.partnerId === p.partnerId ? 'selected' : ''}>${hEsc(
                  `${p.restaurantName} (${p.partnerId})`
                )}</option>`
            )
            .join('')}
        </select>
        ${
          selected
            ? `<button class="smcp-btn smcp-btn-primary" ${mcpUi.syncLoading ? 'disabled' : ''} data-mcp-sync-menu="${hEsc(selected.partnerId)}">${
                mcpUi.syncLoading ? 'Syncing…' : 'Sync from Swiggy MCP'
              }</button>`
            : ''
        }
      </div>
    </div>

    ${mcpUi.syncError ? `<div class="smcp-empty smcp-empty-error"><p>${hEsc(mcpUi.syncError)}</p></div>` : ''}

    ${
      !syncRecord
        ? '<div class="smcp-empty"><p>Click <strong>Sync from Swiggy MCP</strong> to import this partner’s live Swiggy menu.</p></div>'
        : `
          <div class="smcp-sync-stats">
            <div><span>Last Synced</span><strong>${syncRecord.lastSyncedAt ? new Date(syncRecord.lastSyncedAt).toLocaleString() : 'Never'}</strong></div>
            <div><span>Last Published</span><strong>${syncRecord.lastPublishedAt ? new Date(syncRecord.lastPublishedAt).toLocaleString() : 'Never'}</strong></div>
            <div><span>Imported Items</span><strong>${syncRecord.importedItems.length}</strong></div>
            <div><span>Approved Campus Menu</span><strong>${syncRecord.publishedItems.length}</strong></div>
          </div>

          <div class="smcp-menu-split">
            <div>
              <div class="smcp-section-head">
                <h4>Imported Swiggy Items (${syncRecord.importedItems.length})</h4>
                <button class="smcp-btn smcp-btn-primary smcp-btn-xs" data-mcp-publish-menu="${hEsc(selected!.partnerId)}">Publish Selected</button>
              </div>
              <div class="smcp-dish-list">
                ${syncRecord.importedItems
                  .map(
                    (it) => `<div class="smcp-dish-row">
                      <label class="smcp-toggle" style="flex:1">
                        <input type="checkbox" ${it.selectedForCampus ? 'checked' : ''} data-mcp-toggle-item="${hEsc(selected!.partnerId)}:${hEsc(it.swiggyItemId)}" />
                        <span>
                          <strong>${hEsc(it.name)}</strong>
                          <small class="smcp-muted"> · ${hEsc(it.category)} · Swiggy: ${it.priceInr !== undefined ? `₹${it.priceInr}` : 'N/A'}</small>
                        </span>
                      </label>
                      <div class="smcp-rest-actions" style="align-items:center">
                        <label class="smcp-muted" style="font-size:11px">Campus ₹</label>
                        <input type="number" class="smcp-input" style="width:78px;padding:5px 8px" value="${it.campusPriceInr ?? it.priceInr ?? ''}" data-mcp-campus-price="${hEsc(selected!.partnerId)}:${hEsc(it.swiggyItemId)}" />
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>

            <div>
              <div class="smcp-section-head">
                <h4>Approved Campus Menu (${syncRecord.publishedItems.length})</h4>
                ${
                  syncRecord.publishedItems.length > 0
                    ? `<button class="smcp-btn smcp-btn-danger smcp-btn-xs" data-mcp-unpublish-all="${hEsc(selected!.partnerId)}">Unpublish All</button>`
                    : ''
                }
              </div>
              <div class="smcp-dish-list">
                ${
                  syncRecord.publishedItems.length === 0
                    ? '<div class="smcp-empty"><p>No items published yet.</p></div>'
                    : syncRecord.publishedItems
                        .map(
                          (it) => `<div class="smcp-dish-row">
                            <div>
                              <strong>${hEsc(it.name)}</strong>
                              <small class="smcp-muted"> · ${hEsc(it.category)}</small>
                            </div>
                            <div class="smcp-rest-actions">
                              <span class="smcp-dish-price">${it.campusPriceInr !== undefined ? `₹${it.campusPriceInr}` : it.priceInr !== undefined ? `₹${it.priceInr}` : 'N/A'}</span>
                              <button class="smcp-btn smcp-btn-ghost smcp-btn-xs" data-mcp-unpublish-item="${hEsc(selected!.partnerId)}:${hEsc(it.swiggyItemId)}">Unpublish</button>
                            </div>
                          </div>`
                        )
                        .join('')
                }
              </div>
            </div>
          </div>

          <div class="smcp-sync-history">
            <h4>Sync History</h4>
            ${syncRecord.syncHistory
              .slice(0, 5)
              .map(
                (h) => `<div class="smcp-history-line">
                  <span>${new Date(h.syncedAt).toLocaleString()}</span>
                  <span class="smcp-status-pill ${h.success ? 'st-approved' : 'st-rejected'}">${h.success ? `Synced ${h.itemCount} items` : 'Failed'}</span>
                  ${h.error ? `<small class="smcp-error-text">${hEsc(h.error)}</small>` : ''}
                </div>`
              )
              .join('')}
          </div>
        `
    }
  </section>`;
}

function renderMonitoringSection(): string {
  const st = mcpUi.status;
  const logs = mcpUi.campus.activityLogs;
  const lastSuccess = logs.find((l) => l.success);

  return `<section class="smcp-surface">
    <div class="smcp-section-head">
      <div>
        <h3>MCP Integration Monitoring</h3>
        <p class="smcp-muted">Live authentication state, tool schemas, and real JSON-RPC execution logs.</p>
      </div>
      <div class="smcp-rest-actions">
        <button class="smcp-btn smcp-btn-ghost" data-mcp-action="init-session">Retry / Initialize</button>
        <button class="smcp-btn smcp-btn-ghost" data-mcp-action="refresh-all">Refresh Logs</button>
      </div>
    </div>

    <div class="smcp-sync-stats">
      <div><span>Authentication</span><strong>${st?.authenticated ? `Authenticated (${st.authMode})` : 'Not Authenticated'}</strong></div>
      <div><span>MCP Session</span><strong>${st?.sessionActive ? 'Active' : 'Idle'}</strong></div>
      <div><span>Last Successful Call</span><strong>${lastSuccess ? `${lastSuccess.toolName} (${lastSuccess.durationMs}ms)` : 'None yet'}</strong></div>
      <div><span>Discovered Tools</span><strong>${st?.tools.length || 0}</strong></div>
    </div>
    ${st?.lastError ? `<div class="smcp-empty smcp-empty-error" style="margin-top:12px"><p>${hEsc(st.lastError)}</p></div>` : ''}
  </section>

  <section class="smcp-surface">
    <h3>Tool Execution History (${logs.length})</h3>
    ${
      logs.length === 0
        ? '<div class="smcp-empty"><p>No MCP calls executed yet.</p></div>'
        : `<div class="table-scroll">
            <table class="campus-table">
              <thead><tr><th>Tool</th><th>Time</th><th>Status</th><th>Duration</th><th>Summary / Error</th></tr></thead>
              <tbody>
                ${logs
                  .map(
                    (l) => `<tr>
                      <td><code>${hEsc(l.toolName)}</code></td>
                      <td>${new Date(l.timestamp).toLocaleTimeString()}</td>
                      <td><span class="status-pill ${l.success ? 'status-success' : 'status-warn'}">${l.success ? 'Success' : 'Failed'}</span></td>
                      <td>${l.durationMs} ms</td>
                      <td>
                        <div>${hEsc(l.responseSummary)}</div>
                        ${l.errorDetails ? `<small class="smcp-error-text">${hEsc(l.errorDetails)}</small>` : ''}
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
    }
  </section>

  <section class="smcp-surface">
    <h3>Discovered MCP Tool Schemas (${st?.tools.length || 0})</h3>
    ${
      !st?.tools.length
        ? '<p class="smcp-muted">Initialize an authenticated MCP session to inspect live tool schemas.</p>'
        : st.tools
            .map(
              (t) => `<details class="smcp-schema-box">
                <summary><strong>${hEsc(t.name)}</strong> — ${hEsc(t.description || 'No description')}</summary>
                <pre>${hEsc(JSON.stringify(t.inputSchema || {}, null, 2))}</pre>
              </details>`
            )
            .join('')
    }
  </section>`;
}

export function renderSwiggyMcpCentre(): string {
  const body =
    mcpUi.subTab === 'discovery'
      ? renderDiscoverySection()
      : mcpUi.subTab === 'menu'
        ? renderRestaurantDetailsSection()
        : mcpUi.subTab === 'onboarding'
          ? renderOnboardingSection()
          : mcpUi.subTab === 'menus'
            ? renderMenuManagementSection()
            : renderMonitoringSection();

  return `<div class="smcp-root">
    ${renderTopHeader()}
    ${renderSecondaryNav()}
    ${body}
  </div>`;
}

export function setMcpSubTab(tab: McpSubTab): void {
  mcpUi.subTab = tab;
}

export function initSwiggyMcpCentre(
  toastFn: (msg: string, type?: 'success' | 'error' | 'info') => void,
  rerenderFn: () => void
): void {
  notifyToast = toastFn;
  rerenderCallback = rerenderFn;

  if (initializedListeners) return;
  initializedListeners = true;

  window.addEventListener('message', (event) => {
    const data = event.data as { type?: string; ok?: boolean; error?: string } | undefined;
    if (data?.type === 'swiggy-mcp-oauth') {
      if (data.ok) {
        notifyToast('Swiggy OAuth 2.1 PKCE succeeded. Initializing MCP session…', 'success');
        void handleInitializeMcp();
      } else {
        notifyToast(`OAuth failed: ${data.error || 'Cancelled'}`, 'error');
      }
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.id === 'smcpAddressSelect') {
      mcpUi.selectedAddressId = (target as HTMLSelectElement).value;
      mcpUi.manualAddressId = '';
      rerenderCallback();
    } else if (target.id === 'smcpMenuPartnerSelect') {
      mcpUi.selectedPartnerId = (target as HTMLSelectElement).value;
      rerenderCallback();
    } else if (target.id === 'smcpDiscoveryVeg') {
      mcpUi.discoveryVegOnly = (target as HTMLInputElement).checked;
      rerenderCallback();
    } else if (target.id === 'smcpDishVegOnly') {
      mcpUi.menuSearchVegOnly = (target as HTMLInputElement).checked;
    } else if (target.dataset.mcpToggleItem) {
      const [partnerId, swiggyItemId] = target.dataset.mcpToggleItem.split(':');
      const checked = (target as HTMLInputElement).checked;
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/menu-selection`, {
        method: 'PATCH',
        body: JSON.stringify({ swiggyItemId, selectedForCampus: checked }),
      })
        .then(() => refreshMcpCentreData())
        .catch((err) => notifyToast((err as Error).message, 'error'));
    } else if (target.dataset.mcpCampusPrice) {
      const [partnerId, swiggyItemId] = target.dataset.mcpCampusPrice.split(':');
      const val = Number((target as HTMLInputElement).value);
      if (!Number.isNaN(val) && val > 0) {
        void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/menu-selection`, {
          method: 'PATCH',
          body: JSON.stringify({ swiggyItemId, campusPriceInr: val }),
        })
          .then(() => {
            notifyToast(`Updated Campus selling price to ₹${val}.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
    } else if (target.dataset.mcpCuratedPrice) {
      const campusMenuId = target.dataset.mcpCuratedPrice;
      const val = Number((target as HTMLInputElement).value);
      if (!Number.isNaN(val) && val > 0) {
        void apiJson(`/api/campus/menu/items/${encodeURIComponent(campusMenuId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ campusPriceInr: val }),
        })
          .then(() => {
            notifyToast(`Updated Campus price to ₹${val}.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    if (target.id === 'smcpManualAddress') mcpUi.manualAddressId = target.value;
    if (target.id === 'smcpSearchName') mcpUi.searchName = target.value;
    if (target.id === 'smcpSearchLocation') mcpUi.searchLocation = target.value;
    if (target.id === 'smcpDishQuery') mcpUi.menuSearchQuery = target.value;
  });

  document.addEventListener('click', (event) => {
    const el = (event.target as HTMLElement | null)?.closest(
      '[data-mcp-tab],[data-mcp-action],[data-mcp-cuisine],[data-mcp-view-menu],[data-mcp-open-rest],[data-mcp-add-menu-dish],[data-mcp-add-search-dish],[data-mcp-curated-toggle],[data-mcp-curated-pub],[data-mcp-shortlist],[data-mcp-unshortlist],[data-mcp-onboard],[data-mcp-onboard-shortlist],[data-mcp-history],[data-mcp-cat],[data-mcp-select-partner],[data-mcp-save-partner],[data-mcp-status],[data-mcp-sync-menu],[data-mcp-publish-menu],[data-mcp-unpublish-all],[data-mcp-unpublish-item]'
    ) as HTMLElement | null;
    if (!el) return;

    if (el.dataset.mcpAddMenuDish && mcpUi.selectedRestaurant) {
      const item = mcpUi.menuItems.find((m) => m.swiggyItemId === el.dataset.mcpAddMenuDish);
      if (item) {
        void apiJson('/api/campus/menu/items', {
          method: 'POST',
          body: JSON.stringify({
            swiggyRestaurantId: mcpUi.selectedRestaurant.swiggyRestaurantId,
            restaurantName: mcpUi.selectedRestaurant.name,
            swiggyItemId: item.swiggyItemId,
            name: item.name,
            category: item.category,
            description: item.description,
            isVeg: item.isVeg,
            originalSwiggyPriceInr: item.priceInr,
            campusPriceInr: item.priceInr,
            imageUrl: item.imageUrl,
          }),
        })
          .then(() => {
            notifyToast(`Added "${item.name}" to Campus Menu.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
      return;
    }

    if (el.dataset.mcpAddSearchDish && mcpUi.menuSearchResults) {
      const item = mcpUi.menuSearchResults.find((m) => m.swiggyItemId === el.dataset.mcpAddSearchDish);
      if (item) {
        void apiJson('/api/campus/menu/items', {
          method: 'POST',
          body: JSON.stringify({
            swiggyRestaurantId: item.restaurantId || 'SWIGGY-SEARCH',
            restaurantName: item.restaurantName || 'Swiggy Partner',
            swiggyItemId: item.swiggyItemId,
            name: item.name,
            category: item.category,
            description: item.description,
            isVeg: item.isVeg,
            originalSwiggyPriceInr: item.priceInr,
            campusPriceInr: item.priceInr,
            imageUrl: item.imageUrl,
          }),
        })
          .then(() => {
            notifyToast(`Added "${item.name}" to Campus Menu.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
      return;
    }

    if (el.dataset.mcpCuratedToggle) {
      const [campusMenuId, enabledStr] = el.dataset.mcpCuratedToggle.split(':');
      void apiJson(`/api/campus/menu/items/${encodeURIComponent(campusMenuId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: enabledStr === 'true' }),
      })
        .then(() => refreshMcpCentreData())
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }

    if (el.dataset.mcpCuratedPub) {
      const [campusMenuId, pubStr] = el.dataset.mcpCuratedPub.split(':');
      void apiJson(`/api/campus/menu/items/${encodeURIComponent(campusMenuId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ published: pubStr === 'true' }),
      })
        .then(() => {
          notifyToast(pubStr === 'true' ? 'Published to Student Portal.' : 'Unpublished from Student Portal.', 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }

    if (el.dataset.mcpOpenRest) {
      const [restId, restName] = el.dataset.mcpOpenRest.split(':');
      void openRestaurantMenu({ swiggyRestaurantId: restId, name: restName, cuisines: [] }, false);
      return;
    }

    if (el.dataset.mcpTab) {
      mcpUi.subTab = el.dataset.mcpTab as McpSubTab;
      rerenderCallback();
      return;
    }
    if (el.dataset.mcpCuisine !== undefined) {
      mcpUi.searchCuisine = el.dataset.mcpCuisine;
      if (mcpUi.searchCuisine && activeAddressId()) {
        void runRestaurantSearch(false);
      } else {
        rerenderCallback();
      }
      return;
    }
    if (el.dataset.mcpCat) {
      mcpUi.menuActiveCategory = el.dataset.mcpCat;
      rerenderCallback();
      return;
    }
    if (el.dataset.mcpHistory) {
      mcpUi.searchName = el.dataset.mcpHistory;
      mcpUi.searchCuisine = '';
      mcpUi.searchLocation = '';
      void runRestaurantSearch(false);
      return;
    }
    if (el.dataset.mcpViewMenu) {
      const rest = mcpUi.restaurants.find((r) => r.swiggyRestaurantId === el.dataset.mcpViewMenu);
      if (rest) void openRestaurantMenu(rest, false);
      return;
    }
    if (el.dataset.mcpShortlist) {
      const rest = mcpUi.restaurants.find((r) => r.swiggyRestaurantId === el.dataset.mcpShortlist);
      if (rest) {
        void apiJson('/api/campus/shortlist', { method: 'POST', body: JSON.stringify(rest) })
          .then(() => {
            notifyToast(`${rest.name} shortlisted.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
      return;
    }
    if (el.dataset.mcpUnshortlist) {
      void apiJson(`/api/campus/shortlist/${encodeURIComponent(el.dataset.mcpUnshortlist)}`, { method: 'DELETE' })
        .then(() => refreshMcpCentreData())
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }
    if (el.dataset.mcpOnboard || el.dataset.mcpOnboardShortlist) {
      const id = el.dataset.mcpOnboard || el.dataset.mcpOnboardShortlist || '';
      const rest =
        mcpUi.restaurants.find((r) => r.swiggyRestaurantId === id) ||
        mcpUi.campus.shortlisted.find((s) => s.swiggyRestaurantId === id);
      if (rest) {
        void apiJson<{ partner: PartnerApplication }>('/api/campus/partners', {
          method: 'POST',
          body: JSON.stringify({
            swiggyRestaurantId: rest.swiggyRestaurantId,
            restaurantName: rest.name,
            cuisines: rest.cuisines,
            area: rest.area,
            status: 'Shortlisted',
          }),
        })
          .then((res) => {
            mcpUi.selectedPartnerId = res.partner.partnerId;
            mcpUi.subTab = 'onboarding';
            notifyToast(`Created partner application ${res.partner.partnerId}.`, 'success');
            return refreshMcpCentreData();
          })
          .catch((err) => notifyToast((err as Error).message, 'error'));
      }
      return;
    }
    if (el.dataset.mcpSelectPartner) {
      mcpUi.selectedPartnerId = el.dataset.mcpSelectPartner;
      rerenderCallback();
      return;
    }
    if (el.dataset.mcpSavePartner) {
      const partnerId = el.dataset.mcpSavePartner;
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '';
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          contact: { ownerName: val('edOwner'), phone: val('edPhone'), email: val('edEmail') },
          operatingSlots: {
            dinnerPrepStart: val('edPrepStart'),
            cutoffTime: val('edCutoff'),
            dispatchWindow: val('edDispatch'),
            maxBatchCapacity: Number(val('edCapacity')) || 60,
          },
          kitchenDispatch: {
            fssaiNumber: val('edFssai'),
            kitchenAddress: val('edKitchenAddr'),
            stagingBay: val('edBay'),
          },
        }),
      })
        .then(() => {
          notifyToast('Partner details saved.', 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }
    if (el.dataset.mcpStatus) {
      const [partnerId, status] = el.dataset.mcpStatus.split(':');
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
        .then(() => {
          notifyToast(`Partner ${partnerId} → ${status}.`, 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }
    if (el.dataset.mcpSyncMenu) {
      const partnerId = el.dataset.mcpSyncMenu;
      const addressId = activeAddressId();
      if (!addressId) {
        notifyToast('Select or enter a Swiggy addressId first.', 'error');
        return;
      }
      mcpUi.syncLoading = true;
      mcpUi.syncError = null;
      rerenderCallback();
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/sync-menu`, {
        method: 'POST',
        body: JSON.stringify({ addressId }),
      })
        .then(() => {
          mcpUi.subTab = 'menus';
          notifyToast('Menu imported from Swiggy MCP.', 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => {
          mcpUi.syncError = (err as Error).message;
          notifyToast(mcpUi.syncError, 'error');
          return refreshMcpCentreData();
        })
        .finally(() => {
          mcpUi.syncLoading = false;
          rerenderCallback();
        });
      return;
    }
    if (el.dataset.mcpPublishMenu) {
      const partnerId = el.dataset.mcpPublishMenu;
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/publish-menu`, { method: 'POST' })
        .then(() => {
          notifyToast('Selected items published to Campus Meals.', 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }
    if (el.dataset.mcpUnpublishAll) {
      const partnerId = el.dataset.mcpUnpublishAll;
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/unpublish-menu`, { method: 'POST', body: '{}' })
        .then(() => {
          notifyToast('Unpublished all campus menu items.', 'info');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }
    if (el.dataset.mcpUnpublishItem) {
      const [partnerId, swiggyItemId] = el.dataset.mcpUnpublishItem.split(':');
      void apiJson(`/api/campus/partners/${encodeURIComponent(partnerId)}/unpublish-menu`, {
        method: 'POST',
        body: JSON.stringify({ swiggyItemId }),
      })
        .then(() => {
          notifyToast('Item unpublished from Campus Meals.', 'info');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
      return;
    }

    const action = el.dataset.mcpAction;
    if (action === 'oauth-connect') void handleOAuthConnect();
    else if (action === 'init-session') void handleInitializeMcp();
    else if (action === 'disconnect') void handleDisconnectMcp();
    else if (action === 'load-addresses') void handleLoadAddresses();
    else if (action === 'toggle-token-input') {
      mcpUi.showTokenInput = !mcpUi.showTokenInput;
      rerenderCallback();
    } else if (action === 'save-manual-token') {
      const token = (document.getElementById('smcpManualToken') as HTMLInputElement | null)?.value || '';
      void apiJson('/api/mcp/token', { method: 'POST', body: JSON.stringify({ accessToken: token }) })
        .then(() => {
          mcpUi.showTokenInput = false;
          notifyToast('Server token saved. Initializing MCP session…', 'success');
          return handleInitializeMcp();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
    } else if (action === 'search-restaurants') void runRestaurantSearch(false);
    else if (action === 'search-more') void runRestaurantSearch(true);
    else if (action === 'reload-menu' && mcpUi.selectedRestaurant) void openRestaurantMenu(mcpUi.selectedRestaurant, false);
    else if (action === 'menu-load-more' && mcpUi.selectedRestaurant) void openRestaurantMenu(mcpUi.selectedRestaurant, true);
    else if (action === 'search-menu') void runDishSearch();
    else if (action === 'clear-dish-search') {
      mcpUi.menuSearchResults = null;
      rerenderCallback();
    } else if (action === 'toggle-new-partner') {
      mcpUi.showNewPartnerForm = !mcpUi.showNewPartnerForm;
      rerenderCallback();
    } else if (action === 'create-partner') {
      const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '';
      void apiJson<{ partner: PartnerApplication }>('/api/campus/partners', {
        method: 'POST',
        body: JSON.stringify({
          swiggyRestaurantId: val('npSwiggyId'),
          restaurantName: val('npName'),
          status: 'Shortlisted',
          contact: { ownerName: val('npOwner'), phone: val('npPhone'), email: val('npEmail') },
          kitchenDispatch: { kitchenAddress: val('npAddress') },
        }),
      })
        .then((res) => {
          mcpUi.showNewPartnerForm = false;
          mcpUi.selectedPartnerId = res.partner.partnerId;
          notifyToast(`Created application ${res.partner.partnerId}.`, 'success');
          return refreshMcpCentreData();
        })
        .catch((err) => notifyToast((err as Error).message, 'error'));
    } else if (action === 'refresh-all') {
      void refreshMcpCentreData();
    }
  });
}
