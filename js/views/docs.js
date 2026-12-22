// Documents: a private place for the things you end up hunting for.
// Insurance cards, school forms, the car registration, a passport scan.
// The logic is in js/docs.js.
//
// One kind of record:
//   doc  { name, category, who, expires, note, path, size, type, added }
// The record is the label; the file itself is kept in a private storage
// folder on Supabase (see supabase/setup-documents.sql), at `path`.

import { h, rerender } from '../ui.js';
import { today } from '../money.js';
import { safeFileName, nameFromFile, sizeLabel, expiryState, groupDocs } from '../docs.js';
import * as db from '../db.js';

const MAX_BYTES = 20 * 1024 * 1024;
const CATEGORIES = ['Car', 'Home', 'IDs', 'Insurance', 'Medical', 'School', 'Taxes'];

let search = '';
let draft = null; // the file being added: { file, name, category, who, expires }
let busy = false;
let message = '';
let editingId = null;

const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const namesIn = (docs, field, extra = []) => [...new Set([...extra, ...docs.map((d) => (d[field] || '').trim()).filter(Boolean)])].sort();

async function save() {
  if (busy || !draft) return;
  busy = true;
  message = '';
  rerender();
  try {
    // Each file gets a folder of its own, so two files with the same name
    // never overwrite each other.
    const path = `${crypto.randomUUID()}/${safeFileName(draft.file.name)}`;
    await db.uploadFile(path, draft.file);
    db.put('doc', { name: draft.name.trim() || nameFromFile(draft.file.name), category: draft.category.trim(), who: draft.who.trim(), expires: draft.expires, note: '', path, size: draft.file.size, type: draft.file.type, added: today() });
    draft = null;
  } catch (err) {
    message = navigator.onLine === false ? "You're offline. Adding a document needs a connection." : err?.message || "Couldn't save the file.";
  }
  busy = false;
  rerender();
}

// Open the file in a new tab. The tab is opened straight away, before the
// link is ready, because phones block a new tab that isn't opened by the
// tap itself.
async function open(doc) {
  const tab = window.open('', '_blank');
  try {
    const link = await db.fileLink(doc.path);
    if (tab) tab.location = link;
    else location.href = link;
  } catch (err) {
    tab?.close();
    message = navigator.onLine === false ? "You're offline. Opening a document needs a connection." : err?.message || "Couldn't open the file.";
    rerender();
  }
}

async function remove(doc) {
  if (!confirm(`Delete "${doc.name}"? The file is removed for everyone and can't be brought back.`)) return;
  try {
    await db.removeFile(doc.path);
    db.remove(doc.id);
    editingId = null;
  } catch (err) {
    message = err?.message || "Couldn't delete the file.";
  }
  rerender();
}

// Who it belongs to, what kind of thing it is, and when it runs out.
const detailFields = (value, change, key) =>
  h(
    'div',
    { class: 'fields wrap' },
    h('label', { class: 'field' }, h('span', {}, 'Category'), h('input', { type: 'text', value: value.category || '', list: 'doc-categories', placeholder: 'None', data: { key: `doc-cat-${key}` }, onchange: (e) => change({ category: e.target.value.trim() }) })),
    h('label', { class: 'field' }, h('span', {}, 'Whose'), h('input', { type: 'text', value: value.who || '', list: 'doc-people', placeholder: 'Everyone', data: { key: `doc-who-${key}` }, onchange: (e) => change({ who: e.target.value.trim() }) })),
    h('label', { class: 'field' }, h('span', {}, 'Expires'), h('input', { type: 'date', value: value.expires || '', data: { key: `doc-exp-${key}` }, onchange: (e) => change({ expires: e.target.value }) }))
  );

