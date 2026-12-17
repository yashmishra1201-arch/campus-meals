/* =========================================================
   CAMPUS MIDNIGHT KITCHEN - application logic
   A self-contained TypeScript simulation + explanatory calculator.
   ========================================================= */

import { initSwiggyMcpCentre, refreshMcpCentreData, renderSwiggyMcpCentre } from './mcp-centre.js';

type MenuItem = {
  name: string;
  short: string;
  description: string;
  meta: string;
  diet: 'veg' | 'nonveg';
  allergens: string;
  price: number;
  tone: string;
};

type Transaction = {
  label: string;
  sub: string;
  amount: number;
  when: string;
  credit: boolean;
};

type InventoryItem = {
  label: string;
  qty: number;
  unit: string;
  par: number;
};

type KitchenState = {
  verified: number;
  wasteKg: number;
  inventory: Record<string, InventoryItem>;
  scanFeed: Array<{ code: string; time: string }>;
};

type RiderStop = {
  id: string;
  label: string;
  detail: string;
  meals: number;
  eta: string;
  otp: string;
  status: 'next' | 'pending' | 'done' | 'exception';
  failureReason?: string;
};

type AppState = {
  wallet: number;
  plan: { name: string; credits: number; total: number; pausedUntil: string | null };
  pickup: string;
  diet: string[];
  skipped: string[];
  overrides: Record<string, number | MenuItem>;
  txns: Transaction[];
  kitchen: KitchenState;
  rider: {
    started: boolean;
    offline: boolean;
    stops: RiderStop[];
    batchCode: string;
    meals: number;
  };
  adminRange: number;
};

type CalcValues = {
  price: number;
  volume: number;
  ingredient: number;
  packaging: number;
  delivery: number;
  fixed: number;
  wastage: number;
  kitchenVar: number;
  support: number;
  gateway: number;
  gst: number;
  opDays: number;
};

type ToastType = 'success' | 'error' | 'info';
type DashboardRole = 'student' | 'kitchen' | 'rider' | 'admin';

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null =>
  root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  Array.from(root.querySelectorAll<T>(sel));
const icon = (name: string, cls: string = ''): string =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));
const esc = (value: unknown): string => {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  return String(value).replace(/[&<>"']/g, (ch) => entities[ch] || ch);
};

const INR0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const INR2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (value: number): number => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const money = (value: number, decimals = 0): string => {
  const n = Number(value) || 0;
  const sign = n < 0 ? '−' : '';
  return `${sign}₹${decimals ? INR2.format(Math.abs(n)) : INR0.format(Math.round(Math.abs(n)))}`;
};
const signedMoney = (value: number, decimals = 0): string => {
  const n = Number(value) || 0;
  if (n < 0) return money(n, decimals);
  return `+${money(n, decimals)}`;
};
const pct = (value: number, decimals = 1): string => `${Number(value).toFixed(decimals)}%`;

/* ------------------------- dates ------------------------- */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TODAY = new Date();
TODAY.setHours(0, 0, 0, 0);

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}
function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function shortDate(date: Date): string {
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
function longDate(date: Date): string {
  return `${WEEKDAYS_LONG[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
function dayNumber(date: Date): string {
  return String(date.getDate()).padStart(2, '0');
}
function timeLabel(hours: number, minutes: number, meridiem: string): string {
  return `${hours}:${String(minutes).padStart(2, '0')} ${meridiem}`;
}

/* ------------------------- data ------------------------- */
const MENU_CATALOG: MenuItem[] = [
  {
    name: 'Smoky Paneer Bowl',
    short: 'Paneer Bowl',
    description: 'Brown rice · charred paneer · mint slaw',
    meta: 'High protein · 610 kcal',
    diet: 'veg',
    allergens: 'Dairy',
    price: 129,
    tone: 'orange'
  },
  {
    name: 'Rajma Millet Bowl',
    short: 'Rajma Bowl',
    description: 'Slow-cooked rajma · foxtail millet · cucumber',
    meta: 'Vegan · 520 kcal',
    diet: 'veg',
    allergens: 'None',
    price: 129,
    tone: 'green'
  },
  {
    name: 'Chilli Garlic Noodles',
    short: 'Chilli Noodles',
    description: 'Hakka noodles · peppers · toasted sesame',
    meta: 'Vegetarian · 580 kcal',
    diet: 'veg',
    allergens: 'Wheat · sesame',
    price: 129,
    tone: 'red'
  },
  {
    name: 'Paneer Tikka Rice',
    short: 'Tikka Rice',
    description: 'Jeera rice · tandoori paneer · onion salad',
    meta: 'High protein · 590 kcal',
    diet: 'veg',
    allergens: 'Dairy',
    price: 129,
    tone: 'yellow'
  },
  {
    name: 'Dal Makhani + Rice',
    short: 'Dal Rice',
    description: 'Slow dal · jeera rice · pickled onion',
    meta: 'Vegetarian · 540 kcal',
    diet: 'veg',
    allergens: 'Dairy',
    price: 129,
    tone: 'brown'
  },
  {
    name: 'Thai Basil Tofu',
    short: 'Tofu Rice',
    description: 'Jasmine rice · basil tofu · stir-fried greens',
    meta: 'Vegan · 500 kcal',
    diet: 'veg',
    allergens: 'Soy',
    price: 129,
    tone: 'green'
  }
];

const PICKUP_POINTS = [
  { label: 'Ganga Block A · Lobby desk', short: 'Ganga Block A', colour: '#f25c2a' },
  { label: 'Ganga Block B · Security desk', short: 'Ganga Block B', colour: '#e8b347' },
  { label: 'Yamuna Gate · Main gate desk', short: 'Yamuna Gate', colour: '#dcefa2' },
  { label: 'Saraswati Hostel · Mess foyer', short: 'Saraswati', colour: '#8fc9ba' },
  { label: 'North Gate · Guard room', short: 'North Gate', colour: '#b9a3dc' }
];

const DEFAULT_STATE: AppState = {
  wallet: 387,
  plan: {
    name: '5-night plan',
    credits: 3,
    total: 5,
    pausedUntil: null
  },
  pickup: PICKUP_POINTS[0].label,
  diet: ['Vegetarian', 'High-protein', 'No peanuts'],
  skipped: [],
  overrides: {},
  txns: [
    { label: 'Meal · tonight', sub: 'Smoky Paneer Bowl', amount: -129, when: 'Yesterday · 8:00 PM', credit: false },
    { label: 'Meal · tomorrow', sub: 'Rajma Millet Bowl', amount: -129, when: 'Today · 8:00 PM', credit: false },
    { label: 'Late-delivery refund', sub: '12 Dec meal', amount: 129, when: '12 Dec · 11:32 PM', credit: true },
    { label: 'Wallet top-up', sub: 'UPI · gateway', amount: 500, when: '10 Dec · 6:12 PM', credit: true }
  ],
  kitchen: {
    verified: 128,
    wasteKg: 1.8,
    inventory: {
      rice: { label: 'Basmati rice', qty: 22, unit: 'kg', par: 18 },
      paneer: { label: 'Paneer', qty: 14, unit: 'kg', par: 12 },
      rajma: { label: 'Rajma', qty: 9, unit: 'kg', par: 8 },
      millet: { label: 'Foxtail millet', qty: 6, unit: 'kg', par: 5 },
      oil: { label: 'Cooking oil', qty: 4, unit: 'L', par: 8 },
      boxes: { label: 'Meal boxes', qty: 190, unit: 'pcs', par: 160 }
    },
    scanFeed: [
      { code: '8421', time: '22:06:14' },
      { code: '8420', time: '22:05:58' },
      { code: '8419', time: '22:05:41' }
    ]
  },
  rider: {
    started: true,
    offline: false,
    stops: [
      { id: 'ganga', label: 'Ganga Block A', detail: 'Lobby desk · 8 meals', meals: 8, eta: '10:24 PM', otp: '482196', status: 'next' },
      { id: 'yamuna', label: 'Yamuna Gate', detail: 'Main gate desk · 6 meals', meals: 6, eta: '10:41 PM', otp: '731540', status: 'pending' },
      { id: 'north', label: 'North Gate', detail: 'Guard room · 4 meals', meals: 4, eta: '10:58 PM', otp: '209684', status: 'pending' }
    ],
    batchCode: 'B-204',
    meals: 18
  },
  adminRange: 14
};

const STORAGE_KEY = 'campus-midnight-kitchen-demo-v1';
let state: AppState = loadState();
let dashboardRole: DashboardRole = 'student';
let adminMode: 'ops' | 'mcp' = 'ops';

function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const saved = JSON.parse(raw) as Partial<AppState>;
    return {
      ...structuredClone(DEFAULT_STATE),
      ...saved,
      plan: { ...DEFAULT_STATE.plan, ...(saved.plan || {}) },
      kitchen: { ...DEFAULT_STATE.kitchen, ...(saved.kitchen || {}), inventory: { ...DEFAULT_STATE.kitchen.inventory, ...(saved.kitchen?.inventory || {}) } },
      rider: { ...DEFAULT_STATE.rider, ...(saved.rider || {}), stops: saved.rider?.stops || structuredClone(DEFAULT_STATE.rider.stops) },
      txns: saved.txns || structuredClone(DEFAULT_STATE.txns),
      skipped: saved.skipped || [],
      overrides: saved.overrides || {}
    };
  } catch (error) {
    return structuredClone(DEFAULT_STATE);
  }
}
function saveState() {
  try {
    const copy = {
      wallet: state.wallet,
      plan: state.plan,
      pickup: state.pickup,
      diet: state.diet,
      skipped: state.skipped,
      overrides: state.overrides,
      txns: state.txns,
      kitchen: state.kitchen,
      rider: state.rider,
      adminRange: state.adminRange
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
  } catch (error) {
    /* localStorage can be unavailable on file:// in some browsers; the prototype still works in memory. */
  }
}

function menuForDay(dayOffset: number): MenuItem {
  const date = addDays(TODAY, dayOffset);
  const key = dateKey(date);
  if (Object.prototype.hasOwnProperty.call(state.overrides, key)) {
    const override = state.overrides[key];
    if (typeof override === 'number' && MENU_CATALOG[override]) return MENU_CATALOG[override];
    if (typeof override === 'object') return override;
  }
  return MENU_CATALOG[dayOffset % MENU_CATALOG.length];
}

function isSkipped(dayOffset: number): boolean {
  return state.skipped.includes(dateKey(addDays(TODAY, dayOffset)));
}

function dayStatus(dayOffset: number): { label: string; cls: string; locked: boolean } {
  if (isSkipped(dayOffset)) return { label: 'Skipped', cls: 'status-muted', locked: false };
  if (state.plan.pausedUntil && dateKey(addDays(TODAY, dayOffset)) <= state.plan.pausedUntil) {
    return { label: 'Paused', cls: 'status-muted', locked: true };
  }
  if (dayOffset <= 1) return { label: dayOffset === 0 ? 'Out for delivery' : 'Locked', cls: 'status-success', locked: true };
  return { label: 'Changeable', cls: 'status-live', locked: false };
}

function cutoffLabel(dayOffset: number): string {
  if (dayOffset === 0) return 'Locked yesterday · 8:00 PM';
  if (dayOffset === 1) return 'Locked today · 8:00 PM';
  const cutoff = addDays(TODAY, dayOffset - 1);
  const prefix = dayOffset === 2 ? 'Tomorrow' : WEEKDAYS[cutoff.getDay()];
  return `${prefix} · 8:00 PM cutoff`;
}

function dietMark(diet: string): string {
  return `<span class="diet-mark ${diet === 'nonveg' ? 'nonveg' : 'veg'}" aria-label="${diet === 'nonveg' ? 'Non-vegetarian' : 'Vegetarian'}"></span>`;
}

/* ------------------------- navigation ------------------------- */
const VIEW_META: Record<string, { crumb: string; title: string }> = {
  overview: { crumb: 'Thesis', title: 'Campus Midnight Kitchen — Thesis' },
  model: { crumb: 'Model & journey', title: 'Model & journey — Campus Midnight Kitchen' },
  economics: { crumb: 'Unit economics', title: 'Unit economics — Campus Midnight Kitchen' },
  tech: { crumb: 'AI & technology', title: 'AI & technology — Campus Midnight Kitchen' },
  rollout: { crumb: 'Risks & rollout', title: 'Risks & rollout — Campus Midnight Kitchen' },
  student: { crumb: 'Student app', title: 'Student app — Campus Midnight Kitchen' },
  kitchen: { crumb: 'Kitchen ops', title: 'Kitchen ops — Campus Midnight Kitchen' },
  rider: { crumb: 'Rider app', title: 'Rider app — Campus Midnight Kitchen' },
  admin: { crumb: 'Admin control room', title: 'Admin control room — Campus Midnight Kitchen' },
  'admin-mcp': { crumb: 'Swiggy MCP Centre', title: 'Swiggy MCP Centre — Campus Midnight Kitchen' }
};
const ROLE_VIEWS: DashboardRole[] = ['student', 'kitchen', 'rider', 'admin'];

function showView(requested: string, options: { updateHash?: boolean; keepScroll?: boolean } = {}) {
  const isMcpRoute = requested === 'admin-mcp';
  const effectiveRole = isMcpRoute ? 'admin' : requested;
  const isRole = ROLE_VIEWS.includes(effectiveRole as DashboardRole);
  const view = isRole ? 'dashboard' : requested;
  const target = document.getElementById(`view-${view}`);
  if (!target) return;

  if (isMcpRoute) {
    adminMode = 'mcp';
    void refreshMcpCentreData();
  } else if (requested === 'admin') {
    adminMode = 'ops';
  }

  if (isRole) {
    dashboardRole = effectiveRole as DashboardRole;
    renderDashboard(dashboardRole);
  }

  $$('.view').forEach((el) => el.classList.toggle('active', el === target));
  $$('.nav-link').forEach((link) => {
    const isDashboard = link.classList.contains('nav-role');
    const active = isDashboard
      ? link.dataset.role === requested || (requested === 'admin-mcp' && link.dataset.role === 'admin-mcp')
      : (!isRole && link.dataset.view === requested);
    link.classList.toggle('active', active);
  });

  const meta = VIEW_META[requested] || VIEW_META.overview;
  const crumbTitle = $('#crumbTitle');
  if (crumbTitle) crumbTitle.textContent = meta.crumb;
  document.title = meta.title;

  if (options.updateHash !== false) {
    const hash = isRole ? requested : requested;
    history.replaceState(null, '', `#${hash}`);
  }
  closeSidebar();
  if (!options.keepScroll) window.scrollTo({ top: 0, behavior: 'auto' });
}

function closeSidebar() {
  $('#sidebar')?.classList.remove('open');
  $('#sidebarScrim')?.classList.remove('open');
}

function openSidebar() {
  $('#sidebar')?.classList.add('open');
  $('#sidebarScrim')?.classList.add('open');
}

function toggleSidebar() {
  if ($('#sidebar')?.classList.contains('open')) closeSidebar();
  else openSidebar();
}

/* ------------------------- toast & modal ------------------------- */
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(message: string, type: ToastType = 'success'): void {
  const el = $('#toast');
  if (!el) return;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check')}<span>${esc(message)}</span>`;
  el.classList.add('show');
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

function openModal(html: string, className = ''): void {
  const root = $('#modalRoot');
  if (!root) return;
  root.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true">${html}</div>`;
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  const focusable = root.querySelector<HTMLElement>('button, input, select, textarea, [href]');
  if (focusable) setTimeout(() => focusable.focus(), 50);
  root.addEventListener('click', (event: MouseEvent) => {
    if (event.target === root) closeModal();
  }, { once: true });
}

function closeModal() {
  const root = $('#modalRoot');
  if (!root) return;
  root.classList.remove('open');
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = '';
  document.body.classList.remove('modal-open');
}

function qrMarkup(seed = 'CMK-8421', size = 13): string {
  const cells = [];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rnd = () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return (h >>> 0) / 4294967295;
  };
  const inFinder = (r: number, c: number): boolean => {
    const zones = [[0, 0], [0, size - 5], [size - 5, 0]];
    return zones.some(([rr, cc]) => r >= rr && r < rr + 5 && c >= cc && c < cc + 5);
  };
  const finderOn = (r: number, c: number): boolean => {
    for (const [rr, cc] of [[0, 0], [0, size - 5], [size - 5, 0]]) {
      const dr = r - rr;
      const dc = c - cc;
      if (dr >= 0 && dr < 5 && dc >= 0 && dc < 5) {
        return dr === 0 || dr === 4 || dc === 0 || dc === 4 || (dr >= 2 && dr <= 2 && dc >= 2 && dc <= 2);
      }
    }
    return false;
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let on;
      if (inFinder(r, c)) on = finderOn(r, c);
      else {
        const timing = r === 6 || c === 6;
        on = timing ? (r + c) % 2 === 0 : rnd() > 0.48;
      }
      cells.push(`<span class="${on ? 'on' : ''}"></span>`);
    }
  }
  return `<div class="qr-art" role="img" aria-label="Demo handover QR code">${cells.join('')}</div>`;
}

