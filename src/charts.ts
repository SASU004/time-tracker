import {
  formatAverageDuration,
  formatDuration,
} from './aggregation';
import { getTagColor } from './colors';
import type { ChartBucket, ChartData, Period, TagAggregate } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN = 60_000;
const HOUR = 60 * MIN;

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  angleRad: number,
): { x: number; y: number } {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function donutArcPath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  const p1 = polarToCartesian(cx, cy, outerR, startAngle);
  const p2 = polarToCartesian(cx, cy, outerR, endAngle);
  const p3 = polarToCartesian(cx, cy, innerR, endAngle);
  const p4 = polarToCartesian(cx, cy, innerR, startAngle);

  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

/**
 * Renders a rounded-top rectangle path (flat bottom) for the top segment of a bar.
 */
function topRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): string {
  const radius = Math.max(0, Math.min(r, w / 2, h));
  if (radius <= 0.1) {
    return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  }
  return [
    `M ${x} ${y + radius}`,
    `Q ${x} ${y} ${x + radius} ${y}`,
    `H ${x + w - radius}`,
    `Q ${x + w} ${y} ${x + w} ${y + radius}`,
    `V ${y + h}`,
    `H ${x}`,
    'Z',
  ].join(' ');
}

/**
 * Renders the legend + hollow donut chart with centered total duration.
 * Hovering or focusing a segment or legend entry temporarily highlights it.
 */
export function renderDonutChart(
  container: HTMLElement,
  tags: readonly TagAggregate[],
  totalMs: number,
  colorMap: ReadonlyMap<string, string>,
): void {
  const wrap = document.createElement('div');
  wrap.className = 'donut-section';

  // Left-aligned vertical legend
  const legend = document.createElement('ul');
  legend.className = 'donut-legend';

  // Donut stage
  const stage = document.createElement('div');
  stage.className = 'donut-stage';

  const size = 196;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 88;
  const innerR = 49;

  const svg = svgEl('svg', {
    class: 'donut-svg',
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': `Tag distribution totaling ${formatDuration(totalMs)}`,
  });

  const centerOverlay = document.createElement('div');
  centerOverlay.className = 'donut-center';

  const centerLabel = document.createElement('span');
  centerLabel.className = 'donut-center-label';
  centerLabel.textContent = 'Total';

  const centerValue = document.createElement('span');
  centerValue.className = 'donut-center-value';
  centerValue.textContent = formatDuration(totalMs);

  centerOverlay.append(centerLabel, centerValue);

  const segmentEls = new Map<string, SVGElement>();
  const legendEls = new Map<string, HTMLLIElement>();

  function setHighlight(activeKey: string | null): void {
    if (!activeKey) {
      centerLabel.textContent = 'Total';
      centerValue.textContent = formatDuration(totalMs);
      segmentEls.forEach((el) => {
        el.style.opacity = '1';
      });
      legendEls.forEach((el) => {
        el.classList.remove('is-dimmed');
      });
      return;
    }

    const found = tags.find((t) => t.key === activeKey);
    if (!found) return;

    centerLabel.textContent = found.tag;
    centerValue.textContent = formatDuration(found.totalMs);

    segmentEls.forEach((el, key) => {
      el.style.opacity = key === activeKey ? '1' : '0.32';
    });
    legendEls.forEach((el, key) => {
      el.classList.toggle('is-dimmed', key !== activeKey);
    });
  }

  if (tags.length === 0 || totalMs <= 0) {
    const emptyRing = svgEl('circle', {
      cx,
      cy,
      r: (outerR + innerR) / 2,
      fill: 'none',
      stroke: 'var(--ring-empty)',
      'stroke-width': outerR - innerR,
    });
    svg.appendChild(emptyRing);

    const emptyLegend = document.createElement('li');
    emptyLegend.className = 'donut-legend-empty';
    emptyLegend.textContent = 'No tags yet';
    legend.appendChild(emptyLegend);
  } else {
    const orderedTags = [...tags];

    if (orderedTags.length === 1) {
      const only = orderedTags[0]!;
      const color = getTagColor(colorMap, only.key);
      const circle = svgEl('circle', {
        cx,
        cy,
        r: (outerR + innerR) / 2,
        fill: 'none',
        stroke: color,
        'stroke-width': outerR - innerR,
        class: 'donut-segment',
      });
      circle.addEventListener('pointerenter', () => setHighlight(only.key));
      circle.addEventListener('pointerleave', () => setHighlight(null));
      svg.appendChild(circle);
      segmentEls.set(only.key, circle);
    } else {
      // Start at 12 o'clock (-Math.PI / 2) and sweep clockwise
      let currentAngle = -Math.PI / 2;

      for (const item of orderedTags) {
        const fraction = item.totalMs / totalMs;
        // Clamp extremely tiny segments slightly only visually if needed? Keep strictly accurate!
        const sweep = fraction * Math.PI * 2;
        const endAngle = currentAngle + sweep;
        const color = getTagColor(colorMap, item.key);

        const path = svgEl('path', {
          d: donutArcPath(cx, cy, outerR, innerR, currentAngle, endAngle),
          fill: color,
          stroke: 'var(--sheet-bg)',
          'stroke-width': 2.5,
          'stroke-linejoin': 'round',
          class: 'donut-segment',
        });

        path.addEventListener('pointerenter', () => setHighlight(item.key));
        path.addEventListener('pointerleave', () => setHighlight(null));
        svg.appendChild(path);
        segmentEls.set(item.key, path);

        currentAngle = endAngle;
      }
    }

    for (const item of orderedTags) {
      const li = document.createElement('li');
      li.className = 'donut-legend-item';
      li.tabIndex = 0;

      const dot = document.createElement('span');
      dot.className = 'donut-legend-dot';
      dot.style.backgroundColor = getTagColor(colorMap, item.key);

      const label = document.createElement('span');
      label.className = 'donut-legend-name';
      label.textContent = item.tag;
      label.title = `${item.tag} · ${formatDuration(item.totalMs)}`;

      li.append(dot, label);
      li.addEventListener('pointerenter', () => setHighlight(item.key));
      li.addEventListener('pointerleave', () => setHighlight(null));
      li.addEventListener('focus', () => setHighlight(item.key));
      li.addEventListener('blur', () => setHighlight(null));

      legend.appendChild(li);
      legendEls.set(item.key, li);
    }
  }

  stage.append(svg, centerOverlay);
  wrap.append(legend, stage);
  container.replaceChildren(wrap);
}

