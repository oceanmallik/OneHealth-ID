/**
 * Patient Portal controller.
 * Mobile-first (360px+), high-contrast, plain-language interface backed by /js/api.js.
 * Includes "My numbers" compact trends, simple patient-friendly report viewers,
 * English / বাংলা UI toggle, and "Show this to a doctor" full-screen QR mode.
 */
import {
  getMyPatient,
  getActivePrescription,
  getTimeline,
  getFiles,
  getSignedUrl,
  getLabResults,
} from '../api.js';
import { el, formatDate, setLoading, toast } from '../ui.js';
import { renderPrescriptionCard } from '../components/prescription-card.js';
import { renderTimeline } from '../components/timeline.js';
import { renderHealthCard, drawQrCanvas } from '../components/qr.js';
import { openModal } from '../components/qr-scanner.js';
import { renderCompactTrend } from '../viewers/vitals.js';
import { getLang, setLang, t, translateTestLabel } from '../i18n.js';

const FILE_TYPE_LABELS = {
  xray: 'X-Ray',
  ultrasound: 'Ultrasound',
  angiogram: 'Heart Scan Video',
  ecg: 'Heart ECG',
  other: 'Medical Report',
};

const PRIORITY_TEST_NAMES = [
  'Systolic BP',
  'Fasting Glucose',
  'Hemoglobin',
  'Blood Sugar',
  'Glucose',
  'Heart Rate',
  'SpO2',
  'Cholesterol',
];

/**
 * Copy text to clipboard with fallback for older mobile browsers.
 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  textarea.remove();
  return ok;
}

/**
 * Full-screen white high-contrast QR + OneHealth ID overlay for fast clinic scanning.
 */
function openShowDoctorFullscreen(patient) {
  const idText = patient?.onehealth_id || '';
  const qrCanvas = el('canvas', {
    class: 'doctor-scan-qr',
    role: 'img',
    'aria-label': `QR code for OneHealth ID ${idText}`,
  });

  if (idText) {
    try {
      drawQrCanvas(qrCanvas, idText, 260);
    } catch (err) {
      console.error('Fullscreen QR render failed:', err);
    }
  }

  const closeBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary btn-lg-tap doctor-scan-close',
    },
    t('close')
  );

  const overlay = el(
    'div',
    {
      class: 'doctor-scan-overlay no-print',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('showDoctor'),
    },
    [
      el('div', { class: 'doctor-scan-inner' }, [
        el('p', { class: 'doctor-scan-brand' }, 'OneHealth ID'),
        qrCanvas,
        el('strong', { class: 'doctor-scan-id' }, idText || '—'),
        el('p', { class: 'doctor-scan-name' }, patient?.full_name || ''),
        el('p', { class: 'doctor-scan-hint' }, t('showDoctorHint')),
        closeBtn,
      ]),
    ]
  );

  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };

  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(overlay);
  closeBtn.focus();
}

/**
 * Lightweight zoom-only modal for patient X-ray / ultrasound images (no doctor tools).
 */
function openSimpleImageModal(file, signedUrl) {
  let zoom = 1;
  const imgEl = el('img', {
    src: signedUrl,
    alt: file.title || 'Medical image',
    class: 'patient-modal-img',
  });
  const zoomLabel = el('span', { class: 'badge badge-neutral' }, '100%');

  const applyZoom = (next) => {
    zoom = Math.min(4, Math.max(1, next));
    if (zoom === 1) {
      imgEl.style.width = 'auto';
      imgEl.style.maxWidth = '100%';
      imgEl.style.maxHeight = '58vh';
    } else {
      imgEl.style.width = `${Math.round(zoom * 100)}%`;
      imgEl.style.maxWidth = 'none';
      imgEl.style.maxHeight = 'none';
    }
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  };

  const content = el('div', { class: 'patient-simple-viewer' }, [
    el('div', { class: 'patient-simple-img-stage' }, [imgEl]),
    el('div', { class: 'patient-simple-zoom-bar' }, [
      el(
        'button',
        { type: 'button', class: 'btn btn-outline btn-sm', onClick: () => applyZoom(zoom - 0.5) },
        t('zoomOut')
      ),
      zoomLabel,
      el(
        'button',
        { type: 'button', class: 'btn btn-outline btn-sm', onClick: () => applyZoom(zoom + 0.5) },
        t('zoomIn')
      ),
      el(
        'button',
        { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => applyZoom(1) },
        t('reset')
      ),
    ]),
    file.notes ? el('p', { class: 'report-notes' }, file.notes) : null,
  ]);

  openModal({
    title: file.title || FILE_TYPE_LABELS[file.file_type] || 'Image',
    content,
    wide: true,
  });
}