/* ------------------------- economy calculator ------------------------- */
const CALC_DEFAULTS: CalcValues = {
  price: 129,
  volume: 100,
  ingredient: 46,
  packaging: 9,
  delivery: 16,
  fixed: 2200,
  wastage: 4,
  kitchenVar: 4,
  support: 4,
  gateway: 2.36,
  gst: 5,
  opDays: 26
};
let calc: CalcValues = { ...CALC_DEFAULTS };
type CalcKey = keyof CalcValues;

function computeEconomy(overrides: Partial<CalcValues> = {}): CalcValues & Record<string, number> {
  const c = { ...calc, ...overrides };
  // Real invoices settle GST and gateway fees to the paisa. Rounding each line
  // keeps the calculator exactly consistent with the stated ₹36.82 contribution.
  const gst = round2(c.price - c.price / (1 + c.gst / 100));
  const net = round2(c.price - gst);
  const gatewayFee = round2(c.price * (c.gateway / 100));
  const variable = round2(c.ingredient + c.packaging + c.wastage + c.kitchenVar + c.delivery + c.support + gatewayFee + gst);
  const contribution = round2(c.price - variable);
  const extras = c.volume > 120 ? Math.ceil((c.volume - 120) / 100) : 0;
  const fixedTotal = c.fixed + extras * 1400;
  const gross = c.price * c.volume;
  const totalContribution = contribution * c.volume;
  const profit = totalContribution - fixedTotal;
  const margin = gross > 0 ? (profit / gross) * 100 : 0;
  const breakEven = contribution > 0 ? Math.ceil(c.fixed / contribution) : Infinity;
  return {
    ...c,
    gst, net, gatewayFee, variable, contribution, extras, fixedTotal, gross,
    totalContribution, profit, margin, breakEven,
    contributionPct: c.price > 0 ? (contribution / c.price) * 100 : 0
  };
}

function profitAtVolume(volume: number): number {
  const c = { ...calc, volume };
  const base = computeEconomy(c);
  const extras = volume > 120 ? Math.ceil((volume - 120) / 100) : 0;
  const fixedTotal = calc.fixed + extras * 1400;
  return base.contribution * volume - fixedTotal;
}

function calcPreset(name: string) {
  if (name === 'lean') {
    calc = {
      price: 129, volume: 40, ingredient: 44, packaging: 8, delivery: 14, fixed: 1200,
      wastage: 4, kitchenVar: 3, support: 3.5, gateway: 2.36, gst: 5, opDays: 26
    };
  } else if (name === 'stress') {
    calc = {
      price: 129, volume: 100, ingredient: 55, packaging: 10, delivery: 22, fixed: 2400,
      wastage: 5, kitchenVar: 5, support: 5, gateway: 2.36, gst: 5, opDays: 26
    };
  } else {
    calc = { ...CALC_DEFAULTS };
  }
  syncCalcInputs();
  renderCalc();
  $$('.scenario-btn').forEach((button) => button.classList.toggle('active', button.dataset.scenario === name));
}

function syncCalcInputs() {
  $$<HTMLInputElement>('[data-calc]').forEach((input) => {
    const key = input.dataset.calc as CalcKey | undefined;
    if (key && Object.prototype.hasOwnProperty.call(calc, key)) input.value = String(calc[key]);
  });
  const ids = {
    price: 'priceOut', volume: 'volumeOut', ingredient: 'ingredientOut', packaging: 'packagingOut',
    delivery: 'deliveryOut', fixed: 'fixedOut'
  };
  (Object.entries(ids) as Array<[CalcKey, string]>).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = key === 'volume'
      ? String(calc[key])
      : INR0.format(Number(calc[key]));
  });
}

