import { setAriaExpanded } from './a11y.js';

export interface PortalShellOptions {
  sidebarSelector?: string;
  topbarSelector?: string;
  navButtonSelector: string;
  onSelectTab?: (tab: string) => void;
  tabAttribute: string;
  portalLabel?: string;
}

export interface PortalShellHandle {
  setActiveTab: (tab: string) => void;
  closeDrawer: () => void;
  setBreadcrumb: (sectionTitle: string) => void;
  setUserProfile: (name: string, roleLabel: string) => void;
}

/**
 * Wires responsive mobile drawer navigation, desktop sidebar collapse,
 * breadcrumbs, user profile footer, and aria-current="page" across portals.
 */
export function initPortalShell(options: PortalShellOptions): PortalShellHandle {
  const shell = document.querySelector<HTMLElement>('.cm-portal-shell');
  const sidebar = document.querySelector<HTMLElement>(options.sidebarSelector || '.cm-portal-sidebar');
  const topbar = document.querySelector<HTMLElement>(options.topbarSelector || '.cm-portal-topbar');
  const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(options.navButtonSelector));

  if (sidebar && !sidebar.id) {
    sidebar.id = 'portalSidebar';
  }

  // Desktop sidebar collapse button
  const collapseBtn = document.getElementById('portalCollapseBtn') as HTMLButtonElement | null;
  collapseBtn?.addEventListener('click', () => {
    if (!shell) return;
    const collapsed = shell.classList.toggle('cm-sidebar-collapsed');
    collapseBtn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
    collapseBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  });

  // Mobile menu button
  let toggleBtn = document.getElementById('portalMenuToggle') as HTMLButtonElement | null;
  if (topbar && sidebar && !toggleBtn) {
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'portalMenuToggle';
    toggleBtn.className = 'cm-btn cm-btn-outline cm-btn-sm cm-mobile-menu-btn';
    toggleBtn.setAttribute('aria-controls', sidebar.id);
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-label', 'Open navigation menu');
    toggleBtn.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>Menu</span>';

    const leftWrap = topbar.querySelector<HTMLElement>('.cm-topbar-left');
    if (leftWrap) {
      leftWrap.prepend(toggleBtn);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'cm-topbar-left';
      const firstTitle = topbar.firstElementChild;
      if (firstTitle) {
        topbar.insertBefore(wrap, firstTitle);
        wrap.appendChild(toggleBtn);
        wrap.appendChild(firstTitle);
      } else {
        topbar.prepend(toggleBtn);
      }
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

  const setBreadcrumb = (sectionTitle: string) => {
    const crumbEl = document.getElementById('portalBreadcrumb');
    const titleEl = document.getElementById('portalPageHeading');
    if (crumbEl) {
      crumbEl.textContent = `${options.portalLabel || 'Portal'} / ${sectionTitle}`;
    }
    if (titleEl) {
      titleEl.textContent = sectionTitle;
    }
  };

  const setUserProfile = (name: string, roleLabel: string) => {
    const avatarEl = document.getElementById('sidebarAvatar');
    const nameEl = document.getElementById('sidebarUserName');
    const roleEl = document.getElementById('sidebarUserRole');
    const topNameEl = document.getElementById('topbarUserName');
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'CM';
    if (avatarEl) avatarEl.textContent = initials;
    if (nameEl) nameEl.textContent = name;
    if (roleEl) roleEl.textContent = roleLabel;
    if (topNameEl) topNameEl.textContent = name;
  };

  const setActiveTab = (tab: string) => {
    let activeLabel = '';
    navButtons.forEach((btn) => {
      const active = btn.getAttribute(options.tabAttribute) === tab;
      btn.classList.toggle('active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
        activeLabel = btn.querySelector('.cm-nav-label')?.textContent?.trim() || btn.textContent?.trim() || tab;
      } else {
        btn.removeAttribute('aria-current');
      }
    });
    if (activeLabel) setBreadcrumb(activeLabel);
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

  const initialActive = navButtons.find((b) => b.classList.contains('active'))?.getAttribute(options.tabAttribute);
  if (initialActive) setActiveTab(initialActive);

  return {
    setActiveTab,
    closeDrawer: () => closeDrawer(false),
    setBreadcrumb,
    setUserProfile,
  };
}
