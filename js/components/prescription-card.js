/**
 * Reusable Active Prescription Card component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Designed for 360px mobile screens with large text and simple visual cues.
 */
import { el, formatDate } from '../ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Create a crisp inline SVG icon inside a span.
 * @param {string} pathData
 * @param {string} [className='icon-svg']
 * @returns {SVGElement}
 */
function makeIcon(pathData, className = 'icon-svg') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

const SLOT_CONFIG = [
  {
    key: 'morning',
    label: 'Morning',
    // Sunrise / sun icon
    iconPath: 'M12 3v2m0 14v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M3 12h2m14 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  },
  {
    key: 'noon',
    label: 'Noon',
    // Bright midday sun
    iconPath: 'M12 2v3m0 14v3M2 12h3m14 0h3M5.64 5.64l2.12 2.12m8.48 8.48l2.12 2.12M5.64 18.36l2.12-2.12m8.48-8.48l2.12-2.12M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  },
  {
    key: 'night',
    label: 'Night',
    // Crescent moon
    iconPath: 'M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z',
  },
];

/**
 * Parse a `M-N-N` schedule string (e.g. '1-0-1', '1-1-1', '0-0-1').
 * Returns 3 slot objects with `taken` boolean and display dose string.
 * @param {string|null|undefined} schedule
 * @returns {Array<{ label: string, iconPath: string, taken: boolean, doseText: string }>}
 */
function parseScheduleSlots(schedule) {
  const raw = typeof schedule === 'string' ? schedule.trim() : '';
  const parts = raw ? raw.split('-').map((p) => p.trim()) : [];

  return SLOT_CONFIG.map((slot, index) => {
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
 * Build the 3-slot visual Morning / Noon / Night dose graphic for one medicine.
 * @param {string|null|undefined} schedule
 * @returns {HTMLElement}
 */
function renderScheduleGraphic(schedule) {
  const slots = parseScheduleSlots(schedule);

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
          'aria-label': `${slot.label}: ${slot.taken ? `Take ${slot.doseText}` : 'Do not take'}`,
        },
        [
          el('div', { class: 'rx-slot-head' }, [
            makeIcon(slot.iconPath, 'rx-slot-icon'),
            el('span', { class: 'rx-slot-label' }, slot.label),
          ]),
          el(
            'div',
            {
              class: `rx-pill ${slot.taken ? 'rx-pill--filled' : 'rx-pill--empty'}`,
              'aria-hidden': 'true',
            },
            slot.taken ? slot.doseText : '0'
          ),
          el('span', { class: 'rx-slot-status' }, slot.taken ? 'Take' : 'Skip'),
        ]
      )
    )
  );
}

/**
 * Render a single medication item card inside the prescription.
 * @param {object} item
 * @returns {HTMLElement}
 */
function renderMedicineItem(item) {
  const metaPills = [];

  if (item.when_to_take) {
    metaPills.push(el('span', { class: 'rx-meta-chip' }, item.when_to_take));
  }
  if (item.duration_days) {
    const days = Number(item.duration_days);
    const dayLabel = days === 1 ? '1 day' : `${item.duration_days} days`;
    metaPills.push(el('span', { class: 'rx-meta-chip' }, `For ${dayLabel}`));
  }

  return el('li', { class: 'rx-item' }, [
    el('div', { class: 'rx-item-top' }, [
      el('div', { class: 'rx-med-name' }, item.medicine_name || 'Medicine'),
      item.dosage ? el('span', { class: 'badge badge-primary rx-dosage' }, item.dosage) : null,
    ]),
    renderScheduleGraphic(item.schedule),
    metaPills.length > 0 ? el('div', { class: 'rx-item-meta' }, metaPills) : null,
    item.instructions
      ? el('p', { class: 'rx-item-instructions' }, item.instructions)
      : null,
  ]);
}

/**
 * Render an active prescription card with loading, empty, and error states.
 * @param {object|null} prescription - Result from `getActivePrescription`.
 * @param {object} [options]
 * @param {boolean} [options.loading=false]
 * @param {Error|string|null} [options.error=null]
 * @param {Function|null} [options.onRetry=null]
 * @param {string} [options.heading='Current Medicines']
 * @returns {HTMLElement}
 */
export function renderPrescriptionCard(prescription, options = {}) {
  const {
    loading = false,
    error = null,
    onRetry = null,
    heading = 'Current Medicines',
  } = options;

  if (loading) {
    return el('section', { class: 'card rx-card rx-card--active', 'aria-busy': 'true' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title' }, heading),
        el('span', { class: 'badge badge-primary' }, 'Loading...'),
      ]),
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ]);
  }

  if (error) {
    const message = typeof error === 'string' ? error : error.message || 'Could not load prescription.';
    return el('section', { class: 'card rx-card rx-card--error', role: 'alert' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title' }, heading),
      ]),
      el('p', { class: 'state-message state-message--error' }, message),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, 'Try Again')
        : null,
    ]);
  }

  if (!prescription) {
    return el('section', { class: 'card rx-card rx-card--empty' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title' }, heading),
        el('span', { class: 'badge badge-neutral' }, 'None Active'),
      ]),
      el(
        'p',
        { class: 'state-message' },
        'You have no active medicines right now. When a doctor gives you a prescription, it will show up right here.'
      ),
    ]);
  }

  // Support either flat RPC object or nested `{ prescription, items, doctor_name }`
  const rx = prescription.prescription || prescription;
  const rawItems = Array.isArray(prescription.items)
    ? prescription.items
    : Array.isArray(rx.items)
      ? rx.items
      : [];
  const items = [...rawItems].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const doctorName = prescription.doctor_name || rx.doctor_name || 'Your Doctor';
  const issuedDate = formatDate(rx.created_at || prescription.created_at);

  return el('section', { class: 'card rx-card rx-card--active', 'aria-labelledby': 'rx-heading' }, [
    el('div', { class: 'card-header rx-card-header' }, [
      el('div', { class: 'rx-title-wrap' }, [
        el('span', { class: 'badge badge-success rx-active-badge' }, 'Active Prescription'),
        el('h2', { id: 'rx-heading', class: 'rx-heading' }, heading),
      ]),
      el('div', { class: 'rx-doctor-meta' }, [
        el('span', { class: 'rx-doctor-name' }, doctorName.startsWith('Dr') ? doctorName : `Dr. ${doctorName}`),
        issuedDate ? el('span', { class: 'rx-issue-date' }, `Given on ${issuedDate}`) : null,
      ]),
    ]),
    rx.diagnosis
      ? el('p', { class: 'rx-diagnosis' }, [
          el('strong', {}, 'For: '),
          rx.diagnosis,
        ])
      : null,
    items.length > 0
      ? el('ul', { class: 'rx-list' }, items.map(renderMedicineItem))
      : el('p', { class: 'state-message' }, 'No medicine items were listed on this prescription.'),
    rx.notes
      ? el('div', { class: 'rx-notes' }, [
          el('strong', {}, 'Doctor Note: '),
          rx.notes,
        ])
      : null,
  ]);
}
