/**
 * Zero-dependency Labs & Vitals SVG Viewer.
 * Groups `lab_results` by `test_name`, renders a "Latest values" status/trend summary
 * and inline SVG trend charts with shaded reference bands, out-of-range markers,
 * hover/tap tooltips, Blood Panel / Vitals toggle, and combined BP chart support.
 * Also exports `renderCompactTrend(targetEl, results, testName)` for the Patient portal.
 */
import { el, formatDate } from '../ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Evaluate a reading against optional ref_low / ref_high bounds.
 */
function getStatus(val, refLow, refHigh) {
  if (refLow !== null && val < refLow) {
    return { key: 'low', label: 'Low', badgeClass: 'badge-info', outOfRange: true };
  }
  if (refHigh !== null && val > refHigh) {
    return { key: 'high', label: 'High', badgeClass: 'badge-danger', outOfRange: true };
  }
  if (refLow !== null || refHigh !== null) {
    return { key: 'normal', label: 'Normal', badgeClass: 'badge-success', outOfRange: false };
  }
  return { key: 'recorded', label: 'Recorded', badgeClass: 'badge-neutral', outOfRange: false };
}

function getTrend(latest, previous) {
  if (previous === null || previous === undefined) {
    return { symbol: '•', label: 'First reading', cls: 'trend--flat' };
  }
  if (latest > previous) {
    return { symbol: '↑', label: `Up from ${previous}`, cls: 'trend--up' };
  }
  if (latest < previous) {
    return { symbol: '↓', label: `Down from ${previous}`, cls: 'trend--down' };
  }
  return { symbol: '→', label: 'Unchanged', cls: 'trend--flat' };
}

function formatRefRange(refLow, refHigh, unit) {
  const unitSuffix = unit ? ` ${unit}` : '';
  if (refLow !== null && refHigh !== null) return `${refLow}–${refHigh}${unitSuffix}`;
  if (refLow !== null) return `≥ ${refLow}${unitSuffix}`;
  if (refHigh !== null) return `≤ ${refHigh}${unitSuffix}`;
  return 'No ref range';
}

/**
 * Normalize and group rows chronologically by `test_name`.
 * @param {Array<object>} rows
 * @returns {Map<string, Array<object>>}
 */
