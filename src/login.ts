import { animate, stagger } from 'motion';
import { withButtonLoading } from './ui/view-states.js';
import { prefersReducedMotion } from './visual/gpu-fallback.js';

type PortalRole = 'student' | 'restaurant' | 'rider' | 'admin';
type AuthMode = 'login' | 'register' | 'recover';

interface DemoAccount {
  id: string;
  role: PortalRole;
  name: string;
  username: string;
  label: string;
  identifier: string;
  password: string;
  campusZone?: string;
  description: string;
}

const ROLE_CONFIG: Record<
  PortalRole,
  {
    badge: string;
    loginTitle: string;
    loginSubtitle: string;
    registerTitle: string;
    registerSubtitle: string;
    recoverTitle: string;
    recoverSubtitle: string;
    placeholder: string;
    zoneLabel: string;
    zonePlaceholder: string;
    canRegister: boolean;
  }
> = {
  student: {
    badge: 'Student Portal',
    loginTitle: 'Student Portal Sign In',
    loginSubtitle: 'Access your meal calendar, 8 PM cutoff controls, and pickup QR pass.',
    registerTitle: 'Create Student Account',
    registerSubtitle: 'Join Campus Meals to explore daily menus, subscribe, and pick up at your hostel gate.',
    recoverTitle: 'Reset Student Password',
    recoverSubtitle: 'Enter your campus email or username to recover access to your Student Portal.',
    placeholder: 'aarav.m@campus.edu or student',
    zoneLabel: 'Hostel / Pickup Gate',
    zonePlaceholder: 'Ganga Block A',
    canRegister: true,
  },
  restaurant: {
    badge: 'Restaurant Portal',
    loginTitle: 'Restaurant Portal Sign In',
    loginSubtitle: 'Manage restaurant operations, menu availability, and consolidated kitchen manifests.',
    registerTitle: 'Become a Restaurant Partner',
    registerSubtitle: 'Register your kitchen partner account to manage campus menus and batch prep.',
    recoverTitle: 'Reset Restaurant Password',
    recoverSubtitle: 'Enter your kitchen email or username to recover access to your Restaurant Portal.',
    placeholder: 'lakshmi@kitchen01.in or restaurant',
    zoneLabel: 'Kitchen Location / Campus Zone',
    zonePlaceholder: 'Central Partner Kitchen 01',
    canRegister: true,
  },
  rider: {
    badge: 'Rider Portal',
    loginTitle: 'Rider Portal Sign In',
    loginSubtitle: 'View assigned delivery batches, pickup locations, and scan QR meal passes.',
    registerTitle: 'Join as Delivery Partner',
    registerSubtitle: 'Create your rider account to deliver campus batches and verify QR handovers.',
    recoverTitle: 'Reset Rider Password',
    recoverSubtitle: 'Enter your rider email or username to recover access to your Rider Portal.',
    placeholder: 'imran.rider@campusmeals.in or rider',
    zoneLabel: 'Assigned Campus Loop',
    zonePlaceholder: 'North Loop',
    canRegister: true,
  },
  admin: {
    badge: 'Admin & Super Admin',
    loginTitle: 'Admin & Super Admin Sign In',
    loginSubtitle: 'Manage campus operations, pickup gates, Swiggy MCP, and platform-wide controls.',
    registerTitle: 'Admin Portal',
    registerSubtitle: 'Admin accounts are provisioned by Campus Operations.',
    recoverTitle: 'Reset Admin Password',
    recoverSubtitle: 'Enter your admin email or username to recover access.',
    placeholder: 'naina.ops@campusmeals.in or admin',
    zoneLabel: 'Operations Zone',
    zonePlaceholder: 'Campus Control',
    canRegister: false,
  },
};

function detectInitialRoleFromPath(): PortalRole | null {
  const path = window.location.pathname.toLowerCase();
  if (path.includes('/login/student')) return 'student';
  if (path.includes('/login/restaurant')) return 'restaurant';
  if (path.includes('/login/rider')) return 'rider';
  if (path.includes('/login/admin')) return 'admin';
  return null;
}

