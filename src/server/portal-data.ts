import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getPublishedCampusDishes } from './campus-menu.js';

const DATA_DIR = process.env.VERCEL ? path.join('/tmp', '.cm-data') : path.resolve(process.cwd(), '.data');
const OPS_PATH = path.join(DATA_DIR, 'portal-ops.json');

export type PlanTier = '3-day' | '6-day' | 'monthly';
export type OrderStatus =
  | 'confirmed'
  | 'preparing'
  | 'packed'
  | 'ready_for_dispatch'
  | 'handed_over'
  | 'delivered'
  | 'skipped'
  | 'cancelled';

export interface CampusMealDish {
  id: string;
  name: string;
  description: string;
  isVeg: boolean;
  priceInr: number;
  slotId: string;
  restaurantId: string;
  restaurantName: string;
  imageUrl?: string;
}

export interface CampusPickupPoint {
  id: string;
  name: string;
  zone: string;
  active: boolean;
  batchCode: string;
}

export interface CampusMealSlot {
  id: string;
  label: string;
  deliveryWindow: string;
  cutoffTime: string;
  active: boolean;
}

export interface CampusOrder {
  orderId: string;
  studentId: string;
  studentName: string;
  subscriptionId: string;
  restaurantId: string;
  dishId: string;
  dishName: string;
  isVeg: boolean;
  mealDate: string; // YYYY-MM-DD (Asia/Kolkata)
  slotId: string;
  slotLabel: string;
  pickupPointId: string;
  pickupPointName: string;
  status: OrderStatus;
  paymentStatus: 'simulated_subscription_credit' | 'simulated_paid';
  lockedAtCutoff?: boolean;
  qrToken: string;
  qrVerifiedAt?: string;
  verifiedByRiderId?: string;
  riderId: string;
  amountInr: number;
  createdAt: string;
}

export interface StudentSubscription {
  subscriptionId: string;
  studentId: string;
  plan: PlanTier;
  status: 'active' | 'paused' | 'expired' | 'cancelled';
  mealsTotal: number;
  mealsRemaining: number;
  priceInr: number;
  startDate: string;
  endDate: string;
  startedAt: string;
  pausedUntil?: string | null;
}

export interface SubscriptionTransaction {
  txId: string;
  studentId: string;
  subscriptionId?: string;
  type: 'subscription_purchase' | 'wallet_topup' | 'meal_credit_deducted' | 'meal_credit_refunded';
  amountInr: number;
  creditsDelta: number;
  paymentStatus: 'simulated_paid' | 'simulated_credit';
  note: string;
  timestamp: string;
}

export interface ContactInquiry {
  id: string;
  name: string;
  email: string;
  role: string;
  message: string;
  createdAt: string;
}

export interface DeliveryBatch {
  batchId: string;
  mealDate: string;
  restaurantId: string;
  restaurantPickup: string;
  pickupPointId: string;
  pickupPointName: string;
  orderIds: string[];
  riderId?: string;
  status: 'pending_assignment' | 'assigned' | 'picked_up' | 'in_transit' | 'completed';
  assignedAt?: string;
  pickedUpAt?: string;
  completedAt?: string;
}

export interface FailedHandoverLog {
  id: string;
  timestamp: string;
  riderId: string;
  pickupPointId?: string;
  reason: string;
  qrSnippet: string;
}

export interface PortalOpsStore {
  walletBalances: Record<string, number>;
  subscriptions: Record<string, StudentSubscription>;
  subscriptionHistory: Array<{ subscriptionId?: string; studentId: string; plan: PlanTier; status: string; period: string }>;
  transactions: SubscriptionTransaction[];
  pickupPoints: CampusPickupPoint[];
  mealSlots: CampusMealSlot[];
  menu: CampusMealDish[];
  orders: CampusOrder[];
  batches: DeliveryBatch[];
  failedHandovers: FailedHandoverLog[];
  riderAvailability: Record<string, 'online' | 'offline'>;
  inquiries: ContactInquiry[];
}