function addCard() {
  const pick = h('input', {
    type: 'file',
    accept: 'image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.txt',
    'aria-label': 'Choose a file or take a photo',
    onchange: (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      message = file.size > MAX_BYTES ? `That file is ${sizeLabel(file.size)}. The limit is 20 MB.` : '';
      draft = file.size > MAX_BYTES ? null : { file, name: nameFromFile(file.name), category: '', who: '', expires: '' };
      rerender();
    },
  });
  return h(
    'div',
    { class: 'card' },
    h('h2', {}, 'Add a document'),
    !db.configured && h('p', { class: 'muted' }, 'Documents are kept on Supabase, so this page works once the app is connected to it.'),
    db.configured && !draft && h('label', { class: 'doc-pick' }, pick, h('span', { class: 'muted small' }, 'A photo, a scan or a PDF, up to 20 MB. On a phone you can take the photo right here.')),
    draft && [
      h('p', { class: 'muted small' }, `${draft.file.name} · ${sizeLabel(draft.file.size)}`),
      h('label', { class: 'field' }, h('span', {}, 'Name'), h('input', { type: 'text', value: draft.name, data: { key: 'doc-name-new' }, oninput: (e) => (draft.name = e.target.value) })),
      detailFields(draft, (changes) => { draft = { ...draft, ...changes }; }, 'new'),
      h('div', { class: 'button-row' }, h('button', { class: 'primary', disabled: busy, onclick: save }, busy ? 'Saving…' : 'Save'), h('button', { disabled: busy, onclick: () => { draft = null; rerender(); } }, 'Cancel')),
    ],
    message && h('p', { class: 'warn small' }, message)
  );
}

function renderDoc(doc, now) {
  const state = expiryState(doc, now);
  const update = (changes) => { db.put('doc', { ...doc, ...changes }); rerender(); };
  const notes = [doc.who, doc.expires && `expires ${shortDate(doc.expires)}`, doc.note].filter(Boolean);
  return h(
    'div',
    { class: 'tx doc' },
    h(
      'div',
      { class: 'tx-line' },
      h('button', { class: 'link plain doc-open', onclick: () => open(doc) }, h('span', {}, doc.name, state && h('span', { class: 'badge' }, state === 'expired' ? 'Expired' : 'Expires soon')), notes.length > 0 && h('div', { class: 'muted small' }, notes.join(' · '))),
      h('button', { class: 'link', onclick: () => { editingId = editingId === doc.id ? null : doc.id; rerender(); } }, editingId === doc.id ? 'Close' : 'Edit')
    ),
    editingId === doc.id && [
      h('label', { class: 'field' }, h('span', {}, 'Name'), h('input', { type: 'text', value: doc.name, data: { key: `doc-name-${doc.id}` }, onchange: (e) => update({ name: e.target.value.trim() || doc.name }) })),
      detailFields(doc, update, doc.id),
      h('label', { class: 'field' }, h('span', {}, 'Note'), h('input', { type: 'text', value: doc.note || '', placeholder: 'Policy number, where the original is…', data: { key: `doc-note-${doc.id}` }, onchange: (e) => update({ note: e.target.value.trim() }) })),
      h('p', { class: 'muted small' }, `Added ${shortDate(doc.added || now)} · ${sizeLabel(doc.size)}`),
      h('button', { class: 'link danger', onclick: () => remove(doc) }, 'Delete'),
    ]
  );
}

// Documents that have run out or are about to, for the Home page.
export function docsExpiring() {
  const now = today();
  return db.all('doc').filter((d) => expiryState(d, now)).sort((a, b) => (a.expires < b.expires ? -1 : 1));
}

export function renderDocs() {
  const now = today();
  const docs = db.all('doc');
  const groups = groupDocs(docs, search);

  return [
    addCard(),
    docs.length > 5 && h('input', { type: 'search', class: 'doc-search', value: search, placeholder: 'Search documents', 'aria-label': 'Search documents', data: { key: 'doc-search' }, oninput: (e) => { search = e.target.value; rerender(); } }),
    docs.length === 0 && db.configured && h('p', { class: 'empty' }, 'Nothing here yet. Good first ones: insurance cards, the car registration, and anything school asks for every year.'),
    docs.length > 0 && groups.length === 0 && h('p', { class: 'empty' }, `Nothing matches "${search}".`),
    ...groups.map(([name, list]) => h('div', { class: 'card' }, h('div', { class: 'list-head' }, h('h2', {}, name), h('span', { class: 'muted' }, String(list.length))), list.map((d) => renderDoc(d, now)))),
    h('p', { class: 'muted small' }, "Tap a document to open it. Files are private to the family's logins. They aren't included in the Backup file, which holds the list but not the files themselves."),
    h('datalist', { id: 'doc-categories' }, namesIn(docs, 'category', CATEGORIES).map((name) => h('option', { value: name }))),
    h('datalist', { id: 'doc-people' }, namesIn(docs, 'who').map((name) => h('option', { value: name }))),
  ];
}