let selectedRole: PortalRole = detectInitialRoleFromPath() ?? 'student';
let authMode: AuthMode = 'login';
let recoverStage: 'request' | 'reset' = 'request';
let demoModeEnabled = false;
let demoAccounts: DemoAccount[] = [];
let lastFocusedEl: HTMLElement | null = null;

// Mobile navigation
const mobileMenuBtn = document.getElementById('gwMobileMenuBtn') as HTMLButtonElement | null;
const mobileNav = document.getElementById('gwMobileNav') as HTMLElement | null;

mobileMenuBtn?.addEventListener('click', () => {
  if (!mobileNav || !mobileMenuBtn) return;
  const isOpen = mobileNav.classList.toggle('open');
  mobileNav.hidden = !isOpen;
  mobileMenuBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
});

// Entrance animations
if (!prefersReducedMotion()) {
  const cards = document.querySelectorAll('.cm-gw-stagger');
  if (cards.length > 0) {
    animate(cards, { opacity: [0, 1], y: [14, 0] }, { duration: 0.42, delay: stagger(0.07) });
  }
}

// Modal elements
const modalBackdrop = document.getElementById('authModalBackdrop') as HTMLElement | null;
const modalDialog = document.getElementById('authModalDialog') as HTMLElement | null;
const closeModalBtn = document.getElementById('closeAuthModal') as HTMLButtonElement | null;
const roleBadgeEl = document.getElementById('authRoleBadge');
const modalTitleEl = document.getElementById('authModalTitle');
const modalSubEl = document.getElementById('authModalSubtitle');
const errBox = document.getElementById('authFeedbackError') as HTMLElement | null;
const successBox = document.getElementById('authFeedbackSuccess') as HTMLElement | null;

// Forms
const loginForm = document.getElementById('portalLoginForm') as HTMLFormElement | null;
const registerForm = document.getElementById('portalRegisterForm') as HTMLFormElement | null;
const recoverForm = document.getElementById('portalRecoverForm') as HTMLFormElement | null;

// Login fields
const loginIdInput = document.getElementById('loginIdentifier') as HTMLInputElement | null;
const loginPassInput = document.getElementById('loginPassword') as HTMLInputElement | null;
const loginSubmitBtn = document.getElementById('loginSubmitBtn') as HTMLButtonElement | null;
const switchToRegisterWrap = document.getElementById('switchToRegisterWrap') as HTMLElement | null;

// Register fields
const regNameInput = document.getElementById('regName') as HTMLInputElement | null;
const regEmailInput = document.getElementById('regEmail') as HTMLInputElement | null;
const regRestaurantWrap = document.getElementById('regRestaurantWrap') as HTMLElement | null;
const regRestaurantInput = document.getElementById('regRestaurantName') as HTMLInputElement | null;
const regZoneLabel = document.getElementById('regZoneLabel') as HTMLElement | null;
const regZoneInput = document.getElementById('regZone') as HTMLInputElement | null;
const regPassInput = document.getElementById('regPassword') as HTMLInputElement | null;
const registerSubmitBtn = document.getElementById('registerSubmitBtn') as HTMLButtonElement | null;

// Recover fields
const recoverIdInput = document.getElementById('recoverIdentifier') as HTMLInputElement | null;
const recoverResetStep = document.getElementById('recoverResetStep') as HTMLElement | null;
const recoverCodeInput = document.getElementById('recoverCode') as HTMLInputElement | null;
const recoverNewPassInput = document.getElementById('recoverNewPassword') as HTMLInputElement | null;
const recoverSubmitBtn = document.getElementById('recoverSubmitBtn') as HTMLButtonElement | null;

// Demo accounts
const demoSection = document.getElementById('demoAccessSection') as HTMLElement | null;
const demoAccordion = document.getElementById('demoAccordion') as HTMLDetailsElement | null;
const demoSectionTitle = document.getElementById('demoSectionTitle') as HTMLElement | null;
const demoGrid = document.getElementById('demoButtonsGrid') as HTMLElement | null;
const demoOneClickBtn = document.getElementById('demoOneClickBtn') as HTMLButtonElement | null;
const demoOneClickLabel = document.getElementById('demoOneClickLabel') as HTMLElement | null;
const demoOneClickDesc = document.getElementById('demoOneClickDesc') as HTMLElement | null;

