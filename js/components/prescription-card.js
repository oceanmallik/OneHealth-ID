/**
 * Reusable Active Prescription Card component.
 * Shared by both the Patient Portal and Doctor Portal.
 * Styled like a real physical light-paper medical prescription sheet (matching .health-card)
 * with ℞ letterhead, doctor/date strip, diagnosis, and 3 square Morning/Noon/Night dose boxes.
 */
import { el, formatDate, setLoading, toast } from '../ui.js';

const DEFAULT_LABELS = {
  morning: 'Morning',
  noon: 'Noon',
  night: 'Night',
  take: 'Take',
  skip: 'Skip',
  daysLeft: (n) => (n === 1 ? '1 day left' : `${n} days left`),
  ended: 'Course ended',
  downloadPng: 'Download PNG',
  downloadPdf: 'Download PDF',
  preparingPdf: 'Preparing PDF...',
  pngDownloaded: 'Prescription image downloaded.',
  pdfDownloaded: 'Prescription PDF downloaded.',
  downloadError: 'Could not download prescription.',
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
              el('span', { class: 'rx-pad-slot-mark', 'aria-hidden': 'true' }, slot.taken ? `✓ ${slot.doseText}` : '-'),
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

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${line} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      lines.push(line);
      line = words[i];
    }
  }
  lines.push(line);
  return lines;
}

