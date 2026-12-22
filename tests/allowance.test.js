import test from 'node:test';
import assert from 'node:assert/strict';
import { earnFor, balances } from '../js/allowance.js';

const chore = { id: 't1', title: 'Take out the trash', who: 'Piper', pay: 2, due: '2026-12-22', repeat: 'd7' };

test('a paid chore earns when ticked, approved at once only for a parent', () => {
  assert.deepEqual(earnFor(chore, '2026-12-22', [], false), { who: 'Piper', title: 'Take out the trash', amount: 2, date: '2026-12-22', taskId: 't1', due: '2026-12-22', status: 'pending' });
  assert.equal(earnFor(chore, '2026-12-23', [], true).status, 'approved');
});

test('no pay without an amount or a person, for ticking ahead, or twice for one due date', () => {
  assert.equal(earnFor({ ...chore, pay: 0 }, '2026-12-22', [], false), null);
  assert.equal(earnFor({ ...chore, who: '' }, '2026-12-22', [], false), null);
  assert.equal(earnFor(chore, '2026-12-21', [], false), null);
  const earned = [{ taskId: 't1', due: '2026-12-22', status: 'pending' }];
  assert.equal(earnFor(chore, '2026-12-22', earned, false), null);
  // A rejected one can be done again and earn.
  assert.ok(earnFor(chore, '2026-12-22', [{ ...earned[0], status: 'rejected' }], false));
  // The next time it comes due, it pays again.
  assert.ok(earnFor({ ...chore, due: '2026-12-29' }, '2026-12-29', earned, false));
});

test('balances: pending, owed and paid for each person', () => {
  const earns = [
    { who: 'Piper', amount: 2, status: 'approved' },
    { who: 'Piper', amount: 3.5, status: 'approved' },
    { who: 'Piper', amount: 1, status: 'pending' },
    { who: 'Piper', amount: 9, status: 'rejected' },
    { who: 'Sam', amount: 4, status: 'pending' },
  ];
  assert.deepEqual(balances(earns, [{ who: 'Piper', amount: 2 }]), [
    { who: 'Piper', pending: 1, earned: 5.5, paid: 2, owed: 3.5 },
    { who: 'Sam', pending: 4, earned: 0, paid: 0, owed: 0 },
  ]);
});