const DEMO_ROLE_COPY: Record<PortalRole, { btn: string; desc: string }> = {
  student: {
    btn: 'Explore Student Demo',
    desc: 'Experience meal subscriptions, menus, QR passes and meal history.',
  },
  restaurant: {
    btn: 'Explore Restaurant Demo',
    desc: 'Explore kitchen operations, consolidated manifests, menus and batch management.',
  },
  rider: {
    btn: 'Explore Rider Demo',
    desc: 'Experience delivery batches, route management and QR handovers.',
  },
  admin: {
    btn: 'Explore Admin & Super Admin Demo',
    desc: 'Monitor students, restaurants, riders, batches, analytics and platform-wide Super Admin controls.',
  },
};

function clearFeedback(): void {
  if (errBox) {
    errBox.textContent = '';
    errBox.hidden = true;
  }
  if (successBox) {
    successBox.textContent = '';
    successBox.hidden = true;
  }
}

function showError(message: string): void {
  if (successBox) successBox.hidden = true;
  if (errBox) {
    errBox.textContent = message;
    errBox.hidden = false;
  }
}

function showSuccess(message: string): void {
  if (errBox) errBox.hidden = true;
  if (successBox) {
    successBox.textContent = message;
    successBox.hidden = false;
  }
}

function wirePasswordToggle(btnId: string, inputId: string): void {
  const btn = document.getElementById(btnId) as HTMLButtonElement | null;
  const input = document.getElementById(inputId) as HTMLInputElement | null;
  btn?.addEventListener('click', () => {
    if (!input) return;
    const nextIsText = input.type === 'password';
    input.type = nextIsText ? 'text' : 'password';
    btn.textContent = nextIsText ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', nextIsText ? 'Hide password' : 'Show password');
    btn.setAttribute('aria-pressed', nextIsText ? 'true' : 'false');
  });
}

wirePasswordToggle('toggleLoginPass', 'loginPassword');
wirePasswordToggle('toggleRegPass', 'regPassword');
wirePasswordToggle('toggleRecoverPass', 'recoverNewPassword');

