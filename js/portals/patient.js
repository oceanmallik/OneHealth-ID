/**
 * Patient Portal controller.
 * Mobile-first (360px+), high-contrast, plain-language interface backed by /js/api.js.
 */
import {
  getMyPatient,
  getActivePrescription,
  getTimeline,
  getFiles,
  getSignedUrl,
} from '../api.js';
import { el, formatDate, setLoading, toast } from '../ui.js';
import { renderPrescriptionCard } from '../components/prescription-card.js';
import { renderTimeline } from '../components/timeline.js';
import { renderHealthCard } from '../components/qr.js';

const FILE_TYPE_LABELS = {
  xray: 'X-Ray',
  ultrasound: 'Ultrasound',
  angiogram: 'Heart Scan',
  ecg: 'Heart ECG',
  other: 'Medical Report',
};

/**
 * Copy text to clipboard with fallback for older mobile browsers.
 * @param {string} text
 * @returns {Promise<boolean>}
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
 * Section 1: Patient header with full name, large OneHealth ID, and Copy button.
 * @param {object} patient
 * @returns {HTMLElement}
 */
function renderPatientHeader(patient) {
  const idText = patient.onehealth_id || '';
  const copyBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-secondary patient-copy-btn',
      onClick: async () => {
        const ok = await copyText(idText);
        if (ok) {
          copyBtn.textContent = 'Copied!';
          toast(`Copied ${idText}`, 'success');
          setTimeout(() => {
            copyBtn.textContent = 'Copy ID';
          }, 2000);
        } else {
          toast('Could not copy automatically. Please write down your ID.', 'warning');
        }
      },
    },
    'Copy ID'
  );

  return el('section', { class: 'card patient-hero no-print', 'aria-labelledby': 'patient-name-heading' }, [
    el('p', { class: 'patient-hero-kicker' }, 'Your Health Record'),
    el('h1', { id: 'patient-name-heading', class: 'patient-hero-name' }, patient.full_name || 'Patient'),
    el('div', { class: 'patient-id-bar' }, [
      el('div', { class: 'patient-id-wrap' }, [
        el('span', { class: 'patient-id-label' }, 'OneHealth ID'),
        el('strong', { class: 'patient-id-value' }, idText || '—'),
      ]),
      idText ? copyBtn : null,
    ]),
  ]);
}

/**
 * Section 5: Read-only "My reports" list opening files via 1-hour signed URLs.
 * @param {object[]|null} files
 * @param {object} options
 * @returns {HTMLElement}
 */
function renderReportsSection(files, { loading = false, error = null, onRetry = null } = {}) {
  const header = el('div', { class: 'card-header' }, [
    el('h2', { id: 'reports-heading', class: 'card-title' }, 'My Reports'),
    !loading && Array.isArray(files) && files.length > 0
      ? el('span', { class: 'badge badge-neutral' }, `${files.length} file${files.length === 1 ? '' : 's'}`)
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
      el('p', { class: 'state-message state-message--error' }, error.message || 'Could not load reports.'),
      typeof onRetry === 'function'
        ? el('button', { type: 'button', class: 'btn btn-outline', onClick: onRetry }, 'Try Again')
        : null,
    ]);
  } else if (!Array.isArray(files) || files.length === 0) {
    body = el(
      'p',
      { class: 'state-message' },
      'No scans or lab reports uploaded yet. When your lab adds a report, you can open it here.'
    );
  } else {
    body = el(
      'ul',
      { class: 'reports-list' },
      files.map((file) => {
        const typeLabel = FILE_TYPE_LABELS[file.file_type] || 'Medical Report';
        const takenText = formatDate(file.taken_at) || 'Date unknown';
        const hasStorageFile = Boolean(file.storage_path);

        const openBtn = hasStorageFile
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-outline btn-lg-tap report-open-btn',
                onClick: async (e) => {
                  const btn = e.currentTarget;
                  setLoading(btn, true, 'Opening...');
                  const { data: signedUrl, error: urlError } = await getSignedUrl(file.storage_path);
                  setLoading(btn, false);

                  if (urlError || !signedUrl) {
                    toast(urlError?.message || 'Could not open this report.', 'error');
                    return;
                  }

                  const opened = window.open(signedUrl, '_blank', 'noopener,noreferrer');
                  if (!opened) {
                    // Fallback if mobile browser blocks popups after async fetch
                    window.location.href = signedUrl;
                  }
                },
              },
              'View Report'
            )
          : el('span', { class: 'badge badge-info' }, 'Digital Heart Data');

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
      el('p', { class: 'state-message' }, 'Loading your health record...'),
      el('div', { class: 'skeleton-block' }),
      el('div', { class: 'skeleton-block skeleton-block--short' }),
    ])
  );

  const { data: patient, error: patientError } = await getMyPatient();

  if (patientError || !patient) {
    root.replaceChildren(
      el('section', { class: 'card', role: 'alert' }, [
        el('h1', { class: 'card-title' }, 'Could not load your record'),
        el(
          'p',
          { class: 'state-message state-message--error mt-4' },
          patientError?.message || 'Your patient profile could not be found.'
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-primary btn-lg-tap', onClick: () => initPatientPortal() },
          'Try Again'
        ),
      ])
    );
    return;
  }

  // Mount layout slots in exact top-to-bottom order
  const headerSlot = renderPatientHeader(patient);
  const rxSlot = el('div', { class: 'portal-slot no-print' });
  const cardSlot = renderHealthCard(patient);
  const timelineSlot = el('section', { class: 'card no-print', 'aria-labelledby': 'timeline-heading' });
  const reportsSlot = el('div', { class: 'portal-slot no-print' });

  root.replaceChildren(
    el('div', { class: 'patient-portal-stack' }, [
      headerSlot,
      rxSlot,
      cardSlot,
      timelineSlot,
      reportsSlot,
    ])
  );

  const patientId = patient.onehealth_id;

  const loadPrescription = async () => {
    rxSlot.replaceChildren(renderPrescriptionCard(null, { loading: true }));
    const { data, error } = await getActivePrescription(patientId);
    rxSlot.replaceChildren(
      renderPrescriptionCard(data, { error, onRetry: loadPrescription })
    );
  };

  const loadTimelineSection = async () => {
    const renderShell = (contentNode) =>
      timelineSlot.replaceChildren(
        el('div', { class: 'card-header' }, [
          el('h2', { id: 'timeline-heading', class: 'card-title' }, 'My Health History'),
          el('span', { class: 'badge badge-neutral' }, 'Newest First'),
        ]),
        contentNode
      );

    renderShell(renderTimeline(null, { loading: true }));
    const { data, error } = await getTimeline(patientId);
    renderShell(renderTimeline(data, { error, onRetry: loadTimelineSection }));
  };

  const loadReportsSection = async () => {
    reportsSlot.replaceChildren(renderReportsSection(null, { loading: true }));
    const { data, error } = await getFiles(patientId);
    reportsSlot.replaceChildren(
      renderReportsSection(data, { error, onRetry: loadReportsSection })
    );
  };

  await Promise.all([
    loadPrescription(),
    loadTimelineSection(),
    loadReportsSection(),
  ]);
}
