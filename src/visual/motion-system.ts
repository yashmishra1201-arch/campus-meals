import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { animate, inView, stagger } from 'motion';
import { prefersReducedMotion } from './gpu-fallback.js';

let gsapInitialized = false;

function ensureGsap(): void {
  if (gsapInitialized) return;
  gsap.registerPlugin(ScrollTrigger);
  gsapInitialized = true;
}

/**
 * Coordinates public landing page entrance, scroll-triggered timeline choreography,
 * and Motion spring micro-interactions while respecting `prefers-reduced-motion`.
 */
export function initSpringChoreography(): void {
  if (prefersReducedMotion()) return;

  ensureGsap();
  const mm = gsap.matchMedia();

  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const heroItems = document.querySelectorAll<HTMLElement>('.cm-hero-stagger');
    if (heroItems.length > 0) {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.fromTo(
        heroItems,
        { opacity: 0, y: 18 },
        { opacity: 1, y: 0, duration: 0.52, stagger: 0.075, clearProps: 'transform' }
      );

      const heroFloat = document.querySelector<HTMLElement>('.cm-hero-float');
      if (heroFloat && window.innerWidth > 960) {
        tl.fromTo(
          heroFloat,
          { opacity: 0, y: 14, scale: 0.97 },
          { opacity: 1, y: 0, scale: 1, duration: 0.45, clearProps: 'transform' },
          '-=0.25'
        );
        gsap.to(heroFloat, {
          y: -6,
          duration: 2.8,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
          delay: 0.6,
        });
      }
    }

    // GSAP ScrollTrigger choreography for the 8 PM Batch Loop timeline
    const timeline = document.querySelector<HTMLElement>('#how-it-works .cm-timeline');
    if (timeline) {
      const steps = timeline.querySelectorAll<HTMLElement>('.cm-timeline-step');
      if (steps.length > 0) {
        gsap.fromTo(
          steps,
          { opacity: 0, y: 22 },
          {
            opacity: 1,
            y: 0,
            duration: 0.5,
            stagger: 0.11,
            ease: 'power2.out',
            clearProps: 'transform',
            scrollTrigger: {
              trigger: timeline,
              start: 'top 84%',
              once: true,
            },
          }
        );
      }
    }

    // Motion inView staggered reveals for remaining content sections
    document.querySelectorAll<HTMLElement>('.cm-reveal-group').forEach((group) => {
      if (group.id === 'how-it-works') return;
      const cards = group.querySelectorAll<HTMLElement>('.cm-card, .cm-photo-card, .cm-faq-item');
      if (cards.length === 0) return;
      inView(
        group,
        () => {
          animate(
            cards,
            { opacity: [0, 1], y: [14, 0] },
            { duration: 0.42, delay: stagger(0.045, { from: 'first' }), ease: [0.22, 1, 0.36, 1] }
          );
        },
        { amount: 0.12 }
      );
    });
  });

  bindSpringButtons();
  bindInteractiveCards();
}

export function bindSpringButtons(root: ParentNode = document): void {
  if (prefersReducedMotion()) return;
  root.querySelectorAll<HTMLElement>('.cm-btn-spring').forEach((btn) => {
    if (btn.dataset.springBound === '1') return;
    btn.dataset.springBound = '1';
    btn.addEventListener('pointerenter', () => {
      animate(btn, { scale: 1.02 }, { type: 'spring', stiffness: 440, damping: 28 });
    });
    btn.addEventListener('pointerleave', () => {
      animate(btn, { scale: 1 }, { type: 'spring', stiffness: 400, damping: 30 });
    });
    btn.addEventListener('pointerdown', () => {
      animate(btn, { scale: 0.97 }, { type: 'spring', stiffness: 520, damping: 30 });
    });
    btn.addEventListener('pointerup', () => {
      animate(btn, { scale: 1.01 }, { type: 'spring', stiffness: 440, damping: 28 });
    });
  });
}

