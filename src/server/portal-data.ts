import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getPublishedCampusDishes } from './campus-menu.js';
import { updatePortalUserCampusZone } from './portal-auth.js';
import {
  computeQrValidityWindow,
  decryptQrTokenForStudent,
  encryptQrTokenForStudent,
  generateQrCredential,
  hashQrToken,
  makeCorrelationId,
  resolveEffectiveQrStatus,
  type DeliveryEventRecord,
  type QrPassRecord,
} from './qr-service.js';
import {
  DEFAULT_PRICING_CONFIG,
  getActiveJsonPricingConfig,
  isValidAddonType,
  LEGACY_PLAN_CATALOG,
  type ActivePlanTier,
  type AddonType,
  type PlanTier,
  type PricingConfig,
} from './pricing-engine.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const OPS_PATH = path.join(DATA_DIR, 'portal-ops.json');

export type { ActivePlanTier, AddonType, PlanTier };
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
  addonType?: AddonType;
  addonPriceInr?: number;
  pricingVersion?: number;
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
  pricingVersion?: number;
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
  qrPasses: QrPassRecord[];
  deliveryEvents: DeliveryEventRecord[];
  riderAvailability: Record<string, 'online' | 'offline'>;
  inquiries: ContactInquiry[];
}

export const PLAN_CATALOG: Record<PlanTier, { meals: number; days: number; priceInr: number; label: string }> = {
  'trial-1': {
    meals: DEFAULT_PRICING_CONFIG.plans['trial-1'].meals,
    days: DEFAULT_PRICING_CONFIG.plans['trial-1'].days,
    priceInr: DEFAULT_PRICING_CONFIG.plans['trial-1'].priceInr,
    label: DEFAULT_PRICING_CONFIG.plans['trial-1'].name,
  },
  '5-night': {
    meals: DEFAULT_PRICING_CONFIG.plans['5-night'].meals,
    days: DEFAULT_PRICING_CONFIG.plans['5-night'].days,
    priceInr: DEFAULT_PRICING_CONFIG.plans['5-night'].priceInr,
    label: DEFAULT_PRICING_CONFIG.plans['5-night'].name,
  },
  '15-day': {
    meals: DEFAULT_PRICING_CONFIG.plans['15-day'].meals,
    days: DEFAULT_PRICING_CONFIG.plans['15-day'].days,
    priceInr: DEFAULT_PRICING_CONFIG.plans['15-day'].priceInr,
    label: DEFAULT_PRICING_CONFIG.plans['15-day'].name,
  },
  monthly: {
    meals: DEFAULT_PRICING_CONFIG.plans.monthly.meals,
    days: DEFAULT_PRICING_CONFIG.plans.monthly.days,
    priceInr: DEFAULT_PRICING_CONFIG.plans.monthly.priceInr,
    label: DEFAULT_PRICING_CONFIG.plans.monthly.name,
  },
  ...LEGACY_PLAN_CATALOG,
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
          qrPasses: Array.isArray(parsed.qrPasses) ? parsed.qrPasses : [],
          deliveryEvents: Array.isArray(parsed.deliveryEvents) ? parsed.deliveryEvents : [],
          riderAvailability: parsed.riderAvailability || {},
          inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
        };
      }
    } catch {
      // re-seed
    }
  }

  const today = todayDateStr();
  const yesterday = addDaysToDateStr(today, -1);
  const tomorrow = addDaysToDateStr(today, 1);
  const day2 = addDaysToDateStr(today, 2);
  const nowIso = new Date().toISOString();

  const initialOrders: CampusOrder[] = [
    {
      orderId: 'ORD-901',
      studentId: 'STU-101',
      studentName: 'Aarav Mehta',
      subscriptionId: 'SUB-101-INIT',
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
      qrToken: 'PASS:QRP-SEED-ORD-901',
      riderId: 'RID-201',
      amountInr: 139,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-902',
      studentId: 'STU-102',
      studentName: 'Diya Nair',
      subscriptionId: 'SUB-102-INIT',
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
      qrToken: 'PASS:QRP-SEED-ORD-902',
      riderId: 'RID-201',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-903',
      studentId: 'STU-103',
      studentName: 'Kabir Rao',
      subscriptionId: 'SUB-103-INIT',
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
      qrToken: 'PASS:QRP-SEED-ORD-903',
      riderId: 'RID-201',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-906',
      studentId: 'STU-104',
      studentName: 'Ananya Sharma',
      subscriptionId: 'SUB-104-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-1',
      dishName: 'Rajma Chawal & Mint Raita Bowl',
      isVeg: false,
      mealDate: today,
      slotId: 'SLOT-2200',
      slotLabel: 'Dinner Batch 1 (10:00 PM)',
      pickupPointId: 'PP-TAGORE',
      pickupPointName: 'Tagore Court',
      status: 'ready_for_dispatch',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-906',
      riderId: 'RID-201',
      amountInr: 159,
      addonType: 'egg',
      addonPriceInr: 20,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-907',
      studentId: 'STU-105',
      studentName: 'Rohan Verma',
      subscriptionId: 'SUB-105-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-4',
      dishName: 'Ghee Dal Khichdi & Aloo Chokha',
      isVeg: true,
      mealDate: today,
      slotId: 'SLOT-2345',
      slotLabel: 'Late Study Slot (11:45 PM)',
      pickupPointId: 'PP-NORTH',
      pickupPointName: 'North Gate',
      status: 'confirmed',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-907',
      riderId: 'RID-201',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-908',
      studentId: 'STU-106',
      studentName: 'Meera Iyer',
      subscriptionId: 'SUB-106-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-2',
      dishName: 'Paneer Tikka Masala & 2 Lachha Parathas',
      isVeg: true,
      mealDate: today,
      slotId: 'SLOT-2200',
      slotLabel: 'Dinner Batch 1 (10:00 PM)',
      pickupPointId: 'PP-GANGA',
      pickupPointName: 'Ganga Block A',
      status: 'delivered',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-908',
      qrVerifiedAt: nowIso,
      verifiedByRiderId: 'RID-201',
      riderId: 'RID-201',
      amountInr: 159,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-904',
      studentId: 'STU-101',
      studentName: 'Aarav Mehta',
      subscriptionId: 'SUB-101-INIT',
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
      qrToken: 'PASS:QRP-SEED-ORD-904',
      riderId: 'RID-201',
      amountInr: 139,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-905',
      studentId: 'STU-101',
      studentName: 'Aarav Mehta',
      subscriptionId: 'SUB-101-INIT',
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
      qrToken: 'PASS:QRP-SEED-ORD-905',
      riderId: 'RID-201',
      amountInr: 139,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-909',
      studentId: 'STU-102',
      studentName: 'Diya Nair',
      subscriptionId: 'SUB-102-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-1',
      dishName: 'Rajma Chawal & Mint Raita Bowl',
      isVeg: true,
      mealDate: tomorrow,
      slotId: 'SLOT-2200',
      slotLabel: 'Dinner Batch 1 (10:00 PM)',
      pickupPointId: 'PP-SARASWATI',
      pickupPointName: 'Saraswati Hostel',
      status: 'confirmed',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-909',
      riderId: 'RID-201',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-910',
      studentId: 'STU-104',
      studentName: 'Ananya Sharma',
      subscriptionId: 'SUB-104-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-3',
      dishName: 'Chicken Tikka Kathi Roll + Masala Chaas',
      isVeg: false,
      mealDate: tomorrow,
      slotId: 'SLOT-2300',
      slotLabel: 'Midnight Batch 2 (11:00 PM)',
      pickupPointId: 'PP-TAGORE',
      pickupPointName: 'Tagore Court',
      status: 'confirmed',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-910',
      riderId: 'RID-201',
      amountInr: 139,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-898',
      studentId: 'STU-104',
      studentName: 'Ananya Sharma',
      subscriptionId: 'SUB-104-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-2',
      dishName: 'Paneer Tikka Masala & 2 Lachha Parathas',
      isVeg: true,
      mealDate: yesterday,
      slotId: 'SLOT-2200',
      slotLabel: 'Dinner Batch 1 (10:00 PM)',
      pickupPointId: 'PP-TAGORE',
      pickupPointName: 'Tagore Court',
      status: 'delivered',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-898',
      qrVerifiedAt: nowIso,
      verifiedByRiderId: 'RID-201',
      riderId: 'RID-201',
      amountInr: 139,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
    {
      orderId: 'ORD-899',
      studentId: 'STU-105',
      studentName: 'Rohan Verma',
      subscriptionId: 'SUB-105-INIT',
      restaurantId: 'REST-01',
      dishId: 'DISH-1',
      dishName: 'Rajma Chawal & Mint Raita Bowl',
      isVeg: true,
      mealDate: yesterday,
      slotId: 'SLOT-2200',
      slotLabel: 'Dinner Batch 1 (10:00 PM)',
      pickupPointId: 'PP-NORTH',
      pickupPointName: 'North Gate',
      status: 'skipped',
      paymentStatus: 'simulated_subscription_credit',
      qrToken: 'PASS:QRP-SEED-ORD-899',
      riderId: 'RID-201',
      amountInr: 149,
      addonType: 'none',
      addonPriceInr: 0,
      pricingVersion: 1,
      createdAt: nowIso,
    },
  ];

  const seedQrPasses: QrPassRecord[] = [];
  const seedDeliveryEvents: DeliveryEventRecord[] = [];
  for (const ord of initialOrders) {
    if (ord.status === 'skipped' || ord.status === 'cancelled') continue;
    const cred = generateQrCredential();
    const passId = `QRP-SEED-${ord.orderId}`;
    const { validFrom, validUntil } = computeQrValidityWindow(ord.mealDate);
    const isDelivered = ord.status === 'delivered';
    ord.qrToken = `PASS:${passId}`;
    seedQrPasses.push({
      passId,
      orderId: ord.orderId,
      studentId: ord.studentId,
      tokenHash: cred.tokenHash,
      tokenCiphertext: encryptQrTokenForStudent(cred.token, ord.orderId, ord.studentId),
      tokenPrefix: cred.tokenPrefix,
      mealDate: ord.mealDate,
      slotId: ord.slotId,
      batchId: ord.mealDate === today ? `BATCH-${today.replace(/-/g, '')}-${ord.pickupPointId}` : null,
      pickupPointId: ord.pickupPointId,
      status: isDelivered ? 'redeemed' : 'active',
      validFrom: validFrom.toISOString(),
      validUntil: validUntil.toISOString(),
      createdAt: nowIso,
      redeemedAt: isDelivered ? nowIso : null,
      redeemedByRiderId: isDelivered ? 'RID-201' : null,
    });
    seedDeliveryEvents.push({
      eventId: `EVT-SEED-${ord.orderId}-1`,
      orderId: ord.orderId,
      passId,
      studentId: ord.studentId,
      riderId: isDelivered ? 'RID-201' : null,
      actorId: isDelivered ? 'RID-201' : ord.studentId,
      actorRole: isDelivered ? 'rider' : 'student',
      batchId: ord.mealDate === today ? `BATCH-${today.replace(/-/g, '')}-${ord.pickupPointId}` : null,
      pickupPointId: ord.pickupPointId,
      mealDate: ord.mealDate,
      slotId: ord.slotId,
      result: isDelivered ? 'success' : 'issued',
      correlationId: `CORR-SEED-${ord.orderId}`,
      createdAt: nowIso,
    });
  }

  const initial: PortalOpsStore = {
    walletBalances: {
      'STU-101': 4500,
      'STU-102': 3200,
      'STU-103': 1850,
      'STU-104': 4100,
      'STU-105': 2450,
      'STU-106': 1200,
    },
    subscriptions: {
      'STU-101': {
        subscriptionId: 'SUB-101-INIT',
        studentId: 'STU-101',
        plan: 'monthly',
        status: 'active',
        mealsTotal: 26,
        mealsRemaining: 22,
        priceInr: 3614,
        startDate: today,
        endDate: addDaysToDateStr(today, 30),
        startedAt: nowIso,
        pausedUntil: null,
      },
      'STU-102': {
        subscriptionId: 'SUB-102-INIT',
        studentId: 'STU-102',
        plan: '15-day',
        status: 'active',
        mealsTotal: 15,
        mealsRemaining: 12,
        priceInr: 2235,
        startDate: today,
        endDate: addDaysToDateStr(today, 15),
        startedAt: nowIso,
        pausedUntil: null,
      },
      'STU-103': {
        subscriptionId: 'SUB-103-INIT',
        studentId: 'STU-103',
        plan: '5-night',
        status: 'active',
        mealsTotal: 5,
        mealsRemaining: 3,
        priceInr: 745,
        startDate: today,
        endDate: addDaysToDateStr(today, 7),
        startedAt: nowIso,
        pausedUntil: null,
      },
      'STU-104': {
        subscriptionId: 'SUB-104-INIT',
        studentId: 'STU-104',
        plan: 'monthly',
        status: 'active',
        mealsTotal: 26,
        mealsRemaining: 23,
        priceInr: 3614,
        startDate: today,
        endDate: addDaysToDateStr(today, 30),
        startedAt: nowIso,
        pausedUntil: null,
      },
      'STU-105': {
        subscriptionId: 'SUB-105-INIT',
        studentId: 'STU-105',
        plan: '15-day',
        status: 'active',
        mealsTotal: 15,
        mealsRemaining: 14,
        priceInr: 2235,
        startDate: today,
        endDate: addDaysToDateStr(today, 15),
        startedAt: nowIso,
        pausedUntil: null,
      },
      'STU-106': {
        subscriptionId: 'SUB-106-INIT',
        studentId: 'STU-106',
        plan: 'trial-1',
        status: 'expired',
        mealsTotal: 1,
        mealsRemaining: 0,
        priceInr: 159,
        startDate: today,
        endDate: addDaysToDateStr(today, 1),
        startedAt: nowIso,
        pausedUntil: null,
      },
    },
    subscriptionHistory: [
      { subscriptionId: 'SUB-101-PREV', studentId: 'STU-101', plan: '6-day', status: 'expired', period: 'Previous cycle · 6/6 meals' },
      { subscriptionId: 'SUB-102-PREV', studentId: 'STU-102', plan: '5-night', status: 'expired', period: 'Previous cycle · 5/5 meals' },
      { subscriptionId: 'SUB-104-PREV', studentId: 'STU-104', plan: '15-day', status: 'replaced', period: 'Upgraded to Monthly Campus Pass' },
    ],
    transactions: [
      {
        txId: 'TX-SEED-001',
        studentId: 'STU-101',
        subscriptionId: 'SUB-101-INIT',
        type: 'subscription_purchase',
        amountInr: 3614,
        creditsDelta: 26,
        paymentStatus: 'simulated_paid',
        note: 'Initial Monthly Campus Pass (simulated closed-loop)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-002',
        studentId: 'STU-102',
        subscriptionId: 'SUB-102-INIT',
        type: 'subscription_purchase',
        amountInr: 2235,
        creditsDelta: 15,
        paymentStatus: 'simulated_paid',
        note: '15-Day Campus Pass activated (simulated closed-loop)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-003',
        studentId: 'STU-103',
        subscriptionId: 'SUB-103-INIT',
        type: 'subscription_purchase',
        amountInr: 745,
        creditsDelta: 5,
        paymentStatus: 'simulated_paid',
        note: '5-Night Weekday Pass activated (simulated closed-loop)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-004',
        studentId: 'STU-104',
        subscriptionId: 'SUB-104-INIT',
        type: 'subscription_purchase',
        amountInr: 3614,
        creditsDelta: 26,
        paymentStatus: 'simulated_paid',
        note: 'Monthly Campus Pass activated (simulated closed-loop)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-005',
        studentId: 'STU-104',
        subscriptionId: 'SUB-104-INIT',
        type: 'meal_credit_deducted',
        amountInr: 20,
        creditsDelta: -1,
        paymentStatus: 'simulated_paid',
        note: 'Scheduled Rajma Chawal & Mint Raita Bowl (+egg upgrade ₹20)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-006',
        studentId: 'STU-105',
        subscriptionId: 'SUB-105-INIT',
        type: 'subscription_purchase',
        amountInr: 2235,
        creditsDelta: 15,
        paymentStatus: 'simulated_paid',
        note: '15-Day Campus Pass activated (simulated closed-loop)',
        timestamp: nowIso,
      },
      {
        txId: 'TX-SEED-007',
        studentId: 'STU-106',
        subscriptionId: 'SUB-106-INIT',
        type: 'subscription_purchase',
        amountInr: 159,
        creditsDelta: 1,
        paymentStatus: 'simulated_paid',
        note: 'Single-Night Trial activated (simulated closed-loop)',
        timestamp: nowIso,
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
        priceInr: 149,
        slotId: 'SLOT-2200',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
        imageUrl: '/assets/hero-meal.jpg',
      },
      {
        id: 'DISH-2',
        name: 'Paneer Tikka Masala & 2 Lachha Parathas',
        description: 'Charred cottage cheese cubes in rich tomato-cashew gravy with flaky parathas.',
        isVeg: true,
        priceInr: 149,
        slotId: 'SLOT-2200',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
        imageUrl: '/assets/meal-paneer.jpg',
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
        imageUrl: '/assets/meal-roll.jpg',
      },
      {
        id: 'DISH-4',
        name: 'Ghee Dal Khichdi & Aloo Chokha',
        description: 'Comfort moong-masoor khichdi tempered with desi ghee and garlic.',
        isVeg: true,
        priceInr: 149,
        slotId: 'SLOT-2345',
        restaurantId: 'REST-01',
        restaurantName: 'Kitchen 01 · Central Partner',
        imageUrl: '/assets/kitchen-batch.jpg',
      },
    ],
    orders: initialOrders,
    riderAvailability: { 'RID-201': 'online' },
    batches: [],
    failedHandovers: [],
    qrPasses: seedQrPasses,
    deliveryEvents: seedDeliveryEvents,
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
  addonType?: AddonType;
  pricingConfig?: PricingConfig;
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
  const pricing = params.pricingConfig ?? getActiveJsonPricingConfig();
  const addonType: AddonType = params.addonType && isValidAddonType(params.addonType) ? params.addonType : 'none';
  const addonPriceInr = pricing.addons[addonType] ?? 0;
  const subPlanInfo = pricing.plans[sub.plan as ActivePlanTier];
  const baseMealPrice = subPlanInfo ? subPlanInfo.perMealInr : chosen.priceInr;
  const totalAmountInr = baseMealPrice + addonPriceInr;

  if (addonPriceInr > 0) {
    const bal = ops.walletBalances[params.studentId] ?? 0;
    if (bal < addonPriceInr) {
      return {
        ok: false,
        status: 400,
        error: `Insufficient wallet balance for ${addonType} upgrade (₹${bal} available, ₹${addonPriceInr} required).`,
      };
    }
    ops.walletBalances[params.studentId] = bal - addonPriceInr;
  }

  const cred = generateQrCredential();
  const passId = `QRP-${crypto.randomUUID()}`;
  const { validFrom, validUntil } = computeQrValidityWindow(params.mealDate);
  const tokenCiphertext = encryptQrTokenForStudent(cred.token, orderId, params.studentId);

  const order: CampusOrder = {
    orderId,
    studentId: params.studentId,
    studentName: params.studentName,
    subscriptionId: sub.subscriptionId,
    restaurantId: chosen.restaurantId,
    dishId: chosen.id,
    dishName: chosen.name,
    isVeg: addonType === 'none' ? chosen.isVeg : false,
    mealDate: params.mealDate,
    slotId: slot.id,
    slotLabel: `${slot.label} (${slot.deliveryWindow.split(' - ')[0]})`,
    pickupPointId: pp.id,
    pickupPointName: pp.name,
    status: 'confirmed',
    paymentStatus: 'simulated_subscription_credit',
    qrToken: `PASS:${passId}`,
    riderId: 'RID-201',
    amountInr: totalAmountInr,
    addonType,
    addonPriceInr,
    pricingVersion: pricing.version,
    createdAt: new Date().toISOString(),
  };

  const passRec: QrPassRecord = {
    passId,
    orderId,
    studentId: params.studentId,
    tokenHash: cred.tokenHash,
    tokenCiphertext,
    tokenPrefix: cred.tokenPrefix,
    mealDate: params.mealDate,
    slotId: slot.id,
    batchId: null,
    pickupPointId: pp.id,
    status: 'active',
    validFrom: validFrom.toISOString(),
    validUntil: validUntil.toISOString(),
    createdAt: new Date().toISOString(),
  };
  ops.qrPasses.push(passRec);
  ops.deliveryEvents.unshift({
    eventId: `EVT-${crypto.randomUUID()}`,
    orderId,
    passId,
    studentId: params.studentId,
    pickupPointId: pp.id,
    mealDate: params.mealDate,
    slotId: slot.id,
    result: 'issued',
    correlationId: makeCorrelationId(),
    createdAt: new Date().toISOString(),
  });

  sub.mealsRemaining -= 1;
  if (sub.mealsRemaining === 0) sub.status = 'expired';
  ops.orders.push(order);
  ops.transactions.unshift({
    txId: `TX-${Date.now()}`,
    studentId: params.studentId,
    subscriptionId: sub.subscriptionId,
    type: 'meal_credit_deducted',
    amountInr: addonPriceInr > 0 ? addonPriceInr : totalAmountInr,
    creditsDelta: -1,
    paymentStatus: addonPriceInr > 0 ? 'simulated_paid' : 'simulated_credit',
    note: `Scheduled ${chosen.name}${addonType !== 'none' ? ` (+${addonType} upgrade ₹${addonPriceInr})` : ''} for ${params.mealDate}`,
    timestamp: new Date().toISOString(),
  });
  savePortalOps(ops);
  return { ok: true, status: 201, order: enrichJsonOrderWithQrPass(ops, order) };
}

export function resolveStudentSelectedPickupPoint(
  campusZone: string | undefined,
  pickupPoints: CampusPickupPoint[],
  todayOrder: CampusOrder | null
): CampusPickupPoint | null {
  const active = pickupPoints.filter((pp) => pp.active);
  if (active.length === 0) return null;
  if (campusZone) {
    const clean = campusZone.trim().toLowerCase();
    const byPref = active.find((pp) => pp.id.toLowerCase() === clean || pp.name.trim().toLowerCase() === clean);
    if (byPref) return byPref;
  }
  if (todayOrder) {
    const byToday = active.find((pp) => pp.id === todayOrder.pickupPointId);
    if (byToday) return byToday;
  }
  return active[0];
}

export function updateStudentPickupPoint(params: {
  studentId: string;
  pickupPointId: string;
  now?: Date;
}): {
  ok: boolean;
  status: number;
  error?: string;
  selectedPickupPoint?: CampusPickupPoint;
  updatedOrdersCount?: number;
  skippedLockedCount?: number;
} {
  const ops = loadPortalOps();
  const pp = ops.pickupPoints.find((pt) => pt.id === params.pickupPointId && pt.active);
  if (!pp) {
    return { ok: false, status: 400, error: 'Selected pickup point is invalid or inactive.' };
  }

  updatePortalUserCampusZone(params.studentId, pp.name);

  let updatedOrdersCount = 0;
  let skippedLockedCount = 0;
  for (const o of ops.orders) {
    if (o.studentId !== params.studentId) continue;
    if (['delivered', 'handed_over', 'cancelled', 'skipped'].includes(o.status)) continue;
    if (o.lockedAtCutoff || isPastCutoffForDate(o.mealDate, '20:00', params.now)) {
      skippedLockedCount += 1;
      continue;
    }
    if (o.pickupPointId !== pp.id || o.pickupPointName !== pp.name) {
      o.pickupPointId = pp.id;
      o.pickupPointName = pp.name;
      for (const p of ops.qrPasses) {
        if (p.orderId === o.orderId && p.status === 'active') p.pickupPointId = pp.id;
      }
      updatedOrdersCount += 1;
    }
  }

  savePortalOps(ops);
  return {
    ok: true,
    status: 200,
    selectedPickupPoint: pp,
    updatedOrdersCount,
    skippedLockedCount,
  };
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
    for (const p of ops.qrPasses) {
      if (orderIds.includes(p.orderId)) p.batchId = batchId;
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
    for (const p of ops.qrPasses) {
      if (p.orderId === oid) p.batchId = batchId;
    }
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

export function enrichJsonOrderWithQrPass(ops: PortalOpsStore, order: CampusOrder): CampusOrder & { qrPass: Record<string, unknown> | null } {
  const orderPasses = ops.qrPasses
    .filter((p) => p.orderId === order.orderId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const pass = orderPasses.find((p) => p.status === 'active') || orderPasses[0];
  if (!pass) {
    // Auto-issue a secure 256-bit pass for legacy/seeded JSON orders on first access if still active
    if (!['delivered', 'cancelled', 'skipped'].includes(order.status)) {
      const cred = generateQrCredential();
      const passId = `QRP-${crypto.randomUUID()}`;
      const { validFrom, validUntil } = computeQrValidityWindow(order.mealDate);
      const newPass: QrPassRecord = {
        passId,
        orderId: order.orderId,
        studentId: order.studentId,
        tokenHash: cred.tokenHash,
        tokenCiphertext: encryptQrTokenForStudent(cred.token, order.orderId, order.studentId),
        tokenPrefix: cred.tokenPrefix,
        mealDate: order.mealDate,
        slotId: order.slotId,
        batchId: null,
        pickupPointId: order.pickupPointId,
        status: 'active',
        validFrom: validFrom.toISOString(),
        validUntil: validUntil.toISOString(),
        createdAt: new Date().toISOString(),
      };
      ops.qrPasses.push(newPass);
      order.qrToken = `PASS:${passId}`;
      savePortalOps(ops);
      return {
        ...order,
        qrToken: cred.token,
        qrPass: {
          passId: newPass.passId,
          status: 'active',
          tokenPrefix: newPass.tokenPrefix,
          validFrom: newPass.validFrom,
          validUntil: newPass.validUntil,
          redeemedAt: null,
          revokedAt: null,
          revokedReason: null,
          batchId: newPass.batchId || null,
        },
      };
    }
    return { ...order, qrPass: null };
  }

  const effectiveStatus = resolveEffectiveQrStatus(pass.status, pass.validUntil);
  const decrypted = effectiveStatus === 'active'
    ? decryptQrTokenForStudent(pass.tokenCiphertext, order.orderId, order.studentId)
    : null;
  return {
    ...order,
    qrToken: decrypted || pass.tokenPrefix,
    qrPass: {
      passId: pass.passId,
      status: effectiveStatus,
      tokenPrefix: pass.tokenPrefix,
      validFrom: pass.validFrom,
      validUntil: pass.validUntil,
      redeemedAt: pass.redeemedAt || null,
      revokedAt: pass.revokedAt || null,
      revokedReason: pass.revokedReason || null,
      batchId: pass.batchId || null,
    },
  };
}

export function revokeJsonQrPassesForOrder(
  ops: PortalOpsStore,
  orderId: string,
  reason: string,
  actorId: string,
  actorRole: string,
  correlationId = makeCorrelationId()
): void {
  const now = new Date().toISOString();
  for (const p of ops.qrPasses) {
    if (p.orderId === orderId && p.status === 'active') {
      p.status = 'revoked';
      p.revokedAt = now;
      p.revokedReason = reason;
      ops.deliveryEvents.unshift({
        eventId: `EVT-${crypto.randomUUID()}`,
        orderId,
        passId: p.passId,
        studentId: p.studentId,
        actorId,
        actorRole,
        batchId: p.batchId || null,
        pickupPointId: p.pickupPointId,
        mealDate: p.mealDate,
        slotId: p.slotId,
        result: 'revoked',
        failureReason: reason,
        correlationId,
        createdAt: now,
      });
    }
  }
}

export function regenerateJsonQrPass(
  studentId: string,
  orderId: string,
  correlationId = makeCorrelationId()
): { ok: boolean; status: number; code?: string; error?: string; qrToken?: string; qrPass?: Record<string, unknown> } {
  const ops = loadPortalOps();
  const order = ops.orders.find((o) => o.orderId === orderId && o.studentId === studentId);
  if (!order) return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', error: 'Order not found.' };
  if (order.status === 'delivered' || order.qrVerifiedAt) {
    return { ok: false, status: 409, code: 'ALREADY_REDEEMED', error: 'Delivered or redeemed orders cannot regenerate QR credentials.' };
  }
  if (order.status === 'cancelled' || order.status === 'skipped') {
    return { ok: false, status: 409, code: 'ORDER_NOT_ELIGIBLE', error: `Order is ${order.status} and cannot have an active QR pass.` };
  }
  if (ops.qrPasses.some((p) => p.orderId === orderId && p.status === 'redeemed')) {
    return { ok: false, status: 409, code: 'ALREADY_REDEEMED', error: 'Redeemed QR credentials cannot be reactivated.' };
  }

  revokeJsonQrPassesForOrder(ops, orderId, 'regenerated', studentId, 'student', correlationId);

  const cred = generateQrCredential();
  const passId = `QRP-${crypto.randomUUID()}`;
  const { validFrom, validUntil } = computeQrValidityWindow(order.mealDate);
  const newPass: QrPassRecord = {
    passId,
    orderId,
    studentId,
    tokenHash: cred.tokenHash,
    tokenCiphertext: encryptQrTokenForStudent(cred.token, orderId, studentId),
    tokenPrefix: cred.tokenPrefix,
    mealDate: order.mealDate,
    slotId: order.slotId,
    batchId: null,
    pickupPointId: order.pickupPointId,
    status: 'active',
    validFrom: validFrom.toISOString(),
    validUntil: validUntil.toISOString(),
    createdAt: new Date().toISOString(),
  };
  ops.qrPasses.push(newPass);
  order.qrToken = `PASS:${passId}`;
  ops.deliveryEvents.unshift({
    eventId: `EVT-${crypto.randomUUID()}`,
    orderId,
    passId,
    studentId,
    actorId: studentId,
    actorRole: 'student',
    pickupPointId: order.pickupPointId,
    mealDate: order.mealDate,
    slotId: order.slotId,
    result: 'issued',
    correlationId,
    createdAt: new Date().toISOString(),
  });
  savePortalOps(ops);
  return {
    ok: true,
    status: 200,
    qrToken: cred.token,
    qrPass: {
      passId,
      status: 'active',
      tokenPrefix: cred.tokenPrefix,
      validFrom: newPass.validFrom,
      validUntil: newPass.validUntil,
      redeemedAt: null,
      revokedAt: null,
      revokedReason: null,
      batchId: null,
    },
  };
}

export function lookupJsonOrderForRider(riderId: string, orderId: string, correlationId = makeCorrelationId()) {
  const ops = loadPortalOps();
  const cleanId = orderId.trim();
  const ord = ops.orders.find((o) => o.orderId === cleanId);
  if (!ord) {
    ops.deliveryEvents.unshift({
      eventId: `EVT-${crypto.randomUUID()}`,
      orderId: cleanId || null,
      riderId,
      actorId: riderId,
      actorRole: 'rider',
      result: 'rejected',
      errorCode: 'ORDER_NOT_FOUND',
      failureReason: 'Manual order lookup: order not found.',
      correlationId,
      createdAt: new Date().toISOString(),
    });
    savePortalOps(ops);
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', error: 'Order not found.' };
  }
  if (ord.riderId !== riderId) {
    ops.deliveryEvents.unshift({
      eventId: `EVT-${crypto.randomUUID()}`,
      orderId: ord.orderId,
      studentId: ord.studentId,
      riderId,
      actorId: riderId,
      actorRole: 'rider',
      pickupPointId: ord.pickupPointId,
      mealDate: ord.mealDate,
      slotId: ord.slotId,
      result: 'rejected',
      errorCode: 'UNAUTHORIZED_RIDER',
      failureReason: 'Manual order lookup denied: order is not assigned to this rider.',
      correlationId,
      createdAt: new Date().toISOString(),
    });
    savePortalOps(ops);
    return { ok: false, status: 403, code: 'UNAUTHORIZED_RIDER', error: 'Forbidden: order is not assigned to this rider.' };
  }
  return { ok: true, status: 200, order: ord };
}

export function verifyRiderQr(params: {
  qrToken: string;
  riderId: string;
  expectedPickupPointId?: string;
  expectedBatchId?: string;
  correlationId?: string;
}): { ok: boolean; status: number; code?: string; error?: string; eventId?: string; correlationId?: string; order?: CampusOrder } {
  const token = params.qrToken.trim();
  const ops = loadPortalOps();
  const today = todayDateStr();
  const correlationId = params.correlationId || makeCorrelationId();

  const reject = (
    status: number,
    code: string,
    reason: string,
    meta?: { orderId?: string; passId?: string; studentId?: string; batchId?: string | null; pickupPointId?: string; mealDate?: string; slotId?: string }
  ) => {
    const eventId = `EVT-${crypto.randomUUID()}`;
    ops.deliveryEvents.unshift({
      eventId,
      orderId: meta?.orderId ?? null,
      passId: meta?.passId ?? null,
      studentId: meta?.studentId ?? null,
      riderId: params.riderId,
      actorId: params.riderId,
      actorRole: 'rider',
      batchId: meta?.batchId ?? params.expectedBatchId ?? null,
      pickupPointId: meta?.pickupPointId ?? params.expectedPickupPointId ?? null,
      mealDate: meta?.mealDate ?? today,
      slotId: meta?.slotId ?? null,
      result: 'rejected',
      errorCode: code,
      failureReason: reason,
      correlationId,
      createdAt: new Date().toISOString(),
    });
    ops.deliveryEvents = ops.deliveryEvents.slice(0, 500);
    recordFailedHandover(ops, params.riderId, params.expectedPickupPointId ?? meta?.pickupPointId, reason, token);
    return { ok: false, status, code, error: reason, eventId, correlationId };
  };

  if (!token) {
    return reject(400, 'INVALID_QR', 'Invalid QR: QR code is empty.');
  }

  const tokenHash = hashQrToken(token);
  if (redeemingTokens.has(tokenHash)) {
    return reject(409, 'ALREADY_REDEEMED', 'Concurrent redemption detected: QR is already being redeemed.');
  }

  redeemingTokens.add(tokenHash);
  try {
    const pass = ops.qrPasses.find((p) => p.tokenHash === tokenHash);
    if (!pass) {
      return reject(400, 'INVALID_QR', 'Invalid QR: Unrecognized Campus Meals QR credential.');
    }

    const order = ops.orders.find((o) => o.orderId === pass.orderId);
    const batch = order
      ? ops.batches.find((b) => b.mealDate === order.mealDate && b.restaurantId === order.restaurantId && b.pickupPointId === order.pickupPointId)
      : undefined;
    const effectiveBatchId = pass.batchId || batch?.batchId || null;

    const meta = {
      orderId: pass.orderId,
      passId: pass.passId,
      studentId: pass.studentId,
      batchId: effectiveBatchId,
      pickupPointId: order?.pickupPointId ?? pass.pickupPointId,
      mealDate: order?.mealDate ?? pass.mealDate,
      slotId: order?.slotId ?? pass.slotId,
    };

    const now = new Date();
    if (pass.status === 'revoked') {
      return reject(409, 'QR_REVOKED', `Revoked QR: Pass ${pass.passId} has been revoked.`, meta);
    }
    if (pass.status === 'redeemed' || pass.redeemedAt) {
      return reject(409, 'ALREADY_REDEEMED', `Already redeemed: Order ${pass.orderId} was already verified.`, meta);
    }
    if (pass.status === 'expired' || now.getTime() > new Date(pass.validUntil).getTime()) {
      pass.status = 'expired';
      return reject(400, 'QR_EXPIRED', `Expired QR: Pass ${pass.passId} validity window has ended.`, meta);
    }
    if (!order || order.studentId !== pass.studentId) {
      return reject(400, 'ORDER_MISMATCH', 'Order mismatch: QR credential does not match an active student order.', meta);
    }
    if (order.status === 'delivered' || order.qrVerifiedAt) {
      return reject(409, 'ALREADY_REDEEMED', `Already redeemed: Order ${order.orderId} was already delivered.`, meta);
    }
    if (order.status === 'cancelled' || order.status === 'skipped') {
      return reject(409, 'ORDER_NOT_ELIGIBLE', `Order ${order.orderId} is ${order.status} and cannot be handed over.`, meta);
    }
    if (order.mealDate !== today || now.getTime() < new Date(pass.validFrom).getTime()) {
      return reject(400, 'WRONG_DATE_SLOT', `Wrong meal date: QR is scheduled for ${order.mealDate}, not today (${today}).`, meta);
    }
    if (params.expectedBatchId && effectiveBatchId !== params.expectedBatchId) {
      return reject(400, 'WRONG_BATCH', `Wrong batch: Order belongs to ${effectiveBatchId || 'unassigned batch'}, not ${params.expectedBatchId}.`, meta);
    }
    const assignedRiderId = batch?.riderId || order.riderId;
    if (assignedRiderId && assignedRiderId !== params.riderId) {
      return reject(403, 'UNAUTHORIZED_RIDER', `Unauthorized rider: Order ${order.orderId} is assigned to ${assignedRiderId}.`, meta);
    }
    if (params.expectedPickupPointId && order.pickupPointId !== params.expectedPickupPointId) {
      return reject(400, 'WRONG_PICKUP_POINT', `Wrong pickup point: QR belongs to ${order.pickupPointName}, not the selected stop.`, meta);
    }
    if (!['confirmed', 'preparing', 'packed', 'ready_for_dispatch', 'handed_over'].includes(order.status)) {
      return reject(409, 'ORDER_NOT_ELIGIBLE', `Order ${order.orderId} is in state ${order.status} and not eligible for handover.`, meta);
    }

    const nowIso = now.toISOString();
    pass.status = 'redeemed';
    pass.redeemedAt = nowIso;
    pass.redeemedByRiderId = params.riderId;
    pass.batchId = effectiveBatchId;

    order.status = 'delivered';
    order.qrVerifiedAt = nowIso;
    order.verifiedByRiderId = params.riderId;

    const eventId = `EVT-${crypto.randomUUID()}`;
    ops.deliveryEvents.unshift({
      eventId,
      orderId: order.orderId,
      passId: pass.passId,
      studentId: order.studentId,
      riderId: params.riderId,
      actorId: params.riderId,
      actorRole: 'rider',
      batchId: effectiveBatchId,
      pickupPointId: order.pickupPointId,
      mealDate: order.mealDate,
      slotId: order.slotId,
      result: 'success',
      correlationId,
      createdAt: nowIso,
    });
    savePortalOps(ops);

    return { ok: true, status: 200, code: 'DELIVERED', eventId, correlationId, order };
  } finally {
    redeemingTokens.delete(tokenHash);
  }
}