interface AxisScale {
  maxMs: number;
  ticksMs: number[];
  formatTick: (ms: number) => string;
}

function computeAxisScale(maxBucketMs: number, period: Period): AxisScale {
  const defaultMax = period === 'year' ? 2 * HOUR : 60 * MIN;
  const target = maxBucketMs > 0 ? maxBucketMs * 1.08 : defaultMax;

  // Choose clean minute steps when under ~2.2 hours, otherwise clean hour steps
  if (target <= 135 * MIN) {
    const minuteSteps = [5, 10, 15, 20, 25, 30, 40, 50];
    const targetMinutes = target / MIN;
    let stepMin = minuteSteps.find((s) => targetMinutes / s <= 4.5) ?? 40;
    const maxMin = Math.max(stepMin * 2, Math.ceil(targetMinutes / stepMin) * stepMin);

    const ticksMs: number[] = [];
    for (let m = 0; m <= maxMin; m += stepMin) {
      ticksMs.push(m * MIN);
    }

    return {
      maxMs: maxMin * MIN,
      ticksMs,
      formatTick: (ms) => `${Math.round(ms / MIN)} m`,
    };
  }

  const hourSteps = [0.5, 1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 100, 200];
  const targetHours = target / HOUR;
  const stepH = hourSteps.find((s) => targetHours / s <= 4.5) ?? 200;
  const maxH = Math.ceil(targetHours / stepH) * stepH;

  const ticksMs: number[] = [];
  for (let h = 0; h <= maxH + 1e-6; h += stepH) {
    ticksMs.push(Math.round(h * HOUR));
  }

  return {
    maxMs: maxH * HOUR,
    ticksMs,
    formatTick: (ms) => {
      const h = ms / HOUR;
      if (h === 0) return '0 m';
      return Number.isInteger(h) ? `${h} h` : `${h.toFixed(1)} h`;
    },
  };
}

function getVisibleTickIndices(period: Period, count: number, plotWidth: number): Set<number> {
  if (period === 'week') {
    return new Set([0, 1, 2, 3, 4, 5, 6]);
  }
  if (period === 'day') {
    return new Set([0, 4, 9, 14, 19, 23]);
  }
  if (period === 'year') {
    if (plotWidth >= 290) {
      return new Set(Array.from({ length: 12 }, (_, i) => i));
    }
    return new Set([0, 2, 4, 6, 8, 10]);
  }

  // Month (28..31 days): roughly 8 clean evenly spaced labels including 1 and last day
  const desired = Math.min(8, Math.max(5, Math.floor(plotWidth / 46)));
  const indices = new Set<number>();
  indices.add(0);
  indices.add(count - 1);
  for (let i = 1; i < desired - 1; i++) {
    indices.add(Math.round((i * (count - 1)) / (desired - 1)));
  }
  return indices;
}

/**
 * Renders the responsive SVG stacked activity bar chart with dashed gridlines,
 * yellow average-duration dashed line, and clamped hover/tap tooltips.
 */
