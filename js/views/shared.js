// Pickers used on more than one tab.

import { h } from '../ui.js';
import { periodOf } from '../money.js';
import * as db from '../db.js';

const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);

// The envelope picker. Income and transfers are special choices.
export function envelopeSelect(value, onchange, { key, special = true, blank = 'Choose an envelope…', label = 'Envelope' } = {}) {
  const groups = new Map();
  for (const e of db.all('envelope').filter((e) => !e.archived || e.id === value).sort(bySort)) {
    const name = e.group || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(e);
  }
  const option = (v, label) => h('option', { value: v, selected: v === (value || '') }, label);
  return h(
    'select',
    // Highlighted when it's asking for an answer, not when it's a filter.
    { class: value || !special || blank !== 'Choose an envelope…' ? null : 'unfiled', 'aria-label': label, data: key ? { key } : undefined, onchange: (e) => onchange(e.target.value) },
    option('', blank),
    special && option('income', 'Income (to assign)'),
    special && option('transfer', 'Transfer between our accounts'),
    [...groups].map(([name, list]) => h('optgroup', { label: name }, list.map((e) => option(e.id, e.name))))
  );
}

export const accounts = () => db.all('account').sort(bySort);

export function accountSelect(value, onchange, { key, blank = 'No account', label = 'Account' } = {}) {
  return h(
    'select',
    { 'aria-label': label, data: key ? { key } : undefined, onchange: (e) => onchange(e.target.value) },
    h('option', { value: '', selected: !value }, blank),
    accounts().map((a) => h('option', { value: a.id, selected: a.id === value }, a.name))
  );
}

export const envelopeName = (id) =>
  id === 'income' ? 'Income' : id === 'transfer' ? 'Transfer' : db.get(id)?.name || 'No envelope';

// Whether the family budgets by the week or by the month. Shared by
// everyone, since it decides how money gets assigned.
const SETTINGS = '00000000-0000-4000-8000-000000000002';
export const budgetMode = () => (db.get(SETTINGS)?.budgetPeriod === 'month' ? 'month' : 'week');
export const setBudgetMode = (mode) => db.put('settings', { ...db.get(SETTINGS), id: SETTINGS, budgetPeriod: mode });
// The budget period a date falls in, under the family's choice.
export const budgetPeriod = (date) => periodOf(date, budgetMode());

// Bills that are switched on. A paused bill keeps its details but is left
// out of what's due, what envelopes need, and the alerts.
export const activeBills = () => db.all('bill').filter((b) => !b.paused);
