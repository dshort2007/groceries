// Passwords: the family's logins, kept behind one passphrase.
//
// Everything here is scrambled on this device before it's saved (see
// js/vault.js), so Supabase, the Backup file and the assistant never see a
// password, or even the name of a site. The page locks itself when the app
// is closed, and after a few minutes of not being used.
//
// Records:
//   settings (fixed id below)  { salt, rounds, check }  lets a passphrase be checked
//   secret                     { iv, data }  one scrambled entry; inside it:
//                              { name, username, password, url, note }

import { h, rerender } from '../ui.js';
import { createVault, openVault, lock, unlock, makePassword } from '../vault.js';
import * as db from '../db.js';

const VAULT = '00000000-0000-4000-8000-000000000012';
const IDLE_MS = 5 * 60 * 1000;

let key = null; // in memory only, while unlocked
let opened = new Map(); // record id -> the readable entry
let unreadable = new Set(); // entries this passphrase can't open
let lastUsed = 0;
let busy = false;
let message = '';
let search = '';
let editing = null; // { id (or null for new), name, username, password, url, note }
let shown = new Set(); // entries whose password is on screen
let copied = '';

function lockUp() {
  key = null;
  opened = new Map();
  unreadable = new Set();
  shown = new Set();
  editing = null;
  search = '';
}
// Lock when the app has been in the background, or idle, long enough.
const stillFresh = () => Date.now() - lastUsed < IDLE_MS;
document.addEventListener('visibilitychange', () => { if (!document.hidden && key && !stillFresh()) { lockUp(); rerender(); } });

// Read any entries that arrived (from another device) since unlocking.
async function readNew() {
  const waiting = db.all('secret').filter((r) => !opened.has(r.id) && !unreadable.has(r.id));
  if (!waiting.length || !key) return;
  for (const r of waiting) {
    try {
      opened.set(r.id, await unlock(key, r));
    } catch {
      unreadable.add(r.id);
    }
  }
  rerender();
}

async function submitPassphrase(first, second) {
  const settings = db.get(VAULT);
  message = '';
  if (!settings) {
    if (first.length < 10) message = 'Make it at least 10 characters. A few unrelated words works well.';
    else if (first !== second) message = "Those two don't match.";
    if (message) return rerender();
  }
  busy = true;
  rerender();
  // Let "Working…" appear before the slow part starts.
  await new Promise((r) => setTimeout(r, 30));
  try {
    if (settings) {
      key = await openVault(first, settings);
      if (!key) message = "That's not the passphrase.";
    } else {
      const made = await createVault(first);
      db.put('settings', { id: VAULT, ...made.settings });
      key = made.key;
    }
  } catch {
    message = "This browser couldn't do the encryption. Try a newer browser.";
  }
  lastUsed = Date.now();
  busy = false;
  rerender();
}

function gate() {
  const isNew = !db.get(VAULT);
  const first = h('input', { type: 'password', autocomplete: isNew ? 'new-password' : 'current-password', 'aria-label': 'Passphrase', placeholder: 'Passphrase', disabled: busy });
  const second = isNew && h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Passphrase again', placeholder: 'Passphrase again', disabled: busy });
  return [
    h(
      'form',
      { class: 'card stack-form vault-gate', onsubmit: (e) => { e.preventDefault(); submitPassphrase(first.value, second ? second.value : ''); } },
      h('h2', {}, isNew ? 'Set up Passwords' : 'Passwords are locked'),
      isNew && h('p', { class: 'muted' }, "Choose one passphrase for the family. It scrambles everything saved here, on your device, before it's stored anywhere."),
      isNew && h('p', { class: 'warn small' }, "There's no way to reset it. If the passphrase is forgotten, what's saved here can't be opened by anyone. Write it down and keep it somewhere safe."),
      first,
      second,
      message && h('p', { class: 'warn small' }, message),
      h('button', { type: 'submit', class: 'primary', disabled: busy }, busy ? 'Working…' : isNew ? 'Set passphrase' : 'Unlock')
    ),
    !isNew && h('p', { class: 'muted small' }, "It's the passphrase the family chose when this page was set up. It locks again when the app is closed or left for five minutes."),
  ];
}

async function save() {
  if (!editing.name.trim()) { message = 'Give it a name, like the website or company.'; return rerender(); }
  const entry = { name: editing.name.trim(), username: editing.username.trim(), password: editing.password, url: editing.url.trim(), note: editing.note.trim() };
  const sealed = await lock(key, entry);
  const id = db.put('secret', editing.id ? { id: editing.id, ...sealed } : sealed);
  opened.set(editing.id || id, entry);
  editing = null;
  message = '';
  rerender();
}

