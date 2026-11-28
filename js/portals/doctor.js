/**
 * Doctor Portal controller.
 * Provides OneHealth ID search, QR camera scanning, recent ID chips,
 * critical alert banner, patient tabs (Timeline, Prescription, Scans, Labs),
 * and a multi-row Prescription Writer with confirmation step.
 * Uses only /js/api.js for all Supabase data operations.
 */
import {
  getPatientById,
  getTimeline,
  getActivePrescription,
  createPrescription,
  getFiles,
  getLabResults,
} from '../api.js';
import { el, toast, setLoading } from '../ui.js';
import { renderAlertBanner } from '../components/alert-banner.js';
import { renderTimeline } from '../components/timeline.js';
import { renderPrescriptionCard } from '../components/prescription-card.js';
import { initXrayViewer } from '../viewers/xray.js';
import { initAngiogramViewer } from '../viewers/angiogram.js';
import { initEcgViewer } from '../viewers/ecg.js';
import { initVitalsViewer } from '../viewers/vitals.js';

const ONEHEALTH_ID_REGEX = /^[mf]-\d{6}$/;
const RECENT_IDS_KEY = 'onehealth_doctor_recent_ids';
const MAX_RECENT_IDS = 5;

const EVENT_TYPE_OPTIONS = [
  { value: 'all', label: 'All event types' },
  { value: 'visit', label: 'Doctor Visit' },
  { value: 'diagnosis', label: 'Diagnosis' },
  { value: 'prescription', label: 'Medicines' },
  { value: 'lab', label: 'Lab Test' },
  { value: 'vitals', label: 'Vitals Check' },
  { value: 'imaging', label: 'Scan / X-Ray' },
  { value: 'ecg', label: 'Heart ECG' },
  { value: 'angiogram', label: 'Angiogram' },
  { value: 'surgery', label: 'Procedure' },
  { value: 'note', label: 'Doctor Note' },
];

const WHEN_TO_TAKE_OPTIONS = [
  'Before meals',
  'After meals',
  'With food',
  'Bedtime',
  'Any time',
];

/**
 * Calculate age in years from a YYYY-MM-DD date_of_birth string.
 * @param {string|null|undefined} dob
 * @returns {string}
 */
function formatAge(dob) {
  if (!dob) return 'Age unknown';
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return 'Age unknown';

  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? `${age} yrs` : 'Age unknown';
}

function formatSex(sex) {
  if (sex === 'm') return 'Male';
  if (sex === 'f') return 'Female';
  return 'Unknown';
}

/**
 * Read up to 5 recent OneHealth IDs from localStorage.
 * @returns {string[]}
 */
