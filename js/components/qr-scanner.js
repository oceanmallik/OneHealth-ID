/**
 * Shared accessible Modal + Camera QR Scanner component (`html5-qrcode` via CDN).
 * Reused by both the Doctor Portal and Pharmacist Portal.
 */
import { el, toast } from '../ui.js';

/**
 * Open a modal dialog with backdrop click and Escape key support.
 * Returns `{ close, dialog }`.
 * @param {{ title: string, content: HTMLElement, onClose?: Function, wide?: boolean }} opts
 */
export function openModal({ title, content, onClose, wide = false }) {
  const closeBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-outline btn-sm',
      'aria-label': 'Close modal',
    },
    'Close'
  );

  const dialog = el(
    'div',
    {
      class: `modal-dialog ${wide ? 'modal-dialog--wide' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'active-modal-title',
    },
    [
      el('div', { class: 'modal-header' }, [
        el('h2', { id: 'active-modal-title', class: 'modal-title' }, title),
        closeBtn,
      ]),
      el('div', { class: 'modal-body' }, [content]),
    ]
  );

  const backdrop = el('div', { class: 'modal-backdrop' }, [dialog]);

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    if (typeof onClose === 'function') {
      await onClose();
    }
    backdrop.remove();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      close();
    }
  }

  closeBtn.addEventListener('click', () => close());
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);

  return { close, dialog };
}

/**
 * Open the camera QR scanner modal, decode a OneHealth ID, stop the camera,
 * close the modal, and invoke `onDecoded(normalizedId)`.
 * Falls back gracefully if camera permission is denied or unavailable.
 * @param {(decodedId: string) => void} onDecoded
 */
export async function openQrScannerModal(onDecoded) {
  const readerId = `qr-reader-${Date.now()}`;
  const statusEl = el('p', { class: 'state-message' }, 'Starting camera...');
  const readerEl = el('div', { id: readerId, class: 'qr-reader-box' });
  const container = el('div', { class: 'qr-modal-content' }, [statusEl, readerEl]);

  let html5Qr = null;
  let stopped = false;

  async function stopCamera() {
    if (!html5Qr || stopped) return;
    stopped = true;
    try {
      if (html5Qr.isScanning) {
        await html5Qr.stop();
      }
      html5Qr.clear();
    } catch {
      // Ignore cleanup errors if stream never started
    }
  }

  const modal = openModal({
    title: 'Scan Patient Health Card QR',
    content: container,
    onClose: stopCamera,
  });

  try {
    const { Html5Qrcode } = await import('https://esm.sh/html5-qrcode@2.3.8');
    html5Qr = new Html5Qrcode(readerId);

    const handleSuccess = async (decodedText) => {
      const candidate = String(decodedText || '').trim().toLowerCase();
      await stopCamera();
      await modal.close();
      onDecoded(candidate);
    };

    const scanConfig = { fps: 10, qrbox: { width: 220, height: 220 } };

    try {
      await html5Qr.start({ facingMode: 'environment' }, scanConfig, handleSuccess, () => {});
      statusEl.textContent = 'Point the camera at the patient’s OneHealth QR code.';
    } catch (envErr) {
      const cameras = await Html5Qrcode.getCameras().catch(() => []);
      if (!cameras || cameras.length === 0) {
        throw envErr;
      }
      await html5Qr.start(cameras[0].id, scanConfig, handleSuccess, () => {});
      statusEl.textContent = 'Point the camera at the patient’s OneHealth QR code.';
    }
  } catch (err) {
    console.error('QR camera error:', err);
    const msg = String(err?.message || err || '').toLowerCase();
    const denied = msg.includes('permission') || msg.includes('notallowed') || msg.includes('denied');
    statusEl.className = 'state-message state-message--error';
    statusEl.textContent = denied
      ? 'Camera permission was denied. Close this window and enter the OneHealth ID manually.'
      : 'Could not start camera. Make sure a camera is connected and allowed, or type the ID manually.';
    toast(
      denied ? 'Camera permission denied. Enter ID manually.' : 'Camera unavailable.',
      'warning'
    );
  }
}
