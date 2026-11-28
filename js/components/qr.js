/**
 * Printable Health ID Card + QR Code component.
 * Uses `qrcode-generator` from esm.sh CDN to encode the plain OneHealth ID text.
 */
import qrcode from 'https://esm.sh/qrcode-generator@1.4.4';
import { el, toast } from '../ui.js';

/**
 * Create a QR matrix encoding the plain OneHealth ID string.
 * @param {string} text
 * @returns {object}
 */
function buildQrMatrix(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr;
}

/**
 * Draw a QR matrix onto a 2D canvas context inside the specified square bounds.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} qr
 * @param {number} x
 * @param {number} y
 * @param {number} size
 */
function drawQrOnContext(ctx, qr, x, y, size) {
  const count = qr.getModuleCount();
  const quiet = 2;
  const totalCells = count + quiet * 2;
  const cellSize = size / totalCells;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);

  ctx.fillStyle = '#0f172a';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        const px = Math.floor(x + (col + quiet) * cellSize);
        const py = Math.floor(y + (row + quiet) * cellSize);
        const pw = Math.ceil(cellSize);
        ctx.fillRect(px, py, pw, pw);
      }
    }
  }
}

/**
 * Draw a crisp standalone QR code onto an HTMLCanvasElement.
 * @param {HTMLCanvasElement} canvas
 * @param {string} text
 * @param {number} [size=180]
 */
export function drawQrCanvas(canvas, text, size = 180) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const qr = buildQrMatrix(text);
  drawQrOnContext(ctx, qr, 0, 0, size);
}

/**
 * Draw rounded rectangle path on a canvas context.
 */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Render the full printable Health Card onto an offscreen canvas and trigger PNG download.
 * @param {object} patient
 */