function renderCalc() {
  if (!$('#calculator')) return;
  syncCalcInputs();
  const e = computeEconomy();
  const health = e.profit < 0 ? { text: 'Loss-making', cls: 'bad' } : e.contributionPct < 18 ? { text: 'Thin margin', cls: 'warn' } : { text: 'Healthy', cls: '' };

  const set = (id: string, value: string) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  set('outContribution', money(e.contribution, 2));
  set('outContributionPct', pct(e.contributionPct, 1));
  set('outNet', money(e.net, 2));
  set('outBreakEven', Number.isFinite(e.breakEven) ? `${e.breakEven} meals` : '—');
  set('outBreakEvenNote', `base fixed ${money(calc.fixed)}/day`);
  set('outProfit', signedMoney(e.profit));
  set('outProfitNote', `at ${calc.volume} meals/day`);
  set('outMonthly', signedMoney(e.profit * calc.opDays));
  set('outMargin', pct(e.margin, 1));
  set('outDaysNote', `${calc.opDays} operating days`);
  set('outGross', money(e.gross));
  set('outVariable', money(e.variable * calc.volume));
  set('outFixed', money(e.fixedTotal));

  const resultHealth = $('#resultHealth');
  if (resultHealth) { resultHealth.textContent = health.text; resultHealth.className = `result-badge ${health.cls}`; }
  const contributionBar = $('#contributionBar');
  if (contributionBar) contributionBar.style.width = `${clamp(e.contributionPct, 0, 100)}%`;

  const warning = $('#calcWarning');
  if (warning) {
    if (e.profit < 0) {
      warning.hidden = false;
      const paragraph = warning.querySelector('p');
      if (paragraph) paragraph.textContent = `At ${calc.volume} meals/day this preset loses ${money(Math.abs(e.profit))} per operating day. It is below the ${Number.isFinite(e.breakEven) ? e.breakEven : '—'}-meal base break-even or carrying an uneconomic cost mix.`;
    } else if (e.extras > 0) {
      warning.hidden = false;
      const paragraph = warning.querySelector('p');
      if (paragraph) paragraph.textContent = `Capacity note: above 120 meals/day the model adds ${money(e.extras * 1400)}/day for extra kitchen crew. Node profit already includes this step.`;
    } else {
      warning.hidden = true;
    }
  }

  const receipt = $('#costReceipt');
  if (receipt) {
    const lines: Array<[string, number]> = [
      ['GST included in price', e.gst],
      ['Food + recipe cost', calc.ingredient],
      ['Packaging', calc.packaging],
      ['Wastage reserve', calc.wastage],
      ['Fuel / kitchen consumables', calc.kitchenVar],
      ['Batch delivery', calc.delivery],
      ['Payment gateway fee', e.gatewayFee],
      ['Support / refund reserve', calc.support]
    ];
    receipt.innerHTML = lines.map(([label, value]) => `<div class="receipt-line"><span>${label}</span><b>${money(value, 2)}</b></div>`).join('');
    set('receiptContribution', money(e.contribution, 2));
  }

  const tableBody = $('#volumeTable tbody');
  if (tableBody) {
    tableBody.innerHTML = [40, 60, 100, 200].map((volume) => {
      const row = computeEconomy({ ...calc, volume });
      return `<tr>
        <td>${volume}</td>
        <td>${money(row.gross)}</td>
        <td>${money(row.totalContribution)}</td>
        <td>${money(row.fixedTotal)}</td>
        <td class="${row.profit < 0 ? 'neg' : 'pos'}">${signedMoney(row.profit)}</td>
        <td class="${row.profit < 0 ? 'neg' : 'pos'}">${signedMoney(row.profit * calc.opDays)}</td>
      </tr>`;
    }).join('');
  }

  const base = computeEconomy({ ...calc, volume: 40 });
  const requiredFixed = base.contribution * 40;
  const costsExPrice = calc.ingredient + calc.packaging + calc.wastage + calc.kitchenVar + calc.delivery + calc.support;
  const requiredPrice = (calc.fixed / 40 + costsExPrice) / (1 - calc.gateway / 100 - calc.gst / 100);
  set('stressFixed', requiredFixed > 0 ? money(requiredFixed) : '—');
  set('stressPrice', requiredPrice > 0 ? money(requiredPrice) : '—');
  set('stressVar', requiredPrice > 0 ? money(calc.price - calc.fixed / 40, 0) : '—');

  renderProfitChart();
}

function renderProfitChart() {
  const container = $('#profitChart');
  if (!container) return;
  const width = 720;
  const height = 270;
  const pad = { l: 56, r: 16, t: 18, b: 32 };
  const volumes = [];
  for (let v = 20; v <= 240; v += 10) volumes.push(v);
  const values = volumes.map((v) => ({ v, y: profitAtVolume(v) }));
  let minY = Math.min(0, ...values.map((p) => p.y));
  let maxY = Math.max(0, ...values.map((p) => p.y));
  if (maxY === minY) { maxY += 100; minY -= 100; }
  const yPad = (maxY - minY) * 0.14;
  minY -= yPad;
  maxY += yPad;
  const X = (v: number): number => pad.l + ((v - 20) / 220) * (width - pad.l - pad.r);
  const Y = (y: number): number => pad.t + ((maxY - y) / (maxY - minY)) * (height - pad.t - pad.b);
  const zeroY = Y(0);

  const linePoints = values.map((p) => `${X(p.v).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const areaPoints = `${X(20)},${zeroY} ${linePoints} ${X(240)},${zeroY}`;
  const ticks = 4;
  let grid = '';
  for (let i = 0; i <= ticks; i++) {
    const y = pad.t + ((height - pad.t - pad.b) / ticks) * i;
    const value = maxY - ((maxY - minY) / ticks) * i;
    grid += `<line class="chart-grid-line" x1="${pad.l}" y1="${y}" x2="${width - pad.r}" y2="${y}"></line>`;
    grid += `<text class="chart-axis-label" x="${pad.l - 9}" y="${y + 2.5}" text-anchor="end">${value === 0 ? '₹0' : `${value < 0 ? '−' : ''}₹${Math.abs(value) >= 1000 ? `${(Math.abs(value) / 1000).toFixed(1)}k` : Math.round(Math.abs(value))}`}</text>`;
  }
  let xLabels = '';
  [20, 60, 100, 140, 180, 220].forEach((v) => {
    xLabels += `<text class="chart-axis-label" x="${X(v)}" y="${height - 9}" text-anchor="middle">${v}</text>`;
  });
  const volumeLabel = `<text class="chart-axis-label" x="${width - pad.r}" y="${height - 9}" text-anchor="end">meals / day</text>`;
  const markVolumes = [...new Set([40, 60, 100, 200, Number(calc.volume)])].filter((v) => v >= 20 && v <= 240);
  const markers = markVolumes.map((v) => {
    const y = profitAtVolume(v);
    const current = Number(calc.volume) === v;
    return `<g><title>${v} meals: ${signedMoney(y)} per day</title><circle class="${current ? 'chart-point-current' : 'chart-point'}" cx="${X(v)}" cy="${Y(y)}" r="${current ? 4.2 : 3.2}"></circle>${current ? `<text class="chart-point-label" x="${X(v)}" y="${Y(y) - 9}" text-anchor="middle">${v} meals</text>` : ''}</g>`;
  }).join('');
  const currentX = X(Number(calc.volume));
  const currentY = profitAtVolume(Number(calc.volume));
  const currentLine = `<line class="chart-current-line" x1="${currentX}" y1="${pad.t}" x2="${currentX}" y2="${height - pad.b}"></line>`;

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" aria-label="Node profit by daily meal volume">
    <defs>
      <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f25c2a" stop-opacity="0.24"></stop>
        <stop offset="100%" stop-color="#f25c2a" stop-opacity="0"></stop>
      </linearGradient>
    </defs>
    ${grid}
    <line class="chart-zero" x1="${pad.l}" y1="${zeroY}" x2="${width - pad.r}" y2="${zeroY}"></line>
    <polygon class="chart-area-profit" points="${areaPoints}"></polygon>
    <polyline class="chart-line-profit" points="${linePoints}"></polyline>
    ${currentLine}
    ${markers}
    <line class="chart-current-line" x1="${currentX}" y1="${Y(currentY)}" x2="${currentX}" y2="${zeroY}" opacity=".32"></line>
    ${xLabels}
    ${volumeLabel}
  </svg>`;
}

function initCalculator() {
  if (!$('#calculator')) return;
  $$<HTMLInputElement>('[data-calc]').forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.calc as CalcKey | undefined;
      const value = Number(input.value);
      if (!key || !Number.isFinite(value)) return;
      calc[key] = value;
      $$('.scenario-btn').forEach((button) => button.classList.remove('active'));
      renderCalc();
    });
    input.addEventListener('change', () => {
      const key = input.dataset.calc as CalcKey | undefined;
      const value = Number(input.value);
      if (key && Number.isFinite(value)) calc[key] = value;
      renderCalc();
    });
  });
  $$('.scenario-btn').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.scenario) calcPreset(button.dataset.scenario);
    });
  });
  syncCalcInputs();
  renderCalc();
}

/* ------------------------- application init ------------------------- */
function initApp() {
  const dateEl = $('#demoDateLabel');
  if (dateEl) dateEl.textContent = `${WEEKDAYS[TODAY.getDay()]} · ${TODAY.getDate()} ${MONTHS[TODAY.getMonth()]} · 10:12 PM`;

  document.addEventListener('click', handleGlobalClick);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModal();
      closeSidebar();
    }
  });
  const pickupSelect = $<HTMLSelectElement>('#pickupSelect');
  if (pickupSelect) {
    pickupSelect.addEventListener('change', () => {
      state.pickup = pickupSelect.value;
      saveState();
      toast('Pickup point updated for the next unlocked meal.');
    });
  }
  $('#mobileMenu')?.addEventListener('click', toggleSidebar);
  $('#sidebarScrim')?.addEventListener('click', closeSidebar);
  $('#resetDemo')?.addEventListener('click', resetDemo);

  initCalculator();
  initSwiggyMcpCentre(toast, () => {
    if (dashboardRole === 'admin' && adminMode === 'mcp') {
      renderAdmin();
    }
  });
  renderDashboard(dashboardRole);

  const hash = window.location.hash.replace('#', '');
  if (hash && (VIEW_META[hash] || hash === 'dashboard')) {
    showView(hash === 'dashboard' ? dashboardRole : hash, { updateHash: false });
  } else {
    showView('overview', { updateHash: false });
  }
}

function handleGlobalClick(event: MouseEvent): void {
  if (!(event.target instanceof Element)) return;
  const target = event.target as HTMLElement;
  const viewButton = target.closest('[data-view]') as HTMLElement | null;
  if (viewButton?.dataset.view) {
    event.preventDefault();
    showView(viewButton.dataset.view);
    return;
  }
  const roleTab = target.closest('[data-dashboard-role]') as HTMLElement | null;
  if (roleTab?.dataset.dashboardRole) {
    showView(roleTab.dataset.dashboardRole);
    return;
  }
  const modalClose = target.closest('[data-modal-close]') as HTMLElement | null;
  if (modalClose) {
    closeModal();
    return;
  }
  const actionButton = target.closest('[data-action]') as HTMLElement | null;
  if (actionButton?.dataset.action) {
    handleAction(actionButton.dataset.action, actionButton);
    return;
  }
  const pref = target.closest('[data-pref]') as HTMLElement | null;
  if (pref?.dataset.pref) {
    togglePreference(pref.dataset.pref, pref);
    return;
  }
  const topupOption = target.closest('[data-topup-amount]') as HTMLElement | null;
  if (topupOption) {
    selectTopup(Number(topupOption.dataset.topupAmount), topupOption);
    return;
  }
  const studentSkip = target.closest('[data-student-skip]') as HTMLElement | null;
  if (studentSkip) {
    toggleSkip(Number(studentSkip.dataset.studentSkip));
    return;
  }
  const studentSwap = target.closest('[data-student-swap]') as HTMLElement | null;
  if (studentSwap) {
    openSwapModal(Number(studentSwap.dataset.studentSwap));
    return;
  }
  const scanButton = target.closest('[data-kitchen-scan]') as HTMLElement | null;
  if (scanButton) {
    scanNextOrder();
    return;
  }
  const wasteButton = target.closest('[data-kitchen-waste]') as HTMLElement | null;
  if (wasteButton) {
    logWaste();
    return;
  }
  const invButton = target.closest('[data-inv-key]') as HTMLElement | null;
  if (invButton?.dataset.invKey) {
    adjustInventory(invButton.dataset.invKey, Number(invButton.dataset.invDir || 0));
    return;
  }
  const riderHandover = target.closest('[data-rider-handover]') as HTMLElement | null;
  if (riderHandover) {
    openHandoverModal(Number(riderHandover.dataset.riderHandover));
    return;
  }
  const riderIssue = target.closest('[data-rider-issue]') as HTMLElement | null;
  if (riderIssue) {
    openIssueModal(Number(riderIssue.dataset.riderIssue));
    return;
  }
  const riderAction = target.closest('[data-rider-action]') as HTMLElement | null;
  if (riderAction?.dataset.riderAction) {
    handleRiderAction(riderAction.dataset.riderAction, riderAction);
    return;
  }
  const adminRange = target.closest('[data-admin-range]') as HTMLElement | null;
  if (adminRange) {
    state.adminRange = Number(adminRange.dataset.adminRange);
    saveState();
    renderAdmin();
    return;
  }
  const adminModeBtn = target.closest('[data-admin-mode]') as HTMLElement | null;
  if (adminModeBtn?.dataset.adminMode) {
    adminMode = adminModeBtn.dataset.adminMode === 'mcp' ? 'mcp' : 'ops';
    if (adminMode === 'mcp') void refreshMcpCentreData();
    renderAdmin();
    return;
  }
  const adminAction = target.closest('[data-admin-action]') as HTMLElement | null;
  if (adminAction) {
    toast(adminAction.dataset.adminAction === 'export' ? 'Night report exported in the production product. Demo only.' : 'Action simulated for this prototype.');
    return;
  }
  if (target.closest('[data-action="print"]')) {
    window.print();
    return;
  }
}

