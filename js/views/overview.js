// The overview: how things stand today, what needs attention, and a few
// suggestions. Everything here is worked out from the same data the other
// tabs show; nothing is stored.

import { h, icon, money, goTo } from '../ui.js';
import { today, addDays, weekStart, budgetFor, accountBalances, debtStatus, payoffPlan, parts, monthlyTargets, billMonthly, goalStatus, suggestBills, priceChanges, expectedIncome, untilPayday, neededLater, firstShortfall } from '../money.js';
import { bankSummary } from './bank.js';
import { budgetPeriod } from './shared.js';
import { when, span, SETTINGS_ID, debtStrategy, planPayment } from './debts.js';
import { eventsToday, eventTime } from './calendar.js';
import { docsExpiring } from './docs.js';
import { dinnerOn } from './meals.js';
import { todoToday } from './tasks.js';
import * as db from '../db.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function tile(label, value, note, tab, picture) {
  return h(
    'button',
    { class: 'card tile', onclick: () => goTo(tab) },
    h('div', { class: 'tile-top' }, icon(picture), h('span', { class: 'muted small' }, label)),
    h('div', { class: 'tile-value' }, value),
    note && h('div', { class: 'muted small' }, note)
  );
}

// Everything the page needs, gathered in one place.
function gather() {
  const now = today();
  const { start: week, end: periodEnd } = budgetPeriod(now);
  const month = now.slice(0, 7);
  const envelopes = db.all('envelope');
  const bills = db.all('bill').filter((b) => !b.paused);
  // Each envelope with its real monthly target (from its bills, if any).
  const targets = monthlyTargets(envelopes, bills);
  const live = envelopes.filter((e) => !e.archived).map((e) => ({ ...e, plan: targets.get(e.id).amount }));
  const txs = db.all('tx');
  const accounts = db.all('account');
  const budget = budgetFor({ envelopes, transactions: txs, assignments: db.all('assign'), accounts }, week, periodEnd);
  const balances = accountBalances(accounts, txs);
  const sum = (list, fn) => list.reduce((total, x) => total + fn(x), 0);

  const cash = sum(accounts.filter((a) => a.type !== 'credit'), (a) => balances.get(a.id));
  const cardsOwed = -sum(accounts.filter((a) => a.type === 'credit'), (a) => balances.get(a.id));

  const soon = addDays(now, 7);
  const overdue = bills.filter((b) => b.nextDue < now);
  const dueSoon = bills.filter((b) => b.nextDue >= now && b.nextDue <= soon);

  // Several bills can share an envelope, so compare each envelope with
  // everything coming out of it in the next week.
  // What each envelope will hold a week from now, counting money already
  // assigned to a week or month that starts before then.
  const byThen = budgetFor({ envelopes, transactions: txs, assignments: db.all('assign'), accounts }, week, soon > periodEnd ? soon : periodEnd);
  const needed = new Map();
  for (const b of [...overdue, ...dueSoon]) {
    if (b.envelopeId) needed.set(b.envelopeId, (needed.get(b.envelopeId) || 0) + (Number(b.amount) || 0));
  }
  const shortEnvelopes = [...needed]
    .map(([id, need]) => ({ envelope: db.get(id), need, have: byThen.rows.get(id)?.available ?? 0 }))
    .filter((x) => x.envelope && x.have < x.need - 0.004);

  const debts = db.all('debt').map((d) => ({ ...d, ...debtStatus(d, txs), statement: Number(d.balance) || 0 }));
  const owing = debts.filter((d) => d.balance > 0).map((d) => ({ ...d, minPayment: planPayment(d, bills) }));
  const extra = Number(db.get(SETTINGS_ID)?.debtExtra) || 0;

  // This month's spending per group, net of refunds.
  const groupOf = new Map(envelopes.map((e) => [e.id, e.group || 'Other']));
  const groups = new Map();
  const group = (name) => groups.get(name) || groups.set(name, { name, spent: 0, plan: 0 }).get(name);
  for (const e of live) group(e.group || 'Other').plan += Number(e.plan) || 0;
  for (const t of txs) {
    if (!t.date.startsWith(month)) continue;
    for (const p of parts(t)) if (groupOf.has(p.envelopeId)) group(groupOf.get(p.envelopeId)).spent -= p.amount;
  }

  // Pay expected before this week or month ends, and whether the plan is
  // covered once it arrives. Money assigned to later periods is set aside.
  const paychecks = db.all('paycheck');
  const expected = expectedIncome(paychecks, txs, week, periodEnd, now);
  const coming = expected.reduce((total, e) => total + e.amount, 0);
  const here = Math.round((budget.leftToAssign + budget.assignedLater) * 100) / 100;
  const afterPay = Math.round((here + coming) * 100) / 100;
  const payday = untilPayday(paychecks, bills, txs, cash, now);
  // How much of what's left this period the later plans depend on.
  const laterAssigned = db.all('assign').filter((a) => a.week > periodEnd);
  const lastPlanned = laterAssigned.reduce((max, a) => (a.week > max ? a.week : max), periodEnd);
  const laterPay = laterAssigned.length ? expectedIncome(paychecks, txs, addDays(periodEnd, 1), budgetPeriod(lastPlanned).end, now) : [];
  const neededForLater = neededLater(afterPay, laterAssigned, laterPay, (date) => budgetPeriod(date).end);
  // The first later week or month that's planned for more than there'll be.
  // Left out when this period is already over: that's flagged on its own.
  const laterShort = afterPay >= -0.004 ? firstShortfall(afterPay, laterAssigned, laterPay, (date) => budgetPeriod(date).end) : null;
  const free = Math.round((afterPay - neededForLater) * 100) / 100;

  return { expected, coming, here, afterPay, needed: neededForLater, free, laterShort, payday, hasPaydays: paychecks.length > 0, periodStart: week, periodEnd, periodWord: periodEnd > addDays(week, 7) ? 'month' : 'week', now, month, live, txs, accounts, budget, cash, cardsOwed, bills, overdue, dueSoon, shortEnvelopes, debts, owing, extra, groups: [...groups.values()], sum };
}