function groupResultsByTest(rows) {
  const sorted = [...rows]
    .map((r) => ({
      ...r,
      numValue: toFiniteNumber(r.value),
      numRefLow: toFiniteNumber(r.ref_low),
      numRefHigh: toFiniteNumber(r.ref_high),
      timeMs: r.recorded_at ? new Date(r.recorded_at).getTime() : 0,
    }))
    .filter((r) => r.test_name && r.numValue !== null)
    .sort((a, b) => a.timeMs - b.timeMs);

  const grouped = new Map();
  for (const row of sorted) {
    const key = row.test_name.trim();
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return grouped;
}

/**
 * Build an inline SVG line chart for one or two series (e.g., Systolic + Diastolic BP).
 */
function buildSvgChart({
  seriesList,
  width = 420,
  height = 196,
  compact = false,
  onSelectPoint,
}) {
  const pad = compact
    ? { top: 12, right: 12, bottom: 22, left: 36 }
    : { top: 16, right: 16, bottom: 28, left: 46 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allPoints = seriesList.flatMap((s) => s.points);
  const allValues = allPoints.map((p) => p.numValue);
  for (const s of seriesList) {
    if (s.refLow !== null) allValues.push(s.refLow);
    if (s.refHigh !== null) allValues.push(s.refHigh);
  }

  let minVal = Math.min(...allValues);
  let maxVal = Math.max(...allValues);
  if (minVal === maxVal) {
    minVal -= 1;
    maxVal += 1;
  }
  const valPad = (maxVal - minVal) * 0.14;
  minVal -= valPad;
  maxVal += valPad;

  const times = allPoints.map((p) => p.timeMs);
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);

  const xForPoint = (pt, idx, total) => {
    if (maxTime > minTime) {
      return pad.left + ((pt.timeMs - minTime) / (maxTime - minTime)) * plotW;
    }
    if (total <= 1) return pad.left + plotW / 2;
    return pad.left + (idx / (total - 1)) * plotW;
  };

  const yForValue = (v) => pad.top + (1 - (v - minVal) / (maxVal - minVal)) * plotH;

  const svg = svgEl('svg', {
    class: 'vitals-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': seriesList.map((s) => s.name).join(' and ') + ' trend chart',
  });

  // Shaded normal reference bands
  for (const s of seriesList) {
    if (s.refLow !== null || s.refHigh !== null) {
      const bandTopVal = s.refHigh !== null ? s.refHigh : maxVal;
      const bandBotVal = s.refLow !== null ? s.refLow : minVal;
      const yTop = clampCoord(yForValue(bandTopVal), pad.top, pad.top + plotH);
      const yBot = clampCoord(yForValue(bandBotVal), pad.top, pad.top + plotH);
      const bandH = Math.max(0, yBot - yTop);

      if (bandH > 0) {
        svg.appendChild(
          svgEl('rect', {
            x: pad.left,
            y: yTop,
            width: plotW,
            height: bandH,
            fill: s.bandColor || 'var(--chart-primary-band)',
          })
        );
      }
      if (s.refHigh !== null) {
        const yH = yForValue(s.refHigh);
        svg.appendChild(
          svgEl('line', {
            x1: pad.left,
            y1: yH,
            x2: pad.left + plotW,
            y2: yH,
            stroke: 'var(--chart-primary-ref)',
            'stroke-dasharray': '4 3',
            'stroke-width': '1',
          })
        );
      }
      if (s.refLow !== null) {
        const yL = yForValue(s.refLow);
        svg.appendChild(
          svgEl('line', {
            x1: pad.left,
            y1: yL,
            x2: pad.left + plotW,
            y2: yL,
            stroke: 'var(--chart-primary-ref)',
            'stroke-dasharray': '4 3',
            'stroke-width': '1',
          })
        );
      }
    }
  }

  // Horizontal gridlines + Y labels (min, mid, max)
  const yTicks = [maxVal - valPad * 0.5, (minVal + maxVal) / 2, minVal + valPad * 0.5];
  for (const tv of yTicks) {
    const y = yForValue(tv);
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: y,
        x2: pad.left + plotW,
        y2: y,
        stroke: 'var(--border)',
        'stroke-width': '1',
      })
    );
    svg.appendChild(
      svgEl(
        'text',
        {
          x: pad.left - 6,
          y: y + 3.5,
          'text-anchor': 'end',
          class: 'vitals-axis-label',
        },
        [document.createTextNode(formatTick(tv))]
      )
    );
  }

  // X-axis baseline & start/end date labels
  svg.appendChild(
    svgEl('line', {
      x1: pad.left,
      y1: pad.top + plotH,
      x2: pad.left + plotW,
      y2: pad.top + plotH,
      stroke: 'var(--border-hover)',
      'stroke-width': '1',
    })
  );

  const firstDate = formatDate(allPoints[0]?.recorded_at);
  const lastDate = formatDate(allPoints[allPoints.length - 1]?.recorded_at);
  if (firstDate) {
    svg.appendChild(
      svgEl(
        'text',
        { x: pad.left, y: height - 6, 'text-anchor': 'start', class: 'vitals-axis-label' },
        [document.createTextNode(firstDate)]
      )
    );
  }
  if (lastDate && lastDate !== firstDate) {
    svg.appendChild(
      svgEl(
        'text',
        { x: pad.left + plotW, y: height - 6, 'text-anchor': 'end', class: 'vitals-axis-label' },
        [document.createTextNode(lastDate)]
      )
    );
  }

  // Lines & points per series
  for (const s of seriesList) {
    const coords = s.points.map((pt, idx) => ({
      pt,
      x: xForPoint(pt, idx, s.points.length),
      y: yForValue(pt.numValue),
      status: getStatus(pt.numValue, pt.numRefLow ?? s.refLow, pt.numRefHigh ?? s.refHigh),
    }));

    if (coords.length > 1) {
      svg.appendChild(
        svgEl('polyline', {
          fill: 'none',
          stroke: s.color || 'var(--chart-primary)',
          'stroke-width': compact ? '2.2' : '2.5',
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          ...(s.dashed ? { 'stroke-dasharray': '5 3' } : {}),
          points: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' '),
        })
      );
    }

    for (const c of coords) {
      const dotColor = c.status.outOfRange ? 'var(--danger)' : s.color || 'var(--chart-primary)';
      const dateStr = formatDate(c.pt.recorded_at) || 'Unknown date';
      const unitStr = c.pt.unit ? ` ${c.pt.unit}` : '';
      const tipText = `${s.name}: ${c.pt.numValue}${unitStr} (${c.status.label}) on ${dateStr}`;

      const dot = svgEl(
        'circle',
        {
          cx: c.x.toFixed(1),
          cy: c.y.toFixed(1),
          r: c.status.outOfRange ? (compact ? '4.5' : '5.5') : compact ? '3.5' : '4.5',
          fill: dotColor,
          stroke: 'var(--surface)',
          'stroke-width': '1.75',
        },
        [svgEl('title', {}, [document.createTextNode(tipText)])]
      );

      // Larger transparent hit target for easy hover & mobile tap
      const hitTarget = svgEl(
        'circle',
        {
          cx: c.x.toFixed(1),
          cy: c.y.toFixed(1),
          r: '14',
          fill: 'transparent',
          tabindex: '0',
          role: 'button',
          'aria-label': tipText,
          class: 'vitals-hit-target',
        },
        [svgEl('title', {}, [document.createTextNode(tipText)])]
      );

      const handleActivate = () => {
        if (typeof onSelectPoint === 'function') {
          onSelectPoint({ seriesName: s.name, point: c.pt, status: c.status, dateStr });
        }
      };

      hitTarget.addEventListener('pointerenter', handleActivate);
      hitTarget.addEventListener('click', handleActivate);
      hitTarget.addEventListener('focus', handleActivate);

      svg.appendChild(dot);
      svg.appendChild(hitTarget);
    }
  }

  return svg;
}

