/**
 * Reusable Medical Timeline component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Renders events newest first, grouped by year with sticky year headings.
 */
import { el, formatDate } from '../ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const EVENT_TYPE_META = {
  visit: {
    label: 'Doctor Visit',
    tone: 'visit',
    path: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  },
  diagnosis: {
    label: 'Diagnosis',
    tone: 'diagnosis',
    path: 'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 9l2 2 4-4',
  },
  prescription: {
    label: 'Medicines',
    tone: 'prescription',
    path: 'M10.5 20.5L3.5 13.5a4.95 4.95 0 1 1 7-7l7 7a4.95 4.95 0 1 1-7 7zM8.5 8.5l7 7',
  },
  lab: {
    label: 'Lab Test',
    tone: 'lab',
    path: 'M9 3h6M10 3v5.5L5.5 17A2.5 2.5 0 0 0 7.7 20.5h8.6A2.5 2.5 0 0 0 18.5 17L14 8.5V3',
  },
  vitals: {
    label: 'Body Check',
    tone: 'vitals',
    path: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z',
  },
  imaging: {
    label: 'Scan / X-Ray',
    tone: 'imaging',
    path: 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm4 4h8m-8 4h8m-5 4h2',
  },
  ecg: {
    label: 'Heart ECG',
    tone: 'ecg',
    path: 'M3 12h4l2.5-6 4 12 2.5-6H21',
  },
  angiogram: {
    label: 'Heart Scan',
    tone: 'angiogram',
    path: 'M12 21s-7-4.35-9.33-9.12C1.2 8.85 3.1 4.5 7.1 4.5c2.1 0 3.7 1.1 4.9 2.7 1.2-1.6 2.8-2.7 4.9-2.7 4 0 5.9 4.35 4.43 7.38C19 16.65 12 21 12 21z',
  },
  surgery: {
    label: 'Procedure',
    tone: 'surgery',
    path: 'M12 4v16m-8-8h16',
  },
  note: {
    label: 'Doctor Note',
    tone: 'note',
    path: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm0 0v6h6M8 13h8m-8 4h5',
  },
};

function makeEventIcon(pathData) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'timeline-icon-svg');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

/**
 * Determine year label for grouping events.
 * @param {object} event
 * @returns {string}
 */
function getEventYear(event) {
  const raw = event.event_date || event.created_at;
  if (!raw) return 'Other';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? 'Other' : String(d.getFullYear());
}

/**
 * Group ordered timeline events by year while preserving order.
 * @param {object[]} events
 * @returns {Array<{ year: string, items: object[] }>}
 */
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
 * Render a vertical medical timeline with loading, empty, and error states.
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

            const cardAttrs = {
              class: `timeline-card ${onEventClick ? 'timeline-card--clickable' : ''}`,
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

            return el('li', { class: `timeline-item timeline-tone--${meta.tone}` }, [
              el('div', { class: `timeline-node timeline-tone--${meta.tone}` }, [
                makeEventIcon(meta.path),
              ]),
              el('div', cardAttrs, [
                el('div', { class: 'timeline-card-top' }, [
                  el('span', { class: `timeline-type-badge timeline-tone--${meta.tone}` }, meta.label),
                  el('time', { class: 'timeline-date' }, dateText),
                ]),
                el('h4', { class: 'timeline-title' }, ev.title || meta.label),
                ev.summary ? el('p', { class: 'timeline-summary' }, ev.summary) : null,
              ]),
            ]);
          })
        ),
      ])
    )
  );
}