export function renderBarChart(
  container: HTMLElement,
  data: ChartData,
  widthOverride?: number,
): void {
  const wrap = document.createElement('div');
  wrap.className = 'bar-chart-wrap';

  const measuredWidth = Math.max(
    260,
    Math.floor(widthOverride ?? container.clientWidth ?? 400),
  );
  const height = 196;
  const padTop = 18;
  const padRight = 8;
  const padBottom = 26;
  const padLeft = 42;

  const plotW = Math.max(120, measuredWidth - padLeft - padRight);
  const plotH = height - padTop - padBottom;
  const baselineY = padTop + plotH;

  const scale = computeAxisScale(data.maxBucketMs, data.period);
  const yForMs = (ms: number): number =>
    baselineY - Math.min(1, Math.max(0, ms / scale.maxMs)) * plotH;

  const svg = svgEl('svg', {
    class: 'bar-chart-svg',
    width: measuredWidth,
    height,
    viewBox: `0 0 ${measuredWidth} ${height}`,
    role: 'img',
    'aria-label': `Activity bar chart for ${data.period}`,
  });

  // Horizontal dashed gridlines & Y-axis labels
  for (const tickMs of scale.ticksMs) {
    const y = yForMs(tickMs);
    const line = svgEl('line', {
      x1: padLeft,
      y1: y,
      x2: padLeft + plotW,
      y2: y,
      stroke: 'var(--chart-grid)',
      'stroke-width': 1,
      'stroke-dasharray': '3 4',
    });
    svg.appendChild(line);

    const text = svgEl('text', {
      x: padLeft - 8,
      y: y + 3.5,
      'text-anchor': 'end',
      class: 'chart-axis-label',
    });
    text.textContent = scale.formatTick(tickMs);
    svg.appendChild(text);
  }

  // Stacked bars
  const count = data.buckets.length;
  const slotW = plotW / Math.max(1, count);
  const maxBarW =
    data.period === 'week'
      ? 28
      : data.period === 'year'
        ? 18
        : data.period === 'month'
          ? 8
          : 10;
  const barW = Math.max(3, Math.min(maxBarW, slotW * 0.62));
  const barRadius = Math.min(3.5, barW / 2);

  // Tooltip element
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.hidden = true;

  let activeHitIndex: number | null = null;
  const barGroups: SVGGElement[] = [];

  function hideTooltip(): void {
    activeHitIndex = null;
    tooltip.hidden = true;
    barGroups.forEach((g) => {
      g.style.opacity = '1';
    });
  }

  function showTooltip(bucket: ChartBucket, centerX: number, topY: number): void {
    if (bucket.totalMs <= 0) {
      hideTooltip();
      return;
    }

    activeHitIndex = bucket.index;
    barGroups.forEach((g, idx) => {
      g.style.opacity = idx === bucket.index ? '1' : '0.45';
    });

    const heading = document.createElement('div');
    heading.className = 'chart-tooltip-title';
    heading.textContent = bucket.fullLabel;

    const list = document.createElement('div');
    list.className = 'chart-tooltip-rows';

    // Top-to-bottom matching visual stack order (reverse of bottom-to-top segments)
    for (let s = bucket.segments.length - 1; s >= 0; s--) {
      const seg = bucket.segments[s]!;
      const row = document.createElement('div');
      row.className = 'chart-tooltip-row';

      const left = document.createElement('span');
      left.className = 'chart-tooltip-tag';
      const dot = document.createElement('span');
      dot.className = 'chart-tooltip-dot';
      dot.style.backgroundColor = seg.color;
      const name = document.createElement('span');
      name.textContent = seg.tag;
      left.append(dot, name);

      const val = document.createElement('span');
      val.className = 'chart-tooltip-val';
      val.textContent = formatAverageDuration(seg.ms);

      row.append(left, val);
      list.appendChild(row);
    }

    tooltip.replaceChildren(heading, list);

    if (bucket.segments.length > 1) {
      const totalRow = document.createElement('div');
      totalRow.className = 'chart-tooltip-total';
      const tLabel = document.createElement('span');
      tLabel.textContent = 'Total';
      const tVal = document.createElement('span');
      tVal.textContent = formatAverageDuration(bucket.totalMs);
      totalRow.append(tLabel, tVal);
      tooltip.appendChild(totalRow);
    }

    tooltip.hidden = false;

    // Position and clamp inside container width
    const tipWidth = tooltip.offsetWidth || 150;
    const tipHeight = tooltip.offsetHeight || 56;
    const clampedLeft = Math.max(
      4,
      Math.min(measuredWidth - tipWidth - 4, centerX - tipWidth / 2),
    );
    const preferredTop = topY - tipHeight - 8;
    const finalTop = preferredTop >= 0 ? preferredTop : Math.max(4, topY + 12);

    tooltip.style.left = `${clampedLeft}px`;
    tooltip.style.top = `${finalTop}px`;
  }

  for (let i = 0; i < count; i++) {
    const bucket = data.buckets[i]!;
    const centerX = padLeft + slotW * i + slotW / 2;
    const barX = centerX - barW / 2;

    const g = svgEl('g', { class: 'chart-bar-group' });
    let currentTopY = baselineY;

    if (bucket.totalMs > 0) {
      for (let s = 0; s < bucket.segments.length; s++) {
        const seg = bucket.segments[s]!;
        const segHeight = Math.max(1.5, (seg.ms / scale.maxMs) * plotH);
        const segY = Math.max(padTop, currentTopY - segHeight);
        const actualHeight = Math.max(0, currentTopY - segY);
        const isTopSegment = s === bucket.segments.length - 1;

        if (actualHeight > 0) {
          const shape = isTopSegment
            ? svgEl('path', {
                d: topRoundedRectPath(barX, segY, barW, actualHeight, barRadius),
                fill: seg.color,
              })
            : svgEl('rect', {
                x: barX,
                y: segY,
                width: barW,
                height: actualHeight,
                fill: seg.color,
              });
          g.appendChild(shape);
        }
        currentTopY = segY;
      }
    }

    barGroups.push(g);
    svg.appendChild(g);
  }

  // Yellow dashed average duration line (rendered over bars, matching reference)
  if (data.averageActiveMs > 0) {
    const avgY = yForMs(data.averageActiveMs);
    const avgLine = svgEl('line', {
      x1: padLeft,
      y1: avgY,
      x2: padLeft + plotW,
      y2: avgY,
      stroke: 'var(--chart-avg)',
      'stroke-width': 1.5,
      'stroke-dasharray': '3.5 3.5',
    });
    svg.appendChild(avgLine);

    const avgLabelText = formatAverageDuration(data.averageActiveMs);
    const labelY = avgY - padTop < 16 ? avgY + 13 : avgY - 6;

    // Subtle dark backing pill behind label so it stays crisp over bars
    const approxLabelW = avgLabelText.length * 6.4 + 6;
    const bgRect = svgEl('rect', {
      x: padLeft + plotW - approxLabelW,
      y: labelY - 10,
      width: approxLabelW,
      height: 13,
      rx: 2,
      fill: 'var(--sheet-bg)',
      opacity: 0.85,
    });
    svg.appendChild(bgRect);

    const avgText = svgEl('text', {
      x: padLeft + plotW - 2,
      y: labelY,
      'text-anchor': 'end',
      class: 'chart-avg-label',
    });
    avgText.textContent = avgLabelText;
    svg.appendChild(avgText);
  }

  // X-axis labels
  const visibleTicks = getVisibleTickIndices(data.period, count, plotW);
  for (let i = 0; i < count; i++) {
    if (!visibleTicks.has(i)) continue;
    const bucket = data.buckets[i]!;
    const centerX = padLeft + slotW * i + slotW / 2;

    let anchor: 'start' | 'middle' | 'end' = 'middle';
    if (i === 0 && data.period !== 'week' && data.period !== 'year') {
      anchor = 'start';
    } else if (i === count - 1 && data.period !== 'week' && data.period !== 'year') {
      anchor = 'end';
    }

    const labelX =
      anchor === 'start'
        ? padLeft
        : anchor === 'end'
          ? padLeft + plotW
          : centerX;

    const label = svgEl('text', {
      x: labelX,
      y: baselineY + 18,
      'text-anchor': anchor,
      class: 'chart-axis-label',
    });
    label.textContent = bucket.label;
    svg.appendChild(label);
  }

  // Transparent hit targets for effortless hover/tap interaction
  for (let i = 0; i < count; i++) {
    const bucket = data.buckets[i]!;
    const centerX = padLeft + slotW * i + slotW / 2;
    const topY = yForMs(bucket.totalMs);

    const hit = svgEl('rect', {
      x: padLeft + slotW * i,
      y: padTop,
      width: slotW,
      height: plotH,
      fill: 'transparent',
      class: bucket.totalMs > 0 ? 'chart-hit-active' : '',
    });

    hit.addEventListener('pointerenter', () => {
      showTooltip(bucket, centerX, topY);
    });
    hit.addEventListener('click', (event) => {
      event.stopPropagation();
      if (activeHitIndex === bucket.index) {
        hideTooltip();
      } else {
        showTooltip(bucket, centerX, topY);
      }
    });

    svg.appendChild(hit);
  }

  wrap.addEventListener('pointerleave', hideTooltip);
  wrap.append(svg, tooltip);
  container.replaceChildren(wrap);
}