function downloadHealthCardPng(patient) {
  const width = 900;
  const height = 540;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Card background
  ctx.fillStyle = '#ffffff';
  roundRectPath(ctx, 0, 0, width, height, 28);
  ctx.fill();

  // Top dark telemetry header banner on light card
  ctx.save();
  roundRectPath(ctx, 0, 0, width, height, 28);
  ctx.clip();
  ctx.fillStyle = '#0A0C0B';
  ctx.fillRect(0, 0, width, 108);
  ctx.restore();

  // Card border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  roundRectPath(ctx, 2, 2, width - 4, height - 4, 26);
  ctx.stroke();

  // Header text
  ctx.fillStyle = '#ECEFED';
  ctx.font = 'bold 34px "Space Grotesk", system-ui, -apple-system, sans-serif';
  ctx.fillText('OneHealth ID', 40, 66);

  ctx.fillStyle = '#B6F23A';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText('HEALTH CARD', width - 40, 64);
  ctx.textAlign = 'left';

  // Left side details
  const name = patient.full_name || 'Patient';
  const idText = patient.onehealth_id || '';
  const bloodGroup = patient.blood_group || 'Not listed';
  const emergency = patient.emergency_contact || patient.phone || 'Not listed';

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText('NAME', 40, 162);

  ctx.fillStyle = '#0A0C0B';
  ctx.font = 'bold 36px "Space Grotesk", system-ui, -apple-system, sans-serif';
  ctx.fillText(name.slice(0, 28), 40, 204);

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText('ONEHEALTH ID', 40, 264);

  ctx.fillStyle = '#0A0C0B';
  ctx.font = 'bold 48px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(idText, 40, 318);

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('BLOOD GROUP', 40, 386);
  ctx.fillText('EMERGENCY CONTACT', 250, 386);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(bloodGroup, 40, 428);
  ctx.fillText(String(emergency).slice(0, 22), 250, 428);

  // QR block on right
  const qrSize = 260;
  const qrX = width - qrSize - 44;
  const qrY = 152;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - 10, qrY - 10, qrSize + 20, qrSize + 20);

  const qr = buildQrMatrix(idText);
  drawQrOnContext(ctx, qr, qrX, qrY, qrSize);

  ctx.fillStyle = '#475569';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Scan for ID', qrX + qrSize / 2, qrY + qrSize + 40);

  const link = document.createElement('a');
  link.download = `onehealth-card-${idText || 'id'}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

/**
 * Render the "My Health Card" section with printable ID card, QR canvas,
 * "Download as image", and "Print card" buttons.
 * @param {object} patient
 * @param {object} [options]
 * @param {Record<string, string>} [options.labels]
 * @returns {HTMLElement}
 */
export function renderHealthCard(patient, options = {}) {
  const labels = {
    heading: 'My Health Card',
    showAtClinic: 'Show at clinic',
    download: 'Download as image',
    print: 'Print card',
    ...(options.labels || {}),
  };
  const headerExtra = options.headerExtra || null;
  const extraActions = Array.isArray(options.extraActions) ? options.extraActions : [];
  const idText = patient?.onehealth_id || '';
  const qrCanvas = el('canvas', {
    class: 'health-card-qr-canvas',
    role: 'img',
    'aria-label': `QR code for OneHealth ID ${idText}`,
  });

  if (idText) {
    try {
      drawQrCanvas(qrCanvas, idText, 168);
    } catch (err) {
      console.error('QR generation failed:', err);
    }
  }

  const downloadBtn = el(
    'button',
    {
      type: 'button',
      class: `btn ${extraActions.length ? 'btn-secondary' : 'btn-primary'} btn-lg-tap`,
      onClick: () => {
        try {
          downloadHealthCardPng(patient);
          toast('Health card image downloaded.', 'success');
        } catch (err) {
          console.error('Failed to download health card:', err);
          toast('Could not create card image.', 'error');
        }
      },
    },
    labels.download
  );

  const printBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-outline btn-lg-tap',
      onClick: () => window.print(),
    },
    labels.print
  );

  return el('section', { class: 'panel health-card-section', 'aria-labelledby': 'health-card-heading' }, [
    el('div', { class: 'panel-header no-print' }, [
      el('div', {}, [
        el('span', { class: 'label' }, 'YOUR HEALTH ID'),
        el('h1', { id: 'health-card-heading', class: 'panel-title mt-1' }, labels.heading),
      ]),
      el('div', { class: 'health-card-header-right' }, [
        headerExtra,
        !headerExtra ? el('span', { class: 'badge badge-primary' }, labels.showAtClinic) : null,
      ]),
    ]),

    el('article', { id: 'printable-health-card', class: 'health-card' }, [
      el('div', { class: 'health-card-banner' }, [
        el('span', { class: 'health-card-brand' }, 'OneHealth ID'),
        el('span', { class: 'health-card-tag' }, 'Health Card'),
      ]),
      el('div', { class: 'health-card-body' }, [
        el('div', { class: 'health-card-details' }, [
          el('div', { class: 'health-card-field' }, [
            el('span', { class: 'health-card-label' }, 'Name'),
            el('strong', { class: 'health-card-name' }, patient?.full_name || 'Patient'),
          ]),
          el('div', { class: 'health-card-field' }, [
            el('span', { class: 'health-card-label' }, 'OneHealth ID'),
            el('strong', { class: 'health-card-id' }, idText || '—'),
          ]),
          el('div', { class: 'health-card-subgrid' }, [
            el('div', { class: 'health-card-field' }, [
              el('span', { class: 'health-card-label' }, 'Blood Group'),
              el('strong', { class: 'health-card-value' }, patient?.blood_group || 'Not set'),
            ]),
            el('div', { class: 'health-card-field' }, [
              el('span', { class: 'health-card-label' }, 'Emergency Contact'),
              el(
                'strong',
                { class: 'health-card-value' },
                patient?.emergency_contact || patient?.phone || 'Not set'
              ),
            ]),
          ]),
        ]),
        el('div', { class: 'health-card-qr-box' }, [
          qrCanvas,
          el('span', { class: 'health-card-qr-caption' }, 'Scan for ID'),
        ]),
      ]),
    ]),

    el('div', { class: 'health-card-actions no-print' }, [
      ...extraActions,
      downloadBtn,
      printBtn,
    ]),
  ]);
}
