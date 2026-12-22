import './public-home.css';
import { escHtml, setAriaExpanded, vegBadge } from './ui/a11y.js';
import { mountIcons } from './ui/icons.js';
import { renderEmptyState, renderErrorState } from './ui/view-states.js';
import { mountHeroGradient } from './visual/gradient-background.js';
import { initSpringChoreography } from './visual/motion-system.js';

interface PublicMenuItem {
  id: string;
  name: string;
  description: string;
  isVeg: boolean;
  priceInr: number;
  restaurantName: string;
  imageUrl?: string;
}

interface PublicMenuResponse {
  source?: 'postgres' | 'json';
  fetchedAt?: string;
  menu: PublicMenuItem[];
  pickupPoints: Array<{ id: string; name: string; zone: string; batchCode: string }>;
  plans: Array<{
    id: string;
    name: string;
    meals: number;
    days?: number;
    priceInr: number;
    perMealInr: number;
    badge?: string;
    savingsInr?: number;
  }>;
  pricing?: {
    standardMealInr: number;
    singleNightTrialInr: number;
    monthlyMealRateInr: number;
    addons: { none: number; egg: number; chicken: number };
  };
}

const MENU_CACHE_KEY = 'cm_public_menu_cache_v1';
let cachedData: PublicMenuResponse | null = null;
let activeMenuFilter: 'all' | 'veg' | 'nonveg' = 'all';

function setMenuBadge(label: string, tone: 'live' | 'demo' | 'cached' | 'error'): void {
  const badge = document.getElementById('publicMenuBadge');
  if (!badge) return;
  badge.textContent = label;
  badge.className =
    tone === 'live'
      ? 'cm-pill cm-pill-green'
      : tone === 'demo'
        ? 'cm-pill cm-pill-orange'
        : 'cm-pill cm-pill-muted';
}

function readCachedMenu(): PublicMenuResponse | null {
  if (cachedData) return cachedData;
  try {
    const raw = sessionStorage.getItem(MENU_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicMenuResponse;
    if (Array.isArray(parsed?.menu)) return parsed;
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedMenu(data: PublicMenuResponse): void {
  cachedData = data;
  try {
    sessionStorage.setItem(MENU_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

function fallbackDishImage(isVeg: boolean, index: number): string {
  if (!isVeg) return '/assets/meal-roll.jpg';
  return index % 2 === 0 ? '/assets/meal-paneer.jpg' : '/assets/hero-meal.jpg';
}

function initStickyNavAndScrollSpy(): void {
  const header = document.getElementById('publicHeader');
  const navLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('.cm-nav-links a[href^="#"]'));
  const onScroll = () => {
    if (header) header.classList.toggle('scrolled', window.scrollY > 12);
  };
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  if ('IntersectionObserver' in window && navLinks.length > 0) {
    const sections = navLinks
      .map((a) => document.querySelector(a.getAttribute('href') || ''))
      .filter((el): el is HTMLElement => Boolean(el));
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = `#${entry.target.id}`;
            navLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === id));
          }
        }
      },
      { rootMargin: '-35% 0px -55% 0px' }
    );
    sections.forEach((s) => io.observe(s));
  }
}

function initPublicMobileNav(): void {
  const btn = document.getElementById('publicMenuBtn') as HTMLButtonElement | null;
  const nav = document.getElementById('publicMobileNav');
  const header = btn?.closest('.cm-nav');
  if (!btn || !nav) return;

  const setOpen = (open: boolean, restoreFocus = false) => {
    nav.classList.toggle('open', open);
    setAriaExpanded(btn, open);
    btn.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    if (!open && restoreFocus) btn.focus();
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!nav.classList.contains('open'));
  });

  nav.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => setOpen(false));
  });

  document.addEventListener('click', (e) => {
    if (!nav.classList.contains('open')) return;
    const target = e.target as Node | null;
    if (header && target && !header.contains(target)) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      setOpen(false, true);
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 1024 && nav.classList.contains('open')) {
      setOpen(false);
    }
  });
}

