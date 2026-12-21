import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CAMPUS_MENU_PATH = path.join(DATA_DIR, 'campus-menu.json');

export interface CampusMenuEntry {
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

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadCampusMenu(): CampusMenuEntry[] {
  ensureDir();
  if (!fs.existsSync(CAMPUS_MENU_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(CAMPUS_MENU_PATH, 'utf8')) as CampusMenuEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCampusMenu(entries: CampusMenuEntry[]): void {
  ensureDir();
  fs.writeFileSync(CAMPUS_MENU_PATH, JSON.stringify(entries, null, 2), 'utf8');
}

export function makeCampusMenuId(swiggyRestaurantId: string, swiggyItemId: string): string {
  const cleanRest = swiggyRestaurantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanItem = swiggyItemId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `CMK-M-${cleanRest}-${cleanItem}`;
}

/**
 * Deduplicates menu entries by `(restaurantId, normalizedDishName)` while preserving
 * legitimate variations across different restaurants or distinct dish names.
 */
export function deduplicateCampusDishes<
  T extends { swiggyRestaurantId?: string; restaurantId?: string; name: string },
>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const rest = (item.swiggyRestaurantId || item.restaurantId || 'default').trim().toLowerCase();
    const dish = item.name.trim().toLowerCase();
    const key = `${rest}::${dish}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function upsertCampusMenuItem(input: {
  partnerId?: string;
  swiggyRestaurantId: string;
  restaurantName: string;
  swiggyItemId: string;
  name: string;
  category?: string;
  description?: string;
  isVeg?: boolean;
  originalSwiggyPriceInr?: number;
  campusPriceInr?: number;
  imageUrl?: string;
  enabled?: boolean;
  published?: boolean;
}): { ok: boolean; error?: string; entry?: CampusMenuEntry; menu: CampusMenuEntry[] } {
  const swiggyRestaurantId = String(input.swiggyRestaurantId || '').trim();
  const swiggyItemId = String(input.swiggyItemId || '').trim();
  const name = String(input.name || '').trim();

  if (!swiggyRestaurantId || !swiggyItemId || !name) {
    return { ok: false, error: 'swiggyRestaurantId, swiggyItemId, and name are required.', menu: loadCampusMenu() };
  }

  const rawCampusPrice =
    input.campusPriceInr !== undefined ? Number(input.campusPriceInr) : Number(input.originalSwiggyPriceInr ?? 129);
  if (!Number.isFinite(rawCampusPrice) || rawCampusPrice <= 0 || rawCampusPrice > 5000) {
    return { ok: false, error: 'campusPriceInr must be between ₹1 and ₹5000.', menu: loadCampusMenu() };
  }

  const menu = loadCampusMenu();
  const now = new Date().toISOString();
  const campusMenuId = makeCampusMenuId(swiggyRestaurantId, swiggyItemId);
  const normalizedName = name.toLowerCase();
  const existing = menu.find(
    (m) =>
      m.campusMenuId === campusMenuId ||
      (m.swiggyRestaurantId === swiggyRestaurantId && m.swiggyItemId === swiggyItemId) ||
      (m.swiggyRestaurantId.toLowerCase() === swiggyRestaurantId.toLowerCase() &&
        m.name.trim().toLowerCase() === normalizedName)
  );

  if (existing) {
    // Refresh Swiggy metadata without overwriting curated Campus Meals price, enabled, or published state
    existing.name = name;
    existing.restaurantName = input.restaurantName || existing.restaurantName;
    if (input.partnerId) existing.partnerId = input.partnerId;
    if (input.category) existing.category = input.category;
    if (input.description !== undefined) existing.description = input.description;
    if (typeof input.isVeg === 'boolean') existing.isVeg = input.isVeg;
    if (typeof input.originalSwiggyPriceInr === 'number' && Number.isFinite(input.originalSwiggyPriceInr)) {
      existing.originalSwiggyPriceInr = input.originalSwiggyPriceInr;
    }
    if (input.imageUrl) existing.imageUrl = input.imageUrl;
    existing.lastSyncedAt = now;
    existing.updatedAt = now;
    saveCampusMenu(menu);
    return { ok: true, entry: existing, menu };
  }

  const created: CampusMenuEntry = {
    campusMenuId,
    partnerId: input.partnerId || 'SWIGGY-DIRECT',
    swiggyRestaurantId,
    restaurantName: input.restaurantName || 'Swiggy Partner',
    swiggyItemId,
    name,
    category: input.category || 'Main Course',
    description: input.description || '',
    isVeg: input.isVeg !== false,
    originalSwiggyPriceInr: input.originalSwiggyPriceInr,
    campusPriceInr: Math.round(rawCampusPrice * 100) / 100,
    imageUrl: input.imageUrl,
    enabled: input.enabled !== false,
    published: Boolean(input.published),
    lastSyncedAt: now,
    updatedAt: now,
  };
  menu.unshift(created);
  saveCampusMenu(menu);
  return { ok: true, entry: created, menu };
}

export function updateCampusMenuItem(
  campusMenuId: string,
  patch: { campusPriceInr?: number; enabled?: boolean; published?: boolean }
): { ok: boolean; status: number; error?: string; entry?: CampusMenuEntry; menu: CampusMenuEntry[] } {
  const menu = loadCampusMenu();
  const target = menu.find((m) => m.campusMenuId === campusMenuId);
  if (!target) {
    return { ok: false, status: 404, error: 'Campus menu item not found.', menu };
  }

  if (patch.campusPriceInr !== undefined) {
    const p = Number(patch.campusPriceInr);
    if (!Number.isFinite(p) || p <= 0 || p > 5000) {
      return { ok: false, status: 400, error: 'campusPriceInr must be between ₹1 and ₹5000.', menu };
    }
    target.campusPriceInr = Math.round(p * 100) / 100;
  }
  if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled;
  if (typeof patch.published === 'boolean') target.published = patch.published;
  target.updatedAt = new Date().toISOString();

  saveCampusMenu(menu);
  return { ok: true, status: 200, entry: target, menu };
}

export function getPublishedCampusDishes(): CampusMenuEntry[] {
  return deduplicateCampusDishes(loadCampusMenu().filter((m) => m.enabled && m.published));
}