/**
 * Lightweight basic-controls modal for patient angiogram videos (no doctor tools).
 */
function openSimpleVideoModal(file, signedUrl) {
  const videoEl = el('video', {
    src: signedUrl,
    controls: '',
    playsinline: '',
    'webkit-playsinline': '',
    class: 'patient-modal-video',
  });

  const content = el('div', { class: 'patient-simple-viewer' }, [
    videoEl,
    file.notes ? el('p', { class: 'report-notes' }, file.notes) : null,
  ]);

  openModal({
    title: file.title || FILE_TYPE_LABELS.angiogram,
    content,
    wide: true,
    onClose: () => {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    },
  });
}

/**
 * Generate a very simple plain-language sentence comparing the latest reading
 * against the previous reading and reference bounds.
 */
function buildSimpleTrendSentence(testName, points) {
  const sorted = [...points].sort(
    (a, b) => new Date(a.recorded_at || 0).getTime() - new Date(b.recorded_at || 0).getTime()
  );
  const latest = sorted[sorted.length - 1];
  const prev = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
  const val = Number(latest?.value);
  const prevVal = prev ? Number(prev.value) : null;
  const low = latest?.ref_low != null && latest.ref_low !== '' ? Number(latest.ref_low) : null;
  const high = latest?.ref_high != null && latest.ref_high !== '' ? Number(latest.ref_high) : null;
  const label = translateTestLabel(testName);

  if (!Number.isFinite(val)) return t('trendFirstReading', { test: label });

  const isLow = low !== null && val < low;
  const isHigh = high !== null && val > high;

  if (!isLow && !isHigh) {
    if (prevVal !== null && high !== null && prevVal > high && val < prevVal) {
      return t('trendComingDown', { test: label });
    }
    if (prevVal !== null && low !== null && prevVal < low && val > prevVal) {
      return t('trendGoingUpGood', { test: label });
    }
    return t('trendGoodNormal', { test: label });
  }

  if (isHigh) {
    if (prevVal !== null && val < prevVal) {
      return t('trendComingDown', { test: label });
    }
    if (prevVal !== null && val > prevVal) {
      return t('trendHigherWarning', { test: label });
    }
    return t('trendHighStable', { test: label });
  }

  // isLow
  if (prevVal !== null && val > prevVal) {
    return t('trendGoingUpGood', { test: label });
  }
  return t('trendLowerWarning', { test: label });
}

/**
 * Pick up to 3 important test names from the patient's lab results.
 */
function pickTopTestNames(results) {
  const byLower = new Map();
  for (const r of results) {
    if (!r?.test_name) continue;
    const key = r.test_name.trim().toLowerCase();
    if (!byLower.has(key)) byLower.set(key, []);
    byLower.get(key).push(r);
  }

  const chosen = [];
  for (const preferred of PRIORITY_TEST_NAMES) {
    const key = preferred.toLowerCase();
    if (byLower.has(key) && chosen.length < 3) {
      chosen.push(byLower.get(key)[0].test_name.trim());
    }
  }

  for (const [, rows] of byLower.entries()) {
    if (chosen.length >= 3) break;
    const name = rows[0].test_name.trim();
    if (!chosen.includes(name)) chosen.push(name);
  }

  return chosen.map((name) => ({
    name,
    points: byLower.get(name.toLowerCase()) || [],
  }));
}

