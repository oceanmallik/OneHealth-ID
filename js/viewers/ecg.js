/**
 * Zero-dependency Medical ECG Rhythm Strip Canvas Viewer.
 * Renders calibrated pink/red 1mm & 5mm ECG paper on a high-DPI <canvas>,
 * supports 25/50 mm/s sweep speeds and 5/10/20 mm/mV gains, horizontal scroll/drag,
 * live monitor Play/Pause sweep animation, R-peak auto-detection with BPM &
 * irregularity estimate, toggleable R-peak dots, and a 2-point measuring caliper.
 */
import { el, formatDate } from '../ui.js';

const cleanupRegistry = new WeakMap();

const PX_PER_MM = 5; // 1 mm = 5 CSS px; 5 mm bold square = 25 CSS px
const SPEED_OPTIONS = [25, 50]; // mm/s
const GAIN_OPTIONS = [5, 10, 20]; // mm/mV
const CANVAS_HEIGHT = 280;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Parse and validate ecg_data array from a medical_files row.
 * @param {unknown} raw
 * @returns {number[]}
 */
function parseSamples(raw) {
  let arr = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const nums = arr.map(Number);
  return nums.every(Number.isFinite) ? nums : nums.filter(Number.isFinite);
}

/**
 * Detect R-peaks using robust amplitude thresholding + 250ms refractory period.
 * Returns peak indices, estimated BPM, and irregularity flag (>15% RR variation).
 * @param {number[]} samples
 * @param {number} sampleRate
 * @returns {{ peaks: number[], bpm: number|null, irregular: boolean }}
 */
function analyzeRPeaks(samples, sampleRate) {
  if (!samples || samples.length < Math.max(10, Math.floor(sampleRate * 0.5))) {
    return { peaks: [], bpm: null, irregular: false };
  }

  // Estimate baseline via median to tolerate DC offset
  const sorted = [...samples].sort((a, b) => a - b);
  const baseline = sorted[Math.floor(sorted.length / 2)];
  const centered = samples.map((v) => v - baseline);

  const posSorted = centered.filter((v) => v > 0).sort((a, b) => a - b);
  if (posSorted.length === 0) {
    return { peaks: [], bpm: null, irregular: false };
  }

  const p98 = posSorted[Math.min(posSorted.length - 1, Math.floor(posSorted.length * 0.98))];
  const threshold = Math.max(0.18, p98 * 0.55);
  const refractory = Math.max(1, Math.round(0.25 * sampleRate));

  const peaks = [];
  for (let i = 1; i < centered.length - 1; i++) {
    if (centered[i] < threshold) continue;
    if (centered[i] >= centered[i - 1] && centered[i] >= centered[i + 1]) {
      const prevIdx = peaks[peaks.length - 1];
      if (prevIdx === undefined || i - prevIdx >= refractory) {
        peaks.push(i);
      } else if (centered[i] > centered[prevIdx]) {
        // Replace with taller peak inside the same QRS complex
        peaks[peaks.length - 1] = i;
      }
    }
  }

  if (peaks.length < 2) {
    return { peaks, bpm: null, irregular: false };
  }

  const rrIntervals = [];
  for (let i = 1; i < peaks.length; i++) {
    rrIntervals.push((peaks[i] - peaks[i - 1]) / sampleRate);
  }

  const meanRR = rrIntervals.reduce((acc, r) => acc + r, 0) / rrIntervals.length;
  if (meanRR <= 0) {
    return { peaks, bpm: null, irregular: false };
  }

  const bpm = Math.round(60 / meanRR);
  const maxRelDev = Math.max(...rrIntervals.map((r) => Math.abs(r - meanRR) / meanRR));
  const irregular = rrIntervals.length >= 2 && maxRelDev > 0.15;

  return { peaks, bpm, irregular };
}

/**
 * Initialize the ECG Rhythm Strip viewer inside `containerEl`.
 * Cleans up observers, animation frames, and listeners if called again on the same container.
 * @param {HTMLElement} containerEl
 * @param {Array<object>} ecgRecords - `medical_files` rows with `file_type === 'ecg'`.
 */
