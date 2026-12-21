import { escHtml, setAriaExpanded, vegBadge } from './ui/a11y.js';
import { renderEmptyState, renderErrorState } from './ui/view-states.js';
import { mountHeroGradient } from './visual/gradient-background.js';
import { initSpringChoreography } from './visual/motion-system.js';

interface PublicMenuResponse {
  menu: Array<{
    id: string;
    name: string;
    description: string;
    isVeg: boolean;
    priceInr: number;
    restaurantName: string;
  }>;
  pickupPoints: Array<{ id: string; name: string; zone: string; batchCode: string }>;
  plans: Array<{ id: string; name: string; meals: number; priceInr: number; perMealInr: number }>;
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
    if (window.innerWidth > 960 && nav.classList.contains('open')) {
      setOpen(false);
    }
  });
}

async function loadPublicHome(): Promise<void> {
  const preview = document.getElementById('publicMenuPreview');
  const liveGrid = document.getElementById('liveCampusMenuGrid');
  const plansGrid = document.getElementById('publicPlansGrid');
  const ppGrid = document.getElementById('publicPickupGrid');

  try {
    const res = await fetch('/api/public/menu', { cache: 'no-store' });
    if (!res.ok) throw new Error(`Menu service returned HTTP ${res.status}`);
    const data = (await res.json()) as PublicMenuResponse;

    if (preview) {
      if (data.menu.length === 0) {
        preview.innerHTML = `<p style="margin:0;color:var(--cm-muted);font-size:13px">No dishes published yet for tonight’s batch. Sign in to view upcoming slots.</p>`;
      } else {
        preview.innerHTML = data.menu
          .slice(0, 3)
          .map(
            (m) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #E9E9EB">
              <div style="min-width:0">
                <div style="display:flex;align-items:center;gap:6px">
                  ${vegBadge(m.isVeg, false)}
                  <strong style="font-size:13px">${escHtml(m.name)}</strong>
                </div>
                <div style="font-size:11.5px;color:var(--cm-muted)">${escHtml(m.restaurantName)}</div>
              </div>
              <strong style="font-size:13px;white-space:nowrap">₹${m.priceInr}</strong>
            </div>`
          )
          .join('');
      }
    }

    if (liveGrid) {
      if (data.menu.length > 0) {
        liveGrid.hidden = false;
        liveGrid.innerHTML = data.menu
          .slice(0, 6)
          .map(
            (m) => `<article class="cm-card">
              <div class="cm-visual-row">
                ${vegBadge(m.isVeg)}
                <strong>₹${m.priceInr}</strong>
              </div>
              <h3 style="margin:10px 0 6px">${escHtml(m.name)}</h3>
              <p style="margin:0 0 8px;color:var(--cm-muted);font-size:13.5px">${escHtml(m.description || 'Prepared fresh by Campus Partner kitchen.')}</p>
              <small style="color:var(--cm-muted)">${escHtml(m.restaurantName)}</small>
            </article>`
          )
          .join('');
      } else {
        liveGrid.hidden = true;
      }
    }

    if (plansGrid && data.plans.length) {
      plansGrid.innerHTML = data.plans
        .map(
          (p) => `<article class="cm-card">
            <span class="cm-pill cm-pill-orange">${p.meals} Meals</span>
            <h3 style="margin-top:10px">${escHtml(p.name)}</h3>
            <p style="font-size:22px;font-weight:800;color:#282C3F;margin:8px 0">₹${p.priceInr} <small style="font-size:13px;font-weight:500;color:var(--cm-muted)">(₹${p.perMealInr}/meal)</small></p>
            <p style="margin-bottom:16px">Includes 8 PM skip/swap flexibility and QR-verified campus pickup.</p>
            <a class="cm-btn cm-btn-primary cm-btn-sm" href="/login/student">Choose Plan</a>
          </article>`
        )
        .join('');
    }

    if (ppGrid) {
      if (data.pickupPoints.length === 0) {
        ppGrid.innerHTML = renderEmptyState('No active pickup gates', 'Campus Operations will publish active hostel pickup gates before the next batch.');
      } else {
        ppGrid.innerHTML = data.pickupPoints
          .map(
            (pp) => `<article class="cm-card">
              <div class="cm-visual-row">
                <strong>${escHtml(pp.name)}</strong>
                <span class="cm-pill cm-pill-muted">${escHtml(pp.batchCode)}</span>
              </div>
              <p style="margin-top:6px">${escHtml(pp.zone)}</p>
            </article>`
          )
          .join('');
      }
    }
  } catch (err) {
    const msg = (err as Error).message || 'Live menu service is temporarily unavailable.';
    if (preview) {
      renderErrorState(preview, `Live menu preview is temporarily unavailable (${msg}).`, () => {
        preview.innerHTML = `<p style="margin:0;color:var(--cm-muted);font-size:13px">Refreshing live Campus Meals menu…</p>`;
        void loadPublicHome();
      });
    }
    if (ppGrid && !ppGrid.innerHTML.trim()) {
      renderErrorState(ppGrid, 'Unable to load pickup gates right now.', () => void loadPublicHome());
    }
  }
}

initPublicMobileNav();
void loadPublicHome();
initSpringChoreography();

const heroCanvas = document.getElementById('heroGpuCanvas') as HTMLCanvasElement | null;
const heroSection = document.getElementById('heroSection');
if (heroCanvas && heroSection) {
  void mountHeroGradient(heroCanvas, heroSection);
}

export {};