export const PLAN_CATALOG: Record<PlanTier, { meals: number; days: number; priceInr: number; label: string }> = {
  '3-day': { meals: 3, days: 3, priceInr: 369, label: '3-Day Trial Pass' },
  '6-day': { meals: 6, days: 6, priceInr: 714, label: '6-Day Week Pass' },
  monthly: { meals: 26, days: 30, priceInr: 2990, label: 'Monthly Campus Pass' },
};

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function resolveBusinessNow(explicitNow?: Date): Date {
  if (explicitNow) return explicitNow;
  // Strictly disabled in production so a test clock can never bypass real cutoff rules.
  if (process.env.NODE_ENV !== 'production' && process.env.TEST_NOW_ISO) {
    const parsed = new Date(process.env.TEST_NOW_ISO);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function getIstClock(now?: Date): { dateStr: string; timeStr: string } {
  const effectiveNow = resolveBusinessNow(now);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(effectiveNow);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return {
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
    timeStr: `${get('hour')}:${get('minute')}`,
  };
}

export function todayDateStr(): string {
  return getIstClock().dateStr;
}

export function addDaysToDateStr(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function isPastCutoffForDate(mealDate: string, cutoffTime = '20:00', now?: Date): boolean {
  const ist = getIstClock(now);
  if (mealDate < ist.dateStr) return true;
  if (mealDate > ist.dateStr) return false;
  return ist.timeStr >= cutoffTime;
}

function generateQrToken(orderId: string, mealDate: string): string {
  const sig = crypto.createHash('sha256').update(`${orderId}:${mealDate}:cmk-qr-v1`).digest('hex').slice(0, 8).toUpperCase();
  return `CMK-${mealDate.replace(/-/g, '')}-${orderId}-${sig}`;
}

export function loadPortalOps(): PortalOpsStore {
  ensureDir();
  if (fs.existsSync(OPS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(OPS_PATH, 'utf8')) as Partial<PortalOpsStore>;
      if (Array.isArray(parsed.orders) && Array.isArray(parsed.menu)) {
        return {
          walletBalances: parsed.walletBalances || {},
          subscriptions: parsed.subscriptions || {},
          subscriptionHistory: Array.isArray(parsed.subscriptionHistory) ? parsed.subscriptionHistory : [],
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
          pickupPoints: Array.isArray(parsed.pickupPoints) ? parsed.pickupPoints : [],
          mealSlots: Array.isArray(parsed.mealSlots) ? parsed.mealSlots : [],
          menu: parsed.menu,
          orders: parsed.orders,
          batches: Array.isArray(parsed.batches) ? parsed.batches : [],
          failedHandovers: Array.isArray(parsed.failedHandovers) ? parsed.failedHandovers : [],
          riderAvailability: parsed.riderAvailability || {},
          inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
        };
      }
    } catch {
      // re-seed
    }
  }

  const today = todayDateStr();
  const tomorrow = addDaysToDateStr(today, 1);
  const day2 = addDaysToDateStr(today, 2);
  const subId = 'SUB-101-INIT';

  const initial: PortalOpsStore = {
    walletBalances: { 'STU-101': 4500 },
    subscriptions: {
      'STU-101': {
        subscriptionId: subId,
        studentId: 'STU-101',
        plan: 'monthly',
        status: 'active',
        mealsTotal: 26,
        mealsRemaining: 22,
        priceInr: 2990,
        startDate: today,
        endDate: addDaysToDateStr(today, 30),
        startedAt: new Date().toISOString(),
        pausedUntil: null,
      },
    },
    subscriptionHistory: [
      { subscriptionId: 'SUB-101-PREV', studentId: 'STU-101', plan: '6-day', status: 'expired', period: 'Previous cycle · 6/6 meals' },
    ],
    transactions: [
      {
        txId: 'TX-SEED-001',
        studentId: 'STU-101',
        subscriptionId: subId,
        type: 'subscription_purchase',
        amountInr: 2990,
        creditsDelta: 26,
        paymentStatus: 'simulated_paid',
        note: 'Initial Monthly Campus Pass (simulated closed-loop)',
        timestamp: new Date().toISOString(),
      },
    ],
    pickupPoints: [
      { id: 'PP-GANGA', name: 'Ganga Block A', zone: 'North Hostel', active: true, batchCode: 'B-204' },
      { id: 'PP-YAMUNA', name: 'Yamuna Gate', zone: 'East Hostel', active: true, batchCode: 'B-205' },
      { id: 'PP-SARASWATI', name: 'Saraswati Hostel', zone: 'Central Campus', active: true, batchCode: 'B-206' },
      { id: 'PP-TAGORE', name: 'Tagore Court', zone: 'South Wing', active: true, batchCode: 'B-207' },
      { id: 'PP-NORTH', name: 'North Gate', zone: 'Academic Block', active: true, batchCode: 'B-208' },
    ],
    mealSlots: [
      { id: 'SLOT-2200', label: 'Dinner Batch 1', deliveryWindow: '10:00 PM - 10:20 PM', cutoffTime: '20:00', active: true },
      { id: 'SLOT-2300', label: 'Midnight Batch 2', deliveryWindow: '11:00 PM - 11:20 PM', cutoffTime: '20:00', active: true },
      { id: 'SLOT-2345', label: 'Late Study Slot', deliveryWindow: '11:45 PM - 12:05 AM', cutoffTime: '20:00', active: true },
    ],
    menu: [
      {
        id: 'DISH-1',
        name: 'Rajma Chawal & Mint Raita Bowl',
        description: 'Slow-simmered Kashmiri rajma over steamed basmati with roasted jeera raita.',
        isVeg: true,
        priceInr: 129,
        slotId: 'SLOT-2200',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
      },
      {
        id: 'DISH-2',
        name: 'Paneer Tikka Masala & 2 Lachha Parathas',
        description: 'Charred cottage cheese cubes in rich tomato-cashew gravy with flaky parathas.',
        isVeg: true,
        priceInr: 139,
        slotId: 'SLOT-2200',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
      },
      {
        id: 'DISH-3',
        name: 'Chicken Tikka Kathi Roll + Masala Chaas',
        description: 'Smoky tandoori chicken wrapped in whole-wheat paratha with mint chutney.',
        isVeg: false,
        priceInr: 149,
        slotId: 'SLOT-2300',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
      },
      {
        id: 'DISH-4',
        name: 'Ghee Dal Khichdi & Aloo Chokha',
        description: 'Comfort moong-masoor khichdi tempered with desi ghee and garlic.',
        isVeg: true,
        priceInr: 119,
        slotId: 'SLOT-2345',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
      },
    ],
    orders: [
      {
        orderId: 'ORD-901',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: subId,
        restaurantId: 'REST-01',
        dishId: 'DISH-1',
        dishName: 'Rajma Chawal & Mint Raita Bowl',
        isVeg: true,
        mealDate: today,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Block A',
        status: 'ready_for_dispatch',
        paymentStatus: 'simulated_subscription_credit',
        qrToken: generateQrToken('ORD-901', today),
        riderId: 'RID-201',
        amountInr: 129,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-902',
        studentId: 'STU-102',
        studentName: 'Diya Nair',
        subscriptionId: 'SUB-102',
        restaurantId: 'REST-01',
        dishId: 'DISH-2',
        dishName: 'Paneer Tikka Masala & 2 Lachha Parathas',
        isVeg: true,
        mealDate: today,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-SARASWATI',
        pickupPointName: 'Saraswati Hostel',
        status: 'packed',
        paymentStatus: 'simulated_subscription_credit',
        qrToken: generateQrToken('ORD-902', today),
        riderId: 'RID-201',
        amountInr: 139,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-903',
        studentId: 'STU-103',
        studentName: 'Kabir Rao',
        subscriptionId: 'SUB-103',
        restaurantId: 'REST-01',
        dishId: 'DISH-3',
        dishName: 'Chicken Tikka Kathi Roll + Masala Chaas',
        isVeg: false,
        mealDate: today,
        slotId: 'SLOT-2300',
        slotLabel: 'Midnight Batch 2 (11:00 PM)',
        pickupPointId: 'PP-YAMUNA',
        pickupPointName: 'Yamuna Gate',
        status: 'preparing',
        paymentStatus: 'simulated_subscription_credit',
        qrToken: generateQrToken('ORD-903', today),
        riderId: 'RID-201',
        amountInr: 149,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-904',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: subId,
        restaurantId: 'REST-01',
        dishId: 'DISH-2',
        dishName: 'Paneer Tikka Masala & 2 Lachha Parathas',
        isVeg: true,
        mealDate: tomorrow,
        slotId: 'SLOT-2200',
        slotLabel: 'Dinner Batch 1 (10:00 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Block A',
        status: 'confirmed',
        paymentStatus: 'simulated_subscription_credit',
        qrToken: generateQrToken('ORD-904', tomorrow),
        riderId: 'RID-201',
        amountInr: 139,
        createdAt: new Date().toISOString(),
      },
      {
        orderId: 'ORD-905',
        studentId: 'STU-101',
        studentName: 'Aarav Mehta',
        subscriptionId: subId,
        restaurantId: 'REST-01',
        dishId: 'DISH-4',
        dishName: 'Ghee Dal Khichdi & Aloo Chokha',
        isVeg: true,
        mealDate: day2,
        slotId: 'SLOT-2345',
        slotLabel: 'Late Study Slot (11:45 PM)',
        pickupPointId: 'PP-GANGA',
        pickupPointName: 'Ganga Block A',
        status: 'confirmed',
        paymentStatus: 'simulated_subscription_credit',
        qrToken: generateQrToken('ORD-905', day2),
        riderId: 'RID-201',
        amountInr: 119,
        createdAt: new Date().toISOString(),
      },
    ],
    riderAvailability: { 'RID-201': 'online' },
    batches: [],
    failedHandovers: [],
    inquiries: [],
  };
  savePortalOps(initial);
  return initial;
}

export function savePortalOps(store: PortalOpsStore): void {
  ensureDir();
  fs.writeFileSync(OPS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

export function createStudentMealOrder(params: {
  studentId: string;
  studentName: string;
  dishId: string;
  mealDate: string;
  pickupPointId: string;
  slotId?: string;
  now?: Date;
}): { ok: boolean; status: number; error?: string; order?: CampusOrder } {
  const ops = loadPortalOps();
  const sub = ops.subscriptions[params.studentId];
  if (!sub || sub.status !== 'active') {
    return { ok: false, status: 400, error: 'An active subscription is required to schedule meals.' };
  }
  if (sub.mealsRemaining <= 0) {
    sub.status = 'expired';
    savePortalOps(ops);
    return { ok: false, status: 400, error: 'No remaining meal credits in your subscription.' };
  }
  if (isPastCutoffForDate(params.mealDate, '20:00', params.now)) {
    return { ok: false, status: 400, error: `8:00 PM IST cutoff has passed for ${params.mealDate}.` };
  }

  const duplicate = ops.orders.find(
    (o) => o.studentId === params.studentId && o.mealDate === params.mealDate && o.status !== 'cancelled'
  );
  if (duplicate) {
    return { ok: false, status: 409, error: `You already have an order (${duplicate.orderId}) for ${params.mealDate}.` };
  }

  // Only allow published & enabled Campus Menu dishes (or seeded fallback only when no live Campus Menu dishes are published)
  const published = getPublishedCampusDishes();
  const pubDish = published.find((d) => d.campusMenuId === params.dishId);
  const fallbackDish = published.length === 0 ? ops.menu.find((m) => m.id === params.dishId) : undefined;
  const chosen = pubDish
    ? {
        id: pubDish.campusMenuId,
        name: pubDish.name,
        isVeg: pubDish.isVeg,
        priceInr: pubDish.campusPriceInr,
        restaurantId: pubDish.swiggyRestaurantId,
      }
    : fallbackDish;

  if (!chosen) {
    return { ok: false, status: 400, error: 'Selected dish is not published or enabled in Campus Meals.' };
  }

  const pp = ops.pickupPoints.find((pt) => pt.id === params.pickupPointId && pt.active) || ops.pickupPoints[0];
  const slot = ops.mealSlots.find((s) => s.id === (params.slotId || 'SLOT-2200')) || ops.mealSlots[0];
  const orderId = `ORD-${Date.now().toString().slice(-6)}`;

  const order: CampusOrder = {
    orderId,
    studentId: params.studentId,
    studentName: params.studentName,
    subscriptionId: sub.subscriptionId,
    restaurantId: chosen.restaurantId,
    dishId: chosen.id,
    dishName: chosen.name,
    isVeg: chosen.isVeg,
    mealDate: params.mealDate,
    slotId: slot.id,
    slotLabel: `${slot.label} (${slot.deliveryWindow.split(' - ')[0]})`,
    pickupPointId: pp.id,
    pickupPointName: pp.name,
    status: 'confirmed',
    paymentStatus: 'simulated_subscription_credit',
    qrToken: generateQrToken(orderId, params.mealDate),
    riderId: 'RID-201',
    amountInr: chosen.priceInr,
    createdAt: new Date().toISOString(),
  };

  sub.mealsRemaining -= 1;
  if (sub.mealsRemaining === 0) sub.status = 'expired';
  ops.orders.push(order);
  ops.transactions.unshift({
    txId: `TX-${Date.now()}`,
    studentId: params.studentId,
    subscriptionId: sub.subscriptionId,
    type: 'meal_credit_deducted',
    amountInr: chosen.priceInr,
    creditsDelta: -1,
    paymentStatus: 'simulated_credit',
    note: `Scheduled ${chosen.name} for ${params.mealDate}`,
    timestamp: new Date().toISOString(),
  });
  savePortalOps(ops);
  return { ok: true, status: 201, order };
}

export function computeDemandSummary(mealDate: string) {
  const ops = loadPortalOps();
  const dateOrders = ops.orders.filter((o) => o.mealDate === mealDate);
  const confirmed = dateOrders.filter((o) => o.status !== 'skipped' && o.status !== 'cancelled');
  const skipped = dateOrders.filter((o) => o.status === 'skipped');
  const cancelled = dateOrders.filter((o) => o.status === 'cancelled');

  const byRestaurantAndDish: Record<string, { restaurantId: string; dishName: string; count: number }> = {};
  const byPickupPoint: Record<string, number> = {};
  let revenueInr = 0;

  for (const o of confirmed) {
    const key = `${o.restaurantId}::${o.dishName}`;
    if (!byRestaurantAndDish[key]) {
      byRestaurantAndDish[key] = { restaurantId: o.restaurantId, dishName: o.dishName, count: 0 };
    }
    byRestaurantAndDish[key].count += 1;
    byPickupPoint[o.pickupPointName] = (byPickupPoint[o.pickupPointName] || 0) + 1;
    revenueInr += o.amountInr;
  }

  return {
    mealDate,
    totalConfirmed: confirmed.length,
    totalSkipped: skipped.length,
    totalCancelled: cancelled.length,
    estimatedRevenueInr: revenueInr,
    byRestaurantAndDish: Object.values(byRestaurantAndDish),
    byPickupPoint,
    lockedCount: confirmed.filter((o) => o.lockedAtCutoff).length,
  };
}

export function runDemandLock(mealDate: string) {
  const ops = loadPortalOps();
  let newlyLocked = 0;
  for (const o of ops.orders) {
    if (o.mealDate === mealDate && o.status !== 'skipped' && o.status !== 'cancelled' && !o.lockedAtCutoff) {
      o.lockedAtCutoff = true;
      newlyLocked += 1;
    }
  }
  savePortalOps(ops);
  const batches = syncBatchesForDate(mealDate);
  return { newlyLocked, batches, summary: computeDemandSummary(mealDate) };
}

export function syncBatchesForDate(mealDate: string): DeliveryBatch[] {
  const ops = loadPortalOps();
  const eligible = ops.orders.filter(
    (o) => o.mealDate === mealDate && o.status !== 'skipped' && o.status !== 'cancelled'
  );
  const grouped = new Map<string, CampusOrder[]>();
  for (const o of eligible) {
    const key = `${o.restaurantId}::${o.pickupPointId}`;
    const arr = grouped.get(key) || [];
    arr.push(o);
    grouped.set(key, arr);
  }

  for (const [key, orders] of grouped.entries()) {
    const [restaurantId, pickupPointId] = key.split('::');
    const batchId = `BATCH-${mealDate.replace(/-/g, '')}-${pickupPointId}`;
    const existing = ops.batches.find((b) => b.batchId === batchId);
    const orderIds = orders.map((o) => o.orderId);
    if (existing) {
      existing.orderIds = orderIds;
    } else {
      ops.batches.push({
        batchId,
        mealDate,
        restaurantId,
        restaurantPickup: 'Central Partner Kitchen 01 — Staging Bay 1',
        pickupPointId,
        pickupPointName: orders[0].pickupPointName,
        orderIds,
        status: 'pending_assignment',
      });
    }
  }
  savePortalOps(ops);
  return ops.batches.filter((b) => b.mealDate === mealDate);
}

export function assignBatchToRider(batchId: string, riderId: string): {
  ok: boolean;
  status: number;
  error?: string;
  batch?: DeliveryBatch;
} {
  const ops = loadPortalOps();
  const batch = ops.batches.find((b) => b.batchId === batchId);
  if (!batch) {
    return { ok: false, status: 404, error: 'Delivery batch not found.' };
  }
  if (batch.riderId === riderId && batch.status !== 'pending_assignment') {
    return { ok: false, status: 409, error: `Batch ${batchId} is already assigned to ${riderId}.` };
  }
  batch.riderId = riderId;
  batch.status = 'assigned';
  batch.assignedAt = new Date().toISOString();
  for (const oid of batch.orderIds) {
    const o = ops.orders.find((ord) => ord.orderId === oid);
    if (o) o.riderId = riderId;
  }
  savePortalOps(ops);
  return { ok: true, status: 200, batch };
}

export function updateRiderBatchStatus(
  batchId: string,
  riderId: string,
  nextStatus: 'picked_up' | 'in_transit' | 'completed'
): { ok: boolean; status: number; error?: string; batch?: DeliveryBatch } {
  const ops = loadPortalOps();
  const batch = ops.batches.find((b) => b.batchId === batchId);
  if (!batch) return { ok: false, status: 404, error: 'Batch not found.' };
  if (batch.riderId !== riderId) {
    return { ok: false, status: 403, error: 'Forbidden: batch is not assigned to this rider.' };
  }
  const validOrder: Record<DeliveryBatch['status'], Array<'picked_up' | 'in_transit' | 'completed'>> = {
    pending_assignment: [],
    assigned: ['picked_up'],
    picked_up: ['in_transit', 'completed'],
    in_transit: ['completed'],
    completed: [],
  };
  if (!validOrder[batch.status].includes(nextStatus)) {
    return { ok: false, status: 400, error: `Invalid batch transition from ${batch.status} to ${nextStatus}.` };
  }
  batch.status = nextStatus;
  if (nextStatus === 'picked_up') batch.pickedUpAt = new Date().toISOString();
  if (nextStatus === 'completed') batch.completedAt = new Date().toISOString();
  savePortalOps(ops);
  return { ok: true, status: 200, batch };
}

const redeemingTokens = new Set<string>();

function recordFailedHandover(ops: PortalOpsStore, riderId: string, pickupPointId: string | undefined, reason: string, token: string): void {
  ops.failedHandovers.unshift({
    id: `FH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    riderId,
    pickupPointId,
    reason,
    qrSnippet: token ? `${token.slice(0, 14)}…` : 'EMPTY',
  });
  ops.failedHandovers = ops.failedHandovers.slice(0, 100);
  savePortalOps(ops);
}

export function verifyRiderQr(params: {
  qrToken: string;
  riderId: string;
  expectedPickupPointId?: string;
}): { ok: boolean; status: number; error?: string; order?: CampusOrder } {
  const token = params.qrToken.trim();
  const ops = loadPortalOps();

  if (!token) {
    const err = 'Invalid QR: QR code is empty.';
    recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
    return { ok: false, status: 400, error: err };
  }

  if (redeemingTokens.has(token)) {
    return { ok: false, status: 409, error: 'Concurrent redemption detected: QR is already being redeemed.' };
  }

  redeemingTokens.add(token);
  try {
    const order = ops.orders.find((o) => o.qrToken === token);
    if (!order) {
      const err = 'Invalid QR: Unrecognized Campus Meals QR token.';
      recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
      return { ok: false, status: 400, error: err };
    }

    if (order.status === 'delivered' || order.qrVerifiedAt) {
      const err = `Already redeemed: Order ${order.orderId} was already verified at ${order.qrVerifiedAt || 'earlier'}.`;
      recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
      return { ok: false, status: 409, error: err };
    }

    if (order.status === 'cancelled' || order.status === 'skipped') {
      const err = `Order ${order.orderId} is ${order.status} and cannot be handed over.`;
      recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
      return { ok: false, status: 409, error: err };
    }

    const today = todayDateStr();
    if (order.mealDate !== today) {
      const err = `Wrong meal date: QR is scheduled for ${order.mealDate}, not today (${today}).`;
      recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
      return { ok: false, status: 400, error: err };
    }

    if (params.expectedPickupPointId && order.pickupPointId !== params.expectedPickupPointId) {
      const err = `Wrong pickup point: QR belongs to ${order.pickupPointName}, not the selected stop.`;
      recordFailedHandover(ops, params.riderId, params.expectedPickupPointId, err, token);
      return { ok: false, status: 400, error: err };
    }

    order.status = 'delivered';
    order.qrVerifiedAt = new Date().toISOString();
    order.verifiedByRiderId = params.riderId;
    savePortalOps(ops);

    return { ok: true, status: 200, order };
  } finally {
    redeemingTokens.delete(token);
  }
}