export function initEcgViewer(containerEl, ecgRecords) {
  if (!containerEl) return;

  const prevCleanup = cleanupRegistry.get(containerEl);
  if (typeof prevCleanup === 'function') {
    prevCleanup();
    cleanupRegistry.delete(containerEl);
  }

  const records = Array.isArray(ecgRecords)
    ? ecgRecords.filter((r) => r && r.file_type === 'ecg')
    : [];

  if (records.length === 0) {
    containerEl.replaceChildren(
      el('p', { class: 'state-message' }, 'No ECG recordings on file')
    );
    return;
  }

  const state = {
    selectedIndex: 0,
    speed: 25,
    gain: 10,
    scrollSec: 0,
    showPeaks: true,
    paperMode: 'monitor', // 'monitor' (dark lime HUD) | 'pink' (classic paper)
    playing: false,
    sweepSec: 0,
    caliperActive: false,
    caliperA: null, // { timeSec, mv }
    caliperB: null,
    samples: [],
    sampleRate: 250,
    totalSec: 0,
    analysis: { peaks: [], bpm: null, irregular: false },
  };

  let rafId = null;
  let lastFrameMs = null;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartScrollSec = 0;
  let cssWidth = 600;

  // Record selector when multiple ECGs exist
  const recordButtons = records.map((rec, idx) =>
    el(
      'button',
      {
        type: 'button',
        class: `angio-list-btn ${idx === 0 ? 'is-active' : ''}`,
        'aria-pressed': String(idx === 0),
        onClick: () => selectRecord(idx),
      },
      [
        el('span', { class: 'angio-list-title' }, rec.title || `ECG ${idx + 1}`),
        el('span', { class: 'angio-list-date' }, formatDate(rec.taken_at) || 'Date unknown'),
      ]
    )
  );

  const selectorBar =
    records.length > 1
      ? el('div', { class: 'angio-video-list', role: 'list', 'aria-label': 'ECG recordings' }, recordButtons)
      : null;

  // Header metadata + automated HR summary
  const titleEl = el('h4', { class: 'angio-meta-title' });
  const dateEl = el('span', { class: 'angio-meta-date' });
  const notesEl = el('p', { class: 'angio-meta-notes' });
  const hrBadgeEl = el('span', { class: 'badge badge-primary ecg-hr-badge' }, '-- bpm');
  const rhythmBadgeEl = el('span', { class: 'badge badge-neutral' }, 'Regularity --');
  const disclaimerEl = el(
    'span',
    { class: 'ecg-disclaimer' },
    'Automated estimate, not a diagnosis'
  );

  const metaBar = el('div', { class: 'ecg-meta-bar' }, [
    el('div', { class: 'ecg-meta-left' }, [
      el('div', { class: 'angio-meta-top' }, [
        el('span', { class: 'badge badge-primary' }, 'ECG'),
        dateEl,
      ]),
      titleEl,
      notesEl,
    ]),
    el('div', { class: 'ecg-hr-box' }, [
      el('div', { class: 'ecg-hr-badges' }, [hrBadgeEl, rhythmBadgeEl]),
      disclaimerEl,
    ]),
  ]);

  // Canvas & empty/error container
  const canvasEl = el('canvas', {
    class: 'ecg-canvas',
    'aria-label': 'ECG waveform rhythm strip',
  });
  const canvasErrorEl = el('p', { class: 'state-message state-message--error', hidden: true });
  const canvasWrap = el('div', { class: 'ecg-canvas-wrap' }, [canvasEl, canvasErrorEl]);

  // Controls
  const playBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, 'Play');
  const peaksBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'true' },
    'R-Peaks: On'
  );
  const paperBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Paper: Monitor'
  );
  const caliperBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Caliper Tool'
  );
  const clearCaliperBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', hidden: true },
    'Clear Caliper'
  );

  const speedButtons = SPEED_OPTIONS.map((spd) =>
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-outline btn-sm',
        'aria-pressed': String(spd === state.speed),
        onClick: () => {
          state.speed = spd;
          speedButtons.forEach((b, i) =>
            b.setAttribute('aria-pressed', String(SPEED_OPTIONS[i] === spd))
          );
          syncScrollbar();
          draw();
        },
      },
      `${spd} mm/s`
    )
  );

  const gainButtons = GAIN_OPTIONS.map((g) =>
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-outline btn-sm',
        'aria-pressed': String(g === state.gain),
        onClick: () => {
          state.gain = g;
          gainButtons.forEach((b, i) =>
            b.setAttribute('aria-pressed', String(GAIN_OPTIONS[i] === g))
          );
          draw();
        },
      },
      `${g} mm/mV`
    )
  );

  const scrollInput = el('input', {
    type: 'range',
    class: 'ecg-scrollbar',
    min: '0',
    max: '1000',
    step: '1',
    value: '0',
    'aria-label': 'Scroll horizontally through ECG recording',
  });
  const timeWindowLabel = el('span', { class: 'angio-time-readout' }, '0.00s / 0.00s');
  const caliperReadout = el('div', { class: 'ecg-caliper-readout', hidden: true });

  const controlsBar = el('div', { class: 'ecg-controls' }, [
    el('div', { class: 'ecg-scroll-row' }, [scrollInput, timeWindowLabel]),
    el('div', { class: 'ecg-toolbar' }, [
      el('div', { class: 'angio-btn-cluster' }, [playBtn, peaksBtn, paperBtn, caliperBtn, clearCaliperBtn]),
      el('div', { class: 'angio-btn-cluster' }, [
        el('span', { class: 'ecg-group-label' }, 'Speed:'),
        ...speedButtons,
      ]),
      el('div', { class: 'angio-btn-cluster' }, [
        el('span', { class: 'ecg-group-label' }, 'Gain:'),
        ...gainButtons,
      ]),
    ]),
    caliperReadout,
  ]);

  const stageWrap = el('div', { class: 'ecg-stage-wrap' }, [
    metaBar,
    canvasWrap,
    controlsBar,
  ]);

  containerEl.replaceChildren(el('div', { class: 'ecg-viewer' }, [selectorBar, stageWrap]));

  function getVisibleSeconds() {
    const pxPerSec = state.speed * PX_PER_MM;
    return pxPerSec > 0 ? cssWidth / pxPerSec : 1;
  }

  function getMaxScrollSec() {
    return Math.max(0, state.totalSec - getVisibleSeconds());
  }

  function syncScrollbar() {
    const maxScroll = getMaxScrollSec();
    state.scrollSec = clamp(state.scrollSec, 0, maxScroll);
    scrollInput.disabled = maxScroll <= 0.01;
    scrollInput.value = maxScroll > 0 ? String(Math.round((state.scrollSec / maxScroll) * 1000)) : '0';
    const visEnd = Math.min(state.totalSec, state.scrollSec + getVisibleSeconds());
    timeWindowLabel.textContent = `${state.scrollSec.toFixed(2)}s - ${visEnd.toFixed(2)}s / ${state.totalSec.toFixed(2)}s`;
  }

  function updateCaliperReadout() {
    clearCaliperBtn.hidden = !state.caliperA && !state.caliperB;

    if (!state.caliperActive && !state.caliperA) {
      caliperReadout.hidden = true;
      return;
    }

    caliperReadout.hidden = false;
    if (!state.caliperA) {
      caliperReadout.textContent = 'Caliper active: click first point on the ECG strip.';
      return;
    }
    if (!state.caliperB) {
      caliperReadout.textContent = `Point 1 set (${state.caliperA.timeSec.toFixed(3)}s, ${state.caliperA.mv.toFixed(2)} mV). Click second point.`;
      return;
    }

    const dtMs = Math.abs(state.caliperB.timeSec - state.caliperA.timeSec) * 1000;
    const dMv = state.caliperB.mv - state.caliperA.mv;
    const sign = dMv >= 0 ? '+' : '';
    caliperReadout.textContent = `Caliper measurement: ΔTime = ${dtMs.toFixed(0)} ms • ΔAmplitude = ${sign}${dMv.toFixed(2)} mV (|${Math.abs(dMv).toFixed(2)} mV|)`;
  }

  function resizeCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    cssWidth = Math.max(240, Math.floor(rect.width || 600));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvasEl.width = Math.floor(cssWidth * dpr);
    canvasEl.height = Math.floor(CANVAS_HEIGHT * dpr);
    canvasEl.style.width = `${cssWidth}px`;
    canvasEl.style.height = `${CANVAS_HEIGHT}px`;
    const ctx = canvasEl.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    syncScrollbar();
  }

  function drawPaperGrid(ctx, w, h) {
    const isMonitor = state.paperMode === 'monitor';
    ctx.fillStyle = isMonitor ? '#0A0C0B' : '#fff6f6';
    ctx.fillRect(0, 0, w, h);

    // 1 mm minor grid
    ctx.strokeStyle = isMonitor ? 'rgba(182, 242, 58, 0.10)' : 'rgba(239, 68, 68, 0.20)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let x = 0; x <= w; x += PX_PER_MM) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += PX_PER_MM) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();

    // 5 mm bold major grid
    const bigStep = PX_PER_MM * 5;
    ctx.strokeStyle = isMonitor ? 'rgba(182, 242, 58, 0.24)' : 'rgba(220, 38, 38, 0.50)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = 0; x <= w; x += bigStep) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += bigStep) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
  }

  function timeToX(timeSec) {
    return (timeSec - state.scrollSec) * state.speed * PX_PER_MM;
  }

  function mvToY(mv) {
    const midY = CANVAS_HEIGHT / 2;
    return midY - mv * state.gain * PX_PER_MM;
  }

  function drawWaveformSegment(ctx, startSec, endSec, pxPerSec) {
    const startIdx = Math.max(0, Math.floor(startSec * state.sampleRate));
    const endIdx = Math.min(state.samples.length - 1, Math.ceil(endSec * state.sampleRate));
    if (endIdx <= startIdx) return;

    ctx.beginPath();
    for (let i = startIdx; i <= endIdx; i++) {
      const t = i / state.sampleRate;
      const x = (t - state.scrollSec) * pxPerSec;
      const y = mvToY(state.samples[i]);
      if (i === startIdx) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  function draw() {
    const w = cssWidth;
    const h = CANVAS_HEIGHT;
    const ctx = canvasEl.getContext('2d');
    drawPaperGrid(ctx, w, h);

    if (state.samples.length === 0) return;

    const pxPerSec = state.speed * PX_PER_MM;
    const visStart = state.scrollSec;
    const visEnd = visStart + w / pxPerSec;

    const isMonitor = state.paperMode === 'monitor';
    ctx.strokeStyle = isMonitor ? '#B6F23A' : '#0f172a';
    ctx.lineWidth = 1.85;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (state.playing) {
      // Live sweeping cursor with an erase gap ahead of the sweep dot
      const sweepTime = state.sweepSec;
      const gapSec = 18 / pxPerSec;
      if (sweepTime > visStart) {
        drawWaveformSegment(ctx, visStart, Math.min(visEnd, sweepTime), pxPerSec);
      }
      if (sweepTime + gapSec < visEnd) {
        drawWaveformSegment(ctx, Math.max(visStart, sweepTime + gapSec), visEnd, pxPerSec);
      }

      const sweepIdx = clamp(
        Math.round(sweepTime * state.sampleRate),
        0,
        state.samples.length - 1
      );
      const sx = timeToX(sweepTime);
      const sy = mvToY(state.samples[sweepIdx]);
      if (sx >= 0 && sx <= w) {
        ctx.fillStyle = isMonitor ? '#ECEFED' : '#dc2626';
        ctx.beginPath();
        ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      drawWaveformSegment(ctx, visStart, visEnd, pxPerSec);
    }

    // R-peak dots
    if (state.showPeaks && state.analysis.peaks.length > 0) {
      for (const peakIdx of state.analysis.peaks) {
        const t = peakIdx / state.sampleRate;
        if (t < visStart || t > visEnd) continue;
        if (state.playing && t > state.sweepSec && t < state.sweepSec + 18 / pxPerSec) continue;

        const px = timeToX(t);
        const py = mvToY(state.samples[peakIdx]);
        ctx.fillStyle = isMonitor ? '#ECEFED' : '#0b6e84';
        ctx.strokeStyle = isMonitor ? '#0A0C0B' : '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Caliper points & measurement overlay
    const caliperColor = isMonitor ? '#FFB020' : '#1d4ed8';
    const drawCaliperMarker = (pt, label) => {
      if (!pt) return;
      const x = timeToX(pt.timeSec);
      const y = mvToY(pt.mv);
      if (x < -20 || x > w + 20) return;

      ctx.save();
      ctx.strokeStyle = caliperColor;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = caliperColor;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(label, clamp(x + 6, 4, w - 24), clamp(y - 8, 14, h - 8));
      ctx.restore();
    };

    if (state.caliperA && state.caliperB) {
      const x1 = timeToX(state.caliperA.timeSec);
      const x2 = timeToX(state.caliperB.timeSec);
      const y1 = mvToY(state.caliperA.mv);
      const y2 = mvToY(state.caliperB.mv);

      ctx.save();
      ctx.fillStyle = isMonitor ? 'rgba(255, 176, 32, 0.10)' : 'rgba(29, 78, 216, 0.08)';
      ctx.fillRect(Math.min(x1, x2), 0, Math.abs(x2 - x1), h);

      ctx.strokeStyle = caliperColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    drawCaliperMarker(state.caliperA, 'P1');
    drawCaliperMarker(state.caliperB, 'P2');
  }

  function stopPlayback() {
    state.playing = false;
    playBtn.textContent = 'Play';
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameMs = null;
  }

  function stepSweep(nowMs) {
    if (!state.playing) return;
    if (lastFrameMs === null) {
      lastFrameMs = nowMs;
    }
    const dtSec = Math.min(0.1, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;

    state.sweepSec += dtSec;
    if (state.sweepSec > state.totalSec) {
      state.sweepSec = 0;
      state.scrollSec = 0;
    }

    const visWidthSec = getVisibleSeconds();
    if (state.sweepSec > state.scrollSec + visWidthSec) {
      state.scrollSec = Math.min(getMaxScrollSec(), state.sweepSec);
    }

    syncScrollbar();
    draw();
    rafId = requestAnimationFrame(stepSweep);
  }

  function togglePlay() {
    if (state.samples.length === 0) return;
    if (state.playing) {
      stopPlayback();
      draw();
    } else {
      state.playing = true;
      playBtn.textContent = 'Pause';
      if (state.sweepSec < state.scrollSec || state.sweepSec > state.scrollSec + getVisibleSeconds()) {
        state.sweepSec = state.scrollSec;
      }
      lastFrameMs = null;
      rafId = requestAnimationFrame(stepSweep);
    }
  }

  function selectRecord(index) {
    const rec = records[index];
    if (!rec) return;

    stopPlayback();
    state.selectedIndex = index;
    state.scrollSec = 0;
    state.sweepSec = 0;
    state.caliperA = null;
    state.caliperB = null;

    recordButtons.forEach((btn, i) => {
      const active = i === index;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    titleEl.textContent = rec.title || 'ECG Rhythm Strip';
    dateEl.textContent = formatDate(rec.taken_at) || 'Date unknown';
    notesEl.textContent = rec.notes || '';
    notesEl.hidden = !rec.notes;

    const samples = parseSamples(rec.ecg_data);
    const rate = Number(rec.ecg_sample_rate) > 0 ? Number(rec.ecg_sample_rate) : 250;

    if (samples.length < 2) {
      state.samples = [];
      state.totalSec = 0;
      state.analysis = { peaks: [], bpm: null, irregular: false };
      canvasEl.hidden = true;
      canvasErrorEl.textContent = 'This ECG record does not contain valid waveform samples.';
      canvasErrorEl.hidden = false;
      hrBadgeEl.textContent = '-- bpm';
      rhythmBadgeEl.textContent = 'No data';
      rhythmBadgeEl.className = 'badge badge-neutral';
      updateCaliperReadout();
      return;
    }

    canvasEl.hidden = false;
    canvasErrorEl.hidden = true;
    state.samples = samples;
    state.sampleRate = rate;
    state.totalSec = (samples.length - 1) / rate;
    state.analysis = analyzeRPeaks(samples, rate);

    hrBadgeEl.textContent = state.analysis.bpm !== null ? `~${state.analysis.bpm} bpm` : '-- bpm';
    if (state.analysis.bpm === null) {
      rhythmBadgeEl.textContent = 'Too few beats';
      rhythmBadgeEl.className = 'badge badge-neutral';
    } else if (state.analysis.irregular) {
      rhythmBadgeEl.textContent = 'Irregular rhythm (>15% RR var.)';
      rhythmBadgeEl.className = 'badge badge-warning';
    } else {
      rhythmBadgeEl.textContent = 'Regular rhythm';
      rhythmBadgeEl.className = 'badge badge-success';
    }

    resizeCanvas();
    updateCaliperReadout();
    draw();
  }

  // Event handlers
  function onScrollInput() {
    const maxScroll = getMaxScrollSec();
    state.scrollSec = (Number(scrollInput.value) / 1000) * maxScroll;
    if (state.playing) {
      state.sweepSec = state.scrollSec;
    }
    syncScrollbar();
    draw();
  }

  function onPeaksToggle() {
    state.showPeaks = !state.showPeaks;
    peaksBtn.setAttribute('aria-pressed', String(state.showPeaks));
    peaksBtn.textContent = state.showPeaks ? 'R-Peaks: On' : 'R-Peaks: Off';
    draw();
  }

  function onPaperToggle() {
    state.paperMode = state.paperMode === 'monitor' ? 'pink' : 'monitor';
    const isPink = state.paperMode === 'pink';
    paperBtn.setAttribute('aria-pressed', String(isPink));
    paperBtn.textContent = isPink ? 'Paper: Classic Pink' : 'Paper: Monitor';
    canvasWrap.classList.toggle('is-pink-paper', isPink);
    draw();
  }

  function onCaliperToggle() {
    state.caliperActive = !state.caliperActive;
    caliperBtn.setAttribute('aria-pressed', String(state.caliperActive));
    canvasEl.classList.toggle('is-caliper', state.caliperActive);
    updateCaliperReadout();
  }

  function onClearCaliper() {
    state.caliperA = null;
    state.caliperB = null;
    updateCaliperReadout();
    draw();
  }

  function onCanvasPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (state.caliperActive) {
      const rect = canvasEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const timeSec = clamp(state.scrollSec + x / (state.speed * PX_PER_MM), 0, state.totalSec);
      const mv = (CANVAS_HEIGHT / 2 - y) / (state.gain * PX_PER_MM);

      if (!state.caliperA || (state.caliperA && state.caliperB)) {
        state.caliperA = { timeSec, mv };
        state.caliperB = null;
      } else {
        state.caliperB = { timeSec, mv };
      }
      updateCaliperReadout();
      draw();
      return;
    }

    isDragging = true;
    dragStartX = e.clientX;
    dragStartScrollSec = state.scrollSec;
    canvasEl.setPointerCapture(e.pointerId);
    canvasEl.classList.add('is-dragging');
  }

  function onCanvasPointerMove(e) {
    if (!isDragging) return;
    const dx = e.clientX - dragStartX;
    const dSec = dx / (state.speed * PX_PER_MM);
    state.scrollSec = clamp(dragStartScrollSec - dSec, 0, getMaxScrollSec());
    syncScrollbar();
    draw();
  }

  function onCanvasPointerUp() {
    if (!isDragging) return;
    isDragging = false;
    canvasEl.classList.remove('is-dragging');
  }

  function onWindowResize() {
    resizeCanvas();
    draw();
  }

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          resizeCanvas();
          draw();
        })
      : null;
  if (resizeObserver) {
    resizeObserver.observe(canvasWrap);
  }

  playBtn.addEventListener('click', togglePlay);
  peaksBtn.addEventListener('click', onPeaksToggle);
  paperBtn.addEventListener('click', onPaperToggle);
  caliperBtn.addEventListener('click', onCaliperToggle);
  clearCaliperBtn.addEventListener('click', onClearCaliper);
  scrollInput.addEventListener('input', onScrollInput);

  canvasEl.addEventListener('pointerdown', onCanvasPointerDown);
  canvasEl.addEventListener('pointermove', onCanvasPointerMove);
  canvasEl.addEventListener('pointerup', onCanvasPointerUp);
  canvasEl.addEventListener('pointercancel', onCanvasPointerUp);
  window.addEventListener('resize', onWindowResize);

  const cleanup = () => {
    stopPlayback();
    if (resizeObserver) resizeObserver.disconnect();
    playBtn.removeEventListener('click', togglePlay);
    peaksBtn.removeEventListener('click', onPeaksToggle);
    paperBtn.removeEventListener('click', onPaperToggle);
    caliperBtn.removeEventListener('click', onCaliperToggle);
    clearCaliperBtn.removeEventListener('click', onClearCaliper);
    scrollInput.removeEventListener('input', onScrollInput);

    canvasEl.removeEventListener('pointerdown', onCanvasPointerDown);
    canvasEl.removeEventListener('pointermove', onCanvasPointerMove);
    canvasEl.removeEventListener('pointerup', onCanvasPointerUp);
    canvasEl.removeEventListener('pointercancel', onCanvasPointerUp);
    window.removeEventListener('resize', onWindowResize);
  };

  cleanupRegistry.set(containerEl, cleanup);
  selectRecord(0);
}
