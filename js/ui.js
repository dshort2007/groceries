// Small helpers every screen uses.

// Builds a page element. Text is always inserted as text, never as HTML, so
// nothing a person types (or a bank file contains) can break the page.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (key === 'list') el.setAttribute('list', value); // read-only as a property
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

// Small line drawings. These are fixed text written here, never anything a
// person typed, so setting them as HTML is safe.
const ICONS = {
  overview: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/>',
  budget: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m4 7.5 8 6 8-6"/>',
  tx: '<path d="M4 8h14m0 0-3.5-3.5M18 8l-3.5 3.5"/><path d="M20 16H6m0 0 3.5-3.5M6 16l3.5 3.5"/>',
  bills: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  debts: '<path d="m3 7 6.5 6.5 4-4L21 17"/><path d="M21 11.5V17h-5.5"/>',
  groceries: '<path d="M3 4h2.5l2.2 10.5h10.3L20 7.5H6.3"/><circle cx="9" cy="18.5" r="1.4"/><circle cx="17" cy="18.5" r="1.4"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  allowance: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5V8M12 16v1.5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="8.5" cy="14.5" r="1"/><circle cx="12" cy="14.5" r="1"/>',
  docs: '<path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5A1.5 1.5 0 0 1 7.5 3.5z"/><path d="M14 3.5V8h4M9 12.5h6M9 16h6"/>',
  ask: '<path d="M5 5.5h14A1.5 1.5 0 0 1 20.500 7v8a1.5 1.5 0 0 1-1.5 1.5h-6l-4 3.500v-3.500H5A1.5 1.500 0 0 1 3.500 15V7A1.500 1.500 0 0 1 5 5.500z"/><path d="M8.500 11h.01M12 11h.01M15.500 11h.01"/>',
  passwords: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2"/>',
  money: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
  meals: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10"/><path d="M17 3c-2 1.5-3 4-3 7h3m0-7v18"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  sidejob: '<rect x="3" y="7.5" width="18" height="12" rx="2.5"/><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2"/>',
  alerts: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  backup: '<path d="M12 4v11m0 0-4-4m4 4 4-4"/><path d="M4.5 16v2.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  bank: '<path d="M3.5 9.5 12 4l8.5 5.5z"/><path d="M5.5 10v7M10 10v7M14 10v7M18.5 10v7M3.5 19.5h17"/>',
};

export function icon(name) {
  const el = h('span', { class: 'icon', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
  return el;
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (n) => dollars.format(Math.abs(n) < 0.005 ? 0 : n);

export const num = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : null;
};

// A labelled number box.
export function numberField(label, value, onchange, extra = {}) {
  return h(
    'label',
    { class: 'field ' + (extra.class || '') },
    h('span', {}, label),
    h('input', {
      type: 'number',
      step: 'any',
      inputMode: 'decimal',
      value: value ?? '',
      placeholder: extra.placeholder,
      data: extra.key ? { key: extra.key } : undefined,
      onchange: (e) => onchange(num(e.target.value)),
    })
  );
}

// Redrawing the screen. app.js supplies the real function at startup.
// It runs a moment later, after the browser has finished moving the cursor
// to the next box, so tabbing through a row of numbers keeps working.
let draw = () => {};
let go = () => {};
export const setRenderer = (drawFn, goFn) => { draw = drawFn; go = goFn; };
export const rerender = () => setTimeout(draw, 0);
export const goTo = (view) => go(view);

// For redraws caused by something finishing in the background (the bank
// answering, say): wait until nobody is mid-typing, so a half-filled box
// is never wiped out from under them.
export function rerenderWhenIdle() {
  const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  setTimeout(typing ? rerenderWhenIdle : draw, typing ? 1500 : 0);
}

// Hands the person a file to save (a backup, a spreadsheet, a calendar).
export function download(filename, text, type = 'text/plain') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
