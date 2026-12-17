/**
 * Shared accessibility and safe HTML helpers for Campus Meals portals.
 */

export function escHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function vegBadge(isVeg: boolean, showLabel = true): string {
  const label = isVeg ? 'Vegetarian' : 'Non-vegetarian';
  const short = isVeg ? 'Veg' : 'Non-Veg';
  const cls = isVeg ? 'cm-veg-dot' : 'cm-veg-dot nonveg';
  return `<span class="cm-veg-inline"><span class="${cls}" role="img" aria-label="${label}"></span>${
    showLabel ? `<span class="cm-veg-text">${short}</span>` : ''
  }</span>`;
}

export function setAriaExpanded(button: HTMLElement | null, expanded: boolean): void {
  if (!button) return;
  button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
}