// Things that need doing, most urgent first. Each links to where to fix it.
function looseEnds(d) {
  const ends = [];
  const add = (tab, text, level = 'todo') => ends.push({ tab, text, level });

  for (const b of d.overdue) add('bills', `Overdue: ${b.name} was due ${plural(daysBetween(b.nextDue, d.now), 'day')} ago. Pay it, or mark it paid.`, 'urgent');
  const bank = bankSummary();
  // Judged on this week or month alone: money already assigned to later
  // periods is waiting on later pay.
  // With pay still expected this period, the plan is judged counting it.
  const left = d.coming > 0 ? d.afterPay : d.here;
  if (d.here < -0.004) {
    // Planning ahead of a paycheck isn't a problem; assigning more than
    // even the expected pay will cover is.
    if (d.afterPay >= -0.004) add('budget', `You've planned ${money(-d.here)} ahead of pay that's still to come. It isn't there to spend until it arrives.`, 'info');
    else add('budget', `You've assigned ${money(-d.afterPay)} more than you'll have this ${d.periodWord}${d.coming > 0 ? ', even with expected pay' : ''}. Take it back out of an envelope, or move it to a later ${d.periodWord}.`, 'urgent');
  }
  if (d.laterShort) {
    const start = budgetPeriod(d.laterShort.end).start;
    const label = (date, options) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
    const name = d.periodWord === 'month' ? label(start, { month: 'long' }) : `${label(start, { month: 'short', day: 'numeric' })} – ${label(d.laterShort.end, { month: 'short', day: 'numeric' })}`;
    add('budget', `${name} is planned ${money(d.laterShort.short)} over what you'll have by then, even with expected pay. Take some back out of that ${d.periodWord}'s envelopes.`);
  }
  // The cash check: bills that fall due before the next paycheck lands.
  if (d.payday && d.payday.left < -0.004) {
    add('bills', `Bills due before your next paycheck come to ${money(d.payday.billsTotal)}, and there's ${money(d.payday.cash)} in the bank: ${money(-d.payday.left)} short.`, 'urgent');
  }
  const overspent = d.live.filter((e) => d.budget.rows.get(e.id).available < -0.004);
  if (overspent.length) {
    add('budget', `Overspent: ${overspent.map((e) => `${e.name} (${money(-d.budget.rows.get(e.id).available)})`).join(', ')}. On the Budget page, tap "Cover it" under ${overspent.length === 1 ? 'it' : 'each one'} to move money in.`, 'urgent');
  }
  if (d.shortEnvelopes.length) {
    add('budget', `Not enough set aside for bills due within a week: ${d.shortEnvelopes.map((s) => `${s.envelope.name} (short ${money(s.need - Math.max(0, s.have))})`).join(', ')}.`);
  }

  if (d.budget.needsEnvelope > 0) add('tx', `${plural(d.budget.needsEnvelope, 'transaction')} ${d.budget.needsEnvelope === 1 ? 'needs' : 'need'} an envelope.`);
  if (left > 0.004 && d.needed <= 0.004) add('budget', `${money(left)} is waiting to be ${d.coming > 0 ? 'planned, counting expected pay' : 'assigned to envelopes'}.`);
  else if (left > 0.004 && d.free > 0.004) add('budget', `${money(d.free)} is free to assign. The other ${money(d.needed)} left this ${d.periodWord} is needed for later ${d.periodWord}s.`);

  const matched = new Set(d.accounts.map((a) => a.plaidAccountId).filter(Boolean));
  const unmatched = bank.items.flatMap((i) => i.accounts.filter((a) => !matched.has(a.id)).map((a) => `${i.institution} ${a.name}`));
  if (unmatched.length) add('tx', `Not tracked yet: ${unmatched.join(', ')}. Say which account each one is, or leave it if you don't want it.`, 'info');

  const noRate = d.owing.filter((x) => !(Number(x.apr) > 0));
  if (noRate.length) add('debts', `No interest rate entered for ${noRate.map((x) => x.name).join(', ')}, so the payoff dates are too optimistic.`, 'info');
  const stale = d.owing.filter((x) => x.asOf && daysBetween(x.asOf, d.now) > 35);
  if (stale.length) add('debts', `Balances not updated in over a month: ${stale.map((x) => x.name).join(', ')}. Enter the figure from the latest statement.`, 'info');
  const unlinked = d.owing.filter((x) => !x.envelopeId);
  if (unlinked.length) add('debts', `Not linked to an envelope, so payments won't bring the balance down: ${unlinked.map((x) => x.name).join(', ')}.`, 'info');
  const maybeBills = suggestBills(d.txs, db.all('bill'), db.get('00000000-0000-4000-8000-000000000006')?.notBills, d.now);
  if (maybeBills.length) add('bills', `${plural(maybeBills.length, 'regular payment')} ${maybeBills.length === 1 ? 'looks' : 'look'} like ${maybeBills.length === 1 ? 'a bill' : 'bills'} you haven't set up: ${maybeBills.slice(0, 3).map((f) => f.name).join(', ')}.`, 'info');
  for (const c of priceChanges(d.txs, d.now).slice(0, 3)) add('bills', `${c.name} went ${c.change > 0 ? 'up' : 'down'} from ${money(c.was)} to ${money(c.now)}.`, 'info');
  const noAmount = d.bills.filter((b) => !(Number(b.amount) > 0));
  if (noAmount.length) add('bills', `No amount entered for ${noAmount.map((b) => b.name).join(', ')}.`, 'info');

  // Documents with an expiry date that has passed or is coming up.
  const expiring = docsExpiring();
  if (expiring.length > 2) add('docs', `${expiring.length} documents have expired or expire soon: ${expiring.slice(0, 3).map((x) => x.name).join(', ')}${expiring.length > 3 ? '…' : ''}.`, 'info');
  else for (const doc of expiring) add('docs', doc.expires < d.now ? `${doc.name} expired on ${doc.expires.slice(5).replace('-', '/')}. Replace it under Documents.` : `${doc.name} expires in ${plural(daysBetween(d.now, doc.expires), 'day')}.`, 'info');
  if (bank.outdated) add('tx', 'The bank function on Supabase is an older version. Paste in the latest code and deploy it.', 'info');
  for (const item of bank.items.filter((i) => i.error)) add('tx', `${item.institution} has stopped sending transactions. It needs you to reconnect.`, 'urgent');

  return ends;
}