function handleAction(action: string, button?: HTMLElement): void {
  if (action === 'print') {
    window.print();
  } else if (action === 'open-pass') {
    openPassModal();
  } else if (action === 'topup') {
    openTopupModal();
  } else if (action === 'pause-plan') {
    openPauseModal();
  } else if (action === 'resume-plan') {
    state.plan.pausedUntil = null;
    saveState();
    renderStudent();
    toast('Plan resumed. Your next scheduled meal is active.');
  } else if (action === 'support') {
    toast('Support ticket drafted. In production this opens chat with the campus ops team.', 'info');
  } else if (action === 'kitchen-print') {
    window.print();
  } else if (action === 'report-shortage') {
    toast('Shortage flagged to the kitchen manager and ops channel.', 'info');
  } else if (action === 'rider-call') {
    toast('Calling the student via masked number. Demo action.', 'info');
  } else if (action === 'admin-export') {
    toast('Night report exported in the production product. Demo only.', 'info');
  }
}

function resetDemo() {
  const role = dashboardRole;
  state = structuredClone(DEFAULT_STATE);
  try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* noop */ }
  renderDashboard(role);
  renderCalc();
  toast('Demo reset to the seeded operating night.');
}

/* ------------------------- dashboard controller ------------------------- */
function renderDashboard(role: DashboardRole = dashboardRole): void {
  dashboardRole = role;
  $$('.role-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.dashboardRole === role));
  const canvas = $('#dashboardCanvas');
  if (!canvas) return;
  if (role === 'kitchen') renderKitchen();
  else if (role === 'rider') renderRider();
  else if (role === 'admin') renderAdmin();
  else renderStudent();
  $$('.nav-role').forEach((link) => link.classList.toggle('active', link.dataset.role === role));
}

function dashboardHeading({ kicker, title, sub, actions = '', profileHtml = '' }: {
  kicker: string;
  title: string;
  sub: string;
  actions?: string;
  profileHtml?: string;
}): string {
  return `<div class="dash-head">
    <div>
      <p class="dash-kicker">${kicker}</p>
      <h1>${title}</h1>
      <p class="dash-sub">${sub}</p>
    </div>
    <div class="dash-profile">
      ${actions}
      ${profileHtml}
    </div>
  </div>`;
}

/* ------------------------- student ------------------------- */
function studentMarkup() {
  const current = MENU_CATALOG[0];
  const delivered = state.rider.stops[0].status === 'done';
  const activeStop = state.rider.offline ? 'Offline queue' : 'On the way';
  const pickup = state.pickup;
  const paused = Boolean(state.plan.pausedUntil);
  const future = [1, 2, 3, 4, 5].map((offset) => {
    const date = addDays(TODAY, offset);
    const item = menuForDay(offset);
    const status = dayStatus(offset);
    return { offset, date, item, status };
  });

  const menuRows = future.map(({ offset, date, item, status }) => {
    const canChange = !status.locked && (status.label === 'Changeable' || status.label === 'Skipped');
    const action = status.label === 'Skipped'
      ? `<button class="mini-btn" data-student-skip="${offset}">Undo</button>`
      : status.locked || status.label === 'Paused'
        ? `<button class="mini-btn" disabled>Locked</button>`
        : `<button class="mini-btn" data-student-swap="${offset}">Swap</button><button class="mini-btn danger" data-student-skip="${offset}">Skip</button>`;
    return `<div class="menu-row">
      <div class="menu-day"><span>${WEEKDAYS[date.getDay()]}</span><strong>${date.getDate()}</strong></div>
      <div class="menu-item"><strong>${dietMark(item.diet)}${esc(item.name)}</strong><span>${esc(item.meta)} · ${cutoffLabel(offset)}</span></div>
      <span class="status-pill ${status.cls}">${status.label}</span>
      <div class="menu-actions">${action}</div>
    </div>`;
  }).join('');

  const txnRows = state.txns.slice(0, 3).map((txn) => `<div class="txn-row">
      <div><strong>${esc(txn.label)}</strong><span>${esc(txn.when)}</span></div>
      <b class="${txn.amount > 0 ? 'credit' : 'debit'}">${signedMoney(txn.amount)}</b>
    </div>`).join('');

  const historyRows = [-2, -3, -4].map((offset, index) => {
    const date = addDays(TODAY, offset);
    const item = MENU_CATALOG[(index + 3) % MENU_CATALOG.length];
    const status = index === 2 ? '<span class="status-pill status-warn">Refunded</span>' : '<span class="status-pill status-success">Delivered</span>';
    return `<tr><td>${shortDate(date)}</td><td>${esc(item.name)}</td><td>${status}</td><td>${money(129)}</td></tr>`;
  }).join('');

  const nextDebitDay = addDays(TODAY, 2);
  const pausedLabel = paused ? `Plan paused until ${state.plan.pausedUntil}. No debits while paused.` : `Next auto-debit ${money(129)} tomorrow at 8:00 PM for ${shortDate(nextDebitDay)}.`;

  return `<div class="dash-page">
    ${dashboardHeading({
      kicker: 'Student app · Ganga cluster',
      title: 'Good evening, <em>Aarav.</em>',
      sub: paused ? 'Your plan is paused. You can resume any time; the next unlocked meal will be charged at the 8 PM cutoff.' : `Your ${shortDate(TODAY)} dinner is in a batch. ${pausedLabel}`,
      actions: paused
        ? `<button class="mini-btn" data-action="resume-plan">Resume plan</button>`
        : `<button class="mini-btn" data-action="pause-plan">Pause plan</button>`,
      profileHtml: `<div class="profile-chip"><span class="avatar">A</span><div><strong>Aarav Mehta</strong><span>2nd year · Ganga</span></div></div>`
    })}

    <div class="student-top dash-grid">
      <section class="d-card tonight-card">
        <div class="tonight-head">
          <div>
            <p class="d-label">Tonight's dinner · ${shortDate(TODAY)}</p>
            <h2>${delivered ? 'Collected.' : `Smoky Paneer <span>Bowl.</span>`}</h2>
            <div class="meal-tags">
              <span>${dietMark('veg')} Vegetarian</span><span>High protein</span><span>${esc(current.allergens)} · 610 kcal</span>
            </div>
          </div>
          <div class="meal-visual" aria-hidden="true"><i class="steam"></i></div>
        </div>
        <div class="tonight-meta">
          <div><span>Pickup</span><strong>${esc(PICKUP_POINTS[0].short)} · Lobby</strong></div>
          <div><span>Window</span><strong>${delivered ? 'Collected at 10:24 PM' : '10:25–10:50 PM'}</strong></div>
          <div><span>Order</span><strong>#CMK-8421</strong></div>
          <div><span>Batch</span><strong>B-204 · ${state.rider.offline ? 'offline queue' : activeStop}</strong></div>
        </div>
        <div class="tonight-timeline">
          <div class="timeline-step done">8:01 CONFIRMED</div>
          <div class="timeline-step done">9:42 PACKED</div>
          <div class="timeline-step ${delivered ? 'done' : 'current'}">${delivered ? '10:24 ARRIVED' : '10:12 IN TRANSIT'}</div>
          <div class="timeline-step ${delivered ? 'current' : ''}">${delivered ? '10:24 COLLECTED' : '10:25 HANDOVER'}</div>
        </div>
      </section>

      <aside class="d-card pass-card" aria-label="Pickup pass">
        <div class="pass-card-head">
          <div><p class="d-label">Pickup pass</p><h2>${delivered ? 'Pass used' : 'Show at desk'}</h2></div>
          <span class="status-pill ${delivered ? 'status-muted' : 'status-warn'}">${delivered ? 'Collected' : 'Ready soon'}</span>
        </div>
        <div class="qr-wrap">
          ${qrMarkup('CMK-8421-AARAV')}
          <div class="qr-detail">
            <span>QR + OTP HANDOVER</span>
            <strong>${delivered ? 'COL—LECTED' : '482 196'}</strong>
            <small>${delivered ? 'Order closed.' : 'One scan. One meal. No queue.'}</small>
          </div>
        </div>
        <div class="pass-meta">
          <div><span>Order</span><strong>#CMK-8421</strong></div>
          <div><span>Pickup point</span><strong>Ganga Block A · Lobby desk</strong></div>
          <div><span>Handover window</span><strong>10:25–10:50 PM</strong></div>
        </div>
        <div class="pass-actions">
          <button class="btn btn-dark" data-action="open-pass">${icon('qr')} Full pass</button>
          <button class="btn btn-ghost" data-action="support">Need help?</button>
        </div>
      </aside>
    </div>

    <div class="student-stats">
      <div class="stat-card"><span>Wallet</span><strong>${money(state.wallet)}</strong><small>meal credits</small></div>
      <div class="stat-card"><span>Plan</span><strong>${state.plan.credits}<small> / ${state.plan.total}</small></strong><small>meals remaining</small></div>
      <div class="stat-card"><span>Next debit</span><strong>₹129</strong><small>for ${shortDate(nextDebitDay)}</small></div>
      <div class="stat-card"><span>Collection streak</span><strong>12</strong><small>meals on time</small></div>
    </div>

    <div class="student-main dash-grid">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head">
            <div><h2>Next five nights</h2><p>Change or skip unlocked meals by 8 PM the previous day.</p></div>
            <button class="d-link" data-action="support">Plan settings ${icon('arrow')}</button>
          </div>
          ${menuRows}
          <div class="student-note">${icon('info')} Tomorrow is already locked and paid. Friday is the next editable meal. This is the 8 PM cutoff working as designed.</div>
        </div>
      </section>

      <aside class="d-card wallet-card">
        <div class="d-card-pad">
          <div class="d-card-head">
            <div><h2>Meal wallet</h2><p>Closed-loop credits · not a bank wallet</p></div>
            <span class="status-pill status-success">Auto-debit on</span>
          </div>
          <p class="wallet-balance">${money(state.wallet)}</p>
          <p class="wallet-sub">Covers ${Math.floor(state.wallet / 129)} more meals. Auto-debit fires only after the 8 PM cutoff.</p>
          <div class="wallet-bar"><span style="width:${clamp((state.wallet / 1032) * 100, 10, 100)}%"></span></div>
          <div class="wallet-lower"><span>Next debit: ₹129</span><span>Tomorrow · 8:00 PM</span></div>
          <div class="wallet-actions">
            <button class="btn btn-light" data-action="topup">${icon('plus')} Top up</button>
            <button class="btn btn-ghost" data-action="support" style="border-color:rgba(255,248,234,.2);color:#e9dfce">History</button>
          </div>
          <div class="txn-list">${txnRows}</div>
        </div>
      </aside>
    </div>

    <div class="student-lower dash-grid">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Your defaults</h2><p>Preferences shape the menu before it is published.</p></div><span class="status-pill status-success">Saved</span></div>
          <div class="preference-list">
            ${['Vegetarian', 'High-protein', 'No peanuts', 'Jain', 'Less spicy'].map((pref) => `<button class="pref-chip ${state.diet.includes(pref) ? 'active' : ''}" data-pref="${esc(pref)}">${esc(pref)}</button>`).join('')}
          </div>
          <div class="form-row">
            <label for="pickupSelect">Pickup point</label>
            <select class="selectish" id="pickupSelect">
              ${PICKUP_POINTS.map((point) => `<option value="${esc(point.label)}" ${state.pickup === point.label ? 'selected' : ''}>${esc(point.short)}</option>`).join('')}
            </select>
          </div>
          <div class="student-note">${icon('info')} Pickup changes apply from the next unlocked meal. Tonight's handover is already batched.</div>
        </div>
      </section>

      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Order history</h2><p>Every meal and exception, with no mystery charges.</p></div><button class="d-link" data-action="support">Full ledger ${icon('arrow')}</button></div>
          <table class="history-table">
            <thead><tr><th>Date</th><th>Meal</th><th>Status</th><th>Paid</th></tr></thead>
            <tbody>${historyRows}</tbody>
          </table>
          <div class="support-strip"><p><strong>Wrong meal or missed handover?</strong> The exception flow starts with a reason code, not a support maze.</p><button class="mini-btn" data-action="support">Open support</button></div>
        </div>
      </section>
    </div>

    <div class="support-strip" style="margin-top:10px">
      <p><strong>Pre-cutoff promise:</strong> skip or pause for free. <strong>Post-cutoff:</strong> the kitchen is already committed; our failure means an automatic refund.</p>
      <button class="mini-btn" data-action="support">Read policy</button>
    </div>
  </div>`;
}

function renderStudent() {
  const canvas = $('#dashboardCanvas');
  if (!canvas) return;
  canvas.innerHTML = studentMarkup();
}

function openPassModal() {
  const delivered = state.rider.stops[0].status === 'done';
  openModal(`
    <div class="modal-head">
      <div><h3>${delivered ? 'Pass used.' : 'Your meal pass.'}</h3><p>${delivered ? 'This order is closed. Nice timing.' : 'Show this QR at Ganga Block A. OTP works if the QR does not scan.'}</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <div class="qr-wrap">
        ${qrMarkup('CMK-8421-AARAV')}
        <div class="qr-detail">
          <span>ORDER</span>
          <strong>#CMK-8421</strong>
          <span>OTP</span>
          <strong>${delivered ? 'USED' : '482 196'}</strong>
          <small>Aarav Mehta · Ganga Block A</small>
        </div>
      </div>
      <div class="pass-modal-meta">
        <div><span>Pickup</span><strong>Ganga Block A · Lobby desk</strong></div>
        <div><span>Window</span><strong>10:25–10:50 PM</strong></div>
        <div><span>Batch</span><strong>B-204 · Imran</strong></div>
        <div><span>Meal</span><strong>Smoky Paneer Bowl · veg</strong></div>
      </div>
      <div class="modal-note">${icon('info')} This is a demo QR and OTP. In production the QR nonce is signed, single-use and valid only inside the handover window.</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Close</button>
      <button class="btn btn-dark" data-modal-close>At the pickup desk</button>
    </div>
  `);
}

let topupSelected = 200;
function openTopupModal() {
  topupSelected = 200;
  openModal(`
    <div class="modal-head">
      <div><h3>Top up meal credits.</h3><p>Hosted gateway checkout. No card details touch our app.</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <p class="d-label">Amount</p>
      <div class="topup-grid">
        ${[200, 500, 1000].map((amount) => `<button class="topup-option ${amount === 200 ? 'active' : ''}" data-topup-amount="${amount}">${money(amount)}</button>`).join('')}
      </div>
      <div class="pass-modal-meta">
        <div><span>Current balance</span><strong>${money(state.wallet)}</strong></div>
        <div><span>After top-up</span><strong id="topupAfter">${money(state.wallet + 200)}</strong></div>
        <div><span>Payment method</span><strong>UPI / card · demo</strong></div>
      </div>
      <div class="modal-note">${icon('info')} In production the gateway confirms payment via a signed webhook, then the wallet ledger is credited. A top-up is a liability until a meal is delivered; it is not revenue.</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-dark" id="topupConfirm">Add ${money(200)}</button>
    </div>
  `);
  $('#topupConfirm')?.addEventListener('click', () => confirmTopup());
}

function selectTopup(amount: number, button: HTMLElement): void {
  topupSelected = amount;
  $$('.topup-option').forEach((el) => el.classList.toggle('active', Number(el.dataset.topupAmount) === amount));
  const after = $('#topupAfter');
  if (after) after.textContent = money(state.wallet + amount);
  const confirm = $('#topupConfirm');
  if (confirm) confirm.textContent = `Add ${money(amount)}`;
}

function confirmTopup() {
  state.wallet += topupSelected;
  state.txns.unshift({
    label: 'Wallet top-up', sub: 'UPI · demo gateway', amount: topupSelected, when: `${shortDate(TODAY)} · 10:12 PM`, credit: true
  });
  saveState();
  closeModal();
  renderStudent();
  toast(`${money(topupSelected)} added to the meal wallet. Demo payment only.`);
}

function openPauseModal() {
  openModal(`
    <div class="modal-head">
      <div><h3>Pause the plan.</h3><p>No meal is prepared and no debit happens while paused.</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <p class="d-label">Pause length</p>
      <div class="reason-list">
        <label><input type="radio" name="pauseLength" value="1" /> 1 night <span style="margin-left:auto;color:var(--muted)">${shortDate(addDays(TODAY, 1))}</span></label>
        <label><input type="radio" name="pauseLength" value="2" checked /> 2 nights <span style="margin-left:auto;color:var(--muted)">${shortDate(addDays(TODAY, 2))} return</span></label>
        <label><input type="radio" name="pauseLength" value="3" /> 3 nights <span style="margin-left:auto;color:var(--muted)">${shortDate(addDays(TODAY, 3))} return</span></label>
      </div>
      <div class="modal-note">${icon('info')} Paused nights do not consume plan credits. Cutoff still applies to any night that remains active. This is a demo control.</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Keep plan active</button>
      <button class="btn btn-dark" id="pauseConfirm">Pause plan</button>
    </div>
  `);
  $('#pauseConfirm')?.addEventListener('click', () => {
    const days = Number($<HTMLInputElement>('input[name="pauseLength"]:checked')?.value || 2);
    state.plan.pausedUntil = dateKey(addDays(TODAY, days));
    saveState();
    closeModal();
    renderStudent();
    toast(`Plan paused through ${shortDate(addDays(TODAY, days))}. No debits while paused.`);
  });
}

function openSwapModal(offset: number): void {
  if (offset <= 1) { toast('Tomorrow is already locked. Choose Friday or later.', 'error'); return; }
  const date = addDays(TODAY, offset);
  const current = menuForDay(offset);
  const options = MENU_CATALOG.filter((item) => item.name !== current.name).slice(1, 4);
  openModal(`
    <div class="modal-head">
      <div><h3>Swap ${WEEKDAYS[date.getDay()]}'s meal.</h3><p>${shortDate(date)} · free before the 8:00 PM cutoff.</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <p class="d-label">Vegetarian, peanut-safe alternatives</p>
      <div class="reason-list">
        ${options.map((item, index) => `<label><input type="radio" name="swapItem" value="${MENU_CATALOG.indexOf(item)}" ${index === 0 ? 'checked' : ''} /> <span>${dietMark(item.diet)}<strong>${esc(item.name)}</strong><br><span style="color:var(--muted);font-size:8px">${esc(item.description)}</span></span></label>`).join('')}
      </div>
      <div class="modal-note">${icon('info')} The final menu is subject to ingredient availability. If an approved substitute is impossible, the meal is refunded automatically.</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Keep current</button>
      <button class="btn btn-dark" id="swapConfirm">Confirm swap</button>
    </div>
  `);
  $('#swapConfirm')?.addEventListener('click', () => {
    const selected = Number($<HTMLInputElement>('input[name="swapItem"]:checked')?.value);
    if (!Number.isFinite(selected)) return;
    state.overrides[dateKey(date)] = selected;
    saveState();
    closeModal();
    renderStudent();
    toast(`Meal swapped to ${MENU_CATALOG[selected].name}. No extra charge.`);
  });
}

function toggleSkip(offset: number): void {
  if (offset <= 1) {
    toast('That meal is already locked and paid. The cutoff has passed.', 'error');
    return;
  }
  const key = dateKey(addDays(TODAY, offset));
  const index = state.skipped.indexOf(key);
  if (index >= 0) {
    state.skipped.splice(index, 1);
    toast(`${shortDate(addDays(TODAY, offset))} reinstated. It will be charged at the next cutoff if left active.`);
  } else {
    state.skipped.push(key);
    toast(`${shortDate(addDays(TODAY, offset))} skipped. No debit at the 8 PM cutoff.`);
  }
  // Skipping does not consume or add wallet money before cutoff. The ledger changes only at the cutoff job.
  saveState();
  renderStudent();
}

function togglePreference(pref: string, button: HTMLElement): void {
  const index = state.diet.indexOf(pref);
  if (index >= 0) state.diet.splice(index, 1);
  else state.diet.push(pref);
  button.classList.toggle('active', state.diet.includes(pref));
  saveState();
  toast(`${pref} ${index >= 0 ? 'removed from' : 'added to'} meal preferences.`);
}

/* ------------------------- kitchen ------------------------- */
function renderKitchen() {
  const canvas = $('#dashboardCanvas');
  if (!canvas) return;
  const total = 146;
  const verified = state.kitchen.verified;
  const awaiting = total - verified;
  const inventory = state.kitchen.inventory;
  const lowCount = Object.values(inventory).filter((item: any) => item.qty < item.par).length;
  const batches = [
    { code: 'B-204', route: 'Ganga A + North Gate', meals: 32, rider: 'Imran', status: 'Ready', colour: '#f25c2a' },
    { code: 'B-205', route: 'Yamuna Gate', meals: 26, rider: 'Meera', status: 'Dispatched', colour: '#dcefa2' },
    { code: 'B-206', route: 'Saraswati + Tagore', meals: 34, rider: 'Karan', status: 'Dispatched', colour: '#8fc9ba' },
    { code: 'B-207', route: 'Ganga second loop', meals: 28, rider: 'Imran', status: 'Staged', colour: '#e8b347' },
    { code: 'B-208', route: 'Day scholars + Yamuna', meals: 26, rider: 'Meera', status: 'Staging', colour: '#b9a3dc' }
  ];
  const dishes = [
    { name: 'Smoky Paneer Bowl', qty: 58, packed: 52, diet: 'veg' },
    { name: 'Rajma Millet Bowl', qty: 42, packed: 38, diet: 'veg' },
    { name: 'Chilli Garlic Noodles', qty: 31, packed: 26, diet: 'veg' },
    { name: 'Chicken Keema Rice', qty: 15, packed: 12, diet: 'nonveg' }
  ];
  const scanFeed = state.kitchen.scanFeed.map((scan) => `<div class="scan-line"><span>ORDER #${scan.code} · QR OK</span><b>${scan.time}</b></div>`).join('');
  const invRows = Object.entries(inventory).map(([key, item]: [string, any]) => {
    const low = item.qty < item.par;
    return `<div class="inv-row">
      <div class="inv-info"><strong>${esc(item.label)}</strong><span>PAR ${item.par} ${item.unit}${low ? ' · LOW' : ''}</span></div>
      <span class="inv-amount" style="${low ? 'color:var(--red)' : ''}">${item.qty} ${item.unit}</span>
      <div class="inv-controls"><button data-inv-key="${key}" data-inv-dir="-1" aria-label="Reduce ${esc(item.label)}">−</button><button data-inv-key="${key}" data-inv-dir="1" aria-label="Increase ${esc(item.label)}">+</button></div>
    </div>`;
  }).join('');
  const batchRows = batches.map((batch) => `<div class="batch-row">
    <span class="pack-color" style="background:${batch.colour}"></span>
    <span class="batch-badge">${batch.code.replace('-', '')}</span>
    <div><strong>${esc(batch.route)} · ${batch.meals} meals</strong><span>${esc(batch.rider)} · ${esc(batch.status)}</span></div>
    <b>${batch.status === 'Dispatched' ? '→' : batch.status === 'Staged' ? 'READY' : 'WAIT'}</b>
  </div>`).join('');
  const packRows = [
    { colour: '#f25c2a', point: 'Ganga Block A', count: 42 },
    { colour: '#dcefa2', point: 'Yamuna Gate', count: 34 },
    { colour: '#8fc9ba', point: 'Saraswati', count: 28 },
    { colour: '#e8b347', point: 'Tagore Court', count: 22 },
    { colour: '#b9a3dc', point: 'North Gate', count: 12 },
    { colour: '#8a887f', point: 'Day scholars', count: 8 }
  ].map((row) => `<div class="pack-item"><div><span class="pack-color" style="background:${row.colour}"></span><strong>${row.point}</strong></div><span>${row.count} boxes</span><b>${(row.count / 146 * 100).toFixed(0)}%</b></div>`).join('');

  canvas.innerHTML = `<div class="dash-page">
    ${dashboardHeading({
      kicker: 'Kitchen operating system · kitchen 01',
      title: 'Cook exactly what<br><em>is confirmed.</em>',
      sub: `Cutoff locked at 8:01 PM. ${total} meals confirmed. ${awaiting} bags still to scan before the last dispatch.`,
      actions: `<button class="mini-btn" data-action="report-shortage">${icon('alert')} Report shortage</button>`,
      profileHtml: `<div class="profile-chip"><span class="avatar">L</span><div><strong>Lakshmi R.</strong><span>Kitchen manager · shift 2</span></div></div>`
    })}

    <div class="ops-kpis">
      <div class="ops-kpi"><span>Confirmed meals</span><strong>${total}</strong><small>100% locked at cutoff</small></div>
      <div class="ops-kpi"><span>Packed</span><strong>${verified}</strong><small>QR labels applied</small></div>
      <div class="ops-kpi"><span>Awaiting scan</span><strong style="${awaiting > 0 ? 'color:var(--orange-deep)' : 'color:var(--green)'}">${awaiting}</strong><small>${awaiting > 0 ? 'before final dispatch' : 'dispatch complete'}</small></div>
      <div class="ops-kpi"><span>Gross meal value</span><strong>₹18,834</strong><small>146 × ₹129</small></div>
      <div class="ops-kpi"><span>Waste today</span><strong>${state.kitchen.wasteKg.toFixed(1)} kg</strong><small style="color:var(--red)">2.1% of prep · target &lt;3%</small></div>
    </div>

    <div class="ops-grid">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head">
            <div><h2>Production sheet</h2><p>SKU counts from confirmed subscriptions · menu v3</p></div>
            <span class="status-pill status-success">Cutoff locked</span>
          </div>
          <table class="prep-table">
            <thead><tr><th>Dish</th><th>Prep</th><th>Packed</th><th>Remaining</th><th>Progress</th></tr></thead>
            <tbody>
              ${dishes.map((dish) => `<tr>
                <td>${dietMark(dish.diet)} ${esc(dish.name)}</td>
                <td>${dish.qty}</td>
                <td>${dish.packed}</td>
                <td>${dish.qty - dish.packed}</td>
                <td><div class="progress-row"><div class="progress"><span style="width:${(dish.packed / dish.qty) * 100}%"></span></div><span>${(dish.packed / dish.qty * 100).toFixed(0)}%</span></div></td>
              </tr>`).join('')}
            </tbody>
          </table>
          <div class="kitchen-note">${icon('info')} Cooking to confirmed demand. No walk-ins, no on-demand orders and no surprise SKU after the 8 PM cutoff.</div>
        </div>
      </section>

      <section class="d-card scanner-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Dispatch scanner</h2><p>Scan every bag before it leaves the kitchen.</p></div><span class="status-pill ${awaiting === 0 ? 'status-success' : 'status-warn'}">${awaiting === 0 ? 'Complete' : 'Scanning'}</span></div>
          <div class="scanner-frame">
            ${icon('scan')}
            <strong>${awaiting === 0 ? 'All bags verified' : `Next unverified bag`}</strong>
            <span>${awaiting === 0 ? 'Every order is in a sealed, colour-coded route bag.' : `Order #${8422 + (146 - awaiting)} · Ganga Block A`}</span>
          </div>
          <div class="scanner-actions">
            <button class="btn btn-light" data-kitchen-scan>${icon('qr')} Scan next order</button>
            <button class="btn btn-ghost" style="border-color:rgba(255,248,234,.18);color:#e9dfce" data-action="report-shortage">Flag issue</button>
          </div>
          <div class="scan-feed">${scanFeed || '<div class="scan-line"><span>No scans yet</span><b>—</b></div>'}</div>
        </div>
      </section>
    </div>

    <div class="ops-grid ops-grid-bottom">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Ingredient &amp; packaging stock</h2><p>Live count · deduction is automatic from standard BOM.</p></div><span class="status-pill ${lowCount === 0 ? 'status-success' : 'status-warn'}">${lowCount} item${lowCount === 1 ? '' : 's'} low</span></div>
          ${invRows}
          <div class="waste-log">
            <p><strong>Wastage log</strong><br>${state.kitchen.wasteKg.toFixed(1)} kg today · mostly trim + 2 unsold bowls</p>
            <button class="mini-btn" data-kitchen-waste>+0.4 kg</button>
          </div>
        </div>
      </section>

      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Dispatch board</h2><p>Batches grouped by pickup point, not individual address.</p></div><span class="status-pill status-live">3 of 5 out</span></div>
          <div class="batch-list">${batchRows}</div>
          <div class="d-label" style="margin-top:15px">Packaging colour key</div>
          <div style="margin-top:7px">${packRows}</div>
        </div>
      </section>
    </div>

    <div class="support-strip" style="margin-top:10px">
      <p><strong>Reconciliation:</strong> ${verified} bags scanned, 72 dispatched, 14 handed over, 0 anomalies. Every state change records actor, device and timestamp.</p>
      <button class="mini-btn" data-action="kitchen-print">Print prep sheet</button>
    </div>
  </div>`;
}

function scanNextOrder() {
  if (state.kitchen.verified >= 146) {
    toast('All 146 bags are already scanned. Dispatch is clean.', 'info');
    return;
  }
  state.kitchen.verified += 1;
  const code = String(8422 + (146 - state.kitchen.verified));
  state.kitchen.scanFeed.unshift({ code, time: `22:${String(6 + (146 - state.kitchen.verified) % 2).padStart(2, '0')}:${String((14 + state.kitchen.verified) % 60).padStart(2, '0')}` });
  state.kitchen.scanFeed = state.kitchen.scanFeed.slice(0, 4);
  saveState();
  renderKitchen();
  toast(`Order #${code} verified. 1 bag added to the Ganga route.`);
}

function adjustInventory(key: string, dir: number): void {
  const item = state.kitchen.inventory[key];
  if (!item) return;
  item.qty = Math.max(0, Number((item.qty + dir * (item.unit === 'pcs' ? 10 : 1)).toFixed(1)));
  saveState();
  renderKitchen();
  toast(`${item.label}: ${item.qty} ${item.unit} on hand.`);
}

function logWaste() {
  state.kitchen.wasteKg = Number((state.kitchen.wasteKg + 0.4).toFixed(1));
  saveState();
  renderKitchen();
  toast('0.4 kg added to the wastage log. Root cause required at shift close.');
}

/* ------------------------- rider ------------------------- */
function normalizeRiderStops() {
  const remaining = state.rider.stops.filter((stop) => stop.status !== 'done' && stop.status !== 'exception');
  remaining.forEach((stop, index) => { stop.status = index === 0 ? 'next' : 'pending'; });
}

function renderRider() {
  normalizeRiderStops();
  const canvas = $('#dashboardCanvas');
  if (!canvas) return;
  const stops = state.rider.stops;
  const done = stops.filter((stop) => stop.status === 'done').length;
  const allDone = done === stops.length;
  const deliveredMeals = stops.filter((stop) => stop.status === 'done').reduce((sum, stop) => sum + stop.meals, 0);
  const progress = (done / stops.length) * 100;
  const nextIndex = stops.findIndex((stop) => stop.status === 'next');
  const offline = state.rider.offline;
  const mapStatus = (index: number): string => {
    const stop = stops[index];
    if (stop.status === 'done') return 'done';
    if (stop.status === 'next') return 'next';
    if (stop.status === 'exception') return 'exception';
    return 'pending';
  };
  const pin = (x: number, y: number, index: number): string => `<circle class="route-pin ${mapStatus(index) === 'done' ? 'done' : mapStatus(index) === 'next' ? 'next' : ''}" cx="${x}" cy="${y}" r="8"></circle><text class="route-label" x="${x + 12}" y="${y + 3}">${esc(stops[index].label)}</text>`;
  const stopRows = stops.map((stop, index) => {
    const statusLabel = stop.status === 'done' ? 'Delivered' : stop.status === 'next' ? 'Next stop' : stop.status === 'exception' ? 'Exception' : 'Queued';
    const statusCls = stop.status === 'done' ? 'status-success' : stop.status === 'next' ? 'status-live' : stop.status === 'exception' ? 'status-danger' : 'status-muted';
    const actions = stop.status === 'next'
      ? `<div class="stop-actions"><button class="mini-btn" data-rider-handover="${index}">${icon('qr')} Handover</button><button class="mini-btn" data-rider-issue="${index}">Report</button></div>`
      : stop.status === 'done'
        ? `<span class="status-pill status-success">Done</span>`
        : stop.status === 'exception'
          ? `<span class="status-pill status-danger">Exception</span>`
          : `<span class="status-pill status-muted">Queued</span>`;
    return `<div class="stop-row ${stop.status === 'done' ? 'done' : stop.status === 'next' ? 'next' : ''}">
      <span class="stop-num">${stop.status === 'done' ? '✓' : index + 1}</span>
      <div><strong>${esc(stop.label)}</strong><p>${esc(stop.detail)}</p><small>${esc(stop.eta)} · ${stop.meals} meals · ${statusLabel}</small></div>
      ${actions}
    </div>`;
  }).join('');

  canvas.innerHTML = `<div class="dash-page">
    ${dashboardHeading({
      kicker: 'Rider batch app · wave 22:15',
      title: 'One loop.<br><em>Eighteen meals.</em>',
      sub: `${allDone ? 'Batch complete. Every bag has a timestamped handover.' : `${18 - deliveredMeals} meals left across ${stops.length - done} stops. Route is sequenced by walking distance and window.`} ${offline ? 'Offline mode is on: QR checks are cached; events will sync on reconnect.' : 'Sync healthy.'}`,
      actions: `<button class="mini-btn" data-rider-action="call-dispatch">${icon('phone')} Dispatch</button>`,
      profileHtml: `<div class="profile-chip"><span class="avatar">I</span><div><strong>Imran Khan</strong><span>Rider captain · 4.9 ★</span></div></div>`
    })}

    <div class="rider-layout">
      <section class="d-card map-card">
        <div class="d-card-head">
          <div><h2>Batch B-204</h2><p>Ganga A → Yamuna Gate → North Gate · 7.4 km</p></div>
          <span class="status-pill ${offline ? 'status-warn' : 'status-success'}">${offline ? 'Offline queue' : 'Live'}</span>
        </div>
        <div class="route-map">
          <svg viewBox="0 0 420 270" role="img" aria-label="Schematic rider route">
            <path class="route-road" d="M25 240 C70 180 90 230 135 185 S200 150 220 105 S310 92 342 39"></path>
            <path class="route-road-thin" d="M10 70 C90 92 120 45 205 62 S330 110 410 78"></path>
            <path class="route-road-thin" d="M80 15 C104 100 76 164 118 258"></path>
            <path class="route-road-thin" d="M290 10 C280 85 335 126 315 250"></path>
            <path class="route-path" d="M36 225 C78 193 104 206 130 179 S194 143 221 111 S301 88 338 43"></path>
            ${pin(36, 225, 0)}
            ${pin(221, 111, 1)}
            ${pin(338, 43, 2)}
            <circle cx="36" cy="225" r="16" fill="none" stroke="#f25c2a" stroke-width="1" opacity=".5"></circle>
          </svg>
          <div class="map-overlay"><span class="map-chip">START 10:12 PM</span><span class="map-chip">ETA 10:58 PM</span><span class="map-chip">${offline ? 'SIGNAL LOST' : 'GPS ON'}</span></div>
        </div>
        <div class="rider-stats">
          <div><span>Progress</span><strong>${done}/3</strong></div>
          <div><span>Handed over</span><strong>${deliveredMeals}</strong></div>
          <div><span>Batch value</span><strong>${money(18 * 129)}</strong></div>
        </div>
      </section>

      <section class="batch-summary">
        <div class="batch-summary-head">
          <div><span>ACTIVE BATCH · ${esc(state.rider.batchCode)}</span><strong>${offline ? 'Offline route' : 'Route in progress'}</strong></div>
          <span class="status-pill ${allDone ? 'status-success' : 'status-live'}">${allDone ? 'Complete' : 'Live'}</span>
        </div>
        <div class="progress" style="height:3px;border-radius:0;background:var(--paper-2)"><span style="width:${progress}%;background:var(--orange)"></span></div>
        <div class="stop-list">${stopRows}</div>
        <div class="rider-actions">
          <button class="btn btn-dark" ${allDone || state.rider.started ? 'disabled style="opacity:.45;cursor:not-allowed"' : ''} data-rider-action="start-route">${allDone ? 'Batch complete' : state.rider.started ? 'Route started' : 'Start route'}</button>
          <button class="btn btn-ghost" data-rider-action="report-batch">Report batch issue</button>
        </div>
      </section>
    </div>

    <div class="rider-bottom">
      <section class="d-card d-card-pad offline-card">
        <div class="d-card-head"><div><h2>Offline readiness</h2><p>Campus networks are not a straight line.</p></div><span class="status-pill ${offline ? 'status-warn' : 'status-success'}">${offline ? 'Offline' : 'Ready'}</span></div>
        <p style="font-size:9px;line-height:1.6">The manifest, route and signed QR verifier are cached before dispatch. Scans queue locally with a device timestamp. OTP verification needs a signal; the demo lets you test both.</p>
        <div class="offline-toggle"><span>Simulate network loss</span><label class="switch"><input type="checkbox" id="riderOffline" ${offline ? 'checked' : ''} aria-label="Simulate offline mode"><span></span></label></div>
      </section>
      <section class="d-card d-card-pad">
        <div class="d-card-head"><div><h2>Shift brief</h2><p>What the rider is actually accountable for.</p></div><span class="status-pill status-success">4.9 ★</span></div>
        <div class="brief-list">
          <div class="brief-row">${icon('check')}<p><strong>Sealed bags only.</strong> If a seal is broken, reject it at the kitchen and flag the order.</p></div>
          <div class="brief-row">${icon('check')}<p><strong>Do not leave a meal unattended.</strong> Wait 20 minutes at the point, then log a failed handover with a reason.</p></div>
          <div class="brief-row">${icon('check')}<p><strong>QR or OTP. One meal.</strong> Never mark delivered on behalf of a student.</p></div>
          <div class="brief-row">${icon('check')}<p><strong>Call dispatch, not the group chat.</strong> The exception is recorded against the batch.</p></div>
        </div>
      </section>
    </div>
  </div>`;
}

function openHandoverModal(index: number): void {
  const stop = state.rider.stops[index];
  if (!stop) return;
  if (stop.status === 'done') { toast('This stop is already complete.', 'info'); return; }
  const orderCode = ['8421', '8414', '8409'][index] || '8400';
  let qrVerified = false;
  openModal(`
    <div class="modal-head">
      <div><h3>Hand over at ${esc(stop.label)}.</h3><p>Order #CMK-${orderCode} · ${stop.meals} meals in this drop.</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <div class="scan-demo" id="scanPanel">
        ${icon('qr')}
        <strong>Scan student QR</strong>
        <span>Signed pass · single use · valid in the 10:25–10:50 PM window</span>
        <button class="mini-btn" id="simulateScan" type="button">Simulate QR scan</button>
      </div>
      <p class="d-label" style="text-align:center;margin-top:15px">Or enter the 6-digit OTP</p>
      <div class="otp-box" id="otpBox">
        ${Array.from({ length: 6 }, (_, i) => `<input class="otp-digit" inputmode="numeric" maxlength="1" aria-label="OTP digit ${i + 1}" />`).join('')}
      </div>
      <p class="otp-hint">Demo OTP for this stop: <b>${esc(stop.otp)}</b></p>
      <div class="modal-note">${icon('info')} ${state.rider.offline ? 'Offline demo: a successful handover will be queued and shown as synced when you reconnect.' : 'Scan verifies the signed QR. OTP is hashed and attempt-limited in production.'}</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Cancel</button>
      <button class="btn btn-dark" id="verifyHandover">Verify &amp; complete</button>
    </div>
  `);
  const scanPanel = $('#scanPanel');
  $('#simulateScan')?.addEventListener('click', () => {
    qrVerified = true;
    if (scanPanel) {
      scanPanel.classList.add('verified');
      scanPanel.innerHTML = `${icon('check')}<strong>QR verified</strong><span>Signed pass accepted for order #CMK-${orderCode}. Ready to confirm.</span>`;
    }
  });
  const digits = $$<HTMLInputElement>('.otp-digit');
  digits.forEach((input, i) => {
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 1);
      if (input.value && i < digits.length - 1) digits[i + 1].focus();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Backspace' && !input.value && i > 0) digits[i - 1].focus();
    });
    input.addEventListener('paste', (event) => {
      event.preventDefault();
      const text = (event.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
      [...text].forEach((digit, pos) => { if (digits[pos]) digits[pos].value = digit; });
      if (text.length === 6) digits[5].focus();
    });
  });
  $('#verifyHandover')?.addEventListener('click', () => {
    const entered = digits.map((input) => input.value).join('');
    if (!qrVerified && entered !== stop.otp) {
      toast('That OTP does not match. Use the demo OTP shown above or scan the QR.', 'error');
      return;
    }
    stop.status = 'done';
    saveState();
    normalizeRiderStops();
    closeModal();
    renderRider();
    if (state.rider.offline) toast('Handover saved offline. It will sync when the network returns.', 'info');
    else toast(`${stop.label} handover complete. ${stop.meals} meals closed.`);
  });
}

