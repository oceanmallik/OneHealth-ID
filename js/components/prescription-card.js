/**
 * Reusable Active Prescription Card component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Features a lime top border, big medicine name + mono dosage,
 * and 3 square Morning / Noon / Night dose indicators.
 */
import { el, formatDate } from '../ui.js';

const DEFAULT_LABELS = {
  morning: 'Morning',
  noon: 'Noon',
  night: 'Night',
  take: 'Take',
  skip: 'Skip',
  daysLeft: (n) => (n === 1 ? '1 day left' : `${n} days left`),
  ended: 'Course ended',
};

/**
 * Parse a `M-N-N` schedule string (e.g. '1-0-1', '1-1-1', '0-0-1').
 * @param {string|null|undefined} schedule
 * @param {object} labels
 */
function parseScheduleSlots(schedule, labels) {
  const raw = typeof schedule === 'string' ? schedule.trim() : '';
  const parts = raw ? raw.split('-').map((p) => p.trim()) : [];
  const slotDefs = [
    { key: 'morning', label: labels.morning },
    { key: 'noon', label: labels.noon },
    { key: 'night', label: labels.night },
  ];

  return slotDefs.map((slot, index) => {
    const token = parts[index] ?? '0';
    const numeric = Number(token);
    const taken =
      token !== '' &&
      token !== '0' &&
      (Number.isNaN(numeric) ? true : numeric > 0);

    return {
      ...slot,
      taken,
      doseText: taken ? (token || '1') : '0',
    };
  });
}

/**
 * Compute remaining days from issuedAt + duration_days, or fallback to duration label.
 */
function formatDaysRemaining(durationDays, issuedAt, labels) {
  const days = Number(durationDays);
  if (!Number.isFinite(days) || days <= 0) return null;
  if (!issuedAt) return labels.daysLeft(days);

  const issuedMs = new Date(issuedAt).getTime();
  if (Number.isNaN(issuedMs)) return labels.daysLeft(days);

  const elapsedDays = Math.max(0, Math.floor((Date.now() - issuedMs) / 86400000));
  const remaining = Math.max(0, days - elapsedDays);
  return remaining === 0 ? labels.ended : labels.daysLeft(remaining);
}

/**
 * Build the 3-square Morning / Noon / Night dose graphic for one medicine.
 */
function renderScheduleSquares(schedule, labels) {
  const slots = parseScheduleSlots(schedule, labels);

  return el(
    'div',
    {
      class: 'rx-schedule',
      role: 'group',
      'aria-label': `Daily schedule ${schedule || 'not specified'}`,
    },
    slots.map((slot) =>
      el(
        'div',
        {
          class: `rx-slot ${slot.taken ? 'rx-slot--taken' : 'rx-slot--empty'}`,
          'aria-label': `${slot.label}: ${slot.taken ? `${labels.take} ${slot.doseText}` : labels.skip}`,
        },
        [
          el(
            'div',
            {
              class: `rx-square ${slot.taken ? 'rx-square--filled' : 'rx-square--empty'}`,
              'aria-hidden': 'true',
            },
            slot.taken ? slot.doseText : ''
          ),
          el('span', { class: 'rx-slot-label' }, slot.label),
          el('span', { class: 'rx-slot-status' }, slot.taken ? labels.take : labels.skip),
        ]
      )
    )
  );
}

/**
 * Render a single medication card inside the prescription panel.
 */
function renderMedicineItem(item, issuedAt, labels) {
  const metaChips = [];
  if (item.when_to_take) {
    metaChips.push(el('span', { class: 'rx-meta-chip' }, item.when_to_take));
  }
  const daysText = formatDaysRemaining(item.duration_days, issuedAt, labels);
  if (daysText) {
    metaChips.push(el('span', { class: 'rx-meta-chip rx-meta-chip--days' }, daysText));
  }

  return el('li', { class: 'rx-item' }, [
    el('div', { class: 'rx-item-top' }, [
      el('div', { class: 'rx-med-name' }, item.medicine_name || 'Medicine'),
      item.dosage ? el('span', { class: 'rx-dosage-mono' }, item.dosage) : null,
    ]),
    renderScheduleSquares(item.schedule, labels),
    metaChips.length > 0 ? el('div', { class: 'rx-item-meta' }, metaChips) : null,
    item.instructions
      ? el('p', { class: 'rx-item-instructions' }, item.instructions)
      : null,
  ]);
}