function renderMenuGrid(data: PublicMenuResponse): void {
  const liveGrid = document.getElementById('liveCampusMenuGrid');
  if (!liveGrid) return;

  const monthlyRate = data.pricing?.monthlyMealRateInr ?? 139;
  const eggAddon = data.pricing?.addons?.egg ?? 20;
  const chickenAddon = data.pricing?.addons?.chicken ?? 40;

  const filtered = data.menu.filter((m) => {
    if (activeMenuFilter === 'veg') return m.isVeg;
    if (activeMenuFilter === 'nonveg') return !m.isVeg;
    return true;
  });

  if (data.menu.length === 0) {
    liveGrid.innerHTML = renderEmptyState(
      'No dishes published right now',
      'Partner kitchens publish upcoming meals before the 8:00 PM IST cutoff.',
      '<a class="ed-btn ed-btn-primary ed-btn-sm" href="/login/student">Sign In to Student Portal</a>'
    );
    return;
  }

  if (filtered.length === 0) {
    liveGrid.innerHTML = renderEmptyState(
      'No dishes match this filter',
      'Switch to All Published to view all available Campus Meals items.'
    );
    return;
  }

  liveGrid.innerHTML = filtered
    .slice(0, 6)
    .map((m, idx) => {
      const imgSrc = m.imageUrl || fallbackDishImage(m.isVeg, idx);
      return `<article class="cm-photo-card">
        <img src="${escHtml(imgSrc)}" loading="lazy" alt="${escHtml(m.name)} prepared by ${escHtml(m.restaurantName)}" />
        <div class="cm-photo-card-body">
          <div class="cm-visual-row">
            ${vegBadge(m.isVeg)}
            <strong style="font-family:var(--ed-display);font-size:17px">₹${m.priceInr}</strong>
          </div>
          <h3>${escHtml(m.name)}</h3>
          <p>${escHtml(m.description || 'Prepared fresh by an approved Campus Meals partner kitchen.')}</p>
          <div class="ed-dish-foot">
            <span>${escHtml(m.restaurantName)}</span>
            <span>Monthly ₹${monthlyRate} · Egg +₹${eggAddon} · Chicken +₹${chickenAddon}</span>
          </div>
        </div>
      </article>`;
    })
    .join('');
}

function initMenuFilters(): void {
  document.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest('[data-menu-filter]') as HTMLButtonElement | null;
    if (!btn) return;
    const next = btn.dataset.menuFilter as 'all' | 'veg' | 'nonveg';
    if (!next) return;
    activeMenuFilter = next;
    document.querySelectorAll<HTMLButtonElement>('[data-menu-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.menuFilter === activeMenuFilter);
    });
    if (cachedData) renderMenuGrid(cachedData);
  });
}

function renderMenuPreview(preview: HTMLElement, data: PublicMenuResponse, isStaleNotice = false): void {
  const staleHtml = isStaleNotice
    ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;margin-bottom:6px;border-radius:8px;background:#FFF5EB;font-size:11.5px;color:#C84B00">
         <span>Refresh failed — showing last loaded menu.</span>
         <button type="button" id="publicMenuRetryBtn" class="ed-btn ed-btn-outline ed-btn-sm" style="min-height:26px;padding:2px 10px;font-size:11px">Retry</button>
       </div>`
    : '';
  if (data.menu.length === 0) {
    preview.innerHTML = `${staleHtml}<p style="margin:0;color:var(--ed-muted);font-size:13px">No dishes published yet for tonight’s batch. Sign in to view upcoming slots.</p>`;
    return;
  }
  preview.innerHTML =
    staleHtml +
    data.menu
      .slice(0, 3)
      .map(
        (m) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid rgba(40,44,63,0.08)">
          <div style="min-width:0">
            <div style="display:flex;align-items:center;gap:6px">
              ${vegBadge(m.isVeg, false)}
              <strong style="font-size:13px">${escHtml(m.name)}</strong>
            </div>
            <div style="font-size:11.5px;color:var(--ed-muted)">${escHtml(m.restaurantName)}</div>
          </div>
          <strong style="font-size:13px;white-space:nowrap">₹${m.priceInr}</strong>
        </div>`
      )
      .join('');
  const retryBtn = document.getElementById('publicMenuRetryBtn');
  retryBtn?.addEventListener('click', () => {
    setMenuBadge('Retrying…', 'cached');
    void loadPublicHome();
  });
}

