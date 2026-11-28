/**
 * Zero-dependency Heart Angiogram Video Player.
 * Built around an HTML5 <video> element with signed URL loading, speed presets,
 * 25fps frame-stepping (0.04s), scrub bar, loop toggle, CSS brightness/contrast/invert,
 * PNG canvas snapshot, wheel/button zoom, drag pan, fullscreen, and keyboard shortcuts.
 * Completely independent from xray.js; cleans up listeners when re-initialized.
 */
import { getSignedUrl } from '../api.js';
import { el, formatDate, toast } from '../ui.js';

const cleanupRegistry = new WeakMap();
const FRAME_STEP_SECONDS = 0.04; // Assumes ~25 fps
const SPEED_OPTIONS = [0.25, 0.5, 1, 2];

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function formatVideoTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toFixed(2).padStart(5, '0')}`;
}

function pointerDist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Initialize the Heart Angiogram player inside `containerEl`.
 * Automatically cleans up any prior player bound to `containerEl`.
 * @param {HTMLElement} containerEl
 * @param {Array<object>} files - `medical_files` rows (filtered to 'angiogram').
 */
export function initAngiogramViewer(containerEl, files) {
  if (!containerEl) return;

  const prevCleanup = cleanupRegistry.get(containerEl);
  if (typeof prevCleanup === 'function') {
    prevCleanup();
    cleanupRegistry.delete(containerEl);
  }

  const angioFiles = Array.isArray(files)
    ? files.filter((f) => f && f.file_type === 'angiogram')
    : [];

  if (angioFiles.length === 0) {
    containerEl.replaceChildren(
      el('p', { class: 'state-message' }, 'No heart angiogram on file')
    );
    return;
  }

  const state = {
    selectedIndex: 0,
    speed: 1,
    loop: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    brightness: 100,
    contrast: 100,
    invert: false,
    isScrubbing: false,
    loadSeq: 0,
  };

  const urlCache = new Map();
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastPointer = null;
  let destroyed = false;

  // Metadata elements
  const titleEl = el('h4', { class: 'angio-meta-title' });
  const dateEl = el('span', { class: 'angio-meta-date' });
  const notesEl = el('p', { class: 'angio-meta-notes' });

  const metaHeader = el('div', { class: 'angio-meta-bar' }, [
    el('div', { class: 'angio-meta-top' }, [
      el('span', { class: 'badge badge-warning' }, 'Angiogram'),
      dateEl,
    ]),
    titleEl,
    notesEl,
  ]);

  // Video element (muted by default, playsinline for mobile)
  const videoEl = el('video', {
    class: 'angio-video',
    muted: '',
    playsinline: '',
    'webkit-playsinline': '',
    preload: 'metadata',
    crossorigin: 'anonymous',
  });
  videoEl.muted = true;
  videoEl.playsInline = true;

  const spinnerOverlay = el('div', { class: 'xray-overlay', hidden: true }, [
    el('div', { class: 'xray-spinner', 'aria-hidden': 'true' }),
    el('span', { class: 'xray-overlay-text' }, 'Loading angiogram video...'),
  ]);

  const errorTextEl = el('p', { class: 'xray-overlay-text' }, 'Could not load angiogram video.');
  const retryBtn = el('button', { type: 'button', class: 'btn btn-outline btn-sm' }, 'Retry');
  const fallbackLink = el(
    'a',
    {
      class: 'btn btn-secondary btn-sm',
      target: '_blank',
      rel: 'noopener noreferrer',
      hidden: true,
    },
    'Open original video'
  );
  const errorOverlay = el('div', { class: 'xray-overlay', hidden: true }, [
    errorTextEl,
    el('div', { class: 'xray-error-actions' }, [retryBtn, fallbackLink]),
  ]);

  const zoomBadge = el('span', { class: 'xray-zoom-badge' }, '100%');

  const viewportEl = el(
    'div',
    {
      class: 'angio-viewport',
      tabindex: '0',
      'aria-label':
        'Angiogram video viewport. Space to play or pause, Left/Right arrows to step frames, +/- or scroll to zoom, drag to pan.',
    },
    [videoEl, spinnerOverlay, errorOverlay, zoomBadge]
  );

  // Playback & timeline controls
  const playBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, 'Play');
  const prevFrameBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', title: 'Previous frame (-0.04s)' },
    '◀ Frame'
  );
  const nextFrameBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', title: 'Next frame (+0.04s)' },
    'Frame ▶'
  );
  const loopBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-pressed': 'false' },
    'Loop: Off'
  );

  const scrubInput = el('input', {
    type: 'range',
    class: 'angio-scrub',
    min: '0',
    max: '1000',
    step: '1',
    value: '0',
    'aria-label': 'Seek video position',
  });
  const timeReadout = el('span', { class: 'angio-time-readout' }, '0:00.00 / 0:00.00');

  const speedButtons = SPEED_OPTIONS.map((rate) =>
    el(
      'button',
      {
        type: 'button',
        class: 'btn btn-outline btn-sm',
        'aria-pressed': String(rate === state.speed),
        onClick: () => setPlaybackSpeed(rate),
      },
      `${rate}x`
    )
  );

  // Filter & zoom controls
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
  const zoomOutBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-label': 'Zoom out' },
    '−'
  );
  const zoomInBtn = el(
    'button',
    { type: 'button', class: 'btn btn-outline btn-sm', 'aria-label': 'Zoom in' },
    '+'
  );
  const resetViewBtn = el(
    'button',
    { type: 'button', class: 'btn btn-secondary btn-sm' },
    'Reset View'
  );
  const snapshotBtn = el(
    'button',
    { type: 'button', class: 'btn btn-secondary btn-sm' },
    'Snapshot'
  );
  const fullscreenBtn = el(
    'button',
    { type: 'button', class: 'btn btn-primary btn-sm' },
    'Fullscreen'
  );

  const controlsWrap = el('div', { class: 'angio-controls' }, [
    el('div', { class: 'angio-scrub-row' }, [scrubInput, timeReadout]),
    el('div', { class: 'angio-toolbar' }, [
      el('div', { class: 'angio-btn-cluster' }, [playBtn, prevFrameBtn, nextFrameBtn, loopBtn]),
      el('div', { class: 'angio-btn-cluster' }, speedButtons),
    ]),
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
      resetViewBtn,
      snapshotBtn,
      fullscreenBtn,
    ]),
    el(
      'p',
      { class: 'angio-shortcut-hint' },
      'Shortcuts (when player focused): Space Play/Pause • ←/→ Step Frame • +/− Zoom'
    ),
  ]);

  const stageWrap = el('div', { class: 'angio-stage-wrap', tabindex: '-1' }, [
    metaHeader,
    viewportEl,
    controlsWrap,
  ]);

  // Multi-video list (rendered when > 1 angiogram exists)
  const listButtons = angioFiles.map((file, idx) =>
    el(
      'button',
      {
        type: 'button',
        class: `angio-list-btn ${idx === 0 ? 'is-active' : ''}`,
        'aria-pressed': String(idx === 0),
        onClick: () => selectVideo(idx),
      },
      [
        el('span', { class: 'angio-list-title' }, file.title || `Angiogram ${idx + 1}`),
        el('span', { class: 'angio-list-date' }, formatDate(file.taken_at) || 'Date unknown'),
      ]
    )
  );

  const videoListEl =
    angioFiles.length > 1
      ? el('div', { class: 'angio-video-list', role: 'list', 'aria-label': 'Angiogram recordings' }, listButtons)
      : null;

  containerEl.replaceChildren(
    el('div', { class: 'angio-viewer' }, [videoListEl, stageWrap])
  );

  function applyVisualState() {
    videoEl.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    videoEl.style.filter = `brightness(${state.brightness}%) contrast(${state.contrast}%) invert(${state.invert ? 100 : 0}%)`;

    zoomBadge.textContent = `${Math.round(state.zoom * 100)}%`;
    brightnessVal.textContent = `${state.brightness}%`;
    contrastVal.textContent = `${state.contrast}%`;
    brightnessInput.value = String(state.brightness);
    contrastInput.value = String(state.contrast);
    invertBtn.setAttribute('aria-pressed', String(state.invert));
  }

  function updateTimeDisplay() {
    const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    const cur = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    timeReadout.textContent = `${formatVideoTime(cur)} / ${formatVideoTime(dur)}`;
    if (!state.isScrubbing && dur > 0) {
      scrubInput.value = String(Math.round((cur / dur) * 1000));
    } else if (dur <= 0) {
      scrubInput.value = '0';
    }
  }

  function updatePlayButton() {
    playBtn.textContent = videoEl.paused || videoEl.ended ? 'Play' : 'Pause';
  }

  function setPlaybackSpeed(rate) {
    state.speed = rate;
    videoEl.playbackRate = rate;
    speedButtons.forEach((btn, i) => {
      btn.setAttribute('aria-pressed', String(SPEED_OPTIONS[i] === rate));
    });
  }

  function togglePlayPause() {
    if (videoEl.readyState < 1 && !videoEl.src) return;
    if (videoEl.paused || videoEl.ended) {
      videoEl.play().catch((err) => {
        console.error('Video play failed:', err);
        toast('Could not play video.', 'error');
      });
    } else {
      videoEl.pause();
    }
  }

  function stepFrame(direction) {
    if (!Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
    if (!videoEl.paused) videoEl.pause();
    const target = clamp(
      videoEl.currentTime + direction * FRAME_STEP_SECONDS,
      0,
      videoEl.duration
    );
    videoEl.currentTime = target;
    updateTimeDisplay();
  }

  function resetView() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    state.brightness = 100;
    state.contrast = 100;
    state.invert = false;
    applyVisualState();
  }

  function takeSnapshot() {
    if (!videoEl.videoWidth || !videoEl.videoHeight) {
      toast('Video frame is not ready yet.', 'warning');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.filter = `brightness(${state.brightness}%) contrast(${state.contrast}%) invert(${state.invert ? 100 : 0}%)`;

    try {
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const file = angioFiles[state.selectedIndex];
      const base = (file?.title || 'angiogram').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const link = document.createElement('a');
      link.download = `${base}-frame-${videoEl.currentTime.toFixed(2)}s.png`;
      link.href = dataUrl;
      link.click();
      toast('Frame snapshot downloaded.', 'success');
    } catch (err) {
      console.error('Snapshot export error:', err);
      toast('Could not export frame snapshot (browser CORS restriction).', 'error');
    }
  }

  async function selectVideo(index) {
    const file = angioFiles[index];
    if (!file) return;

    state.selectedIndex = index;
    const seq = ++state.loadSeq;

    listButtons.forEach((btn, i) => {
      const active = i === index;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    titleEl.textContent = file.title || 'Heart Angiogram';
    dateEl.textContent = formatDate(file.taken_at) || 'Date unknown';
    notesEl.textContent = file.notes || '';
    notesEl.hidden = !file.notes;

    resetView();
    videoEl.pause();
    scrubInput.value = '0';
    timeReadout.textContent = '0:00.00 / 0:00.00';
    updatePlayButton();

    errorOverlay.hidden = true;
    fallbackLink.hidden = true;
    spinnerOverlay.hidden = false;

    if (!file.storage_path) {
      spinnerOverlay.hidden = true;
      errorTextEl.textContent = 'This angiogram record has no video file path.';
      errorOverlay.hidden = false;
      return;
    }

    let signedUrl = urlCache.get(file.storage_path);
    if (!signedUrl) {
      const { data, error } = await getSignedUrl(file.storage_path);
      if (destroyed || seq !== state.loadSeq) return;
      if (error || !data) {
        spinnerOverlay.hidden = true;
        errorTextEl.textContent = error?.message || 'Could not load angiogram URL.';
        errorOverlay.hidden = false;
        return;
      }
      signedUrl = data;
      urlCache.set(file.storage_path, signedUrl);
    }

    fallbackLink.href = signedUrl;
    videoEl.src = signedUrl;
    videoEl.load();
  }

  // Video event handlers
  function onLoadedMetadata() {
    spinnerOverlay.hidden = true;
    errorOverlay.hidden = true;
    videoEl.playbackRate = state.speed;
    videoEl.loop = state.loop;
    updateTimeDisplay();
    updatePlayButton();
  }

  function onCanPlay() {
    spinnerOverlay.hidden = true;
  }

  function onWaiting() {
    spinnerOverlay.hidden = false;
  }

  function onPlaying() {
    spinnerOverlay.hidden = true;
    updatePlayButton();
  }

  function onVideoError() {
    if (!videoEl.getAttribute('src')) return;
    spinnerOverlay.hidden = true;
    errorTextEl.textContent = 'Could not play this angiogram video.';
    fallbackLink.hidden = false;
    errorOverlay.hidden = false;
  }

  // Pan & Zoom handlers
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
    viewportEl.focus({ preventScroll: true });
    viewportEl.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      lastPointer = { x: e.clientX, y: e.clientY };
      viewportEl.classList.add('is-dragging');
    } else if (activePointers.size === 2) {
      const [p1, p2] = Array.from(activePointers.values());
      pinchStartDist = pointerDist(p1, p2);
      pinchStartZoom = state.zoom;
      lastPointer = null;
    }
  }

  function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1 && lastPointer) {
      state.panX += e.clientX - lastPointer.x;
      state.panY += e.clientY - lastPointer.y;
      lastPointer = { x: e.clientX, y: e.clientY };
      applyVisualState();
    } else if (activePointers.size === 2 && pinchStartDist > 0) {
      const [p1, p2] = Array.from(activePointers.values());
      state.zoom = clamp(pinchStartZoom * (pointerDist(p1, p2) / pinchStartDist), 0.5, 6);
      applyVisualState();
    }
  }

  function onPointerUpOrCancel(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 1) {
      const [remaining] = Array.from(activePointers.values());
      lastPointer = { ...remaining };
    } else {
      lastPointer = null;
      pinchStartDist = 0;
      viewportEl.classList.remove('is-dragging');
    }
  }

  function onDoubleClick(e) {
    e.preventDefault();
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyVisualState();
  }

  function onKeyDown(e) {
    const active = document.activeElement;
    const isFocusedInStage =
      stageWrap.contains(active) || document.fullscreenElement === stageWrap;
    if (!isFocusedInStage) return;

    const tag = e.target?.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (tag === 'INPUT' && e.target.type !== 'range') return;
    // Allow native range arrow keys when a slider itself is focused
    if (tag === 'INPUT' && e.target.type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepFrame(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepFrame(1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      state.zoom = clamp(state.zoom * 1.25, 0.5, 6);
      applyVisualState();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      state.zoom = clamp(state.zoom * 0.8, 0.5, 6);
      applyVisualState();
    }
  }

  function onScrubStart() {
    state.isScrubbing = true;
  }

  function onScrubInput() {
    const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    if (dur > 0) {
      videoEl.currentTime = (Number(scrubInput.value) / 1000) * dur;
      updateTimeDisplay();
    }
  }

  function onScrubEnd() {
    state.isScrubbing = false;
  }

  function onLoopClick() {
    state.loop = !state.loop;
    videoEl.loop = state.loop;
    loopBtn.setAttribute('aria-pressed', String(state.loop));
    loopBtn.textContent = state.loop ? 'Loop: On' : 'Loop: Off';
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

  function onZoomInClick() {
    state.zoom = clamp(state.zoom * 1.25, 0.5, 6);
    applyVisualState();
  }

  function onZoomOutClick() {
    state.zoom = clamp(state.zoom * 0.8, 0.5, 6);
    applyVisualState();
  }

  function onPrevFrameClick() {
    stepFrame(-1);
  }

  function onNextFrameClick() {
    stepFrame(1);
  }

  function onRetryClick() {
    const file = angioFiles[state.selectedIndex];
    if (file?.storage_path) urlCache.delete(file.storage_path);
    selectVideo(state.selectedIndex);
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

  videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
  videoEl.addEventListener('canplay', onCanPlay);
  videoEl.addEventListener('waiting', onWaiting);
  videoEl.addEventListener('playing', onPlaying);
  videoEl.addEventListener('play', updatePlayButton);
  videoEl.addEventListener('pause', updatePlayButton);
  videoEl.addEventListener('ended', updatePlayButton);
  videoEl.addEventListener('timeupdate', updateTimeDisplay);
  videoEl.addEventListener('error', onVideoError);

  viewportEl.addEventListener('wheel', onWheel, { passive: false });
  viewportEl.addEventListener('pointerdown', onPointerDown);
  viewportEl.addEventListener('pointermove', onPointerMove);
  viewportEl.addEventListener('pointerup', onPointerUpOrCancel);
  viewportEl.addEventListener('pointercancel', onPointerUpOrCancel);
  viewportEl.addEventListener('dblclick', onDoubleClick);

  playBtn.addEventListener('click', togglePlayPause);
  prevFrameBtn.addEventListener('click', onPrevFrameClick);
  nextFrameBtn.addEventListener('click', onNextFrameClick);
  loopBtn.addEventListener('click', onLoopClick);
  scrubInput.addEventListener('pointerdown', onScrubStart);
  scrubInput.addEventListener('input', onScrubInput);
  scrubInput.addEventListener('change', onScrubEnd);
  scrubInput.addEventListener('pointerup', onScrubEnd);

  brightnessInput.addEventListener('input', onBrightnessInput);
  contrastInput.addEventListener('input', onContrastInput);
  invertBtn.addEventListener('click', onInvertClick);
  zoomInBtn.addEventListener('click', onZoomInClick);
  zoomOutBtn.addEventListener('click', onZoomOutClick);
  resetViewBtn.addEventListener('click', resetView);
  snapshotBtn.addEventListener('click', takeSnapshot);
  retryBtn.addEventListener('click', onRetryClick);
  fullscreenBtn.addEventListener('click', onFullscreenClick);

  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('keydown', onKeyDown);

  const cleanup = () => {
    destroyed = true;
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();

    videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.removeEventListener('canplay', onCanPlay);
    videoEl.removeEventListener('waiting', onWaiting);
    videoEl.removeEventListener('playing', onPlaying);
    videoEl.removeEventListener('play', updatePlayButton);
    videoEl.removeEventListener('pause', updatePlayButton);
    videoEl.removeEventListener('ended', updatePlayButton);
    videoEl.removeEventListener('timeupdate', updateTimeDisplay);
    videoEl.removeEventListener('error', onVideoError);

    viewportEl.removeEventListener('wheel', onWheel);
    viewportEl.removeEventListener('pointerdown', onPointerDown);
    viewportEl.removeEventListener('pointermove', onPointerMove);
    viewportEl.removeEventListener('pointerup', onPointerUpOrCancel);
    viewportEl.removeEventListener('pointercancel', onPointerUpOrCancel);
    viewportEl.removeEventListener('dblclick', onDoubleClick);

    playBtn.removeEventListener('click', togglePlayPause);
    prevFrameBtn.removeEventListener('click', onPrevFrameClick);
    nextFrameBtn.removeEventListener('click', onNextFrameClick);
    loopBtn.removeEventListener('click', onLoopClick);
    scrubInput.removeEventListener('pointerdown', onScrubStart);
    scrubInput.removeEventListener('input', onScrubInput);
    scrubInput.removeEventListener('change', onScrubEnd);
    scrubInput.removeEventListener('pointerup', onScrubEnd);

    brightnessInput.removeEventListener('input', onBrightnessInput);
    contrastInput.removeEventListener('input', onContrastInput);
    invertBtn.removeEventListener('click', onInvertClick);
    zoomInBtn.removeEventListener('click', onZoomInClick);
    zoomOutBtn.removeEventListener('click', onZoomOutClick);
    resetViewBtn.removeEventListener('click', resetView);
    snapshotBtn.removeEventListener('click', takeSnapshot);
    retryBtn.removeEventListener('click', onRetryClick);
    fullscreenBtn.removeEventListener('click', onFullscreenClick);

    document.removeEventListener('fullscreenchange', onFullscreenChange);
    document.removeEventListener('keydown', onKeyDown);
  };

  cleanupRegistry.set(containerEl, cleanup);
  selectVideo(0);
}
