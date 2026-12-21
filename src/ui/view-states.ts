import { animateToast } from '../visual/motion-system.js';
import { escHtml } from './a11y.js';

export type ToastKind = 'success' | 'error' | 'info';

const toastTimers = new WeakMap<HTMLElement, number>();

export function showToast(el: HTMLElement | null, message: string, type: ToastKind = 'success'): void {
  if (!el) return;
  if (!el.hasAttribute('role')) el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  if (!el.hasAttribute('aria-live')) el.setAttribute('aria-live', 'polite');

  el.textContent = message;
  el.className = `cm-toast show ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`.trim();
  animateToast(el);

  const prev = toastTimers.get(el);
  if (prev) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    el.classList.remove('show');
  }, 3400);
  toastTimers.set(el, timer);
}

export function renderLoadingSkeleton(cards = 3, label = 'Loading data…'): string {
  const items = Array.from({ length: cards }, () => {
    return `<div class="cm-card cm-skeleton-card" aria-hidden="true">
      <div class="cm-skel cm-skel-title"></div>
      <div class="cm-skel cm-skel-line"></div>
      <div class="cm-skel cm-skel-line short"></div>
    </div>`;
  }).join('');

  return `<div class="cm-state-loading" role="status" aria-live="polite" aria-label="${escHtml(label)}">
    <span class="cm-sr-only">${escHtml(label)}</span>
    <div class="cm-grid-${Math.min(Math.max(cards, 1), 3)}">${items}</div>
  </div>`;
}

export function renderErrorState(
  container: HTMLElement | null,
  message: string,
  onRetry?: () => void,
  retryLabel = 'Retry'
): void {
  if (!container) return;
  container.innerHTML = `<div class="cm-card cm-state-box cm-state-error" role="alert">
    <h3>Unable to load data</h3>
    <p>${escHtml(message)}</p>
    ${onRetry ? `<button type="button" class="cm-btn cm-btn-primary cm-btn-sm" data-ui-retry>${escHtml(retryLabel)}</button>` : ''}
  </div>`;

  if (onRetry) {
    container.querySelector<HTMLButtonElement>('[data-ui-retry]')?.addEventListener('click', () => {
      onRetry();
    });
  }
}

export function renderEmptyState(title: string, description: string, actionHtml = ''): string {
  return `<div class="cm-state-box cm-state-empty" role="status">
    <strong>${escHtml(title)}</strong>
    <p>${escHtml(description)}</p>
    ${actionHtml}
  </div>`;
}

export async function withButtonLoading<T>(
  btn: HTMLButtonElement | null | undefined,
  busyText: string,
  task: () => Promise<T>
): Promise<T> {
  if (!btn) return task();
  if (btn.dataset.loading === 'true') {
    throw new Error('Action already in progress.');
  }
  const origHtml = btn.innerHTML;
  const origDisabled = btn.disabled;
  btn.dataset.loading = 'true';
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  if (busyText) btn.textContent = busyText;
  try {
    return await task();
  } finally {
    delete btn.dataset.loading;
    btn.disabled = origDisabled;
    btn.removeAttribute('aria-busy');
    btn.innerHTML = origHtml;
  }
}