function form() {
  const field = (label, name, extra = {}) =>
    h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'text', value: editing[name], autocapitalize: 'off', autocomplete: 'off', spellcheck: false, data: { key: `pw-${name}` }, oninput: (e) => (editing[name] = e.target.value), ...extra }));
  return h(
    'form',
    { class: 'card stack-form', onsubmit: (e) => { e.preventDefault(); save(); } },
    h('h2', {}, editing.id ? 'Edit' : 'Add a password'),
    field('Name', 'name', { placeholder: 'Electric company', autocapitalize: 'sentences' }),
    field('Username or email', 'username'),
    h(
      'div',
      { class: 'fields vault-password' },
      field('Password', 'password', { class: 'mono' }),
      h('button', { type: 'button', onclick: () => { editing.password = makePassword(); rerender(); } }, 'Make one')
    ),
    field('Website', 'url', { placeholder: 'Optional', inputmode: 'url' }),
    field('Note', 'note', { placeholder: 'Security question, account number, PIN…', autocapitalize: 'sentences' }),
    message && h('p', { class: 'warn small' }, message),
    h(
      'div',
      { class: 'button-row' },
      h('button', { type: 'submit', class: 'primary' }, 'Save'),
      h('button', { type: 'button', onclick: () => { editing = null; message = ''; rerender(); } }, 'Cancel'),
      editing.id && h('button', { type: 'button', class: 'link danger', onclick: () => { if (confirm(`Delete "${editing.name}"?`)) { db.remove(editing.id); opened.delete(editing.id); editing = null; rerender(); } } }, 'Delete')
    )
  );
}

async function copy(id, text, what) {
  try {
    await navigator.clipboard.writeText(text);
    copied = `${id}:${what}`;
  } catch {
    copied = '';
    shown.add(id); // can't copy here: show it instead
  }
  rerender();
  setTimeout(() => { if (copied === `${id}:${what}`) { copied = ''; rerender(); } }, 2000);
}

function renderEntry(id, entry) {
  const visible = shown.has(id);
  return h(
    'div',
    { class: 'tx vault-entry' },
    h('div', { class: 'tx-line' }, h('span', {}, h('strong', {}, entry.name), entry.username && h('div', { class: 'muted small' }, entry.username)), h('button', { class: 'link', onclick: () => { editing = { id, name: '', username: '', password: '', url: '', note: '', ...entry }; message = ''; rerender(); } }, 'Edit')),
    visible && h('div', { class: 'mono vault-shown' }, entry.password || '(no password saved)'),
    entry.note && visible && h('div', { class: 'muted small' }, entry.note),
    h(
      'div',
      { class: 'button-row' },
      entry.password && h('button', { onclick: () => copy(id, entry.password, 'password') }, copied === `${id}:password` ? 'Copied' : 'Copy password'),
      entry.username && h('button', { onclick: () => copy(id, entry.username, 'username') }, copied === `${id}:username` ? 'Copied' : 'Copy username'),
      h('button', { class: 'link', onclick: () => { if (visible) shown.delete(id); else shown.add(id); rerender(); } }, visible ? 'Hide' : 'Show'),
      /^https:\/\//i.test(entry.url) && h('a', { class: 'small', href: entry.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open site')
    )
  );
}

export function renderPasswords() {
  if (!globalThis.crypto?.subtle) return [h('div', { class: 'card' }, h('h2', {}, 'Passwords'), h('p', { class: 'warn' }, "This browser can't do the encryption this page needs. Open the app over https in a current browser."))];
  if (key && !stillFresh()) lockUp();
  if (!key) return gate();
  lastUsed = Date.now();
  readNew();

  const live = new Set(db.all('secret').map((r) => r.id));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const entries = [...opened.entries()]
    .filter(([id, e]) => live.has(id) && words.every((w) => `${e.name} ${e.username} ${e.url}`.toLowerCase().includes(w)))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const lost = [...unreadable].filter((id) => live.has(id)).length;

  return [
    h('div', { class: 'budget-tools' }, h('span', { class: 'muted small' }, 'Unlocked'), h('button', { onclick: () => { lockUp(); rerender(); } }, 'Lock now')),
    editing ? form() : h('div', { class: 'button-row' }, h('button', { class: 'primary', onclick: () => { editing = { id: null, name: '', username: '', password: '', url: '', note: '' }; message = ''; rerender(); } }, 'Add a password')),
    opened.size > 6 && h('input', { type: 'search', class: 'doc-search', value: search, placeholder: 'Search passwords', 'aria-label': 'Search passwords', data: { key: 'pw-search' }, oninput: (e) => { search = e.target.value; rerender(); } }),
    entries.length > 0 && h('div', { class: 'card' }, entries.map(([id, e]) => renderEntry(id, e))),
    live.size === 0 && !editing && h('p', { class: 'empty' }, 'Nothing saved yet. Good first ones: utilities, the mortgage, insurance, and the school portal.'),
    live.size > 0 && entries.length === 0 && search && h('p', { class: 'empty' }, `Nothing matches "${search}".`),
    lost > 0 && h('p', { class: 'warn small' }, `${lost} ${lost === 1 ? 'entry was' : 'entries were'} saved with a different passphrase and can't be opened with this one.`),
    h('p', { class: 'muted small' }, "Passwords are scrambled on this device before they're saved, so they can't be read on Supabase, in the Backup file, or by the assistant. A copied password stays on the clipboard until you copy something else."),
  ];
}
