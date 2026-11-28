/**
 * Shared UI and DOM utility helpers for OneHealth ID.
 * All text inserted via el() or toast() uses safe DOM text nodes to prevent XSS.
 */

const TOAST_TYPES = new Set(['info', 'success', 'warning', 'error']);
const THEME_STORAGE_KEY = 'onehealth_theme';

/**
 * Read active theme ('light' is default; 'dark' only if explicitly stored/applied).
 * @returns {'light'|'dark'}
 */
export function getTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
}

/**
 * Apply and persist the active theme ('light' or 'dark').
 * @param {'light'|'dark'} theme
 */
export function setTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  if (next === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) syncThemeButton(btn, next);
}

function syncThemeButton(btn, theme) {
  const isDark = theme === 'dark';
  btn.textContent = isDark ? 'Light' : 'Dark';
  btn.setAttribute('aria-pressed', String(isDark));
  btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
}

/**
 * Initialize light/dark theme (defaulting to white light mode) and wire toggle button.
 */
export function initThemeToggle() {
  const active = getTheme();
  if (active === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }

  const btn = document.getElementById('theme-toggle-btn');
  if (!btn) return;
  syncThemeButton(btn, active);
  if (btn.dataset.themeBound === 'true') return;
  btn.dataset.themeBound = 'true';
  btn.addEventListener('click', () => {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark');
  });
}

/**
 * Ensure a single accessible toast container exists in document.body.
 * @returns {HTMLElement}
 */
function getToastContainer() {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-relevant', 'additions removals');
    document.body.appendChild(container);
  }
  return container;
}

/**
 * Display a dismissible toast notification.
 * @param {string} msg - Message text to display.
 * @param {'info'|'success'|'warning'|'error'} [type='info'] - Visual severity style.
 * @param {number} [duration=4000] - Auto-dismiss delay in ms (0 to keep open).
 * @returns {HTMLElement} The created toast element.
 */
export function toast(msg, type = 'info', duration = 4000) {
  const safeType = TOAST_TYPES.has(type) ? type : 'info';
  const container = getToastContainer();

  const dismissBtn = el(
    'button',
    {
      type: 'button',
      class: 'toast-close',
      'aria-label': 'Dismiss notification',
      onClick: () => removeToast(),
    },
    '×'
  );

  const toastEl = el(
    'div',
    {
      class: `toast toast-${safeType}`,
      role: safeType === 'error' ? 'alert' : 'status',
    },
    [
      el('span', { class: 'toast-message' }, msg == null ? '' : String(msg)),
      dismissBtn,
    ]
  );

  let removed = false;
  let timerId = null;

  function removeToast() {
    if (removed) return;
    removed = true;
    if (timerId !== null) clearTimeout(timerId);
    toastEl.classList.add('is-leaving');
    setTimeout(() => toastEl.remove(), 180);
  }

  container.appendChild(toastEl);

  if (duration > 0) {
    timerId = setTimeout(removeToast, duration);
  }

  return toastEl;
}

/**
 * Toggle loading state on a button, form control, or container element.
 * Disables interactive controls, sets aria-busy, and optionally swaps text.
 * @param {HTMLElement|null} target - Element to update.
 * @param {boolean} isLoading - Whether loading is active.
 * @param {string} [loadingText] - Optional temporary label while loading.
 */
export function setLoading(target, isLoading, loadingText) {
  if (!target) return;

  const busy = Boolean(isLoading);
  target.classList.toggle('is-loading', busy);
  target.setAttribute('aria-busy', String(busy));

  if ('disabled' in target) {
    target.disabled = busy;
  }

  if (busy) {
    if (loadingText !== undefined) {
      if (target.dataset.originalText === undefined) {
        target.dataset.originalText = target.textContent;
      }
      target.textContent = loadingText;
    }
  } else if (target.dataset.originalText !== undefined) {
    target.textContent = target.dataset.originalText;
    delete target.dataset.originalText;
  }
}

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape HTML special characters in an untrusted string.
 * @param {unknown} str - Value to escape.
 * @returns {string}
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Format an ISO 8601 date or timestamp into a readable local string.
 * @param {string|Date|null|undefined} iso - ISO date/datetime string or Date.
 * @param {Intl.DateTimeFormatOptions & { includeTime?: boolean }} [options]
 * @returns {string} Formatted date string, or '' if missing/invalid.
 */
export function formatDate(iso, options = {}) {
  if (!iso) return '';
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const { includeTime = false, ...intlOptions } = options;
  const formatOpts = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    ...intlOptions,
  };

  return new Intl.DateTimeFormat(undefined, formatOpts).format(date);
}

/**
 * Append nested/variadic children safely to a parent DOM node.
 * Strings and numbers are added as text nodes (never parsed as HTML).
 * @param {Node} parent
 * @param {unknown} child
 */
function appendChildSafe(parent, child) {
  if (child === null || child === undefined || typeof child === 'boolean') {
    return;
  }
  if (Array.isArray(child)) {
    for (const item of child) {
      appendChildSafe(parent, item);
    }
    return;
  }
  if (child instanceof Node) {
    parent.appendChild(child);
    return;
  }
  parent.appendChild(document.createTextNode(String(child)));
}

/**
 * Safely build a DOM element with attributes, event listeners, and children.
 * Note: Never parses HTML strings; text children are created via Text nodes.
 * @param {string} tag - HTML tag name.
 * @param {Record<string, any>} [attrs={}] - Attributes, dataset, style, and on* handlers.
 * @param {any} [children=[]] - Child node(s), strings, numbers, or nested arrays.
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);

  if (attrs && typeof attrs === 'object') {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;

      if (key === 'class' || key === 'className') {
        node.className = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dataKey, dataVal] of Object.entries(value)) {
          if (dataVal !== null && dataVal !== undefined) {
            node.dataset[dataKey] = String(dataVal);
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        Object.assign(node.style, value);
      } else if (key.startsWith('on') && typeof value === 'function') {
        const eventName = key.slice(2).toLowerCase();
        node.addEventListener(eventName, value);
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }

  appendChildSafe(node, children);
  return node;
}