function drawRoundedBox(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function buildPrescriptionCanvas(prescription, { patient = null, labels = DEFAULT_LABELS } = {}) {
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
  const issuedDate = formatDate(issuedAt) || '-';

  const width = 1120;
  const padX = 64;
  const contentW = width - padX * 2;
  const measureCtx = document.createElement('canvas').getContext('2d');

  // Pre-compute wrapped lines & exact height
  const headerH = 128;
  const patientParts = [];
  if (patient?.full_name) patientParts.push(patient.full_name);
  if (patient?.onehealth_id) patientParts.push(`ID: ${patient.onehealth_id}`);
  if (patient?.blood_group) patientParts.push(`Blood: ${patient.blood_group}`);
  const patientLine = patientParts.join('  |  ');

  measureCtx.font = '600 22px "Inter", system-ui, sans-serif';
  const dxLines = rx.diagnosis ? wrapCanvasText(measureCtx, rx.diagnosis, contentW - 44) : [];
  const hasMetaStrip = Boolean(patientLine || dxLines.length > 0);
  const metaStripH = hasMetaStrip
    ? 28 + (patientLine ? 32 : 0) + (dxLines.length > 0 ? dxLines.length * 30 + 6 : 0) + 18
    : 0;

  const rxHeaderH = 68;
  const itemLayouts = items.map((item) => {
    measureCtx.font = 'italic 20px "Inter", system-ui, sans-serif';
    const instrLines = item.instructions
      ? wrapCanvasText(measureCtx, item.instructions, contentW)
      : [];
    const hasSig = Boolean(item.when_to_take || formatDaysRemaining(item.duration_days, issuedAt, labels));
    const blockH =
      36 + // title row
      44 + // schedule pills
      (hasSig ? 34 : 0) +
      (instrLines.length > 0 ? instrLines.length * 26 + 8 : 0) +
      28; // vertical padding
    return { item, instrLines, hasSig, blockH };
  });

  const itemsH =
    itemLayouts.length > 0
      ? itemLayouts.reduce((sum, entry) => sum + entry.blockH, 0)
      : 64;

  measureCtx.font = '400 21px "Inter", system-ui, sans-serif';
  const notesLines = rx.notes ? wrapCanvasText(measureCtx, rx.notes, contentW) : [];
  const notesH = notesLines.length > 0 ? 34 + notesLines.length * 28 + 20 : 0;
  const signoffH = 104;
  const footerH = notesH + signoffH + 28;
  const totalHeight = Math.max(640, headerH + metaStripH + rxHeaderH + itemsH + footerH + 36);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');

  // Ivory paper background & clinical border
  ctx.fillStyle = '#FFFEFB';
  ctx.fillRect(0, 0, width, totalHeight);
  ctx.fillStyle = '#0F4C5C';
  ctx.fillRect(0, 0, width, 8);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, width - 2, totalHeight - 2);

  // Letterhead
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(2, 8, width - 4, headerH - 8);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 32px "Inter", system-ui, sans-serif';
  ctx.fillText(formattedDoctor, padX, 62);

  ctx.fillStyle = '#475569';
  ctx.font = '500 18px "Inter", system-ui, sans-serif';
  ctx.fillText('Registered Physician · OneHealth ID Network', padX, 94);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F4C5C';
  ctx.font = 'bold 18px "Inter", system-ui, sans-serif';
  ctx.fillText('ONEHEALTH MEDICAL RX', width - padX, 56);

  ctx.fillStyle = '#334155';
  ctx.font = '600 19px "JetBrains Mono", monospace';
  ctx.fillText(`Date: ${issuedDate}`, width - padX, 90);
  ctx.textAlign = 'left';

  ctx.strokeStyle = '#0F4C5C';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(width, headerH);
  ctx.stroke();

  let cursorY = headerH;

  // Patient & Diagnosis Strip
  if (hasMetaStrip) {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(2, cursorY, width - 4, metaStripH);
    ctx.fillStyle = '#0F4C5C';
    ctx.fillRect(2, cursorY, 6, metaStripH);

    let metaY = cursorY + 36;
    if (patientLine) {
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 20px "Inter", system-ui, sans-serif';
      ctx.fillText(patientLine, padX, metaY);
      metaY += 34;
    }
    if (dxLines.length > 0) {
      ctx.fillStyle = '#0F4C5C';
      ctx.font = 'italic bold 22px Georgia, serif';
      ctx.fillText('Dx:', padX, metaY);

      ctx.fillStyle = '#0F172A';
      ctx.font = '600 22px "Inter", system-ui, sans-serif';
      dxLines.forEach((line, idx) => {
        ctx.fillText(line, idx === 0 ? padX + 44 : padX, metaY + idx * 30);
      });
    }

    cursorY += metaStripH;
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, cursorY);
    ctx.lineTo(width, cursorY);
    ctx.stroke();
  }

  // Classic Rx Symbol + Rule
  cursorY += 46;
  ctx.fillStyle = '#0F4C5C';
  ctx.font = 'bold 42px Georgia, serif';
  ctx.fillText('℞', padX, cursorY);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX + 44, cursorY - 12);
  ctx.lineTo(width - padX, cursorY - 12);
  ctx.stroke();
  cursorY += 28;

  // Medicine List
  if (itemLayouts.length === 0) {
    ctx.fillStyle = '#475569';
    ctx.font = '400 22px "Inter", system-ui, sans-serif';
    ctx.fillText('No medicine items were listed on this prescription.', padX, cursorY + 24);
    cursorY += itemsH;
  } else {
    itemLayouts.forEach(({ item, instrLines, hasSig, blockH }, idx) => {
      const startY = cursorY;

      // Index + Medicine Name
      ctx.fillStyle = '#0F4C5C';
      ctx.font = 'bold 24px "JetBrains Mono", monospace';
      const idxText = `${idx + 1}.`;
      ctx.fillText(idxText, padX, startY + 24);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 26px "Inter", system-ui, sans-serif';
      ctx.fillText(item.medicine_name || 'Medicine', padX + 40, startY + 24);

      // Dosage Pill on right
      if (item.dosage) {
        ctx.font = '600 20px "JetBrains Mono", monospace';
        const dW = Math.min(260, ctx.measureText(item.dosage).width + 26);
        const dX = width - padX - dW;
        ctx.fillStyle = '#F1F5F9';
        drawRoundedBox(ctx, dX, startY - 2, dW, 34, 6);
        ctx.fill();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.textAlign = 'center';
        ctx.fillText(item.dosage, dX + dW / 2, startY + 22);
        ctx.textAlign = 'left';
      }

      // Schedule Notation + Morning/Noon/Night Pills
      const slots = parseScheduleSlots(item.schedule, labels);
      const notation = slots.map((s) => (s.taken ? s.doseText : '0')).join(' - ');
      let pillX = padX + 40;
      const pillY = startY + 42;

      ctx.font = 'bold 19px "JetBrains Mono", monospace';
      const notW = ctx.measureText(notation).width + 24;
      ctx.fillStyle = '#F0F9FF';
      drawRoundedBox(ctx, pillX, pillY, notW, 32, 6);
      ctx.fill();
      ctx.strokeStyle = '#0F4C5C';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#0F4C5C';
      ctx.fillText(notation, pillX + 12, pillY + 22);
      pillX += notW + 14;

      slots.forEach((slot) => {
        const mark = slot.taken ? `✓ ${slot.doseText}` : '-';
        const txt = `${mark} ${slot.label}`;
        ctx.font = '600 18px "Inter", system-ui, sans-serif';
        const sW = ctx.measureText(txt).width + 24;
        ctx.fillStyle = slot.taken ? '#ECFDF5' : '#F8FAFC';
        drawRoundedBox(ctx, pillX, pillY, sW, 32, 16);
        ctx.fill();
        ctx.strokeStyle = slot.taken ? '#0F766E' : '#E2E8F0';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = slot.taken ? '#115E59' : '#64748B';
        ctx.fillText(txt, pillX + 12, pillY + 22);
        pillX += sW + 10;
      });

      let lineY = pillY + 56;
      if (hasSig) {
        ctx.fillStyle = '#0F4C5C';
        ctx.font = 'italic bold 20px Georgia, serif';
        ctx.fillText('Sig:', padX + 40, lineY);

        let sigX = padX + 86;
        if (item.when_to_take) {
          ctx.fillStyle = '#1E293B';
          ctx.font = '500 20px "Inter", system-ui, sans-serif';
          ctx.fillText(item.when_to_take, sigX, lineY);
          sigX += ctx.measureText(item.when_to_take).width + 16;
        }
        const daysText = formatDaysRemaining(item.duration_days, issuedAt, labels);
        if (daysText) {
          ctx.font = '600 17px "JetBrains Mono", monospace';
          const durW = ctx.measureText(daysText).width + 20;
          ctx.fillStyle = '#F1F5F9';
          drawRoundedBox(ctx, sigX, lineY - 20, durW, 28, 4);
          ctx.fill();
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#0F172A';
          ctx.fillText(daysText, sigX + 10, lineY);
        }
        lineY += 30;
      }

      if (instrLines.length > 0) {
        ctx.fillStyle = '#475569';
        ctx.font = 'italic 20px "Inter", system-ui, sans-serif';
        instrLines.forEach((line, lIdx) => {
          ctx.fillText(line, padX + 40, lineY + lIdx * 26);
        });
      }

      cursorY += blockH;
      if (idx < itemLayouts.length - 1) {
        ctx.save();
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padX, cursorY - 10);
        ctx.lineTo(width - padX, cursorY - 10);
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  // Footer
  const footerTop = totalHeight - footerH;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(2, footerTop, width - 4, footerH - 2);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, footerTop);
  ctx.lineTo(width, footerTop);
  ctx.stroke();

  let fy = footerTop + 34;
  if (notesLines.length > 0) {
    ctx.fillStyle = '#475569';
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillText('ADVICE / CLINICAL NOTES', padX, fy);
    fy += 28;
    ctx.fillStyle = '#0F172A';
    ctx.font = '400 21px "Inter", system-ui, sans-serif';
    notesLines.forEach((line, lIdx) => {
      ctx.fillText(line, padX, fy + lIdx * 28);
    });
    fy += notesLines.length * 28 + 18;
  }

  const sigRowY = totalHeight - 54;
  ctx.fillStyle = '#0F766E';
  ctx.font = '600 17px "JetBrains Mono", monospace';
  ctx.fillText('✓ Verified Digital Prescription', padX, sigRowY);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F172A';
  ctx.font = 'italic 600 24px Georgia, serif';
  ctx.fillText(formattedDoctor, width - padX, sigRowY - 10);

  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(width - padX - 240, sigRowY);
  ctx.lineTo(width - padX, sigRowY);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillText('PHYSICIAN SIGNATURE', width - padX, sigRowY + 20);
  ctx.textAlign = 'left';

  return canvas;
}

function getRxFileSlug(patient) {
  const id = patient?.onehealth_id ? String(patient.onehealth_id).trim() : 'patient';
  const day = new Date().toISOString().split('T')[0];
  return `onehealth-prescription-${id}-${day}`;
}

export function downloadPrescriptionPng(prescription, options = {}) {
  const labels = { ...DEFAULT_LABELS, ...(options.labels || {}) };
  try {
    const canvas = buildPrescriptionCanvas(prescription, {
      patient: options.patient || null,
      labels,
    });
    const link = document.createElement('a');
    link.download = `${getRxFileSlug(options.patient)}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    toast(labels.pngDownloaded, 'success');
  } catch (err) {
    console.error('Prescription PNG export failed:', err);
    toast(labels.downloadError, 'error');
  }
}

export async function downloadPrescriptionPdf(prescription, options = {}) {
  const labels = { ...DEFAULT_LABELS, ...(options.labels || {}) };
  try {
    const { jsPDF } = await import('https://esm.sh/jspdf@2.5.2');
    const canvas = buildPrescriptionCanvas(prescription, {
      patient: options.patient || null,
      labels,
    });

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 12;
    const renderW = pageW - margin * 2;
    const maxSliceH = pageH - margin * 2;

    // Slice the canvas vertically across A4 pages if tall
    const pxPerMm = canvas.width / renderW;
    const sliceHeightPx = Math.floor(maxSliceH * pxPerMm);
    let offsetY = 0;
    let pageIndex = 0;

    while (offsetY < canvas.height) {
      const chunkH = Math.min(sliceHeightPx, canvas.height - offsetY);
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = chunkH;
      const sliceCtx = sliceCanvas.getContext('2d');
      sliceCtx.fillStyle = '#FFFFFF';
      sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
      sliceCtx.drawImage(canvas, 0, offsetY, canvas.width, chunkH, 0, 0, canvas.width, chunkH);

      if (pageIndex > 0) doc.addPage();
      const renderH = chunkH / pxPerMm;
      doc.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', margin, margin, renderW, renderH);

      offsetY += chunkH;
      pageIndex++;
    }

    doc.save(`${getRxFileSlug(options.patient)}.pdf`);
    toast(labels.pdfDownloaded, 'success');
  } catch (err) {
    console.error('Prescription PDF export failed:', err);
    toast(labels.downloadError, 'error');
  }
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
 * @param {boolean} [options.allowDownload=false]
 * @param {object|null} [options.patient=null]
 * @returns {HTMLElement}
 */
export function renderPrescriptionCard(prescription, options = {}) {
  const {
    loading = false,
    error = null,
    onRetry = null,
    heading = 'Current Prescription',
    labels: customLabels = {},
    allowDownload = false,
    patient = null,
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
          el('span', { class: 'rx-paper-date' }, issuedDate ? `Date: ${issuedDate}` : 'Date: -'),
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

    allowDownload
      ? el('div', { class: 'rx-download-actions no-print' }, [
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-secondary btn-lg-tap',
              onClick: () => downloadPrescriptionPng(prescription, { patient, labels }),
            },
            labels.downloadPng
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-lg-tap',
              onClick: async (e) => {
                const btn = e.currentTarget;
                setLoading(btn, true, labels.preparingPdf);
                await downloadPrescriptionPdf(prescription, { patient, labels });
                setLoading(btn, false);
              },
            },
            labels.downloadPdf
          ),
        ])
      : null,
  ].filter(Boolean));
}
