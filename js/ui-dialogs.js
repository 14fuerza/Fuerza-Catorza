/**
 * FUERZA CATORZA — Accessible Dialog Helpers
 * Supports top-layer exit transition fallback, backdrop light-dismiss,
 * focus restoration, and inline form validation.
 */

import { $, el } from './utils.js';

let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

export async function closeDialog(dialog) {
  if (!dialog || !dialog.open) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || supportsTopLayerExit()) {
    dialog.close();
    return;
  }
  dialog.setAttribute('data-closing', '');
  const animations = dialog.getAnimations ? dialog.getAnimations({ subtree: true }) : [];
  if (animations.length > 0) {
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise((r) => setTimeout(r, 280)),
    ]);
  }
  if (!dialog.hasAttribute('data-closing')) return;
  dialog.removeAttribute('data-closing');
  dialog.close();
}

export function bindBackdropClose(dialog, shouldAllow = () => true) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && shouldAllow()) {
      closeDialog(dialog);
    }
  });
  dialog.addEventListener('cancel', (event) => {
    if (!shouldAllow()) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    closeDialog(dialog);
  });
}

let activeFormResolver = null;

export function initFormDialog() {
  const dlg = $('#formDialog');
  const form = $('#formEl');
  const cancelBtn = $('#formCancel');
  const closeX = $('#formCloseX');
  const errEl = $('#formError');

  const dismiss = () => {
    dlg.returnValue = '';
    dlg.close('');
  };

  cancelBtn.addEventListener('click', dismiss);
  closeX.addEventListener('click', dismiss);
  bindBackdropClose(dlg);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    errEl.hidden = true;
    errEl.textContent = '';
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    // Close synchronously after a valid submit so the close event resolves
    // the pending form promise consistently across browsers.
    dlg.returnValue = 'ok';
    dlg.close('ok');
  });

  dlg.addEventListener('close', () => {
    const resolver = activeFormResolver;
    activeFormResolver = null;
    if (!resolver) return;
    if (dlg.returnValue === 'ok') {
      const data = {};
      for (const [key, input] of Object.entries(resolver.inputs)) {
        if (input.type === 'checkbox') {
          data[key] = input.checked;
        } else {
          data[key] = String(input.value || '').trim();
        }
      }
      resolver.resolve(data);
    } else {
      resolver.resolve(null);
    }
  });
}

/**
 * Show an accessible modal form or confirmation dialog.
 * Field types: text (default), textarea (multi: true), select (options), checkbox (type: 'checkbox'), tel, url.
 */
export function askForm(title, { fields = [], msg = '', ok = 'Save', danger = false } = {}) {
  const dlg = $('#formDialog');
  const titleEl = $('#formTitle');
  const msgEl = $('#formMsg');
  const fieldsBox = $('#fields');
  const errEl = $('#formError');
  const okBtn = $('#formOk');

  // Prevent a second click from trying to open an already-open native dialog.
  if (dlg.open) {
    return Promise.resolve(null);
  }

  if (activeFormResolver) {
    activeFormResolver.resolve(null);
    activeFormResolver = null;
  }

  dlg.returnValue = '';
  titleEl.textContent = title;
  msgEl.textContent = msg;
  msgEl.hidden = !msg;
  errEl.hidden = true;
  errEl.textContent = '';

  const inputs = {};
  const nodes = [];

  for (const f of fields) {
    const id = `field-${f.name}`;
    if (f.type === 'checkbox') {
      const checkbox = el('input', { id, type: 'checkbox', checked: Boolean(f.value) });
      inputs[f.name] = checkbox;
      nodes.push(el('div', { className: 'check-row' }, checkbox, el('label', { htmlFor: id, textContent: f.label })));
      if (f.hint) nodes.push(el('p', { className: 'field-hint', textContent: f.hint }));
      continue;
    }

    const labelNode = el('label', { htmlFor: id }, f.label, f.required ? el('span', { style: 'color:var(--gold)', 'aria-hidden': 'true', textContent: ' *' }) : null);
    let input;
    if (f.options) {
      input = el(
        'select',
        { id, required: Boolean(f.required) },
        f.options.map(([value, text]) => el('option', { value, textContent: text }))
      );
      input.value = f.value ?? (f.options[0]?.[0] ?? '');
    } else if (f.multi) {
      input = el('textarea', {
        id,
        rows: f.rows || 4,
        required: Boolean(f.required),
        maxLength: f.maxLength || 2000,
        placeholder: f.placeholder || '',
      });
      input.value = f.value || '';
    } else {
      input = el('input', {
        id,
        type: f.type || 'text',
        required: Boolean(f.required),
        maxLength: f.maxLength || 120,
        placeholder: f.placeholder || '',
        autocomplete: f.autocomplete || 'off',
      });
      input.value = f.value || '';
    }

    inputs[f.name] = input;
    nodes.push(labelNode, input);
    if (f.hint) nodes.push(el('p', { className: 'field-hint', textContent: f.hint }));
  }

  fieldsBox.replaceChildren(...nodes);
  okBtn.textContent = ok;
  okBtn.className = danger ? 'danger-solid' : 'primary';

  return new Promise((resolve) => {
    activeFormResolver = { resolve, inputs };
    dlg.showModal();
  });
}

export async function confirmAction(title, message, okLabel = 'Confirm', danger = true) {
  const result = await askForm(title, { msg: message, ok: okLabel, danger });
  return Boolean(result);
}
