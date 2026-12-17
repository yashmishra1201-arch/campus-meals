import { animate } from 'motion';
import { withButtonLoading } from './ui/view-states.js';
import { prefersReducedMotion } from './visual/gpu-fallback.js';

type PortalRole = 'student' | 'rider' | 'restaurant' | 'admin';

interface DemoAccount {
  role: PortalRole;
  label: string;
  identifier: string;
  password: string;
  description: string;
}

const ROLE_CONFIG: Record<
  PortalRole,
  {
    badge: string;
    visualHeadline: string;
    visualDesc: string;
    formTitle: string;
    formSubtitle: string;
    placeholder: string;
    image: string;
  }
> = {
  student: {
    badge: 'Student Portal',
    visualHeadline: 'Your daily meals, sorted.',
    visualDesc: 'Subscribe to 3-day, 6-day, or monthly plans, skip before 8:00 PM, and collect hot meals at your hostel gate.',
    formTitle: 'Student Portal Sign In',
    formSubtitle: 'Access your meal calendar, 8 PM cutoff controls, and pickup QR pass.',
    placeholder: 'aarav.m@campus.edu or student',
    image: '/assets/hero-meal.jpg',
  },
  rider: {
    badge: 'Rider Batch App',
    visualHeadline: 'Every campus delivery, connected.',
    visualDesc: 'Pick up consolidated batches from partner kitchens and validate student QR passes at hostel gates.',
    formTitle: 'Rider Portal Sign In',
    formSubtitle: 'View assigned campus routes, pickup points, and QR handover scanner.',
    placeholder: 'imran.rider@campusmeals.in or rider',
    image: '/assets/meal-roll.jpg',
  },
  restaurant: {
    badge: 'Kitchen Operations',
    visualHeadline: 'Your kitchen. Smarter batches.',
    visualDesc: 'Receive locked prep manifests at 8:01 PM, pack by hostel pickup point, and hand over to assigned riders.',
    formTitle: 'Restaurant Kitchen Sign In',
    formSubtitle: 'Manage meal-wise preparation, pickup packing lists, and batch dispatch.',
    placeholder: 'lakshmi@kitchen01.in or restaurant',
    image: '/assets/kitchen-batch.jpg',
  },
  admin: {
    badge: 'Campus Operations',
    visualHeadline: 'Your campus operations, in control.',
    visualDesc: 'Monitor subscriptions, pickup points, meal slot cutoffs, and Swiggy MCP restaurant discovery.',
    formTitle: 'Operations Admin Sign In',
    formSubtitle: 'Manage campus pickup gates, meal slots, and Swiggy MCP onboarding.',
    placeholder: 'naina.ops@campusmeals.in or admin',
    image: '/assets/meal-paneer.jpg',
  },
};

function detectRoleFromPath(): PortalRole {
  const path = window.location.pathname.toLowerCase();
  if (path.includes('/login/rider')) return 'rider';
  if (path.includes('/login/restaurant')) return 'restaurant';
  if (path.includes('/login/admin')) return 'admin';
  return 'student';
}

let selectedRole: PortalRole = detectRoleFromPath();
let demoAccounts: DemoAccount[] = [];

const titleEl = document.getElementById('loginTitle');
const subEl = document.getElementById('loginSubtitle');
const badgeEl = document.getElementById('roleVisualBadge');
const vHeadEl = document.getElementById('roleVisualHeadline');
const vDescEl = document.getElementById('roleVisualDesc');
const heroImgEl = document.getElementById('loginHeroImg') as HTMLImageElement | null;
const idInput = document.getElementById('loginIdentifier') as HTMLInputElement | null;
const passInput = document.getElementById('loginPassword') as HTMLInputElement | null;
const togglePassBtn = document.getElementById('toggleLoginPass') as HTMLButtonElement | null;
const errBox = document.getElementById('loginError') as HTMLElement | null;
const submitBtn = document.getElementById('loginSubmitBtn') as HTMLButtonElement | null;
const demoSection = document.getElementById('demoAccessSection') as HTMLElement | null;
const demoGrid = document.getElementById('demoButtonsGrid') as HTMLElement | null;
const quickDemoBtn = document.getElementById('quickDemoBtn') as HTMLButtonElement | null;