/**
 * Section 1: Patient header with full name, large OneHealth ID, Copy button,
 * Language toggle (English / বাংলা), and "Show this to a doctor" button.
 */
function renderPatientHeader(patient, onLangChange) {
  const idText = patient.onehealth_id || '';
  const currentLang = getLang();

  const copyBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-secondary patient-copy-btn',
      onClick: async () => {
        const ok = await copyText(idText);
        if (ok) {
          copyBtn.textContent = t('copied');
          toast(`${t('copied')} ${idText}`, 'success');
          setTimeout(() => {
            copyBtn.textContent = t('copyId');
          }, 2000);
        } else {
          toast('Could not copy automatically. Please write down your ID.', 'warning');
        }
      },
    },
    t('copyId')
  );

  const showDoctorBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary btn-lg-tap btn-block mt-4',
      onClick: () => openShowDoctorFullscreen(patient),
    },
    t('showDoctor')
  );

  const langToggle = el('div', { class: 'lang-toggle', role: 'group', 'aria-label': 'Language' }, [
    el(
      'button',
      {
        type: 'button',
        class: `lang-btn ${currentLang === 'en' ? 'is-active' : ''}`,
        'aria-pressed': String(currentLang === 'en'),
        onClick: () => {
          if (getLang() !== 'en') {
            setLang('en');
            onLangChange();
          }
        },
      },
      'English'
    ),
    el(
      'button',
      {
        type: 'button',
        class: `lang-btn ${currentLang === 'bn' ? 'is-active' : ''}`,
        'aria-pressed': String(currentLang === 'bn'),
        onClick: () => {
          if (getLang() !== 'bn') {
            setLang('bn');
            onLangChange();
          }
        },
      },
      'বাংলা'
    ),
  ]);

  return el('section', { class: 'card patient-hero no-print', 'aria-labelledby': 'patient-name-heading' }, [
    el('div', { class: 'patient-hero-top' }, [
      el('p', { class: 'patient-hero-kicker' }, t('yourHealthRecord')),
      langToggle,
    ]),
    el('h1', { id: 'patient-name-heading', class: 'patient-hero-name' }, patient.full_name || 'Patient'),
    el('div', { class: 'patient-id-bar' }, [
      el('div', { class: 'patient-id-wrap' }, [
        el('span', { class: 'patient-id-label' }, t('onehealthId')),
        el('strong', { class: 'patient-id-value' }, idText || '—'),
      ]),
      idText ? copyBtn : null,
    ]),
    idText ? showDoctorBtn : null,
  ]);
}

/**
 * Section: "My numbers" compact trends using renderCompactTrend from vitals.js.
 */
function renderMyNumbersSection(results, { loading = false, error = null, onRetry = null } = {}) {
  const header = el('div', { class: 'card-header' }, [
    el('div', {}, [
      el('h2', { id: 'my-numbers-heading', class: 'card-title' }, t('myNumbers')),
      el('p', { class: 'patient-subcopy' }, t('myNumbersSub')),
    ]),
  ]);

  let body;
  if (loading) {
    body = el('div', { 'aria-busy': 'true' }, [
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ]);
  } else if (error) {
    body = el('div', { role: 'alert' }, [
      el('p', { class: 'state-message state-message--error' }, error.message || t('noResults')),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, t('tryAgain'))
        : null,
    ]);
  } else {
    const picked = Array.isArray(results) ? pickTopTestNames(results) : [];
    if (picked.length === 0) {
      body = el('p', { class: 'state-message' }, t('myNumbersEmpty'));
    } else {
      body = el(
        'div',
        { class: 'patient-numbers-grid' },
        picked.map(({ name, points }) => {
          const chartSlot = el('div');
          renderCompactTrend(chartSlot, results, name);
          const sentence = buildSimpleTrendSentence(name, points);
          return el('div', { class: 'patient-number-item' }, [
            chartSlot,
            el('p', { class: 'patient-number-sentence' }, sentence),
          ]);
        })
      );
    }
  }

  return el('section', { class: 'card no-print', 'aria-labelledby': 'my-numbers-heading' }, [header, body]);
}