async function loadPublicHome(): Promise<void> {
  const preview = document.getElementById('publicMenuPreview');
  const liveGrid = document.getElementById('liveCampusMenuGrid');
  const plansGrid = document.getElementById('publicPlansGrid');
  const ppGrid = document.getElementById('publicPickupGrid');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch('/api/public/menu', { cache: 'no-store', signal: controller.signal });
    if (!res.ok) throw new Error('Menu service unavailable');
    const data = (await res.json()) as PublicMenuResponse;
    writeCachedMenu(data);

    if (data.source === 'postgres') {
      setMenuBadge('Live Menu', 'live');
    } else {
      setMenuBadge('Demo Menu', 'demo');
    }

    const stdMeal = data.pricing?.standardMealInr ?? 149;
    const eggAddon = data.pricing?.addons?.egg ?? 20;
    const chickenAddon = data.pricing?.addons?.chicken ?? 40;

    if (preview) {
      renderMenuPreview(preview, data, false);
    }

    renderMenuGrid(data);

    if (plansGrid && data.plans.length > 0) {
      const monthly = data.plans.find((p) => p.id === 'monthly') || data.plans[data.plans.length - 1];
      const others = data.plans.filter((p) => p.id !== monthly.id).sort((a, b) => b.priceInr - a.priceInr);
      const mDays = monthly.days ? `${monthly.days} days` : '30 days';
      const mSavings =
        monthly.savingsInr && monthly.savingsInr > 0
          ? `Save ₹${monthly.savingsInr} vs standard ₹${stdMeal}/meal rate.`
          : `Standard ₹${stdMeal}/meal · Monthly ₹${monthly.perMealInr}/meal.`;

      plansGrid.innerHTML = `
        <div class="ed-pricing-layout">
          <article class="ed-plan-hero cm-card" style="background:var(--ed-charcoal);color:#fff;border:0">
            <div>
              <span class="cm-pill cm-pill-orange">Best Long-Term Value · ${escHtml(mDays)}</span>
              <h3 style="font-family:var(--ed-display);font-size:28px;margin:14px 0 4px;color:#fff">${escHtml(monthly.name)}</h3>
              <div class="ed-plan-hero-price">₹${monthly.priceInr.toLocaleString('en-IN')}</div>
              <p style="margin:0;color:#FFBE8A;font-weight:600">₹${monthly.perMealInr}/meal · ${monthly.meals} meal credits · Valid ${escHtml(mDays)}</p>
              <p style="margin:14px 0 0;color:#C2C5D0;font-size:14.5px">${escHtml(mSavings)} Includes skip/swap before 8:00 PM IST, plus Egg +₹${eggAddon} and Chicken +₹${chickenAddon} upgrades.</p>
            </div>
            <div style="margin-top:26px">
              <a class="ed-btn ed-btn-primary cm-btn-spring" href="/login/student">Choose ${escHtml(monthly.name)}</a>
            </div>
          </article>
          <div class="ed-plan-stack">
            ${others
              .map((p) => {
                const daysLabel = p.days ? `${p.days} day${p.days === 1 ? '' : 's'}` : 'Flexible';
                return `<div class="ed-plan-row cm-card" style="border-radius:0;border-left:0;border-right:0;box-shadow:none">
                  <div>
                    <h3>${escHtml(p.name)}</h3>
                    <p>${p.meals} meal credit${p.meals === 1 ? '' : 's'} · Valid ${escHtml(daysLabel)} · 8:00 PM IST skip/swap</p>
                  </div>
                  <div>
                    <span class="ed-plan-row-price">₹${p.priceInr.toLocaleString('en-IN')}</span>
                    <span class="ed-plan-row-rate">₹${p.perMealInr}/meal</span>
                  </div>
                  <a class="ed-btn ed-btn-outline ed-btn-sm" href="/login/student">Choose</a>
                </div>`;
              })
              .join('')}
          </div>
        </div>`;
    }

    if (ppGrid) {
      if (data.pickupPoints.length === 0) {
        ppGrid.innerHTML = renderEmptyState(
          'No active pickup gates',
          'Campus Operations will publish active hostel pickup gates before the next batch.'
        );
      } else {
        ppGrid.innerHTML = data.pickupPoints
          .map(
            (pp) => `<article class="ed-gate-tile cm-card">
              <div class="cm-visual-row">
                <strong style="font-family:var(--ed-display);font-size:16px">${escHtml(pp.name)}</strong>
                <span class="cm-pill cm-pill-muted">${escHtml(pp.batchCode)}</span>
              </div>
              <p style="margin:0;color:var(--ed-muted);font-size:13.5px">${escHtml(pp.zone)} · Designated batch handover gate</p>
            </article>`
          )
          .join('');
      }
    }
  } catch {
    const prior = readCachedMenu();
    if (prior) {
      setMenuBadge('Cached Menu', 'cached');
      if (preview) renderMenuPreview(preview, prior, true);
      renderMenuGrid(prior);
      return;
    }

    setMenuBadge('Unavailable', 'error');
    const friendlyMsg = 'Unable to load the live menu right now. Please try again.';
    if (preview) {
      renderErrorState(preview, friendlyMsg, () => {
        setMenuBadge('Retrying…', 'cached');
        preview.innerHTML = `<p style="margin:0;color:var(--ed-muted);font-size:13px">Refreshing published Campus Meals menu…</p>`;
        void loadPublicHome();
      });
    }
    if (liveGrid) {
      renderErrorState(liveGrid, friendlyMsg, () => void loadPublicHome());
    }
    if (ppGrid) {
      renderErrorState(ppGrid, 'Unable to load pickup gates right now.', () => void loadPublicHome());
    }
  } finally {
    window.clearTimeout(timer);
  }
}

mountIcons(document);
initStickyNavAndScrollSpy();
initPublicMobileNav();
initMenuFilters();
void loadPublicHome();
initSpringChoreography();

const heroCanvas = document.getElementById('heroGpuCanvas') as HTMLCanvasElement | null;
const heroSection = document.getElementById('heroSection');
if (heroCanvas && heroSection) {
  void mountHeroGradient(heroCanvas, heroSection);
}

export {};
