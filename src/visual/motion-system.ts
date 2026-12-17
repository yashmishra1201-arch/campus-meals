import { animate, inView, stagger } from 'motion';
import { prefersReducedMotion } from './gpu-fallback.js';

export function initSpringChoreography(): void {
  if (prefersReducedMotion()) return;

  const heroItems = document.querySelectorAll('.cm-hero-stagger');
  if (heroItems.length > 0) {
    animate(
      heroItems,
      { opacity: [0, 1], y: [14, 0] },
      { duration: 0.48, delay: stagger(0.06), ease: [0.22, 1, 0.36, 1] }
    );
  }

  document.querySelectorAll<HTMLElement>('.cm-reveal-group').forEach((group) => {
    const cards = group.querySelectorAll('.cm-card, .cm-photo-card, .cm-timeline-step, .cm-faq-item');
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

  bindSpringButtons();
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

export function animatePanelEnter(container: HTMLElement | null): void {
  if (!container || prefersReducedMotion()) return;
  animate(
    container,
    { opacity: [0.4, 1], y: [8, 0] },
    { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
  );
  const cards = Array.from(container.querySelectorAll<HTMLElement>('.cm-card, .cm-kpi, .sa-kpi, .sa-panel')).slice(0, 12);
  if (cards.length > 1) {
    animate(
      cards,
      { opacity: [0, 1], y: [10, 0] },
      { duration: 0.3, delay: stagger(0.03), ease: [0.22, 1, 0.36, 1] }
    );
  }
}