/**
 * Section: Read-only "My reports" with lightweight image zoom modal & basic video player.
 */
function renderReportsSection(files, { loading = false, error = null, onRetry = null } = {}) {
  const header = el('div', { class: 'card-header' }, [
    el('h2', { id: 'reports-heading', class: 'card-title' }, t('myReports')),
    !loading && Array.isArray(files) && files.length > 0
      ? el('span', { class: 'badge badge-neutral' }, `${files.length}`)
      : null,
  ]);

  let body;
  if (loading) {
    body = el('div', { 'aria-busy': 'true' }, [
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ]);
  } else if (error) {
    body = el('div', { role: 'alert' }, [
      el('p', { class: 'state-message state-message--error' }, error.message || t('noResults')),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, t('tryAgain'))
        : null,
    ]);
  } else if (!Array.isArray(files) || files.length === 0) {
    body = el('p', { class: 'state-message' }, t('myReportsEmpty'));
  } else {
    body = el(
      'ul',
      { class: 'reports-list' },
      files.map((file) => {
        const typeLabel = FILE_TYPE_LABELS[file.file_type] || 'Medical Report';
        const takenText = formatDate(file.taken_at) || 'Date unknown';
        const hasStorageFile = Boolean(file.storage_path);
        const isImageScan = file.file_type === 'xray' || file.file_type === 'ultrasound';
        const isVideoScan = file.file_type === 'angiogram';

        const btnLabel = isImageScan
          ? t('viewImage')
          : isVideoScan
            ? t('playVideo')
            : t('viewReport');

        const openBtn = hasStorageFile
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-outline btn-lg-tap report-open-btn',
                onClick: async (e) => {
                  const btn = e.currentTarget;
                  setLoading(btn, true, '...');
                  const { data: signedUrl, error: urlError } = await getSignedUrl(file.storage_path);
                  setLoading(btn, false);

                  if (urlError || !signedUrl) {
                    toast(urlError?.message || 'Could not open this report.', 'error');
                    return;
                  }

                  if (isImageScan) {
                    openSimpleImageModal(file, signedUrl);
                  } else if (isVideoScan) {
                    openSimpleVideoModal(file, signedUrl);
                  } else {
                    const opened = window.open(signedUrl, '_blank', 'noopener,noreferrer');
                    if (!opened) window.location.href = signedUrl;
                  }
                },
              },
              btnLabel
            )
          : el('span', { class: 'badge badge-info' }, t('digitalHeartData'));

        return el('li', { class: 'report-item' }, [
          el('div', { class: 'report-info' }, [
            el('div', { class: 'report-badges' }, [
              el('span', { class: 'badge badge-primary' }, typeLabel),
              el('span', { class: 'report-date' }, takenText),
            ]),
            el('h3', { class: 'report-title' }, file.title || typeLabel),
            file.notes ? el('p', { class: 'report-notes' }, file.notes) : null,
          ]),
          el('div', { class: 'report-action' }, [openBtn]),
        ]);
      })
    );
  }

  return el('section', { class: 'card no-print', 'aria-labelledby': 'reports-heading' }, [header, body]);
}

/**
 * Initialize and render the Patient Portal inside `#portal-main`.
 */
