// The family's day at a glance: what's on, what's for dinner, what needs
// doing and what's on the grocery list. It's the top of the Home page, and
// has nothing about money in it, so every login can be shown it.

import { h, goTo, money, rerender } from '../ui.js';
import { today, addDays } from '../money.js';
import { tickTask } from './allowance.js';
import { session } from '../session.js';
import { eventsBetweenDates, keepCalendarFresh, eventTime } from './calendar.js';
import { dinnerOn } from './meals.js';
import * as db from '../db.js';

let adding = '';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const SHOWN = 5;

// A card with a heading that opens the page it summarises.
function card(title, tab, count, ...body) {
  return h(
    'section',
    { class: 'card today-card' },
    // A kid's login has no Meals or Groceries page to open.
    h('div', { class: 'list-head' }, h('h2', {}, title), (session.role === 'member' || ['tasks', 'calendar'].includes(tab)) && h('button', { class: 'link', 'aria-label': `Open ${title}`, onclick: () => goTo(tab) }, count || 'Open')),
    ...body
  );
}

// One box that adds to the grocery list or the to-do list.
function quickAdd(now) {
  const add = (kind) => {
    const text = adding.trim();
    if (!text) return;
    if (kind === 'gitem') db.put('gitem', { name: text, sort: Date.now(), prices: {} });
    else db.put('task', { title: text, due: now, who: session.role === 'kid' ? session.name : '', sort: Date.now() });
    adding = '';
    rerender();
  };
  return h(
    'form',
    { class: 'quick-add', onsubmit: (e) => { e.preventDefault(); add('gitem'); } },
    h('input', { type: 'text', value: adding, placeholder: 'Add something', 'aria-label': 'Add to the grocery list or the to-do list', data: { key: 'quick-add' }, oninput: (e) => (adding = e.target.value) }),
    h('button', { type: 'submit' }, 'Groceries'),
    h('button', { type: 'button', onclick: () => add('task') }, 'To do')
  );
}

function calendarCard(now) {
  keepCalendarFresh();
  const events = eventsBetweenDates(now, addDays(now, 1));
  const todays = events.filter((e) => e.date === now);
  const tomorrow = events.filter((e) => e.date !== now);
  const row = (e) => h('div', { class: 'tx-line' }, h('span', {}, e.title), h('span', { class: 'muted small' }, [eventTime(e), e.source.who].filter(Boolean).join(' · ')));
  return card(
    'Today',
    'calendar',
    'Calendar',
    todays.length === 0 && h('div', { class: 'muted' }, 'Nothing on the calendar.'),
    todays.slice(0, SHOWN).map(row),
    todays.length > SHOWN && h('div', { class: 'muted small' }, `and ${todays.length - SHOWN} more`),
    tomorrow.length > 0 && h('div', { class: 'today-next muted small' }, `Tomorrow: ${tomorrow.slice(0, 3).map((e) => e.title).join(', ')}${tomorrow.length > 3 ? ` and ${tomorrow.length - 3} more` : ''}`)
  );
}

function dinnerCard(now) {
  const dinner = dinnerOn(now);
  return card(
    'Dinner',
    'meals',
    'Meals',
    dinner ? h('div', { class: 'today-big' }, dinner.meal) : h('div', { class: 'muted' }, 'Nothing planned yet.'),
    dinner?.cook && h('div', { class: 'muted small' }, `${dinner.cook} is cooking`)
  );
}

// To-dos due today or overdue, tickable right here. `who` narrows it to
// one person's (plus anything not given to anyone).
function todoCard(now, who) {
  const tasks = db
    .all('task')
    .filter((t) => !t.done && t.due && t.due <= now && (!who || !t.who || t.who === who))
    .sort((a, b) => a.due.localeCompare(b.due) || (a.sort || 0) - (b.sort || 0));
  return card(
    'To do',
    'tasks',
    tasks.length ? String(tasks.length) : 'All',
    tasks.length === 0 && h('div', { class: 'muted' }, 'Nothing due today.'),
    tasks.slice(0, SHOWN).map((t) =>
      h(
        'label',
        { class: 'board-tick' },
        h('input', { type: 'checkbox', 'aria-label': `Done: ${t.title}`, onchange: () => { tickTask(t, now); rerender(); } }),
        h('span', {}, t.title, t.due < now && h('span', { class: 'badge' }, 'Overdue'), (t.who || Number(t.pay) > 0) && h('div', { class: 'muted small' }, [t.who, Number(t.pay) > 0 && `pays ${money(t.pay)}`].filter(Boolean).join(' · ')))
      )
    ),
    tasks.length > SHOWN && h('div', { class: 'muted small' }, `and ${tasks.length - SHOWN} more`)
  );
}

function groceryCard() {
  const toGet = db.all('gitem').filter((i) => !i.got).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  return card(
    'Grocery list',
    'groceries',
    toGet.length ? String(toGet.length) : 'Open',
    toGet.length === 0 ? h('div', { class: 'muted' }, 'Nothing on the list.') : h('div', {}, toGet.slice(0, 8).map((i) => i.name).join(', '), toGet.length > 8 && h('span', { class: 'muted' }, ` and ${plural(toGet.length - 8, 'more')}`))
  );
}

export function renderToday({ who = '' } = {}) {
  const now = today();
  return [quickAdd(now), h('div', { class: 'home-today' }, calendarCard(now), dinnerCard(now), todoCard(now, who), groceryCard())];
}
