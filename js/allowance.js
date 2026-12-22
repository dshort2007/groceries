// Allowance: chores that pay. No screen code, so it can be tested
// (see tests/allowance.test.js).
//
// A to-do with a `pay` amount and a `who` is a paid chore. Ticking it off
// writes an "earn" record: { who, title, amount, date, taskId, due, status }.
// A parent's tick is approved on the spot; anyone else's waits as
// 'pending' until a parent approves it or marks it 'rejected'.
// A "payout" record { who, amount, date } is money actually handed over.

const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

// The earn record for ticking this task off, or null if it doesn't pay.
// It pays once each time it comes due: not for ticking ahead, and not
// twice for the same due date.
export function earnFor(task, now, earns, byParent) {
  const amount = cents(task.pay);
  if (!(amount > 0) || !task.who || task.done) return null;
  if (task.due && task.due > now) return null;
  const due = task.due || '';
  if (earns.some((e) => e.taskId === task.id && (e.due || '') === due && e.status !== 'rejected')) return null;
  return { who: task.who, title: task.title, amount, date: now, taskId: task.id, due, status: byParent ? 'approved' : 'pending' };
}

// Where each person stands: waiting for approval, owed, and paid so far.
export function balances(earns, payouts) {
  const people = new Map();
  const person = (who) => people.get(who) || people.set(who, { who, pending: 0, earned: 0, paid: 0, owed: 0 }).get(who);
  for (const e of earns) {
    if (!e.who) continue;
    if (e.status === 'pending') person(e.who).pending += Number(e.amount) || 0;
    else if (e.status === 'approved') person(e.who).earned += Number(e.amount) || 0;
  }
  for (const p of payouts) if (p.who) person(p.who).paid += Number(p.amount) || 0;
  return [...people.values()]
    .map((p) => ({ who: p.who, pending: cents(p.pending), earned: cents(p.earned), paid: cents(p.paid), owed: cents(p.earned - p.paid) }))
    .sort((a, b) => a.who.localeCompare(b.who));
}