function loadRecentIds() {
  try {
    const raw = localStorage.getItem(RECENT_IDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((id) => String(id).trim().toLowerCase())
      .filter((id) => ONEHEALTH_ID_REGEX.test(id))
      .slice(0, MAX_RECENT_IDS);
  } catch {
    return [];
  }
}

/**
 * Save a newly searched OneHealth ID to the front of recent history (max 5).
 * @param {string} id
 * @returns {string[]}
 */
function saveRecentId(id) {
  const normalized = id.trim().toLowerCase();
  const next = [normalized, ...loadRecentIds().filter((item) => item !== normalized)].slice(
    0,
    MAX_RECENT_IDS
  );
  try {
    localStorage.setItem(RECENT_IDS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

/**
 * Open a modal dialog with backdrop and Escape key support.
 * Returns a close function that cleans up listeners and invokes optional onClose.
 * @param {{ title: string, content: HTMLElement, onClose?: Function, wide?: boolean }} opts
 */
function openModal({ title, content, onClose, wide = false }) {
  const closeBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-outline btn-sm',
      'aria-label': 'Close modal',
    },
    'Close'
  );

  const dialog = el(
    'div',
    {
      class: `modal-dialog ${wide ? 'modal-dialog--wide' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'active-modal-title',
    },
    [
      el('div', { class: 'modal-header' }, [
        el('h2', { id: 'active-modal-title', class: 'modal-title' }, title),
        closeBtn,
      ]),
      el('div', { class: 'modal-body' }, [content]),
    ]
  );

  const backdrop = el('div', { class: 'modal-backdrop' }, [dialog]);

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    if (typeof onClose === 'function') {
      await onClose();
    }
    backdrop.remove();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      close();
    }
  }

  closeBtn.addEventListener('click', () => close());
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);

  return { close, dialog };
}

/**
 * Launch the QR scanner modal using html5-qrcode from CDN.
 * @param {(decodedId: string) => void} onDecoded
 */
async function openQrScannerModal(onDecoded) {
  const readerId = `qr-reader-${Date.now()}`;
  const statusEl = el('p', { class: 'state-message' }, 'Starting camera...');
  const readerEl = el('div', { id: readerId, class: 'qr-reader-box' });
  const container = el('div', { class: 'qr-modal-content' }, [statusEl, readerEl]);

  let html5Qr = null;
  let stopped = false;

  async function stopCamera() {
    if (!html5Qr || stopped) return;
    stopped = true;
    try {
      if (html5Qr.isScanning) {
        await html5Qr.stop();
      }
      html5Qr.clear();
    } catch {
      // Ignore cleanup errors when camera never started
    }
  }

  const modal = openModal({
    title: 'Scan Patient Health Card QR',
    content: container,
    onClose: stopCamera,
  });

  try {
    const { Html5Qrcode } = await import('https://esm.sh/html5-qrcode@2.3.8');
    html5Qr = new Html5Qrcode(readerId);

    const handleSuccess = async (decodedText) => {
      const candidate = String(decodedText || '').trim().toLowerCase();
      await stopCamera();
      await modal.close();
      onDecoded(candidate);
    };

    const scanConfig = { fps: 10, qrbox: { width: 220, height: 220 } };

    try {
      await html5Qr.start({ facingMode: 'environment' }, scanConfig, handleSuccess, () => {});
      statusEl.textContent = 'Point the camera at the patient’s OneHealth QR code.';
    } catch (envErr) {
      // Fallback to first available camera (e.g., laptop webcam without facingMode)
      const cameras = await Html5Qrcode.getCameras().catch(() => []);
      if (!cameras || cameras.length === 0) {
        throw envErr;
      }
      await html5Qr.start(cameras[0].id, scanConfig, handleSuccess, () => {});
      statusEl.textContent = 'Point the camera at the patient’s OneHealth QR code.';
    }
  } catch (err) {
    console.error('QR camera error:', err);
    const msg = String(err?.message || err || '').toLowerCase();
    const denied = msg.includes('permission') || msg.includes('notallowed') || msg.includes('denied');
    statusEl.className = 'state-message state-message--error';
    statusEl.textContent = denied
      ? 'Camera permission was denied. Close this window and enter the OneHealth ID manually.'
      : 'Could not start camera. Make sure a camera is connected and allowed, or type the ID manually.';
    toast(
      denied ? 'Camera permission denied. Enter ID manually.' : 'Camera unavailable.',
      'warning'
    );
  }
}

/**
 * Create one dynamic medicine row for the Prescription Writer.
 * @param {() => void} onRemove
 * @returns {{ rowEl: HTMLElement, readValue: () => object, setFocus: () => void }}
 */
function createMedicineRow(onRemove) {
  const nameInput = el('input', {
    class: 'input',
    type: 'text',
    placeholder: 'e.g. Amoxicillin',
    required: true,
  });
  const dosageInput = el('input', {
    class: 'input',
    type: 'text',
    placeholder: 'e.g. 500 mg',
    required: true,
  });

  const morningInput = el('input', {
    class: 'input rx-dose-input',
    type: 'number',
    min: '0',
    max: '9',
    step: '1',
    value: '1',
    'aria-label': 'Morning dose',
  });
  const noonInput = el('input', {
    class: 'input rx-dose-input',
    type: 'number',
    min: '0',
    max: '9',
    step: '1',
    value: '0',
    'aria-label': 'Noon dose',
  });
  const nightInput = el('input', {
    class: 'input rx-dose-input',
    type: 'number',
    min: '0',
    max: '9',
    step: '1',
    value: '1',
    'aria-label': 'Night dose',
  });

  const schedulePreview = el('span', { class: 'badge badge-primary' }, '1-0-1');
  const updateSchedulePreview = () => {
    const m = Math.max(0, Number(morningInput.value) || 0);
    const n = Math.max(0, Number(noonInput.value) || 0);
    const e = Math.max(0, Number(nightInput.value) || 0);
    schedulePreview.textContent = `${m}-${n}-${e}`;
  };
  [morningInput, noonInput, nightInput].forEach((inp) =>
    inp.addEventListener('input', updateSchedulePreview)
  );

  const whenSelect = el(
    'select',
    { class: 'select' },
    WHEN_TO_TAKE_OPTIONS.map((opt) => el('option', { value: opt }, opt))
  );
  whenSelect.value = 'After meals';

  const durationInput = el('input', {
    class: 'input',
    type: 'number',
    min: '1',
    max: '365',
    placeholder: 'e.g. 7',
    value: '7',
  });

  const instructionsInput = el('input', {
    class: 'input',
    type: 'text',
    placeholder: 'Optional instructions (e.g. finish full course)',
  });

  const removeBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-outline btn-sm rx-remove-row-btn',
      onClick: onRemove,
    },
    'Remove row'
  );

  const rowEl = el('div', { class: 'rx-writer-row' }, [
    el('div', { class: 'rx-writer-row-head' }, [
      el('strong', { class: 'rx-writer-row-title' }, 'Medicine'),
      removeBtn,
    ]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label' }, 'Medicine Name *'),
        nameInput,
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label' }, 'Dosage *'),
        dosageInput,
      ]),
    ]),
    el('div', { class: 'rx-writer-schedule-box' }, [
      el('div', { class: 'rx-writer-schedule-head' }, [
        el('span', { class: 'label' }, 'Daily Schedule (Morning - Noon - Night)'),
        schedulePreview,
      ]),
      el('div', { class: 'rx-writer-doses' }, [
        el('label', { class: 'rx-dose-field' }, [el('span', {}, 'Morning'), morningInput]),
        el('label', { class: 'rx-dose-field' }, [el('span', {}, 'Noon'), noonInput]),
        el('label', { class: 'rx-dose-field' }, [el('span', {}, 'Night'), nightInput]),
      ]),
    ]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label' }, 'When to take'),
        whenSelect,
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label' }, 'Duration (days)'),
        durationInput,
      ]),
    ]),
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label' }, 'Instructions'),
      instructionsInput,
    ]),
  ]);

  return {
    rowEl,
    setFocus: () => nameInput.focus(),
    readValue: () => {
      const m = Math.max(0, Number(morningInput.value) || 0);
      const n = Math.max(0, Number(noonInput.value) || 0);
      const e = Math.max(0, Number(nightInput.value) || 0);
      return {
        medicine_name: nameInput.value.trim(),
        dosage: dosageInput.value.trim(),
        schedule: `${m}-${n}-${e}`,
        when_to_take: whenSelect.value,
        duration_days: durationInput.value ? Number(durationInput.value) : null,
        instructions: instructionsInput.value.trim() || null,
      };
    },
  };
}

/**
 * Open the Prescription Writer modal with dynamic medicine rows and a confirm step.
 * @param {object} patient
 * @param {() => Promise<void>} onSuccess
 */
function openPrescriptionWriterModal(patient, onSuccess) {
  const diagnosisInput = el('input', {
    id: 'rx-diagnosis-input',
    class: 'input',
    type: 'text',
    placeholder: 'e.g. Acute bacterial pharyngitis',
    required: true,
  });
  const notesInput = el('textarea', {
    id: 'rx-notes-input',
    class: 'textarea',
    placeholder: 'Optional clinical notes or follow-up instructions...',
  });

  const rowsContainer = el('div', { class: 'rx-writer-rows' });
  const rows = [];

  function syncRemoveButtons() {
    rows.forEach((entry) => {
      const btn = entry.rowEl.querySelector('.rx-remove-row-btn');
      if (btn) btn.disabled = rows.length <= 1;
    });
  }

  function addRow(focusNew = false) {
    const entry = createMedicineRow(() => {
      if (rows.length <= 1) {
        toast('At least one medicine is required.', 'warning');
        return;
      }
      const idx = rows.indexOf(entry);
      if (idx !== -1) {
        rows.splice(idx, 1);
        entry.rowEl.remove();
        syncRemoveButtons();
      }
    });
    rows.push(entry);
    rowsContainer.appendChild(entry.rowEl);
    syncRemoveButtons();
    if (focusNew) entry.setFocus();
  }

  addRow(false);

  const addMedicineBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-secondary',
      onClick: () => addRow(true),
    },
    '+ Add medicine'
  );

  const reviewBtn = el(
    'button',
    { type: 'submit', class: 'btn btn-primary' },
    'Review & Save'
  );

  const formStep = el('form', { class: 'rx-writer-form' }, [
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label', for: 'rx-diagnosis-input' }, 'Diagnosis *'),
      diagnosisInput,
    ]),
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label', for: 'rx-notes-input' }, 'Notes'),
      notesInput,
    ]),
    el('div', { class: 'rx-writer-section-head' }, [
      el('h3', { class: 'rx-writer-subtitle' }, 'Medicines'),
      addMedicineBtn,
    ]),
    rowsContainer,
    el('div', { class: 'modal-actions' }, [reviewBtn]),
  ]);

  const confirmStep = el('div', { class: 'rx-confirm-step', hidden: true });
  const wrapper = el('div', {}, [formStep, confirmStep]);

  const modal = openModal({
    title: `New Prescription — ${patient.full_name || patient.onehealth_id}`,
    content: wrapper,
    wide: true,
  });

  let pendingPayload = null;

  function renderConfirmView(payload) {
    const backBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-outline',
        onClick: () => {
          confirmStep.hidden = true;
          formStep.hidden = false;
        },
      },
      'Back to Edit'
    );

    const confirmBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-primary',
        onClick: async () => {
          setLoading(confirmBtn, true, 'Saving prescription...');
          backBtn.disabled = true;
          const { error } = await createPrescription(patient.onehealth_id, pendingPayload);
          if (error) {
            toast(error.message || 'Failed to save prescription.', 'error');
            setLoading(confirmBtn, false);
            backBtn.disabled = false;
            return;
          }
          toast('Prescription issued successfully.', 'success');
          await modal.close();
          await onSuccess();
        },
      },
      'Confirm & Replace Active Prescription'
    );

    confirmStep.replaceChildren(
      el('div', { class: 'rx-confirm-warning', role: 'alert' }, [
        el('strong', {}, 'Confirm Replacement: '),
        "Issuing this prescription will replace the patient's current active prescription (if any) and mark the previous one completed.",
      ]),
      el('div', { class: 'rx-confirm-summary' }, [
        el('p', {}, [el('strong', {}, 'Diagnosis: '), payload.diagnosis]),
        payload.notes ? el('p', {}, [el('strong', {}, 'Notes: '), payload.notes]) : null,
        el(
          'ul',
          { class: 'rx-confirm-list' },
          payload.items.map((item) =>
            el('li', {}, [
              el('strong', {}, `${item.medicine_name} (${item.dosage})`),
              ` — Schedule ${item.schedule}, ${item.when_to_take}`,
              item.duration_days ? `, ${item.duration_days} days` : '',
              item.instructions ? ` (${item.instructions})` : '',
            ])
          )
        ),
      ]),
      el('div', { class: 'modal-actions' }, [backBtn, confirmBtn])
    );
  }

  formStep.addEventListener('submit', (e) => {
    e.preventDefault();
    const diagnosis = diagnosisInput.value.trim();
    if (!diagnosis) {
      toast('Please enter a diagnosis.', 'error');
      diagnosisInput.focus();
      return;
    }

    const items = rows.map((entry, idx) => ({ ...entry.readValue(), sort_order: idx }));
    if (items.length === 0) {
      toast('Please add at least one medicine.', 'error');
      return;
    }

    for (const item of items) {
      if (!item.medicine_name || !item.dosage) {
        toast('Every medicine row needs a name and dosage.', 'error');
        return;
      }
    }

    pendingPayload = {
      diagnosis,
      notes: notesInput.value.trim() || null,
      items,
    };

    renderConfirmView(pendingPayload);
    formStep.hidden = true;
    confirmStep.hidden = false;
  });
}

/**
 * Initialize and mount the Doctor Portal inside `#portal-main`.
 */
export function initDoctorPortal() {
  const root = document.getElementById('portal-main');
  if (!root) return;

  const searchInput = el('input', {
    id: 'doctor-search-input',
    class: 'input doctor-search-input',
    type: 'text',
    placeholder: 'Enter OneHealth ID (e.g. m-132453)',
    autocomplete: 'off',
    'aria-label': 'Patient OneHealth ID',
  });
  const searchBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Search');
  const scanQrBtn = el('button', { type: 'button', class: 'btn btn-secondary' }, 'Scan QR');
  const recentChipsEl = el('div', { class: 'recent-chips' });

  const searchForm = el('form', { class: 'doctor-search-form' }, [
    searchInput,
    el('div', { class: 'doctor-search-buttons' }, [searchBtn, scanQrBtn]),
  ]);

  const searchCard = el('section', { class: 'card doctor-search-card' }, [
    el('div', { class: 'card-header' }, [
      el('h1', { class: 'card-title' }, 'Find Patient'),
      el('span', { class: 'badge badge-info' }, 'ID format: m-123456 or f-123456'),
    ]),
    searchForm,
    recentChipsEl,
  ]);

  const resultsArea = el('div', { class: 'doctor-results-area' });

  root.replaceChildren(
    el('div', { class: 'doctor-portal' }, [searchCard, resultsArea])
  );

  let activePatient = null;
  let timelineState = { loading: false, error: null, data: [], filter: 'all' };
  let rxState = { loading: false, error: null, data: null };
  let filesState = { loading: false, error: null, data: [] };
  let labsState = { loading: false, error: null, data: [] };
  let activeTab = 'timeline';

  function renderInitialEmpty() {
    resultsArea.replaceChildren(
      el('section', { class: 'card doctor-empty-state' }, [
        el('h2', { class: 'card-title' }, 'Search for a patient to begin'),
        el(
          'p',
          { class: 'state-message mt-4' },
          'Enter a OneHealth ID above or scan the QR code on the patient’s Health Card to view alerts, medical history, and prescriptions.'
        ),
      ])
    );
  }

  function renderRecentChips() {
    const ids = loadRecentIds();
    if (ids.length === 0) {
      recentChipsEl.replaceChildren();
      return;
    }

    recentChipsEl.replaceChildren(
      el('span', { class: 'recent-chips-label' }, 'Recent:'),
      ...ids.map((id) =>
        el(
          'button',
          {
            type: 'button',
            class: 'recent-chip',
            onClick: () => {
              searchInput.value = id;
              lookupPatient(id);
            },
          },
          id
        )
      )
    );
  }

  function renderTimelineTabBody(container) {
    const filterSelect = el(
      'select',
      {
        id: 'timeline-type-filter',
        class: 'select timeline-filter-select',
        'aria-label': 'Filter timeline by event type',
      },
      EVENT_TYPE_OPTIONS.map((opt) => el('option', { value: opt.value }, opt.label))
    );
    filterSelect.value = timelineState.filter;

    const listWrap = el('div', { class: 'mt-4' });

    const drawList = () => {
      const filtered =
        timelineState.filter === 'all'
          ? timelineState.data
          : timelineState.data.filter((ev) => ev.event_type === timelineState.filter);

      listWrap.replaceChildren(
        renderTimeline(filtered, {
          loading: timelineState.loading,
          error: timelineState.error,
          onRetry: () => refreshTimeline(),
        })
      );
    };

    filterSelect.addEventListener('change', () => {
      timelineState.filter = filterSelect.value;
      drawList();
    });

    container.replaceChildren(
      el('div', { class: 'doctor-tab-toolbar' }, [
        el('label', { class: 'label', for: 'timeline-type-filter' }, 'Filter by type'),
        filterSelect,
      ]),
      listWrap
    );
    drawList();
  }

  function renderPrescriptionTabBody(container) {
    const writeBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-primary',
        onClick: () =>
          openPrescriptionWriterModal(activePatient, async () => {
            await Promise.all([refreshPrescription(), refreshTimeline()]);
          }),
      },
      'Write new prescription'
    );

    container.replaceChildren(
      el('div', { class: 'doctor-tab-toolbar' }, [
        el('span', { class: 'text-muted' }, 'Issuing a new prescription automatically replaces the active one.'),
        writeBtn,
      ]),
      el('div', { class: 'mt-4' }, [
        renderPrescriptionCard(rxState.data, {
          loading: rxState.loading,
          error: rxState.error,
          onRetry: () => refreshPrescription(),
          heading: 'Current Active Prescription',
        }),
      ])
    );
  }

  function renderScansTabBody(container) {
    let xrayRoot = container.querySelector('#xray-viewer-root');
    let angioRoot = container.querySelector('#angiogram-viewer-root');
    let ecgRoot = container.querySelector('#ecg-viewer-root');

    if (!xrayRoot || !angioRoot || !ecgRoot) {
      xrayRoot = el('div', { id: 'xray-viewer-root', class: 'mt-4' });
      angioRoot = el('div', { id: 'angiogram-viewer-root', class: 'mt-4' });
      ecgRoot = el('div', { id: 'ecg-viewer-root', class: 'mt-4' });

      const xraySubsection = el(
        'section',
        { class: 'scans-subsection', 'aria-labelledby': 'xray-subsection-heading' },
        [
          el('div', { class: 'card-header' }, [
            el('h3', { id: 'xray-subsection-heading', class: 'card-title' }, 'X-ray / Ultrasound'),
          ]),
          xrayRoot,
        ]
      );

      const angioSubsection = el(
        'section',
        { class: 'scans-subsection scans-subsection--spaced', 'aria-labelledby': 'angio-subsection-heading' },
        [
          el('div', { class: 'card-header' }, [
            el('h3', { id: 'angio-subsection-heading', class: 'card-title' }, 'Heart Angiogram'),
          ]),
          angioRoot,
        ]
      );

      const ecgSubsection = el(
        'section',
        { class: 'scans-subsection scans-subsection--spaced', 'aria-labelledby': 'ecg-subsection-heading' },
        [
          el('div', { class: 'card-header' }, [
            el('h3', { id: 'ecg-subsection-heading', class: 'card-title' }, 'ECG Rhythm Strip'),
          ]),
          ecgRoot,
        ]
      );

      container.replaceChildren(xraySubsection, angioSubsection, ecgSubsection);
    }

    if (filesState.loading) {
      initXrayViewer(xrayRoot, []);
      initAngiogramViewer(angioRoot, []);
      initEcgViewer(ecgRoot, []);
      const makeSkeleton = () =>
        el('div', { 'aria-busy': 'true' }, [
          el('div', { class: 'skeleton-block' }),
          el('div', { class: 'skeleton-block skeleton-block--short' }),
        ]);
      xrayRoot.replaceChildren(makeSkeleton());
      angioRoot.replaceChildren(makeSkeleton());
      ecgRoot.replaceChildren(makeSkeleton());
      return;
    }

    if (filesState.error) {
      initXrayViewer(xrayRoot, []);
      initAngiogramViewer(angioRoot, []);
      initEcgViewer(ecgRoot, []);
      const makeErr = () =>
        el('div', { role: 'alert' }, [
          el(
            'p',
            { class: 'state-message state-message--error' },
            filesState.error.message || 'Could not load scans.'
          ),
          el(
            'button',
            { type: 'button', class: 'btn btn-outline btn-sm', onClick: () => refreshFiles() },
            'Try Again'
          ),
        ]);
      xrayRoot.replaceChildren(makeErr());
      angioRoot.replaceChildren(makeErr());
      ecgRoot.replaceChildren(makeErr());
      return;
    }

    initXrayViewer(xrayRoot, filesState.data);
    initAngiogramViewer(angioRoot, filesState.data);
    initEcgViewer(ecgRoot, filesState.data);
  }

  async function refreshFiles() {
    if (!activePatient) return;
    filesState = { loading: true, error: null, data: [] };
    const panel = document.getElementById('scans-tab');
    if (panel) renderScansTabBody(panel);

    const { data, error } = await getFiles(activePatient.onehealth_id);
    filesState = {
      loading: false,
      error,
      data: data || [],
    };
    const updatedPanel = document.getElementById('scans-tab');
    if (updatedPanel) renderScansTabBody(updatedPanel);
  }

  function renderLabsTabBody(container) {
    let labsRoot = container.querySelector('#labs-viewer-root');
    if (!labsRoot) {
      labsRoot = el('div', { id: 'labs-viewer-root', class: 'mt-4' });
      container.replaceChildren(
        el('div', { class: 'card-header' }, [
          el('h3', { class: 'card-title' }, 'Labs & Vitals'),
        ]),
        labsRoot
      );
    }

    if (labsState.loading) {
      labsRoot.replaceChildren(
        el('div', { 'aria-busy': 'true' }, [
          el('div', { class: 'skeleton-block' }),
          el('div', { class: 'skeleton-block skeleton-block--short' }),
        ])
      );
      return;
    }

    if (labsState.error) {
      labsRoot.replaceChildren(
        el('div', { role: 'alert' }, [
          el(
            'p',
            { class: 'state-message state-message--error' },
            labsState.error.message || 'Could not load lab results.'
          ),
          el(
            'button',
            { type: 'button', class: 'btn btn-outline btn-sm', onClick: () => refreshLabs() },
            'Try Again'
          ),
        ])
      );
      return;
    }

    initVitalsViewer(labsRoot, labsState.data);
  }

  async function refreshLabs() {
    if (!activePatient) return;
    labsState = { loading: true, error: null, data: [] };
    const panel = document.getElementById('labs-tab');
    if (panel) renderLabsTabBody(panel);

    const { data, error } = await getLabResults(activePatient.onehealth_id);
    labsState = {
      loading: false,
      error,
      data: data || [],
    };
    const updatedPanel = document.getElementById('labs-tab');
    if (updatedPanel) renderLabsTabBody(updatedPanel);
  }

  async function refreshTimeline() {
    if (!activePatient) return;
    timelineState = { ...timelineState, loading: true, error: null };
    const panel = document.getElementById('panel-timeline');
    if (panel) renderTimelineTabBody(panel);

    const { data, error } = await getTimeline(activePatient.onehealth_id);
    timelineState = {
      ...timelineState,
      loading: false,
      error,
      data: data || [],
    };
    const updatedPanel = document.getElementById('panel-timeline');
    if (updatedPanel) renderTimelineTabBody(updatedPanel);
  }

  async function refreshPrescription() {
    if (!activePatient) return;
    rxState = { loading: true, error: null, data: null };
    const panel = document.getElementById('panel-prescription');
    if (panel) renderPrescriptionTabBody(panel);

    const { data, error } = await getActivePrescription(activePatient.onehealth_id);
    rxState = {
      loading: false,
      error,
      data: data ?? null,
    };
    const updatedPanel = document.getElementById('panel-prescription');
    if (updatedPanel) renderPrescriptionTabBody(updatedPanel);
  }

  function renderPatientWorkspace(patient) {
    const infoLine = el('section', { class: 'card patient-info-bar' }, [
      el('div', { class: 'patient-info-header' }, [
        el('h2', { class: 'patient-info-name' }, patient.full_name || 'Patient'),
        el('span', { class: 'badge badge-primary patient-info-id' }, patient.onehealth_id),
      ]),
      el('div', { class: 'patient-info-meta' }, [
        el('span', {}, formatAge(patient.date_of_birth)),
        el('span', {}, formatSex(patient.sex)),
        patient.phone ? el('span', {}, `Phone: ${patient.phone}`) : null,
        patient.village_address ? el('span', {}, `Address: ${patient.village_address}`) : null,
      ]),
    ]);

    const tabDefs = [
      { id: 'timeline', label: 'Timeline' },
      { id: 'prescription', label: 'Prescription' },
      { id: 'scans', label: 'Scans & Reports' },
      { id: 'labs', label: 'Labs & Vitals' },
    ];

    const panelTimeline = el('div', {
      id: 'panel-timeline',
      class: 'card',
      role: 'tabpanel',
      'aria-labelledby': 'tab-btn-timeline',
    });
    const panelPrescription = el('div', {
      id: 'panel-prescription',
      class: 'card',
      role: 'tabpanel',
      'aria-labelledby': 'tab-btn-prescription',
    });
    const panelScans = el('div', {
      id: 'scans-tab',
      class: 'card',
      role: 'tabpanel',
      'aria-labelledby': 'tab-btn-scans',
    });
    const panelLabs = el('div', {
      id: 'labs-tab',
      class: 'card',
      role: 'tabpanel',
      'aria-labelledby': 'tab-btn-labs',
    });

    const panelsByTab = {
      timeline: panelTimeline,
      prescription: panelPrescription,
      scans: panelScans,
      labs: panelLabs,
    };

    const tabButtons = {};
    const tablist = el(
      'div',
      { class: 'doctor-tabs', role: 'tablist', 'aria-label': 'Patient record sections' },
      tabDefs.map((tab) => {
        const btn = el(
          'button',
          {
            id: `tab-btn-${tab.id}`,
            type: 'button',
            class: 'tab-btn',
            role: 'tab',
            'aria-selected': String(tab.id === activeTab),
            onClick: () => switchTab(tab.id),
          },
          tab.label
        );
        tabButtons[tab.id] = btn;
        return btn;
      })
    );

    function switchTab(nextTab) {
      activeTab = nextTab;
      for (const tab of tabDefs) {
        const selected = tab.id === nextTab;
        tabButtons[tab.id].setAttribute('aria-selected', String(selected));
        panelsByTab[tab.id].hidden = !selected;
      }
    }

    switchTab(activeTab);

    resultsArea.replaceChildren(
      renderAlertBanner(patient),
      infoLine,
      tablist,
      panelTimeline,
      panelPrescription,
      panelScans,
      panelLabs
    );

    renderTimelineTabBody(panelTimeline);
    renderPrescriptionTabBody(panelPrescription);
    renderScansTabBody(panelScans);
    renderLabsTabBody(panelLabs);

    document.dispatchEvent(
      new CustomEvent('onehealth:patient-loaded', { detail: { patient } })
    );
  }

  async function lookupPatient(rawId) {
    const normalized = String(rawId || '').trim().toLowerCase();
    searchInput.value = normalized;

    if (!ONEHEALTH_ID_REGEX.test(normalized)) {
      const msg = 'Invalid OneHealth ID. Please enter m- or f- followed by 6 digits (e.g. m-132453).';
      toast(msg, 'error');
      resultsArea.replaceChildren(
        el('section', { class: 'card doctor-not-found', role: 'alert' }, [
          el('h2', { class: 'card-title' }, 'Invalid OneHealth ID'),
          el('p', { class: 'state-message state-message--error mt-4' }, msg),
        ])
      );
      searchInput.focus();
      return;
    }

    const prevXrayRoot = document.getElementById('xray-viewer-root');
    if (prevXrayRoot) initXrayViewer(prevXrayRoot, []);
    const prevAngioRoot = document.getElementById('angiogram-viewer-root');
    if (prevAngioRoot) initAngiogramViewer(prevAngioRoot, []);
    const prevEcgRoot = document.getElementById('ecg-viewer-root');
    if (prevEcgRoot) initEcgViewer(prevEcgRoot, []);

    setLoading(searchBtn, true, 'Searching...');
    resultsArea.replaceChildren(
      el('section', { class: 'card', 'aria-busy': 'true' }, [
        el('p', { class: 'state-message' }, `Looking up ${normalized}...`),
        el('div', { class: 'skeleton-block' }),
        el('div', { class: 'skeleton-block skeleton-block--short' }),
      ])
    );

    const { data: patient, error } = await getPatientById(normalized);
    setLoading(searchBtn, false);

    if (error || !patient) {
      activePatient = null;
      const errMsg = error?.message || `No patient found with ID "${normalized}".`;
      toast(errMsg, 'error');
      resultsArea.replaceChildren(
        el('section', { class: 'card doctor-not-found', role: 'alert' }, [
          el('h2', { class: 'card-title' }, 'Patient not found'),
          el('p', { class: 'state-message state-message--error mt-4' }, errMsg),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-outline',
              onClick: () => {
                searchInput.focus();
                searchInput.select();
              },
            },
            'Try another ID'
          ),
        ])
      );
      return;
    }

    activePatient = patient;
    activeTab = 'timeline';
    timelineState = { loading: true, error: null, data: [], filter: 'all' };
    rxState = { loading: true, error: null, data: null };
    filesState = { loading: true, error: null, data: [] };
    labsState = { loading: true, error: null, data: [] };

    saveRecentId(patient.onehealth_id);
    renderRecentChips();
    renderPatientWorkspace(patient);

    await Promise.all([
      refreshTimeline(),
      refreshPrescription(),
      refreshFiles(),
      refreshLabs(),
    ]);
  }

  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    lookupPatient(searchInput.value);
  });

  scanQrBtn.addEventListener('click', () => {
    openQrScannerModal((decodedId) => {
      searchInput.value = decodedId;
      lookupPatient(decodedId);
    });
  });

  renderRecentChips();
  renderInitialEmpty();
}
