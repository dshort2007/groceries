// The logic behind the Documents page. No screen code here, so it can be
// tested (tests/docs.test.js).

import { addDays } from './money.js';

// A name that's safe to store a file under: letters, numbers, dots and
// dashes only, keeping the ending (.pdf, .jpg) so it opens properly.
export function safeFileName(name) {
  const clean = String(name || '').normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').replace(/^\.+/, '').slice(-80);
  return clean || 'file';
}

// "IMG_2041.jpeg" -> "IMG 2041": a starting point for the document's name.
export const nameFromFile = (name) => String(name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

export function sizeLabel(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

// Where a document stands against its expiry date:
// 'expired', 'soon' (within 60 days) or '' (fine, or no date).
export function expiryState(doc, now) {
  if (!doc.expires) return '';
  if (doc.expires < now) return 'expired';
  return doc.expires <= addDays(now, 60) ? 'soon' : '';
}

// The documents matching a search, grouped by category, both in A-Z order.
// Returns [[category, docs], ...]; uncategorised ones come last as "Other".
export function groupDocs(docs, search = '') {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const d of docs) {
    const text = [d.name, d.category, d.who, d.note].join(' ').toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    const key = (d.category || '').trim() || 'Other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  return [...groups.entries()]
    .map(([name, list]) => [name, list.sort((a, b) => String(a.name).localeCompare(String(b.name)))])
    .sort(([a], [b]) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
}
