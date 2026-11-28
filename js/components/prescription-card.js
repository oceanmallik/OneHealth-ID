/**
 * Reusable Active Prescription Card component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Styled like a real physical light-paper medical prescription sheet (matching .health-card)
 * with ℞ letterhead, doctor/date strip, diagnosis, and 3 square Morning/Noon/Night dose boxes.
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

function renderMedicineItem(item, index, issuedAt, labels) {
  const metaChips = [];
  if (item.when_to_take) {
    metaChips.push(el('span', { class: 'rx-meta-chip' }, item.when_to_take));
  }
  const daysText = formatDaysRemaining(item.duration_days, issuedAt, labels);
  if (daysText) {
    metaChips.push(el('span', { class: 'rx-meta-chip rx-meta-chip--days' }, daysText));
  }

  return el('li', { class: 'rx-paper-item' }, [
    el('div', { class: 'rx-item-top' }, [
      el('div', { class: 'rx-med-heading' }, [
        el('span', { class: 'rx-med-index' }, `${index + 1}.`),
        el('span', { class: 'rx-med-name' }, item.medicine_name || 'Medicine'),
      ]),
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
 * Render an active prescription panel styled as a real medical prescription sheet.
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
  const formattedDoctor = doctorName.startsWith('Dr') ? doctorName : `Dr. ${doctorName}`;
  const issuedAt = rx.created_at || prescription.created_at;
  const issuedDate = formatDate(issuedAt);

  return el('section', { class: 'panel rx-panel rx-card--active', 'aria-labelledby': 'rx-heading' }, [
    el('div', { class: 'panel-header rx-panel-top' }, [
      el('div', {}, [
        el('span', { class: 'label rx-kicker' }, 'ACTIVE PRESCRIPTION'),
        el('h2', { id: 'rx-heading', class: 'panel-title mt-1' }, heading),
      ]),
      el('span', { class: 'badge badge-primary' }, '℞ Active'),
    ]),

    el('article', { class: 'rx-paper' }, [
      // Real prescription letterhead banner (matches Health Card)
      el('div', { class: 'rx-paper-banner' }, [
        el('div', { class: 'rx-paper-brand-wrap' }, [
          el('span', { class: 'rx-symbol', 'aria-hidden': 'true' }, '℞'),
          el('span', { class: 'rx-paper-brand' }, 'OneHealth Medical Rx'),
        ]),
        el('span', { class: 'rx-paper-tag' }, 'PRESCRIPTION'),
      ]),

      // Prescriber & Date strip
      el('div', { class: 'rx-paper-meta' }, [
        el('div', { class: 'rx-paper-meta-cell' }, [
          el('span', { class: 'rx-paper-label' }, 'PRESCRIBED BY'),
          el('strong', { class: 'rx-paper-doctor' }, formattedDoctor),
        ]),
        el('div', { class: 'rx-paper-meta-cell rx-paper-meta-cell--right' }, [
          el('span', { class: 'rx-paper-label' }, 'DATE ISSUED'),
          el('strong', { class: 'rx-paper-date' }, issuedDate || '—'),
        ]),
      ]),

      // Diagnosis (Dx) line
      rx.diagnosis
        ? el('div', { class: 'rx-paper-dx' }, [
            el('span', { class: 'rx-paper-label' }, 'DX / FOR'),
            el('strong', { class: 'rx-paper-dx-val' }, rx.diagnosis),
          ])
        : null,

      // Medicine items
      items.length > 0
        ? el(
            'ol',
            { class: 'rx-paper-list' },
            items.map((item, idx) => renderMedicineItem(item, idx, issuedAt, labels))
          )
        : el('p', { class: 'rx-paper-empty' }, 'No medicine items were listed on this prescription.'),

      // Notes & digital signature footer
      el('div', { class: 'rx-paper-footer' }, [
        rx.notes
          ? el('div', { class: 'rx-paper-notes' }, [
              el('span', { class: 'rx-paper-label' }, 'DOCTOR NOTE'),
              el('p', { class: 'rx-paper-notes-text' }, rx.notes),
            ])
          : null,
        el('div', { class: 'rx-paper-signoff' }, [
          el('span', { class: 'rx-paper-stamp' }, 'DIGITAL RX // VERIFIED'),
          el('span', { class: 'rx-paper-sig' }, formattedDoctor),
        ]),
      ]),
    ]),
  ]);
}