export async function initPatientPortal() {
  const root = document.getElementById('portal-main');
  if (!root) return;

  root.replaceChildren(
    el('section', { class: 'card', 'aria-busy': 'true' }, [
      el('p', { class: 'state-message' }, t('loadingRecord')),
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ])
  );

  const { data: patient, error: patientError } = await getMyPatient();

  if (patientError || !patient) {
    root.replaceChildren(
      el('section', { class: 'card', role: 'alert' }, [
        el('h1', { class: 'card-title' }, t('noResults')),
        el(
          'p',
          { class: 'state-message state-message--error mt-4' },
          patientError?.message || 'Your patient profile could not be found.'
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-primary btn-lg-tap', onClick: () => initPatientPortal() },
          t('tryAgain')
        ),
      ])
    );
    return;
  }

  const state = {
    rx: { loading: true, error: null, data: null },
    labs: { loading: true, error: null, data: [] },
    timeline: { loading: true, error: null, data: [] },
    files: { loading: true, error: null, data: [] },
  };

  const headerSlot = el('div', { class: 'portal-slot no-print' });
  const rxSlot = el('div', { class: 'portal-slot no-print' });
  const numbersSlot = el('div', { class: 'portal-slot no-print' });
  const cardSlot = el('div', { class: 'portal-slot' });
  const timelineSlot = el('section', { class: 'card no-print', 'aria-labelledby': 'timeline-heading' });
  const reportsSlot = el('div', { class: 'portal-slot no-print' });

  root.replaceChildren(
    el('div', { class: 'patient-portal-stack' }, [
      headerSlot,
      rxSlot,
      numbersSlot,
      cardSlot,
      timelineSlot,
      reportsSlot,
    ])
  );

  const patientId = patient.onehealth_id;

  const renderAllLabelsAndSections = () => {
    headerSlot.replaceChildren(renderPatientHeader(patient, renderAllLabelsAndSections));

    rxSlot.replaceChildren(
      renderPrescriptionCard(state.rx.data, {
        loading: state.rx.loading,
        error: state.rx.error,
        onRetry: loadPrescription,
        heading: t('currentMedicines'),
      })
    );

    numbersSlot.replaceChildren(
      renderMyNumbersSection(state.labs.data, {
        loading: state.labs.loading,
        error: state.labs.error,
        onRetry: loadNumbers,
      })
    );

    cardSlot.replaceChildren(
      renderHealthCard(patient, {
        labels: {
          heading: t('myHealthCard'),
          showAtClinic: t('showAtClinic'),
          download: t('downloadCard'),
          print: t('printCard'),
        },
      })
    );

    timelineSlot.replaceChildren(
      el('div', { class: 'card-header' }, [
        el('h2', { id: 'timeline-heading', class: 'card-title' }, t('myHealthHistory')),
        el('span', { class: 'badge badge-neutral' }, t('newestFirst')),
      ]),
      renderTimeline(state.timeline.data, {
        loading: state.timeline.loading,
        error: state.timeline.error,
        onRetry: loadTimelineSection,
      })
    );

    reportsSlot.replaceChildren(
      renderReportsSection(state.files.data, {
        loading: state.files.loading,
        error: state.files.error,
        onRetry: loadReportsSection,
      })
    );
  };

  async function loadPrescription() {
    state.rx = { loading: true, error: null, data: null };
    renderAllLabelsAndSections();
    const { data, error } = await getActivePrescription(patientId);
    state.rx = { loading: false, error, data };
    renderAllLabelsAndSections();
  }

  async function loadNumbers() {
    state.labs = { loading: true, error: null, data: [] };
    renderAllLabelsAndSections();
    const { data, error } = await getLabResults(patientId);
    state.labs = { loading: false, error, data: data || [] };
    renderAllLabelsAndSections();
  }

  async function loadTimelineSection() {
    state.timeline = { loading: true, error: null, data: [] };
    renderAllLabelsAndSections();
    const { data, error } = await getTimeline(patientId);
    state.timeline = { loading: false, error, data: data || [] };
    renderAllLabelsAndSections();
  }

  async function loadReportsSection() {
    state.files = { loading: true, error: null, data: [] };
    renderAllLabelsAndSections();
    const { data, error } = await getFiles(patientId);
    state.files = { loading: false, error, data: data || [] };
    renderAllLabelsAndSections();
  }

  renderAllLabelsAndSections();
  await Promise.all([
    loadPrescription(),
    loadNumbers(),
    loadTimelineSection(),
    loadReportsSection(),
  ]);
}
