// Checks the to-do list's logic. Run with: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import { completeTask, taskState, groupTasks, namesIn, repeatLabel } from '../js/tasks.js';

test('ticking off a one-off finishes it; a repeating task moves on', () => {
  assert.deepEqual(completeTask({ title: 'Buy gift' }, '2026-12-22'), { title: 'Buy gift', done: true, doneOn: '2026-12-22' });
  // A weekly chore done two days late keeps its usual day.
  assert.equal(completeTask({ title: 'Trash', due: '2026-12-20', repeat: 'd7' }, '2026-12-22').due, '2026-12-27');
  // Done early: straight on to the next one.
  assert.equal(completeTask({ title: 'Trash', due: '2026-12-27', repeat: 'd7' }, '2026-12-22').due, '2027-01-03');
  // Missed for a month: one tick catches it up, not five.
  assert.equal(completeTask({ title: 'Trash', due: '2026-11-15', repeat: 'd7' }, '2026-12-22').due, '2026-12-27');
  // Monthly and longer keep their day of the month.
  assert.equal(completeTask({ title: 'Air filter', due: '2026-12-15', repeat: 'm3' }, '2026-12-22').due, '2027-03-15');
  assert.equal(completeTask({ title: 'Daily', due: '2026-12-22', repeat: 'd1' }, '2026-12-22').due, '2026-12-23');
  // No date yet: counted from today.
  const first = completeTask({ title: 'Oil change', repeat: 'm6' }, '2026-12-22');
  assert.equal(first.due, '2027-06-22');
  assert.equal(first.lastDone, '2026-12-22');
  assert.equal(first.done, undefined);
  assert.equal(repeatLabel('m3'), 'Every 3 months');
  assert.equal(repeatLabel(undefined), 'Just once');
});

test('tasks are sorted into sections by when they are due', () => {
  const now = '2026-12-22';
  const tasks = [
    { id: 'a', title: 'Late', due: '2026-12-20', who: 'Dad' },
    { id: 'b', title: 'Now', due: '2026-12-22', who: 'Mom', list: 'Chores' },
    { id: 'c', title: 'Soon', due: '2026-12-29', who: 'Dad', list: 'Chores' },
    { id: 'd', title: 'Far', due: '2027-02-01' },
    { id: 'e', title: 'Whenever' },
    { id: 'f', title: 'Finished', done: true, doneOn: '2026-12-21', due: '2026-12-01' },
    { id: 'g', title: 'Sooner', due: '2026-12-24', who: 'Dad' },
  ];
  assert.equal(taskState(tasks[0], now), 'overdue');
  assert.deepEqual(groupTasks(tasks, now).map((g) => [g.label, g.tasks.map((t) => t.id).join('')]), [['Overdue', 'a'], ['Today', 'b'], ['Next 7 days', 'gc'], ['Later', 'd'], ['Any time', 'e'], ['Done', 'f']]);
  assert.deepEqual(groupTasks(tasks, now, { who: 'Dad' }).map((g) => g.tasks.map((t) => t.id).join('')), ['a', 'gc']);
  assert.deepEqual(groupTasks(tasks, now, { list: 'Chores', who: 'Mom' }).map((g) => g.id), ['today']);
  assert.deepEqual(namesIn(tasks, 'who'), ['Dad', 'Mom']);
  assert.deepEqual(namesIn(tasks, 'list'), ['Chores']);
});
