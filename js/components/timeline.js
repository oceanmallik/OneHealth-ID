/**
 * Reusable Medical Telemetry Timeline component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Renders a vertical thin line with small square tick marks, mono date +
 * event-type code on the left, title + summary on the right, and sticky mono year headings.
 * Colors: lime for normal clinical events, neutral for others; no other accents.
 */
import { el, formatDate } from '../ui.js';

const EVENT_TYPE_META = {
  visit: { code: 'VISIT', lime: true },
  diagnosis: { code: 'DIAG', lime: false },
  prescription: { code: 'RX', lime: true },
  lab: { code: 'LAB', lime: true },
  vitals: { code: 'VITALS', lime: true },
  imaging: { code: 'SCAN', lime: false },
  ecg: { code: 'ECG', lime: false },
  angiogram: { code: 'ANGIO', lime: false },
  surgery: { code: 'PROC', lime: true },
  note: { code: 'NOTE', lime: false },
};

function getEventYear(event) {
  const raw = event.event_date || event.created_at;
  if (!raw) return 'Other';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? 'Other' : String(d.getFullYear());
}

function groupByYear(events) {
  const groups = [];
  const byYear = new Map();

  for (const ev of events) {
    const year = getEventYear(ev);
    let group = byYear.get(year);
    if (!group) {
      group = { year, items: [] };
      byYear.set(year, group);
      groups.push(group);
    }
    group.items.push(ev);
  }
  return groups;
}

/**
 * Render a vertical telemetry timeline with loading, empty, and error states.
 * @param {object[]|null} events - Timeline rows ordered newest first.
 * @param {object} [options]
 * @param {boolean} [options.loading=false]
 * @param {Error|string|null} [options.error=null]
 * @param {Function|null} [options.onRetry=null]
 * @param {Function|null} [options.onEventClick=null]
 * @returns {HTMLElement}
 */
export function renderTimeline(events, options = {}) {
  const { loading = false, error = null, onRetry = null, onEventClick = null } = options;

  if (loading) {
    return el('div', { class: 'timeline-state', 'aria-busy': 'true' }, [
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ]);
  }

  if (error) {
    const message = typeof error === 'string' ? error : error.message || 'Could not load timeline.';
    return el('div', { class: 'timeline-state', role: 'alert' }, [
      el('p', { class: 'state-message state-message--error' }, message),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, 'Try Again')
        : null,
    ]);
  }

  if (!Array.isArray(events) || events.length === 0) {
    return el(
      'p',
      { class: 'state-message' },
      'No past health records yet. Clinic visits, prescriptions, and test results will appear here.'
    );
  }

  const yearGroups = groupByYear(events);

  return el(
    'div',
    { class: 'timeline' },
    yearGroups.map((group) =>
      el('section', { class: 'timeline-year-group', 'aria-label': `Records from ${group.year}` }, [
        el('h3', { class: 'timeline-year-heading' }, group.year),
        el(
          'ol',
          { class: 'timeline-list' },
          group.items.map((ev) => {
            const meta = EVENT_TYPE_META[ev.event_type] || EVENT_TYPE_META.note;
            const dateText = formatDate(ev.event_date || ev.created_at) || 'Date unknown';
            const toneClass = meta.lime ? 'is-lime' : 'is-neutral';

            const rowAttrs = {
              class: `timeline-entry ${onEventClick ? 'timeline-entry--clickable' : ''}`,
              ...(onEventClick
                ? {
                    role: 'button',
                    tabindex: '0',
                    onClick: () => onEventClick(ev),
                    onKeydown: (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onEventClick(ev);
                      }
                    },
                  }
                : {}),
            };

            return el('li', { class: `timeline-item ${toneClass}` }, [
              el('span', { class: `timeline-tick ${toneClass}`, 'aria-hidden': 'true' }),
              el('div', rowAttrs, [
                el('div', { class: 'timeline-left' }, [
                  el('time', { class: 'timeline-date' }, dateText),
                  el('span', { class: `timeline-code ${toneClass}` }, meta.code),
                ]),
                el('div', { class: 'timeline-right' }, [
                  el('h4', { class: 'timeline-title' }, ev.title || meta.code),
                  ev.summary ? el('p', { class: 'timeline-summary' }, ev.summary) : null,
                ]),
              ]),
            ]);
          })
        ),
      ])
    )
  );
}
