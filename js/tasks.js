// The to-do list's logic: no screen code, so it can be tested
// (see tests/tasks.test.js).
//
// A task is { title, who, list, due, repeat, done }. One with a `repeat`
// is a chore or a bit of upkeep: ticking it off doesn't finish it, it
// moves its due date on to the next time.

import { addDays, addMonths } from './money.js';

// How often a task can come round: a code, a label, and the step.
export const REPEATS = [
  ['', 'Just once'],
  ['d1', 'Every day'],
  ['d7', 'Every week'],
  ['d14', 'Every 2 weeks'],
  ['m1', 'Every month'],
  ['m3', 'Every 3 months'],
  ['m6', 'Every 6 months'],
  ['m12', 'Every year'],
];
export const repeatLabel = (code) => REPEATS.find(([c]) => c === (code || ''))?.[1] || 'Just once';

// One step forward from a date, for a repeat code like 'd7' or 'm3'.
function step(date, repeat) {
  const count = Number(repeat.slice(1)) || 1;
  return repeat[0] === 'm' ? addMonths(date, count) : addDays(date, count);
}

// Ticking a task off. A one-off is marked done. A repeating one moves to
// its next due date after today: a weekly chore done two days late still
// comes round on its usual day, and one missed for a month doesn't pile
// up a month of repeats.
export function completeTask(task, now) {
  if (!task.repeat) return { ...task, done: true, doneOn: now };
  let due = task.due || now;
  do due = step(due, task.repeat);
  while (due <= now);
  return { ...task, due, lastDone: now };
}

// Where a task stands today.
export function taskState(task, now) {
  if (task.done) return 'done';
  if (!task.due) return 'anytime';
  if (task.due < now) return 'overdue';
  if (task.due === now) return 'today';
  return task.due <= addDays(now, 7) ? 'week' : 'later';
}

// Tasks sorted into sections for the page, soonest first inside each.
// `filter` narrows to one person and/or one list.
const SECTIONS = [['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['later', 'Later'], ['anytime', 'Any time'], ['done', 'Done']];
export function groupTasks(tasks, now, filter = {}) {
  const groups = new Map(SECTIONS.map(([id, label]) => [id, { id, label, tasks: [] }]));
  for (const t of tasks) {
    if (filter.who && (t.who || '') !== filter.who) continue;
    if (filter.list && (t.list || '') !== filter.list) continue;
    groups.get(taskState(t, now)).tasks.push(t);
  }
  for (const g of groups.values()) {
    g.tasks.sort((a, b) => (g.id === 'done' ? (b.doneOn || '').localeCompare(a.doneOn || '') : (a.due || '').localeCompare(b.due || '')) || (a.sort ?? 0) - (b.sort ?? 0));
  }
  return [...groups.values()].filter((g) => g.tasks.length > 0);
}

// The names used so far, for the pickers: people and lists.
export function namesIn(tasks, field) {
  return [...new Set(tasks.map((t) => t[field]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
