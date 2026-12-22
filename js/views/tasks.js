// The family's to-do list: one-off jobs, chores that come round, and
// upkeep for the house and cars. Each can belong to a person and a list,
// and have a date. The logic is in js/tasks.js.

import { h, rerender, numberField, money } from '../ui.js';
import { tickTask } from './allowance.js';
import { session } from '../session.js';
import { today } from '../money.js';
import { REPEATS, repeatLabel, completeTask, taskState, groupTasks, namesIn } from '../tasks.js';
import * as db from '../db.js';

let who = ''; // show one person's tasks, or everyone's
let list = ''; // show one list, or all
let editingId = null;
let optionsOpen = false;

const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

// A few to start from, for a family that hasn't used this yet.
const STARTERS = [
  { title: 'Take the trash to the curb', repeat: 'd7', list: 'Chores' },
  { title: 'Change the air filter', repeat: 'm3', list: 'Home' },
  { title: 'Oil change', repeat: 'm6', list: 'Car' },
  { title: 'Test the smoke alarms', repeat: 'm6', list: 'Home' },
];

// What's overdue or due today, for the overview.
export function todoToday() {
  const now = today();
  return db.all('task').filter((t) => ['overdue', 'today'].includes(taskState(t, now))).sort((a, b) => (a.due || '').localeCompare(b.due || ''));
}

// The boxes for who, when, how often and which list. Used for adding and editing.
function optionFields(value, onchange, key) {
  return h(
    'div',
    { class: 'fields wrap' },
    h('label', { class: 'field' }, h('span', {}, 'Who'), h('input', { type: 'text', value: value.who || '', list: 'task-people', placeholder: 'Anyone', data: { key: `who-${key}` }, onchange: (e) => onchange({ who: e.target.value.trim() }) })),
    h('label', { class: 'field' }, h('span', {}, 'Due'), h('input', { type: 'date', value: value.due || '', data: { key: `due-${key}` }, onchange: (e) => onchange({ due: e.target.value }) })),
    h('label', { class: 'field' }, h('span', {}, 'Repeats'), h('select', { onchange: (e) => onchange({ repeat: e.target.value }) }, REPEATS.map(([code, label]) => h('option', { value: code, selected: code === (value.repeat || '') }, label)))),
    h('label', { class: 'field' }, h('span', {}, 'List'), h('input', { type: 'text', value: value.list || '', list: 'task-lists', placeholder: 'None', data: { key: `list-${key}` }, onchange: (e) => onchange({ list: e.target.value.trim() }) }))
  );
}

let draft = { who: '', due: '', repeat: '', list: '' };

function renderAdd() {
  const title = h('input', { type: 'text', placeholder: 'Add something to do', required: true, 'aria-label': 'Something to do', data: { key: 'task-new' } });
  return h(
    'form',
    {
      class: 'card',
      onsubmit: (e) => {
        e.preventDefault();
        if (!title.value.trim()) return;
        // Added while looking at one person or list: it's for them.
        db.put('task', { title: title.value.trim(), who: draft.who || who, due: draft.due, repeat: draft.repeat, list: draft.list || list, sort: Date.now() });
        draft = { who: '', due: '', repeat: '', list: '' };
        optionsOpen = false;
        rerender();
      },
    },
    h('div', { class: 'account-form' }, title, h('button', { type: 'submit', class: 'primary' }, 'Add')),
    optionsOpen
      ? optionFields(draft, (changes) => { draft = { ...draft, ...changes }; }, 'new')
      : h('button', { type: 'button', class: 'link', onclick: () => { optionsOpen = true; rerender(); } }, 'Who, when, how often')
  );
}

