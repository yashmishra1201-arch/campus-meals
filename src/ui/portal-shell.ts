import { animate } from 'motion';
import { prefersReducedMotion } from '../visual/gpu-fallback.js';
import { setAriaExpanded } from './a11y.js';
import { iconHtml, Menu, mountIcons } from './icons.js';

export interface PortalShellOptions {
  sidebarSelector?: string;
  topbarSelector?: string;
  navButtonSelector: string;
  onSelectTab?: (tab: string) => void;
  tabAttribute: string;
}

export interface PortalShellHandle {
  setActiveTab: (tab: string) => void;
  closeDrawer: () => void;
}

/**
 * Wires responsive mobile drawer navigation, backdrop scrim, Escape-to-close,
 * background scroll lock, focus restoration, and aria-current="page" across portals.
 */
export function initPortalShell(options: PortalShellOptions): PortalShellHandle {
  const sidebar = document.querySelector<HTMLElement>(options.sidebarSelector || '.cm-portal-sidebar');
  const topbar = document.querySelector<HTMLElement>(options.topbarSelector || '.cm-portal-topbar');
  const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(options.navButtonSelector));

  if (sidebar && !sidebar.id) {
    sidebar.id = 'portalSidebar';
  }

  let toggleBtn = document.getElementById('portalMenuToggle') as HTMLButtonElement | null;
  if (topbar && sidebar && !toggleBtn) {
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'portalMenuToggle';
    toggleBtn.className = 'cm-btn cm-btn-outline cm-btn-sm cm-mobile-menu-btn';
    toggleBtn.setAttribute('aria-controls', sidebar.id);
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-label', 'Open navigation menu');
    toggleBtn.innerHTML = `${iconHtml(Menu, { size: 18 })}<span>Menu</span>`;

    const leftWrap = document.createElement('div');
    leftWrap.className = 'cm-topbar-left';
    const firstTitle = topbar.firstElementChild;
    if (firstTitle) {
      topbar.insertBefore(leftWrap, firstTitle);
      leftWrap.appendChild(toggleBtn);
      leftWrap.appendChild(firstTitle);
    } else {
      topbar.prepend(toggleBtn);
    }
  }

  let backdrop = document.querySelector<HTMLElement>('.cm-drawer-backdrop');
  if (!backdrop && sidebar) {
    backdrop = document.createElement('div');
    backdrop.className = 'cm-drawer-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.appendChild(backdrop);
  }

  const isMobile = () => window.matchMedia('(max-width: 960px)').matches;

  const openDrawer = () => {
    if (!sidebar) return;
    sidebar.classList.add('open');
    backdrop?.classList.add('show');
    document.body.classList.add('cm-drawer-open');
    setAriaExpanded(toggleBtn, true);
    toggleBtn?.setAttribute('aria-label', 'Close navigation menu');
    if (!prefersReducedMotion()) {
      animate(sidebar, { x: [-24, 0], opacity: [0.7, 1] }, { duration: 0.22, ease: [0.22, 1, 0.36, 1] });
    }
    const firstNav = sidebar.querySelector<HTMLElement>('button, a');
    firstNav?.focus();
  };

  const closeDrawer = (restoreFocus = false) => {
    if (!sidebar) return;
    const wasOpen = sidebar.classList.contains('open');
    sidebar.classList.remove('open');
    backdrop?.classList.remove('show');
    document.body.classList.remove('cm-drawer-open');
    setAriaExpanded(toggleBtn, false);
    toggleBtn?.setAttribute('aria-label', 'Open navigation menu');
    if (wasOpen && restoreFocus) {
      toggleBtn?.focus();
    }
  };

  toggleBtn?.addEventListener('click', () => {
    if (sidebar?.classList.contains('open')) {
      closeDrawer(true);
    } else {
      openDrawer();
    }
  });

  backdrop?.addEventListener('click', () => closeDrawer(true));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar?.classList.contains('open')) {
      e.preventDefault();
      closeDrawer(true);
    }
  });

  window.addEventListener('resize', () => {
    if (!isMobile() && sidebar?.classList.contains('open')) {
      closeDrawer(false);
    }
  });

  const setActiveTab = (tab: string) => {
    navButtons.forEach((btn) => {
      const active = btn.getAttribute(options.tabAttribute) === tab;
      btn.classList.toggle('active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
  };

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute(options.tabAttribute);
      if (!tab) return;
      setActiveTab(tab);
      options.onSelectTab?.(tab);
      if (isMobile()) closeDrawer(false);
    });
  });

  // Initialize aria-current on the initially active tab
  const initialActive = navButtons.find((b) => b.classList.contains('active'))?.getAttribute(options.tabAttribute);
  if (initialActive) setActiveTab(initialActive);

  // Hydrate any data-cm-icon placeholders in the portal shell
  mountIcons(document);

  return {
    setActiveTab,
    closeDrawer: () => closeDrawer(false),
  };
}