function syncModalUi(): void {
  const cfg = ROLE_CONFIG[selectedRole];
  if (!cfg.canRegister && authMode === 'register') {
    authMode = 'login';
  }

  if (modalDialog) modalDialog.dataset.role = selectedRole;
  if (roleBadgeEl) roleBadgeEl.textContent = cfg.badge;

  document.querySelectorAll<HTMLElement>('[data-login-role]').forEach((tab) => {
    const active = tab.dataset.loginRole === selectedRole;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  if (loginForm) loginForm.hidden = authMode !== 'login';
  if (registerForm) registerForm.hidden = authMode !== 'register';
  if (recoverForm) recoverForm.hidden = authMode !== 'recover';

  if (authMode === 'login') {
    if (modalTitleEl) modalTitleEl.textContent = cfg.loginTitle;
    if (modalSubEl) modalSubEl.textContent = cfg.loginSubtitle;
    if (loginIdInput) loginIdInput.placeholder = cfg.placeholder;
    if (switchToRegisterWrap) switchToRegisterWrap.hidden = !cfg.canRegister;
  } else if (authMode === 'register') {
    if (modalTitleEl) modalTitleEl.textContent = cfg.registerTitle;
    if (modalSubEl) modalSubEl.textContent = cfg.registerSubtitle;
    if (regRestaurantWrap) regRestaurantWrap.hidden = selectedRole !== 'restaurant';
    if (regZoneLabel) regZoneLabel.textContent = cfg.zoneLabel;
    if (regZoneInput) regZoneInput.placeholder = cfg.zonePlaceholder;
  } else {
    if (modalTitleEl) modalTitleEl.textContent = cfg.recoverTitle;
    if (modalSubEl) modalSubEl.textContent = cfg.recoverSubtitle;
    if (recoverIdInput) recoverIdInput.placeholder = cfg.placeholder;
    if (recoverResetStep) recoverResetStep.hidden = recoverStage !== 'reset';
    if (recoverSubmitBtn) {
      recoverSubmitBtn.textContent = recoverStage === 'reset' ? 'Update Password' : 'Send Recovery Code';
    }
  }
  renderDemoAccountsForRole();
}

function openAuthModal(role: PortalRole, mode: AuthMode = 'login'): void {
  selectedRole = role;
  authMode = mode;
  recoverStage = 'request';
  clearFeedback();
  syncModalUi();

  if (window.location.pathname.toLowerCase() !== `/login/${role}`) {
    window.history.replaceState(null, '', `/login/${role}`);
  }

  if (modalBackdrop) {
    lastFocusedEl = document.activeElement as HTMLElement | null;
    modalBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';

    if (!prefersReducedMotion() && modalDialog) {
      animate(modalDialog, { opacity: [0, 1], y: [14, 0], scale: [0.98, 1] }, { duration: 0.2 });
    }

    window.setTimeout(() => {
      if (mode === 'login') loginIdInput?.focus();
      else if (mode === 'register') regNameInput?.focus();
      else recoverIdInput?.focus();
    }, 30);
  }
}

function closeAuthModal(): void {
  if (!modalBackdrop || modalBackdrop.hidden) return;
  modalBackdrop.hidden = true;
  document.body.style.overflow = '';
  clearFeedback();
  if (window.location.pathname.toLowerCase() !== '/login') {
    window.history.replaceState(null, '', '/login');
  }
  lastFocusedEl?.focus();
}

// Portal cards & secondary triggers
document.querySelectorAll<HTMLElement>('[data-open-auth]').forEach((el) => {
  el.addEventListener('click', () => {
    const role = (el.dataset.openAuth as PortalRole) || 'student';
    const mode = (el.dataset.authMode as AuthMode) || 'login';
    openAuthModal(role, mode);
  });
});

// Role switcher inside modal
const roleTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-login-role]'));
roleTabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    const role = btn.dataset.loginRole as PortalRole;
    if (!role) return;
    selectedRole = role;
    recoverStage = 'request';
    clearFeedback();
    window.history.replaceState(null, '', `/login/${role}`);
    syncModalUi();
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

// Mode switchers
document.getElementById('switchToRegisterBtn')?.addEventListener('click', () => {
  authMode = 'register';
  clearFeedback();
  syncModalUi();
  regNameInput?.focus();
});

document.getElementById('switchToLoginFromRegBtn')?.addEventListener('click', () => {
  authMode = 'login';
  clearFeedback();
  syncModalUi();
  loginIdInput?.focus();
});

document.getElementById('openRecoverBtn')?.addEventListener('click', () => {
  authMode = 'recover';
  recoverStage = 'request';
  clearFeedback();
  if (recoverIdInput && loginIdInput?.value.trim()) {
    recoverIdInput.value = loginIdInput.value.trim();
  }
  syncModalUi();
  recoverIdInput?.focus();
});

document.getElementById('switchToLoginFromRecBtn')?.addEventListener('click', () => {
  authMode = 'login';
  recoverStage = 'request';
  clearFeedback();
  syncModalUi();
  loginIdInput?.focus();
});

// Close modal handlers
closeModalBtn?.addEventListener('click', closeAuthModal);
modalBackdrop?.addEventListener('click', (e) => {
  if (e.target === modalBackdrop) closeAuthModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalBackdrop && !modalBackdrop.hidden) {
    closeAuthModal();
  }
});

// Submit Sign In
async function submitLogin(): Promise<void> {
  clearFeedback();
  const identifier = loginIdInput?.value.trim() || '';
  const password = loginPassInput?.value || '';
  if (!identifier || !password) {
    showError('Enter both your email/username and password.');
    return;
  }

  await withButtonLoading(loginSubmitBtn, 'Signing in…', async () => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, expectedRole: selectedRole }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      role?: string;
      redirectTo?: string;
      user?: { role: PortalRole };
    };
    if (!res.ok) {
      showError(data.error || 'Authentication failed. Please check your credentials.');
      return;
    }
    if (data.role === 'super_admin' && data.redirectTo) {
      window.location.href = data.redirectTo;
      return;
    }
    if (!data.user) {
      showError(data.error || 'Authentication failed. Please check your credentials.');
      return;
    }
    window.location.href = `/${data.user.role}`;
  }).catch(() => {
    showError('Unable to reach authentication server.');
  });
}

loginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  await submitLogin();
});

// Submit Registration
registerForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFeedback();
  if (selectedRole === 'admin') {
    showError('Admin accounts cannot be self-registered.');
    return;
  }

  const name = regNameInput?.value.trim() || '';
  const email = regEmailInput?.value.trim() || '';
  const password = regPassInput?.value || '';
  const campusZone = regZoneInput?.value.trim() || '';
  const restaurantName = regRestaurantInput?.value.trim() || '';

  if (name.length < 2) {
    showError('Please enter your full name (at least 2 characters).');
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showError('Please enter a valid email address.');
    return;
  }
  if (password.length < 8) {
    showError('Password must be at least 8 characters long.');
    return;
  }

  await withButtonLoading(registerSubmitBtn, 'Creating account…', async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: selectedRole,
        name,
        email,
        password,
        campusZone,
        restaurantName: selectedRole === 'restaurant' ? restaurantName : undefined,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; user?: { role: PortalRole } };
    if (!res.ok || !data.user) {
      showError(data.error || 'Could not create account.');
      return;
    }
    window.location.href = `/${data.user.role}`;
  }).catch(() => {
    showError('Unable to reach registration server.');
  });
});

// Submit Password Recovery
recoverForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearFeedback();
  const identifier = recoverIdInput?.value.trim() || '';
  if (!identifier) {
    showError('Enter your account email or username.');
    return;
  }

  if (recoverStage === 'request') {
    await withButtonLoading(recoverSubmitBtn, 'Sending code…', async () => {
      const res = await fetch('/api/auth/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request', identifier, expectedRole: selectedRole }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; demoCode?: string };
      if (!res.ok) {
        showError(data.error || 'Could not start password recovery.');
        return;
      }
      recoverStage = 'reset';
      syncModalUi();
      const msg = data.demoCode
        ? `${data.message || 'Recovery code issued.'} Demo code: ${data.demoCode}`
        : data.message || 'If a matching account exists, enter the 6-digit recovery code below.';
      showSuccess(msg);
      recoverCodeInput?.focus();
    }).catch(() => {
      showError('Unable to reach recovery server.');
    });
    return;
  }

  const code = recoverCodeInput?.value.trim() || '';
  const newPassword = recoverNewPassInput?.value || '';
  if (code.length !== 6) {
    showError('Enter the 6-digit recovery code.');
    return;
  }
  if (newPassword.length < 8) {
    showError('New password must be at least 8 characters long.');
    return;
  }

  await withButtonLoading(recoverSubmitBtn, 'Updating password…', async () => {
    const res = await fetch('/api/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reset',
        identifier,
        code,
        newPassword,
        expectedRole: selectedRole,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (!res.ok) {
      showError(data.error || 'Password reset failed.');
      return;
    }
    authMode = 'login';
    recoverStage = 'request';
    syncModalUi();
    if (loginIdInput) loginIdInput.value = identifier;
    if (loginPassInput) loginPassInput.value = '';
    showSuccess(data.message || 'Password updated! Sign in with your new password.');
    loginPassInput?.focus();
  }).catch(() => {
    showError('Unable to reach recovery server.');
  });
});