// Observations worth a thought. Facts from the numbers, not advice from a person.
function suggestions(d) {
  const out = [];

  const planned = d.sum(d.live, (e) => Number(e.plan) || 0);
  const funded = d.sum(d.live, (e) => Math.min(d.budget.rows.get(e.id).assignedMonth, Number(e.plan) || 0));
  if (planned > 0) {
    const gaps = d.live
      .map((e) => ({ name: e.name, gap: (Number(e.plan) || 0) - d.budget.rows.get(e.id).assignedMonth }))
      .filter((g) => g.gap > 0.004)
      .sort((a, b) => b.gap - a.gap);
    out.push(
      gaps.length === 0
        ? `Every envelope with a monthly plan is fully funded for this month.`
        : `This month you've funded ${money(funded)} of the ${money(planned)} you planned. Biggest gaps: ${gaps.slice(0, 3).map((g) => `${g.name} (${money(g.gap)})`).join(', ')}.`
    );
  }

  if (d.owing.length > 0) {
    const priciest = d.owing.filter((x) => Number(x.apr) > 0).sort((a, b) => b.apr - a.apr)[0];
    if (priciest) {
      out.push(`Your most expensive debt is ${priciest.name} at ${priciest.apr}%. Each $100 left on it costs about ${money(priciest.apr / 12)} a month in interest.`);
    }
    const base = payoffPlan(d.owing, d.extra, debtStrategy());
    const more = payoffPlan(d.owing, d.extra + 100, debtStrategy());
    if (!base.never && !more.never && base.months > more.months) {
      out.push(`Another $100 a month toward debt would have you debt-free ${span(base.months - more.months)} sooner and save about ${money(base.totalInterest - more.totalInterest)} in interest.`);
    }
    if (base.never) out.push("At the current payments your debt balances aren't going down: the interest is more than what's being paid.");
  }

  const subscriptions = d.bills.filter((b) => (db.get(b.envelopeId)?.group || '') === 'Subscriptions');
  if (subscriptions.length > 1) {
    const monthly = d.sum(subscriptions, (b) => billMonthly(b));
    out.push(`Your ${subscriptions.length} subscriptions add up to ${money(monthly)} a month, or ${money(monthly * 12)} a year.`);
  }

  const idle = d.live
    .map((e) => ({ e, row: d.budget.rows.get(e.id) }))
    .filter(({ e, row }) => Number(e.plan) > 0 && row.available > 2 * e.plan && row.available >= 100 && e.group !== 'Debt')
    .sort((a, b) => b.row.available - a.row.available)[0];
  if (idle) out.push(`${idle.e.name} is holding ${money(idle.row.available)}, more than two months of its plan. If that's not on purpose, some could go elsewhere.`);

  return out;
}