function clampCoord(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function formatTick(num) {
  if (Math.abs(num) >= 100) return String(Math.round(num));
  if (Math.abs(num) >= 10) return num.toFixed(1).replace(/\.0$/, '');
  return num.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Render one "Latest values" summary card for a test series.
 */
function renderLatestCard(testName, points) {
  const latest = points[points.length - 1];
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  const status = getStatus(latest.numValue, latest.numRefLow, latest.numRefHigh);
  const trend = getTrend(latest.numValue, prev?.numValue);
  const refText = formatRefRange(latest.numRefLow, latest.numRefHigh, latest.unit);

  return el('article', { class: 'vitals-latest-card' }, [
    el('div', { class: 'vitals-latest-top' }, [
      el('h4', { class: 'vitals-latest-name' }, testName),
      el('span', { class: `badge ${status.badgeClass}` }, status.label),
    ]),
    el('div', { class: 'vitals-latest-value-row' }, [
      el('strong', { class: 'vitals-latest-value' }, [
        String(latest.numValue),
        latest.unit ? el('span', { class: 'vitals-latest-unit' }, ` ${latest.unit}`) : null,
      ]),
      el(
        'span',
        { class: `vitals-trend ${trend.cls}`, title: trend.label, 'aria-label': trend.label },
        `${trend.symbol} ${prev ? `vs ${prev.numValue}` : '1st'}`
      ),
    ]),
    el('div', { class: 'vitals-latest-meta' }, [
      el('span', {}, `Ref: ${refText}`),
      el('span', {}, formatDate(latest.recorded_at) || ''),
    ]),
  ]);
}

/**
 * Render a chart card for one or two series (supports combined BP).
 */
function renderChartCard(title, seriesList) {
  const latestPts = seriesList.map((s) => s.points[s.points.length - 1]);
  const unit = latestPts[0]?.unit || '';

  const readoutEl = el(
    'p',
    { class: 'vitals-tooltip-bar' },
    'Hover or tap any point to see exact reading and date.'
  );

  const svg = buildSvgChart({
    seriesList,
    onSelectPoint: ({ seriesName, point, status, dateStr }) => {
      const unitStr = point.unit ? ` ${point.unit}` : '';
      readoutEl.textContent = `${seriesName}: ${point.numValue}${unitStr} • ${status.label} • ${dateStr}`;
    },
  });

  const legend =
    seriesList.length > 1
      ? el(
          'div',
          { class: 'vitals-legend' },
          seriesList.map((s) =>
            el('span', { class: 'vitals-legend-item' }, [
              el('span', {
                class: `vitals-legend-swatch ${s.dashed ? 'is-dashed' : ''}`,
                style: { backgroundColor: s.color },
              }),
              s.name,
            ])
          )
        )
      : null;

  return el('article', { class: 'vitals-chart-card' }, [
    el('div', { class: 'vitals-chart-header' }, [
      el('h4', { class: 'vitals-chart-title' }, title),
      unit ? el('span', { class: 'badge badge-neutral' }, unit) : null,
    ]),
    legend,
    el('div', { class: 'vitals-svg-wrap' }, [svg]),
    readoutEl,
  ]);
}

/**
 * Initialize the Labs & Vitals viewer inside `containerEl`.
 * @param {HTMLElement} containerEl
 * @param {Array<object>} results - `lab_results` rows (`category`: 'blood' | 'vitals').
 */
export function initVitalsViewer(containerEl, results) {
  if (!containerEl) return;

  if (!Array.isArray(results)) {
    containerEl.replaceChildren(
      el('p', { class: 'state-message state-message--error' }, 'Invalid lab results format.')
    );
    return;
  }

  const validRows = results.filter((r) => r && toFiniteNumber(r.value) !== null);
  if (validRows.length === 0) {
    containerEl.replaceChildren(
      el('p', { class: 'state-message' }, 'No lab results or vitals on file')
    );
    return;
  }

  const hasBlood = validRows.some((r) => r.category === 'blood');
  const hasVitals = validRows.some((r) => r.category === 'vitals');
  let activeCategory = hasBlood ? 'blood' : hasVitals ? 'vitals' : 'blood';

  const bloodBtn = el(
    'button',
    {
      type: 'button',
      class: 'segmented-btn',
      'aria-pressed': String(activeCategory === 'blood'),
      onClick: () => switchCategory('blood'),
    },
    'Blood Panel'
  );
  const vitalsBtn = el(
    'button',
    {
      type: 'button',
      class: 'segmented-btn',
      'aria-pressed': String(activeCategory === 'vitals'),
      onClick: () => switchCategory('vitals'),
    },
    'Vitals'
  );

  const toggleBar = el(
    'div',
    { class: 'segmented vitals-toggle', role: 'group', 'aria-label': 'Result category' },
    [bloodBtn, vitalsBtn]
  );

  const contentArea = el('div', { class: 'vitals-content' });
  containerEl.replaceChildren(el('div', { class: 'vitals-viewer' }, [toggleBar, contentArea]));

  function renderCategory() {
    bloodBtn.setAttribute('aria-pressed', String(activeCategory === 'blood'));
    vitalsBtn.setAttribute('aria-pressed', String(activeCategory === 'vitals'));
    bloodBtn.classList.toggle('is-active', activeCategory === 'blood');
    vitalsBtn.classList.toggle('is-active', activeCategory === 'vitals');

    const catRows = validRows.filter((r) => r.category === activeCategory);
    if (catRows.length === 0) {
      contentArea.replaceChildren(
        el(
          'p',
          { class: 'state-message' },
          activeCategory === 'blood'
            ? 'No blood panel results on file.'
            : 'No vitals recordings on file.'
        )
      );
      return;
    }

    const grouped = groupResultsByTest(catRows);
    const entries = Array.from(grouped.entries());

    // Latest values section
    const latestSection = el('section', { class: 'vitals-section' }, [
      el('h3', { class: 'vitals-section-title' }, 'Latest Values'),
      el(
        'div',
        { class: 'vitals-latest-grid' },
        entries.map(([name, pts]) => renderLatestCard(name, pts))
      ),
    ]);

    // Detect Systolic & Diastolic BP in Vitals to plot together on one chart
    const chartCards = [];
    let sysEntry = null;
    let diaEntry = null;
    if (activeCategory === 'vitals') {
      sysEntry = entries.find(([name]) => /systolic/i.test(name)) || null;
      diaEntry = entries.find(([name]) => /diastolic/i.test(name)) || null;
    }

    if (sysEntry && diaEntry) {
      const [sysName, sysPts] = sysEntry;
      const [diaName, diaPts] = diaEntry;
      const sysLast = sysPts[sysPts.length - 1];
      const diaLast = diaPts[diaPts.length - 1];
      chartCards.push(
        renderChartCard('Blood Pressure (Systolic & Diastolic)', [
          {
            name: sysName,
            points: sysPts,
            refLow: sysLast.numRefLow,
            refHigh: sysLast.numRefHigh,
            color: 'var(--chart-primary)',
            bandColor: 'var(--chart-primary-band)',
          },
          {
            name: diaName,
            points: diaPts,
            refLow: diaLast.numRefLow,
            refHigh: diaLast.numRefHigh,
            color: 'var(--chart-secondary)',
            dashed: true,
            bandColor: 'var(--chart-secondary-band)',
          },
        ])
      );
    }

    for (const [name, pts] of entries) {
      if (sysEntry && diaEntry && (name === sysEntry[0] || name === diaEntry[0])) {
        continue;
      }
      const last = pts[pts.length - 1];
      chartCards.push(
        renderChartCard(name, [
          {
            name,
            points: pts,
            refLow: last.numRefLow,
            refHigh: last.numRefHigh,
            color: 'var(--chart-primary)',
          },
        ])
      );
    }

    const chartsSection = el('section', { class: 'vitals-section' }, [
      el('h3', { class: 'vitals-section-title' }, 'Trends Over Time'),
      el('div', { class: 'vitals-charts-grid' }, chartCards),
    ]);

    contentArea.replaceChildren(latestSection, chartsSection);
  }

  function switchCategory(cat) {
    activeCategory = cat;
    renderCategory();
  }

  renderCategory();
}

/**
 * Compact trend widget for a single test name (reusable by the Patient portal).
 * @param {HTMLElement|null} targetEl - Optional container to mount into.
 * @param {Array<object>} results - `lab_results` rows.
 * @param {string} testName - Exact (case-insensitive) `test_name` to display.
 * @returns {HTMLElement}
 */
export function renderCompactTrend(targetEl, results, testName) {
  const normalizedTarget = String(testName || '').trim().toLowerCase();
  const matching = Array.isArray(results)
    ? results.filter(
        (r) => r?.test_name && r.test_name.trim().toLowerCase() === normalizedTarget
      )
    : [];

  const grouped = groupResultsByTest(matching);
  const firstEntry = Array.from(grouped.entries())[0];

  let node;
  if (!firstEntry || firstEntry[1].length === 0) {
    node = el('article', { class: 'vitals-compact-card' }, [
      el('h4', { class: 'vitals-latest-name' }, testName || 'Test'),
      el('p', { class: 'state-message' }, 'No readings yet.'),
    ]);
  } else {
    const [displayName, pts] = firstEntry;
    const latest = pts[pts.length - 1];
    const prev = pts.length >= 2 ? pts[pts.length - 2] : null;
    const status = getStatus(latest.numValue, latest.numRefLow, latest.numRefHigh);
    const trend = getTrend(latest.numValue, prev?.numValue);
    const readout = el(
      'span',
      { class: 'vitals-compact-date' },
      formatDate(latest.recorded_at) || ''
    );

    const svg = buildSvgChart({
      seriesList: [
        {
          name: displayName,
          points: pts,
          refLow: latest.numRefLow,
          refHigh: latest.numRefHigh,
          color: 'var(--chart-primary)',
        },
      ],
      width: 240,
      height: 88,
      compact: true,
      onSelectPoint: ({ point, status: ptStatus, dateStr }) => {
        const unitStr = point.unit ? ` ${point.unit}` : '';
        readout.textContent = `${point.numValue}${unitStr} (${ptStatus.label}) • ${dateStr}`;
      },
    });

    node = el('article', { class: 'vitals-compact-card' }, [
      el('div', { class: 'vitals-latest-top' }, [
        el('h4', { class: 'vitals-latest-name' }, displayName),
        el('span', { class: `badge ${status.badgeClass}` }, status.label),
      ]),
      el('div', { class: 'vitals-latest-value-row' }, [
        el('strong', { class: 'vitals-latest-value' }, [
          String(latest.numValue),
          latest.unit ? el('span', { class: 'vitals-latest-unit' }, ` ${latest.unit}`) : null,
        ]),
        el('span', { class: `vitals-trend ${trend.cls}` }, trend.symbol),
      ]),
      el('div', { class: 'vitals-svg-wrap' }, [svg]),
      readout,
    ]);
  }

  if (targetEl) {
    targetEl.replaceChildren(node);
  }
  return node;
}