function renderTask(t, now) {
  const state = taskState(t, now);
  const update = (changes) => { db.put('task', { ...t, ...changes }); rerender(); };
  const notes = [
    t.who,
    t.due && !t.done && (state === 'today' ? 'Today' : shortDate(t.due)),
    t.repeat && repeatLabel(t.repeat).toLowerCase(),
    t.list,
    Number(t.pay) > 0 && `pays ${money(t.pay)}`,
    t.done && t.doneOn && `done ${shortDate(t.doneOn)}`,
  ].filter(Boolean);
  return h(
    'div',
    { class: 'tx task' + (t.done ? ' got' : '') },
    h(
      'div',
      { class: 'tx-line' },
      h(
        'label',
        { class: 'task-tick' },
        h('input', {
          type: 'checkbox',
          checked: !!t.done,
          'aria-label': `${t.done ? 'Not done' : 'Done'}: ${t.title}`,
          onchange: () => { if (t.done) db.put('task', { ...t, done: false, doneOn: '' }); else tickTask(t, now); rerender(); },
        }),
        h('span', {}, h('span', { class: 'task-title' }, t.title), state === 'overdue' && h('span', { class: 'badge' }, 'Overdue'), notes.length > 0 && h('div', { class: 'muted small' }, notes.join(' · ')))
      ),
      h('button', { class: 'link', onclick: () => { editingId = editingId === t.id ? null : t.id; rerender(); } }, editingId === t.id ? 'Close' : 'Edit')
    ),
    editingId === t.id && [
      h('label', { class: 'field' }, h('span', {}, 'What'), h('input', { type: 'text', value: t.title, data: { key: `title-${t.id}` }, onchange: (e) => update({ title: e.target.value.trim() || t.title }) })),
      optionFields(t, update, t.id),
      // Only a parent sets what a chore pays.
      session.role === 'member' && numberField('Pays (allowance, when given to someone)', t.pay || '', (v) => update({ pay: v || 0 }), { placeholder: 'Nothing' }),
      h('button', { class: 'link danger', onclick: () => { db.remove(t.id); editingId = null; rerender(); } }, 'Remove'),
    ]
  );
}

const chips = (label, names, current, pick) =>
  names.length > 0 &&
  h(
    'div',
    { class: 'chips task-filter' },
    h('span', { class: 'muted small' }, label),
    [['', 'All'], ...names.map((n) => [n, n])].map(([value, text]) => h('button', { class: 'chip plain' + (current === value ? ' on' : ''), 'aria-pressed': String(current === value), onclick: () => { pick(value); rerender(); } }, text))
  );

export function renderTasks() {
  const now = today();
  const tasks = db.all('task');
  const people = namesIn(tasks, 'who');
  const lists = namesIn(tasks, 'list');
  // A filter for a person or list that no longer has anything is dropped.
  if (who && !people.includes(who)) who = '';
  if (list && !lists.includes(list)) list = '';
  const groups = groupTasks(tasks, now, { who, list });
  const open = groups.filter((g) => g.id !== 'done');
  const done = groups.find((g) => g.id === 'done');
  // People already named elsewhere in the app are offered too.
  const known = [...new Set([...people, ...db.all('dinner').map((d) => d.cook).filter(Boolean)])].sort();

  return [
    renderAdd(),
    chips('Who', people, who, (v) => (who = v)),
    chips('List', lists, list, (v) => (list = v)),
    tasks.length === 0 &&
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Nothing here yet'),
        h('p', { class: 'muted' }, 'Add anything that needs doing: a one-off job, a chore that comes round every week, or upkeep like changing the air filter. Tap one of these to start with it.'),
        h('div', { class: 'chips' }, STARTERS.map((s, i) => h('button', { class: 'chip plain', onclick: () => { db.put('task', { ...s, who: '', due: '', sort: Date.now() + i }); rerender(); } }, `${s.title} (${repeatLabel(s.repeat).toLowerCase()})`)))
      ),
    tasks.length > 0 && open.length === 0 && h('p', { class: 'empty' }, who || list ? 'Nothing left to do here.' : 'Everything is done.'),
    ...open.map((g) => h('div', { class: 'card' + (g.id === 'overdue' ? ' overdue' : '') }, h('div', { class: 'list-head' }, h('h2', {}, g.label), h('span', { class: 'muted' }, String(g.tasks.length))), g.tasks.map((t) => renderTask(t, now)))),
    done &&
      h(
        'details',
        { class: 'card' },
        h('summary', {}, `Done (${done.tasks.length})`),
        done.tasks.map((t) => renderTask(t, now)),
        h('button', { class: 'link danger', onclick: () => { if (confirm(`Remove ${done.tasks.length === 1 ? 'this finished task' : `these ${done.tasks.length} finished tasks`}?`)) { for (const t of done.tasks) db.remove(t.id); rerender(); } } }, 'Clear finished')
      ),
    h('p', { class: 'muted small' }, 'Ticking off something that repeats moves it to its next date. Give a task a list (Chores, Home, Car, Packing) to keep things together, and tap a name or list above to see just those.'),
    h('datalist', { id: 'task-people' }, known.map((n) => h('option', { value: n }))),
    h('datalist', { id: 'task-lists' }, [...new Set([...lists, 'Chores', 'Home', 'Car'])].map((n) => h('option', { value: n }))),
  ];
}