// One row per group: spent this month against the monthly plan.
function renderSpending(d) {
  const rows = d.groups.filter((g) => g.spent > 0.004).sort((a, b) => b.spent - a.spent);
  if (rows.length === 0) return null;
  const monthName = new Date(d.now + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  return h(
    'div',
    { class: 'card' },
    h('h2', {}, `Spent in ${monthName}`),
    h(
      'div',
      { class: 'meters' },
      rows.map((g) => {
        const over = g.plan > 0 && g.spent > g.plan + 0.004;
        // With no plan there's no limit to measure against, so no bar.
        const share = g.plan > 0 ? Math.min(1, g.spent / g.plan) : 0;
        const figure = g.plan > 0 ? `${money(g.spent)} of ${money(g.plan)}` : `${money(g.spent)} · no plan`;
        return h(
          'div',
          { class: 'meter-row', title: `${g.name}: ${figure}` },
          h('span', { class: 'meter-name' }, g.name),
          g.plan > 0
            ? h('span', { class: 'meter' + (over ? ' over' : ''), role: 'img', 'aria-label': `${Math.round((g.spent / g.plan) * 100)}% of plan` }, h('span', { style: `width:${share * 100}%` }))
            : h('span', {}),
          h('span', { class: 'meter-figure' }, figure, over && h('strong', {}, ` · over by ${money(g.spent - g.plan)}`))
        );
      })
    )
  );
}

// Cash in the bank against the bills due before the next paycheck.
function renderPayday(d) {
  const p = d.payday;
  if (!p) return null;
  const day = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const when = p.late ? `was due ${day(p.next.date)}` : p.days === 0 ? 'today' : p.days === 1 ? 'tomorrow' : `${day(p.next.date)}, in ${p.days} days`;
  return h(
    'button',
    { class: 'card payday' + (p.left < -0.004 ? ' overdue' : ''), onclick: () => goTo('bills') },
    h('h2', {}, 'Until next payday'),
    h('div', { class: 'muted small' }, `${p.next.name}, ${money(p.next.amount)}, ${when}`),
    h('div', { class: 'pay-totals' },
      h('div', { class: 'tx-line' }, h('span', {}, 'In the bank now'), h('span', {}, money(p.cash))),
      h('div', { class: 'tx-line' }, h('span', {}, p.bills.length ? `${plural(p.bills.length, 'bill')} due before then` : 'No bills due before then'), h('span', {}, p.bills.length ? `−${money(p.billsTotal)}` : money(0))),
      p.bills.length > 0 && h('div', { class: 'muted small' }, p.bills.slice(0, 5).map((b) => b.name).join(', ') + (p.bills.length > 5 ? ` and ${p.bills.length - 5} more` : '')),
      h('div', { class: 'tx-line' }, h('strong', {}, p.left < -0.004 ? 'Short by' : 'Left after those bills'), h('strong', { class: p.left < -0.004 ? 'neg' : 'pos' }, money(Math.abs(p.left))))
    )
  );
}

// Savings goals and how far along each one is.
function renderGoals(d) {
  const goals = d.live
    .map((e) => ({ e, g: goalStatus({ amount: e.goalAmount, date: e.goalDate }, d.budget.rows.get(e.id).available, d.now) }))
    .filter((x) => x.g);
  if (goals.length === 0) return null;
  const by = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return h(
    'div',
    { class: 'card' },
    h('h2', {}, 'Savings goals'),
    h(
      'div',
      { class: 'meters' },
      goals.map(({ e, g }) =>
        h(
          'button',
          { class: 'goal', onclick: () => goTo('budget') },
          h('div', { class: 'tx-line' }, h('strong', {}, e.name), h('span', {}, `${money(g.target - g.remaining)} of ${money(g.target)}`)),
          h('span', { class: 'meter', role: 'img', 'aria-label': `${Math.round(g.share * 100)}% of the goal` }, h('span', { style: `width:${g.share * 100}%` })),
          h(
            'div',
            { class: 'muted small' },
            g.reached ? 'Reached.' : g.late ? `Past its date of ${by(e.goalDate)}, with ${money(g.remaining)} to go.` : g.perWeek ? `${money(g.perWeek)} a week gets there by ${by(e.goalDate)}.` : `${money(g.remaining)} to go.`
          )
        )
      )
    )
  );
}

export function renderOverview() {
  const d = gather();
  const ends = looseEnds(d);
  const ideas = suggestions(d);
  const left = d.coming > 0 ? d.afterPay : d.here;
  const dueTotal = d.sum([...d.overdue, ...d.dueSoon], (b) => Number(b.amount) || 0);
  const debtTotal = d.sum(d.owing, (x) => x.balance);
  const plan = d.owing.length ? payoffPlan(d.owing, d.extra, debtStrategy()) : null;

  // Tonight's dinner, once the family has started planning meals.
  const dinner = dinnerOn(d.now);
  const tonight =
    dinner &&
    h(
      'button',
      { class: 'card payday', onclick: () => goTo('meals') },
      h('div', { class: 'tx-line' }, h('span', {}, h('span', { class: 'muted small' }, 'Dinner tonight'), h('h2', {}, dinner.meal)), dinner.cook && h('span', { class: 'muted small' }, `${dinner.cook} is cooking`))
    );

  // What's on the to-do list for today, or overdue.
  const todo = todoToday();
  const toDo =
    todo.length > 0 &&
    h(
      'button',
      { class: 'card payday', onclick: () => goTo('tasks') },
      h('div', { class: 'list-head' }, h('span', { class: 'muted small' }, 'To do today'), h('span', { class: 'muted small' }, String(todo.length))),
      todo.slice(0, 4).map((t) => h('div', { class: 'tx-line' }, h('span', {}, t.title, t.due < d.now && h('span', { class: 'badge' }, 'Overdue')), t.who && h('span', { class: 'muted small' }, t.who))),
      todo.length > 4 && h('div', { class: 'muted small' }, `and ${todo.length - 4} more`)
    );

  // What's on the family's calendars today.
  const events = eventsToday();
  const onToday =
    events.length > 0 &&
    h(
      'button',
      { class: 'card payday', onclick: () => goTo('calendar') },
      h('div', { class: 'list-head' }, h('span', { class: 'muted small' }, 'On today'), h('span', { class: 'muted small' }, String(events.length))),
      events.slice(0, 4).map((e) => h('div', { class: 'tx-line' }, h('span', {}, e.title), h('span', { class: 'muted small' }, [eventTime(e), e.source.who].filter(Boolean).join(' · ')))),
      events.length > 4 && h('div', { class: 'muted small' }, `and ${events.length - 4} more`)
    );

  const hour = new Date().getHours();
  const hero = h(
    'div',
    { class: 'hero' },
    h('div', { class: 'hero-date' }, new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })),
    h('div', { class: 'hero-title' }, hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'),
    h('div', { class: 'hero-note' }, ends.length === 0 ? 'Everything is tied up.' : `${plural(ends.length, 'loose end')} to tie up.`)
  );

  return [
    hero,
    // Today at a glance: side by side when there's room.
    (onToday || tonight || toDo) && h('div', { class: 'home-today' }, onToday, tonight, toDo),
    h(
      'div',
      { class: 'tiles' },
      tile('In the bank', money(d.cash), d.cardsOwed > 0.004 ? `${money(d.cardsOwed)} owed on cards` : plural(d.accounts.filter((a) => a.type !== 'credit').length, 'account'), 'tx', 'bank'),
      tile(`Left to ${d.coming > 0 ? 'plan' : 'assign'} this ${d.periodWord}`, money(left), left > 0.004 ? (d.needed > 0.004 ? `${money(d.needed)} needed for later ${d.periodWord}s` : d.coming > 0 ? 'Counting expected pay' : 'Waiting for a job') : left >= -0.004 ? 'Every dollar has a job' : `${money(-left)} short this ${d.periodWord}`, 'budget', 'budget'),
      tile('Due in 7 days', money(dueTotal), d.overdue.length ? `${plural(d.dueSoon.length + d.overdue.length, 'bill')}, ${d.overdue.length} overdue` : plural(d.dueSoon.length, 'bill'), 'bills', 'bills'),
      tile('Debt', money(debtTotal), plan && !plan.never ? `Debt-free about ${when(plan.months)}` : plural(d.owing.length, 'debt'), 'debts', 'debts')
    ),
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'list-head' }, h('h2', {}, 'Loose ends'), ends.length > 0 && h('span', { class: 'muted' }, String(ends.length))),
      ends.length === 0
        ? h('p', { class: 'muted' }, 'Nothing needs your attention right now.')
        : ends.map((e) => h('button', { class: 'end', onclick: () => goTo(e.tab) }, h('span', { class: 'dot ' + e.level, 'aria-hidden': 'true' }), h('span', {}, e.text), h('span', { class: 'muted', 'aria-hidden': 'true' }, '›')))
    ),
    renderPayday(d),
    renderGoals(d),
    renderSpending(d),
    ideas.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Worth a look'), h('ul', { class: 'ideas' }, ideas.map((text) => h('li', {}, text)))),
  ];
}