function syncRoleUi(animateTransition = false): void {
  const cfg = ROLE_CONFIG[selectedRole];
  document.querySelectorAll<HTMLElement>('[data-login-role]').forEach((btn) => {
    const active = btn.dataset.loginRole === selectedRole;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (titleEl) titleEl.textContent = cfg.formTitle;
  if (subEl) subEl.textContent = cfg.formSubtitle;
  if (badgeEl) badgeEl.textContent = cfg.badge;
  if (vHeadEl) vHeadEl.textContent = cfg.visualHeadline;
  if (vDescEl) vDescEl.textContent = cfg.visualDesc;
  if (idInput) idInput.placeholder = cfg.placeholder;
  if (heroImgEl && heroImgEl.getAttribute('src') !== cfg.image) {
    heroImgEl.src = cfg.image;
  }
  if (animateTransition && !prefersReducedMotion() && titleEl) {
    animate(titleEl, { opacity: [0.3, 1], y: [6, 0] }, { duration: 0.25 });
  }
}

togglePassBtn?.addEventListener('click', () => {
  if (!passInput || !togglePassBtn) return;
  const isPass = passInput.type === 'password';
  passInput.type = isPass ? 'text' : 'password';
  togglePassBtn.textContent = isPass ? 'Hide' : 'Show';
  togglePassBtn.setAttribute('aria-label', isPass ? 'Hide password' : 'Show password');
  togglePassBtn.setAttribute('aria-pressed', isPass ? 'true' : 'false');
});

const roleTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-login-role]'));
roleTabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    const role = btn.dataset.loginRole as PortalRole;
    if (!role) return;
    selectedRole = role;
    window.history.replaceState(null, '', `/login/${role}`);
    syncRoleUi(true);
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx = e.key === 'ArrowRight' ? (idx + 1) % roleTabs.length : (idx - 1 + roleTabs.length) % roleTabs.length;
    const nextBtn = roleTabs[nextIdx];
    nextBtn?.focus();
    nextBtn?.click();
  });
});

async function submitLogin(): Promise<void> {
  if (errBox) errBox.hidden = true;
  const identifier = idInput?.value.trim() || '';
  const password = passInput?.value || '';
  if (!identifier || !password) {
    if (errBox) {
      errBox.textContent = 'Enter both your email/username and password.';
      errBox.hidden = false;
    }
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
  }

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, expectedRole: selectedRole }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; user?: { role: PortalRole } };
    if (!res.ok || !data.user) {
      if (errBox) {
        errBox.textContent = data.error || 'Authentication failed.';
        errBox.hidden = false;
      }
      return;
    }
    window.location.href = `/${data.user.role}`;
  } catch {
    if (errBox) {
      errBox.textContent = 'Unable to reach authentication server.';
      errBox.hidden = false;
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  }
}

document.getElementById('portalLoginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  await submitLogin();
});

async function loadDemoAccounts(): Promise<void> {
  try {
    const res = await fetch('/api/auth/demo-accounts');
    if (!res.ok) return;
    const data = (await res.json()) as { enabled?: boolean; accounts?: DemoAccount[] };
    if (!data.enabled || !Array.isArray(data.accounts) || data.accounts.length === 0) return;

    demoAccounts = data.accounts;
    if (demoSection) demoSection.hidden = false;
    if (demoGrid) {
      demoGrid.innerHTML = demoAccounts
        .map(
          (acc) => `<button type="button" class="cm-demo-btn" data-demo-role="${acc.role}">
            <strong>${acc.role === 'admin' ? 'Operations Admin' : acc.role[0].toUpperCase() + acc.role.slice(1)}</strong>
            <small>Use ${acc.role === 'admin' ? 'Admin' : acc.role[0].toUpperCase() + acc.role.slice(1)} Demo</small>
          </button>`
        )
        .join('');
    }
  } catch {
    // Demo section remains hidden if unavailable
  }
}

demoGrid?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest('[data-demo-role]') as HTMLElement | null;
  if (!btn?.dataset.demoRole) return;
  const acc = demoAccounts.find((a) => a.role === btn.dataset.demoRole);
  if (!acc) return;
  selectedRole = acc.role;
  window.history.replaceState(null, '', `/login/${acc.role}`);
  syncRoleUi(true);
  if (idInput) idInput.value = acc.identifier;
  if (passInput) passInput.value = acc.password;
  if (quickDemoBtn) quickDemoBtn.hidden = false;
});

quickDemoBtn?.addEventListener('click', async () => {
  await withButtonLoading(quickDemoBtn, 'Signing in…', () => submitLogin());
});

syncRoleUi(false);
void loadDemoAccounts();