/**
 * Render an active prescription panel with loading, empty, and error states.
 * @param {object|null} prescription - Result from `getActivePrescription`.
 * @param {object} [options]
 * @param {boolean} [options.loading=false]
 * @param {Error|string|null} [options.error=null]
 * @param {Function|null} [options.onRetry=null]
 * @param {string} [options.heading='Current Prescription']
 * @param {object} [options.labels]
 * @returns {HTMLElement}
 */
export function renderPrescriptionCard(prescription, options = {}) {
  const {
    loading = false,
    error = null,
    onRetry = null,
    heading = 'Current Prescription',
    labels: customLabels = {},
  } = options;

  const labels = { ...DEFAULT_LABELS, ...customLabels };

  if (loading) {
    return el('section', { class: 'panel rx-panel rx-card--active', 'aria-busy': 'true' }, [
      el('div', { class: 'panel-header' }, [
        el('h2', { class: 'panel-title' }, heading),
        el('span', { class: 'badge badge-primary' }, 'Loading...'),
      ]),
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ]);
  }

  if (error) {
    const message = typeof error === 'string' ? error : error.message || 'Could not load prescription.';
    return el('section', { class: 'panel rx-panel rx-card--error', role: 'alert' }, [
      el('div', { class: 'panel-header' }, [
        el('h2', { class: 'panel-title' }, heading),
      ]),
      el('p', { class: 'state-message state-message--error' }, message),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, 'Try Again')
        : null,
    ]);
  }

  if (!prescription) {
    return el('section', { class: 'panel rx-panel rx-card--empty' }, [
      el('div', { class: 'panel-header' }, [
        el('h2', { class: 'panel-title' }, heading),
        el('span', { class: 'badge badge-neutral' }, 'None Active'),
      ]),
      el(
        'p',
        { class: 'state-message' },
        'You have no active medicines right now. When a doctor gives you a prescription, it will show up right here.'
      ),
    ]);
  }

  const rx = prescription.prescription || prescription;
  const rawItems = Array.isArray(prescription.items)
    ? prescription.items
    : Array.isArray(rx.items)
      ? rx.items
      : [];
  const items = [...rawItems].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const doctorName = prescription.doctor_name || rx.doctor_name || 'Your Doctor';
  const issuedAt = rx.created_at || prescription.created_at;
  const issuedDate = formatDate(issuedAt);

  return el('section', { class: 'panel rx-panel rx-card--active', 'aria-labelledby': 'rx-heading' }, [
    el('div', { class: 'panel-header rx-card-header' }, [
      el('div', { class: 'rx-title-wrap' }, [
        el('span', { class: 'label rx-kicker' }, 'ACTIVE'),
        el('h2', { id: 'rx-heading', class: 'rx-heading' }, heading),
      ]),
      el('div', { class: 'rx-doctor-meta' }, [
        el('span', { class: 'rx-doctor-name' }, doctorName.startsWith('Dr') ? doctorName : `Dr. ${doctorName}`),
        issuedDate ? el('span', { class: 'rx-issue-date' }, issuedDate) : null,
      ]),
    ]),
    rx.diagnosis
      ? el('p', { class: 'rx-diagnosis' }, [
          el('span', { class: 'label' }, 'Diagnosis'),
          el('span', {}, rx.diagnosis),
        ])
      : null,
    items.length > 0
      ? el('ul', { class: 'rx-list' }, items.map((item) => renderMedicineItem(item, issuedAt, labels)))
      : el('p', { class: 'state-message' }, 'No medicine items were listed on this prescription.'),
    rx.notes
      ? el('div', { class: 'rx-notes' }, [
          el('strong', {}, 'Doctor Note: '),
          rx.notes,
        ])
      : null,
  ]);
}