export function bindInteractiveCards(root: ParentNode = document): void {
  if (prefersReducedMotion()) return;
  root.querySelectorAll<HTMLElement>('.cm-photo-card, .cm-gw-card, .smcp-rest-card').forEach((card) => {
    if (card.dataset.cardMotionBound === '1') return;
    card.dataset.cardMotionBound = '1';
    card.addEventListener('pointerenter', () => {
      animate(card, { y: -3 }, { type: 'spring', stiffness: 360, damping: 26 });
    });
    card.addEventListener('pointerleave', () => {
      animate(card, { y: 0 }, { type: 'spring', stiffness: 360, damping: 28 });
    });
  });
}

/**
 * Animates numeric KPI values inside `container` using GSAP when the value is a
 * clean integer or currency/percentage (e.g. `42`, `₹1,290`, `98%`).
 */
export function animateKpiCounters(container: HTMLElement | null): void {
  if (!container || prefersReducedMotion()) return;
  ensureGsap();

  const kpiValues = container.querySelectorAll<HTMLElement>(
    '.cm-kpi strong, .sa-kpi-card strong, .sa-kpi strong, .cm-grid-4 .cm-card h3, .cm-kpi-value, .cm-st-wallet-amount'
  );
  kpiValues.forEach((el) => {
    if (el.dataset.kpiAnimated === '1') return;
    const raw = el.textContent?.trim() ?? '';
    const match = raw.match(/^(₹)?([\d,]+)(%)?$/);
    if (!match) return;

    const prefix = match[1] ?? '';
    const numStr = match[2];
    const suffix = match[3] ?? '';
    const target = Number(numStr.replace(/,/g, ''));
    if (!Number.isFinite(target) || target <= 0) return;

    el.dataset.kpiAnimated = '1';
    const hasComma = numStr.includes(',');
    const counter = { value: 0 };

    gsap.to(counter, {
      value: target,
      duration: 0.65,
      ease: 'power2.out',
      onUpdate: () => {
        const rounded = Math.round(counter.value);
        const formatted = hasComma ? rounded.toLocaleString('en-IN') : String(rounded);
        el.textContent = `${prefix}${formatted}${suffix}`;
      },
    });
  });
}

export function animatePanelEnter(container: HTMLElement | null): void {
  if (!container || prefersReducedMotion()) return;
  animate(
    container,
    { opacity: [0.45, 1], y: [8, 0] },
    { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
  );
  const cards = Array.from(
    container.querySelectorAll<HTMLElement>(
      '.cm-st-header, .cm-st-today-hero, .cm-student-hero, .cm-rider-hero, .cm-kitchen-hero, .cm-admin-hero, .cm-card, .cm-kpi, .sa-kpi, .sa-kpi-card, .sa-panel, .smcp-surface'
    )
  ).slice(0, 14);
  if (cards.length > 1) {
    animate(
      cards,
      { opacity: [0, 1], y: [10, 0] },
      { duration: 0.3, delay: stagger(0.03), ease: [0.22, 1, 0.36, 1] }
    );
  }
  animateKpiCounters(container);
  bindInteractiveCards(container);
}

export function animateToast(toastEl: HTMLElement | null): void {
  if (!toastEl || prefersReducedMotion()) return;
  animate(
    toastEl,
    { opacity: [0.2, 1], y: [12, 0], scale: [0.97, 1] },
    { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
  );
}


export function animateSidebarEntrance(sidebar: HTMLElement | null): void {
  if (!sidebar || prefersReducedMotion()) return;
  if (sidebar.dataset.sidebarAnimated === '1') return;
  sidebar.dataset.sidebarAnimated = '1';
  const profile = sidebar.querySelector<HTMLElement>('.cm-st-sb-profile, .sa-sb-profile');
  const navItems = sidebar.querySelectorAll<HTMLElement>('.cm-portal-nav button, .sa-nav-item');
  if (profile) {
    animate(profile, { opacity: [0, 1], y: [6, 0] }, { duration: 0.28, ease: [0.22, 1, 0.36, 1] });
  }
  if (navItems.length > 0) {
    animate(
      navItems,
      { opacity: [0, 1], x: [-8, 0] },
      { duration: 0.26, delay: stagger(0.03), ease: [0.22, 1, 0.36, 1] }
    );
  }
}
