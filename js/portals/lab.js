/**
 * Lab Technician Portal controller.
 * Provides patient confirmation lookup (manual ID or QR scan),
 * and a unified 4-tab workspace (Upload scan, Lab numbers / Vitals, ECG data, Recent uploads).
 * Uses only /js/api.js for data operations.
 */
import {
  getPatientById,
  uploadFile,
  addLabResult,
  addEcgData,
  getFiles,
  getLabResults,
} from '../api.js';
import { el, formatDate, setLoading, toast } from '../ui.js';
import { openQrScannerModal } from '../components/qr-scanner.js';

const ONEHEALTH_ID_REGEX = /^[mf]-\d{6}$/;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

const TEST_PRESETS = [
  { name: 'Hemoglobin', category: 'blood', unit: 'g/dL', ref_low: 12.0, ref_high: 17.5 },
  { name: 'WBC', category: 'blood', unit: '10^9/L', ref_low: 4.0, ref_high: 11.0 },
  { name: 'Platelets', category: 'blood', unit: '10^9/L', ref_low: 150, ref_high: 450 },
  { name: 'Fasting Glucose', category: 'blood', unit: 'mg/dL', ref_low: 70, ref_high: 99 },
  { name: 'Cholesterol', category: 'blood', unit: 'mg/dL', ref_low: 0, ref_high: 200 },
  { name: 'Creatinine', category: 'blood', unit: 'mg/dL', ref_low: 0.6, ref_high: 1.3 },
  { name: 'Systolic BP', category: 'vitals', unit: 'mmHg', ref_low: 90, ref_high: 120 },
  { name: 'Diastolic BP', category: 'vitals', unit: 'mmHg', ref_low: 60, ref_high: 80 },
  { name: 'Heart Rate', category: 'vitals', unit: 'bpm', ref_low: 60, ref_high: 100 },
  { name: 'SpO2', category: 'vitals', unit: '%', ref_low: 95, ref_high: 100 },
  { name: 'Weight', category: 'vitals', unit: 'kg', ref_low: '', ref_high: '' },
  { name: 'Temperature', category: 'vitals', unit: '°C', ref_low: 36.1, ref_high: 37.2 },
];

const PRESET_BY_NAME = new Map(TEST_PRESETS.map((p) => [p.name.toLowerCase(), p]));

const FILE_TYPE_LABELS = {
  xray: 'X-ray',
  ultrasound: 'Ultrasound',
  angiogram: 'Angiogram',
  ecg: 'ECG',
  other: 'Other',
};

function todayIsoDate() {
  return new Date().toISOString().split('T')[0];
}

function validateScanFileMatch(file, fileType) {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|tiff?)$/.test(name);
  const isVideo =
    mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogg)$/.test(name);

  if (fileType === 'xray' || fileType === 'ultrasound') {
    if (!isImage) {
      return 'X-ray and Ultrasound uploads must be image files (e.g. PNG, JPG, WebP).';
    }
  } else if (fileType === 'angiogram') {
    if (!isVideo) {
      return 'Angiogram uploads must be video files (e.g. MP4, WebM).';
    }
  } else if (!isImage && !isVideo) {
    return 'Please choose an image or video file.';
  }
  return null;
}

/**
 * Parse comma- or newline-separated numeric ECG samples from text.
 * Skips a single optional non-numeric header row if present.
 * @param {string} text
 * @returns {{ samples: number[], error: string|null }}
 */
function parseEcgText(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { samples: [], error: 'The selected ECG file is empty.' };
  }

  let tokens = cleaned
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length > 1 && Number.isNaN(Number(tokens[0]))) {
    // Allow a single descriptive header like "mV" or "sample"
    tokens = tokens.slice(1);
  }

  const samples = [];
  for (let i = 0; i < tokens.length; i++) {
    const val = Number(tokens[i]);
    if (!Number.isFinite(val)) {
      return {
        samples: [],
        error: `Invalid number "${tokens[i]}" at entry #${i + 1}. File must contain numeric mV samples.`,
      };
    }
    samples.push(val);
  }

  if (samples.length < 10) {
    return {
      samples: [],
      error: `Found only ${samples.length} samples. Please upload at least 10 numeric ECG samples.`,
    };
  }

  return { samples, error: null };
}

/**
 * Initialize and mount the Lab Technician Portal inside `#portal-main`.
 */