function escDemo(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderDemoAccountsForRole(): void {
  if (!demoSection || !demoGrid) return;
  if (!demoModeEnabled || authMode !== 'login') {
    demoSection.hidden = true;
    return;
  }
  const roleAccounts = demoAccounts.filter((a) => a.role === selectedRole);
  if (roleAccounts.length === 0) {
    demoSection.hidden = true;
    return;
  }
  demoSection.hidden = false;
  const roleCopy = DEMO_ROLE_COPY[selectedRole];
  if (demoOneClickLabel) demoOneClickLabel.textContent = roleCopy.btn;
  if (demoOneClickDesc) demoOneClickDesc.textContent = roleCopy.desc;
  if (demoSectionTitle) {
    demoSectionTitle.textContent = 'Or fill demo credentials manually';
  }
  demoGrid.innerHTML = roleAccounts
    .map(
      (acc) => `<article class="cm-demo-card">
        <div class="cm-demo-card-top">
          <strong>${escDemo(acc.name)}</strong>
          <span class="cm-demo-card-id">${escDemo(acc.id)}</span>
        </div>
        <div class="cm-demo-creds">
          <span>User: <code>${escDemo(acc.username)}</code></span>
          <span>Pass: <code>${escDemo(acc.password)}</code></span>
        </div>
        <button type="button" class="cm-demo-use-btn" data-demo-id="${escDemo(acc.id)}">Use Demo Account</button>
      </article>`
    )
    .join('');
}

// Demo Accounts loader
async function loadDemoAccounts(): Promise<void> {
  try {
    const res = await fetch('/api/auth/demo-accounts');
    if (!res.ok) return;
    const data = (await res.json()) as { enabled?: boolean; accounts?: DemoAccount[] };
    if (!data.enabled || !Array.isArray(data.accounts) || data.accounts.length === 0) {
      demoModeEnabled = false;
      demoAccounts = [];
      renderDemoAccountsForRole();
      return;
    }
    demoModeEnabled = true;
    demoAccounts = data.accounts;
    if (demoAccordion && selectedRole === 'student') {
      demoAccordion.open = false;
    }
    renderDemoAccountsForRole();
  } catch {
    demoModeEnabled = false;
    renderDemoAccountsForRole();
  }
}

async function runOneClickDemo(role: PortalRole, triggerBtn?: HTMLButtonElement | null): Promise<void> {
  clearFeedback();
  const origLabel = demoOneClickLabel?.textContent || 'Explore Demo';
  if (demoOneClickBtn) demoOneClickBtn.disabled = true;
  if (triggerBtn && triggerBtn !== demoOneClickBtn) triggerBtn.disabled = true;
  if (demoOneClickLabel) demoOneClickLabel.textContent = `Signing into ${role === 'admin' ? 'Admin' : role} Demo…`;

  try {
    const res = await fetch('/api/auth/demo-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; user?: { role: PortalRole } };
    if (!res.ok || !data.user) {
      showError(data.error || 'Unable to start demo session.');
      return;
    }
    sessionStorage.setItem('cm_demo_welcome', '1');
    window.location.href = `/${data.user.role}`;
  } catch {
    showError('Unable to reach authentication server for demo login.');
  } finally {
    if (demoOneClickBtn) demoOneClickBtn.disabled = false;
    if (triggerBtn && triggerBtn !== demoOneClickBtn) triggerBtn.disabled = false;
    if (demoOneClickLabel) demoOneClickLabel.textContent = origLabel;
  }
}

demoOneClickBtn?.addEventListener('click', () => void runOneClickDemo(selectedRole, demoOneClickBtn));

document.querySelectorAll<HTMLButtonElement>('[data-demo-quick-role]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const role = btn.dataset.demoQuickRole as PortalRole | undefined;
    if (!role) return;
    void runOneClickDemo(role, btn);
  });
});

demoGrid?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest('[data-demo-id]') as HTMLElement | null;
  if (!btn?.dataset.demoId) return;
  const acc = demoAccounts.find((a) => a.id === btn.dataset.demoId && a.role === selectedRole);
  if (!acc) return;
  authMode = 'login';
  clearFeedback();
  if (loginIdInput) loginIdInput.value = acc.username;
  if (loginPassInput) loginPassInput.value = acc.password;
  showSuccess(`Loaded ${acc.name} (${acc.id}) credentials. Click Sign In to continue.`);
  loginSubmitBtn?.focus();
});

// Auto-open modal if navigated directly to /login/<role>
const initialRole = detectInitialRoleFromPath();
if (initialRole) {
  openAuthModal(initialRole, 'login');
} else {
  syncModalUi();
}

void loadDemoAccounts();
