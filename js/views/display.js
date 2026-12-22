// The kitchen display: one always-on screen for a tablet on the wall or
// counter. It shows the next few days on the calendar, this week's
// dinners, what's on the to-do list and the grocery list, and nothing
// about money. To-dos and groceries can be ticked off, and groceries added.
//
// It's what a display-only login sees (see supabase/setup-display.sql),
// and any family login can open it by adding ?display to the app's address.

import { h, rerender } from '../ui.js';
import { today, addDays } from '../money.js';
import { taskState } from '../tasks.js';
import { tickTask } from './allowance.js';
import { eventsBetweenDates, keepCalendarFresh, timeOf } from './calendar.js';
import * as db from '../db.js';

const DAYS_AHEAD = 4; // calendar days shown, counting today
const SLOT_ORDER = { breakfast: 0, lunch: 1, dinner: 2 };

let adding = '';
let typedAt = 0; // when a key was last pressed in the grocery box

const dayName = (date, now) => (date === now ? 'Today' : date === addDays(now, 1) ? 'Tomorrow' : new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }));
const shortDay = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

function calendarCard(now) {
  const events = eventsBetweenDates(now, addDays(now, DAYS_AHEAD - 1));
  const stillOn = (e) => e.date > now || e.allDay || e.end >= Date.now() || e.start >= Date.now();
  const days = Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(now, i));
  return h(
    'section',
    { class: 'card board-card' },
    h('h2', {}, 'Coming up'),
    days.map((date) => {
      const list = events.filter((e) => e.date === date && stillOn(e));
      return h(
        'div',
        { class: 'cal-day' + (date === now ? ' today' : '') },
        h('strong', {}, dayName(date, now)),
        list.length === 0 && h('div', { class: 'muted small' }, date === now ? 'Nothing more today' : 'Nothing on'),
        list.map((e) =>
          h(
            'div',
            { class: 'cal-event' },
            h('span', { class: 'cal-dot', style: `background:${e.source.color || '#1f7a5a'}`, 'aria-hidden': 'true' }),
            h('span', { class: 'cal-time' }, e.allDay ? 'All day' : timeOf(e.start)),
            h('span', {}, e.title, h('span', { class: 'muted small' }, ' · ' + [e.source.who || e.source.name, e.location].filter(Boolean).join(' · ')))
          )
        )
      );
    })
  );
}

function mealsCard(now) {
  const planned = db.all('dinner').filter((m) => m.meal && m.date >= now && m.date <= addDays(now, 6));
  const tonight = planned.find((m) => m.date === now && (m.slot || 'dinner') === 'dinner');
  const rest = planned.filter((m) => m !== tonight).sort((a, b) => a.date.localeCompare(b.date) || SLOT_ORDER[a.slot || 'dinner'] - SLOT_ORDER[b.slot || 'dinner']);
  return h(
    'section',
    { class: 'card board-card' },
    h('h2', {}, 'Dinner tonight'),
    h('div', { class: 'board-big' }, tonight ? tonight.meal : 'Nothing planned'),
    tonight?.cook && h('div', { class: 'muted' }, `${tonight.cook} is cooking`),
    rest.length > 0 && h('div', { class: 'board-list' }, rest.map((m) => h('div', { class: 'tx-line' }, h('span', {}, h('span', { class: 'muted' }, `${m.date === now ? 'Today' : shortDay(m.date)}${(m.slot || 'dinner') !== 'dinner' ? ` ${m.slot}` : ''} `), m.meal), m.cook && h('span', { class: 'muted small' }, m.cook))))
  );
}

function todoCard(now) {
  const soon = addDays(now, 2);
  const tasks = db
    .all('task')
    .filter((t) => !t.done && t.due && t.due <= soon)
    .sort((a, b) => a.due.localeCompare(b.due) || (a.sort || 0) - (b.sort || 0));
  return h(
    'section',
    { class: 'card board-card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'To do'), tasks.length > 0 && h('span', { class: 'muted' }, String(tasks.length))),
    tasks.length === 0 && h('div', { class: 'muted' }, 'All caught up.'),
    tasks.map((t) => {
      const state = taskState(t, now);
      return h(
        'label',
        { class: 'board-tick' },
        h('input', { type: 'checkbox', 'aria-label': `Done: ${t.title}`, onchange: () => { tickTask(t, now); rerender(); } }),
        h('span', {}, t.title, state === 'overdue' && h('span', { class: 'badge' }, 'Overdue'), h('div', { class: 'muted small' }, [t.who, state === 'overdue' || state === 'today' ? null : dayName(t.due, now)].filter(Boolean).join(' · ')))
      );
    })
  );
}

function groceryCard() {
  const items = db.all('gitem').sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const toGet = items.filter((i) => !i.got);
  const add = () => {
    const name = adding.trim();
    if (!name) return;
    db.put('gitem', { name, sort: Date.now(), prices: {} });
    adding = '';
    rerender();
  };
  return h(
    'section',
    { class: 'card board-card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'Grocery list'), toGet.length > 0 && h('span', { class: 'muted' }, String(toGet.length))),
    h(
      'form',
      { class: 'board-add', onsubmit: (e) => { e.preventDefault(); add(); } },
      h('input', { type: 'text', value: adding, placeholder: 'Add something', 'aria-label': 'Add to the grocery list', data: { key: 'board-add' }, oninput: (e) => { adding = e.target.value; typedAt = Date.now(); } }),
      h('button', { type: 'submit' }, 'Add')
    ),
    toGet.length === 0 && h('div', { class: 'muted' }, 'Nothing on the list.'),
    h(
      'div',
      { class: 'board-groceries' },
      toGet.map((i) =>
        h(
          'label',
          { class: 'board-tick' },
          h('input', { type: 'checkbox', 'aria-label': `Got ${i.name}`, onchange: () => { db.put('gitem', { ...i, got: true }); rerender(); } }),
          h('span', {}, i.qty ? `${i.qty}${i.unit && i.unit !== 'each' ? ` ${i.unit}` : ''} ` : '', i.name)
        )
      )
    )
  );
}

export function renderDisplay() {
  keepCalendarFresh();
  const now = today();
  const clock = new Date();
  return [
    h(
      'div',
      { class: 'hero board-hero' },
      h('div', {}, h('div', { class: 'board-date' }, clock.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))),
      h('div', { class: 'board-clock' }, clock.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))
    ),
    h('div', { class: 'board' }, calendarCard(now), h('div', { class: 'board-column' }, mealsCard(now), todoCard(now)), groceryCard()),
  ];
}

// Keep the clock and "what's next" current, and ask the screen to stay on.
export function startDisplay() {
  // Redraw every 20 seconds, and straight away whenever the screen comes
  // back, so the clock and the day never sit stale. Only hold off for a
  // few seconds after a key press, so typing isn't interrupted.
  const tick = () => { if (Date.now() - typedAt > 8000) rerender(); };
  setInterval(tick, 20000);
  for (const event of ['focus', 'pageshow', 'online']) window.addEventListener(event, tick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  const stayAwake = () => navigator.wakeLock?.request('screen').catch(() => {});
  stayAwake();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) stayAwake(); });
}
