/**
 * Zero-dependency X-Ray & Ultrasound Radiology Viewer.
 * Supports multi-image thumbnail selection, signed URL loading with spinner/error,
 * mouse wheel & touch pinch-to-zoom, pointer drag pan, double-click reset,
 * brightness/contrast/invert filters, 90° rotation, horizontal/vertical flip,
 * and fullscreen mode. Cleans up all listeners when re-initialized on a container.
 */
import { getSignedUrl } from '../api.js';
import { el, formatDate } from '../ui.js';

const cleanupRegistry = new WeakMap();

const FILE_TYPE_LABELS = {
  xray: 'X-Ray',
  ultrasound: 'Ultrasound',
};

/**
 * Clamp a number between min and max.
 */
function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Euclidean distance between two pointer positions.
 */
function pointerDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Initialize the X-Ray / Ultrasound viewer inside `containerEl`.
 * Automatically cleans up any prior viewer listeners bound to `containerEl`.
 * @param {HTMLElement} containerEl
 * @param {Array<object>} files - `medical_files` rows (filtered to 'xray' | 'ultrasound').
 */
export function initXrayViewer(containerEl, files) {
  if (!containerEl) return;

  const previousCleanup = cleanupRegistry.get(containerEl);
  if (typeof previousCleanup === 'function') {
    previousCleanup();
    cleanupRegistry.delete(containerEl);
  }

  const scanFiles = Array.isArray(files)
    ? files.filter((f) => f && (f.file_type === 'xray' || f.file_type === 'ultrasound'))
    : [];

  if (scanFiles.length === 0) {
    containerEl.replaceChildren(
      el('p', { class: 'state-message xray-empty-state' }, 'No X-ray or ultrasound on file')
    );
    return;
  }

  // Viewer transform & filter state
  const state = {
    selectedIndex: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    brightness: 100,
    contrast: 100,
    invert: false,
    loadSeq: 0,
  };

  const urlCache = new Map();
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastPointerPos = null;
  let destroyed = false;

  // Root viewer elements
  const titleEl = el('h4', { class: 'xray-meta-title' });
  const dateEl = el('span', { class: 'xray-meta-date' });
  const typeBadgeEl = el('span', { class: 'badge badge-primary' });
  const notesEl = el('p', { class: 'xray-meta-notes' });

  const metaHeader = el('div', { class: 'xray-meta-bar' }, [
    el('div', { class: 'xray-meta-main' }, [
      el('div', { class: 'xray-meta-top' }, [typeBadgeEl, dateEl]),
      titleEl,
      notesEl,
    ]),
  ]);

  const imgEl = el('img', {
    class: 'xray-image',
    alt: 'Medical scan',
    draggable: 'false',
  });

  const spinnerOverlay = el('div', { class: 'xray-overlay xray-loading', hidden: true }, [
    el('div', { class: 'xray-spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'xray-overlay-text' }, 'Loading scan...'),
  ]);

  const errorTextEl = el('p', { class: 'xray-overlay-text' }, 'Could not load scan image.');
  const retryBtn = el('button', { type: 'button', class: 'btn btn-outline btn-sm' }, 'Retry');
  const fallbackLink = el(
    'a',
    {
      class: 'btn btn-secondary btn-sm',
      target: '_blank',
      rel: 'noopener noreferrer',
      hidden: true,
    },
    'Open original file'
  );
  const errorOverlay = el('div', { class: 'xray-overlay xray-error', hidden: true }, [
    errorTextEl,
    el('div', { class: 'xray-error-actions' }, [retryBtn, fallbackLink]),
  ]);

  const zoomReadout = el('span', { class: 'xray-zoom-badge' }, '100%');

  const viewportEl = el(
    'div',
    {
      class: 'xray-viewport',
      tabindex: '0',
      'aria-label': 'Scan image viewport. Drag to pan, scroll or pinch to zoom, double-click to reset.',
    },
    [imgEl, spinnerOverlay, errorOverlay, zoomReadout]
  );

  // Filter & transform controls
  const brightnessVal = el('span', { class: 'xray-slider-val' }, '100%');
  const brightnessInput = el('input', {
    type: 'range',
    class: 'xray-slider',
    min: '40',
    max: '220',
    value: '100',
    'aria-label': 'Brightness',
  });

  const contrastVal = el('span', { class: 'xray-slider-val' }, '100%');
  const contrastInput = el('input', {
    type: 'range',
    class: 'xray-slider',
    min: '40',
    max: '260',
    value: '100',
    'aria-label': 'Contrast',
  });

  const invertBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Invert'
  );
  const rotateBtn = el('button', { type: 'button', class: 'btn btn-outline btn-sm' }, 'Rotate 90°');
  const flipHBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Flip H'
  );
  const flipVBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Flip V'
  );
  const zoomInBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-label': 'Zoom in' },
    '+'
  );
  const zoomOutBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-label': 'Zoom out' },
    '−'
  );
  const resetBtn = el('button', { type: 'button', class: 'btn btn-secondary btn-sm' }, 'Reset');
  const fullscreenBtn = el(
    'button',
    { type: 'button', class: 'btn btn-primary btn-sm' },
    'Fullscreen'
  );

  const controlsBar = el('div', { class: 'xray-controls' }, [
    el('div', { class: 'xray-sliders' }, [
      el('label', { class: 'xray-slider-group' }, [
        el('span', { class: 'xray-slider-label' }, ['Brightness ', brightnessVal]),
        brightnessInput,
      ]),
      el('label', { class: 'xray-slider-group' }, [
        el('span', { class: 'xray-slider-label' }, ['Contrast ', contrastVal]),
        contrastInput,
      ]),
    ]),
    el('div', { class: 'xray-btn-group' }, [
      zoomOutBtn,
      zoomInBtn,
      invertBtn,
      rotateBtn,
      flipHBtn,
      flipVBtn,
      resetBtn,
      fullscreenBtn,
    ]),
  ]);

  // Thumbnail strip
  const thumbButtons = scanFiles.map((file, index) => {
    const label = FILE_TYPE_LABELS[file.file_type] || 'Scan';
    const thumbImg = el('img', {
      class: 'xray-thumb-img',
      alt: '',
      loading: 'lazy',
      hidden: true,
    });
    const thumbPlaceholder = el('span', { class: 'xray-thumb-placeholder' }, label);

    if (file.storage_path) {
      getSignedUrl(file.storage_path)
        .then(({ data }) => {
          if (destroyed || !data) return;
          urlCache.set(file.storage_path, data);
          thumbImg.src = data;
          thumbImg.onload = () => {
            thumbImg.hidden = false;
            thumbPlaceholder.hidden = true;
          };
        })
        .catch(() => {});
    }

    return el(
      'button',
      {
        type: 'button',
        class: 'xray-thumb-btn',
        'aria-pressed': String(index === 0),
        onClick: () => selectScan(index),
      },
      [
        el('div', { class: 'xray-thumb-preview' }, [thumbPlaceholder, thumbImg]),
        el('div', { class: 'xray-thumb-text' }, [
          el('span', { class: 'xray-thumb-title' }, file.title || label),
          el('span', { class: 'xray-thumb-date' }, formatDate(file.taken_at) || 'Date unknown'),
        ]),
      ]
    );
  });

  const thumbStrip = el(
    'div',
    { class: 'xray-thumb-strip', role: 'list', 'aria-label': 'Available scans' },
    thumbButtons
  );

  const stageWrap = el('div', { class: 'xray-stage-wrap' }, [
    metaHeader,
    viewportEl,
    controlsBar,
  ]);

  const viewerRoot = el('div', { class: 'xray-viewer' }, [thumbStrip, stageWrap]);
  containerEl.replaceChildren(viewerRoot);

  function applyVisualState() {
    const sx = state.flipX ? -1 : 1;
    const sy = state.flipY ? -1 : 1;
    imgEl.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom}) rotate(${state.rotation}deg) scale(${sx}, ${sy})`;
    imgEl.style.filter = `brightness(${state.brightness}%) contrast(${state.contrast}%) invert(${state.invert ? 100 : 0}%)`;

    zoomReadout.textContent = `${Math.round(state.zoom * 100)}%`;
    brightnessVal.textContent = `${state.brightness}%`;
    contrastVal.textContent = `${state.contrast}%`;
    brightnessInput.value = String(state.brightness);
    contrastInput.value = String(state.contrast);
    invertBtn.setAttribute('aria-pressed', String(state.invert));
    flipHBtn.setAttribute('aria-pressed', String(state.flipX));
    flipVBtn.setAttribute('aria-pressed', String(state.flipY));
  }

  function resetPanZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyVisualState();
  }

  function resetAll() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    state.rotation = 0;
    state.flipX = false;
    state.flipY = false;
    state.brightness = 100;
    state.contrast = 100;
    state.invert = false;
    applyVisualState();
  }

  async function selectScan(index) {
    const file = scanFiles[index];
    if (!file) return;

    state.selectedIndex = index;
    const seq = ++state.loadSeq;

    thumbButtons.forEach((btn, i) => {
      const active = i === index;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    });

    const typeLabel = FILE_TYPE_LABELS[file.file_type] || 'Scan';
    typeBadgeEl.textContent = typeLabel;
    titleEl.textContent = file.title || typeLabel;
    dateEl.textContent = formatDate(file.taken_at) || 'Date unknown';
    notesEl.textContent = file.notes || '';
    notesEl.hidden = !file.notes;

    resetAll();

    imgEl.hidden = true;
    errorOverlay.hidden = true;
    fallbackLink.hidden = true;
    spinnerOverlay.hidden = false;

    if (!file.storage_path) {
      spinnerOverlay.hidden = true;
      errorTextEl.textContent = 'This scan record has no file path.';
      errorOverlay.hidden = false;
      return;
    }

    let signedUrl = urlCache.get(file.storage_path);
    if (!signedUrl) {
      const { data, error } = await getSignedUrl(file.storage_path);
      if (destroyed || seq !== state.loadSeq) return;
      if (error || !data) {
        spinnerOverlay.hidden = true;
        errorTextEl.textContent = error?.message || 'Could not load scan URL.';
        errorOverlay.hidden = false;
        return;
      }
      signedUrl = data;
      urlCache.set(file.storage_path, signedUrl);
    }

    imgEl.alt = file.title || typeLabel;
    imgEl.onload = () => {
      if (destroyed || seq !== state.loadSeq) return;
      spinnerOverlay.hidden = true;
      errorOverlay.hidden = true;
      imgEl.hidden = false;
    };
    imgEl.onerror = () => {
      if (destroyed || seq !== state.loadSeq) return;
      spinnerOverlay.hidden = true;
      imgEl.hidden = true;
      errorTextEl.textContent = 'Could not display this file as an image.';
      fallbackLink.href = signedUrl;
      fallbackLink.hidden = false;
      errorOverlay.hidden = false;
    };
    imgEl.src = signedUrl;
  }

  // Viewport interaction handlers (wheel zoom, pointer drag pan, pinch zoom, dblclick reset)
  function onWheel(e) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = clamp(state.zoom * factor, 0.5, 6);
    if (nextZoom === state.zoom) return;

    const rect = viewportEl.getBoundingClientRect();
    const offsetX = e.clientX - (rect.left + rect.width / 2);
    const offsetY = e.clientY - (rect.top + rect.height / 2);
    const ratio = nextZoom / state.zoom;

    state.panX = offsetX - (offsetX - state.panX) * ratio;
    state.panY = offsetY - (offsetY - state.panY) * ratio;
    state.zoom = nextZoom;
    applyVisualState();
  }

  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    viewportEl.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      lastPointerPos = { x: e.clientX, y: e.clientY };
      viewportEl.classList.add('is-dragging');
    } else if (activePointers.size === 2) {
      const [p1, p2] = Array.from(activePointers.values());
      pinchStartDist = pointerDistance(p1, p2);
      pinchStartZoom = state.zoom;
      lastPointerPos = null;
    }
  }

  function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1 && lastPointerPos) {
      const dx = e.clientX - lastPointerPos.x;
      const dy = e.clientY - lastPointerPos.y;
      state.panX += dx;
      state.panY += dy;
      lastPointerPos = { x: e.clientX, y: e.clientY };
      applyVisualState();
    } else if (activePointers.size === 2 && pinchStartDist > 0) {
      const [p1, p2] = Array.from(activePointers.values());
      const dist = pointerDistance(p1, p2);
      state.zoom = clamp(pinchStartZoom * (dist / pinchStartDist), 0.5, 6);
      applyVisualState();
    }
  }

  function onPointerUpOrCancel(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 1) {
      const [remaining] = Array.from(activePointers.values());
      lastPointerPos = { ...remaining };
    } else {
      lastPointerPos = null;
      pinchStartDist = 0;
      viewportEl.classList.remove('is-dragging');
    }
  }

  function onDoubleClick(e) {
    e.preventDefault();
    resetPanZoom();
  }

  function onBrightnessInput() {
    state.brightness = Number(brightnessInput.value) || 100;
    applyVisualState();
  }

  function onContrastInput() {
    state.contrast = Number(contrastInput.value) || 100;
    applyVisualState();
  }

  function onInvertClick() {
    state.invert = !state.invert;
    applyVisualState();
  }

  function onRotateClick() {
    state.rotation = (state.rotation + 90) % 360;
    applyVisualState();
  }

  function onFlipHClick() {
    state.flipX = !state.flipX;
    applyVisualState();
  }

  function onFlipVClick() {
    state.flipY = !state.flipY;
    applyVisualState();
  }

  function onZoomInClick() {
    state.zoom = clamp(state.zoom * 1.25, 0.5, 6);
    applyVisualState();
  }

  function onZoomOutClick() {
    state.zoom = clamp(state.zoom * 0.8, 0.5, 6);
    applyVisualState();
  }

  function onRetryClick() {
    const file = scanFiles[state.selectedIndex];
    if (file?.storage_path) {
      urlCache.delete(file.storage_path);
    }
    selectScan(state.selectedIndex);
  }

  async function onFullscreenClick() {
    try {
      if (document.fullscreenElement === stageWrap) {
        await document.exitFullscreen();
      } else if (stageWrap.requestFullscreen) {
        await stageWrap.requestFullscreen();
      }
    } catch (err) {
      console.error('Fullscreen toggle failed:', err);
    }
  }

  function onFullscreenChange() {
    const isFull = document.fullscreenElement === stageWrap;
    fullscreenBtn.textContent = isFull ? 'Exit Fullscreen' : 'Fullscreen';
    stageWrap.classList.toggle('is-fullscreen', isFull);
  }

  viewportEl.addEventListener('wheel', onWheel, { passive: false });
  viewportEl.addEventListener('pointerdown', onPointerDown);
  viewportEl.addEventListener('pointermove', onPointerMove);
  viewportEl.addEventListener('pointerup', onPointerUpOrCancel);
  viewportEl.addEventListener('pointercancel', onPointerUpOrCancel);
  viewportEl.addEventListener('dblclick', onDoubleClick);

  brightnessInput.addEventListener('input', onBrightnessInput);
  contrastInput.addEventListener('input', onContrastInput);
  invertBtn.addEventListener('click', onInvertClick);
  rotateBtn.addEventListener('click', onRotateClick);
  flipHBtn.addEventListener('click', onFlipHClick);
  flipVBtn.addEventListener('click', onFlipVClick);
  zoomInBtn.addEventListener('click', onZoomInClick);
  zoomOutBtn.addEventListener('click', onZoomOutClick);
  resetBtn.addEventListener('click', resetAll);
  retryBtn.addEventListener('click', onRetryClick);
  fullscreenBtn.addEventListener('click', onFullscreenClick);
  document.addEventListener('fullscreenchange', onFullscreenChange);

  const cleanup = () => {
    destroyed = true;
    viewportEl.removeEventListener('wheel', onWheel);
    viewportEl.removeEventListener('pointerdown', onPointerDown);
    viewportEl.removeEventListener('pointermove', onPointerMove);
    viewportEl.removeEventListener('pointerup', onPointerUpOrCancel);
    viewportEl.removeEventListener('pointercancel', onPointerUpOrCancel);
    viewportEl.removeEventListener('dblclick', onDoubleClick);

    brightnessInput.removeEventListener('input', onBrightnessInput);
    contrastInput.removeEventListener('input', onContrastInput);
    invertBtn.removeEventListener('click', onInvertClick);
    rotateBtn.removeEventListener('click', onRotateClick);
    flipHBtn.removeEventListener('click', onFlipHClick);
    flipVBtn.removeEventListener('click', onFlipVClick);
    zoomInBtn.removeEventListener('click', onZoomInClick);
    zoomOutBtn.removeEventListener('click', onZoomOutClick);
    resetBtn.removeEventListener('click', resetAll);
    retryBtn.removeEventListener('click', onRetryClick);
    fullscreenBtn.removeEventListener('click', onFullscreenClick);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
  };

  cleanupRegistry.set(containerEl, cleanup);
  selectScan(0);
}
