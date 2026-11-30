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

function renderScheduleStrip(schedule, labels) {
  const slots = parseScheduleSlots(schedule, labels);
  const notation = slots.map((slot) => (slot.taken ? slot.doseText : '0')).join(' - ');

  return el(
    'div',
    {
      class: 'rx-pad-schedule',
      role: 'group',
      'aria-label': `Daily schedule ${schedule || 'not specified'}`,
    },
    [
      el('span', { class: 'rx-pad-notation', title: 'Morning - Noon - Night' }, notation),
      el(
        'div',
        { class: 'rx-pad-slots' },
        slots.map((slot) =>
          el(
            'span',
            {
              class: `rx-pad-slot ${slot.taken ? 'rx-pad-slot--taken' : 'rx-pad-slot--skip'}`,
              'aria-label': `${slot.label}: ${slot.taken ? `${labels.take} ${slot.doseText}` : labels.skip}`,
            },
            [
              el('span', { class: 'rx-pad-slot-mark', 'aria-hidden': 'true' }, slot.taken ? `✓ ${slot.doseText}` : '—'),
              el('span', { class: 'rx-pad-slot-name' }, slot.label),
            ]
          )
        )
      ),
    ]
  );
}

function renderMedicineItem(item, index, issuedAt, labels) {
  const metaParts = [];
  if (item.when_to_take) {
    metaParts.push(el('span', { class: 'rx-pad-meta-text' }, item.when_to_take));
  }
  const daysText = formatDaysRemaining(item.duration_days, issuedAt, labels);
  if (daysText) {
    metaParts.push(el('span', { class: 'rx-pad-duration' }, daysText));
  }

  return el('li', { class: 'rx-paper-item' }, [
    el('div', { class: 'rx-item-top' }, [
      el('div', { class: 'rx-med-heading' }, [
        el('span', { class: 'rx-med-index' }, `${index + 1}.`),
        el('span', { class: 'rx-med-name' }, item.medicine_name || 'Medicine'),
      ]),
      item.dosage ? el('span', { class: 'rx-dosage-mono' }, item.dosage) : null,
    ]),
    renderScheduleStrip(item.schedule, labels),
    metaParts.length > 0
      ? el('div', { class: 'rx-pad-sig-row' }, [
          el('span', { class: 'rx-pad-sig-label' }, 'Sig:'),
          ...metaParts,
        ])
      : null,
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
      // Authentic medical prescription letterhead
      el('header', { class: 'rx-paper-letterhead' }, [
        el('div', { class: 'rx-paper-doc-block' }, [
          el('strong', { class: 'rx-paper-doctor' }, formattedDoctor),
          el('span', { class: 'rx-paper-cred' }, 'Registered Physician · OneHealth ID Network'),
        ]),
        el('div', { class: 'rx-paper-clinic-block' }, [
          el('span', { class: 'rx-paper-brand' }, 'OneHealth Medical Rx'),
          el('span', { class: 'rx-paper-date' }, issuedDate ? `Date: ${issuedDate}` : 'Date: —'),
        ]),
      ]),

      // Diagnosis (Dx) strip
      rx.diagnosis
        ? el('div', { class: 'rx-paper-dx' }, [
            el('span', { class: 'rx-paper-dx-tag' }, 'Dx'),
            el('strong', { class: 'rx-paper-dx-val' }, rx.diagnosis),
          ])
        : null,

      // Classic Rx symbol + structured medicine lines
      el('div', { class: 'rx-pad-body' }, [
        el('div', { class: 'rx-pad-rx-header' }, [
          el('span', { class: 'rx-symbol', 'aria-hidden': 'true' }, '℞'),
          el('span', { class: 'rx-pad-rx-rule' }),
        ]),
        items.length > 0
          ? el(
              'ol',
              { class: 'rx-paper-list' },
              items.map((item, idx) => renderMedicineItem(item, idx, issuedAt, labels))
            )
          : el('p', { class: 'rx-paper-empty' }, 'No medicine items were listed on this prescription.'),
      ]),

      // Advice / Notes & Physician Signature Footer
      el('footer', { class: 'rx-paper-footer' }, [
        rx.notes
          ? el('div', { class: 'rx-paper-notes' }, [
              el('span', { class: 'rx-paper-label' }, 'ADVICE / CLINICAL NOTES'),
              el('p', { class: 'rx-paper-notes-text' }, rx.notes),
            ])
          : null,
        el('div', { class: 'rx-paper-signoff' }, [
          el('span', { class: 'rx-paper-stamp' }, '✓ Verified Digital Prescription'),
          el('div', { class: 'rx-paper-signature-box' }, [
            el('span', { class: 'rx-paper-sig-hand' }, formattedDoctor),
            el('span', { class: 'rx-paper-sig-caption' }, 'Physician Signature'),
          ]),
        ]),
      ]),
    ]),
  ]);
}