export function initLabPortal() {
  const root = document.getElementById('portal-main');
  if (!root) return;

  let activePatient = null;
  let activeTab = 'scan';

  // 1. Patient Lookup Card
  const searchInput = el('input', {
    id: 'lab-search-input',
    class: 'input doctor-search-input',
    type: 'text',
    placeholder: 'Enter OneHealth ID (e.g. m-942738)',
    autocomplete: 'off',
    'aria-label': 'Patient OneHealth ID',
  });
  const lookupBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Look Up Patient');
  const scanQrBtn = el('button', { type: 'button', class: 'btn btn-secondary' }, 'Scan QR');
  const demoChipsEl = el('div', { class: 'recent-chips' }, [
    el('span', { class: 'recent-chips-label' }, 'Demo ID:'),
    el(
      'button',
      {
        type: 'button',
        class: 'chip is-active',
        onClick: () => {
          searchInput.value = 'm-942738';
          lookupPatient('m-942738');
        },
      },
      'm-942738'
    ),
  ]);
  const patientConfirmBox = el('div', { class: 'lab-patient-confirm', hidden: true });

  const lookupCard = el('section', { class: 'panel' }, [
    el('div', { class: 'panel-header' }, [
      el('div', {}, [
        el('span', { class: 'label' }, 'STEP 01 / CONFIRM PATIENT'),
        el('h1', { class: 'panel-title mt-1' }, 'Patient Verification'),
      ]),
      el('span', { class: 'badge badge-neutral' }, 'Required before upload'),
    ]),
    el('form', { class: 'doctor-search-form' }, [
      searchInput,
      el('div', { class: 'doctor-search-buttons' }, [lookupBtn, scanQrBtn]),
    ]),
    demoChipsEl,
    patientConfirmBox,
  ]);

  // 2. Three-Tab Upload Workspace (disabled until patient confirmed)
  const lockNotice = el(
    'div',
    { class: 'lab-lock-notice' },
    'Look up and confirm a patient above to enable uploads and lab entries.'
  );

  const tabDefs = [
    { id: 'scan', label: 'Upload scan' },
    { id: 'labs', label: 'Lab numbers / Vitals' },
    { id: 'ecg', label: 'ECG data' },
    { id: 'recent', label: 'Recent uploads' },
  ];

  const tabButtons = {};
  const tabList = el(
    'div',
    { class: 'pill-tabs lab-pill-tabs', role: 'tablist', 'aria-label': 'Lab workspace sections' },
    tabDefs.map((tab) => {
      const btn = el(
        'button',
        {
          id: `lab-tab-btn-${tab.id}`,
          type: 'button',
          class: 'pill-tab',
          role: 'tab',
          'aria-controls': `lab-panel-${tab.id}`,
          'aria-selected': String(tab.id === activeTab),
          onClick: () => switchTab(tab.id),
        },
        tab.label
      );
      tabButtons[tab.id] = btn;
      return btn;
    })
  );

  // --- Form 1: Upload scan ---
  const scanFileInput = el('input', {
    id: 'scan-file-input',
    class: 'input',
    type: 'file',
    accept: 'image/*,video/*',
    required: true,
  });
  const scanTypeSelect = el('select', { id: 'scan-type-select', class: 'select', required: true }, [
    el('option', { value: 'xray' }, 'X-ray'),
    el('option', { value: 'ultrasound' }, 'Ultrasound'),
    el('option', { value: 'angiogram' }, 'Angiogram video'),
    el('option', { value: 'other' }, 'Other'),
  ]);
  const scanTitleInput = el('input', {
    id: 'scan-title-input',
    class: 'input',
    type: 'text',
    placeholder: 'e.g. Chest PA X-ray',
    required: true,
  });
  const scanDateInput = el('input', {
    id: 'scan-date-input',
    class: 'input',
    type: 'date',
    value: todayIsoDate(),
    max: todayIsoDate(),
  });
  const scanNotesInput = el('textarea', {
    id: 'scan-notes-input',
    class: 'textarea',
    placeholder: 'Optional technician notes or view description...',
  });
  const scanProgressWrap = el('div', { class: 'lab-progress-wrap', hidden: true }, [
    el('div', { class: 'lab-progress-bar' }, [el('div', { class: 'lab-progress-fill' })]),
    el('span', { class: 'lab-progress-text' }, 'Uploading file to secure storage...'),
  ]);
  const scanSubmitBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Upload Scan');

  scanFileInput.addEventListener('change', () => {
    const f = scanFileInput.files?.[0];
    if (f && !scanTitleInput.value.trim()) {
      scanTitleInput.value = f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    }
  });

  const scanForm = el('form', { class: 'lab-form' }, [
    el('div', { class: 'form-row' }, [
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'scan-file-input' }, 'Scan File (max 50 MB) *'),
        scanFileInput,
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'scan-type-select' }, 'Scan Type *'),
        scanTypeSelect,
      ]),
    ]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'scan-title-input' }, 'Title *'),
        scanTitleInput,
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'scan-date-input' }, 'Date Taken'),
        scanDateInput,
      ]),
    ]),
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label', for: 'scan-notes-input' }, 'Notes'),
      scanNotesInput,
    ]),
    scanProgressWrap,
    scanSubmitBtn,
  ]);

  const scanFieldset = el('fieldset', { class: 'lab-fieldset', disabled: true }, [scanForm]);
  const panelScan = el(
    'div',
    { id: 'lab-panel-scan', role: 'tabpanel', 'aria-labelledby': 'lab-tab-btn-scan' },
    [scanFieldset]
  );

  // --- Form 2: Lab numbers / Vitals ---
  const datalistEl = el(
    'datalist',
    { id: 'lab-test-suggestions' },
    TEST_PRESETS.map((p) => el('option', { value: p.name }))
  );
  const labRowsContainer = el('div', { class: 'lab-rows-container' });
  const labRows = [];

  function syncLabRemoveButtons() {
    labRows.forEach((r) => {
      const btn = r.rowEl.querySelector('.lab-remove-row-btn');
      if (btn) btn.disabled = labRows.length <= 1;
    });
  }

  let labRowSeq = 0;

  function createLabRow() {
    const rowUid = `lab-row-${++labRowSeq}`;
    const catSelect = el('select', { id: `${rowUid}-cat`, class: 'select', required: true }, [
      el('option', { value: 'blood' }, 'Blood Panel'),
      el('option', { value: 'vitals' }, 'Vitals'),
    ]);
    const testInput = el('input', {
      id: `${rowUid}-test`,
      class: 'input',
      type: 'text',
      list: 'lab-test-suggestions',
      placeholder: 'e.g. Hemoglobin',
      required: true,
    });
    const valueInput = el('input', {
      id: `${rowUid}-value`,
      class: 'input',
      type: 'number',
      step: 'any',
      placeholder: 'e.g. 13.8',
      required: true,
    });
    const unitInput = el('input', {
      id: `${rowUid}-unit`,
      class: 'input',
      type: 'text',
      placeholder: 'e.g. g/dL',
    });
    const refLowInput = el('input', {
      id: `${rowUid}-low`,
      class: 'input',
      type: 'number',
      step: 'any',
      placeholder: 'Low',
    });
    const refHighInput = el('input', {
      id: `${rowUid}-high`,
      class: 'input',
      type: 'number',
      step: 'any',
      placeholder: 'High',
    });
    const dateInput = el('input', {
      id: `${rowUid}-date`,
      class: 'input',
      type: 'date',
      value: todayIsoDate(),
      max: todayIsoDate(),
    });

    testInput.addEventListener('change', () => {
      const preset = PRESET_BY_NAME.get(testInput.value.trim().toLowerCase());
      if (preset) {
        catSelect.value = preset.category;
        if (!unitInput.value) unitInput.value = preset.unit;
        if (refLowInput.value === '' && preset.ref_low !== '') refLowInput.value = String(preset.ref_low);
        if (refHighInput.value === '' && preset.ref_high !== '') refHighInput.value = String(preset.ref_high);
      }
    });

    const removeBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-outline btn-sm lab-remove-row-btn',
        onClick: () => {
          if (labRows.length <= 1) return;
          const idx = labRows.indexOf(entry);
          if (idx !== -1) {
            labRows.splice(idx, 1);
            entry.rowEl.remove();
            syncLabRemoveButtons();
          }
        },
      },
      'Remove'
    );

    const rowEl = el('div', { class: 'lab-entry-row' }, [
      el('div', { class: 'rx-writer-row-head' }, [
        el('strong', { class: 'rx-writer-row-title' }, 'Test / Vital Reading'),
        removeBtn,
      ]),
      el('div', { class: 'lab-entry-grid' }, [
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-cat` }, 'Category *'), catSelect]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-test` }, 'Test Name *'), testInput]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-value` }, 'Value *'), valueInput]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-unit` }, 'Unit'), unitInput]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-low` }, 'Ref Low'), refLowInput]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-high` }, 'Ref High'), refHighInput]),
        el('div', { class: 'form-group' }, [el('label', { class: 'label', for: `${rowUid}-date` }, 'Date'), dateInput]),
      ]),
    ]);

    const entry = {
      rowEl,
      readValue: () => ({
        category: catSelect.value,
        test_name: testInput.value.trim(),
        value: valueInput.value,
        unit: unitInput.value.trim(),
        ref_low: refLowInput.value,
        ref_high: refHighInput.value,
        recorded_at: dateInput.value ? new Date(`${dateInput.value}T12:00:00`).toISOString() : undefined,
      }),
    };

    return entry;
  }

  function addLabRow() {
    const entry = createLabRow();
    labRows.push(entry);
    labRowsContainer.appendChild(entry.rowEl);
    syncLabRemoveButtons();
  }

  function resetLabRows() {
    labRows.length = 0;
    labRowsContainer.replaceChildren();
    addLabRow();
  }

  resetLabRows();

  const addLabRowBtn = el(
    'button',
    { type: 'button', class: 'btn btn-secondary', onClick: addLabRow },
    '+ Add Row'
  );
  const labSubmitBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save Lab Results');

  const labForm = el('form', { class: 'lab-form' }, [
    datalistEl,
    labRowsContainer,
    el('div', { class: 'lab-form-actions' }, [addLabRowBtn, labSubmitBtn]),
  ]);

  const labFieldset = el('fieldset', { class: 'lab-fieldset', disabled: true }, [labForm]);
  const panelLabs = el(
    'div',
    { id: 'lab-panel-labs', role: 'tabpanel', 'aria-labelledby': 'lab-tab-btn-labs' },
    [labFieldset]
  );

  // --- Form 3: ECG data ---
  let parsedEcgSamples = [];
  const ecgFileInput = el('input', {
    id: 'ecg-file-input',
    class: 'input',
    type: 'file',
    accept: '.csv,.txt,text/csv,text/plain',
    required: true,
  });
  const ecgRateInput = el('input', {
    id: 'ecg-rate-input',
    class: 'input',
    type: 'number',
    min: '1',
    max: '5000',
    value: '250',
    required: true,
  });
  const ecgTitleInput = el('input', {
    id: 'ecg-title-input',
    class: 'input',
    type: 'text',
    placeholder: 'e.g. 12-Lead Strip Lead II',
    required: true,
  });
  const ecgNotesInput = el('textarea', {
    id: 'ecg-notes-input',
    class: 'textarea',
    placeholder: 'Optional ECG notes...',
  });
  const ecgPreviewInfo = el('p', { class: 'input-hint' }, 'Upload a CSV or TXT file containing mV numbers.');
  const ecgSubmitBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save ECG Data');

  ecgFileInput.addEventListener('change', async () => {
    parsedEcgSamples = [];
    const file = ecgFileInput.files?.[0];
    if (!file) {
      ecgPreviewInfo.className = 'input-hint';
      ecgPreviewInfo.textContent = 'Upload a CSV or TXT file containing mV numbers.';
      return;
    }

    if (!ecgTitleInput.value.trim()) {
      ecgTitleInput.value = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    }

    let text = '';
    try {
      text = await file.text();
    } catch {
      ecgPreviewInfo.className = 'input-error';
      ecgPreviewInfo.textContent = 'Could not read the selected file.';
      toast('Could not read the selected ECG file.', 'error');
      return;
    }
    const { samples, error } = parseEcgText(text);
    if (error) {
      ecgPreviewInfo.className = 'input-error';
      ecgPreviewInfo.textContent = error;
      return;
    }

    parsedEcgSamples = samples;
    const rate = Number(ecgRateInput.value) || 250;
    const dur = (samples.length / rate).toFixed(2);
    ecgPreviewInfo.className = 'lab-ecg-ok';
    ecgPreviewInfo.textContent = `Ready: ${samples.length.toLocaleString()} samples (${dur} s at ${rate} Hz).`;
  });

  ecgRateInput.addEventListener('input', () => {
    if (parsedEcgSamples.length > 0) {
      const rate = Number(ecgRateInput.value) || 250;
      const dur = (parsedEcgSamples.length / rate).toFixed(2);
      ecgPreviewInfo.textContent = `Ready: ${parsedEcgSamples.length.toLocaleString()} samples (${dur} s at ${rate} Hz).`;
    }
  });

  const ecgForm = el('form', { class: 'lab-form' }, [
    el('div', { class: 'form-row' }, [
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'ecg-file-input' }, 'ECG CSV / TXT File *'),
        ecgFileInput,
        ecgPreviewInfo,
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { class: 'label', for: 'ecg-rate-input' }, 'Sample Rate (Hz) *'),
        ecgRateInput,
      ]),
    ]),
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label', for: 'ecg-title-input' }, 'Title *'),
      ecgTitleInput,
    ]),
    el('div', { class: 'form-group' }, [
      el('label', { class: 'label', for: 'ecg-notes-input' }, 'Notes'),
      ecgNotesInput,
    ]),
    ecgSubmitBtn,
  ]);

  const ecgFieldset = el('fieldset', { class: 'lab-fieldset', disabled: true }, [ecgForm]);
  const panelEcg = el(
    'div',
    { id: 'lab-panel-ecg', role: 'tabpanel', 'aria-labelledby': 'lab-tab-btn-ecg' },
    [ecgFieldset]
  );

  // --- Tab 4: Recent uploads for this patient ---
  const recentListWrap = el('div', {}, [
    el('p', { class: 'state-message' }, 'Confirm a patient above to view recent uploads.'),
  ]);
  const panelRecent = el(
    'div',
    { id: 'lab-panel-recent', role: 'tabpanel', 'aria-labelledby': 'lab-tab-btn-recent' },
    [recentListWrap]
  );

  const panelsByTab = { scan: panelScan, labs: panelLabs, ecg: panelEcg, recent: panelRecent };

  function syncLockNoticeVisibility() {
    lockNotice.hidden = Boolean(activePatient) || activeTab === 'recent';
  }

  function switchTab(nextTab) {
    activeTab = nextTab;
    for (const t of tabDefs) {
      const selected = t.id === nextTab;
      tabButtons[t.id].setAttribute('aria-selected', String(selected));
      panelsByTab[t.id].hidden = !selected;
    }
    syncLockNoticeVisibility();
  }
  switchTab(activeTab);

  const workspaceCard = el('section', { class: 'panel lab-workspace-card is-locked' }, [
    el('div', { class: 'panel-header' }, [
      el('div', {}, [
        el('span', { class: 'label' }, 'STEP 02 / UPLOAD & RECORD RESULTS'),
        el('h2', { class: 'panel-title mt-1' }, 'Lab Workspace'),
      ]),
    ]),
    tabList,
    lockNotice,
    panelScan,
    panelLabs,
    panelEcg,
    panelRecent,
  ]);

  root.replaceChildren(
    el('div', { class: 'lab-portal' }, [lookupCard, workspaceCard])
  );

  function setWorkspaceEnabled(enabled) {
    scanFieldset.disabled = !enabled;
    labFieldset.disabled = !enabled;
    ecgFieldset.disabled = !enabled;
    workspaceCard.classList.toggle('is-locked', !enabled);
    syncLockNoticeVisibility();
  }

  async function refreshRecentUploads() {
    if (!activePatient) {
      tabButtons.recent.textContent = 'Recent uploads';
      recentListWrap.replaceChildren(
        el('p', { class: 'state-message' }, 'Confirm a patient above to view recent uploads.')
      );
      return;
    }

    recentListWrap.replaceChildren(
      el('div', { 'aria-busy': 'true' }, [el('div', { class: 'skeleton-block skeleton-block--short' })])
    );

    const [filesRes, labsRes] = await Promise.all([
      getFiles(activePatient.onehealth_id),
      getLabResults(activePatient.onehealth_id),
    ]);

    if (filesRes.error && labsRes.error) {
      tabButtons.recent.textContent = 'Recent uploads';
      recentListWrap.replaceChildren(
        el('p', { class: 'state-message state-message--error' }, 'Could not load recent uploads.')
      );
      return;
    }

    const fileEntries = (filesRes.data || []).map((f) => ({
      kind: FILE_TYPE_LABELS[f.file_type] || 'File',
      badgeClass: f.file_type === 'ecg' ? 'badge-danger' : 'badge-primary',
      title: f.title || FILE_TYPE_LABELS[f.file_type] || 'Upload',
      detail: f.notes || (f.ecg_data ? `${f.ecg_data.length} samples @ ${f.ecg_sample_rate || 250} Hz` : ''),
      timestamp: f.taken_at || f.created_at,
    }));

    const labEntries = (labsRes.data || []).map((r) => ({
      kind: r.category === 'vitals' ? 'Vitals' : 'Blood Lab',
      badgeClass: r.category === 'vitals' ? 'badge-info' : 'badge-success',
      title: r.test_name,
      detail: `${r.value}${r.unit ? ' ' + r.unit : ''}`,
      timestamp: r.recorded_at || r.created_at,
    }));

    const combined = [...fileEntries, ...labEntries]
      .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
      .slice(0, 12);

    tabButtons.recent.textContent =
      combined.length > 0 ? `Recent uploads (${combined.length})` : 'Recent uploads';

    if (combined.length === 0) {
      recentListWrap.replaceChildren(
        el('p', { class: 'state-message' }, 'No uploads recorded for this patient yet.')
      );
      return;
    }

    recentListWrap.replaceChildren(
      el(
        'ul',
        { class: 'lab-recent-list' },
        combined.map((item) => {
          const ts = formatDate(item.timestamp, { includeTime: true }) || 'Just now';
          return el('li', {}, [
            el('div', { class: 'row-link row-link--static' }, [
              el('div', { class: 'row-link-body' }, [
                el('span', { class: 'row-link-caption' }, `${item.kind} · ${ts}`),
                el(
                  'span',
                  { class: 'row-link-title' },
                  item.detail ? `${item.title}: ${item.detail}` : item.title
                ),
              ]),
              el('span', { class: 'row-link-arrow', 'aria-hidden': 'true' }, '✓'),
            ]),
          ]);
        })
      )
    );
  }

  async function lookupPatient(rawId) {
    const normalized = String(rawId || '').trim().toLowerCase();
    searchInput.value = normalized;

    if (!ONEHEALTH_ID_REGEX.test(normalized)) {
      activePatient = null;
      setWorkspaceEnabled(false);
      patientConfirmBox.hidden = false;
      patientConfirmBox.className = 'lab-patient-confirm is-error';
      patientConfirmBox.textContent = 'Invalid OneHealth ID. Expected m- or f- followed by 6 digits.';
      toast('Invalid OneHealth ID format.', 'error');
      refreshRecentUploads();
      return;
    }

    setLoading(lookupBtn, true, 'Checking...');
    const { data: patient, error } = await getPatientById(normalized);
    setLoading(lookupBtn, false);

    if (error || !patient) {
      activePatient = null;
      setWorkspaceEnabled(false);
      patientConfirmBox.hidden = false;
      patientConfirmBox.className = 'lab-patient-confirm is-error';
      patientConfirmBox.textContent = error?.message || `No patient found with ID "${normalized}".`;
      toast(patientConfirmBox.textContent, 'error');
      refreshRecentUploads();
      return;
    }

    activePatient = patient;
    setWorkspaceEnabled(true);
    patientConfirmBox.hidden = false;
    patientConfirmBox.className = 'lab-patient-confirm is-confirmed';
    patientConfirmBox.replaceChildren(
      el('div', { class: 'callsign lab-confirm-callsign' }, [
        el('div', { class: 'lab-confirm-left' }, [
          el('span', { class: 'status-dot', 'aria-hidden': 'true' }),
          el('strong', { class: 'callsign-code' }, patient.onehealth_id),
        ]),
        el('div', { class: 'lab-confirm-right' }, [
          el('strong', { class: 'lab-confirmed-name' }, patient.full_name || 'Patient'),
          patient.phone ? el('span', { class: 'text-muted' }, ` · ${patient.phone}`) : null,
        ]),
      ])
    );
    toast(`Confirmed: ${patient.full_name} (${patient.onehealth_id})`, 'success');
    await refreshRecentUploads();
  }

  lookupCard.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    lookupPatient(searchInput.value);
  });

  scanQrBtn.addEventListener('click', () => {
    openQrScannerModal((decodedId) => {
      searchInput.value = decodedId;
      lookupPatient(decodedId);
    });
  });

  // Submit Handler 1: Upload Scan
  scanForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activePatient) return;

    const file = scanFileInput.files?.[0];
    if (!file) {
      toast('Please choose a scan file.', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast('File is larger than the 50 MB limit.', 'error');
      return;
    }

    const fileType = scanTypeSelect.value;
    const mismatchMsg = validateScanFileMatch(file, fileType);
    if (mismatchMsg) {
      toast(mismatchMsg, 'error');
      return;
    }

    const title = scanTitleInput.value.trim();
    if (!title) {
      toast('Please enter a scan title.', 'error');
      return;
    }

    const takenAt = scanDateInput.value
      ? new Date(`${scanDateInput.value}T12:00:00`).toISOString()
      : undefined;

    scanProgressWrap.hidden = false;
    setLoading(scanSubmitBtn, true, 'Uploading...');
    const { error } = await uploadFile(activePatient.onehealth_id, file, {
      file_type: fileType,
      title,
      notes: scanNotesInput.value.trim(),
      taken_at: takenAt,
    });
    setLoading(scanSubmitBtn, false);
    scanProgressWrap.hidden = true;

    if (error) {
      toast(error.message || 'Upload failed.', 'error');
      return;
    }

    toast('Scan uploaded successfully!', 'success');
    scanForm.reset();
    scanDateInput.value = todayIsoDate();
    await refreshRecentUploads();
  });

  // Submit Handler 2: Lab Numbers / Vitals
  labForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activePatient) return;

    const entries = labRows.map((r) => r.readValue());
    for (let i = 0; i < entries.length; i++) {
      if (!entries[i].test_name || entries[i].value === '') {
        toast(`Row #${i + 1} needs a test name and value.`, 'error');
        return;
      }
    }

    setLoading(labSubmitBtn, true, 'Saving...');
    const results = await Promise.all(
      entries.map((row) => addLabResult(activePatient.onehealth_id, row))
    );
    setLoading(labSubmitBtn, false);

    const failed = results.filter((r) => r.error);
    if (failed.length > 0) {
      toast(
        `${failed.length} of ${entries.length} entries failed: ${failed[0].error.message}`,
        'error'
      );
      await refreshRecentUploads();
      return;
    }

    toast(`Saved ${entries.length} lab/vital result${entries.length === 1 ? '' : 's'}!`, 'success');
    resetLabRows();
    await refreshRecentUploads();
  });

  // Submit Handler 3: ECG Data
  ecgForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activePatient) return;

    const file = ecgFileInput.files?.[0];
    if (!file) {
      toast('Please choose a CSV or TXT ECG file.', 'error');
      return;
    }

    if (parsedEcgSamples.length === 0) {
      let text = '';
      try {
        text = await file.text();
      } catch {
        toast('Could not read the selected ECG file.', 'error');
        return;
      }
      const { samples, error: parseErr } = parseEcgText(text);
      if (parseErr) {
        toast(parseErr, 'error');
        return;
      }
      parsedEcgSamples = samples;
    }

    const sampleRate = Number(ecgRateInput.value);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      toast('Sample rate must be a positive number (Hz).', 'error');
      return;
    }

    const title = ecgTitleInput.value.trim();
    if (!title) {
      toast('Please enter an ECG title.', 'error');
      return;
    }

    setLoading(ecgSubmitBtn, true, 'Saving ECG...');
    const { error } = await addEcgData(activePatient.onehealth_id, {
      title,
      samples: parsedEcgSamples,
      sampleRate,
      notes: ecgNotesInput.value.trim(),
    });
    setLoading(ecgSubmitBtn, false);

    if (error) {
      toast(error.message || 'Could not save ECG data.', 'error');
      return;
    }

    toast('ECG recording saved!', 'success');
    parsedEcgSamples = [];
    ecgForm.reset();
    ecgRateInput.value = '250';
    ecgPreviewInfo.className = 'input-hint';
    ecgPreviewInfo.textContent = 'Upload a CSV or TXT file containing mV numbers.';
    await refreshRecentUploads();
  });

  setWorkspaceEnabled(false);
}