function openIssueModal(index: number): void {
  const stop = state.rider.stops[index];
  if (!stop) return;
  openModal(`
    <div class="modal-head">
      <div><h3>Report a failed handover.</h3><p>${esc(stop.label)} · ${stop.meals} meals. Ops is notified immediately.</p></div>
      <button class="modal-close" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <p class="d-label">Reason</p>
      <div class="reason-list">
        <label><input type="radio" name="handoverIssue" value="Student absent" checked /> Student not present after 20-minute wait</label>
        <label><input type="radio" name="handoverIssue" value="Wrong pickup point" /> Student at wrong pickup point</label>
        <label><input type="radio" name="handoverIssue" value="Damaged bag" /> Bag or seal damaged</label>
        <label><input type="radio" name="handoverIssue" value="Network issue" /> Cannot verify QR / OTP</label>
        <label><input type="radio" name="handoverIssue" value="Other" /> Other operational issue</label>
      </div>
      <div class="modal-note">${icon('info')} The meal stays sealed. If it is safe and within the window, dispatch can reroute. Otherwise it is returned and handled by policy — never re-served.</div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-close>Keep waiting</button>
      <button class="btn btn-dark" id="issueConfirm">Log failed handover</button>
    </div>
  `);
  $('#issueConfirm')?.addEventListener('click', () => {
    const reason = $<HTMLInputElement>('input[name="handoverIssue"]:checked')?.value || 'Other';
    stop.status = 'exception';
    stop.failureReason = reason;
    saveState();
    normalizeRiderStops();
    closeModal();
    renderRider();
    toast(`Exception logged: ${reason}. Dispatch has the batch context.`, 'info');
  });
}

