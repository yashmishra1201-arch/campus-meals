import { mountIcons } from './ui/icons.js';

mountIcons(document);

const loginForm = document.getElementById('saLoginForm') as HTMLFormElement | null;
const errorBox = document.getElementById('loginError') as HTMLElement | null;
const usernameEl = document.getElementById('saUsername') as HTMLInputElement | null;
const passwordEl = document.getElementById('saPassword') as HTMLInputElement | null;
const togglePassBtn = document.getElementById('togglePassBtn') as HTMLButtonElement | null;
const submitBtn = document.getElementById('saSubmitBtn') as HTMLButtonElement | null;

function showError(msg: string): void {
  if (!errorBox) return;
  errorBox.textContent = msg;
  errorBox.hidden = !msg;
}

togglePassBtn?.addEventListener('click', () => {
  if (!passwordEl || !togglePassBtn) return;
  const isPass = passwordEl.type === 'password';
  passwordEl.type = isPass ? 'text' : 'password';
  togglePassBtn.textContent = isPass ? 'Hide' : 'Show';
  togglePassBtn.setAttribute('aria-label', isPass ? 'Hide password' : 'Show password');
  togglePassBtn.setAttribute('aria-pressed', isPass ? 'true' : 'false');
});

loginForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const username = usernameEl?.value.trim() || '';
  const password = passwordEl?.value || '';
  if (!username || !password) {
    showError('Enter both username and password.');
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
  }

  try {
    const res = await fetch('/api/super-admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      showError(data.error || `Sign-in failed (${res.status})`);
      return;
    }

    window.location.href = '/super-admin';
  } catch {
    showError('Unable to reach Super Admin authentication server.');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In to Super Admin';
    }
  }
});

const saDemoSection = document.getElementById('saDemoSection') as HTMLElement | null;
const saDemoBtn = document.getElementById('saDemoBtn') as HTMLButtonElement | null;

async function checkSaDemoEnabled(): Promise<void> {
  try {
    const res = await fetch('/api/auth/demo-accounts');
    if (!res.ok) return;
    const data = (await res.json()) as { enabled?: boolean };
    if (data.enabled && saDemoSection) saDemoSection.hidden = false;
  } catch {
    // keep hidden
  }
}

saDemoBtn?.addEventListener('click', async () => {
  showError('');
  if (saDemoBtn) {
    saDemoBtn.disabled = true;
    saDemoBtn.textContent = 'Entering Super Admin Demo…';
  }
  try {
    const res = await fetch('/api/super-admin/demo-login', { method: 'POST' });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      showError(data.error || 'Super Admin demo login failed.');
      return;
    }
    sessionStorage.setItem('cm_demo_welcome', '1');
    window.location.href = '/super-admin';
  } catch {
    showError('Unable to reach Super Admin authentication server.');
  } finally {
    if (saDemoBtn) {
      saDemoBtn.disabled = false;
      saDemoBtn.textContent = 'Explore Super Admin Demo →';
    }
  }
});

void checkSaDemoEnabled();

export {};
