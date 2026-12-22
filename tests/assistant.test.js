// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from '../js/assistant.js';

test('the snapshot states the budget, bills, paydays and the rest in plain text', () => {
  const text = snapshot({
    now: '2026-12-22',
    period: { start: '2026-12-18', end: '2026-12-24', word: 'week' },
    account: [{ id: 'a1', name: 'Checking', type: 'checking', startBalance: 1000 }],
    envelope: [{ id: 'e1', name: 'Groceries', group: 'Food', plan: 600 }, { id: 'e2', name: 'Shelved', archived: true }],
    assign: [{ id: 's1', week: '2026-12-18', envelopeId: 'e1', amount: 150 }],
    tx: [
      { id: 't1', date: '2026-12-20', payee: 'KROGER', amount: -42.5, envelopeId: 'e1', accountId: 'a1' },
      { id: 't0', date: '2026-01-02', payee: 'LONGAGO', amount: -5, envelopeId: 'e1', accountId: 'a1' },
    ],
    bill: [{ id: 'b1', name: 'Electric', amount: 130, nextDue: '2026-12-28', every: 1, envelopeId: 'e1' }, { id: 'b2', name: 'Dormant', amount: 5, nextDue: '2026-12-28', paused: true }],
    paycheck: [{ id: 'p1', name: 'Church', amount: 2150, nextDate: '2026-12-31', days: 14 }],
    task: [{ id: 'k1', title: 'Wrap presents', who: 'Dad', due: '2026-12-22' }, { id: 'k2', title: 'Finished', done: true }],
    events: [{ date: '2026-12-23', time: '2:30pm', title: 'Dentist', who: 'Dad' }],
    doc: [{ id: 'd1', name: 'Passport', expires: '2027-01-15' }],
  });
  assert.match(text, /Today is 2026-12-22\. The family budgets by the week/);
  assert.match(text, /- Checking \(checking\): \$952\.50/);
  assert.match(text, /- Groceries \[Food\]: holds \$102\.50, assigned \$150\.00 and spent \$42\.50 this week/);
  assert.match(text, /- Electric: \$130\.00, next due 2026-12-28, every month, paid from Groceries/);
  assert.match(text, /- 2026-12-31: Church, \$2150\.00 take-home\n- 2027-01-14: Church/);
  assert.match(text, /- 2026-12-20 KROGER \$-42\.50 \[Groceries\]/);
  assert.match(text, /- Wrap presents \(Dad\), due 2026-12-22/);
  assert.match(text, /- 2026-12-23 2:30pm: Dentist \(Dad\)/);
  assert.match(text, /- Passport, expires 2027-01-15/);
  // Archived, paused, finished and long-ago things are left out.
  for (const hidden of ['Shelved', 'Dormant', 'Finished', 'LONGAGO']) assert.ok(!text.includes(hidden), hidden);
});