function handleRiderAction(action: string, button?: HTMLElement) {
  if (action === 'toggle-offline') {
    state.rider.offline = !state.rider.offline;
    saveState();
    renderRider();
    toast(state.rider.offline ? 'Network loss simulated. QR verification is cached; events will queue.' : 'Back online. Any queued handovers would sync now.', 'info');
  } else if (action === 'start-route') {
    state.rider.started = true;
    saveState();
    renderRider();
    toast('Route started. First stop: Ganga Block A.');
  } else if (action === 'call-dispatch') {
    toast('Dispatch line opened. Demo only.', 'info');
  } else if (action === 'report-batch') {
    toast('Batch issue reported to dispatch. Use the stop-level action for a specific failed handover.', 'info');
  }
}

/* ------------------------- admin ------------------------- */
const DEMAND_30 = [42, 48, 45, 51, 58, 62, 61, 68, 72, 66, 75, 78, 74, 82, 88, 84, 91, 96, 94, 102, 108, 111, 106, 118, 124, 121, 130, 136, 142, 146];

function demandChartMarkup(range: number): string {
  const data = DEMAND_30.slice(-range);
  const width = 720;
  const height = 210;
  const pad = { l: 38, r: 8, t: 15, b: 27 };
  const maxY = 160;
  const target = 100;
  const usableW = width - pad.l - pad.r;
  const usableH = height - pad.t - pad.b;
  const barStep = usableW / data.length;
  const barW = Math.max(5, barStep * 0.58);
  const Y = (value: number): number => pad.t + usableH - (value / maxY) * usableH;
  const targetY = Y(target);
  let grid = '';
  [0, 50, 100, 150].forEach((v) => {
    const y = Y(v);
    grid += `<line class="chart-grid-line" x1="${pad.l}" y1="${y}" x2="${width - pad.r}" y2="${y}"></line><text class="demand-axis" x="${pad.l - 7}" y="${y + 2}" text-anchor="end">${v}</text>`;
  });
  const bars = data.map((value, i) => {
    const x = pad.l + i * barStep + (barStep - barW) / 2;
    const y = Y(value);
    const h = Y(0) - y;
    const isLast = i === data.length - 1;
    const labelEvery = range > 14 ? 5 : 2;
    const xLabel = i % labelEvery === 0 || isLast ? `<text class="demand-axis" x="${x + barW / 2}" y="${height - 9}" text-anchor="middle">${isLast ? 'Tonight' : `D-${data.length - 1 - i}`}</text>` : '';
    return `<rect class="demand-bar ${isLast ? 'target' : ''}" x="${x}" y="${y}" width="${barW}" height="${Math.max(2, h)}" rx="1.5"><title>${value} confirmed meals</title></rect>${xLabel}`;
  }).join('');
  const targetLabel = `<text class="demand-axis" x="${width - pad.r}" y="${targetY - 5}" text-anchor="end" fill="#17150f">100 target</text><line class="demand-line" x1="${pad.l}" y1="${targetY}" x2="${width - pad.r}" y2="${targetY}"></line>`;
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="Confirmed meals for the last ${range} nights">${grid}${targetLabel}${bars}</svg>`;
}

function renderAdmin() {
  const canvas = $('#dashboardCanvas');
  if (!canvas) return;
  const modeBar = `<div class="smcp-mode-bar">
    <button class="smcp-mode-btn ${adminMode === 'ops' ? 'active' : ''}" data-admin-mode="ops">Operations Room</button>
    <button class="smcp-mode-btn ${adminMode === 'mcp' ? 'active' : ''}" data-admin-mode="mcp">Swiggy MCP Centre</button>
  </div>`;
  if (adminMode === 'mcp') {
    canvas.innerHTML = `<div class="dash-page">${modeBar}${renderSwiggyMcpCentre()}</div>`;
    return;
  }
  normalizeRiderStops();
  const points = [
    { label: 'Ganga Block A', meals: 38, batch: 'B-204', contribution: '₹38.20', status: 'Healthy' },
    { label: 'Yamuna Gate', meals: 31, batch: 'B-205', contribution: '₹37.40', status: 'Healthy' },
    { label: 'Saraswati', meals: 27, batch: 'B-206', contribution: '₹36.90', status: 'Healthy' },
    { label: 'Tagore Court', meals: 21, batch: 'B-207', contribution: '₹35.10', status: 'Healthy' },
    { label: 'North Gate', meals: 12, batch: 'B-208', contribution: '₹21.40', status: 'Thin' },
    { label: 'Day scholars', meals: 17, batch: 'B-208', contribution: '₹33.80', status: 'Healthy' }
  ];
  const pointRows = points.map((point) => `<tr>
    <td><div class="campus-name"><span class="campus-dot" style="background:${point.status === 'Thin' ? 'var(--amber)' : 'var(--orange)'}"></span>${point.label}</div></td>
    <td>${point.meals}</td><td>${point.batch}</td><td>${point.contribution}</td>
    <td><span class="status-pill ${point.status === 'Thin' ? 'status-warn' : 'status-success'}">${point.status}</span></td>
  </tr>`).join('');
  const tabs = [7, 14, 30].map((range) => `<button class="${state.adminRange === range ? 'active' : ''}" data-admin-range="${range}">${range}N</button>`).join('');
  const awaiting = 146 - state.kitchen.verified;

  canvas.innerHTML = `<div class="dash-page">
    ${modeBar}
    ${dashboardHeading({
      kicker: 'Campus control room · kitchen 01',
      title: 'The whole night,<br><em>in one room.</em>',
      sub: 'Demand, dispatch, collection, exceptions and contribution per meal. No vanity downloads in the operating view.',
      actions: `<button class="mini-btn" data-admin-action="export">${icon('download')} Export night</button>`,
      profileHtml: `<div class="profile-chip"><span class="avatar">N</span><div><strong>Naina S.</strong><span>Campus operator · admin</span></div></div>`
    })}

    <div class="admin-kpis">
      <div class="admin-kpi"><span class="d-label">Confirmed tonight</span><strong>146</strong><small><b>+12%</b> vs trailing 7-night avg</small></div>
      <div class="admin-kpi"><span class="d-label">Gross meal value</span><strong>₹18,834</strong><small>146 × ₹129</small></div>
      <div class="admin-kpi"><span class="d-label">Contribution</span><strong>₹5,376</strong><small>₹36.82 / meal</small></div>
      <div class="admin-kpi"><span class="d-label">Avg batch</span><strong>24.3</strong><small>6 runs · 3 riders</small></div>
      <div class="admin-kpi"><span class="d-label">Food waste</span><strong>2.1%</strong><small><b>+0.3pp</b> vs last night</small></div>
    </div>

    <div class="admin-grid">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head">
            <div><h2>Confirmed demand</h2><p>Paid, locked subscriptions per operating night.</p></div>
            <div class="range-toggle">${tabs}</div>
          </div>
          <div class="demand-chart">${demandChartMarkup(state.adminRange)}</div>
          <div class="admin-footer-note"><span><strong>Target:</strong> 100+ confirmed meals/night</span><span><strong>Current:</strong> 146 · 14-night streak above target</span></div>
        </div>
      </section>

      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Exception queue</h2><p>What needs a decision before close.</p></div><span class="status-pill status-warn">3 open</span></div>
          <div class="alert-list">
            <div class="alert-row warn"><span class="alert-mark">${icon('route')}</span><div><strong>North Gate density is 12 meals</strong><p>Below the 15-meal route threshold. Merge with Day Scholar run or shift the point.</p></div><span>NOW</span></div>
            <div class="alert-row warn"><span class="alert-mark">${icon('scan')}</span><div><strong>${awaiting} bags still unscanned</strong><p>Kitchen is behind the final dispatch manifest. Hold the last run until scanned.</p></div><span>2M</span></div>
            <div class="alert-row good"><span class="alert-mark">${icon('wallet')}</span><div><strong>Payment reconciliation clear</strong><p>0 unmatched gateway webhooks. Wallet ledger balances to the paise.</p></div><span>4M</span></div>
            <div class="alert-row good"><span class="alert-mark">${icon('check')}</span><div><strong>4-week retention at 58%</strong><p>Above the 55% pilot gate. Cohort is not discount-driven.</p></div><span>1H</span></div>
          </div>
          <div style="display:flex;gap:5px;margin-top:11px">
            <button class="mini-btn" data-admin-action="merge-route">Merge North Gate</button>
            <button class="mini-btn" data-admin-action="review-scan">Hold last run</button>
          </div>
        </div>
      </section>
    </div>

    <div class="admin-grid-2">
      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Density by pickup point</h2><p>Contribution after route allocation, tonight.</p></div><span class="status-pill status-success">5 of 6 healthy</span></div>
          <div class="table-scroll">
            <table class="campus-table">
              <thead><tr><th>Pickup point</th><th>Meals</th><th>Batch</th><th>Contribution</th><th>Status</th></tr></thead>
              <tbody>${pointRows}</tbody>
            </table>
          </div>
          <div class="admin-footer-note"><span>One thin point can make the whole route look unprofitable.</span><span>Data simulated</span></div>
        </div>
      </section>

      <section class="d-card">
        <div class="d-card-pad">
          <div class="d-card-head"><div><h2>Retention &amp; access</h2><p>Weekly paid cohort and who can change what.</p></div><button class="d-link" data-admin-action="manage-users">Manage ${icon('arrow')}</button></div>
          <div class="cohort-row"><span>W1</span><div class="cohort-bars">${Array.from({ length: 10 }, (_, i) => `<i style="width:10%;opacity:${1 - i * 0.06}"></i>`).join('')}</div><b>100%</b></div>
          <div class="cohort-row"><span>W2</span><div class="cohort-bars">${Array.from({ length: 7 }, (_, i) => `<i style="width:14.1%;opacity:${0.9 - i * 0.05}"></i>`).join('')}</div><b>71%</b></div>
          <div class="cohort-row"><span>W3</span><div class="cohort-bars">${Array.from({ length: 6 }, (_, i) => `<i style="width:16.5%;opacity:${0.82 - i * 0.05}"></i>`).join('')}</div><b>62%</b></div>
          <div class="cohort-row"><span>W4</span><div class="cohort-bars">${Array.from({ length: 6 }, (_, i) => `<i style="width:15.8%;opacity:${0.75 - i * 0.04}"></i>`).join('')}</div><b>58%</b></div>
          <div class="role-management" style="margin-top:14px">
            <div class="role-row"><div><span class="role-dot" style="background:var(--orange)"></span><span>Students</span></div><b>486 active</b></div>
            <div class="role-row"><div><span class="role-dot" style="background:var(--green)"></span><span>Kitchen staff</span></div><b>5 · 1 kitchen</b></div>
            <div class="role-row"><div><span class="role-dot" style="background:var(--amber)"></span><span>Riders</span></div><b>6 · 4 active</b></div>
            <div class="role-row"><div><span class="role-dot" style="background:#6d5a8b"></span><span>Admins</span></div><b>2 · TOTP 2FA</b></div>
          </div>
        </div>
      </section>
    </div>

    <div class="support-strip" style="margin-top:10px">
      <p><strong>Tonight's read:</strong> demand is healthy, but North Gate is diluting the last mile. The next action is operational, not a discount campaign.</p>
      <button class="mini-btn" data-admin-action="merge-route">Review route merge</button>
    </div>
  </div>`;
}

/* ------------------------- global change handlers ------------------------- */
function handleGlobalChange(event: Event): void {
  if (!(event.target instanceof HTMLElement)) return;
  if (event.target.id === 'pickupSelect') {
    state.pickup = (event.target as HTMLSelectElement).value;
    saveState();
    toast('Pickup point updated for the next unlocked meal.');
  }
  if (event.target.id === 'riderOffline') {
    state.rider.offline = (event.target as HTMLInputElement).checked;
    saveState();
    renderRider();
    toast(state.rider.offline ? 'Offline mode on. QR checks are cached; events will queue.' : 'Online again. Queued events would sync now.', 'info');
  }
}

/* ------------------------- boot ------------------------- */
function bootApp(): void {
  document.addEventListener('change', handleGlobalChange);
  window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '');
    if (hash && (VIEW_META[hash] || hash === 'dashboard')) {
      showView(hash === 'dashboard' ? dashboardRole : hash, { updateHash: false });
    }
  });
  initApp();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApp);
} else {
  bootApp();
}
