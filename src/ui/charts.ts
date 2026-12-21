import { escHtml } from './a11y.js';

export interface BarDatum {
  label: string;
  value: number;
  color?: string;
  hint?: string;
}

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

/**
 * Renders a clean horizontal bar chart from genuine backend values.
 */
export function renderBarChart(items: BarDatum[], emptyText = 'No data recorded yet.'): string {
  if (!items.length || items.every((i) => i.value === 0)) {
    return `<div class="cm-chart-empty">${escHtml(emptyText)}</div>`;
  }
  const max = Math.max(...items.map((i) => i.value), 1);
  return `<div class="cm-bar-chart" role="img" aria-label="Bar chart">
    ${items
      .map((item) => {
        const pct = Math.max(4, Math.round((item.value / max) * 100));
        return `<div class="cm-bar-row">
          <div class="cm-bar-meta">
            <span class="cm-bar-label">${escHtml(item.label)}</span>
            <span class="cm-bar-val">${item.value}${item.hint ? ` <small>${escHtml(item.hint)}</small>` : ''}</span>
          </div>
          <div class="cm-bar-track">
            <div class="cm-bar-fill" style="width:${pct}%;background:${item.color || '#FC8019'}"></div>
          </div>
        </div>`;
      })
      .join('')}
  </div>`;
}

/**
 * Renders a clean SVG donut chart with legend from genuine backend counts.
 */
export function renderDonutChart(segments: DonutSegment[], centerLabel = 'Total'): string {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  if (total === 0) {
    return `<div class="cm-chart-empty">No activity recorded yet.</div>`;
  }

  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;

  const circles = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const len = (s.value / total) * c;
      const circle = `<circle cx="56" cy="56" r="${r}" fill="none" stroke="${s.color}" stroke-width="14" stroke-dasharray="${len.toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 56 56)" />`;
      offset += len;
      return circle;
    })
    .join('');

  return `<div class="cm-donut-wrap">
    <svg width="112" height="112" viewBox="0 0 112 112" class="cm-donut-svg" role="img" aria-label="${escHtml(centerLabel)} breakdown">
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="#F3EDE7" stroke-width="14" />
      ${circles}
      <text x="56" y="53" text-anchor="middle" font-size="18" font-weight="800" fill="#171717">${total}</text>
      <text x="56" y="68" text-anchor="middle" font-size="10" font-weight="600" fill="#737373">${escHtml(centerLabel)}</text>
    </svg>
    <div class="cm-donut-legend">
      ${segments
        .map(
          (s) => `<div class="cm-legend-item">
            <span class="cm-legend-dot" style="background:${s.color}"></span>
            <span class="cm-legend-label">${escHtml(s.label)}</span>
            <strong>${s.value}</strong>
          </div>`
        )
        .join('')}
    </div>
  </div>`;
}

/**
 * Generates a deterministic scannable-style matrix SVG from a real backend QR token.
 */
export function renderQrMatrixSvg(token: string, size = 148): string {
  const clean = token || 'CMK-PASS';
  const grid = 15;
  const cell = Math.floor(size / grid);
  const actual = cell * grid;
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const isFinder = (r: number, c: number) =>
    (r < 5 && c < 5) || (r < 5 && c >= grid - 5) || (r >= grid - 5 && c < 5);

  const rects: string[] = [];
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      let on = false;
      if (isFinder(r, c)) {
        const lr = r >= grid - 5 ? r - (grid - 5) : r;
        const lc = c >= grid - 5 ? c - (grid - 5) : c;
        on = lr === 0 || lr === 4 || lc === 0 || lc === 4 || (lr === 2 && lc === 2);
      } else {
        const bit = ((hash >>> ((r * grid + c) % 24)) ^ (r * 7 + c * 13 + clean.charCodeAt((r + c) % clean.length))) & 1;
        on = bit === 1;
      }
      if (on) {
        rects.push(`<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" rx="1.5" fill="#171717"/>`);
      }
    }
  }

  return `<svg width="${actual}" height="${actual}" viewBox="0 0 ${actual} ${actual}" class="cm-qr-svg" role="img" aria-label="QR Pass ${escHtml(clean)}">
    <rect width="${actual}" height="${actual}" fill="#FFFFFF"/>
    ${rects.join('')}
  </svg>`;
}
