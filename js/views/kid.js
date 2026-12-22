// Home for a child's login: their day, their allowance and the week's
// dinners. No money pages exist for this login at all.

import { h } from '../ui.js';
import { today, addDays } from '../money.js';
import { renderToday } from './today.js';
import { allowanceCard } from './allowance.js';
import { session } from '../session.js';
import * as db from '../db.js';

const shortDay = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

export function renderKidHome() {
  const now = today();
  const hour = new Date().getHours();
  const dinners = db.all('dinner').filter((m) => m.meal && (m.slot || 'dinner') === 'dinner' && m.date > now && m.date <= addDays(now, 6)).sort((a, b) => a.date.localeCompare(b.date));
  return [
    h(
      'div',
      { class: 'hero' },
      h('div', { class: 'hero-date' }, new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })),
      h('div', { class: 'hero-title' }, `${hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, ${session.name}`)
    ),
    ...renderToday({ who: session.name }),
    allowanceCard(session.name),
    dinners.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Dinners this week'), dinners.map((m) => h('div', { class: 'tx-line' }, h('span', {}, h('span', { class: 'muted' }, shortDay(m.date) + ' '), m.meal), m.cook && h('span', { class: 'muted small' }, m.cook)))),
  ];
}
