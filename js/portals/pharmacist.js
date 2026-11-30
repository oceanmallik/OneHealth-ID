/**
 * Pharmacist Portal controller.
 * High-contrast, large-type counter dispense view.
 * Calls `getActivePrescription` ONLY on search (no timeline or history loaded).
 */
import { getActivePrescription } from '../api.js';
import { el, formatDate, setLoading, toast } from '../ui.js';
import { openQrScannerModal } from '../components/qr-scanner.js';

const ONEHEALTH_ID_REGEX = /^[mf]-\d{6}$/;

function normalizeTags(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function parseScheduleCounts(schedule) {
  const parts = typeof schedule === 'string'
    ? schedule.trim().split('-').map((p) => p.trim())
    : [];
  const labels = ['Morning', 'Noon', 'Night'];

  return labels.map((label, idx) => {
    const raw = parts[idx] ?? '0';
    const num = Number(raw);
    const active = raw !== '' && raw !== '0' && (Number.isNaN(num) ? true : num > 0);
    return {
      label,
      count: raw || '0',
      active,
    };
  });
}

function renderMedicineDispenseCard(item, index) {
  const slots = parseScheduleCounts(item.schedule);

  return el('article', { class: 'pharm-med-card' }, [
    el('div', { class: 'pharm-med-head' }, [
      el('div', { class: 'pharm-med-title-wrap' }, [
        el('span', { class: 'pharm-med-num' }, `${index + 1}.`),
        el('h3', { class: 'pharm-med-name' }, item.medicine_name || 'Medicine'),
      ]),
      el('div', { class: 'pharm-dosage-box', 'aria-label': `Dosage ${item.dosage || 'not specified'}` }, [
        el('span', { class: 'pharm-dosage-label' }, 'DOSAGE'),
        el('strong', { class: 'pharm-dosage-val' }, item.dosage || 'See note'),
      ]),
    ]),

    el(
      'div',
      { class: 'rx-schedule', role: 'group', 'aria-label': `Schedule ${item.schedule || ''}` },
      slots.map((slot) =>
        el(
          'div',
          { class: `rx-slot ${slot.active ? 'rx-slot--taken' : 'rx-slot--empty'}` },
          [
            el(
              'div',
              { class: `rx-square ${slot.active ? 'rx-square--filled' : 'rx-square--empty'}`, 'aria-hidden': 'true' },
              slot.active ? slot.count : ''
            ),
            el('span', { class: 'rx-slot-label' }, slot.label),
            el('span', { class: 'rx-slot-status' }, slot.active ? 'Take' : 'Skip'),
          ]
        )
      )
    ),

    el('div', { class: 'pharm-med-details' }, [
      item.when_to_take
        ? el('span', { class: 'pharm-detail-chip' }, [
            el('strong', {}, 'When: '),
            item.when_to_take,
          ])
        : null,
      item.duration_days
        ? el('span', { class: 'pharm-detail-chip' }, [
            el('strong', {}, 'Duration: '),
            `${item.duration_days} ${Number(item.duration_days) === 1 ? 'day' : 'days'}`,
          ])
        : null,
    ]),

    item.instructions
      ? el('p', { class: 'pharm-med-instructions' }, [
          el('strong', {}, 'Instructions: '),
          item.instructions,
        ])
      : null,
  ]);
}

function renderAllergiesRow(allergies) {
  return el('div', { class: 'pharm-allergy-box' }, [
    el('span', { class: 'pharm-allergy-label' }, 'ALLERGIES (DOUBLE-CHECK):'),
    el(
      'div',
      { class: 'pharm-allergy-badges' },
      allergies.length > 0
        ? allergies.map((a) => el('span', { class: 'badge pharm-allergy-badge' }, a))
        : [el('span', { class: 'badge badge-success' }, 'No known allergies')]
    ),
  ]);
}

/**
 * Initialize and mount the Pharmacist Portal inside `#portal-main`.
 */
export function initPharmacistPortal() {
  const root = document.getElementById('portal-main');
  if (!root) return;

  const searchInput = el('input', {
    id: 'pharm-search-input',
    class: 'input pharm-search-input',
    type: 'text',
    placeholder: 'Patient OneHealth ID (e.g. m-942738)',
    autocomplete: 'off',
    'aria-label': 'Patient OneHealth ID',
  });
  const searchBtn = el('button', { type: 'submit', class: 'btn btn-primary btn-lg-tap' }, 'Look Up');
  const scanQrBtn = el('button', { type: 'button', class: 'btn btn-secondary btn-lg-tap' }, 'Scan QR');
  const demoChipsEl = el('div', { class: 'recent-chips' }, [
    el('span', { class: 'recent-chips-label' }, 'Demo ID:'),
    el(
      'button',
      {
        type: 'button',
        class: 'chip is-active',
        onClick: () => {
          searchInput.value = 'm-942738';
          lookupPrescription('m-942738');
        },
      },
      'm-942738'
    ),
  ]);

  const searchCard = el('section', { class: 'panel pharm-search-card no-print' }, [
    el('div', { class: 'panel-header' }, [
      el('div', {}, [
        el('span', { class: 'label' }, 'DISPENSE COUNTER'),
        el('h1', { class: 'panel-title mt-1' }, 'Active Prescription Lookup'),
      ]),
      el('span', { class: 'badge badge-primary' }, 'Active Rx Only'),
    ]),
    el('form', { class: 'pharm-search-form' }, [
      searchInput,
      el('div', { class: 'doctor-search-buttons' }, [searchBtn, scanQrBtn]),
    ]),
    demoChipsEl,
  ]);

  const resultsArea = el('div', { class: 'pharm-results-area' });

  root.replaceChildren(
    el('div', { class: 'pharmacist-portal' }, [searchCard, resultsArea])
  );

  function renderInitialEmpty() {
    resultsArea.replaceChildren(
      el('section', { class: 'card no-print' }, [
        el('h2', { class: 'card-title' }, 'Ready for next patient'),
        el(
          'p',
          { class: 'state-message mt-4' },
          'Enter a OneHealth ID or scan the patient’s Health Card QR code to view only their current active prescription and allergy check.'
        ),
      ])
    );
  }

  async function lookupPrescription(rawId) {
    const normalized = String(rawId || '').trim().toLowerCase();
    searchInput.value = normalized;

    if (!ONEHEALTH_ID_REGEX.test(normalized)) {
      const msg = 'Invalid OneHealth ID. Expected m- or f- followed by 6 digits (e.g. m-132453).';
      toast(msg, 'error');
      resultsArea.replaceChildren(
        el('section', { class: 'card no-print', role: 'alert' }, [
          el('h2', { class: 'card-title' }, 'Invalid OneHealth ID'),
          el('p', { class: 'state-message state-message--error mt-4' }, msg),
        ])
      );
      searchInput.focus();
      return;
    }

    setLoading(searchBtn, true, 'Checking...');
    resultsArea.replaceChildren(
      el('section', { class: 'card no-print', 'aria-busy': 'true' }, [
        el('p', { class: 'state-message' }, `Fetching active prescription for ${normalized}...`),
        el('div', { class: 'skeleton-block' }),
        el('div', { class: 'skeleton-block skeleton-block--short' }),
      ])
    );

    const { data, error } = await getActivePrescription(normalized);
    setLoading(searchBtn, false);

    if (error) {
      const errText = (error.message || '').toLowerCase();
      const isNotFound = errText.includes('not found') || errText.includes('no patient');
      const heading = isNotFound ? 'Patient not found' : 'Could not load prescription';
      toast(error.message || heading, 'error');
      resultsArea.replaceChildren(
        el('section', { class: 'card no-print', role: 'alert' }, [
          el('h2', { class: 'card-title' }, heading),
          el('p', { class: 'state-message state-message--error mt-4' }, error.message || heading),
        ])
      );
      return;
    }

    if (data && data.patient_exists === false) {
      toast('Patient not found.', 'error');
      resultsArea.replaceChildren(
        el('section', { class: 'card no-print', role: 'alert' }, [
          el('h2', { class: 'card-title' }, 'Patient not found'),
          el('p', { class: 'state-message state-message--error mt-4' }, `No patient found with ID "${normalized}".`),
        ])
      );
      return;
    }

    const patientName = data?.patient_name || data?.full_name || data?.patient?.full_name || 'Patient';
    const patientId = data?.patient_id || data?.onehealth_id || data?.patient?.onehealth_id || normalized;
    const allergies = normalizeTags(data?.allergies ?? data?.patient?.allergies);

    const rx = data?.prescription !== undefined ? data.prescription : data;
    const rawItems = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(rx?.items)
        ? rx.items
        : [];
    const items = [...rawItems].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    const hasActiveRx = Boolean(data && rx && (items.length > 0 || rx.diagnosis || rx.id));
    const doctorName = data?.doctor_name || rx?.doctor_name || 'Doctor';
    const issuedDate = formatDate(rx?.created_at || data?.created_at) || 'Date unknown';
    const diagnosis = rx?.diagnosis || data?.diagnosis || '';
    const notes = rx?.notes || data?.notes || '';

    const printBtn = hasActiveRx
      ? el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-lg-tap no-print',
            onClick: () => window.print(),
          },
          'Print / Dispense slip'
        )
      : null;

    const allergyQuickBadge = allergies.length > 0
      ? el('span', { class: 'badge pharm-allergy-badge no-print' }, `Allergies: ${allergies.length}`)
      : el('span', { class: 'badge badge-success no-print' }, 'No known allergies');

    const tabDefs = [
      { id: 'prescription', label: 'Prescription' },
      { id: 'allergies', label: 'Allergies & Safety' },
      { id: 'details', label: 'Rx Details & Notes' },
    ];

    const panelPrescription = el(
      'div',
      {
        id: 'pharm-panel-prescription',
        class: 'pharm-tab-panel',
        role: 'tabpanel',
        'aria-labelledby': 'pharm-tab-prescription',
      },
      [
        hasActiveRx
          ? el('div', { class: 'pharm-rx-summary-strip no-print' }, [
              diagnosis ? el('span', { class: 'badge badge-neutral' }, `Dx: ${diagnosis}`) : null,
              el('span', { class: 'badge badge-primary' }, `${items.length} ${items.length === 1 ? 'medicine' : 'medicines'}`),
            ].filter(Boolean))
          : null,
        !hasActiveRx
          ? el('p', { class: 'state-message mt-4' }, 'No active prescription for this patient')
          : items.length > 0
            ? el(
                'div',
                { class: 'pharm-med-list' },
                items.map((item, idx) => renderMedicineDispenseCard(item, idx))
              )
            : el('p', { class: 'state-message mt-4' }, 'No medicine items listed on this prescription.'),
      ].filter(Boolean)
    );

    const panelAllergies = el(
      'div',
      {
        id: 'pharm-panel-allergies',
        class: 'pharm-tab-panel',
        role: 'tabpanel',
        'aria-labelledby': 'pharm-tab-allergies',
      },
      [
        renderAllergiesRow(allergies),
        el('div', { class: 'pharm-rx-meta' }, [
          el('div', { class: 'pharm-meta-item' }, [
            el('span', { class: 'pharm-meta-label' }, 'Patient Name'),
            el('strong', { class: 'pharm-meta-val' }, patientName),
          ]),
          el('div', { class: 'pharm-meta-item' }, [
            el('span', { class: 'pharm-meta-label' }, 'OneHealth ID'),
            el('strong', { class: 'pharm-meta-val' }, patientId),
          ]),
        ]),
      ]
    );

    const panelDetails = el(
      'div',
      {
        id: 'pharm-panel-details',
        class: 'pharm-tab-panel',
        role: 'tabpanel',
        'aria-labelledby': 'pharm-tab-details',
      },
      [
        hasActiveRx
          ? el('div', { class: 'pharm-details-stack' }, [
              el('div', { class: 'pharm-rx-meta' }, [
                el('div', { class: 'pharm-meta-item' }, [
                  el('span', { class: 'pharm-meta-label' }, 'Doctor'),
                  el(
                    'strong',
                    { class: 'pharm-meta-val' },
                    doctorName.startsWith('Dr') ? doctorName : `Dr. ${doctorName}`
                  ),
                ]),
                el('div', { class: 'pharm-meta-item' }, [
                  el('span', { class: 'pharm-meta-label' }, 'Date Issued'),
                  el('strong', { class: 'pharm-meta-val' }, issuedDate),
                ]),
                diagnosis
                  ? el('div', { class: 'pharm-meta-item pharm-meta-item--wide' }, [
                      el('span', { class: 'pharm-meta-label' }, 'Diagnosis'),
                      el('strong', { class: 'pharm-meta-val' }, diagnosis),
                    ])
                  : null,
              ]),
              notes
                ? el('p', { class: 'pharm-rx-notes' }, [el('strong', {}, 'Notes: '), notes])
                : el('p', { class: 'state-message' }, 'No clinical notes added to this prescription.'),
            ])
          : el('p', { class: 'state-message' }, 'No active prescription details to display.'),
      ]
    );

    const panelsByTab = {
      prescription: panelPrescription,
      allergies: panelAllergies,
      details: panelDetails,
    };

    const tabButtons = {};
    let activeTab = 'prescription';

    function switchTab(nextTab) {
      activeTab = nextTab;
      for (const tab of tabDefs) {
        const selected = tab.id === nextTab;
        tabButtons[tab.id].setAttribute('aria-selected', String(selected));
        panelsByTab[tab.id].hidden = !selected;
      }
    }

    const tablist = el(
      'div',
      {
        class: 'pill-tabs pharm-pill-tabs no-print',
        role: 'tablist',
        'aria-label': 'Prescription dispense sections',
      },
      tabDefs.map((tab) => {
        const btn = el(
          'button',
          {
            id: `pharm-tab-${tab.id}`,
            type: 'button',
            class: 'pill-tab',
            role: 'tab',
            'aria-controls': panelsByTab[tab.id].id,
            'aria-selected': String(tab.id === activeTab),
            onClick: () => switchTab(tab.id),
          },
          tab.label
        );
        tabButtons[tab.id] = btn;
        return btn;
      })
    );

    switchTab(activeTab);

    const slip = el('section', { id: 'pharm-dispense-slip', class: 'card pharm-slip' }, [
      el('div', { class: 'pharm-slip-top' }, [
        el('div', { class: 'pharm-patient-banner' }, [
          el('h2', { class: 'pharm-patient-name' }, patientName),
          el('span', { class: 'badge badge-primary pharm-patient-id' }, patientId),
          allergyQuickBadge,
        ]),
        printBtn,
      ]),
      tablist,
      panelPrescription,
      panelAllergies,
      panelDetails,
    ].filter(Boolean));

    resultsArea.replaceChildren(slip);
  }

  searchCard.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    lookupPrescription(searchInput.value);
  });

  scanQrBtn.addEventListener('click', () => {
    openQrScannerModal((decodedId) => {
      searchInput.value = decodedId;
      lookupPrescription(decodedId);
    });
  });

  renderInitialEmpty();
}
